# VisionTime Phase 5 — Live Preview Hotfix

This hotfix improves the MediaMTX HLS cold-start experience. It shows a clear
loading state, prevents an early Play click, retries temporary HLS startup
errors, and starts the muted live preview automatically when it becomes ready.

It also changes the default MediaMTX path for newly added cameras to the path
used by this installation: `hikvision`.

No database migration, environment variable, camera credential, or agent token
change is required.

## Install

Stop the Next.js development server with `Ctrl+C`, but keep MediaMTX and the
VisionTime edge worker running.

```cmd
cd /d C:\Users\IanSelLocal\VisionTimeProjects\visiontime
```

Type `tar -xf `, drag `VisionTime_Phase5_Preview_Hotfix.zip` into Command
Prompt, append ` -C .`, then press Enter.

Start VisionTime again:

```cmd
npm run dev
```

Open `http://localhost:3000/cameras` and press `Ctrl+F5` once. The first HLS
load can still take about 10–15 seconds because MediaMTX must connect to the
RTSP source and prepare the initial HLS segments, but the player now handles
that delay automatically.
