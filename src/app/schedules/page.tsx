import { headers } from "next/headers";
import { redirect } from "next/navigation";
import SchedulesClient from "./schedules-client";
import { auth } from "@/lib/auth";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export default async function SchedulesPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) redirect("/onboarding");
  const authorization = await getAuthorizationMap(tenant);
  if (!authorization["schedules.manage"]?.companyWide) redirect("/dashboard?denied=schedules");
  return <SchedulesClient organization={{ name: tenant.companyName, timezone: tenant.companyTimezone }} />;
}
