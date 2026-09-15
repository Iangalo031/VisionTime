# VisionTime Employee Stock Scanner 1.0

This update gives registered employees a scanner-only login. A successful barcode scan immediately deducts one unit from inventory in the employee's currently assigned branch. Quantity can be changed before a scan and resets to one after success.

## Install

Stop the development server, then extract the overlay:

```cmd
cd /d C:\Users\IanSelLocal\VisionTimeProjects\visiontime
tar -xf "%USERPROFILE%\Downloads\VisionTime_Employee_Stock_Scanner_1.0.zip" -C .
```

Open `VisionTime_Employee_Stock_Scanner.sql`, copy all contents into Neon SQL Editor, and run it.

Expected on a clean VisionTime Inventory installation:

- `visiontime_table_count = 45`
- `consume_permission_ready = true`
- `employee_user_link_ready = true`
- `employee_invites_ready = true`
- `branch_sync_ready = true`
- `future_company_role_ready = true`
- `companies_with_scanner_role = 1` or higher

Then verify and start:

```cmd
node scripts\phase10-security-audit.mjs
node scripts\inventory-module-audit.mjs
node scripts\employee-stock-scanner-audit.mjs
npm run build
npm run dev
```

## Create an employee login

1. Confirm that the person already exists in **Employees**, is active, has the correct branch, and has an email address.
2. Open **Inventory → Employee access**.
3. Select **Create login** and copy the one-time activation link.
4. Send that link privately to the employee. It expires after 24 hours and works once.
5. The employee opens the link and creates a password using the same email saved in the employee record.

Future logins use the normal VisionTime `/login` page and automatically open `/stock-scan`. Scanner accounts cannot open the dashboard or full Inventory page.

## Scanning

- Keep the Stock Scanner page open.
- Use a USB/Bluetooth HID barcode reader configured to add `Enter` after the code.
- Default quantity is `1`.
- To deduct more, change Quantity before scanning. It returns to `1` after success.
- Repeated scans inside 800 ms are ignored to protect against accidental double reads.
- Every successful deduction stores the employee, branch, item, quantity, time, and remaining stock in the append-only movement and audit history.

If an employee is transferred to another branch, the database trigger moves scanner access to the new employee branch automatically.
