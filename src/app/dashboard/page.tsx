import { headers } from "next/headers";
import { redirect } from "next/navigation";
import DashboardClient from "./dashboard-client";
import { auth } from "@/lib/auth";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export default async function DashboardPage() {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session) {
    redirect("/login");
  }

  const tenant = await getTenantContext(session.user.id);

  if (!tenant) {
    redirect("/onboarding");
  }

  const authorization = await getAuthorizationMap(tenant);
  if (authorization["inventory.consume"] && !authorization["inventory.view"]) {
    redirect("/stock-scan");
  }

  return (
    <DashboardClient
      user={{
        name: session.user.name,
        email: session.user.email,
      }}
      organization={{
        name: tenant.companyName,
        role: tenant.roleName,
        timezone: tenant.companyTimezone,
        currency: tenant.companyCurrency,
      }}
    />
  );
}
