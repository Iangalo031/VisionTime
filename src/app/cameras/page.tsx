import { headers } from "next/headers";
import { redirect } from "next/navigation";
import CamerasClient from "./cameras-client";
import { auth } from "@/lib/auth";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export default async function CamerasPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) redirect("/onboarding");
  const authorization = await getAuthorizationMap(tenant);
  if (!authorization["cameras.view"]) redirect("/dashboard?denied=cameras");
  return <CamerasClient organization={{ name: tenant.companyName }} />;
}
