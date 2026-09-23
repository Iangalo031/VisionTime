import { NextResponse } from "next/server";
import { authenticateEdgeAgent } from "@/lib/edge-auth";
import { recognitionWorkWindow, recalculateAttendanceDay } from "@/lib/attendance";
import { pool } from "@/lib/postgres";
import { consumeEdgeAgentRateLimit, rateLimitHeaders } from "@/lib/security";
import type { TenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Detection = {
  sourceEventId: string; cameraId: string; employeeId: string; capturedAt: string;
  confidence: number; modelName: string; modelVersion: string;
  confirmationFrames: number; liveness: string;
};

export async function POST(request: Request) {
  const agent = await authenticateEdgeAgent(request);
  if (!agent) return NextResponse.json({ ok: false, message: "Invalid edge-agent token." }, { status: 401 });
  const rate = await consumeEdgeAgentRateLimit({
    companyId: agent.companyId, agentId: agent.id,
    policy: "recognition-events", limit: 180, windowSeconds: 60,
  });
  if (!rate.allowed) return NextResponse.json(
    { ok: false, message: "Recognition event rate limit reached." },
    { status: 429, headers: rateLimitHeaders(rate) },
  );
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch {
    return NextResponse.json({ ok: false, message: "Invalid recognition event batch." }, { status: 400 });
  }
  const detections = Array.isArray(body.detections) ? body.detections.slice(0, 25) : [];
  const companyResult = await pool.query<{ timezone: string; currency: string; name: string; settings: Record<string, unknown> }>(
    `SELECT timezone, currency, name, recognition_settings AS settings FROM companies WHERE id = $1`,
    [agent.companyId],
  );
  const company = companyResult.rows[0];
  if (!company) return NextResponse.json({ ok: false, message: "Company is unavailable." }, { status: 404 });
  const settings = company.settings ?? {};
  const reviewThreshold = Number(settings.reviewThreshold ?? 0.363);
  const minimumWorkMinutes = Math.max(0, Number(settings.minimumWorkMinutes ?? 60));
  const requiredFrames = Math.max(1, Number(settings.confirmationFrames ?? 3));
  const calculationTenant: TenantContext = {
    userId: agent.id, companyId: agent.companyId, companyName: company.name,
    companyTimezone: company.timezone, companyCurrency: company.currency, roleName: "Edge Agent",
  };
  const results: Array<Record<string, unknown>> = [];
  const client = await pool.connect();
  try {
    for (const raw of detections) {
      const value = typeof raw === "object" && raw !== null ? raw as Record<string, unknown> : {};
      const detection: Detection = {
        sourceEventId: typeof value.sourceEventId === "string" ? value.sourceEventId : "",
        cameraId: typeof value.cameraId === "string" ? value.cameraId : "",
        employeeId: typeof value.employeeId === "string" ? value.employeeId : "",
        capturedAt: typeof value.capturedAt === "string" ? value.capturedAt : "",
        confidence: Number(value.confidence),
        modelName: typeof value.modelName === "string" ? value.modelName.slice(0, 80) : "",
        modelVersion: typeof value.modelVersion === "string" ? value.modelVersion.slice(0, 80) : "",
        confirmationFrames: Number(value.confirmationFrames),
        liveness: typeof value.liveness === "string" ? value.liveness.slice(0, 60) : "NOT_EVALUATED",
      };
      const captured = new Date(detection.capturedAt);
      if (!uuidPattern.test(detection.sourceEventId) || !uuidPattern.test(detection.cameraId) ||
          !uuidPattern.test(detection.employeeId) || !Number.isFinite(detection.confidence) ||
          detection.confidence < 0 || detection.confidence > 1 || Number.isNaN(captured.getTime()) ||
          captured.getTime() > Date.now() + 5 * 60_000 || captured.getTime() < Date.now() - 7 * 86_400_000) {
        results.push({ sourceEventId: detection.sourceEventId, outcome: "INVALID" });
        continue;
      }
      await client.query("BEGIN");
      try {
        const existing = await client.query(
          `SELECT id::text AS id, decision FROM attendance_events WHERE company_id = $1 AND source_event_id = $2`,
          [agent.companyId, detection.sourceEventId],
        );
        if (existing.rows[0]) {
          await client.query("COMMIT");
          results.push({ sourceEventId: detection.sourceEventId, outcome: "IDEMPOTENT", eventId: existing.rows[0].id });
          continue;
        }
        const subjectResult = await client.query<{
          attendanceMode: string; threshold: number; cooldownSeconds: number; branchId: string;
        }>(
          `SELECT c.attendance_mode AS "attendanceMode",
                  c.recognition_threshold::float8 AS threshold,
                  c.recognition_cooldown_seconds AS "cooldownSeconds",
                  e.branch_id::text AS "branchId"
           FROM edge_agents ea
           JOIN cameras c ON c.company_id = ea.company_id AND c.id = ea.attendance_station_camera_id
           JOIN employees e ON e.company_id = ea.company_id AND e.branch_id = ea.branch_id
           WHERE ea.company_id = $1 AND ea.branch_id = $2 AND ea.id = $3
             AND c.id = $4 AND c.camera_role = 'ATTENDANCE_STATION'
             AND e.id = $5 AND c.recognition_enabled AND c.attendance_enabled
             AND c.status <> 'DISABLED' AND c.deleted_at IS NULL
             AND e.recognition_enabled AND e.deleted_at IS NULL
             AND e.employment_status IN ('PROBATIONARY','REGULAR')
             AND EXISTS (
               SELECT 1 FROM face_embeddings fe WHERE fe.company_id = e.company_id
                 AND fe.employee_id = e.id AND fe.status = 'ACTIVE' AND fe.deleted_at IS NULL
             )
           FOR UPDATE OF ea, c, e`,
          [agent.companyId, agent.branchId, agent.id, detection.cameraId, detection.employeeId],
        );
        const subject = subjectResult.rows[0];
        if (!subject || detection.modelName !== "opencv-sface") {
          await client.query("ROLLBACK");
          results.push({ sourceEventId: detection.sourceEventId, outcome: "UNAVAILABLE" });
          continue;
        }
        if (detection.confidence < reviewThreshold) {
          await client.query("ROLLBACK");
          results.push({ sourceEventId: detection.sourceEventId, outcome: "REJECTED_LOW_CONFIDENCE" });
          continue;
        }
        if (subject.attendanceMode === "MONITOR") {
          await client.query(`UPDATE cameras SET last_recognition_at = $2 WHERE company_id = $1 AND id = $3`,
            [agent.companyId, detection.capturedAt, detection.cameraId]);
          await client.query("COMMIT");
          results.push({ sourceEventId: detection.sourceEventId, outcome: "MONITOR_ONLY" });
          continue;
        }
        const recent = await client.query(
          `SELECT id FROM attendance_events
           WHERE company_id = $1 AND employee_id = $2 AND camera_id = $3
             AND source = 'RECOGNITION' AND decision = 'ACCEPTED'
             AND captured_at >= $4::timestamptz - make_interval(secs => $5::int)
             AND captured_at <= $4::timestamptz + interval '5 seconds' LIMIT 1`,
          [agent.companyId, detection.employeeId, detection.cameraId, detection.capturedAt, subject.cooldownSeconds],
        );
        if (recent.rowCount) {
          await client.query("ROLLBACK");
          results.push({ sourceEventId: detection.sourceEventId, outcome: "DUPLICATE_COOLDOWN" });
          continue;
        }

        const window = await recognitionWorkWindow(
          client, agent.companyId, detection.employeeId, detection.capturedAt, company.timezone,
        );
        const workDate = window.workDate;
        const dayEvents = await client.query<{ eventType: string; capturedAt: Date }>(
          `SELECT event_type AS "eventType", captured_at AS "capturedAt" FROM attendance_events
           WHERE company_id = $1 AND employee_id = $2 AND decision = 'ACCEPTED'
             AND (captured_at AT TIME ZONE $4)::date = $3::date
           ORDER BY captured_at`,
          [agent.companyId, detection.employeeId, workDate, company.timezone],
        );
        const timeIn = dayEvents.rows.find((event) => event.eventType === "TIME_IN");
        const timeOut = [...dayEvents.rows].reverse().find((event) => event.eventType === "TIME_OUT");
        let eventType: "TIME_IN" | "TIME_OUT";
        let stateOutcome = "";
        if (subject.attendanceMode === "ENTRY") {
          if (timeIn) stateOutcome = "ALREADY_TIMED_IN";
          eventType = "TIME_IN";
        } else if (subject.attendanceMode === "EXIT") {
          if (!timeIn) stateOutcome = "NO_TIME_IN";
          else if (timeOut && captured.getTime() <= timeOut.capturedAt.getTime()) stateOutcome = "ALREADY_TIMED_OUT";
          else if (!timeOut && captured.getTime() - timeIn.capturedAt.getTime() < minimumWorkMinutes * 60_000) stateOutcome = "MINIMUM_WORK_DURATION";
          eventType = "TIME_OUT";
        } else if (!timeIn) {
          eventType = "TIME_IN";
        } else {
          eventType = "TIME_OUT";
          if (timeOut && captured.getTime() <= timeOut.capturedAt.getTime()) stateOutcome = "ALREADY_TIMED_OUT";
          else if (!timeOut && captured.getTime() - timeIn.capturedAt.getTime() < minimumWorkMinutes * 60_000) stateOutcome = "MINIMUM_WORK_DURATION";
        }
        if (eventType === "TIME_IN" && window.outcome) stateOutcome = window.outcome;
        if (stateOutcome) {
          await client.query("ROLLBACK");
          results.push({ sourceEventId: detection.sourceEventId, outcome: stateOutcome });
          continue;
        }

        const decision = detection.confidence >= Number(subject.threshold) &&
          detection.confirmationFrames >= requiredFrames ? "ACCEPTED" : "REVIEW";
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO attendance_events (
             company_id, branch_id, employee_id, camera_id, source_event_id,
             event_type, captured_at, confidence, recognition_model,
             recognition_model_version, source, decision, recognition_metadata
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'RECOGNITION',$11,$12::jsonb)
           RETURNING id`,
          [agent.companyId, subject.branchId, detection.employeeId, detection.cameraId,
           detection.sourceEventId, eventType, detection.capturedAt, detection.confidence,
           detection.modelName, detection.modelVersion, decision,
           JSON.stringify({ confirmationFrames: detection.confirmationFrames, liveness: detection.liveness,
             workerVersion: typeof body.workerVersion === "string" ? body.workerVersion.slice(0, 40) : "unknown" })],
        );
        await client.query(
          `UPDATE cameras SET last_recognition_at = GREATEST(COALESCE(last_recognition_at, $2::timestamptz), $2::timestamptz)
           WHERE company_id = $1 AND id = $3`,
          [agent.companyId, detection.capturedAt, detection.cameraId],
        );
        let attendanceDayId: string | null = null;
        if (decision === "ACCEPTED") {
          const summary = await recalculateAttendanceDay(client, calculationTenant, detection.employeeId, workDate);
          attendanceDayId = summary.attendanceDayId;
        }
        await client.query("COMMIT");
        results.push({ sourceEventId: detection.sourceEventId, outcome: decision, eventType,
          eventId: inserted.rows[0].id, attendanceDayId });
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        console.error("Recognition event failed:", error instanceof Error ? error.message : "Unknown error");
        results.push({ sourceEventId: detection.sourceEventId, outcome: "SERVER_ERROR" });
      }
    }
    return NextResponse.json({ ok: true, results }, { headers: rateLimitHeaders(rate) });
  } finally { client.release(); }
}
