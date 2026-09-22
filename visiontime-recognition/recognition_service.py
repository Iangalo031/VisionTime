from __future__ import annotations

import base64
import json
import os
import re
import signal
import threading
import time
import uuid
from collections import defaultdict, deque
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

# Keep RTSP reads bounded and prefer TCP before OpenCV loads FFmpeg.
os.environ.setdefault(
    "OPENCV_FFMPEG_CAPTURE_OPTIONS",
    "rtsp_transport;tcp|stimeout;5000000|max_delay;500000",
)

import cv2
import numpy as np
import requests
import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field


VERSION = "phase6-1.0.2"
MODEL_NAME = "opencv-sface"
MODEL_VERSION = "2021dec"
DIRECTORY = Path(__file__).resolve().parent
MODEL_DIRECTORY = DIRECTORY / "models"
DATA_DIRECTORY = DIRECTORY / "data"
DETECTOR_PATH = MODEL_DIRECTORY / "face_detection_yunet_2023mar.onnx"
RECOGNIZER_PATH = MODEL_DIRECTORY / "face_recognition_sface_2021dec.onnx"
QUEUE_PATH = DATA_DIRECTORY / "pending_events.jsonl"
TOKEN_PATTERN = re.compile(r"^vta_[A-Za-z0-9_-]{40,60}$")
ENROLLMENT_TOKEN_PATTERN = re.compile(r"^vte_[A-Za-z0-9_-]{40,60}$")


def load_env_file(path: Path) -> None:
    if not path.exists():
        return
    for raw_line in path.read_text(encoding="utf-8-sig").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip("\"'")
        if key and key not in os.environ:
            os.environ[key] = value


load_env_file(DIRECTORY.parent / "visiontime-edge" / ".env.edge")
load_env_file(DIRECTORY / ".env.recognition")

APP_URL = os.getenv("VISIONTIME_APP_URL", "http://localhost:3000").rstrip("/")
AGENT_TOKEN = os.getenv("VISIONTIME_AGENT_TOKEN", "")
SERVICE_HOST = os.getenv("VISIONTIME_RECOGNITION_HOST", "127.0.0.1")
SERVICE_PORT = int(os.getenv("VISIONTIME_RECOGNITION_PORT", "8787"))
MEDIAMTX_RTSP_PORT = int(os.getenv("VISIONTIME_MEDIAMTX_RTSP_PORT", "8554"))
FRAME_INTERVAL_SECONDS = max(0.5, float(os.getenv("VISIONTIME_FRAME_INTERVAL_SECONDS", "0.5")))
# Enrollment/configuration changes are not time-critical for a branch station.
# Actual accepted attendance events still post immediately; only the next
# configuration pull is deferred to reduce hosted API traffic.
CONFIG_REFRESH_SECONDS = max(15.0, float(os.getenv("VISIONTIME_CONFIG_REFRESH_SECONDS", "900")))
QUEUE_RETRY_SECONDS = max(5.0, float(os.getenv("VISIONTIME_QUEUE_RETRY_SECONDS", "15")))


def validate_environment() -> None:
    if not TOKEN_PATTERN.fullmatch(AGENT_TOKEN):
        raise RuntimeError(
            "VISIONTIME_AGENT_TOKEN is missing or invalid. Keep the Phase 5 "
            "visiontime-edge\\.env.edge file beside this folder."
        )
    parsed = urlparse(APP_URL)
    if parsed.scheme not in {"http", "https"}:
        raise RuntimeError("VISIONTIME_APP_URL must be an HTTP or HTTPS address.")
    if parsed.scheme != "https" and parsed.hostname not in {"localhost", "127.0.0.1"}:
        raise RuntimeError("VISIONTIME_APP_URL must use HTTPS outside localhost.")
    if SERVICE_HOST not in {"127.0.0.1", "localhost"}:
        raise RuntimeError("The recognition service must listen on localhost only.")
    if not 1 <= MEDIAMTX_RTSP_PORT <= 65535:
        raise RuntimeError("VISIONTIME_MEDIAMTX_RTSP_PORT must be a valid TCP port.")
    if not DETECTOR_PATH.exists() or not RECOGNIZER_PATH.exists():
        raise RuntimeError("Recognition models are missing. Run setup-recognition.cmd first.")


def api_origin() -> str:
    parsed = urlparse(APP_URL)
    port = f":{parsed.port}" if parsed.port else ""
    return f"{parsed.scheme}://{parsed.hostname}{port}"


allowed_origins = {api_origin()}
parsed_app = urlparse(APP_URL)
if parsed_app.hostname in {"localhost", "127.0.0.1"}:
    alternate = "127.0.0.1" if parsed_app.hostname == "localhost" else "localhost"
    port = f":{parsed_app.port}" if parsed_app.port else ""
    allowed_origins.add(f"{parsed_app.scheme}://{alternate}{port}")

app = FastAPI(title="VisionTime Local Recognition", version=VERSION, docs_url=None, redoc_url=None)
app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(allowed_origins),
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)


class EnrollmentRequest(BaseModel):
    enrollmentToken: str = Field(min_length=44, max_length=64)
    samples: list[str] = Field(min_length=5, max_length=5)


class VisionTimeApi:
    def __init__(self) -> None:
        self.session = requests.Session()
        self.session.headers.update(
            {"Authorization": f"Bearer {AGENT_TOKEN}", "Content-Type": "application/json"}
        )

    def request(self, method: str, path: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
        response = self.session.request(
            method,
            f"{APP_URL}{path}",
            json=payload,
            timeout=(5, 20),
        )
        try:
            body = response.json()
        except ValueError:
            body = {}
        if not response.ok:
            raise RuntimeError(str(body.get("message") or f"VisionTime API returned {response.status_code}"))
        return body


class FaceEngine:
    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.detector = cv2.FaceDetectorYN.create(
            str(DETECTOR_PATH), "", (320, 320), 0.85, 0.3, 5000
        )
        self.recognizer = cv2.FaceRecognizerSF.create(str(RECOGNIZER_PATH), "")

    def detect(self, frame: np.ndarray) -> list[np.ndarray]:
        height, width = frame.shape[:2]
        with self.lock:
            self.detector.setInputSize((width, height))
            _, faces = self.detector.detect(frame)
        if faces is None:
            return []
        return [face for face in faces if len(face) >= 15]

    def feature(self, frame: np.ndarray, face: np.ndarray) -> np.ndarray:
        with self.lock:
            aligned = self.recognizer.alignCrop(frame, face)
            feature = self.recognizer.feature(aligned).flatten().astype(np.float32)
        norm = float(np.linalg.norm(feature))
        if norm <= 1e-8:
            raise ValueError("Face feature was empty.")
        return feature / norm

    def enrollment_feature(self, frame: np.ndarray) -> tuple[np.ndarray, dict[str, float]]:
        faces = self.detect(frame)
        if len(faces) != 1:
            raise ValueError("Each sample must show exactly one face.")
        face = faces[0]
        x, y, width, height = [float(value) for value in face[:4]]
        score = float(face[-1])
        minimum_face_size = min(width, height)
        if minimum_face_size < 80:
            raise ValueError("Move closer to the webcam so the face is larger.")
        x1, y1 = max(0, int(x)), max(0, int(y))
        x2 = min(frame.shape[1], int(x + width))
        y2 = min(frame.shape[0], int(y + height))
        crop = frame[y1:y2, x1:x2]
        if crop.size == 0:
            raise ValueError("The detected face was outside the sample.")
        blur = float(cv2.Laplacian(cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY), cv2.CV_64F).var())
        if blur < 35:
            raise ValueError("The sample is blurry. Hold still and capture it again.")
        quality = min(
            1.0,
            max(0.0, 0.50 * score + 0.25 * min(blur / 180.0, 1.0) + 0.25 * min(minimum_face_size / 220.0, 1.0)),
        )
        return self.feature(frame, face), {
            "detectorConfidence": round(score, 5),
            "blurVariance": round(blur, 2),
            "minimumFacePixels": round(minimum_face_size, 1),
            "quality": round(quality, 5),
        }


def decode_sample(data_url: str) -> np.ndarray:
    if not data_url.startswith("data:image/jpeg;base64,"):
        raise ValueError("Only JPEG webcam samples are accepted.")
    encoded = data_url.split(",", 1)[1]
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (ValueError, base64.binascii.Error) as error:
        raise ValueError("A webcam sample could not be decoded.") from error
    if not raw or len(raw) > 2_500_000:
        raise ValueError("A webcam sample is empty or too large.")
    frame = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
    if frame is None or frame.shape[0] < 160 or frame.shape[1] < 160:
        raise ValueError("A webcam sample has an invalid image size.")
    return frame


def pad_embedding(feature: np.ndarray) -> list[float]:
    if feature.size != 128:
        raise ValueError("Unexpected SFace embedding size.")
    padded = np.zeros(512, dtype=np.float32)
    padded[:128] = feature
    return [round(float(value), 9) for value in padded]


class RecognitionState:
    def __init__(self, engine: FaceEngine) -> None:
        self.engine = engine
        self.api = VisionTimeApi()
        self.lock = threading.RLock()
        self.stop_event = threading.Event()
        self.config: dict[str, Any] = {"settings": {}, "cameras": [], "employees": []}
        self.embeddings: dict[str, np.ndarray] = {}
        self.captures: dict[str, cv2.VideoCapture] = {}
        self.last_frame_at: dict[str, float] = {}
        self.read_failures: dict[str, int] = {}
        self.camera_ready: set[str] = set()
        self.last_detection_log: dict[str, float] = {}
        self.confirmations: dict[tuple[str, str], deque[tuple[float, float]]] = defaultdict(deque)
        self.last_sent_at: dict[tuple[str, str], float] = {}
        self.last_config_at = 0.0
        self.last_queue_at = 0.0
        self.last_error = ""
        self.thread: threading.Thread | None = None

    def start(self) -> None:
        DATA_DIRECTORY.mkdir(parents=True, exist_ok=True)
        self.thread = threading.Thread(target=self.run, name="recognition-loop", daemon=True)
        self.thread.start()

    def stop(self) -> None:
        self.stop_event.set()
        if self.thread and self.thread.is_alive():
            self.thread.join(timeout=5)
        for capture in self.captures.values():
            capture.release()
        self.captures.clear()

    def health(self) -> dict[str, Any]:
        with self.lock:
            cameras = len(self.config.get("cameras", []))
            employees = len(self.embeddings)
            last_sync = self.last_config_at
            error = self.last_error
        return {
            "ok": True,
            "service": "VisionTime Local Recognition",
            "version": VERSION,
            "modelReady": True,
            "model": f"{MODEL_NAME}-{MODEL_VERSION}",
            "cameraCount": cameras,
            "employeeCount": employees,
            "lastConfigSyncAt": datetime.fromtimestamp(last_sync, timezone.utc).isoformat() if last_sync else None,
            "lastError": error or None,
        }

    def refresh_config(self) -> None:
        body = self.api.request("GET", "/api/edge/recognition/config")
        embeddings: dict[str, np.ndarray] = {}
        for employee in body.get("employees", []):
            try:
                values = json.loads(employee["embedding"])
                vector = np.asarray(values, dtype=np.float32)
                if vector.size != 512:
                    continue
                norm = float(np.linalg.norm(vector))
                if norm <= 1e-8:
                    continue
                embeddings[str(employee["employeeId"])] = vector / norm
            except (KeyError, TypeError, ValueError, json.JSONDecodeError):
                continue
        with self.lock:
            self.config = body
            self.embeddings = embeddings
            self.last_config_at = time.time()
            self.last_error = ""
        active_ids = {str(camera.get("id")) for camera in body.get("cameras", [])}
        for camera_id in list(self.captures):
            if camera_id not in active_ids:
                self.captures.pop(camera_id).release()
                self.last_frame_at.pop(camera_id, None)
                self.read_failures.pop(camera_id, None)
                self.camera_ready.discard(camera_id)
                self.last_detection_log.pop(camera_id, None)
        print(f"[config] {len(active_ids)} camera(s), {len(embeddings)} enrolled employee(s)")

    def stream_candidates(self, camera: dict[str, Any]) -> list[tuple[str, str]]:
        candidates: list[tuple[str, str]] = []
        preview_url = str(camera.get("previewUrl") or "")
        if preview_url:
            parsed = urlparse(preview_url)
            if parsed.hostname in {"localhost", "127.0.0.1"} and parsed.path.endswith("/index.m3u8"):
                media_path = parsed.path.removesuffix("/index.m3u8")
                if media_path:
                    candidates.append((f"rtsp://127.0.0.1:{MEDIAMTX_RTSP_PORT}{media_path}", "local MediaMTX"))
        candidates.append((str(camera["rtspUrl"]), "camera"))
        return candidates

    def capture_for(self, camera: dict[str, Any]) -> cv2.VideoCapture | None:
        camera_id = str(camera["id"])
        capture = self.captures.get(camera_id)
        if capture is not None and capture.isOpened():
            return capture
        if capture is not None:
            capture.release()
        camera_name = str(camera.get("name", camera_id))
        for stream_url, source_name in self.stream_candidates(camera):
            print(f"[camera] Connecting to {camera_name} through {source_name}")
            capture = cv2.VideoCapture(stream_url, cv2.CAP_FFMPEG)
            capture.set(cv2.CAP_PROP_BUFFERSIZE, 1)
            if capture.isOpened():
                self.captures[camera_id] = capture
                self.read_failures[camera_id] = 0
                return capture
            capture.release()
        self.captures.pop(camera_id, None)
        return None

    def process_camera(self, camera: dict[str, Any], now: float) -> None:
        camera_id = str(camera.get("id", ""))
        camera_name = str(camera.get("name", camera_id))
        capture = self.capture_for(camera)
        if capture is None:
            return
        # A live H.264 stream must be consumed continuously. The previous worker
        # returned before reading during the sampling delay, which allowed old
        # packets to collect and could produce corrupted/stale decoded frames.
        # Grab and discard intermediate frames so recognition always receives a
        # recent clean frame without running the face model on every camera FPS.
        recognition_due = (
            camera_id not in self.camera_ready
            or now - self.last_frame_at.get(camera_id, 0.0) >= FRAME_INTERVAL_SECONDS
        )
        if not recognition_due:
            if capture.grab():
                self.read_failures[camera_id] = 0
                return
            failures = self.read_failures.get(camera_id, 0) + 1
            self.read_failures[camera_id] = failures
            if failures >= 40:
                print(f"[camera] {camera_name} stream stalled; reconnecting")
                capture.release()
                self.captures.pop(camera_id, None)
                self.read_failures.pop(camera_id, None)
                self.camera_ready.discard(camera_id)
            return
        ok, frame = capture.read()
        if not ok or frame is None:
            failures = self.read_failures.get(camera_id, 0) + 1
            self.read_failures[camera_id] = failures
            # Some H.264 streams need time to reach a complete keyframe. Keep the
            # same RTSP session alive instead of reconnecting after one bad packet.
            if failures >= 40:
                print(f"[camera] {camera_name} did not produce a valid frame; reconnecting")
                capture.release()
                self.captures.pop(camera_id, None)
                self.read_failures.pop(camera_id, None)
                self.camera_ready.discard(camera_id)
            return
        observed_at = time.time()
        self.last_frame_at[camera_id] = observed_at
        self.read_failures[camera_id] = 0
        if camera_id not in self.camera_ready:
            self.camera_ready.add(camera_id)
            print(f"[camera] {camera_name} video ready: {frame.shape[1]}x{frame.shape[0]}")
        with self.lock:
            embeddings = dict(self.embeddings)
            settings = dict(self.config.get("settings") or {})
        if not embeddings:
            return
        review_threshold = float(settings.get("reviewThreshold", 0.363))
        required_frames = max(1, int(settings.get("confirmationFrames", 3)))
        faces = self.engine.detect(frame)
        if not faces:
            if observed_at - self.last_detection_log.get(camera_id, 0.0) >= 10.0:
                print(f"[recognition] {camera_name}: video ready; waiting for a clear face")
                self.last_detection_log[camera_id] = observed_at
            return
        best_observed_score = -1.0
        matched = False
        for face in faces:
            try:
                native = self.engine.feature(frame, face)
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
            if not best_employee or best_score < review_threshold:
                continue
            matched = True
            key = (camera_id, best_employee)
            confirmation = self.confirmations[key]
            while confirmation and observed_at - confirmation[0][0] > 5.0:
                confirmation.popleft()
            confirmation.append((observed_at, best_score))
            if len(confirmation) < required_frames:
                print(f"[recognition] {camera_name}: match {len(confirmation)}/{required_frames}, confidence {best_score:.3f}")
                continue
            # Use the median of the required matching frames instead of trusting
            # only the final frame. This rejects one-frame spikes and avoids one
            # slightly blurred last frame lowering an otherwise stable match.
            stable_score = float(np.median([score for _, score in list(confirmation)[-required_frames:]]))
            cooldown = max(15, int(camera.get("cooldownSeconds", settings.get("cooldownSeconds", 90))))
            if observed_at - self.last_sent_at.get(key, 0.0) < cooldown:
                confirmation.clear()
                continue
            event = {
                "sourceEventId": str(uuid.uuid4()),
                "cameraId": camera_id,
                "employeeId": best_employee,
                "capturedAt": datetime.now(timezone.utc).isoformat(),
                "confidence": round(stable_score, 6),
                "modelName": MODEL_NAME,
                "modelVersion": MODEL_VERSION,
                "confirmationFrames": required_frames,
                "liveness": "TEMPORAL_CONFIRMATION_ONLY",
            }
            self.last_sent_at[key] = observed_at
            confirmation.clear()
            self.send_or_queue(event)
        if not matched and observed_at - self.last_detection_log.get(camera_id, 0.0) >= 5.0:
            print(
                f"[recognition] {camera_name}: face detected, but similarity "
                f"{best_observed_score:.3f} is below {review_threshold:.3f}"
            )
            self.last_detection_log[camera_id] = observed_at

    def post_events(self, events: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        response = self.api.request(
            "POST",
            "/api/edge/recognition/events",
            {"workerVersion": VERSION, "detections": events},
        )
        results = {str(item.get("sourceEventId")): item for item in response.get("results", [])}
        retry: list[dict[str, Any]] = []
        accepted: list[dict[str, Any]] = []
        for event in events:
            result = results.get(str(event["sourceEventId"]), {})
            if result.get("outcome") == "SERVER_ERROR" or not result:
                retry.append(event)
            else:
                accepted.append(result)
        return retry, accepted

    def send_or_queue(self, event: dict[str, Any]) -> None:
        try:
            retry, results = self.post_events([event])
            if retry:
                self.append_queue(retry)
            for result in results:
                print(f"[attendance] {result.get('outcome')} {result.get('eventType', '')}".rstrip())
        except (requests.RequestException, RuntimeError) as error:
            self.append_queue([event])
            self.last_error = str(error)
            print("[attendance] Cloud unavailable; event queued locally.")

    def append_queue(self, events: list[dict[str, Any]]) -> None:
        if not events:
            return
        DATA_DIRECTORY.mkdir(parents=True, exist_ok=True)
        with QUEUE_PATH.open("a", encoding="utf-8") as handle:
            for event in events:
                handle.write(json.dumps(event, separators=(",", ":")) + "\n")

    def flush_queue(self) -> None:
        if not QUEUE_PATH.exists():
            return
        pending: list[dict[str, Any]] = []
        for line in QUEUE_PATH.read_text(encoding="utf-8").splitlines():
            try:
                item = json.loads(line)
                if isinstance(item, dict):
                    pending.append(item)
            except json.JSONDecodeError:
                continue
        if not pending:
            QUEUE_PATH.unlink(missing_ok=True)
            return
        remaining: list[dict[str, Any]] = []
        try:
            for offset in range(0, len(pending), 25):
                retry, _ = self.post_events(pending[offset:offset + 25])
                remaining.extend(retry)
        except (requests.RequestException, RuntimeError):
            return
        temporary = QUEUE_PATH.with_suffix(".tmp")
        if remaining:
            temporary.write_text(
                "".join(json.dumps(item, separators=(",", ":")) + "\n" for item in remaining),
                encoding="utf-8",
            )
            temporary.replace(QUEUE_PATH)
        else:
            QUEUE_PATH.unlink(missing_ok=True)
        if len(remaining) < len(pending):
            print(f"[attendance] Synced {len(pending) - len(remaining)} queued event(s)")

    def run(self) -> None:
        while not self.stop_event.is_set():
            now = time.time()
            if now - self.last_config_at >= CONFIG_REFRESH_SECONDS:
                try:
                    self.refresh_config()
                except (requests.RequestException, RuntimeError) as error:
                    self.last_error = str(error)
                    print(f"[config] {error}")
                    self.last_config_at = now - CONFIG_REFRESH_SECONDS + 10
            if now - self.last_queue_at >= QUEUE_RETRY_SECONDS:
                self.flush_queue()
                self.last_queue_at = now
            with self.lock:
                cameras = list(self.config.get("cameras", []))
            for camera in cameras:
                if self.stop_event.is_set():
                    break
                try:
                    self.process_camera(camera, now)
                except (cv2.error, KeyError, TypeError, ValueError) as error:
                    self.last_error = f"Camera processing error: {error}"
            self.stop_event.wait(0.1)


validate_environment()
engine = FaceEngine()
state = RecognitionState(engine)


@app.get("/health")
def health() -> dict[str, Any]:
    return state.health()


@app.post("/enroll")
def enroll(request: EnrollmentRequest) -> dict[str, Any]:
    if not ENROLLMENT_TOKEN_PATTERN.fullmatch(request.enrollmentToken):
        raise HTTPException(status_code=400, detail="Invalid or expired enrollment request.")
    features: list[np.ndarray] = []
    qualities: list[dict[str, float]] = []
    failures: list[str] = []
    for index, sample in enumerate(request.samples):
        try:
            frame = decode_sample(sample)
            feature, quality = engine.enrollment_feature(frame)
            features.append(feature)
            qualities.append(quality)
        except (ValueError, cv2.error) as error:
            failures.append(f"Sample {index + 1}: {error}")
    if len(features) < 3:
        message = failures[0] if failures else "At least three high-quality samples are required."
        raise HTTPException(status_code=422, detail=message)
    average = np.mean(np.stack(features), axis=0).astype(np.float32)
    norm = float(np.linalg.norm(average))
    if norm <= 1e-8:
        raise HTTPException(status_code=422, detail="The samples could not produce a stable profile.")
    average /= norm
    quality_score = float(np.mean([quality["quality"] for quality in qualities]))
    try:
        completion = state.api.request(
            "POST",
            "/api/edge/face-enrollment/complete",
            {
                "enrollmentToken": request.enrollmentToken,
                "embedding": pad_embedding(average),
                "sampleCount": len(features),
                "qualityScore": round(quality_score, 5),
                "sampleQuality": {
                    "validSamples": len(features),
                    "rejectedSamples": len(failures),
                    "samples": qualities,
                },
                "modelName": MODEL_NAME,
                "modelVersion": MODEL_VERSION,
            },
        )
    except (requests.RequestException, RuntimeError) as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    # Refresh quickly so the new profile is available to camera processing.
    state.last_config_at = 0.0
    return {
        "ok": True,
        "message": "Face enrollment completed.",
        "sampleCount": completion.get("sampleCount", len(features)),
        "qualityScore": completion.get("qualityScore", round(quality_score, 5)),
        "warnings": failures,
    }


def shutdown_handler(*_: Any) -> None:
    state.stop()


if __name__ == "__main__":
    signal.signal(signal.SIGINT, shutdown_handler)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, shutdown_handler)
    state.start()
    print(f"[recognition] VisionTime {VERSION} connecting to {APP_URL}")
    print(f"[recognition] Local enrollment service: http://{SERVICE_HOST}:{SERVICE_PORT}")
    try:
        uvicorn.run(app, host=SERVICE_HOST, port=SERVICE_PORT, log_level="warning")
    finally:
        state.stop()
