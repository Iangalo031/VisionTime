"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";
import { Boxes, CheckCircle2, History, LoaderCircle, LogOut, PackageMinus, RotateCcw, ScanBarcode, XCircle } from "lucide-react";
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

  return <main className="min-h-screen bg-[#07130f] p-3 text-white sm:p-6">
    <div className="mx-auto max-w-5xl">
      <header className="flex items-center gap-3 py-3"><div className="grid size-12 place-items-center rounded-2xl bg-emerald-500 text-slate-950"><Boxes className="size-6" /></div><div className="min-w-0 flex-1"><p className="text-xl font-black">VisionTime Stock Scanner</p><p className="truncate text-xs text-emerald-200/70">{data?.organization.name ?? "Loading company…"}</p></div><button onClick={() => void signOut()} className="grid size-11 place-items-center rounded-xl border border-white/10 bg-white/5" title="Sign out"><LogOut className="size-5" /></button></header>

      <section className="mt-5 overflow-hidden rounded-[2rem] border border-emerald-400/20 bg-gradient-to-br from-emerald-500/20 to-cyan-400/5 p-6 sm:p-8"><div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between"><div><p className="text-xs font-black uppercase tracking-[.18em] text-emerald-300">Employee scanner access</p><h1 className="mt-3 text-3xl font-semibold tracking-[-.04em]">{data?.employee.employeeName ?? "Loading…"}</h1><p className="mt-2 text-sm text-slate-300">{data ? `${data.employee.employeeNumber} · ${data.employee.branchName}` : "Checking assigned branch…"}</p></div><div className="grid gap-3"><BranchBroadcastListener /><div className={`rounded-2xl border px-4 py-3 ${scannerActive ? "border-emerald-300 bg-emerald-300/15" : "border-white/10 bg-black/20"}`}><div className="flex items-center gap-2 font-black"><ScanBarcode className="size-5 text-emerald-300" />{scannerActive ? "Scanner detected" : "Scanner ready"}</div><p className="mt-1 text-[10px] text-slate-400">Every successful scan deducts stock immediately</p></div></div></div></section>

      <BranchAttendanceStatus canManage={Boolean(data?.capabilities.branchStationManage)} />

      <form onSubmit={submit} className="mt-5 rounded-[2rem] border border-white/10 bg-white/[.06] p-5 sm:p-7"><div className="flex items-center gap-2"><PackageMinus className="size-6 text-emerald-400" /><div><h2 className="font-black">Scan stock being opened</h2><p className="mt-0.5 text-xs text-slate-400">Default quantity is always 1. Change it before scanning only when needed.</p></div></div><div className="mt-5 grid gap-3 sm:grid-cols-[1fr_140px_auto]"><input ref={inputRef} value={barcode} onChange={(event) => setBarcode(event.target.value)} placeholder="Scan barcode here" autoComplete="off" className="h-14 rounded-2xl border border-white/10 bg-black/25 px-5 text-lg font-black outline-none placeholder:text-slate-600 focus:border-emerald-400" /><label className="relative"><span className="absolute left-3 top-2 text-[9px] font-black uppercase tracking-wider text-slate-500">Quantity</span><input type="number" min="0.0001" max="1000" step="0.0001" value={quantity} onChange={(event) => setQuantity(event.target.value)} className="h-14 w-full rounded-2xl border border-white/10 bg-black/25 px-3 pt-3 text-lg font-black outline-none focus:border-emerald-400" /></label><button disabled={busy || !barcode.trim()} className="inline-flex h-14 items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-6 font-black text-slate-950 disabled:opacity-50">{busy ? <LoaderCircle className="size-5 animate-spin" /> : <ScanBarcode className="size-5" />}Deduct</button></div></form>

      {message && <section className={`mt-5 rounded-[2rem] border p-5 ${message.type === "success" ? "border-emerald-400/30 bg-emerald-400/10" : "border-rose-400/30 bg-rose-400/10"}`}><div className="flex items-start gap-3">{message.type === "success" ? <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-emerald-400" /> : <XCircle className="mt-0.5 size-6 shrink-0 text-rose-400" />}<div className="flex-1"><p className="font-black">{message.text}</p>{lastScan && <div className="mt-2 flex flex-wrap items-center gap-3"><p className="text-sm text-slate-300">{lastScan.item.name} ({lastScan.item.sku}) · Remaining: <b className="text-white">{number(lastScan.remainingQuantity)} {lastScan.item.unit}</b></p><button type="button" disabled={busy} onClick={() => void voidScan(lastScan.movementId)} className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300/30 bg-amber-300/10 px-3 py-2 text-xs font-black text-amber-200 disabled:opacity-50"><RotateCcw className="size-4" />Void last scan</button></div>}</div></div></section>}

      <section className="mt-5 overflow-hidden rounded-[2rem] border border-white/10 bg-white/[.06]"><div className="flex items-center gap-2 border-b border-white/10 p-5"><History className="size-5 text-emerald-400" /><div><h2 className="font-black">Your recent scans</h2><p className="text-xs text-slate-400">Void is available for 5 minutes, only for your own scan in your assigned branch</p></div></div><div className="divide-y divide-white/5">{data?.history.map((entry) => <div key={entry.id} className="grid gap-3 p-4 sm:grid-cols-[1fr_auto_auto_auto] sm:items-center sm:px-5"><div><div className="flex flex-wrap items-center gap-2"><p className="font-bold">{entry.itemName}</p>{entry.voided && <span className="rounded-full bg-amber-300/15 px-2 py-1 text-[9px] font-black uppercase tracking-wider text-amber-200">Voided</span>}</div><p className="mt-1 font-mono text-xs text-slate-500">{entry.barcode} · {entry.sku}</p></div><p className={`text-sm font-black ${entry.voided ? "text-slate-500 line-through" : "text-rose-300"}`}>−{number(entry.quantity)} {entry.unit}</p><div className="sm:text-right"><p className="text-xs text-slate-400">{when(entry.createdAt)}</p><p className="mt-1 text-xs">Remaining {number(entry.remainingQuantity)}</p></div><div>{entry.canVoid && <button type="button" disabled={busy} onClick={() => void voidScan(entry.id)} className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300/30 bg-amber-300/10 px-3 py-2 text-xs font-black text-amber-200 disabled:opacity-50"><RotateCcw className="size-4" />Void</button>}</div></div>)}{data && !data.history.length && <div className="p-10 text-center text-sm text-slate-500">No stock scans yet.</div>}</div></section>
    </div>
  </main>;
}
