import type { Metadata } from "next";
import { ForgotPasswordForm } from "@/components/forgot-password-form";
import { RecoveryShell } from "@/components/recovery-shell";

export const metadata: Metadata = { title: "Forgot password" };

export default function ForgotPasswordPage() {
  return (
    <RecoveryShell
      title="Forgot your password?"
      description="Enter the email address used for your VisionTime account."
    >
      <ForgotPasswordForm />
    </RecoveryShell>
  );
}
