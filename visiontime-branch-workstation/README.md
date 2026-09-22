# VisionTime Branch Workstation — USB-only attendance

This package turns a deployed Raspberry Pi into one compact branch screen:

- **Stock Scanner** remains the normal employee screen.
- **Attendance** runs from one attached USB webcam only (the tested C922 is selected automatically).
- The Stock Scanner shows a tiny local attendance status panel and manager controls; it never downloads, renders, or stores a camera preview.
- Hikvision, RTSP, MediaMTX, and CCTV are never used as attendance fallback.  If the webcam is unplugged, attendance safely pauses until it returns.
- The Pi keeps a protected local recognition-config cache, so routine config checks do not repeatedly reach the VisionTime site.  Attendance events still submit immediately.

The current VisionTime website source must be deployed first so the Stock Scanner contains the Branch Workstation panel.  There is no database migration for this package.

## Install on the Raspberry Pi

Keep the C922 connected, then copy this ZIP to the Pi and run:

```bash
cd ~/Downloads
unzip -o VisionTime_Branch_Workstation_USB_Only_v1.0.2.zip
cd VisionTime_Branch_Workstation_USB_Only_v1.0.2/pi-branch-workstation
chmod +x install-visiontime-branch-workstation.sh
sudo ./install-visiontime-branch-workstation.sh
```

The installer backs up the recognition source first, replaces the previous Camera Control hook if it exists, installs the private Smart Cache hook, restarts the service, and verifies the local status endpoint. It does not delete enrollment data, face models, queued events, camera credentials, or the dashboard CCTV configuration.

Then open **VisionTime Branch Workstation** from the Pi desktop.  It opens the deployed `/stock-scan` page in an app-style Chromium window, not a separate camera-control window.

## Expected health check

```bash
sudo journalctl -fu visiontime-recognition -o cat
```

Healthy USB-only startup includes lines similar to:

```text
[smart-cache] Private Pi configuration cache ready (v1.0.0); remote refresh every 900s.
[branch-station] USB-only attendance module ready (v1.0.2); CCTV fallback and preview are disabled
[branch-station] USB-only input ready for ... (/dev/video0, 640x480)
[recognition] ... match 1/3, confidence ...
[attendance] SYNCED: ...
```

If the camera is missing, the intended line is:

```text
[branch-station] USB webcam unavailable; attendance paused (CCTV fallback disabled)
```

Reconnect the camera; the worker checks it again automatically.  Do **not** start MediaMTX or change any RTSP setting to restore attendance.

## Staff flow

1. Start with the C922 connected and the VisionTime recognition service enabled.
2. A person approaches the central attendance area.  Motion wakes the local detector.
3. A sufficiently near face is checked against the locally synced enrollment.  At least three matching frames remain required.
4. VisionTime decides the real attendance result.  Only a real server result is announced and shown in the local status panel.
5. If the site is offline, the event remains in the existing local retry queue and syncs automatically when the service reconnects.

`REVIEW` is not a completed time-in/time-out.  The panel explicitly shows it as a server response rather than claiming that attendance was recorded.

## Manager controls

The controls appear only in Stock Scanner for a user whose current branch has `cameras.manage` permission.  They change only the local motion, proximity, and central-area gate.  They cannot lower the cloud identity threshold or the three-frame confirmation.

Recommended defaults:

- Motion sensitivity: 45
- Minimum face size: 135 px
- Centre attendance width: 62%
- Checking window: 18 seconds

## British neural voice

For the non-robotic British announcement, while the Pi has Internet access:

```bash
cd ~/Downloads/VisionTime_Branch_Workstation_USB_Only_v1.0.2/pi-branch-workstation
sudo ./install-jarvis-neural-voice.sh
```

This selects `en-GB-RyanNeural`.  It deliberately does not fall back to the robotic voice if the neural service is unavailable.  Use **Test Bluetooth speaker** inside the manager controls after connecting the speaker in Pi OS.

## Safe removal

```bash
cd ~/Downloads/VisionTime_Branch_Workstation_USB_Only_v1.0.2/pi-branch-workstation
sudo ./uninstall-visiontime-branch-workstation.sh
```

Removal only removes this USB-only hook, its private local config cache, and restores the recognition program's original camera-input method. It does not delete attendance data or biometric models.
