import { headers } from "next/headers";
import { redirect } from "next/navigation";
import EmployeesClient from "./employees-client";
import { auth } from "@/lib/auth";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export default async function EmployeesPage() {
  const session = await auth.api.getSession({ headers: await headers() });

  if (!session) {
    redirect("/login");
  }

  const tenant = await getTenantContext(session.user.id);

  if (!tenant) {
    redirect("/onboarding");
  }

  const authorization = await getAuthorizationMap(tenant);

  if (!authorization["employees.view"]) {
    redirect("/dashboard?denied=employees");
  }

  return (
    <EmployeesClient
      organization={{ name: tenant.companyName, currency: tenant.companyCurrency }}
    />
  );
}
