import { headers } from "next/headers";
import { redirect } from "next/navigation";
import OnboardingClient from "./onboarding-client";
import { auth } from "@/lib/auth";
import { getTenantContext } from "@/lib/tenant";

export default async function OnboardingPage() {
  const session = await auth.api.getSession({ headers: await headers() });

  if (!session) {
    redirect("/login");
  }

  const tenant = await getTenantContext(session.user.id);

  if (tenant) {
    redirect("/dashboard");
  }

  return (
    <OnboardingClient
      user={{ name: session.user.name, email: session.user.email }}
    />
  );
}
