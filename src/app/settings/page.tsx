import { headers } from "next/headers";
import { redirect } from "next/navigation";
import SettingsClient from "./settings-client";
import { auth } from "@/lib/auth";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export default async function SettingsPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) redirect("/onboarding");
  const authorization = await getAuthorizationMap(tenant);
  if (!authorization["settings.manage"]?.companyWide) redirect("/dashboard?denied=settings");
  return <SettingsClient organization={{ name: tenant.companyName, timezone: tenant.companyTimezone }} />;
}
