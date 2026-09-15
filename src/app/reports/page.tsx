import { headers } from "next/headers";
import { redirect } from "next/navigation";
import ReportsClient from "./reports-client";
import { auth } from "@/lib/auth";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export default async function ReportsPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) redirect("/onboarding");
  const authorization = await getAuthorizationMap(tenant);
  if (!authorization["reports.view"]) redirect("/dashboard?denied=reports");
  return <ReportsClient organization={{
    name: tenant.companyName,
    timezone: tenant.companyTimezone,
    currency: tenant.companyCurrency,
  }} />;
}
