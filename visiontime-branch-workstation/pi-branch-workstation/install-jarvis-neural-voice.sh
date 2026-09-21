#!/usr/bin/env bash
# Installs the neural British voice used by the Windows Jarvis setup for
# VisionTime attendance announcements.  It is deliberately separate from the
# Branch Workstation installer: attendance continues working even if the Pi has no
# package-repository or Internet access when this optional voice setup runs.

set -Eeuo pipefail

VISIONTIME_ROOT="${VISIONTIME_ROOT:-/opt/visiontime-pi3}"
RECOGNITION_DIR="$VISIONTIME_ROOT/visiontime-recognition"
PYTHON_BIN="$VISIONTIME_ROOT/venv/bin/python"
SERVICE_NAME="visiontime-recognition"
DROPIN_DIR="/etc/systemd/system/${SERVICE_NAME}.service.d"
VOICE_DROPIN="$DROPIN_DIR/visiontime-jarvis-neural-voice.conf"

say() { printf '\n[VisionTime Jarvis voice] %s\n' "$*"; }
die() { printf '\n[VisionTime Jarvis voice] ERROR: %s\n' "$*" >&2; exit 1; }

[[ "${EUID:-$(id -u)}" -eq 0 ]] || die "Run this installer with sudo."
[[ -x "$PYTHON_BIN" ]] || die "Could not find the VisionTime Python environment at $PYTHON_BIN"
command -v systemctl >/dev/null 2>&1 || die "systemctl is required."

say "Installing the Microsoft Edge neural speech client"
"$PYTHON_BIN" -m pip install --upgrade --no-user edge-tts

if ! command -v ffplay >/dev/null 2>&1; then
  say "Installing the small audio player needed for the neural voice"
  apt-get update
  apt-get install -y --no-install-recommends ffmpeg
fi

command -v ffplay >/dev/null 2>&1 || die "ffplay is still unavailable after installing ffmpeg."
"$PYTHON_BIN" - <<'PY'
import edge_tts
print("edge-tts ready")
PY

say "Selecting the Jarvis-style British neural voice"
install -d -m 0755 "$DROPIN_DIR"
cat > "$VOICE_DROPIN.new" <<'EOF'
# VisionTime Jarvis neural voice (installed)
[Service]
Environment="VISIONTIME_TTS_ENGINE=edge"
Environment="VISIONTIME_TTS_VOICE=en-GB-RyanNeural"
Environment="VISIONTIME_TTS_RATE=+0%"
Environment="VISIONTIME_TTS_PITCH=-3Hz"
EOF
chmod 0644 "$VOICE_DROPIN.new"
mv -f "$VOICE_DROPIN.new" "$VOICE_DROPIN"

systemctl daemon-reload
systemctl restart "$SERVICE_NAME"

say "Jarvis neural voice is ready"
printf '%s\n' "Open VisionTime Branch Workstation, then use the manager-only speaker test in Stock Scanner."
printf '%s\n' "The Pi must have Internet access for the Edge neural voice. It will not silently fall back to the robotic voice."
