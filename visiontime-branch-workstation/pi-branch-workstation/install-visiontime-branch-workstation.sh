#!/usr/bin/env bash
# VisionTime Branch Workstation installer
#
# Installs USB-webcam-only attendance plus a private local config cache on the
# Pi. It safely replaces the older Camera Control hook when present, but leaves the hosted VisionTime app,
# enrollment models, agent token, queued events, CCTV credentials, and
# MediaMTX installation untouched.  The attendance worker simply stops using
# RTSP/MediaMTX as an input.

set -Eeuo pipefail

PAYLOAD_DIR="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
VISIONTIME_ROOT="${VISIONTIME_ROOT:-/opt/visiontime-pi3}"
RECOGNITION_DIR="$VISIONTIME_ROOT/visiontime-recognition"
SERVICE_FILE="$RECOGNITION_DIR/recognition_service.py"
STATION_FILE="$RECOGNITION_DIR/visiontime_branch_station.py"
CACHE_FILE="$RECOGNITION_DIR/visiontime_smart_cache.py"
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
CACHE_MODULE_INSTALLED=0
CACHE_MODULE_EXISTED=0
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
[[ -f "$PAYLOAD_DIR/visiontime_smart_cache.py" ]] || die "Smart Cache payload is incomplete."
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
    if [[ "$CACHE_MODULE_INSTALLED" -eq 1 ]]; then
      if [[ "$CACHE_MODULE_EXISTED" -eq 1 ]]; then
        cp -a "$BACKUP_DIR/visiontime_smart_cache.py" "$CACHE_FILE"
      else
        rm -f "$CACHE_FILE"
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
if [[ -f "$CACHE_FILE" ]]; then
  CACHE_MODULE_EXISTED=1
  cp -a "$CACHE_FILE" "$BACKUP_DIR/visiontime_smart_cache.py"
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
install -m 0644 "$PAYLOAD_DIR/visiontime_smart_cache.py" "$CACHE_FILE.new"
mv -f "$CACHE_FILE.new" "$CACHE_FILE"
CACHE_MODULE_INSTALLED=1

say "Installing private Smart Cache and direct USB-only attendance"
"$PYTHON_BIN" - "$SERVICE_FILE" <<'PY'
from pathlib import Path
import os
import re
import stat
import sys

path = Path(sys.argv[1])
text = path.read_text(encoding="utf-8")
camera_control_pattern = re.compile(
    r"(?m)^# VisionTime Camera Control GUI hook \(installed\)\n"
    r"from visiontime_camera_control import install_camera_control\n"
    r"install_camera_control\(app, state\)\n?"
)
legacy_branch_pattern = re.compile(
    r"(?m)^# VisionTime Branch Workstation USB-only hook \(installed\)\n"
    r"from visiontime_branch_station import install_branch_station\n"
    r"install_branch_station\(app, state\)\n?"
)
smart_branch_marker = "# VisionTime Smart Cache + Branch Workstation USB-only hook (installed)"
smart_branch_hook = (
    smart_branch_marker
    + "\nfrom visiontime_smart_cache import install_smart_config_cache\n"
    + "install_smart_config_cache(state)\n"
    + "from visiontime_branch_station import install_branch_station\n"
    + "install_branch_station(app, state)\n"
)
smart_branch_pattern = re.compile(
    r"(?m)^# VisionTime Smart Cache \+ Branch Workstation USB-only hook \(installed\)\n"
    r"from visiontime_smart_cache import install_smart_config_cache\n"
    r"install_smart_config_cache\(state\)\n"
    r"from visiontime_branch_station import install_branch_station\n"
    r"install_branch_station\(app, state\)\n?"
)

counts = [
    len(camera_control_pattern.findall(text)),
    len(legacy_branch_pattern.findall(text)),
    len(smart_branch_pattern.findall(text)),
]
if any(count > 1 for count in counts) or sum(counts) > 1:
    raise SystemExit("Existing VisionTime camera hook is ambiguous; no source was changed.")
if counts[2] == 1:
    text = smart_branch_pattern.sub(smart_branch_hook, text)
elif counts[1] == 1:
    text = legacy_branch_pattern.sub(smart_branch_hook, text)
elif counts[0] == 1:
    text = camera_control_pattern.sub(smart_branch_hook, text)
else:
    matches = list(re.finditer(r"(?m)^state = RecognitionState\(engine\)\s*$", text))
    if len(matches) != 1:
        raise SystemExit("Could not locate the recognition-state anchor; no source was changed.")
    end = matches[0].end()
    text = text[:end] + "\n\n" + smart_branch_hook + text[end:]

temporary = path.with_suffix(".branch-station.tmp")
temporary.write_text(text, encoding="utf-8")
os.chmod(temporary, stat.S_IMODE(path.stat().st_mode))
temporary.replace(path)
print("Smart Cache + USB-only Branch Workstation hook installed.")
PY
SOURCE_PATCHED=1

say "Validating Python before restart"
"$PYTHON_BIN" -m py_compile "$SERVICE_FILE" "$STATION_FILE" "$CACHE_FILE"
PYTHONPATH="$RECOGNITION_DIR" "$PYTHON_BIN" - <<'PY'
import visiontime_branch_station
import visiontime_smart_cache
print("Branch Workstation", visiontime_branch_station.STATION_VERSION, "· Smart Cache", visiontime_smart_cache.SMART_CACHE_VERSION, "validated.")
PY

say "Writing safe Pi service settings"
install -d -m 0755 "$DROPIN_DIR"
printf '%s\n' \
  '# VisionTime Branch Workstation USB-only attendance (installed)' \
  '[Service]' \
  'Environment="VISIONTIME_WEBCAM_WIDTH=640"' \
  'Environment="VISIONTIME_WEBCAM_HEIGHT=480"' \
  'Environment="VISIONTIME_WEBCAM_FPS=10"' \
  'Environment="VISIONTIME_CONFIG_REFRESH_SECONDS=900"' \
  'Environment="VISIONTIME_CONFIG_CACHE_SECONDS=900"' \
  'Environment="VISIONTIME_CONFIG_CACHE_MAX_STALE_SECONDS=86400"' \
  'Environment="VISIONTIME_CONFIG_CACHE_RETRY_SECONDS=60"' \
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
printf '%s\n' 'Pi recognition configuration is cached privately for 15 minutes; attendance events still sync immediately.'
printf '%s\n' 'Open the Desktop icon “VisionTime Branch Workstation” to use the Stock Scanner as the single branch screen.'
printf '%s\n' 'If the webcam is disconnected, attendance is paused safely until it is reconnected.'
printf '%s\n' 'For the British Jarvis voice, run: sudo ./install-jarvis-neural-voice.sh'
