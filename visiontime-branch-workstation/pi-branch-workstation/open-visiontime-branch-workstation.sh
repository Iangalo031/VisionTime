#!/usr/bin/env bash
# Opens the single branch screen in a compact Chromium app window.

set -Eeuo pipefail

VISIONTIME_ROOT="${VISIONTIME_ROOT:-/opt/visiontime-pi3}"
# This is the same private edge environment read by recognition_service.py.
# A fallback is retained for older Pi layouts that kept the file beside the
# recognition service.
ENV_FILE="$VISIONTIME_ROOT/visiontime-edge/.env.edge"
if [[ ! -f "$ENV_FILE" ]]; then
  ENV_FILE="$VISIONTIME_ROOT/visiontime-recognition/.env.edge"
fi
STOCK_SCANNER_URL="${VISIONTIME_STOCK_SCANNER_URL:-}"

if [[ -z "$STOCK_SCANNER_URL" && -f "$ENV_FILE" ]]; then
  STOCK_SCANNER_URL="$(sed -n -E 's/^VISIONTIME_APP_URL=["'"'"']?([^"'"'"'[:space:]]+)["'"'"']?[[:space:]]*$/\1/p' "$ENV_FILE" | tail -n 1 || true)"
fi
STOCK_SCANNER_URL="${STOCK_SCANNER_URL:-https://visiontime.netlify.app}"
STOCK_SCANNER_URL="${STOCK_SCANNER_URL%/}/stock-scan"

for browser in chromium-browser chromium google-chrome; do
  if command -v "$browser" >/dev/null 2>&1; then
    exec "$browser" --app="$STOCK_SCANNER_URL" --start-maximized
  fi
done

printf 'No Chromium-compatible browser was found. Open this address manually:\n%s\n' "$STOCK_SCANNER_URL" >&2
exit 1
