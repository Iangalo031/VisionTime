# VisionTime Phase 8 — Payroll

Phase 8 adds attendance-backed payroll periods, controlled manual adjustments, review/approval, immutable locking, and printable payslips. It does not create demo payroll runs or fake deductions.

## Included

- Weekly, biweekly, semimonthly, monthly, or custom payroll periods
- Branch-scoped employee selection and server-side authorization
- Daily, hourly, and monthly salary calculation
- Attendance, ordinary overtime, paid leave, late, undertime, and absence inputs
- Existing salary-profile allowances and explicitly configured holiday/rest-day multipliers
- Manual earnings and deductions for verified adjustments, contributions, loans, advances, bonuses, and other company-approved items
- Draft → For Review → Approved → Paid → Locked workflow
- Approval blocked when attendance contains an `INCOMPLETE` day
- Calculation snapshots so later setting changes do not silently alter submitted payroll
- Salary changes inside one period are blocked; split the period at the effective date
- Audited creation, settings, adjustments, approval, payment, and lock actions
- Printable payslip with browser **Print / Save PDF**

## 1. Copy the Phase 8 files

1. Stop `npm run dev` with `Ctrl+C`.
2. Download and extract `VisionTime_Phase8_Payroll.zip`.
3. Open the extracted `phase8-package` folder and copy everything inside it.
4. Paste into:

   `C:\Users\IanSelLocal\VisionTimeProjects\visiontime`

5. Select **Replace the files in the destination**.

The CCTV edge worker, MediaMTX, and recognition worker do not need to be changed.

## 2. Run the Neon migration

Open `VisionTime_Phase8_Payroll.sql`, copy everything, paste it into Neon SQL Editor, then click **Run**.

Expected verification:

- `visiontime_table_count = 36`;
- payroll-period workflow columns;
- payroll-record attendance-summary columns;
- payroll-item source/editability columns.

Phase 8 extends the existing payroll tables, so the table count remains 36. The migration is safe to run again after a successful first run.

## 3. Start the website

Open Command Prompt:

```bat
cd /d "C:\Users\IanSelLocal\VisionTimeProjects\visiontime"
npm run dev
```

Open:

`http://localhost:3000/payroll`

You can also use the now-active **Payroll** item in the dashboard sidebar.

## 4. Review payroll policy before creating a real period

1. Click **Settings**.
2. Verify **Hours per day**, **Workdays per year**, and **Ordinary OT multiplier** against the company's real policy and current requirements.
3. Choose whether late and undertime are deducted for daily/monthly salary types.
4. Click **I reviewed these settings — save**.

The migration starts with visible policy values of 8 hours/day, 261 workdays/year, and 1.25 ordinary overtime multiplier. These are reviewable starting values, not a guarantee that they fit every employee, agreement, exemption, or current legal rule.

## 5. Prepare real source records

Before calculation:

1. Confirm each included employee has a salary profile in **Employees**.
2. Open **Attendance** for every workday in the period.
3. Correct any `INCOMPLETE` attendance day.
4. Approve paid leave in **Leave** before calculating payroll.
5. If a salary changed during the range, create two payroll periods split at the salary effective date.

No employee without an effective salary profile can be included.

## 6. Create and review a test period

For the first test, use one employee and a short completed date range:

1. Click **Create period**.
2. Enter the name, completed attendance range, pay date, frequency, branch, and employee.
3. Click **Calculate draft payroll**.
4. Expand the employee row to review earnings and deductions.
5. Compare worked days/hours, paid leave, overtime, late/undertime, and absence with Attendance.
6. Use the **+** button to add verified manual earnings or deductions.
7. Click the printer button to open the payslip, then choose **Print / Save PDF**.

If Settings were changed after the draft was created, click **Recalculate** before submitting. Recalculation refreshes attendance and calculated items while preserving manual items.

## 7. Approval workflow

1. **Draft:** calculation and manual items can change.
2. **Submit:** moves payroll to `FOR_REVIEW`; blocked by incomplete attendance.
3. **Approve:** an authorized approver confirms the payroll.
4. **Mark paid:** records that approved payroll was paid.
5. **Lock:** makes the payroll immutable.

Use **Return to draft** if the approver finds a problem. Do not lock until all amounts and statutory deductions have been checked.

## Calculation notes

- **Daily:** worked days plus paid-leave days × daily rate; late/undertime may be deducted.
- **Hourly:** regular worked hours plus paid-leave hours × hourly rate; late/undertime is not deducted again.
- **Monthly:** annualized monthly salary divided by periods/year; unpaid absences and configured late/undertime may be deducted.
- **Ordinary overtime:** overtime hours × hourly equivalent × reviewed multiplier.
- **Holiday/rest-day premium:** automatic only when an explicit multiplier already exists in the employee salary profile; otherwise add a verified manual earning.
- **Night differential:** add a verified manual earning in this version because the current attendance summary does not yet store authoritative night-work minutes.
- Net pay is never stored below zero; review deductions if they exceed gross pay.

## Important statutory-deduction boundary

BIR withholding, SSS, PhilHealth, and Pag-IBIG amounts remain **manual** in Phase 8. Their rules and tables can change and may depend on employee-specific facts. Use current official schedules or verified payroll guidance, then add the exact checked amount as a manual deduction such as `TAX`, `SSS`, `PHILHEALTH`, or `PAGIBIG`.

Useful official references:

- BIR: `https://www.bir.gov.ph/`
- SSS: `https://www.sss.gov.ph/`
- PhilHealth: `https://www.philhealth.gov.ph/`
- Pag-IBIG Fund: `https://www.pagibigfund.gov.ph/`
- DOLE Bureau of Working Conditions: `https://bwc.dole.gov.ph/workers-statutory-monetary-benefits/`

Do not approve or pay a production payroll based only on the app's starting policy values. Have the company payroll administrator verify the calculation and current statutory amounts first.

## Quick troubleshooting

- **Unable to load payroll:** run `VisionTime_Phase8_Payroll.sql`, then restart `npm run dev`.
- **No employees available:** add an effective salary profile in Employees and confirm branch scope.
- **Future attendance error:** choose a period ending today or earlier.
- **Salary change warning:** split the period at the new salary's effective date.
- **Cannot submit:** review Settings, click Recalculate, and resolve all `INCOMPLETE` attendance days.
- **Cannot edit an item:** only draft payroll periods allow manual item changes.
- **Payslip cannot be changed:** approved/paid/locked payroll is intentionally protected; return `FOR_REVIEW` payroll to draft before approval.
