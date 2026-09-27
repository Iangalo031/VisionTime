import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import BillingClient from "./billing-client";
export default async function BillingPage() { const session = await auth.api.getSession({ headers: await headers() }); if (!session) redirect("/login?next=/billing"); return <BillingClient />; }
