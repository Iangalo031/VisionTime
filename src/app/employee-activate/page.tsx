import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import EmployeeActivateClient from "./employee-activate-client";

type SearchValue = string | string[] | undefined;

export default async function EmployeeActivatePage({ searchParams }: { searchParams: Promise<Record<string, SearchValue>> }) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : "";
  const session = await auth.api.getSession({ headers: await headers() });
  return <EmployeeActivateClient token={token} currentUser={session ? { name: session.user.name, email: session.user.email } : null} />;
}
