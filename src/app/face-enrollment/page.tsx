import { headers } from "next/headers";
import { redirect } from "next/navigation";
import FaceEnrollmentClient from "./face-enrollment-client";
import { auth } from "@/lib/auth";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export default async function FaceEnrollmentPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) redirect("/onboarding");
  const authorization = await getAuthorizationMap(tenant);
  if (!authorization["employees.view"]) redirect("/dashboard?denied=biometrics");
  return <FaceEnrollmentClient organization={{ name: tenant.companyName }} />;
}
