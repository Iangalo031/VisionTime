import { headers } from "next/headers";
import { redirect } from "next/navigation";
import InventoryClient from "./inventory-client";
import { auth } from "@/lib/auth";
import { getTenantAuthorizationContext } from "@/lib/tenant";

export default async function InventoryPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  // Resolve tenant and permissions together rather than doing separate
  // lookups. The API repeats this boundary for every protected data request.
  const access = await getTenantAuthorizationContext(session.user.id);
  if (!access) redirect("/onboarding");
  const { authorization } = access;
  if (!authorization["inventory.view"]) redirect("/dashboard?denied=inventory");
  return <InventoryClient userId={session.user.id} />;
}
