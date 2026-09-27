import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type OnboardingInput = {
  companyName?: unknown;
  branchName?: unknown;
  branchCode?: unknown;
  address?: unknown;
};

function cleanText(value: unknown, maximum: number) {
  return typeof value === "string" ? value.trim().slice(0, maximum) : "";
}

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });

  if (!session) {
    return NextResponse.json(
      { ok: false, message: "Authentication is required." },
      { status: 401 },
    );
  }

  let input: OnboardingInput;

  try {
    input = (await request.json()) as OnboardingInput;
  } catch {
    return NextResponse.json(
      { ok: false, message: "The form data is invalid." },
      { status: 400 },
    );
  }

  const companyName = cleanText(input.companyName, 120);
  const branchName = cleanText(input.branchName, 120);
  const branchCode = cleanText(input.branchCode, 20).toUpperCase();
  const address = cleanText(input.address, 500);

  if (companyName.length < 2 || branchName.length < 2) {
    return NextResponse.json(
      { ok: false, message: "Enter a valid company and branch name." },
      { status: 400 },
    );
  }

  if (!/^[A-Z0-9][A-Z0-9_-]{1,19}$/.test(branchCode)) {
    return NextResponse.json(
      {
        ok: false,
        message:
          "Branch code must use 2–20 letters, numbers, underscores, or hyphens.",
      },
      { status: 400 },
    );
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext($1)::bigint)",
      [`better-auth:${session.user.id}`],
    );

    const existingIdentity = await client.query(
      `
        SELECT id
        FROM users
        WHERE auth_provider = 'better-auth'
          AND auth_subject = $1
        LIMIT 1
      `,
      [session.user.id],
    );

    if (existingIdentity.rowCount) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, code: "ALREADY_ONBOARDED", message: "Setup is already complete." },
        { status: 409 },
      );
    }

    const existingEmail = await client.query(
      `
        SELECT id
        FROM users
        WHERE lower(email) = lower($1)
          AND deleted_at IS NULL
        LIMIT 1
      `,
      [session.user.email],
    );

    if (existingEmail.rowCount) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        {
          ok: false,
          message: "This email is already linked to a VisionTime company.",
        },
        { status: 409 },
      );
    }

    const companyResult = await client.query<{ id: string }>(
      `
        INSERT INTO companies (name, contact_email, timezone, currency)
        VALUES ($1, $2, 'Asia/Manila', 'PHP')
        RETURNING id
      `,
      [companyName, session.user.email],
    );
    const companyId = companyResult.rows[0].id;

    const branchResult = await client.query<{ id: string }>(
      `
        INSERT INTO branches (
          company_id, branch_code, name, address, timezone, status
        )
        VALUES ($1, $2, $3, NULLIF($4, ''), 'Asia/Manila', 'ACTIVE')
        RETURNING id
      `,
      [companyId, branchCode, branchName, address],
    );
    const branchId = branchResult.rows[0].id;

    const userResult = await client.query<{ id: string }>(
      `
        INSERT INTO users (
          company_id,
          email,
          full_name,
          email_verified_at,
          status,
          auth_provider,
          auth_subject
        )
        VALUES ($1, $2, $3, $4, 'ACTIVE', 'better-auth', $5)
        RETURNING id
      `,
      [
        companyId,
        session.user.email.toLowerCase(),
        session.user.name.trim(),
        session.user.emailVerified ? new Date() : null,
        session.user.id,
      ],
    );
    const userId = userResult.rows[0].id;

    // Every new tenant starts with a real, server-enforced 30-day trial.
    // Billing activation later changes this single record rather than relying
    // on a browser-only timer or a client-side plan flag.
    await client.query(
      `
        INSERT INTO company_subscriptions (
          company_id, plan_code, status, branch_limit, trial_starts_at, trial_ends_at
        ) VALUES ($1, 'TRIAL', 'TRIALING', 1, now(), now() + interval '30 days')
        ON CONFLICT (company_id) DO NOTHING
      `,
      [companyId],
    );

    const roleResult = await client.query<{ id: string }>(
      `
        INSERT INTO roles (company_id, name, description, is_system_role)
        VALUES (
          $1,
          'Owner',
          'Full company access for the account that created this workspace.',
          true
        )
        RETURNING id
      `,
      [companyId],
    );
    const roleId = roleResult.rows[0].id;

    const permissionsResult = await client.query(
      `
        INSERT INTO role_permissions (role_id, permission_code)
        SELECT $1, code
        FROM permissions
      `,
      [roleId],
    );

    if (!permissionsResult.rowCount) {
      throw new Error("No permission records are available for the Owner role.");
    }

    await client.query(
      `
        INSERT INTO user_roles (company_id, user_id, role_id, branch_id)
        VALUES ($1, $2, $3, NULL)
      `,
      [companyId, userId, roleId],
    );

    await client.query(
      `
        INSERT INTO audit_logs (
          company_id, actor_user_id, action, entity_type, entity_id, metadata
        )
        VALUES (
          $1,
          $2,
          'company.onboarded',
          'company',
          $1,
          jsonb_build_object(
            'branchId', $3::text,
            'branchCode', $4::text,
            'permissionCount', $5::int
          )
        )
      `,
      [companyId, userId, branchId, branchCode, permissionsResult.rowCount],
    );

    await client.query("COMMIT");

    return NextResponse.json(
      {
        ok: true,
        company: { id: companyId, name: companyName },
        branch: { id: branchId, code: branchCode, name: branchName },
        role: "Owner",
        permissionCount: permissionsResult.rowCount,
      },
      { status: 201 },
    );
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);

    console.error(
      "VisionTime onboarding failed:",
      error instanceof Error ? error.message : "Unknown database error",
    );

    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "23505"
    ) {
      return NextResponse.json(
        {
          ok: false,
          message: "This account or company setup already exists.",
        },
        { status: 409 },
      );
    }

    return NextResponse.json(
      { ok: false, message: "Unable to complete company setup." },
      { status: 500 },
    );
  } finally {
    client.release();
  }
}
