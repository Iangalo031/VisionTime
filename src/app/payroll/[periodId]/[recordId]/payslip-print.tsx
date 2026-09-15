"use client";

import { ArrowLeft, Printer } from "lucide-react";
import { useRouter } from "next/navigation";

export default function PayslipActions() {
  const router = useRouter();
  return <div className="print:hidden flex items-center gap-2">
    <button type="button" onClick={() => router.back()} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50"><ArrowLeft className="size-4" />Back</button>
    <button type="button" onClick={() => window.print()} className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-bold text-white hover:bg-blue-700"><Printer className="size-4" />Print / Save PDF</button>
  </div>;
}
