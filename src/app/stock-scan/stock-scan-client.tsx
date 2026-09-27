"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";
import { Activity, Boxes, CheckCircle2, History, LoaderCircle, LogOut, PackageMinus, Radio, RotateCcw, ScanBarcode, XCircle } from "lucide-react";
import BranchBroadcastListener from "./branch-broadcast-listener";
import BranchAttendanceStatus from "./branch-attendance-status";

type ScannerData = {
  ok: true;
  organization: { name: string };
  employee: { employeeId: string; employeeNumber: string; employeeName: string; branchId: string; branchName: string };
  capabilities: { branchStationManage: boolean };
  history: Array<{ id: string; sku: string; barcode: string; itemName: string; unit: string; quantity: number; remainingQuantity: number; createdAt: string; voided: boolean; canVoid: boolean }>;
};
type ScanResult = { movementId: string; item: { sku: string; barcode: string; name: string; unit: string }; deductedQuantity: number; remainingQuantity: number };

async function payload(response: Response) {
  const value = await response.json() as Record<string, unknown>;
  if (!response.ok || value.ok !== true) throw new Error(typeof value.message === "string" ? value.message : "Request failed.");
  return value;
}

function number(value: number) { return new Intl.NumberFormat("en-PH", { maximumFractionDigits: 4 }).format(value); }
function when(value: string) { return new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)); }

export default function StockScanClient() {
  const [data, setData] = useState<ScannerData | null>(null);
  const [barcode, setBarcode] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [lastScan, setLastScan] = useState<ScanResult | null>(null);
  const [scannerActive, setScannerActive] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const scannerBuffer = useRef("");
  const scannerLastKey = useRef(0);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/stock-scan", { cache: "no-store" });
      setData(await payload(response) as unknown as ScannerData);
    } catch (error) { setMessage({ type: "error", text: error instanceof Error ? error.message : "Unable to load scanner." }); }
  }, []);
  useEffect(() => { void load(); inputRef.current?.focus(); }, [load]);

  // Scanner errors are actionable only in the moment. Clear them quickly so
  // the next barcode scan is never obscured by an old warning.
  useEffect(() => {
    if (message?.type !== "error") return;
    const timer = window.setTimeout(() => setMessage((current) => current?.type === "error" ? null : current), 5_000);
    return () => window.clearTimeout(timer);
  }, [message]);

  const scan = useCallback(async (raw: string) => {
    const clean = raw.trim();
    if (!clean || busy) return;
    setBusy(true); setMessage(null); setLastScan(null);
    try {
      const response = await fetch("/api/stock-scan", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ barcode: clean, quantity: quantity || 1 }),
      });
      const result = await payload(response) as unknown as { ok: true } & ScanResult;
      setLastScan(result);
      setMessage({ type: "success", text: `${number(result.deductedQuantity)} ${result.item.unit} deducted successfully.` });
      setBarcode(""); setQuantity("1");
      await load();
    } catch (error) {
      setMessage({ type: "error", text: error instanceof Error ? error.message : "Unable to deduct stock." });
      setBarcode("");
    } finally { setBusy(false); window.setTimeout(() => inputRef.current?.focus(), 50); }
  }, [busy, load, quantity]);

  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target?.matches("input, textarea, select") || target?.isContentEditable) return;
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      const now = performance.now();
      if (event.key === "Enter") {
        const value = scannerBuffer.current;
        scannerBuffer.current = ""; scannerLastKey.current = 0;
        if (value.length >= 3) { event.preventDefault(); setScannerActive(true); void scan(value); window.setTimeout(() => setScannerActive(false), 2500); }
      } else if (event.key.length === 1) {
        if (now - scannerLastKey.current > 90) scannerBuffer.current = "";
        scannerBuffer.current += event.key; scannerLastKey.current = now;
      }
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [scan]);

  async function submit(event: FormEvent) { event.preventDefault(); await scan(barcode); }
  async function voidScan(movementId: string) {
    if (busy || !window.confirm("Void this scan and restore the deducted quantity?")) return;
    setBusy(true); setMessage(null);
    try {
      const response = await fetch("/api/stock-scan", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ movementId }),
      });
      const result = await payload(response) as unknown as { ok: true; restoredQuantity: number; currentQuantity: number };
      setLastScan(null);
      setMessage({ type: "success", text: `Scan voided. ${number(result.restoredQuantity)} restored; current stock is ${number(result.currentQuantity)}.` });
      await load();
    } catch (error) {
      setMessage({ type: "error", text: error instanceof Error ? error.message : "Unable to void this scan." });
    } finally { setBusy(false); window.setTimeout(() => inputRef.current?.focus(), 50); }
  }
  async function signOut() { await authClient.signOut(); window.location.assign("/login"); }
  const isScanning = scannerActive || busy;

  return <main className="min-h-screen bg-[#07130f] p-3 text-white sm:p-5">
    <div className="mx-auto max-w-[1400px]">
      <header className="flex min-h-16 items-center gap-3 border-b border-white/10 py-3"><div className="grid size-10 place-items-center rounded-xl bg-emerald-400 text-slate-950 shadow-lg shadow-emerald-500/20"><Boxes className="size-5" /></div><div className="min-w-0 flex-1"><p className="text-sm font-black">Stock Scanner</p><p className="truncate text-[11px] text-emerald-200/70">{data?.organization.name ?? "Loading company…"}</p></div>{data && <div className="hidden text-right sm:block"><p className="text-xs font-black">{data.employee.employeeName}</p><p className="mt-0.5 text-[10px] text-slate-400">{data.employee.employeeNumber} · {data.employee.branchName}</p></div>}<BranchBroadcastListener /><button onClick={() => void signOut()} className="grid size-10 place-items-center rounded-xl border border-white/10 bg-white/5 text-slate-300 transition hover:border-rose-300/30 hover:text-rose-200" title="Sign out"><LogOut className="size-4" /></button></header>

      <section className="mt-4 grid gap-4 xl:grid-cols-[1.05fr_.95fr]">
        <form onSubmit={submit} className="relative overflow-hidden rounded-2xl border border-emerald-300/25 bg-gradient-to-br from-emerald-400/20 via-emerald-500/10 to-cyan-400/10 p-4 shadow-[0_20px_45px_-30px_rgba(16,185,129,.85)] sm:p-5">
          <div className="absolute -right-12 -top-14 size-48 rounded-full bg-emerald-300/15 blur-3xl" />
          <div className="relative flex flex-wrap items-start justify-between gap-3"><div className="flex items-center gap-3"><div className={`relative grid size-11 place-items-center overflow-hidden rounded-2xl ${isScanning ? "bg-emerald-300 text-slate-950" : "bg-white/10 text-emerald-200"}`}><ScanBarcode className="size-5" />{isScanning && <span className="absolute inset-x-1 scanner-sweep h-px bg-slate-950/80" />}</div><div><p className="text-[10px] font-black uppercase tracking-[.16em] text-emerald-200">Stock movement station</p><h1 className="mt-0.5 text-lg font-black">{isScanning ? "Reading barcode…" : lastScan ? "Stock updated" : "Ready to scan"}</h1></div></div><div className={`inline-flex items-center gap-2 rounded-full border px-3 py-2 text-[10px] font-black uppercase tracking-[.12em] ${isScanning ? "border-emerald-200/40 bg-emerald-300/15 text-emerald-100" : "border-white/10 bg-black/15 text-slate-300"}`}><span className={`relative size-2 rounded-full ${isScanning ? "status-pulse bg-emerald-300 text-emerald-300" : "bg-emerald-400"}`} />{isScanning ? "Scanning" : "Scanner online"}</div></div>
          <div className="relative mt-5 rounded-2xl border border-white/10 bg-[#06120e]/65 p-3 sm:p-4"><div className="absolute inset-x-5 top-1/2 h-px bg-emerald-300/10" /><div className="relative grid gap-3 sm:grid-cols-[1fr_120px_auto]"><label className="relative block"><span className="sr-only">Barcode</span><input ref={inputRef} value={barcode} onChange={(event) => setBarcode(event.target.value)} placeholder="Scan barcode here" autoComplete="off" className="h-14 w-full rounded-xl border border-white/10 bg-black/25 px-4 text-base font-black outline-none placeholder:text-slate-600 focus:border-emerald-300" /></label><label className="relative"><span className="absolute left-3 top-2 text-[9px] font-black uppercase tracking-wider text-slate-500">Quantity</span><input type="number" min="0.0001" max="1000" step="0.0001" value={quantity} onChange={(event) => setQuantity(event.target.value)} className="h-14 w-full rounded-xl border border-white/10 bg-black/25 px-3 pt-3 text-base font-black outline-none focus:border-emerald-300" /></label><button disabled={busy || !barcode.trim()} className="inline-flex h-14 items-center justify-center gap-2 rounded-xl bg-emerald-400 px-5 text-sm font-black text-slate-950 transition hover:bg-emerald-300 disabled:opacity-50">{busy ? <LoaderCircle className="size-4 animate-spin" /> : <PackageMinus className="size-4" />}Deduct</button></div></div>
          <div className="relative mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-emerald-100/75"><span className="inline-flex items-center gap-1.5"><Radio className="size-3.5 text-emerald-300" />USB barcode scanner accepted</span><span className="inline-flex items-center gap-1.5"><Activity className="size-3.5 text-emerald-300" />Every scan deducts immediately</span>{lastScan && <span className="inline-flex items-center gap-1.5 font-bold text-emerald-200"><CheckCircle2 className="size-3.5" />Last: {lastScan.item.name}</span>}</div>
        </form>

        <BranchAttendanceStatus canManage={Boolean(data?.capabilities.branchStationManage)} />
      </section>

      {message && <section aria-live="polite" className={`mt-4 rounded-2xl border p-4 ${message.type === "success" ? "border-emerald-400/30 bg-emerald-400/10" : "border-rose-400/30 bg-rose-400/10"}`}><div className="flex items-start gap-3">{message.type === "success" ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-400" /> : <XCircle className="mt-0.5 size-5 shrink-0 text-rose-400" />}<div className="flex-1"><p className="text-sm font-black">{message.text}</p>{lastScan && <div className="mt-2 flex flex-wrap items-center gap-3"><p className="text-sm text-slate-300">{lastScan.item.name} <span className="text-slate-500">({lastScan.item.sku})</span> · Remaining: <b className="text-white">{number(lastScan.remainingQuantity)} {lastScan.item.unit}</b></p><button type="button" disabled={busy} onClick={() => void voidScan(lastScan.movementId)} className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300/30 bg-amber-300/10 px-3 py-2 text-xs font-black text-amber-200 disabled:opacity-50"><RotateCcw className="size-3.5" />Void last scan</button></div>}</div></div></section>}

      <section className="mt-4 overflow-hidden rounded-2xl border border-white/10 bg-white/[.045]"><div className="flex items-center gap-3 border-b border-white/10 px-4 py-4"><div className="grid size-9 place-items-center rounded-xl bg-white/8 text-emerald-300"><History className="size-4" /></div><div><h2 className="text-sm font-black">Recent scans</h2><p className="mt-0.5 text-[11px] text-slate-400">Void is available for 5 minutes, only for your own scan in your assigned branch.</p></div></div><div className="overflow-x-auto"><table className="w-full min-w-[700px] text-left"><thead className="bg-white/[.035] text-[10px] font-black uppercase tracking-[.13em] text-slate-500"><tr><th className="px-4 py-3">Item</th><th className="px-4 py-3 text-right">Deducted</th><th className="px-4 py-3 text-right">Remaining</th><th className="px-4 py-3 text-right">Time</th><th className="px-4 py-3 text-right">Action</th></tr></thead><tbody className="divide-y divide-white/[.06]">{data?.history.map((entry) => <tr key={entry.id} className="transition hover:bg-white/[.035]"><td className="px-4 py-3"><div className="flex flex-wrap items-center gap-2"><p className="text-sm font-bold">{entry.itemName}</p>{entry.voided && <span className="rounded-full bg-amber-300/15 px-2 py-1 text-[9px] font-black uppercase tracking-wider text-amber-200">Voided</span>}</div><p className="mt-0.5 font-mono text-[10px] text-slate-500">{entry.barcode} · {entry.sku}</p></td><td className={`px-4 py-3 text-right text-sm font-black ${entry.voided ? "text-slate-500 line-through" : "text-rose-300"}`}>−{number(entry.quantity)} {entry.unit}</td><td className="px-4 py-3 text-right text-xs font-bold text-slate-300">{number(entry.remainingQuantity)}</td><td className="px-4 py-3 text-right text-[11px] text-slate-400">{when(entry.createdAt)}</td><td className="px-4 py-3 text-right">{entry.canVoid && <button type="button" disabled={busy} onClick={() => void voidScan(entry.id)} className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300/30 bg-amber-300/10 px-3 py-2 text-xs font-black text-amber-200 disabled:opacity-50"><RotateCcw className="size-3.5" />Void</button>}</td></tr>)}{data && !data.history.length && <tr><td colSpan={5} className="p-10 text-center text-sm text-slate-500">No stock scans yet.</td></tr>}</tbody></table></div></section>
    </div>
  </main>;
}
