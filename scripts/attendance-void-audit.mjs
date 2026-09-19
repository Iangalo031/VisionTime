import assert from "node:assert/strict";
import fs from "node:fs";

const api = fs.readFileSync("src/app/api/attendance/[attendanceDayId]/void/route.ts", "utf8");
const migration = fs.readFileSync("VisionTime_Attendance_Delete_Reset.sql", "utf8");
const client = fs.readFileSync("src/app/attendance/attendance-client.tsx", "utf8");
const attendance = fs.readFileSync("src/lib/attendance.ts", "utf8");
const payroll = fs.readFileSync("src/lib/payroll.ts", "utf8");

assert(api.includes('authorization["attendance.void"]'));
assert(api.includes("attendance_voids"));
assert(api.includes("DELETE FROM attendance_events"));
assert(api.includes("FOR_REVIEW', 'APPROVED', 'PAID', 'LOCKED"));
assert(migration.includes("attendance.void"));
assert(migration.includes("attendance_voids_append_only"));
assert(client.includes("Delete attendance"));
assert(attendance.includes("voided_at = NULL"));
assert(payroll.includes("voided_at IS NULL"));

console.log("PASS attendance delete/reset safeguards");
