import { headers } from "next/headers";
import { redirect } from "next/navigation";
import AttendanceClient from "./attendance-client";
import { auth } from "@/lib/auth";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export default async function AttendancePage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");

  const tenant = await getTenantContext(session.user.id);
  if (!tenant) redirect("/onboarding");

  const authorization = await getAuthorizationMap(tenant);
  if (!authorization["attendance.view"]) {
    redirect("/dashboard?denied=attendance");
  }

  return (
    <AttendanceClient
      organization={{ name: tenant.companyName, timezone: tenant.companyTimezone }}
    />
  );
}
