# VisionTime — Latest Time Out Hotfix

This update changes AUTO and EXIT camera behavior so a newer valid recognition
can become the employee's latest Time Out for the day.

- The first Time In remains unchanged.
- A newer Time Out is accepted only after the existing 90-second recognition
  cooldown.
- Every accepted recognition event remains in attendance history.
- The daily attendance summary uses the latest accepted Time Out.
- Older or out-of-order recognition timestamps are still rejected as
  `ALREADY_TIMED_OUT`.
- The Attendance page refreshes automatically every 15 seconds.

No Neon migration, Python setup, MediaMTX change, camera reconfiguration, or
face re-enrollment is required.

## Install

1. Stop the Next.js website with `Ctrl+C`. The recognition worker may remain
   running; it will queue an event briefly if the local website is restarting.
2. Extract `VisionTime_Phase6_Latest_Timeout_Hotfix.zip`.
3. Copy the extracted `src` folder into:

   `C:\Users\IanSelLocal\VisionTimeProjects\visiontime`

4. Choose **Replace the files in the destination**.
5. Restart the website:

```bat
cd /d "C:\Users\IanSelLocal\VisionTimeProjects\visiontime"
npm run dev
```

## Test

1. Keep the existing attendance record and wait until at least 90 seconds after
   the last accepted recognition.
2. Let the same employee be recognized again.
3. The recognition window should show:

```text
[attendance] ACCEPTED TIME_OUT
```

4. Open the Attendance page. It refreshes within 15 seconds and should display
   the newer Time Out.

`DUPLICATE_COOLDOWN` means the employee was recognized again inside the
90-second protection window. Wait for the cooldown before testing again.
