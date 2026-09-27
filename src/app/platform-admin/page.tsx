import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { isPlatformAdmin } from "@/lib/subscriptions";
import PlatformAdminClient from "./platform-admin-client";
export default async function PlatformAdminPage() { const session = await auth.api.getSession({ headers: await headers() }); if (!session) redirect("/login"); if (!(await isPlatformAdmin(session.user.email))) redirect("/dashboard?denied=platform-admin"); return <PlatformAdminClient />; }
