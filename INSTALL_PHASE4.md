# VisionTime Phase 4 — Attendance System

This package adds real attendance event processing and correction approvals to
the existing VisionTime project. It contains no `.env.local`, database URL,
password, camera credential, or authentication secret.

## Included features

- Daily attendance page with date, branch, and employee filters
- Manual Time In, Time Out, Break In/Out, and Overtime Start/End events
- Duplicate-event protection
- Daily attendance summary recalculation after every accepted event
- Actual worked minutes and paired break-minute calculation
- Schedule-aware late, undertime, and overtime calculation
- No invented schedule values when an employee has no active schedule
- Attendance correction requests
- Approve/reject workflow
- Permission and branch-scope enforcement on every server action
- Tenant isolation and audit logs
- Same event pipeline for later camera-recognition events

## 1. Install the source files

Stop the local development server with `Ctrl+C`, download
`VisionTime_Phase4_Attendance.zip`, and locate it in File Explorer.

Open Command Prompt:

```cmd
cd /d C:\Users\IanSelLocal\VisionTimeProjects\visiontime
```

Type `tar -xf `, drag the downloaded ZIP into Command Prompt, add ` -C .`, and
press Enter. The completed command will look similar to:

```cmd
tar -xf "C:\Users\IanSelLocal\Downloads\VisionTime_Phase4_Attendance.zip" -C .
```

## 2. Run the Neon migration

Open the included migration:

```cmd
notepad VisionTime_Phase4_Attendance.sql
```

Copy all of it into Neon SQL Editor and click **Run**. The verification result
must show:

```text
attendance_corrections
```

The migration adds one table, so the dashboard database count becomes 34.

## 3. Start VisionTime

```cmd
npm run dev
```

Open `http://localhost:3000`, sign in, and select **Attendance** from the
dashboard sidebar.

## 4. Test with a real attendance event

1. Click **Record event**.
2. Select the employee.
3. Select the real event type, such as **Time in**.
4. Confirm the real date and time.
5. Click **Record event**.

Do not create invented attendance entries for production employees. The event
is immediately written to `attendance_events`, the daily summary is recalculated
in `attendance_days`, and an audit entry is created.

## Correction workflow

After an attendance day exists, select its correction button:

1. Enter the proposed time and minute values.
2. Enter a clear reason.
3. Submit the request.
4. Review it under **Pending corrections**.
5. Approve or reject it.

Approval updates the daily summary but keeps the raw attendance events and the
correction/audit history.

## Important calculation behavior

- Without an assigned work schedule, VisionTime calculates actual worked and
  paired break minutes only.
- Late, undertime, and overtime remain zero until a real active schedule is
  assigned.
- When an active schedule exists, the calculation service reads its weekly
  start/end, grace, break, late-threshold, and overtime-threshold rules.
- The future camera-recognition worker will create events through the same
  attendance model; it will not write one event per video frame.
