#!/usr/bin/env python3
"""Install only files from the matching VisionTime source, with a backup."""
import hashlib
import json
import pathlib
import shutil
import sys
from datetime import datetime, timezone

ROOT = pathlib.Path(__file__).resolve().parent

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def main():
    if len(sys.argv) != 2:
        raise SystemExit('Usage: py -3 install_overlay.py C:\\path\\to\\visiontime')
    target = pathlib.Path(sys.argv[1]).resolve()
    if not (target / 'package.json').is_file():
        raise SystemExit('Target must be the VisionTime project directory containing package.json')
    manifest = json.loads((ROOT / 'manifest.json').read_text(encoding='utf-8'))
    for name, entry in manifest['files'].items():
        original = target / name
        expected = entry['original_sha256']
        if expected is None and original.exists():
            raise SystemExit(f'Unexpected existing file: {name}; review and merge manually.')
        if expected is not None and (not original.is_file() or digest(original) != expected):
            raise SystemExit(f'Baseline differs: {name}; review and merge manually.')
        replacement = ROOT / 'overlay' / name
        if not replacement.is_file() or digest(replacement) != entry['overlay_sha256']:
            raise SystemExit(f'Overlay is incomplete or damaged: {name}')
    backup = target / ('.visiontime-loading-backup-' + datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S'))
    backup.mkdir()
    for name, entry in manifest['files'].items():
        existing = target / name
        if entry['original_sha256'] is not None:
            saved = backup / name
            saved.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(existing, saved)
    for name in manifest['files']:
        destination = target / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / 'overlay' / name, destination)
    print('Installed overlay. Original files backed up at:', backup)

if __name__ == '__main__':
    main()
