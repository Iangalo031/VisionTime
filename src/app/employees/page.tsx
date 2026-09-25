import { headers } from "next/headers";
import { redirect } from "next/navigation";
import EmployeesClient from "./employees-client";
import { auth } from "@/lib/auth";
import { getTenantAuthorizationContext } from "@/lib/tenant";

export default async function EmployeesPage() {
  const session = await auth.api.getSession({ headers: await headers() });

  if (!session) {
    redirect("/login");
  }

  const access = await getTenantAuthorizationContext(session.user.id);

  if (!access) {
    redirect("/onboarding");
  }

  if (!access.authorization["employees.view"]) {
    redirect("/dashboard?denied=employees");
  }

  return (
    <EmployeesClient
      organization={{ name: access.tenant.companyName, currency: access.tenant.companyCurrency }}
    />
  );
}
