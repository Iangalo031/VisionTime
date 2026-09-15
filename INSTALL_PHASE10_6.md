# VisionTime Phase 10.6 — Employee Schedules

Phase 10.6 activates **Schedules** and connects schedule templates and employee effective dates to the existing attendance, leave, and payroll calculations.

## Install in Command Prompt

Stop `npm run dev`, then run:

```cmd
cd /d C:\Users\IanSelLocal\VisionTimeProjects\visiontime
tar -xf "%USERPROFILE%\Downloads\VisionTime_Phase10_6_Schedules.zip" -C .
```

## Run the Neon migration

Open `VisionTime_Phase10_6_Schedules.sql`, copy all of it into the Neon SQL Editor, and click **Run**.

Expected verification:

- `visiontime_table_count` = `38`
- `schedules_permission_ready` = `true`
- `schedule_index_ready` = `true`
- `assignment_index_ready` = `true`
- `owner_roles_with_schedules` = at least `1`

No sample schedules or employees are created.

## Run the audits

```cmd
node scripts\phase10-security-audit.mjs
node scripts\phase10-5-settings-audit.mjs
node scripts\phase10-6-schedules-audit.mjs
```

All three commands should display `PASSED`.

## Start VisionTime

```cmd
npm run dev
```

Open **Dashboard → Schedules**, or visit `http://localhost:3000/schedules`.

## Safe first test

1. Open the existing **Company Default** schedule.
2. Confirm the working days and times match **Settings → Attendance**.
3. Create a separate schedule only if you need a different shift.
4. Assign the schedule to one employee using today's effective date.
5. Confirm the employee appears under **Employee assignments** as `CURRENT`.

Important: creating a newer assignment closes the employee's older active assignment on the day before the new start date. Conflicting future date ranges are rejected rather than silently overwritten.
