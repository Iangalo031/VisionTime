# VisionTime Branch Live Broadcast 1.0

Secure live push-to-talk audio from Inventory administrators to employee Stock Scanner pages in one selected branch.

## Security design

- WebRTC room IDs are derived from both company and branch IDs.
- The server chooses the employee listener branch from the employee record; the browser cannot choose another branch.
- Broadcasters require `inventory.manage` access for the selected branch.
- Broadcaster tokens are publish-only. Employee tokens are subscribe-only.
- Tokens expire after ten minutes and are issued only after authenticated tenant and branch checks.
- Start and stop events are written to the append-only VisionTime audit log.
- Audio is not recorded or stored by VisionTime.

## 1. Extract

Stop VisionTime, then run:

```cmd
cd /d C:\Users\IanSelLocal\VisionTimeProjects\visiontime
tar -xf "%USERPROFILE%\Downloads\VisionTime_Branch_Live_Broadcast_1.0.zip" -C .
npm install
```

No Neon SQL migration is required. This module uses the existing branches, permissions, employees, users, rate limits, and audit logs.

## 2. Create the voice service project

Create a LiveKit Cloud project and copy its WebSocket URL, API key, and API secret. Do not post these values in chat or screenshots.

Open `.env.local` and add:

```dotenv
LIVEKIT_URL=wss://your-project.livekit.cloud
LIVEKIT_API_KEY=your_api_key
LIVEKIT_API_SECRET=your_api_secret
```

The API key and secret are server-only. Never prefix them with `NEXT_PUBLIC_`.

For Netlify later, add the same three values under Site configuration > Environment variables and redeploy.

## 3. Validate and start

```cmd
npm run audit
npm run build
npm run dev
```

## 4. First test

1. Open the employee account on another browser/device and visit `/stock-scan`.
2. Click **Enable sound** once. Chrome requires a user action before a website may play live audio.
3. In an Owner/authorized manager account, open `/inventory` and choose the target branch.
4. Click **Broadcast** once to connect and approve microphone access.
5. Hold **Hold to talk**, speak, then release it.
6. Only scanner pages assigned to the selected company and branch should hear the voice.

Use headphones during a same-room test to prevent microphone feedback.
