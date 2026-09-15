import { headers } from "next/headers";
import { redirect } from "next/navigation";
import StockScanClient from "./stock-scan-client";
import { auth } from "@/lib/auth";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export default async function StockScanPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login?next=/stock-scan");
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) redirect("/employee-activate");
  const authorization = await getAuthorizationMap(tenant);
  if (!authorization["inventory.consume"]) redirect("/dashboard?denied=stock-scan");
  return <StockScanClient />;
}
