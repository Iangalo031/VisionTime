# VisionTime Employee Scan Void Hotfix 1.0

This overlay adds a safe **Void** action to the employee stock scanner.

## Behavior

- Employees can void only their own scan in their currently assigned branch.
- Void is available for five minutes after the deduction.
- A scan can be voided only once.
- The deducted quantity is restored to branch stock.
- The original movement is never deleted or edited. A `VOID_REVERSAL` movement and audit-log entry preserve the complete history.
- Inventory administrators can still use the regular inventory adjustment workflow after the five-minute employee window expires.

## Install

Stop the development server, then extract the ZIP over the existing VisionTime project:

```cmd
cd /d C:\Users\IanSelLocal\VisionTimeProjects\visiontime
tar -xf "%USERPROFILE%\Downloads\VisionTime_Employee_Scan_Void_Hotfix_1.0.zip" -C .
```

Open `VisionTime_Employee_Scan_Void_Hotfix.sql`, copy all of it, and run it in the same Neon database used by VisionTime.

Expected verification:

```text
visiontime_table_count = 45
reversal_link_ready = true
one_void_only_ready = true
void_movement_type_ready = true
```

The table count may be higher if other later modules have added tables; all three `*_ready` values must be `true`.

Run the audit:

```cmd
node scripts\employee-stock-scanner-audit.mjs
```

Expected:

```text
VisionTime Employee Stock Scanner audit: PASSED
```

Restart the website:

```cmd
npm run dev
```

Sign in as an activated employee, open `/stock-scan`, scan one item, and use **Void last scan**. The stock quantity should return immediately and the scan should show a **Voided** badge.
