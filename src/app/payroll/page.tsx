import { headers } from "next/headers";
import { redirect } from "next/navigation";
import PayrollClient from "./payroll-client";
import { auth } from "@/lib/auth";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export default async function PayrollPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) redirect("/onboarding");
  const authorization = await getAuthorizationMap(tenant);
  if (!authorization["payroll.view"]) redirect("/dashboard?denied=payroll");
  return <PayrollClient organization={{ name: tenant.companyName, timezone: tenant.companyTimezone }} />;
}
