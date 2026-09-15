# VisionTime Phase 5 — Cameras and Local Edge Worker

This package adds secure camera management, MediaMTX HLS previews, and a local
Windows edge worker. It contains no camera password, database URL,
authentication secret, encryption key, or edge-agent token.

## Included features

- Camera CRUD with tenant and branch permission enforcement
- AES-256-GCM encryption for camera usernames and passwords
- No credential return to browser/admin camera APIs
- One-time edge-agent enrollment token stored as a SHA-256 hash
- Agent heartbeat and camera-health reporting
- Authenticated edge configuration endpoint
- HTTPS requirement for edge configuration outside localhost
- HLS preview through MediaMTX using `hls.js`
- Hikvision sub-stream default `/Streaming/Channels/102`
- Windows Node edge worker with optional real `ffprobe` stream validation
- TCP port health fallback when FFmpeg/ffprobe is not installed
- Camera/agent audit logs and soft camera disable

## 1. Extract the ZIP

Stop `npm run dev` using `Ctrl+C`. Locate the downloaded ZIP in File Explorer.

```cmd
cd /d C:\Users\IanSelLocal\VisionTimeProjects\visiontime
```

Type `tar -xf `, drag the ZIP into Command Prompt, append ` -C .`, then press
Enter.

## 2. Install the browser HLS player

```cmd
npm install hls.js
```

## 3. Run the Neon migration

```cmd
notepad VisionTime_Phase5_Cameras.sql
```

Copy all contents to Neon SQL Editor and click **Run**. Expected rows:

```text
device_model
last_health_detail
preview_url
```

This migration adds columns and indexes only. The table count remains 34.

## 4. Create the private camera encryption key

Run this once in Command Prompt:

```cmd
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Copy the generated value. Open the existing environment file:

```cmd
notepad .env.local
```

Add this line, replacing the placeholder with the generated value:

```env
CAMERA_CREDENTIALS_KEY=PASTE_GENERATED_VALUE_HERE
```

Save the key securely. Never post or screenshot it. Do not change it after
camera credentials are encrypted unless a proper key-rotation migration is
performed.

## 5. Start VisionTime

```cmd
npm run dev
```

Open `http://localhost:3000` and select **Cameras**.

## 6. Create the local edge agent

1. Click **Add agent**.
2. Keep the name `VisionTime Local Worker` or choose a clear computer name.
3. Select the camera's branch.
4. Click **Create agent**.
5. Copy the one-time token immediately. Do not screenshot or share it.

Configure the included worker in a new Command Prompt:

```cmd
cd /d C:\Users\IanSelLocal\VisionTimeProjects\visiontime\visiontime-edge
copy .env.edge.example .env.edge
notepad .env.edge
```

Set:

```env
VISIONTIME_APP_URL=http://localhost:3000
VISIONTIME_AGENT_TOKEN=PASTE_ONE_TIME_AGENT_TOKEN_HERE
```

Save, then start the worker:

```cmd
start-edge.cmd
```

Keep this window open. The edge agent should become **ONLINE** within about 30
seconds.

## 7. Register the Hikvision camera

In **Cameras**, click **Add camera** and use:

- Model: `DS-2CD2121G1-IDW`
- Protocol: `RTSP`
- Local IP/hostname: the camera's real LAN IP
- RTSP port: the port configured in the camera, commonly `554`
- Stream path: `/Streaming/Channels/102` for the first-channel sub-stream
- Edge agent: the agent created above
- Username/password: the camera account; these are encrypted before storage
- HLS preview URL: the exact working MediaMTX playlist, for example
  `http://127.0.0.1:8888/camera/index.m3u8`

Use the actual MediaMTX path from the existing `mediamtx.yml`. Do not put the
camera username or password in the HLS preview URL.

For broader browser compatibility, configure the Hikvision sub-stream as H.264.

## Optional real RTSP validation

The worker uses `ffprobe` when available. If FFmpeg is installed elsewhere,
add its exact executable path to `.env.edge`:

```env
VISIONTIME_FFPROBE_PATH=C:\ffmpeg\bin\ffprobe.exe
```

Without ffprobe, VisionTime reports whether the camera's RTSP TCP port is
reachable but cannot confirm the video codec or credentials.

## Security notes

- Do not expose camera RTSP port 554 directly to the internet.
- The local edge worker should remain on the same trusted LAN as the camera.
- If the HLS preview is later exposed through Cloudflare, protect the tunnel;
  the web app does not proxy continuous video through Netlify functions.
- Outside localhost, the edge worker requires an HTTPS VisionTime URL.
