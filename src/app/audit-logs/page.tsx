import { headers } from "next/headers";
import { redirect } from "next/navigation";
import AuditLogsClient from "./audit-logs-client";
import { auth } from "@/lib/auth";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export default async function AuditLogsPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) redirect("/onboarding");
  const authorization = await getAuthorizationMap(tenant);
  if (!authorization["audit_logs.view"]) redirect("/dashboard?denied=audit-logs");
  return <AuditLogsClient organization={{ name: tenant.companyName, timezone: tenant.companyTimezone }} />;
}
