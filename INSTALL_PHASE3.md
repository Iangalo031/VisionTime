# VisionTime Phase 3 — Employee Management

This package adds the real employee management module to the existing
VisionTime project. It contains no `.env.local` file, database URL, password,
or authentication secret.

## Included features

- Employee list using live Neon data
- Search, branch filter, status filter, and pagination
- Add and edit employee profiles
- Branch assignment
- Employment type and employment status
- Optional initial salary profile
- New effective-dated salary records without overwriting history
- Permission checks for view, create, update, deactivate, and salary actions
- Company and branch isolation on every employee API operation
- Soft deactivation that preserves payroll and audit history
- Audit logs for create, update, salary-profile creation, and deactivation
- Responsive desktop and mobile UI

No database migration is required. The Phase 1 schema already contains the
`employees` and `salary_history` tables.

## Install using Windows Command Prompt

1. Stop `npm run dev` using `Ctrl+C`.
2. Download `VisionTime_Phase3_Employees.zip`.
3. In File Explorer, locate the downloaded ZIP.
4. In Command Prompt, open the VisionTime project:

```cmd
cd /d C:\Users\IanSelLocal\VisionTimeProjects\visiontime
```

5. Type `tar -xf `, drag the ZIP from File Explorer into Command Prompt, then
   add ` -C .` and press Enter. The completed command will look similar to:

```cmd
tar -xf "C:\Users\IanSelLocal\Downloads\VisionTime_Phase3_Employees.zip" -C .
```

6. Start the app:

```cmd
npm run dev
```

7. Open `http://localhost:3000`, sign in, and select **Employees** from the
   dashboard sidebar.

## First employee

Select **Add employee** and enter the real employee's:

- Branch and unique employee number
- Name, position, department, and hiring date
- Employment type and status
- Contact and address details as needed
- Initial salary profile if it should be recorded now

Recognition remains off by default. Face enrollment and consent are handled in
a later biometric-recognition phase.

## Verify in Neon

After adding an employee, this query shows the employee and the current salary
profile without exposing authentication data:

```sql
SELECT
  e.employee_number,
  concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS employee_name,
  b.name AS branch,
  e.position,
  e.employment_status,
  sh.salary_type,
  CASE sh.salary_type
    WHEN 'DAILY' THEN sh.daily_rate
    WHEN 'HOURLY' THEN sh.hourly_rate
    WHEN 'MONTHLY' THEN sh.monthly_salary
  END AS current_rate
FROM employees e
JOIN branches b
  ON b.company_id = e.company_id
 AND b.id = e.branch_id
LEFT JOIN LATERAL (
  SELECT *
  FROM salary_history salary
  WHERE salary.company_id = e.company_id
    AND salary.employee_id = e.id
    AND salary.effective_from <= current_date
    AND (salary.effective_to IS NULL OR salary.effective_to >= current_date)
  ORDER BY salary.effective_from DESC
  LIMIT 1
) sh ON true
WHERE e.deleted_at IS NULL
ORDER BY e.created_at DESC;
```

## Data-safety notes

- Never post or screenshot `.env.local`, database URLs, or authentication
  secrets.
- Salary values are returned only when the signed-in user has `payroll.view`.
- Employee changes are authorized and filtered server-side; hiding a button in
  the browser is not treated as authorization.
