# VisionTime Phase 6 — H.264 Recognition Hotfix 1.0.1

This hotfix fixes repeated H.264 decoding/reconnect messages before face detection starts.

It makes two changes:

- recognition prefers the already-working local MediaMTX RTSP restream derived from the camera HLS preview URL;
- the worker keeps one RTSP session open while waiting for a complete H.264 keyframe instead of reconnecting after one failed read.

## Install

1. In the Phase 6 recognition Command Prompt, press `Ctrl+C` and close that window.
2. Stop `npm run dev` with `Ctrl+C`.
3. Extract this ZIP.
4. Copy everything inside the extracted folder into:

   `C:\Users\IanSelLocal\VisionTimeProjects\visiontime`

5. Select **Replace the files in the destination**.
6. Restart the website:

```bat
cd /d "C:\Users\IanSelLocal\VisionTimeProjects\visiontime"
npm run dev
```

7. In a second Command Prompt, restart recognition:

```bat
cd /d "C:\Users\IanSelLocal\VisionTimeProjects\visiontime\visiontime-recognition"
start-recognition.cmd
```

Do not rerun the Neon SQL migration, Python setup, or face enrollment.

## Expected output

```text
[recognition] VisionTime phase6-1.0.1 connecting to http://localhost:3000
[config] 1 camera(s), 1 enrolled employee(s)
[camera] Connecting to Bahay through local MediaMTX
[camera] Bahay video ready: 640x360
```

The exact resolution may be different. When an enrolled employee is visible, the worker now reports confirmation progress and the attendance result:

```text
[recognition] Bahay: match 1/3, confidence 0.XXX
[recognition] Bahay: match 2/3, confidence 0.XXX
[attendance] MINIMUM_WORK_DURATION
```

`MINIMUM_WORK_DURATION` is expected when that employee already has a Time In less than 60 minutes ago. After the allowed work duration, the outcome can be `ACCEPTED TIME_OUT`.
