# VisionTime Phase 7 — Leave Management

Phase 7 adds a complete leave workflow connected to employees, branches, attendance, balances, permissions, and audit logs.

## Included

- Vacation, Sick, Emergency, and Other configurable leave types
- Paid/unpaid, tracked/untracked, active/inactive, half-day, color, and default annual balance settings
- HR/admin leave submission on behalf of an employee
- Workday calculation that excludes configured rest days and company/branch holidays
- Pending, Approved, Rejected, and Cancelled workflow
- Branch-scoped server authorization for every request and decision
- Balance checks and audited balance adjustments
- Overlapping-request prevention
- Approved leave automatically creates `LEAVE` attendance days
- Cancellation returns used balance and removes only Phase 7-generated leave attendance days
- Accepted attendance prevents conflicting leave approval
- Pagination, filters, yearly summaries, and responsive dashboard

The migration creates configuration defaults, not fake leave requests. Review the initial default balances against your actual company policy before approving real requests.

## 1. Copy the Phase 7 files

1. Stop `npm run dev` with `Ctrl+C`.
2. Download and extract `VisionTime_Phase7_Leave_Management.zip`.
3. Open the extracted folder and copy everything inside it.
4. Paste into:

   `C:\Users\IanSelLocal\VisionTimeProjects\visiontime`

5. Select **Replace the files in the destination**.

The recognition worker and MediaMTX may remain running. Phase 7 does not change them.

## 2. Run the Neon migration

Open `VisionTime_Phase7_Leave.sql`, copy everything, paste it into Neon SQL Editor, then click **Run**.

Expected verification:

- `visiontime_table_count = 36` if Phase 6 previously showed 35;
- `leave_balance_adjustments` table;
- the added leave configuration and workflow columns.

The migration can be run again safely after a successful first run.

## 3. Start the website

```bat
cd /d "C:\Users\IanSelLocal\VisionTimeProjects\visiontime"
npm run dev
```

Open:

`http://localhost:3000/leaves`

You can also use the new **Leave** item in the dashboard sidebar.

## 4. Configure company leave policy first

1. Open **Leave Types**.
2. Review Vacation, Sick, Emergency, and Other.
3. Set each type's real annual days, paid/unpaid rule, tracked/untracked rule, and half-day setting.
4. In **Leave Balances**, choose an employee and use **Adjust balance** for carry-over, additions, or corrections. Every adjustment requires a reason and creates an audit record.

The included starting defaults are editable examples. They are not a statement of legal entitlement or a substitute for the company's actual HR policy.

## 5. Test the workflow

Use a future workday that does not already contain attendance:

1. Click **Request leave**.
2. Select the employee and leave type.
3. Enter the date range and reason.
4. Submit the request.
5. Click **Approve**.
6. Verify that the request becomes `APPROVED`, the balance decreases, and the employee's Attendance status on the approved workday becomes `LEAVE`.

If the tracked balance is insufficient, approval is correctly blocked. Adjust the employee's balance using the company policy before approving.

Cancelling an approved request returns the used balance and removes its generated leave attendance days, provided no accepted attendance event exists on those dates.

## Notes

- Multi-day requests must remain inside one calendar year because balances are stored per year.
- Weekends use Monday–Friday only when no employee schedule has been configured.
- Configured employee schedules override that fallback.
- Company-wide or branch holidays are excluded automatically.
- Half-day requests must start and end on the same date.
- The current Phase 7 form is for authorized HR/admin users submitting on behalf of employees. A separate employee self-service portal can later link user accounts to employee records.
