# VisionTime Branch Workstation — USB webcam attendance

This release combines the deployed branch's two daily tasks into one screen:

- **Stock Scanner** continues to be the authenticated, employee-and-branch-locked barcode screen.
- **Branch attendance** is a small status block inside Stock Scanner when that page is opened on the Raspberry Pi.

There is no separate camera-control GUI and no video preview.  The Pi is intentionally limited to one physical attendance input: a locally attached USB webcam.  Hikvision/RTSP/MediaMTX remain usable elsewhere in VisionTime for camera administration if desired, but they are not read by attendance and are never a fallback.

## What this protects

- An unplugged USB camera pauses attendance instead of quietly switching to CCTV.
- The Pi does not spend CPU encoding camera preview images.
- Motion, a minimum face size, and a central attendance area gate the expensive recognition work.
- VisionTime's cloud confidence rule remains authoritative.
- At least three stable matching frames are always required before an event is sent.
- Existing offline queue-and-retry logic is retained.
- Recognition configuration is cached privately on the Pi for 15 minutes; this does not cache attendance submission.
- A response marked **REVIEW** is shown as a review response, not a completed time-in/time-out.

## 1. Deploy this website update

No SQL migration is needed.

```cmd
cd /d "C:\Users\IanSelLocal\VisionTimeProjects\visiontime"
npm ci
npm run audit
npm run build
```

Deploy the same source to the VisionTime site.  The Pi must open this deployed version of `/stock-scan`; an older website build will not contain the local Branch Workstation status panel.

The server only returns `branchStationManage: true` to a Stock Scanner user if that person's current branch has the existing `cameras.manage` permission.  Regular scanner users can see the attendance status, but not local gate controls.

## 2. Install the Pi package

This source contains the matching payload under:

```text
visiontime-branch-workstation/
```

Or use the separately supplied `VisionTime_Branch_Workstation_USB_Only_v1.0.2.zip`. Copy it to the Raspberry Pi, then run:

```bash
cd ~/Downloads
unzip -o VisionTime_Branch_Workstation_USB_Only_v1.0.2.zip
cd VisionTime_Branch_Workstation_USB_Only_v1.0.2/pi-branch-workstation
chmod +x install-visiontime-branch-workstation.sh
sudo ./install-visiontime-branch-workstation.sh
```

The installer backs up the recognition service before it edits its small hook.  It auto-selects a real USB webcam through `/dev/v4l/by-id/*-video-index0`; it does not select Pi codec devices such as `/dev/video10`.

## 3. Use one daily branch screen

Open **VisionTime Branch Workstation** from the Pi desktop.  This launches the browser in app mode directly to `/stock-scan`—so staff do not need a terminal, a separate preview app, or a MediaMTX dashboard.

The attendance block says one of the following:

| Status | Meaning |
| --- | --- |
| `USB webcam: …` | The C922 is the only active attendance source. |
| `Idle; waiting for motion…` | Healthy; the Pi is conserving CPU until someone approaches. |
| `Identity match 1/3` | Face check began; hold still briefly. |
| `SYNCED` | VisionTime accepted the actual attendance result. |
| `QUEUED` | The event will retry automatically when the cloud connection returns. |
| `SERVER_RESPONSE` / `REVIEW` | No completed attendance was created; inspect the server result. |
| `USB webcam unavailable — attendance paused` | Reconnect the webcam.  CCTV will not be used. |

## 4. Optional British neural announcement

On the Pi, after pairing the Bluetooth speaker, run:

```bash
cd ~/Downloads/VisionTime_Branch_Workstation_USB_Only_v1.0.2/pi-branch-workstation
sudo ./install-jarvis-neural-voice.sh
```

It selects `en-GB-RyanNeural` and refuses a silent robotic fallback.  Use the manager-only **Test Bluetooth speaker** button in Stock Scanner to check the same service audio path used by real attendance results.

## Troubleshooting

```bash
sudo journalctl -fu visiontime-recognition -o cat
curl -s http://127.0.0.1:8787/api/branch-station/status
```

Expected startup includes:

```text
[smart-cache] Private Pi configuration cache ready (v1.0.0); remote refresh every 900s.
[branch-station] USB-only attendance module ready (v1.0.2); CCTV fallback and preview are disabled
[branch-station] USB-only input ready for ... (/dev/video0, 640x480)
```

Do not change the configured CCTV stream to troubleshoot a USB attendance station.  If a webcam is not found, check the physical cable and run `v4l2-ctl --list-devices`; reconnecting the C922 is enough because the worker rechecks it automatically.
