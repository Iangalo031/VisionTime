#!/usr/bin/env bash
# Removes only the USB-only Branch Workstation hook/module.  It does not delete
# camera credentials, face models, queued attendance events, or the website.

set -Eeuo pipefail

VISIONTIME_ROOT="${VISIONTIME_ROOT:-/opt/visiontime-pi3}"
RECOGNITION_DIR="$VISIONTIME_ROOT/visiontime-recognition"
SERVICE_FILE="$RECOGNITION_DIR/recognition_service.py"
STATION_FILE="$RECOGNITION_DIR/visiontime_branch_station.py"
PYTHON_BIN="$VISIONTIME_ROOT/venv/bin/python"
SERVICE_NAME="visiontime-recognition"
DROPIN_DIR="/etc/systemd/system/${SERVICE_NAME}.service.d"

[[ "${EUID:-$(id -u)}" -eq 0 ]] || { echo "Run with sudo." >&2; exit 1; }
[[ -f "$SERVICE_FILE" && -x "$PYTHON_BIN" ]] || { echo "VisionTime recognition files were not found." >&2; exit 1; }

systemctl stop "$SERVICE_NAME"
"$PYTHON_BIN" - "$SERVICE_FILE" <<'PY'
from pathlib import Path
import os
import re
import stat
import sys

path = Path(sys.argv[1])
text = path.read_text(encoding="utf-8")
pattern = re.compile(
    r"(?m)^# VisionTime Branch Workstation USB-only hook \(installed\)\n"
    r"from visiontime_branch_station import install_branch_station\n"
    r"install_branch_station\(app, state\)\n?"
)
updated, count = pattern.subn("", text)
if count > 1:
    raise SystemExit("More than one Branch Workstation hook was found; refusing to change the source.")
if count == 1:
    temporary = path.with_suffix(".branch-station-remove.tmp")
    temporary.write_text(updated, encoding="utf-8")
    os.chmod(temporary, stat.S_IMODE(path.stat().st_mode))
    temporary.replace(path)
    print("Branch Workstation hook removed.")
else:
    print("No Branch Workstation hook was present.")
PY
"$PYTHON_BIN" -m py_compile "$SERVICE_FILE"
rm -f "$STATION_FILE"
rm -f "$DROPIN_DIR/visiontime-branch-station-usb.conf"
rm -f "$DROPIN_DIR/visiontime-branch-station-audio.conf"
rm -f /usr/local/bin/visiontime-branch-workstation
INSTALL_USER="${SUDO_USER:-}"
if [[ -z "$INSTALL_USER" || "$INSTALL_USER" == "root" ]]; then
  INSTALL_USER="$(getent passwd 1000 | cut -d: -f1 || true)"
fi
if [[ -n "$INSTALL_USER" ]] && getent passwd "$INSTALL_USER" >/dev/null 2>&1; then
  USER_HOME="$(getent passwd "$INSTALL_USER" | cut -d: -f6)"
  rm -f "$USER_HOME/Desktop/VisionTime Branch Workstation.desktop"
fi
systemctl daemon-reload
systemctl restart "$SERVICE_NAME"
echo "Branch Workstation removed. VisionTime has returned to its original camera-input code."
