import { NextResponse } from "next/server";
import { authenticateEdgeAgent } from "@/lib/edge-auth";
import { pool } from "@/lib/postgres";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * v3 intentionally returns one logical attendance station, never an IP-camera
 * stream. The local worker opens only the selected USB webcam.
 */
export async function GET(request: Request) {
  const agent = await authenticateEdgeAgent(request);
  if (!agent) return NextResponse.json({ ok: false, message: "Invalid workstation identity." }, { status: 401 });
  try {
    const [companyResult, stationResult, embeddingsResult, schedulesResult] = await Promise.all([
      pool.query(
        `SELECT timezone, recognition_settings AS settings FROM companies
          WHERE id = $1 AND deleted_at IS NULL`,
        [agent.companyId],
      ),
      pool.query<{
        id: string; name: string; attendanceMode: string; recognitionThreshold: number; cooldownSeconds: number;
      }>(
        `SELECT c.id::text AS id, c.name, c.attendance_mode AS "attendanceMode",
                c.recognition_threshold::float8 AS "recognitionThreshold",
                c.recognition_cooldown_seconds AS "cooldownSeconds"
           FROM edge_agents ea
           JOIN cameras c ON c.company_id = ea.company_id AND c.id = ea.attendance_station_camera_id
          WHERE ea.company_id = $1 AND ea.id = $2 AND ea.branch_id = $3
            AND c.camera_role = 'ATTENDANCE_STATION' AND c.deleted_at IS NULL
          LIMIT 1`,
        [agent.companyId, agent.id, agent.branchId],
      ),
      pool.query(
        `SELECT e.id::text AS "employeeId", e.employee_number AS "employeeNumber",
                concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS name,
                fe.embedding::text AS embedding,
                fe.quality_score::float8 AS "qualityScore",
                fe.model_name AS "modelName", fe.model_version AS "modelVersion"
           FROM employees e
           JOIN face_embeddings fe ON fe.company_id = e.company_id AND fe.employee_id = e.id
             AND fe.status = 'ACTIVE' AND fe.deleted_at IS NULL
           JOIN face_enrollments fen ON fen.company_id = fe.company_id AND fen.id = fe.enrollment_id
             AND fen.status = 'ACTIVE' AND fen.deleted_at IS NULL
          WHERE e.company_id = $1 AND e.branch_id = $2 AND e.recognition_enabled
            AND e.deleted_at IS NULL AND e.employment_status IN ('PROBATIONARY','REGULAR')
          ORDER BY e.employee_number`,
        [agent.companyId, agent.branchId],
      ),
      // The recognition service does not make final attendance decisions from
      // this cache (the cloud still does), but keeping current/future branch
      // schedules in the signed agent configuration makes branch sync complete
      // and leaves a safe local read model for future station UX.
      pool.query(
        [
          "SELECT e.id::text AS \"employeeId\", es.schedule_id::text AS \"scheduleId\",",
          "ws.name AS \"scheduleName\", ws.weekly_rules AS \"weeklyRules\",",
          "ws.grace_minutes AS \"graceMinutes\",",
          "ws.late_threshold_minutes AS \"lateThresholdMinutes\",",
          "ws.overtime_threshold_minutes AS \"overtimeThresholdMinutes\",",
          "es.effective_from::text AS \"effectiveFrom\",",
          "es.effective_to::text AS \"effectiveTo\"",
          "FROM employee_schedules es",
          "JOIN employees e ON e.company_id = es.company_id AND e.id = es.employee_id",
          "JOIN work_schedules ws ON ws.company_id = es.company_id AND ws.id = es.schedule_id",
          "WHERE e.company_id = $1 AND e.branch_id = $2",
          "AND e.deleted_at IS NULL AND e.employment_status IN ('PROBATIONARY','REGULAR')",
          "AND ws.status = 'ACTIVE'",
          "AND (es.effective_to IS NULL OR es.effective_to >= CURRENT_DATE)",
          "ORDER BY e.employee_number, es.effective_from DESC",
        ].join(" "),
        [agent.companyId, agent.branchId],
      ),
    ]);
    const station = stationResult.rows[0];
    if (!station) {
      return NextResponse.json({ ok: false, message: "USB attendance station has not been provisioned." }, { status: 409 });
    }
    return NextResponse.json({
      ok: true,
      agent: { id: agent.id, branchId: agent.branchId },
      timezone: companyResult.rows[0]?.timezone ?? "Asia/Manila",
      settings: companyResult.rows[0]?.settings ?? {},
      // Kept as `cameras` for the mature local recognition loop's audit API;
      // it is a logical station record, not a CCTV source.
      cameras: [{
        id: station.id,
        name: station.name,
        attendanceMode: station.attendanceMode,
        recognitionThreshold: Number(station.recognitionThreshold),
        cooldownSeconds: station.cooldownSeconds,
        input: "USB_WEBCAM",
      }],
      employees: embeddingsResult.rows,
      schedules: schedulesResult.rows,
    }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    console.error("Recognition v3 config failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to load USB attendance configuration." }, { status: 500 });
  }
}
