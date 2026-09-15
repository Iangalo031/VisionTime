# VisionTime Phase 6 — Faster Recognition Hotfix 1.0.2

This hotfix keeps the existing `0.500` attendance threshold and three-frame
confirmation while making recognition check a clean recent frame every 0.5
seconds.

It fixes the H.264 errors seen after changing the frame interval to 0.5 by
continuously consuming intermediate stream frames. It also uses the median
confidence of the three matching frames instead of trusting only the last one.

No Neon migration, Python reinstall, MediaMTX change, or face re-enrollment is
required.

## Install

1. In the recognition Command Prompt, press `Ctrl+C`.
2. Extract `VisionTime_Phase6_Recognition_Speed_Hotfix_1.0.2.zip`.
3. Copy the extracted `visiontime-recognition` folder into:

   `C:\Users\IanSelLocal\VisionTimeProjects\visiontime`

4. Choose **Replace the file in the destination**.
5. Confirm that this line remains in `visiontime-recognition\.env.recognition`:

   `VISIONTIME_FRAME_INTERVAL_SECONDS=0.5`

6. Restart recognition:

```bat
cd /d "C:\Users\IanSelLocal\VisionTimeProjects\visiontime\visiontime-recognition"
start-recognition.cmd
```

The first line must show:

```text
[recognition] VisionTime phase6-1.0.2 connecting to http://localhost:3000
```

Keep the camera at H.264, H.264+ OFF, 1280x720, Constant 2048 Kbps, 15 FPS,
Main Profile, I-frame interval 15, and SVC OFF. Do not lower the `0.500`
recognition threshold during this test.

With a clear enrolled face, the normal sequence is:

```text
[recognition] Bahay: match 1/3, confidence 0.XXX
[recognition] Bahay: match 2/3, confidence 0.XXX
[attendance] ACCEPTED TIME_IN
```

The attendance result may instead be `DUPLICATE_COOLDOWN`,
`MINIMUM_WORK_DURATION`, or `ALREADY_TIMED_OUT` when an attendance rule blocks a
new event. Those are not recognition failures.

## Rollback

Replace `visiontime-recognition\recognition_service.py` with the Phase 6
hotfix 1.0.1 copy and change the interval in `.env.recognition` back to `1.0`.
