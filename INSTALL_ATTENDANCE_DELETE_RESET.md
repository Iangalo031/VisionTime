# VisionTime attendance delete / reset

This hotfix adds an **admin-controlled Delete attendance** button to the
Attendance page. It is intended for correcting a test or an incorrect daily
attendance record before payroll has been submitted.

It does not silently erase history:

- Accepted events for that employee and work date are removed from active
  attendance processing.
- The current daily record is marked void and disappears from the Attendance
  page and payroll calculations.
- A protected snapshot and append-only audit entry are retained.
- Pending correction requests for the same day are cancelled.
- A submitted, approved, paid, or locked payroll period cannot be changed.

## 1. Extract the hotfix

Stop the local server with `Ctrl+C`, then open Command Prompt in the project
root:

```cmd
cd /d C:\Users\IanSelLocal\VisionTimeProjects\visiontime
tar -xf "%USERPROFILE%\Downloads\VisionTime_Attendance_Delete_Reset_Hotfix.zip" -C .
```

## 2. Run the Neon migration

Open `VisionTime_Attendance_Delete_Reset.sql`, copy all of it into the Neon SQL
Editor, and click **Run**. The final result must show `true` for all four
verification columns.

## 3. Validate and start

```cmd
npm run typecheck
npm run audit
npm run dev
```

For production, deploy the changed files after the migration succeeds.

## 4. Delete a test attendance record

1. Open **Attendance** and choose the correct date.
2. Click the red trash icon on the employee row.
3. Enter a reason, such as `Reset for face recognition test`.
4. Type `DELETE` exactly and confirm.
5. Wait for the edge worker's normal cooldown, then look at the webcam again.

The next accepted recognition event should be a fresh `TIME_IN`, not
`REVIEW TIME_OUT`.

## Access control

Only roles with the new `attendance.void` permission see and can use the
button. Existing **Owner** roles receive it automatically through the migration.
For a custom admin role, enable **Delete and reset an attendance day with an
audit snapshot** in **Settings → Roles and permissions**.
