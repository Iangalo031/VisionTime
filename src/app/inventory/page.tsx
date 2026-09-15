import { headers } from "next/headers";
import { redirect } from "next/navigation";
import InventoryClient from "./inventory-client";
import { auth } from "@/lib/auth";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export default async function InventoryPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) redirect("/onboarding");
  const authorization = await getAuthorizationMap(tenant);
  if (!authorization["inventory.view"]) redirect("/dashboard?denied=inventory");
  return <InventoryClient organization={{ name: tenant.companyName, currency: tenant.companyCurrency }} />;
}
