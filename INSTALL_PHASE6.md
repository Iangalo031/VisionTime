# VisionTime Phase 6 — Face Enrollment + Local Recognition Attendance

This phase adds real local face enrollment, RTSP recognition, automatic Time In/Time Out events, duplicate/cooldown protection, and offline event retry. It does not add demo faces or fake attendance records.

## What stays local

- Webcam enrollment photos are processed in memory by `http://127.0.0.1:8787` and are not saved.
- CCTV frames are processed by this computer and are not uploaded by Phase 6.
- The browser never receives a face embedding.
- If the web app is temporarily unavailable, the worker queues event metadata only—never face images or embeddings.
- The recognition service listens on localhost only and reuses the existing private `visiontime-edge\.env.edge` settings.

## Before installing

Keep your working Phase 5 files, MediaMTX service, registered camera, and edge worker. You also need Python 3.10 or newer. If the `py --version` command is not found, install Python from `https://www.python.org/downloads/windows/` and enable **Add Python to PATH** during setup.

## 1. Copy the Phase 6 files

1. Stop the Next.js development server with `Ctrl+C`.
2. Download and extract `VisionTime_Phase6_Recognition_Attendance.zip`.
3. Open the extracted folder and copy everything inside it.
4. Paste into:

   `C:\Users\IanSelLocal\VisionTimeProjects\visiontime`

5. Choose **Replace the files in the destination** if Windows asks. The ZIP contains only new Phase 6 files plus the dashboard navigation update.

## 2. Run the Neon migration

Open Neon SQL Editor, paste all of `VisionTime_Phase6_Recognition.sql`, then click **Run**.

Expected verification at the bottom:

- one `face_enrollment_jobs` table row;
- six added-column rows;
- 35 application tables in total if Phases 1–5 previously showed 34.

The migration is safe to run again because it uses `IF NOT EXISTS` where needed.

## 3. Start the website

Open Command Prompt:

```bat
cd /d "C:\Users\IanSelLocal\VisionTimeProjects\visiontime"
npm run dev
```

Keep that window open.

## 4. Install the local recognition service

Open a second Command Prompt:

```bat
cd /d "C:\Users\IanSelLocal\VisionTimeProjects\visiontime\visiontime-recognition"
setup-recognition.cmd
```

The first setup installs Python packages and downloads the official YuNet and SFace OpenCV models. It can take several minutes. Downloads are verified by SHA-256 before use.

When setup finishes, run:

```bat
start-recognition.cmd
```

Keep this window open. A healthy start shows:

```text
[recognition] VisionTime phase6-1.0.0 connecting to http://localhost:3000
[recognition] Local enrollment service: http://127.0.0.1:8787
```

Do not create another token. Phase 6 automatically reads the agent token and app URL from:

`visiontime-edge\.env.edge`

Never paste that file, token, camera password, or database URL into chat.

## 5. Enroll an employee

1. Keep the Phase 5 edge worker running so the selected worker remains **ONLINE**.
2. Open `http://localhost:3000/face-enrollment` or click **Face Enrollment** in the dashboard.
3. Confirm the recognition service shows **ONLINE**.
4. Click **Register face** for a real employee.
5. Allow browser camera access, capture five clear samples, select the online worker, read and confirm the biometric notice, then click **Process and enroll**.
6. The employee should change to **ENROLLED**. Failed or blurry samples are not stored.

Use only one face in view, even lighting, and a neutral front/left/right pose. Enrollment requires employee acknowledgement. The delete button withdraws consent and disables/deletes the active biometric profile.

## 6. Test automatic attendance

1. Keep MediaMTX, the Phase 5 edge worker, the Phase 6 recognition service, and `npm run dev` running.
2. Stand clearly in the registered CCTV camera view for about 3–5 seconds.
3. Open **Attendance** and refresh.

With the default camera mode `BOTH`:

- the first accepted recognition becomes **Time In**;
- another recognition inside the 90-second cooldown is ignored;
- **Time Out** is allowed after the default 60-minute minimum work duration;
- uncertain matches are marked for review and are not included in the daily summary.

The worker processes roughly one frame per second and requires three matching frames. This reduces repeated or single-frame attendance events. Phase 6 labels its temporal confirmation honestly; it is not anti-spoof liveness detection.

## Normal startup after installation

After a computer restart, use these two commands in separate Command Prompt windows:

```bat
cd /d "C:\Users\IanSelLocal\VisionTimeProjects\visiontime"
npm run dev
```

```bat
cd /d "C:\Users\IanSelLocal\VisionTimeProjects\visiontime\visiontime-recognition"
start-recognition.cmd
```

Also keep `visiontime-edge\start-edge.cmd` running. MediaMTX remains a Windows service.

## Quick troubleshooting

- **Recognition service OFFLINE:** run `start-recognition.cmd`, then refresh Face Enrollment.
- **Token missing:** confirm `visiontime-edge\.env.edge` still exists beside `visiontime-recognition`. Do not send its contents.
- **No camera config:** ensure the Phase 5 edge worker is ONLINE and the camera is assigned to that same worker.
- **Camera repeatedly reconnects:** use the Hikvision H.264 substream (`/Streaming/Channels/102`) for lower CPU usage.
- **Enrollment rejected:** recapture in better lighting, move closer, hold still, and ensure only one face is visible.
- **Recognized but no Time Out:** the default 60-minute minimum work duration is working as designed.
- **Website temporarily offline:** leave the recognition service running. Event metadata is retried automatically for up to the server's seven-day acceptance window.
