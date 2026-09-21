#!/usr/bin/env bash
# VisionTime Branch Workstation installer
#
# Installs USB-webcam-only attendance on the Pi.  It safely replaces the older
# Camera Control hook when present, but leaves the hosted VisionTime app,
# enrollment models, agent token, queued events, CCTV credentials, and
# MediaMTX installation untouched.  The attendance worker simply stops using
# RTSP/MediaMTX as an input.

set -Eeuo pipefail

PAYLOAD_DIR="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
VISIONTIME_ROOT="${VISIONTIME_ROOT:-/opt/visiontime-pi3}"
RECOGNITION_DIR="$VISIONTIME_ROOT/visiontime-recognition"
SERVICE_FILE="$RECOGNITION_DIR/recognition_service.py"
STATION_FILE="$RECOGNITION_DIR/visiontime_branch_station.py"
PYTHON_BIN="$VISIONTIME_ROOT/venv/bin/python"
SERVICE_NAME="visiontime-recognition"
DROPIN_DIR="/etc/systemd/system/${SERVICE_NAME}.service.d"
USB_DROPIN="$DROPIN_DIR/visiontime-branch-station-usb.conf"
AUDIO_DROPIN="$DROPIN_DIR/visiontime-branch-station-audio.conf"
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_DIR="$RECOGNITION_DIR/backups/branch-workstation-$STAMP"
SOURCE_PATCHED=0
MODULE_INSTALLED=0
MODULE_EXISTED=0
USB_DROPIN_INSTALLED=0
USB_DROPIN_EXISTED=0
AUDIO_DROPIN_INSTALLED=0
AUDIO_DROPIN_EXISTED=0
DESKTOP_ICON_REMOVED=0
LAUNCHER_REMOVED=0
SERVICE_WAS_ACTIVE=0
INSTALL_USER=""
USER_HOME=""

say() { printf '\n[VisionTime Branch Workstation] %s\n' "$*"; }
die() { printf '\n[VisionTime Branch Workstation] ERROR: %s\n' "$*" >&2; exit 1; }

[[ "${EUID:-$(id -u)}" -eq 0 ]] || die "Run this installer with sudo."
[[ -f "$PAYLOAD_DIR/visiontime_branch_station.py" ]] || die "Installer payload is incomplete."
[[ -f "$SERVICE_FILE" ]] || die "Could not find $SERVICE_FILE"
[[ -x "$PYTHON_BIN" ]] || die "Could not find the VisionTime virtualenv Python at $PYTHON_BIN"
command -v systemctl >/dev/null 2>&1 || die "systemctl is required on the Raspberry Pi."

rollback() {
  local exit_code=$?
  trap - ERR
  if [[ -d "$BACKUP_DIR" ]]; then
    say "A check failed. Restoring the previous recognition setup."
    if [[ "$SOURCE_PATCHED" -eq 1 ]]; then
      cp -a "$BACKUP_DIR/recognition_service.py" "$SERVICE_FILE"
    fi
    if [[ "$MODULE_INSTALLED" -eq 1 ]]; then
      if [[ "$MODULE_EXISTED" -eq 1 ]]; then
        cp -a "$BACKUP_DIR/visiontime_branch_station.py" "$STATION_FILE"
      else
        rm -f "$STATION_FILE"
      fi
    fi
    if [[ "$USB_DROPIN_INSTALLED" -eq 1 ]]; then
      if [[ "$USB_DROPIN_EXISTED" -eq 1 ]]; then
        cp -a "$BACKUP_DIR/visiontime-branch-station-usb.conf" "$USB_DROPIN"
      else
        rm -f "$USB_DROPIN"
      fi
    fi
    if [[ "$AUDIO_DROPIN_INSTALLED" -eq 1 ]]; then
      if [[ "$AUDIO_DROPIN_EXISTED" -eq 1 ]]; then
        cp -a "$BACKUP_DIR/visiontime-branch-station-audio.conf" "$AUDIO_DROPIN"
      else
        rm -f "$AUDIO_DROPIN"
      fi
    fi
    if [[ "$DESKTOP_ICON_REMOVED" -eq 1 && -n "$USER_HOME" && -f "$BACKUP_DIR/VisionTime Camera Control.desktop" ]]; then
      install -d -o "$INSTALL_USER" -g "$(id -gn "$INSTALL_USER")" "$USER_HOME/Desktop"
      cp -a "$BACKUP_DIR/VisionTime Camera Control.desktop" "$USER_HOME/Desktop/VisionTime Camera Control.desktop"
      chown "$INSTALL_USER:$(id -gn "$INSTALL_USER")" "$USER_HOME/Desktop/VisionTime Camera Control.desktop"
    fi
    if [[ "$LAUNCHER_REMOVED" -eq 1 && -f "$BACKUP_DIR/visiontime-camera-control" ]]; then
      cp -a "$BACKUP_DIR/visiontime-camera-control" /usr/local/bin/visiontime-camera-control
    fi
    systemctl daemon-reload || true
    if [[ "$SERVICE_WAS_ACTIVE" -eq 1 ]]; then
      systemctl restart "$SERVICE_NAME" || true
    else
      systemctl stop "$SERVICE_NAME" || true
    fi
  fi
  exit "$exit_code"
}
trap rollback ERR

say "Checking the Pi recognition runtime"
"$PYTHON_BIN" - <<'PY'
import cv2
import fastapi
if not hasattr(cv2, "FaceDetectorYN") or not hasattr(cv2, "FaceRecognizerSF"):
    raise SystemExit("OpenCV FaceDetectorYN/FaceRecognizerSF is unavailable. Keep the Pi on the working OpenCV build first.")
print("OpenCV", cv2.__version__, "· FaceDetectorYN ready · FastAPI", fastapi.__version__)
PY

if command -v vcgencmd >/dev/null 2>&1; then
  throttled="$(vcgencmd get_throttled 2>/dev/null || true)"
  if [[ -n "$throttled" && "$throttled" != "throttled=0x0" ]]; then
    printf '[VisionTime Branch Workstation] Warning: Pi power/throttle state is %s. Use a stable 5V/3A supply.\n' "$throttled"
  fi
fi

if systemctl is-active --quiet "$SERVICE_NAME"; then
  SERVICE_WAS_ACTIVE=1
fi

INSTALL_USER="${SUDO_USER:-}"
if [[ -z "$INSTALL_USER" || "$INSTALL_USER" == "root" ]]; then
  INSTALL_USER="$(getent passwd 1000 | cut -d: -f1 || true)"
fi
if [[ -n "$INSTALL_USER" ]] && getent passwd "$INSTALL_USER" >/dev/null 2>&1; then
  USER_HOME="$(getent passwd "$INSTALL_USER" | cut -d: -f6)"
else
  INSTALL_USER=""
fi

say "Creating a rollback backup"
install -d -m 0700 "$BACKUP_DIR"
cp -a "$SERVICE_FILE" "$BACKUP_DIR/recognition_service.py"
if [[ -f "$STATION_FILE" ]]; then
  MODULE_EXISTED=1
  cp -a "$STATION_FILE" "$BACKUP_DIR/visiontime_branch_station.py"
fi
if [[ -f "$USB_DROPIN" ]]; then
  USB_DROPIN_EXISTED=1
  cp -a "$USB_DROPIN" "$BACKUP_DIR/visiontime-branch-station-usb.conf"
fi
if [[ -f "$AUDIO_DROPIN" ]]; then
  AUDIO_DROPIN_EXISTED=1
  cp -a "$AUDIO_DROPIN" "$BACKUP_DIR/visiontime-branch-station-audio.conf"
fi
if [[ -n "$USER_HOME" && -f "$USER_HOME/Desktop/VisionTime Camera Control.desktop" ]]; then
  cp -a "$USER_HOME/Desktop/VisionTime Camera Control.desktop" "$BACKUP_DIR/VisionTime Camera Control.desktop"
fi
if [[ -f /usr/local/bin/visiontime-camera-control ]]; then
  cp -a /usr/local/bin/visiontime-camera-control "$BACKUP_DIR/visiontime-camera-control"
fi

say "Stopping recognition briefly while USB-only attendance is installed"
systemctl stop "$SERVICE_NAME"

install -m 0644 "$PAYLOAD_DIR/visiontime_branch_station.py" "$STATION_FILE.new"
mv -f "$STATION_FILE.new" "$STATION_FILE"
MODULE_INSTALLED=1

say "Replacing camera input with direct USB-only attendance"
"$PYTHON_BIN" - "$SERVICE_FILE" <<'PY'
from pathlib import Path
import os
import re
import stat
import sys

path = Path(sys.argv[1])
text = path.read_text(encoding="utf-8")
old_pattern = re.compile(
    r"(?m)^# VisionTime Camera Control GUI hook \(installed\)\n"
    r"from visiontime_camera_control import install_camera_control\n"
    r"install_camera_control\(app, state\)\n?"
)
new_marker = "# VisionTime Branch Workstation USB-only hook (installed)"
new_hook = (
    new_marker
    + "\nfrom visiontime_branch_station import install_branch_station\n"
    + "install_branch_station(app, state)\n"
)
new_pattern = re.compile(
    r"(?m)^# VisionTime Branch Workstation USB-only hook \(installed\)\n"
    r"from visiontime_branch_station import install_branch_station\n"
    r"install_branch_station\(app, state\)\n?"
)

old_count = len(old_pattern.findall(text))
new_count = len(new_pattern.findall(text))
if old_count > 1 or new_count > 1 or (old_count and new_count):
    raise SystemExit("Existing VisionTime camera hook is ambiguous; no source was changed.")
if old_count == 1:
    text = old_pattern.sub("", text)
if new_count == 1:
    text = new_pattern.sub(new_hook, text)
else:
    matches = list(re.finditer(r"(?m)^state = RecognitionState\(engine\)\s*$", text))
    if len(matches) != 1:
        raise SystemExit("Could not locate the recognition-state anchor; no source was changed.")
    end = matches[0].end()
    text = text[:end] + "\n\n" + new_hook + text[end:]

temporary = path.with_suffix(".branch-station.tmp")
temporary.write_text(text, encoding="utf-8")
os.chmod(temporary, stat.S_IMODE(path.stat().st_mode))
temporary.replace(path)
print("USB-only Branch Workstation hook installed.")
PY
SOURCE_PATCHED=1

say "Validating Python before restart"
"$PYTHON_BIN" -m py_compile "$SERVICE_FILE" "$STATION_FILE"
PYTHONPATH="$RECOGNITION_DIR" "$PYTHON_BIN" - <<'PY'
import visiontime_branch_station
print("Branch Workstation", visiontime_branch_station.STATION_VERSION, "validated.")
PY

say "Writing safe Pi service settings"
install -d -m 0755 "$DROPIN_DIR"
printf '%s\n' \
  '# VisionTime Branch Workstation USB-only attendance (installed)' \
  '[Service]' \
  'Environment="VISIONTIME_WEBCAM_WIDTH=640"' \
  'Environment="VISIONTIME_WEBCAM_HEIGHT=480"' \
  'Environment="VISIONTIME_WEBCAM_FPS=10"' \
  > "$USB_DROPIN.new"
chmod 0644 "$USB_DROPIN.new"
mv -f "$USB_DROPIN.new" "$USB_DROPIN"
USB_DROPIN_INSTALLED=1

if [[ -n "$INSTALL_USER" && -n "$USER_HOME" && -d "$USER_HOME" ]]; then
  AUDIO_UID="$(id -u "$INSTALL_USER")"
  say "Preparing Bluetooth speaker output for $INSTALL_USER"
  printf '%s\n' \
    '# VisionTime Branch Workstation audio bridge (installed)' \
    '[Service]' \
    "Environment=\"VISIONTIME_AUDIO_USER=$INSTALL_USER\"" \
    "Environment=\"VISIONTIME_AUDIO_RUNTIME_DIR=/run/user/$AUDIO_UID\"" \
    > "$AUDIO_DROPIN.new"
  chmod 0644 "$AUDIO_DROPIN.new"
  mv -f "$AUDIO_DROPIN.new" "$AUDIO_DROPIN"
  AUDIO_DROPIN_INSTALLED=1

  # The old preview/control desktop icon is no longer part of the branch flow.
  if [[ -f "$USER_HOME/Desktop/VisionTime Camera Control.desktop" ]]; then
    rm -f "$USER_HOME/Desktop/VisionTime Camera Control.desktop"
    DESKTOP_ICON_REMOVED=1
  fi
  if [[ -f /usr/local/bin/visiontime-camera-control ]]; then
    rm -f /usr/local/bin/visiontime-camera-control
    LAUNCHER_REMOVED=1
  fi
  install -m 0755 "$PAYLOAD_DIR/open-visiontime-branch-workstation.sh" /usr/local/bin/visiontime-branch-workstation
  install -d -o "$INSTALL_USER" -g "$(id -gn "$INSTALL_USER")" "$USER_HOME/Desktop"
  install -m 0755 "$PAYLOAD_DIR/VisionTime Branch Workstation.desktop" "$USER_HOME/Desktop/VisionTime Branch Workstation.desktop"
  chown "$INSTALL_USER:$(id -gn "$INSTALL_USER")" "$USER_HOME/Desktop/VisionTime Branch Workstation.desktop"
fi

systemctl daemon-reload
say "Restarting VisionTime recognition"
systemctl restart "$SERVICE_NAME"

ready=0
for _ in $(seq 1 20); do
  if "$PYTHON_BIN" - <<'PY' >/dev/null 2>&1
from urllib.request import urlopen
with urlopen("http://127.0.0.1:8787/api/branch-station/status", timeout=2) as response:
    raise SystemExit(0 if response.status == 200 else 1)
PY
  then
    ready=1
    break
  fi
  sleep 1
done
if [[ "$ready" -ne 1 ]]; then
  printf '\n[VisionTime Branch Workstation] ERROR: The recognition service did not expose its USB-only status endpoint after restart.\n' >&2
  false
fi

trap - ERR
say "Installed successfully"
printf '%s\n' 'Attendance now uses only the attached USB webcam. CCTV, RTSP, MediaMTX, and preview are never used as fallback.'
printf '%s\n' 'Open the Desktop icon “VisionTime Branch Workstation” to use the Stock Scanner as the single branch screen.'
printf '%s\n' 'If the webcam is disconnected, attendance is paused safely until it is reconnected.'
printf '%s\n' 'For the British Jarvis voice, run: sudo ./install-jarvis-neural-voice.sh'
