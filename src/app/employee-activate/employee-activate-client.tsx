"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { CheckCircle2, Eye, EyeOff, LoaderCircle, LockKeyhole, Mail, ScanBarcode, ShieldCheck } from "lucide-react";

export default function EmployeeActivateClient({ token, currentUser }: { token: string; currentUser: { name: string; email: string } | null }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [activated, setActivated] = useState(false);

  async function activate() {
    const response = await fetch("/api/inventory/employee-activate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) });
    const payload = await response.json() as { ok?: boolean; message?: string };
    if (!response.ok || !payload.ok) throw new Error(payload.message ?? "Unable to activate employee access.");
    setActivated(true);
    window.setTimeout(() => { router.replace("/stock-scan"); router.refresh(); }, 900);
  }

  async function create(event: FormEvent) {
    event.preventDefault(); setError("");
    if (!token) { setError("This activation link is incomplete."); return; }
    if (password.length < 10) { setError("Password must contain at least 10 characters."); return; }
    if (password !== confirm) { setError("The passwords do not match."); return; }
    setBusy(true);
    try {
      const result = await authClient.signUp.email({ name: name.trim(), email: email.trim().toLowerCase(), password });
      if (result.error) throw new Error(result.error.message ?? "Unable to create the scanner login.");
      await activate();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to activate employee access."); }
    finally { setBusy(false); }
  }

  async function activateSignedIn() {
    setBusy(true); setError("");
    try { await activate(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to activate employee access."); }
    finally { setBusy(false); }
  }

  const next = encodeURIComponent(`/employee-activate?token=${token}`);
  return <main className="min-h-screen bg-[#07130f] p-4 text-white sm:p-8"><div className="mx-auto grid min-h-[calc(100vh-2rem)] max-w-5xl place-items-center"><section className="w-full max-w-xl rounded-[2rem] border border-white/10 bg-white/[.06] p-6 shadow-2xl sm:p-9"><div className="grid size-14 place-items-center rounded-2xl bg-emerald-500 text-slate-950"><ScanBarcode className="size-7" /></div><p className="mt-6 text-xs font-black uppercase tracking-[.18em] text-emerald-300">VisionTime employee access</p><h1 className="mt-3 text-3xl font-semibold tracking-[-.04em]">Activate your stock scanner login</h1><p className="mt-3 text-sm leading-6 text-slate-400">This login opens only the fast stock scanner for the branch assigned to your employee record.</p>
    {!token && <div className="mt-6 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">Ask the company Owner for a new employee activation link.</div>}
    {activated && <div className="mt-6 flex items-center gap-3 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 p-5"><CheckCircle2 className="size-6 text-emerald-400" /><div><p className="font-black">Scanner access activated</p><p className="mt-1 text-xs text-slate-400">Opening your branch scanner…</p></div></div>}
    {!activated && token && currentUser && <div className="mt-7 rounded-2xl border border-white/10 bg-black/20 p-5"><p className="text-xs text-slate-400">Currently signed in as</p><p className="mt-1 font-black">{currentUser.name}</p><p className="text-sm text-slate-300">{currentUser.email}</p><button disabled={busy} onClick={() => void activateSignedIn()} className="mt-5 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 font-black text-slate-950 disabled:opacity-50">{busy ? <LoaderCircle className="size-5 animate-spin" /> : <ShieldCheck className="size-5" />}Activate this account</button></div>}
    {!activated && token && !currentUser && <form onSubmit={create} className="mt-7 space-y-4"><label className="block"><span className="mb-2 block text-xs font-bold text-slate-300">Complete name</span><input required value={name} onChange={(e) => setName(e.target.value)} className="h-12 w-full rounded-2xl border border-white/10 bg-black/25 px-4 outline-none focus:border-emerald-400" /></label><label className="block"><span className="mb-2 block text-xs font-bold text-slate-300">Employee email</span><span className="relative block"><Mail className="absolute left-4 top-3.5 size-5 text-slate-500" /><input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="h-12 w-full rounded-2xl border border-white/10 bg-black/25 pl-12 pr-4 outline-none focus:border-emerald-400" /></span></label><label className="block"><span className="mb-2 block text-xs font-bold text-slate-300">Create password</span><span className="relative block"><LockKeyhole className="absolute left-4 top-3.5 size-5 text-slate-500" /><input required minLength={10} type={show ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} className="h-12 w-full rounded-2xl border border-white/10 bg-black/25 pl-12 pr-12 outline-none focus:border-emerald-400" /><button type="button" onClick={() => setShow((value) => !value)} className="absolute right-3 top-2.5 grid size-8 place-items-center text-slate-400">{show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</button></span></label><label className="block"><span className="mb-2 block text-xs font-bold text-slate-300">Confirm password</span><input required minLength={10} type={show ? "text" : "password"} value={confirm} onChange={(e) => setConfirm(e.target.value)} className="h-12 w-full rounded-2xl border border-white/10 bg-black/25 px-4 outline-none focus:border-emerald-400" /></label><button disabled={busy} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 font-black text-slate-950 disabled:opacity-50">{busy && <LoaderCircle className="size-5 animate-spin" />}Create scanner login</button><p className="text-center text-xs text-slate-500">Already created a VisionTime login? <Link className="font-black text-emerald-300" href={`/login?next=${next}`}>Sign in, then activate</Link></p></form>}
    {error && <div className="mt-5 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</div>}
  </section></div></main>;
}
