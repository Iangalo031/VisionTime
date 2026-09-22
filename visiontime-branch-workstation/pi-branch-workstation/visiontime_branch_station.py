"""VisionTime Branch Workstation: USB-webcam-only attendance for Raspberry Pi.

This local module is installed beside ``recognition_service.py``.  It replaces
only the Pi's camera-input loop; VisionTime's hosted authentication, face
models, attendance decisions, branch checks, and offline event queue stay
unchanged.

Design guarantees:

* only a locally attached USB webcam is ever opened for attendance;
* no RTSP, MediaMTX, HLS, CCTV, image preview, or camera-frame HTTP endpoint
  is used by the attendance worker;
* motion plus face-size/centre-zone checks keep the Pi 3 out of expensive face
  inference until someone is at the attendance station; and
* at least three stable matching frames are still required before an event is
  submitted to VisionTime.
"""

from __future__ import annotations

import asyncio
import json
import os
import pwd
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

import cv2
import numpy as np
from fastapi import HTTPException
from pydantic import BaseModel


STATION_VERSION = "1.0.2"
DIRECTORY = Path(__file__).resolve().parent
DATA_DIRECTORY = DIRECTORY / "data"
SETTINGS_PATH = DATA_DIRECTORY / "branch-station.json"

# The defaults are intentionally conservative for a counter/doorway station.
# They gate *when* the Pi checks faces, but never lower the identity threshold.
DEFAULT_SETTINGS: dict[str, Any] = {
    "motionEnabled": True,
    "motionSensitivity": 45,
    "motionActivationFrames": 2,
    "motionActiveSeconds": 18,
    "minimumFacePixels": 135,
    "attendanceZoneWidthPercent": 62,
    "attendanceZoneHeightPercent": 78,
    "motionSampleSeconds": 0.25,
}


class BranchStationUpdate(BaseModel):
    """Concrete request model compatible with FastAPI/Pydantic v1 on Pi OS."""

    motionEnabled: Optional[bool] = None
    motionSensitivity: Optional[int] = None
    motionActivationFrames: Optional[int] = None
    motionActiveSeconds: Optional[int] = None
    minimumFacePixels: Optional[int] = None
    attendanceZoneWidthPercent: Optional[int] = None
    attendanceZoneHeightPercent: Optional[int] = None
    motionSampleSeconds: Optional[float] = None

    class Config:
        extra = "forbid"


def _now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def _clamp(value: float, lower: float, upper: float) -> float:
    return max(lower, min(upper, value))


def _bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        return value.strip().lower() in {"1", "true", "yes", "on"}
    return bool(value)


def _number(value: Any, name: str, lower: float, upper: float, *, integer: bool = False) -> float | int:
    if isinstance(value, bool):
        raise ValueError(f"{name} must be a number.")
    try:
        number = float(value)
    except (TypeError, ValueError) as error:
        raise ValueError(f"{name} must be a number.") from error
    if not lower <= number <= upper:
        raise ValueError(f"{name} must be between {lower:g} and {upper:g}.")
    return int(round(number)) if integer else round(number, 3)


def _motion_threshold_percent(sensitivity: int) -> float:
    """Map a friendly 1–100 slider to changed-pixels percentage.

    Higher sensitivity means less motion is required, capped to avoid ordinary
    webcam noise and auto-exposure changes triggering the recognition model.
    """

    return round(_clamp(9.0 - (float(sensitivity) * 0.075), 1.5, 9.0), 2)


def _zone(frame: np.ndarray, settings: dict[str, Any]) -> tuple[int, int, int, int]:
    height, width = frame.shape[:2]
    zone_width = int(width * float(settings["attendanceZoneWidthPercent"]) / 100.0)
    zone_height = int(height * float(settings["attendanceZoneHeightPercent"]) / 100.0)
    zone_width = max(1, min(width, zone_width))
    zone_height = max(1, min(height, zone_height))
    return max(0, (width - zone_width) // 2), max(0, (height - zone_height) // 2), zone_width, zone_height


class BranchStationRuntime:
    """Direct USB input, motion gate, attendance feedback, and local status."""

    def __init__(self, state: Any) -> None:
        self.state = state
        self.lock = threading.RLock()
        self.settings = dict(DEFAULT_SETTINGS)
        self.settings_mtime_ns = -1
        self.previous_motion: dict[str, np.ndarray] = {}
        self.motion_streak: dict[str, int] = {}
        self.motion_active_until: dict[str, float] = {}
        self.last_motion_check_at: dict[str, float] = {}
        self.last_open_attempt_at: dict[str, float] = {}
        self.last_unavailable_log_at: dict[str, float] = {}
        self.voice_lock = threading.Lock()
        self.last_voice_at = 0.0
        self.webcam_camera_id = ""
        self.webcam_label = ""
        self.webcam_device = ""
        self.status: dict[str, Any] = {
            "mode": "USB_ONLY",
            "camera": "Waiting for VisionTime attendance configuration",
            "input": "USB webcam: checking",
            "usbState": "CHECKING",
            "motion": "Waiting for camera",
            "motionPercent": None,
            "motionThresholdPercent": None,
            "lastFacePixels": None,
            "lastSimilarity": None,
            "confirmationFrames": 3,
            "lastAttendance": None,
            "syncState": "WAITING",
            "pendingSync": 0,
            "voice": "Voice ready after a real attendance result",
            "lastUpdatedAt": _now_iso(),
        }
        self._reload_settings(force=True)

    # -------------------------- Local settings ---------------------------
    def _normalize_settings(self, source: dict[str, Any]) -> dict[str, Any]:
        values = dict(DEFAULT_SETTINGS)
        if "motionEnabled" in source:
            values["motionEnabled"] = _bool(source["motionEnabled"])
        if "motionSensitivity" in source:
            values["motionSensitivity"] = _number(source["motionSensitivity"], "Motion sensitivity", 1, 100, integer=True)
        if "motionActivationFrames" in source:
            values["motionActivationFrames"] = _number(source["motionActivationFrames"], "Motion activation frames", 1, 5, integer=True)
        if "motionActiveSeconds" in source:
            values["motionActiveSeconds"] = _number(source["motionActiveSeconds"], "Checking window", 12, 45, integer=True)
        if "minimumFacePixels" in source:
            values["minimumFacePixels"] = _number(source["minimumFacePixels"], "Minimum face size", 70, 280, integer=True)
        if "attendanceZoneWidthPercent" in source:
            values["attendanceZoneWidthPercent"] = _number(source["attendanceZoneWidthPercent"], "Attendance area width", 35, 95, integer=True)
        if "attendanceZoneHeightPercent" in source:
            values["attendanceZoneHeightPercent"] = _number(source["attendanceZoneHeightPercent"], "Attendance area height", 40, 95, integer=True)
        if "motionSampleSeconds" in source:
            values["motionSampleSeconds"] = _number(source["motionSampleSeconds"], "Motion sample interval", 0.15, 1.0)
        return values

    def _reload_settings(self, *, force: bool = False) -> None:
        try:
            stat = SETTINGS_PATH.stat()
        except FileNotFoundError:
            if force:
                self._write_settings(dict(DEFAULT_SETTINGS))
            return
        if not force and stat.st_mtime_ns == self.settings_mtime_ns:
            return
        try:
            raw = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
            if not isinstance(raw, dict):
                raise ValueError("Settings must be a JSON object.")
            values = self._normalize_settings(raw)
        except (OSError, ValueError, json.JSONDecodeError) as error:
            print(f"[branch-station] Unable to read settings: {error}")
            return
        with self.lock:
            self.settings = values
            self.settings_mtime_ns = stat.st_mtime_ns

    def _write_settings(self, values: dict[str, Any]) -> dict[str, Any]:
        values = self._normalize_settings(values)
        DATA_DIRECTORY.mkdir(parents=True, exist_ok=True)
        temporary = SETTINGS_PATH.with_suffix(".tmp")
        temporary.write_text(
            json.dumps({"version": STATION_VERSION, "updatedAt": _now_iso(), **values}, indent=2, sort_keys=True) + "\n",
            encoding="utf-8",
        )
        os.chmod(temporary, 0o600)
        temporary.replace(SETTINGS_PATH)
        stat = SETTINGS_PATH.stat()
        with self.lock:
            self.settings = values
            self.settings_mtime_ns = stat.st_mtime_ns
        print(
            "[branch-station] Saved: sensitivity "
            f"{values['motionSensitivity']}, min face {values['minimumFacePixels']} px, "
            f"zone {values['attendanceZoneWidthPercent']}%"
        )
        return self.public_settings()

    def update_settings(self, update: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(update, dict):
            raise ValueError("Settings must be an object.")
        unexpected = sorted(set(update) - set(DEFAULT_SETTINGS))
        if unexpected:
            raise ValueError(f"Unsupported setting: {unexpected[0]}")
        self._reload_settings()
        with self.lock:
            values = {**self.settings, **update}
        return self._write_settings(values)

    def reset_settings(self) -> dict[str, Any]:
        return self._write_settings(dict(DEFAULT_SETTINGS))

    def public_settings(self) -> dict[str, Any]:
        self._reload_settings()
        with self.lock:
            values = dict(self.settings)
        values["motionThresholdPercent"] = _motion_threshold_percent(int(values["motionSensitivity"]))
        return values

    # -------------------------- USB-only capture -------------------------
    def _primary_camera_id(self) -> str:
        """Use the first configured recognition camera as the logical audit ID.

        VisionTime's server still requires a configured camera ID for audit and
        branch authorization.  Its RTSP URL is deliberately ignored here: the
        physical attendance input is the USB webcam only.
        """

        with self.state.lock:
            cameras = list(self.state.config.get("cameras", []))
        if not cameras:
            return ""
        return str(cameras[0].get("id") or "")

    @staticmethod
    def _webcam_devices() -> list[tuple[str, str]]:
        devices: list[tuple[str, str]] = []
        explicit = os.getenv("VISIONTIME_WEBCAM_DEVICE", "").strip()
        if explicit.startswith("/dev/video"):
            devices.append((explicit, explicit))
        by_id = Path("/dev/v4l/by-id")
        if by_id.exists():
            for link in sorted(by_id.glob("*-video-index0")):
                try:
                    device = str(link.resolve(strict=True))
                except OSError:
                    continue
                if device.startswith("/dev/video") and all(existing != device for existing, _ in devices):
                    devices.append((device, link.name))
        return devices

    @staticmethod
    def _open_webcam(device: str) -> Optional[cv2.VideoCapture]:
        capture = cv2.VideoCapture(device, cv2.CAP_V4L2)
        capture.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
        capture.set(cv2.CAP_PROP_FRAME_WIDTH, int(os.getenv("VISIONTIME_WEBCAM_WIDTH", "640")))
        capture.set(cv2.CAP_PROP_FRAME_HEIGHT, int(os.getenv("VISIONTIME_WEBCAM_HEIGHT", "480")))
        capture.set(cv2.CAP_PROP_FPS, int(os.getenv("VISIONTIME_WEBCAM_FPS", "10")))
        capture.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        if capture.isOpened():
            return capture
        capture.release()
        return None

    def _set_status(self, **changes: Any) -> None:
        with self.lock:
            self.status.update(changes)
            self.status["lastUpdatedAt"] = _now_iso()

    def _capture_for(self, camera: dict[str, Any], now: float) -> Optional[cv2.VideoCapture]:
        camera_id = str(camera.get("id") or "")
        capture = self.state.captures.get(camera_id)
        if capture is not None and capture.isOpened():
            return capture
        if capture is not None:
            capture.release()
            self.state.captures.pop(camera_id, None)

        # Avoid continually reopening a missing USB device.  This is not an
        # RTSP retry loop; it is a gentle physical-device reconnect check.
        if now - self.last_open_attempt_at.get(camera_id, 0.0) < 5.0:
            return None
        self.last_open_attempt_at[camera_id] = now
        camera_name = str(camera.get("name") or "Attendance camera")
        for device, label in self._webcam_devices():
            capture = self._open_webcam(device)
            if capture is None:
                continue
            self.state.captures[camera_id] = capture
            self.state.read_failures[camera_id] = 0
            self.webcam_camera_id = camera_id
            self.webcam_label = label
            self.webcam_device = device
            width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH))
            height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT))
            self._set_status(
                camera=camera_name,
                input=f"USB webcam: {label}",
                usbState="READY",
                motion="Camera ready; waiting for motion in attendance area",
            )
            print(f"[branch-station] USB-only input ready for {camera_name}: {label} ({device}, {width}x{height})")
            return capture

        self.webcam_camera_id = ""
        self.webcam_label = ""
        self.webcam_device = ""
        self._set_status(
            camera=camera_name,
            input="USB webcam unavailable — attendance paused",
            usbState="UNAVAILABLE",
            motion="No USB webcam; CCTV fallback is disabled",
        )
        if now - self.last_unavailable_log_at.get(camera_id, 0.0) >= 30.0:
            print("[branch-station] USB webcam unavailable; attendance paused (CCTV fallback disabled)")
            self.last_unavailable_log_at[camera_id] = now
        return None

    def _on_bad_frame(self, camera_id: str, camera_name: str, capture: cv2.VideoCapture) -> None:
        failures = int(self.state.read_failures.get(camera_id, 0)) + 1
        self.state.read_failures[camera_id] = failures
        if failures < 12:
            return
        print(f"[branch-station] USB webcam stopped producing frames for {camera_name}; reconnecting USB only")
        capture.release()
        self.state.captures.pop(camera_id, None)
        self.state.read_failures.pop(camera_id, None)
        self.state.camera_ready.discard(camera_id)
        self.previous_motion.pop(camera_id, None)
        self.motion_streak.pop(camera_id, None)
        self.motion_active_until.pop(camera_id, None)
        self._set_status(
            input="USB webcam reconnecting — attendance paused",
            usbState="RECONNECTING",
            motion="Waiting for USB camera",
        )

    # ------------------------ Motion and recognition ---------------------
    def _motion_percent(self, frame: np.ndarray, camera_id: str, settings: dict[str, Any]) -> Optional[float]:
        left, top, width, height = _zone(frame, settings)
        roi = frame[top:top + height, left:left + width]
        if roi.size == 0:
            return None
        gray = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)
        gray = cv2.resize(gray, (160, 120), interpolation=cv2.INTER_AREA)
        gray = cv2.GaussianBlur(gray, (9, 9), 0)
        previous = self.previous_motion.get(camera_id)
        self.previous_motion[camera_id] = gray
        if previous is None or previous.shape != gray.shape:
            return None
        difference = cv2.absdiff(previous, gray)
        _, mask = cv2.threshold(difference, 24, 255, cv2.THRESH_BINARY)
        mask = cv2.medianBlur(mask, 3)
        return 100.0 * float(cv2.countNonZero(mask)) / float(mask.size)

    @staticmethod
    def _eligible_faces(frame: np.ndarray, faces: list[np.ndarray], settings: dict[str, Any]) -> tuple[list[np.ndarray], Optional[str], Optional[float]]:
        left, top, zone_width, zone_height = _zone(frame, settings)
        right, bottom = left + zone_width, top + zone_height
        minimum = float(settings["minimumFacePixels"])
        eligible: list[np.ndarray] = []
        too_small = False
        outside = False
        largest: Optional[float] = None
        for face in faces:
            try:
                x, y, width, height = [float(value) for value in face[:4]]
            except (TypeError, ValueError):
                continue
            face_size = min(width, height)
            largest = max(largest or 0.0, face_size)
            if face_size < minimum:
                too_small = True
                continue
            center_x = x + (width / 2.0)
            center_y = y + (height / 2.0)
            if not (left <= center_x <= right and top <= center_y <= bottom):
                outside = True
                continue
            eligible.append(face)
        if eligible:
            return eligible, None, largest
        if too_small:
            return [], "Face is too far away", largest
        if outside:
            return [], "Face is outside the attendance area", largest
        return [], "No usable face", largest

    def _recognition_settings(self) -> tuple[dict[str, np.ndarray], dict[str, Any], float, int]:
        with self.state.lock:
            embeddings = dict(self.state.embeddings)
            cloud_settings = dict(self.state.config.get("settings") or {})
        module = sys.modules.get("__main__")
        floor = float(getattr(module, "REVIEW_THRESHOLD_FLOOR", 0.363))
        review_threshold = max(floor, float(cloud_settings.get("reviewThreshold", floor)))
        server_required = max(3, int(cloud_settings.get("confirmationFrames", 3)))
        local_required = int(getattr(module, "LOCAL_CONFIRMATION_FRAMES", server_required))
        return embeddings, cloud_settings, review_threshold, max(server_required, local_required)

    def process_camera(self, camera: dict[str, Any], now: float) -> None:
        """Process exactly one logical VisionTime camera using the USB webcam.

        Other configured CCTV records are deliberately ignored.  Their stream
        candidates are never consulted, so an unplugged USB camera cannot cause
        attendance to fall back to RTSP or MediaMTX.
        """

        primary_id = self._primary_camera_id()
        camera_id = str(camera.get("id") or "")
        if not primary_id:
            self._set_status(
                input="Attendance camera configuration unavailable",
                usbState="WAITING_FOR_CONFIG",
                motion="VisionTime has not supplied a branch attendance camera",
            )
            return
        if camera_id != primary_id:
            return

        self._reload_settings()
        settings = self.public_settings()
        camera_name = str(camera.get("name") or camera_id)
        capture = self._capture_for(camera, now)
        if capture is None:
            return

        sample_interval = float(settings["motionSampleSeconds"])
        if now - self.last_motion_check_at.get(camera_id, 0.0) < sample_interval:
            if capture.grab():
                self.state.read_failures[camera_id] = 0
            else:
                self._on_bad_frame(camera_id, camera_name, capture)
            return

        self.last_motion_check_at[camera_id] = now
        ok, frame = capture.read()
        if not ok or frame is None:
            self._on_bad_frame(camera_id, camera_name, capture)
            return

        observed_at = time.time()
        self.state.last_frame_at[camera_id] = observed_at
        self.state.read_failures[camera_id] = 0
        if camera_id not in self.state.camera_ready:
            self.state.camera_ready.add(camera_id)
            print(f"[branch-station] USB webcam video ready: {frame.shape[1]}x{frame.shape[0]}")

        motion_percent = self._motion_percent(frame, camera_id, settings)
        threshold = _motion_threshold_percent(int(settings["motionSensitivity"]))
        if not settings["motionEnabled"]:
            active = True
            motion_text = "Motion gate disabled; checking attendance area"
        else:
            if motion_percent is not None and motion_percent >= threshold:
                self.motion_streak[camera_id] = self.motion_streak.get(camera_id, 0) + 1
            elif motion_percent is not None:
                self.motion_streak[camera_id] = 0
            if self.motion_streak.get(camera_id, 0) >= int(settings["motionActivationFrames"]):
                self.motion_active_until[camera_id] = observed_at + int(settings["motionActiveSeconds"])
                self.motion_streak[camera_id] = 0
            active = observed_at <= self.motion_active_until.get(camera_id, 0.0)
            motion_text = "Motion detected; checking face" if active else "Idle; waiting for motion in attendance area"

        self._set_status(
            camera=camera_name,
            input=f"USB webcam: {self.webcam_label or self.webcam_device}",
            usbState="READY",
            motion=motion_text,
            motionPercent=round(motion_percent, 2) if motion_percent is not None else None,
            motionThresholdPercent=threshold,
            attendanceZone=f"Center {settings['attendanceZoneWidthPercent']}% × {settings['attendanceZoneHeightPercent']}%",
        )

        embeddings, cloud_settings, review_threshold, required_frames = self._recognition_settings()
        self._set_status(confirmationFrames=required_frames)
        if not embeddings:
            self._set_status(motion="No enrolled employee profile has synced yet")
            return
        if not active:
            if observed_at - self.state.last_detection_log.get(camera_id, 0.0) >= 15.0:
                print(f"[recognition] {camera_name}: idle; waiting for motion in attendance area")
                self.state.last_detection_log[camera_id] = observed_at
            return

        faces = self.state.engine.detect(frame)
        if not faces:
            if observed_at - self.state.last_detection_log.get(camera_id, 0.0) >= 10.0:
                print(f"[recognition] {camera_name}: video ready; waiting for a clear face")
                self.state.last_detection_log[camera_id] = observed_at
            return
        faces, ignored_reason, largest_face = self._eligible_faces(frame, faces, settings)
        self._set_status(lastFacePixels=round(largest_face, 1) if largest_face is not None else None)
        if not faces:
            if observed_at - self.state.last_detection_log.get(camera_id, 0.0) >= 7.0:
                print(f"[recognition] {camera_name}: {(ignored_reason or 'face ignored').lower()}")
                self.state.last_detection_log[camera_id] = observed_at
            return

        best_observed_score = -1.0
        matched = False
        for face in faces:
            try:
                native = self.state.engine.feature(frame, face)
            except (ValueError, cv2.error):
                continue
            query = np.zeros(512, dtype=np.float32)
            query[:128] = native
            best_employee = ""
            best_score = -1.0
            for employee_id, candidate in embeddings.items():
                score = float(np.dot(query, candidate))
                if score > best_score:
                    best_score = score
                    best_employee = employee_id
            best_observed_score = max(best_observed_score, best_score)
            self._set_status(lastSimilarity=round(best_score, 3))
            if not best_employee or best_score < review_threshold:
                continue

            matched = True
            key = (camera_id, best_employee)
            confirmation = self.state.confirmations[key]
            confirmation_window = max(15, int(settings["motionActiveSeconds"]))
            while confirmation and observed_at - confirmation[0][0] > confirmation_window:
                confirmation.popleft()
            confirmation.append((observed_at, best_score))
            if len(confirmation) < required_frames:
                self._set_status(motion=f"Identity match {len(confirmation)}/{required_frames}; keep facing camera")
                print(f"[recognition] {camera_name}: match {len(confirmation)}/{required_frames}, confidence {best_score:.3f}")
                continue

            stable_score = float(np.median([score for _, score in list(confirmation)[-required_frames:]]))
            cooldown = max(15, int(camera.get("cooldownSeconds", cloud_settings.get("cooldownSeconds", 90))))
            if observed_at - self.state.last_sent_at.get(key, 0.0) < cooldown:
                confirmation.clear()
                self._set_status(motion="Recently recorded; waiting for the next attendance action")
                continue

            event = {
                "sourceEventId": str(uuid.uuid4()),
                "cameraId": camera_id,
                "employeeId": best_employee,
                "capturedAt": datetime.now(timezone.utc).isoformat(),
                "confidence": round(stable_score, 6),
                "modelName": getattr(sys.modules.get("__main__"), "MODEL_NAME", "opencv-sface"),
                "modelVersion": getattr(sys.modules.get("__main__"), "MODEL_VERSION", "2021dec"),
                "confirmationFrames": required_frames,
                "liveness": "TEMPORAL_CONFIRMATION_ONLY",
            }
            self.state.last_sent_at[key] = observed_at
            confirmation.clear()
            self._set_status(
                motion="Submitting confirmed attendance event",
                lastAttendance="Sending attendance event",
                lastSimilarity=round(stable_score, 3),
                syncState="SENDING",
            )
            self.state.send_or_queue(event)
            # Stop expensive face work while the same person stays in front of
            # the camera.  The normal VisionTime cooldown remains enforced.
            self.motion_active_until[camera_id] = observed_at

        if not matched and observed_at - self.state.last_detection_log.get(camera_id, 0.0) >= 5.0:
            print(f"[recognition] {camera_name}: face detected, but similarity {best_observed_score:.3f} is below {review_threshold:.3f}")
            self.state.last_detection_log[camera_id] = observed_at

    # --------------------- Delivery status and Bluetooth voice ------------
    def _queue_path(self) -> Path:
        module = sys.modules.get("__main__")
        return Path(getattr(module, "QUEUE_PATH", DATA_DIRECTORY / "pending_events.jsonl"))

    def _pending_sync_count(self) -> int:
        try:
            return sum(1 for line in self._queue_path().read_text(encoding="utf-8").splitlines() if line.strip())
        except OSError:
            return 0

    def _employee_name(self, employee_id: str) -> str:
        with self.state.lock:
            employees = list(self.state.config.get("employees", []))
        for employee in employees:
            if not isinstance(employee, dict):
                continue
            if str(employee.get("employeeId") or employee.get("id") or "") != str(employee_id):
                continue
            for key in ("displayName", "fullName", "name", "employeeName"):
                value = str(employee.get(key) or "").strip()
                if value:
                    return value
            first = str(employee.get("firstName") or "").strip()
            last = str(employee.get("lastName") or "").strip()
            if first or last:
                return f"{first} {last}".strip()
        return "Employee"

    @staticmethod
    def _event_label(outcome: str, event_type: str) -> str:
        if outcome == "ACCEPTED":
            return "Time in accepted" if event_type == "TIME_IN" else "Time out accepted"
        if outcome == "REVIEW":
            return "Pending review; no time in/out was created"
        labels = {
            "MINIMUM_WORK_DURATION": "Minimum work duration has not been reached",
            "TOO_EARLY": "Too early; wait until the scheduled start time",
            "NON_WORK_DAY": "Today is not an assigned work day",
            "ALREADY_TIMED_IN": "Already timed in",
            "ALREADY_TIMED_OUT": "Already timed out",
            "DUPLICATE_COOLDOWN": "Already recorded recently",
            "REJECTED_LOW_CONFIDENCE": "Rejected by the VisionTime confidence rule",
            "UNAVAILABLE": "Attendance is unavailable for this camera or employee",
            "IDEMPOTENT": "Already sent previously; check its existing server decision",
            "INVALID": "Server rejected an invalid attendance event",
        }
        return labels.get(outcome, outcome.replace("_", " ").title() or "Unknown server result")

    @staticmethod
    def _voice_phrase(name: str, outcome: str, event_type: str) -> Optional[str]:
        if outcome == "ACCEPTED":
            action = "logged in" if event_type == "TIME_IN" else "logged out"
            return f"{name}, {action}. Attendance synced."
        if outcome == "REVIEW":
            return f"{name}, not logged in. Attendance needs review."
        if outcome == "MINIMUM_WORK_DURATION":
            return f"{name}, minimum work duration has not been reached."
        if outcome == "TOO_EARLY":
            return f"{name}, you are too early. Please wait until your scheduled start time."
        if outcome == "NON_WORK_DAY":
            return f"{name}, today is not your scheduled work day."
        if outcome == "ALREADY_TIMED_IN":
            return f"{name}, you are already logged in."
        if outcome == "ALREADY_TIMED_OUT":
            return f"{name}, you are already logged out."
        return None

    def _audio_identity(self) -> tuple[Optional[str], dict[str, str]]:
        environment = os.environ.copy()
        user = environment.get("VISIONTIME_AUDIO_USER", "").strip() or None
        runtime_dir = environment.get("VISIONTIME_AUDIO_RUNTIME_DIR", "").strip()
        if user:
            try:
                account = pwd.getpwnam(user)
            except KeyError:
                user = None
            else:
                environment["HOME"] = account.pw_dir
                environment["USER"] = account.pw_name
                environment["LOGNAME"] = account.pw_name
                if not runtime_dir:
                    runtime_dir = f"/run/user/{account.pw_uid}"
        if runtime_dir:
            environment["XDG_RUNTIME_DIR"] = runtime_dir
            socket = Path(runtime_dir) / "pulse" / "native"
            if socket.exists():
                environment["PULSE_SERVER"] = f"unix:{socket}"
        return user, environment

    @staticmethod
    def _audio_command(command: list[str], user: Optional[str], environment: dict[str, str]) -> tuple[list[str], dict[str, Any]]:
        if user and os.geteuid() == 0 and shutil.which("runuser"):
            exported = [
                f"HOME={environment.get('HOME', '')}",
                f"USER={environment.get('USER', user)}",
                f"LOGNAME={environment.get('LOGNAME', user)}",
                f"XDG_RUNTIME_DIR={environment.get('XDG_RUNTIME_DIR', '')}",
            ]
            pulse_server = environment.get("PULSE_SERVER", "")
            if pulse_server:
                exported.append(f"PULSE_SERVER={pulse_server}")
            return ["runuser", "-u", user, "--", "env", *exported, *command], {}
        return command, {"env": environment}

    def _play_jarvis_neural(self, message: str, user: Optional[str], environment: dict[str, str]) -> Optional[str]:
        try:
            import edge_tts
        except ImportError:
            return "edge-tts is not installed"
        if not shutil.which("ffplay"):
            return "ffplay is not installed"

        descriptor, file_name = tempfile.mkstemp(prefix="visiontime-voice-", suffix=".mp3")
        os.close(descriptor)
        audio_file = Path(file_name)
        try:
            os.chmod(audio_file, 0o644)
            voice = os.getenv("VISIONTIME_TTS_VOICE", "en-GB-RyanNeural")
            rate = os.getenv("VISIONTIME_TTS_RATE", "+0%")
            pitch = os.getenv("VISIONTIME_TTS_PITCH", "-3Hz")
            asyncio.run(edge_tts.Communicate(message, voice=voice, rate=rate, pitch=pitch).save(str(audio_file)))
            command, kwargs = self._audio_command(
                ["ffplay", "-nodisp", "-autoexit", "-loglevel", "error", "-nostats", str(audio_file)], user, environment
            )
            completed = subprocess.run(command, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=45, **kwargs)
            if completed.returncode == 0:
                self._set_status(voice=f"Jarvis neural voice played: {voice}")
                print(f"[voice] Jarvis neural announcement played: {voice}")
                return None
            detail = completed.stderr.decode("utf-8", "replace").strip()
            return detail or f"ffplay exited with {completed.returncode}"
        except Exception as error:
            return str(error)
        finally:
            try:
                audio_file.unlink(missing_ok=True)
            except OSError:
                pass

    def _speak_espeak(self, message: str, user: Optional[str], environment: dict[str, str]) -> None:
        if not shutil.which("espeak-ng"):
            self._set_status(voice="Voice unavailable: espeak-ng is not installed")
            return
        source_command, source_kwargs = self._audio_command(
            ["espeak-ng", "--stdout", "-v", os.getenv("VISIONTIME_TTS_VOICE", "en-gb+m3"), "-s", os.getenv("VISIONTIME_TTS_SPEED", "145"), message],
            user,
            environment,
        )
        players = [player for player in ("paplay", "aplay") if shutil.which(player)]
        if not players:
            self._set_status(voice="Voice unavailable: no audio player was found")
            return
        for player_name in players:
            source: Optional[subprocess.Popen[bytes]] = None
            player: Optional[subprocess.Popen[bytes]] = None
            try:
                source = subprocess.Popen(source_command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, **source_kwargs)
                player_command, player_kwargs = self._audio_command(
                    [player_name] if player_name == "paplay" else [player_name, "-q"], user, environment
                )
                player = subprocess.Popen(player_command, stdin=source.stdout, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, **player_kwargs)
                if source.stdout is not None:
                    source.stdout.close()
                player.communicate(timeout=25)
                source.communicate(timeout=5)
                if player.returncode == 0 and source.returncode == 0:
                    self._set_status(voice=f"Voice played through {player_name}")
                    print(f"[voice] Announcement played through {player_name}")
                    return
            except (OSError, ValueError, subprocess.SubprocessError) as error:
                self._set_status(voice=f"Voice failed: {str(error)[:120]}")
            finally:
                for process in (player, source):
                    if process is not None and process.poll() is None:
                        process.kill()

    def _speak_worker(self, message: str) -> None:
        user, environment = self._audio_identity()
        engine = os.getenv("VISIONTIME_TTS_ENGINE", "espeak").strip().lower()
        if engine in {"edge", "jarvis", "neural"}:
            reason = self._play_jarvis_neural(message, user, environment)
            if reason is None:
                return
            self._set_status(voice=f"Jarvis voice unavailable: {reason[:120]}")
            print(f"[voice] Jarvis neural announcement was not played: {reason}")
            return
        self._speak_espeak(message, user, environment)

    def speak(self, message: str, *, force: bool = False) -> None:
        if os.getenv("VISIONTIME_VOICE_ENABLED", "1").strip().lower() in {"0", "false", "no", "off"}:
            self._set_status(voice="Voice is disabled by VISIONTIME_VOICE_ENABLED")
            return
        now = time.monotonic()
        with self.voice_lock:
            if not force and now - self.last_voice_at < 1.5:
                return
            self.last_voice_at = now
        self._set_status(voice="Playing attendance announcement")
        threading.Thread(target=self._speak_worker, args=(message,), name="visiontime-attendance-voice", daemon=True).start()

    def record_delivery(self, events: list[dict[str, Any]], retry: list[dict[str, Any]], results: list[dict[str, Any]]) -> None:
        retry_ids = {str(item.get("sourceEventId") or "") for item in retry}
        if retry_ids:
            self._set_status(
                lastAttendance="Attendance queued locally; it will sync automatically",
                syncState="QUEUED",
                pendingSync=self._pending_sync_count() + len(retry_ids),
            )
            print("[attendance] Event queued locally; waiting to sync with VisionTime")

        events_by_id = {str(item.get("sourceEventId") or ""): item for item in events}
        for result in results:
            event = events_by_id.get(str(result.get("sourceEventId") or ""), {})
            name = self._employee_name(str(event.get("employeeId") or ""))
            outcome = str(result.get("outcome") or "UNKNOWN")
            event_type = str(result.get("eventType") or "")
            label = self._event_label(outcome, event_type)
            sync_state = "SYNCED" if outcome == "ACCEPTED" else "SERVER_RESPONSE"
            self._set_status(
                lastAttendance=f"{name}: {label}",
                syncState=sync_state,
                pendingSync=self._pending_sync_count(),
            )
            print(f"[attendance] {sync_state}: {name} — {label}")
            phrase = self._voice_phrase(name, outcome, event_type)
            if phrase:
                self.speak(phrase)

    def record_delivery_error(self, error: Exception) -> None:
        self._set_status(
            lastAttendance="Cloud connection failed; attendance will be queued locally",
            syncState="QUEUED",
            pendingSync=self._pending_sync_count() + 1,
        )
        print(f"[attendance] Cloud request failed; queueing locally: {error}")

    # --------------------------- Local HTTP API ---------------------------
    def public_status(self) -> dict[str, Any]:
        with self.lock:
            snapshot = dict(self.status)
        snapshot["pendingSync"] = self._pending_sync_count()
        snapshot["settings"] = self.public_settings()
        snapshot["stationVersion"] = STATION_VERSION
        snapshot["localOnly"] = True
        snapshot["previewEnabled"] = False
        return snapshot


def _route_exists(app: Any, path: str) -> bool:
    return any(getattr(route, "path", None) == path for route in app.routes)


def install_branch_station(app: Any, state: Any) -> None:
    """Install the USB-only attendance loop and compact local API."""

    if getattr(state, "_visiontime_branch_station_installed", False):
        return
    runtime = BranchStationRuntime(state)
    state._visiontime_original_process_camera = state.process_camera
    state._visiontime_branch_station_runtime = runtime
    state.process_camera = lambda camera, now: runtime.process_camera(camera, now)

    original_post_events = state.post_events

    def post_events_with_feedback(events: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        try:
            retry, results = original_post_events(events)
        except Exception as error:
            runtime.record_delivery_error(error)
            raise
        runtime.record_delivery(events, retry, results)
        return retry, results

    state._visiontime_original_post_events = original_post_events
    state.post_events = post_events_with_feedback
    state._visiontime_branch_station_installed = True

    if not _route_exists(app, "/api/branch-station/status"):
        @app.get("/api/branch-station/status", include_in_schema=False)
        def branch_station_status():
            return runtime.public_status()

    if not _route_exists(app, "/api/branch-station/settings"):
        @app.post("/api/branch-station/settings", include_in_schema=False)
        def update_branch_station_settings(payload: BranchStationUpdate):
            try:
                values = payload.model_dump(exclude_unset=True) if hasattr(payload, "model_dump") else payload.dict(exclude_unset=True)
                return {"ok": True, "settings": runtime.update_settings(values)}
            except ValueError as error:
                raise HTTPException(status_code=422, detail=str(error)) from error

    if not _route_exists(app, "/api/branch-station/settings/defaults"):
        @app.post("/api/branch-station/settings/defaults", include_in_schema=False)
        def reset_branch_station_settings():
            return {"ok": True, "settings": runtime.reset_settings()}

    if not _route_exists(app, "/api/branch-station/voice-test"):
        @app.post("/api/branch-station/voice-test", include_in_schema=False)
        def branch_station_voice_test():
            runtime.speak("VisionTime Branch Workstation speaker test.", force=True)
            return {"ok": True, "message": "Speaker test requested."}

    print(f"[branch-station] USB-only attendance module ready (v{STATION_VERSION}); CCTV fallback and preview are disabled")
