import type { Metadata } from "next";
import { RecoveryShell } from "@/components/recovery-shell";
import { ResetPasswordForm } from "@/components/reset-password-form";

export const metadata: Metadata = { title: "Reset password" };

type SearchValue = string | string[] | undefined;

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, SearchValue>>;
}) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : "";
  const invalid = params.error === "INVALID_TOKEN";

  return (
    <RecoveryShell
      title="Create a new password"
      description="Use at least 10 characters. The reset link works only once."
    >
      <ResetPasswordForm token={token} invalid={invalid} />
    </RecoveryShell>
  );
}
