# VisionTime Phase 9 — Reports & Analytics

Package revision: **Phase 9.0.1** — prevents stale Overview data from being rendered while switching to Attendance or Payroll.

Phase 9 adds permission-aware attendance and payroll reporting without changing the database schema.

## Included

- Overview analytics with workforce, camera, attendance, overtime, and current payroll metrics
- Attendance trends, branch attendance, payroll cost, and department distribution charts
- Attendance report with branch, employee, department, employment status, date, status, and search filters
- Payroll report with the same common filters plus payroll status
- Secure CSV exports (Excel-compatible UTF-8) with spreadsheet-formula injection protection
- Browser print layout for printing or saving the current report as PDF
- Export audit entries in `audit_logs`
- Tenant and branch permission isolation through the existing `reports.view` permission
- Pagination and a 10,000-row safety cap per export

## Install on your current project

Open **Command Prompt** in:

```cmd
C:\Users\IanSelLocal\VisionTimeProjects\visiontime
```

Extract `VisionTime_Phase9_Reports.zip` into that folder and allow Windows to replace matching files.

There is **no Phase 9 SQL migration**. Your existing Neon database already has the required report tables and `reports.view` permission.

Then run:

```cmd
npm run dev
```

Open:

```text
http://localhost:3000/reports
```

Or click **Reports** in the dashboard sidebar.

## First test

1. Keep the default 30-day range and click **Apply**.
2. Check the Overview cards and charts.
3. Open **Attendance**, then test branch and employee filters.
4. Click **Export CSV** and open the file in Excel.
5. Open **Payroll**, select a range containing your locked test payroll, and export it.
6. Use **Print / PDF** when you need a printable copy or browser-saved PDF.

## Permission behavior

- Users without `reports.view` are redirected away from `/reports`.
- Company-wide users see all branches in their tenant.
- Branch-scoped users only see and export allowed branches.
- Every query includes `company_id`; data never crosses tenants.

## Export notes

- CSV is practical for both Excel and Google Sheets.
- Exports are capped at 10,000 rows. Narrow the date/filter range if the cap is reached.
- Export events are recorded in `audit_logs` as `reports.exported`.
- **Print / PDF** uses the browser print dialog, where you can choose a printer or **Save as PDF**.
