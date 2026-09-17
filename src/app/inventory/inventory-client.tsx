"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  AlertTriangle, ArrowLeft, Boxes, Check, Download, FileUp, History, LoaderCircle,
  PackageCheck, PackagePlus, Pencil, Plus, RefreshCw, ScanBarcode, Search,
  ShoppingCart, Upload, UserRoundCheck, Copy, Trash2, X,
} from "lucide-react";
import { inventoryCsvHeader } from "@/lib/inventory";
import BranchBroadcastControl from "./branch-broadcast-control";
import BulkManualOrder, { ItemPhoto, PhotoUpload } from "./bulk-manual-order";

type Branch = { id: string; code: string; name: string };
type Item = {
  imageUrl?: string | null;
  id: string; sku: string; barcode: string | null; name: string; description: string | null;
  categoryId: string | null; category: string | null; unit: string; cost: number;
  sellingPrice: number | null; active: boolean; quantity: number; reservedQuantity: number;
  available: number; reorderLevel: number; targetStock: number; suggestedQuantity: number;
  stockStatus: "OK" | "LOW_STOCK" | "OUT_OF_STOCK";
};
type Movement = {
  id: string; itemId: string; sku: string; itemName: string; movementType: string;
  quantity: number; previousQuantity: number; newQuantity: number; reference: string | null;
  note: string | null; source: string; createdAt: string; createdBy: string | null;
};
type OrderLine = { id: string; itemId: string; sku: string; name: string; orderedQuantity: number; receivedQuantity: number; unitCost: number };
type PurchaseOrder = {
  id: string; orderNumber: string; supplierName: string | null; status: "DRAFT" | "SUBMITTED" | "RECEIVED" | "CANCELLED";
  note: string | null; totalCost: number; createdAt: string; submittedAt: string | null;
  receivedAt: string | null; createdBy: string | null; items: OrderLine[];
};
type InventoryData = {
  ok: true;
  organization: { name: string; currency: string };
  branches: Branch[];
  selectedBranchId: string;
  categories: Array<{ id: string; name: string }>;
  items: Item[];
  movements: Movement[];
  orders: PurchaseOrder[];
  summary: { items: number; units: number; lowStock: number; stockValue: number };
  capabilities: { manageStock: boolean; manageCatalog: boolean; import: boolean; order: boolean; broadcast: boolean };
};
type Tab = "items" | "low" | "orders" | "movements" | "import" | "access";
type Notice = { type: "success" | "error"; text: string } | null;

function number(value: number) {
  return new Intl.NumberFormat("en-PH", { maximumFractionDigits: 4 }).format(value);
}

function money(value: number, currency: string) {
  return new Intl.NumberFormat("en-PH", { style: "currency", currency, maximumFractionDigits: 2 }).format(value);
}

function when(value: string) {
  return new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function Surface({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-3xl border border-slate-200 bg-white shadow-[0_20px_55px_-44px_rgba(15,23,42,.5)] dark:border-white/10 dark:bg-slate-900/70 ${className}`}>{children}</section>;
}

async function readPayload(response: Response) {
  const payload = await response.json() as Record<string, unknown>;
  if (!response.ok || payload.ok !== true) throw new Error(typeof payload.message === "string" ? payload.message : "Request failed.");
  return payload;
}

export default function InventoryClient({ organization }: { organization: { name: string; currency: string } }) {
  const [data, setData] = useState<InventoryData | null>(null);
  const [selectedBranchId, setSelectedBranchId] = useState("");
  const [tab, setTab] = useState<Tab>("items");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState<Notice>(null);
  const [itemModal, setItemModal] = useState<Item | "new" | null>(null);
  const [removalItem, setRemovalItem] = useState<Item | null>(null);
  const [clearCatalog, setClearCatalog] = useState(false);
  const [bulkOrder, setBulkOrder] = useState(false);
  const [editingOrder, setEditingOrder] = useState<PurchaseOrder | null>(null);
  const [stockItem, setStockItem] = useState<{ item: Item; source: "MANUAL" | "BARCODE" } | null>(null);
  const [scannerDetected, setScannerDetected] = useState(false);
  const [manualBarcode, setManualBarcode] = useState("");
  const [selectedLow, setSelectedLow] = useState<Set<string>>(new Set());
  const [supplierName, setSupplierName] = useState("");
  const [orderNote, setOrderNote] = useState("");
  const scannerBuffer = useRef("");
  const scannerLastKey = useRef(0);

  const load = useCallback(async (branchId = "") => {
    setLoading(true);
    try {
      const query = branchId ? `?branchId=${encodeURIComponent(branchId)}` : "";
      const response = await fetch(`/api/inventory${query}`, { cache: "no-store" });
      const result = await readPayload(response) as unknown as InventoryData;
      setData(result);
      setSelectedBranchId(result.selectedBranchId);
      setSelectedLow(new Set());
    } catch (error) {
      setNotice({ type: "error", text: error instanceof Error ? error.message : "Unable to load inventory." });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const lookupBarcode = useCallback(async (rawBarcode: string, automatic = false) => {
    const barcode = rawBarcode.trim();
    if (!barcode || !selectedBranchId) return;
    setBusy("scan");
    setScannerDetected(automatic);
    try {
      const response = await fetch("/api/inventory/scan", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branchId: selectedBranchId, barcode }),
      });
      const payload = await readPayload(response) as { item: Item };
      const fullItem = data?.items.find((item) => item.id === payload.item.id) ?? payload.item;
      setStockItem({ item: fullItem, source: "BARCODE" });
      setManualBarcode("");
      setNotice({ type: "success", text: `Barcode found: ${fullItem.name}. Confirm the stock movement below.` });
    } catch (error) {
      setNotice({ type: "error", text: error instanceof Error ? error.message : "Barcode was not found." });
    } finally {
      setBusy("");
      if (automatic) window.setTimeout(() => setScannerDetected(false), 4000);
    }
  }, [data?.items, selectedBranchId]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && (target.matches("input, textarea, select") || target.isContentEditable)) return;
      if (bulkOrder || event.ctrlKey || event.altKey || event.metaKey) return;
      const now = performance.now();
      if (event.key === "Enter") {
        const barcode = scannerBuffer.current;
        scannerBuffer.current = "";
        scannerLastKey.current = 0;
        if (barcode.length >= 3) {
          event.preventDefault();
          void lookupBarcode(barcode, true);
        }
        return;
      }
      if (event.key.length !== 1) return;
      if (now - scannerLastKey.current > 90) scannerBuffer.current = "";
      scannerBuffer.current += event.key;
      scannerLastKey.current = now;
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lookupBarcode, bulkOrder]);

  async function action(body: Record<string, unknown>, success: string) {
    setBusy(String(body.action ?? "save"));
    try {
      const response = await fetch("/api/inventory", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const payload = await readPayload(response);
      setNotice({ type: "success", text: typeof payload.orderNumber === "string" ? `${success} ${payload.orderNumber}` : success });
      await load(selectedBranchId);
      return true;
    } catch (error) {
      setNotice({ type: "error", text: error instanceof Error ? error.message : "Unable to save inventory." });
      return false;
    } finally { setBusy(""); }
  }

  function downloadCsv() {
    if (!selectedBranchId) return;
    window.location.assign(`/api/inventory/export?branchId=${encodeURIComponent(selectedBranchId)}`);
  }

  function downloadPurchaseOrdersCsv(order: PurchaseOrder) {
    const cell = (value: unknown) => `"${String(value ?? "").replaceAll('"', '""')}"`;
    const rows: unknown[][] = [["item", "ordered_quantity", "unit_cost", "line_total"]];
    order.items.forEach((line) => rows.push([line.name, line.orderedQuantity, line.unitCost, line.orderedQuantity * line.unitCost]));
    rows.push([]); rows.push(["OVERALL TOTAL", "", "", order.totalCost]);
    const blob = new Blob(["\uFEFF" + rows.map((row) => row.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = `${order.orderNumber}.csv`; link.click(); URL.revokeObjectURL(url);
  }

  const filteredItems = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (data?.items ?? []).filter((item) => !needle || [item.name, item.sku, item.barcode ?? "", item.category ?? ""].some((value) => value.toLowerCase().includes(needle)));
  }, [data?.items, search]);
  const lowItems = useMemo(() => (data?.items ?? []).filter((item) => item.active && item.stockStatus !== "OK"), [data?.items]);
  const currentBranch = data?.branches.find((branch) => branch.id === selectedBranchId);
  const currency = data?.organization.currency ?? organization.currency;

  return <div className="min-h-screen bg-[#f6f8fc] text-slate-900 dark:bg-[#070b14] dark:text-slate-100">
    <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-[#f6f8fc]/90 backdrop-blur-xl dark:border-white/10 dark:bg-[#070b14]/85">
      <div className="mx-auto flex h-20 max-w-[1600px] items-center gap-3 px-4 sm:px-6 lg:px-8">
        <Link href="/dashboard" className="grid size-10 place-items-center rounded-xl border border-slate-200 bg-white dark:border-white/10 dark:bg-white/5"><ArrowLeft className="size-5" /></Link>
        <div className="grid size-11 place-items-center rounded-2xl bg-emerald-600 text-white shadow-lg shadow-emerald-500/20"><Boxes className="size-5" /></div>
        <div className="min-w-0 flex-1"><p className="font-black">Inventory</p><p className="truncate text-xs text-slate-500">{organization.name} · Multi-branch stock control</p></div>
        {data && <select value={selectedBranchId} onChange={(event) => { setSelectedBranchId(event.target.value); void load(event.target.value); }} className="h-10 max-w-48 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold dark:border-white/10 dark:bg-slate-900">
          {data.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
        </select>}
        {data && <BranchBroadcastControl branchId={selectedBranchId} branchName={currentBranch?.name ?? "selected branch"} enabled={data.capabilities.broadcast} />}
        <button onClick={() => void load(selectedBranchId)} aria-label="Refresh inventory" className="grid size-10 place-items-center rounded-xl border border-slate-200 bg-white dark:border-white/10 dark:bg-white/5"><RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} /></button>
      </div>
    </header>

    <main className="mx-auto max-w-[1600px] px-4 py-7 sm:px-6 lg:px-8">
      <section className="relative overflow-hidden rounded-[2rem] bg-slate-950 p-6 text-white sm:p-8">
        <div className="absolute -right-24 -top-24 size-72 rounded-full bg-emerald-500/25 blur-3xl" />
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div><p className="text-xs font-black uppercase tracking-[.18em] text-emerald-300">Inventory Module 1.0</p><h1 className="mt-3 text-3xl font-semibold tracking-[-.045em] sm:text-4xl">Know what every branch has—and what it needs next.</h1><p className="mt-3 max-w-3xl text-sm leading-6 text-slate-300">Company-wide item catalog, branch-isolated stock, barcode-assisted movements, CSV import, and reorder suggestions for {currentBranch?.name ?? "your branch"}.</p></div>
          <div className={`rounded-2xl border px-4 py-3 ${scannerDetected ? "border-emerald-300/50 bg-emerald-400/15" : "border-white/10 bg-white/[.06]"}`}><div className="flex items-center gap-2"><ScanBarcode className="size-5 text-emerald-300" /><span className="text-xs font-black">{scannerDetected ? "Scanner detected" : "USB scanner ready"}</span></div><p className="mt-1 text-[10px] text-slate-400">Keyboard-wedge · barcode + Enter</p></div>
        </div>
      </section>

      {notice && <div className={`mt-5 flex items-start justify-between gap-3 rounded-2xl border px-4 py-3 text-sm ${notice.type === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-400/20 dark:bg-emerald-400/10 dark:text-emerald-200" : "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200"}`}><span>{notice.text}</span><button onClick={() => setNotice(null)}><X className="size-4" /></button></div>}

      <section className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: "Active items", value: data?.summary.items ?? 0, icon: Boxes },
          { label: "Stock units", value: number(data?.summary.units ?? 0), icon: PackageCheck },
          { label: "Low / out", value: data?.summary.lowStock ?? 0, icon: AlertTriangle },
          { label: "Stock value", value: money(data?.summary.stockValue ?? 0, currency), icon: ShoppingCart },
        ].map(({ label, value, icon: Icon }) => <Surface key={label} className="p-5"><div className="flex items-center gap-3"><div className="grid size-10 place-items-center rounded-2xl bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300"><Icon className="size-5" /></div><div><p className="text-[10px] font-black uppercase tracking-wider text-slate-400">{label}</p><p className="mt-1 text-xl font-black">{loading ? "—" : value}</p></div></div></Surface>)}
      </section>

      <Surface className="mt-5 p-4">
        <form onSubmit={(event) => { event.preventDefault(); void lookupBarcode(manualBarcode); }} className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2 text-sm font-black"><ScanBarcode className="size-5 text-emerald-600" />Scan or enter barcode</div>
          <input value={manualBarcode} onChange={(event) => setManualBarcode(event.target.value)} placeholder="Scan barcode, then press Enter" className="h-11 min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-4 text-sm outline-none focus:border-emerald-400 dark:border-white/10 dark:bg-white/5" />
          <button disabled={busy === "scan" || !manualBarcode.trim()} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 text-sm font-black text-white disabled:opacity-50">{busy === "scan" ? <LoaderCircle className="size-4 animate-spin" /> : <Search className="size-4" />}Find item</button>
        </form>
      </Surface>

      <div className="mt-5 flex gap-2 overflow-x-auto pb-1">
        {([
          ["items", "Items", Boxes], ["low", `Low stock (${lowItems.length})`, AlertTriangle],
          ["orders", "Purchase orders", ShoppingCart], ["movements", "Movements", History], ["import", "CSV import", FileUp],
          ["access", "Employee access", UserRoundCheck],
        ] as Array<[Tab, string, typeof Boxes]>).map(([value, label, Icon]) => <button key={value} onClick={() => setTab(value)} className={`inline-flex h-11 shrink-0 items-center gap-2 rounded-xl px-4 text-xs font-black ${tab === value ? "bg-slate-950 text-white dark:bg-emerald-500 dark:text-slate-950" : "border border-slate-200 bg-white text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300"}`}><Icon className="size-4" />{label}</button>)}
      </div>

      {!data?.branches.length && !loading && <Surface className="mt-5 p-12 text-center"><Boxes className="mx-auto size-10 text-slate-300" /><p className="mt-3 font-black">No accessible branch</p><p className="mt-1 text-sm text-slate-500">Create an active branch or ask the company Owner for branch inventory access.</p></Surface>}

      {data?.branches.length ? <>
        {tab === "items" && <Surface className="mt-5 overflow-hidden">
          {data.capabilities.manageCatalog && <div className="flex justify-end px-5 pt-3"><button onClick={() => setClearCatalog(true)} className="text-xs font-black text-rose-600">Delete all inventory items</button></div>}
          <div className="flex flex-col gap-3 border-b border-slate-200 p-5 sm:flex-row sm:items-center dark:border-white/10"><div className="flex-1"><h2 className="font-black">Item catalog and {currentBranch?.name} stock</h2><p className="mt-1 text-xs text-slate-500">The catalog belongs to this company; quantities are separate per branch.</p></div><div className="relative"><Search className="absolute left-3 top-3 size-4 text-slate-400" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search SKU, barcode, item…" className="h-10 w-full rounded-xl border border-slate-200 pl-9 pr-3 text-xs dark:border-white/10 dark:bg-white/5 sm:w-64" /></div><button onClick={downloadCsv} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-xs font-black text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-200"><Download className="size-4" />Download CSV</button>{data.capabilities.manageCatalog && <button onClick={() => setItemModal("new")} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-xs font-black text-white"><Plus className="size-4" />New item</button>}</div>
          <div className="divide-y divide-slate-200 dark:divide-white/10">
            {filteredItems.map(item => <article key={item.id} className="flex flex-wrap items-center gap-5 p-5 sm:p-6">
              <ItemPhoto key={item.imageUrl || item.id} item={item} />
              <div className="min-w-40 flex-1"><h3 className="text-lg font-black">{item.name}</h3><p className="mt-1 text-sm text-slate-500">{item.sku} · {item.category || "Uncategorized"} · {item.unit}</p><p className="mt-2 font-mono text-xs text-slate-500">Barcode: {item.barcode || "—"}</p><p className="mt-3 font-bold">{money(item.cost, currency)} / {item.unit}</p>{data.capabilities.manageCatalog && <div className="mt-3"><PhotoUpload itemId={item.id} onSaved={() => load(selectedBranchId)} /></div>}</div>
              <div className="min-w-36"><p className="text-xs font-bold uppercase text-slate-500">Available stock</p><p className="mt-1 text-3xl font-black">{number(item.available)} <span className="text-sm font-normal">{item.unit}</span></p><span className={`mt-2 inline-block rounded-full px-2 py-1 text-xs font-bold ${item.stockStatus === "OK" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{item.stockStatus.replaceAll("_", " ")}</span><p className="mt-2 text-xs text-slate-500">Reorder / target: {number(item.reorderLevel)} / {number(item.targetStock)}</p></div>
              <div className="flex flex-wrap gap-2">{data.capabilities.manageStock && <button onClick={() => setStockItem({item, source:"MANUAL"})} className="rounded-xl border border-emerald-200 px-3 py-3 text-xs font-bold text-emerald-700">Edit stock</button>}{data.capabilities.manageCatalog && <><button onClick={() => setItemModal(item)} className="rounded-xl border border-slate-300 px-3 py-3 text-xs font-bold">Edit item</button><button onClick={() => setRemovalItem(item)} className="rounded-xl border border-rose-200 px-3 py-3 text-xs font-bold text-rose-600">Delete / archive</button></>}</div>
            </article>)}
            {!filteredItems.length && <p className="p-12 text-center text-slate-500">No matching inventory item.</p>}
          </div>
        </Surface>}

        {tab === "low" && <Surface className="mt-5 overflow-hidden"><div className="border-b border-slate-200 p-5 dark:border-white/10"><h2 className="font-black">Suggested low-stock order</h2><p className="mt-1 text-xs text-slate-500">Suggested quantity = target stock minus current available stock. Rechecked by the server before creating an order.</p></div>
          {lowItems.length ? <><div className="grid gap-3 border-b border-slate-200 p-5 dark:border-white/10 lg:grid-cols-[1fr_1fr_auto]"><input value={supplierName} onChange={(event) => setSupplierName(event.target.value)} placeholder="Supplier name (optional)" className="h-11 rounded-xl border border-slate-200 px-3 text-sm dark:border-white/10 dark:bg-white/5" /><input value={orderNote} onChange={(event) => setOrderNote(event.target.value)} placeholder="Order note (optional)" className="h-11 rounded-xl border border-slate-200 px-3 text-sm dark:border-white/10 dark:bg-white/5" /><button disabled={!data.capabilities.order || !selectedLow.size || busy === "CREATE_LOW_STOCK_ORDER"} onClick={async () => { const ok = await action({ action: "CREATE_LOW_STOCK_ORDER", branchId: selectedBranchId, itemIds: [...selectedLow], supplierName, note: orderNote }, "Draft order created:"); if (ok) { setSupplierName(""); setOrderNote(""); setTab("orders"); } }} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 text-sm font-black text-white disabled:opacity-50"><ShoppingCart className="size-4" />Accept selected ({selectedLow.size})</button></div>
            <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left"><thead><tr className="border-b border-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-400 dark:border-white/10"><th className="px-5 py-4"><input type="checkbox" checked={selectedLow.size === lowItems.length} onChange={(event) => setSelectedLow(event.target.checked ? new Set(lowItems.map((item) => item.id)) : new Set())} /></th><th className="px-4 py-4">Item</th><th className="px-4 py-4 text-right">Available</th><th className="px-4 py-4 text-right">Target</th><th className="px-5 py-4 text-right">Suggested order</th></tr></thead><tbody>{lowItems.map((item) => <tr key={item.id} className="border-b border-slate-100 dark:border-white/5"><td className="px-5 py-4"><input type="checkbox" checked={selectedLow.has(item.id)} onChange={(event) => setSelectedLow((current) => { const next = new Set(current); if (event.target.checked) next.add(item.id); else next.delete(item.id); return next; })} /></td><td className="px-4 py-4"><p className="font-black">{item.name}</p><p className="text-xs text-slate-500">{item.sku}</p></td><td className="px-4 py-4 text-right font-black text-rose-600">{number(item.available)}</td><td className="px-4 py-4 text-right">{number(item.targetStock)}</td><td className="px-5 py-4 text-right font-black text-emerald-700">{number(item.suggestedQuantity)} {item.unit}</td></tr>)}</tbody></table></div></> : <div className="p-12 text-center"><Check className="mx-auto size-10 text-emerald-500" /><p className="mt-3 font-black">Stock levels look good</p><p className="mt-1 text-sm text-slate-500">No active item is at or below its reorder level.</p></div>}
        </Surface>}

        {tab === "orders" && <div className="mt-5 space-y-4">{data.capabilities.order && <button disabled={Boolean(busy) || loading} onClick={() => setBulkOrder(true)} className="rounded-xl bg-emerald-600 px-5 py-3 font-bold text-white disabled:opacity-50">+ Bulk manual order</button>}{data.orders.map((order) => <Surface key={order.id} className="overflow-hidden"><div className="flex flex-col gap-4 border-b border-slate-200 p-5 sm:flex-row sm:items-start sm:justify-between dark:border-white/10"><div><div className="flex items-center gap-2"><p className="font-black">{order.orderNumber}</p><span className={`rounded-full px-2 py-1 text-[9px] font-black ${order.status === "RECEIVED" ? "bg-emerald-50 text-emerald-700" : order.status === "CANCELLED" ? "bg-rose-50 text-rose-700" : "bg-blue-50 text-blue-700"}`}>{order.status}</span></div><p className="mt-1 text-xs text-slate-500">{order.supplierName || "No supplier"} · {when(order.createdAt)} · {order.createdBy || "User"}</p>{order.note && <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">{order.note}</p>}</div><div className="flex flex-wrap items-center gap-2"><p className="mr-2 font-black">{money(order.totalCost, currency)}</p><button onClick={() => downloadPurchaseOrdersCsv(order)} className="h-9 rounded-xl border px-3 text-xs font-bold">Download CSV</button>{data.capabilities.order && order.status === "DRAFT" && <button disabled={Boolean(busy)} onClick={() => setEditingOrder(order)} className="h-9 rounded-xl border px-3 text-xs font-bold">Edit order</button>}{data.capabilities.order && order.status === "DRAFT" && <button disabled={Boolean(busy)} onClick={() => void action({ action: "SUBMIT_ORDER", orderId: order.id }, "Purchase order submitted.")} className="h-9 rounded-xl border border-blue-200 bg-blue-50 px-3 text-xs font-black text-blue-700">Submit</button>}{data.capabilities.order && new Set(["DRAFT", "SUBMITTED"]).has(order.status) && <button disabled={Boolean(busy)} onClick={() => void action({ action: "RECEIVE_ORDER", orderId: order.id }, "Order received and stock updated.")} className="h-9 rounded-xl bg-emerald-600 px-3 text-xs font-black text-white">Receive all</button>}{data.capabilities.order && new Set(["DRAFT", "SUBMITTED"]).has(order.status) && <button disabled={Boolean(busy)} onClick={() => void action({ action: "CANCEL_ORDER", orderId: order.id }, "Purchase order cancelled.")} className="h-9 rounded-xl border border-rose-200 px-3 text-xs font-black text-rose-600">Cancel</button>}</div></div><div className="overflow-x-auto"><table className="w-full min-w-[660px] text-left text-sm"><thead><tr className="text-[10px] uppercase tracking-wider text-slate-400"><th className="px-5 py-3">Item</th><th className="px-4 py-3 text-right">Ordered</th><th className="px-4 py-3 text-right">Received</th><th className="px-5 py-3 text-right">Cost</th></tr></thead><tbody>{order.items.map((line) => <tr key={line.id} className="border-t border-slate-100 dark:border-white/5"><td className="px-5 py-3"><span className="font-bold">{line.name}</span><span className="ml-2 text-xs text-slate-500">{line.sku}</span></td><td className="px-4 py-3 text-right">{number(line.orderedQuantity)}</td><td className="px-4 py-3 text-right">{number(line.receivedQuantity)}</td><td className="px-5 py-3 text-right">{money(line.orderedQuantity * line.unitCost, currency)}</td></tr>)}</tbody></table></div></Surface>)}{!data.orders.length && <Surface className="p-12 text-center"><ShoppingCart className="mx-auto size-10 text-slate-300" /><p className="mt-3 font-black">No purchase orders yet</p><p className="mt-1 text-sm text-slate-500">Create a bulk manual order or accept Low stock suggestions.</p></Surface>}</div>}

        {tab === "movements" && <Surface className="mt-5 overflow-hidden"><div className="border-b border-slate-200 p-5 dark:border-white/10"><h2 className="font-black">Append-only stock history</h2><p className="mt-1 text-xs text-slate-500">Every stock change records the old and new quantity, source, user, and reference.</p></div><div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left"><thead><tr className="border-b border-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-400 dark:border-white/10"><th className="px-5 py-4">Time</th><th className="px-4 py-4">Item</th><th className="px-4 py-4">Type</th><th className="px-4 py-4 text-right">Quantity</th><th className="px-4 py-4 text-right">Before → after</th><th className="px-5 py-4">Reference</th></tr></thead><tbody>{data.movements.map((movement) => <tr key={movement.id} className="border-b border-slate-100 text-sm dark:border-white/5"><td className="px-5 py-4 text-xs text-slate-500">{when(movement.createdAt)}</td><td className="px-4 py-4"><p className="font-bold">{movement.itemName}</p><p className="text-xs text-slate-500">{movement.sku} · {movement.createdBy || movement.source}</p></td><td className="px-4 py-4 text-xs font-black">{movement.movementType.replaceAll("_", " ")}</td><td className="px-4 py-4 text-right font-black">{number(movement.quantity)}</td><td className="px-4 py-4 text-right">{number(movement.previousQuantity)} → <b>{number(movement.newQuantity)}</b></td><td className="px-5 py-4 text-xs text-slate-500">{movement.reference || movement.note || "—"}</td></tr>)}{!data.movements.length && <tr><td colSpan={6} className="p-12 text-center text-sm text-slate-500">No stock movements for this branch.</td></tr>}</tbody></table></div></Surface>}

        {tab === "import" && <CsvImport canImport={data.capabilities.import} busy={busy} setBusy={setBusy} setNotice={setNotice} onImported={() => load(selectedBranchId)} />}
        {tab === "access" && <EmployeeAccess canManage={data.capabilities.manageCatalog} setNotice={setNotice} />}
      </> : null}
    </main>

    {itemModal && data && <ItemModal item={itemModal} categories={data.categories.map((category) => category.name)} busy={Boolean(busy)} onClose={() => setItemModal(null)} onSave={async (item) => { const editing = itemModal !== "new"; const ok = await action({ action: editing ? "UPDATE_ITEM" : "CREATE_ITEM", itemId: editing ? itemModal.id : undefined, item }, editing ? "Item updated." : "Item created."); if (ok) setItemModal(null); }} />}
    {removalItem && <RemoveItemModal item={removalItem} busy={Boolean(busy)} onClose={() => setRemovalItem(null)} onConfirm={async () => { const ok = await action({ action: "REMOVE_ITEM", itemId: removalItem.id }, "Item removed from active inventory."); if (ok) setRemovalItem(null); }} />}
    {clearCatalog && <ClearInventoryModal busy={Boolean(busy)} onClose={() => setClearCatalog(false)} onConfirm={async (mode, password) => { const reset = mode === "reset"; const ok = await action({ action: reset ? "RESET_INVENTORY_WORKSPACE" : "ARCHIVE_ALL_ITEMS", confirmation: reset ? "RESET INVENTORY" : "DELETE ALL", password }, reset ? "Inventory workspace reset." : "All inventory items were archived."); if (ok) setClearCatalog(false); }} />}
    {bulkOrder && data && <BulkManualOrder key={selectedBranchId} items={data.items} branchName={currentBranch?.name || "Selected branch"} busy={Boolean(busy)} onClose={() => setBulkOrder(false)} onSave={async values => { const ok = await action({action:"CREATE_MANUAL_ORDER", branchId:selectedBranchId, ...values}, "Draft order created:"); if(ok) {setBulkOrder(false); setTab("orders");} return ok; }} />}
    {editingOrder && <PurchaseOrderEditModal order={editingOrder} busy={Boolean(busy)} onClose={() => setEditingOrder(null)} onDownload={() => downloadPurchaseOrdersCsv(editingOrder)} onSave={async (values) => { const ok = await action({ action: "UPDATE_ORDER", orderId: editingOrder.id, ...values }, "Purchase order updated."); if (ok) setEditingOrder(null); }} />}
    {stockItem && <StockModal selected={stockItem} busy={Boolean(busy)} onClose={() => setStockItem(null)} onSave={async (values) => { const ok = await action({ action: "STOCK_MOVEMENT", branchId: selectedBranchId, itemId: stockItem.item.id, source: stockItem.source, barcode: stockItem.item.barcode, ...values }, "Stock updated."); if (ok) setStockItem(null); }} />}
  </div>;
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4 backdrop-blur-sm"><div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-white/10 bg-white shadow-2xl dark:bg-slate-900"><div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4 dark:border-white/10 dark:bg-slate-900"><h2 className="font-black">{title}</h2><button onClick={onClose} className="grid size-9 place-items-center rounded-xl border border-slate-200 dark:border-white/10"><X className="size-4" /></button></div>{children}</div></div>;
}

function ClearInventoryModal({ busy, onClose, onConfirm }: { busy: boolean; onClose: () => void; onConfirm: (mode: "archive" | "reset", password: string) => Promise<void> }) {
  const [confirmation, setConfirmation] = useState("");
  const [password, setPassword] = useState("");
  return <Modal title="Inventory reset controls" onClose={onClose}><div className="space-y-4 p-5"><p className="text-sm text-slate-600 dark:text-slate-300">Archive hides active items. Reset also removes branch quantities, purchase orders, order lines, and categories. Movement and audit history are retained.</p><Field label="Type DELETE ALL to archive items, or RESET INVENTORY for full reset"><input required value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></Field><Field label="Inventory deletion password"><input required type="password" value={password} onChange={(event) => setPassword(event.target.value)} /></Field><div className="flex justify-end gap-2"><button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 px-4 text-sm font-bold">Cancel</button><button disabled={busy || confirmation !== "DELETE ALL"} onClick={() => void onConfirm("archive", password)} className="h-11 rounded-xl bg-rose-600 px-5 text-sm font-black text-white disabled:opacity-50">Archive items</button><button disabled={busy || confirmation !== "RESET INVENTORY"} onClick={() => void onConfirm("reset", password)} className="h-11 rounded-xl bg-rose-950 px-5 text-sm font-black text-white disabled:opacity-50">Reset all inventory</button></div></div></Modal>;
}

function PurchaseOrderEditModal({ order, busy, onClose, onSave, onDownload }: { order: PurchaseOrder; busy: boolean; onClose: () => void; onSave: (values: { supplierName: string; note: string; lines: Array<{ id: string; orderedQuantity: string; unitCost: string }> }) => Promise<void>; onDownload: () => void }) {
  const [supplierName, setSupplierName] = useState(order.supplierName ?? "");
  const [note, setNote] = useState(order.note ?? "");
  const [lines, setLines] = useState(order.items.map((line) => ({ id: line.id, name: line.name, orderedQuantity: String(line.orderedQuantity), unitCost: String(line.unitCost) })));
  const total = lines.reduce((sum, line) => sum + (Number(line.orderedQuantity) || 0) * (Number(line.unitCost) || 0), 0);
  return <Modal title={`Edit draft ${order.orderNumber}`} onClose={onClose}><form onSubmit={(event) => { event.preventDefault(); void onSave({ supplierName, note, lines }); }} className="space-y-4 p-5"><div className="grid gap-3 sm:grid-cols-2"><Field label="Supplier"><input value={supplierName} onChange={(event) => setSupplierName(event.target.value)} /></Field><Field label="Note"><input value={note} onChange={(event) => setNote(event.target.value)} /></Field></div><div className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm"><thead><tr className="text-left text-xs text-slate-500"><th>Item</th><th className="px-2">Ordered quantity</th><th className="px-2">Unit cost</th><th className="px-2 text-right">Line total</th></tr></thead><tbody>{lines.map((line, index) => <tr key={line.id} className="border-t"><td className="py-3 font-bold">{line.name}</td><td className="px-2"><input className="w-24" type="number" min="0.0001" step="0.0001" value={line.orderedQuantity} onChange={(event) => setLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, orderedQuantity: event.target.value } : item))} /></td><td className="px-2"><input className="w-28" type="number" min="0" step="0.0001" value={line.unitCost} onChange={(event) => setLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, unitCost: event.target.value } : item))} /></td><td className="px-2 text-right">{number((Number(line.orderedQuantity) || 0) * (Number(line.unitCost) || 0))}</td></tr>)}</tbody><tfoot><tr className="border-t-2"><td colSpan={3} className="pt-3 text-right font-black">Overall total</td><td className="pt-3 text-right font-black">{number(total)}</td></tr></tfoot></table></div><div className="flex justify-end gap-2"><button type="button" onClick={onDownload} className="h-11 rounded-xl border px-4 text-sm font-bold">Download CSV</button><button type="button" onClick={onClose} className="h-11 rounded-xl border px-4 text-sm font-bold">Cancel</button><button disabled={busy} className="h-11 rounded-xl bg-emerald-600 px-5 text-sm font-black text-white">Save draft</button></div></form></Modal>;
}

function ItemModal({ item, categories, busy, onClose, onSave }: { item: Item | "new"; categories: string[]; busy: boolean; onClose: () => void; onSave: (item: Record<string, unknown>) => Promise<void> }) {
  const editing = item !== "new";
  const [form, setForm] = useState({ sku: editing ? item.sku : "", barcode: editing ? item.barcode ?? "" : "", name: editing ? item.name : "", description: editing ? item.description ?? "" : "", category: editing ? item.category ?? "" : "", unit: editing ? item.unit : "pcs", cost: editing ? String(item.cost) : "0", sellingPrice: editing ? String(item.sellingPrice ?? "") : "", reorderLevel: editing ? String(item.reorderLevel) : "5", targetStock: editing ? String(item.targetStock) : "20" });
  const set = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));
  return <Modal title={editing ? `Edit ${item.name}` : "New inventory item"} onClose={onClose}><form onSubmit={(event) => { event.preventDefault(); void onSave(form); }} className="grid gap-4 p-5 sm:grid-cols-2">
    <Field label="SKU *"><input required value={form.sku} onChange={(e) => set("sku", e.target.value)} /></Field><Field label="Barcode"><input value={form.barcode} onChange={(e) => set("barcode", e.target.value)} placeholder="Scan or type barcode" /></Field>
    <Field label="Item name *" className="sm:col-span-2"><input required value={form.name} onChange={(e) => set("name", e.target.value)} /></Field><Field label="Category"><input list="inventory-categories" value={form.category} onChange={(e) => set("category", e.target.value)} /><datalist id="inventory-categories">{categories.map((value) => <option key={value} value={value} />)}</datalist></Field><Field label="Unit *"><input required value={form.unit} onChange={(e) => set("unit", e.target.value)} placeholder="pcs, box, kg" /></Field>
    <Field label="Cost"><input type="number" min="0" step="0.0001" value={form.cost} onChange={(e) => set("cost", e.target.value)} /></Field><Field label="Selling price"><input type="number" min="0" step="0.0001" value={form.sellingPrice} onChange={(e) => set("sellingPrice", e.target.value)} /></Field>
    <Field label="Reorder level"><input type="number" min="0" step="0.0001" value={form.reorderLevel} onChange={(e) => set("reorderLevel", e.target.value)} /></Field><Field label="Target stock"><input type="number" min="0" step="0.0001" value={form.targetStock} onChange={(e) => set("targetStock", e.target.value)} /></Field>
    <Field label="Description" className="sm:col-span-2"><textarea rows={3} value={form.description} onChange={(e) => set("description", e.target.value)} /></Field>
    <div className="flex justify-end gap-2 sm:col-span-2"><button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 px-4 text-sm font-bold dark:border-white/10">Cancel</button><button disabled={busy} className="inline-flex h-11 items-center gap-2 rounded-xl bg-emerald-600 px-5 text-sm font-black text-white disabled:opacity-50">{busy && <LoaderCircle className="size-4 animate-spin" />}Save item</button></div>
  </form></Modal>;
}

function RemoveItemModal({ item, busy, onClose, onConfirm }: { item: Item; busy: boolean; onClose: () => void; onConfirm: () => Promise<void> }) {
  return <Modal title={`Remove ${item.name}`} onClose={onClose}><div className="space-y-4 p-5"><div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"><p className="font-black">Remove this item from active inventory?</p><p className="mt-1">Unused items are deleted. Items with stock or purchase history are archived instead so your movement and audit records stay correct.</p></div><div className="rounded-xl bg-slate-50 p-3 text-sm dark:bg-white/5"><p className="font-black">{item.name}</p><p className="mt-1 text-xs text-slate-500">{item.sku} · {item.barcode || "No barcode"}</p></div><div className="flex justify-end gap-2"><button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 px-4 text-sm font-bold dark:border-white/10">Cancel</button><button disabled={busy} onClick={() => void onConfirm()} className="inline-flex h-11 items-center gap-2 rounded-xl bg-rose-600 px-5 text-sm font-black text-white disabled:opacity-50">{busy && <LoaderCircle className="size-4 animate-spin" />}Remove item</button></div></div></Modal>;
}

function StockModal({ selected, busy, onClose, onSave }: { selected: { item: Item; source: "MANUAL" | "BARCODE" }; busy: boolean; onClose: () => void; onSave: (values: Record<string, unknown>) => Promise<void> }) {
  const [movementType, setMovementType] = useState("STOCK_IN");
  const [quantity, setQuantity] = useState("1");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  return <Modal title={`${selected.source === "BARCODE" ? "Scanned" : "Stock movement"}: ${selected.item.name}`} onClose={onClose}><form onSubmit={(event) => { event.preventDefault(); void onSave({ movementType, quantity, reference, note }); }} className="space-y-4 p-5"><div className="rounded-2xl bg-slate-50 p-4 dark:bg-white/5"><div className="flex items-center justify-between"><div><p className="font-black">{selected.item.sku}</p><p className="mt-1 font-mono text-xs text-slate-500">{selected.item.barcode || "No barcode"}</p></div><div className="text-right"><p className="text-xs text-slate-500">Available now</p><p className="text-2xl font-black">{number(selected.item.available)} {selected.item.unit}</p></div></div></div><div className="grid gap-4 sm:grid-cols-2"><Field label="Movement"><select value={movementType} onChange={(e) => setMovementType(e.target.value)}><option value="STOCK_IN">Stock in</option><option value="STOCK_OUT">Stock out</option><option value="ADJUSTMENT_IN">Adjustment in</option><option value="ADJUSTMENT_OUT">Adjustment out</option></select></Field><Field label="Quantity"><input autoFocus type="number" min="0.0001" step="0.0001" required value={quantity} onChange={(e) => setQuantity(e.target.value)} /></Field><Field label="Reference"><input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Receipt / delivery number" /></Field><Field label="Note"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field></div><p className="text-xs text-slate-500">A scan only selects the item. Stock changes after you confirm this form.</p><div className="flex justify-end gap-2"><button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 px-4 text-sm font-bold dark:border-white/10">Cancel</button><button disabled={busy} className="inline-flex h-11 items-center gap-2 rounded-xl bg-emerald-600 px-5 text-sm font-black text-white disabled:opacity-50">{busy && <LoaderCircle className="size-4 animate-spin" />}Confirm movement</button></div></form></Modal>;
}

function Field({ label, className = "", children }: { label: string; className?: string; children: ReactNode }) {
  return <label className={`block text-xs font-black text-slate-600 dark:text-slate-300 ${className}`}><span>{label}</span><div className="mt-2 [&_input]:h-11 [&_input]:w-full [&_input]:rounded-xl [&_input]:border [&_input]:border-slate-200 [&_input]:bg-white [&_input]:px-3 [&_input]:text-sm [&_select]:h-11 [&_select]:w-full [&_select]:rounded-xl [&_select]:border [&_select]:border-slate-200 [&_select]:bg-white [&_select]:px-3 [&_select]:text-sm [&_textarea]:w-full [&_textarea]:rounded-xl [&_textarea]:border [&_textarea]:border-slate-200 [&_textarea]:bg-white [&_textarea]:p-3 [&_textarea]:text-sm dark:[&_input]:border-white/10 dark:[&_input]:bg-white/5 dark:[&_select]:border-white/10 dark:[&_select]:bg-slate-800 dark:[&_textarea]:border-white/10 dark:[&_textarea]:bg-white/5">{children}</div></label>;
}

function CsvImport({ canImport, busy, setBusy, setNotice, onImported }: { canImport: boolean; busy: string; setBusy: (value: string) => void; setNotice: (value: Notice) => void; onImported: () => Promise<void> }) {
  const [file, setFile] = useState<File | null>(null);
  function downloadTemplate() {
    const sample = `${inventoryCsvHeader}\nSKU-001,480000000001,Sample Item,Supplies,pcs,25,35,5,20,MAIN,10\n`;
    const url = URL.createObjectURL(new Blob([sample], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = "VisionTime_Inventory_Import_Template.csv"; anchor.click(); URL.revokeObjectURL(url);
  }
  async function upload() {
    if (!file) return;
    setBusy("import");
    try {
      const response = await fetch("/api/inventory/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ csvText: await file.text() }) });
      const payload = await readPayload(response) as { rowCount: number; created: number; updated: number; openingStocks: number; skippedOpeningStocks: number };
      setNotice({ type: "success", text: `Imported ${payload.rowCount} rows: ${payload.created} created, ${payload.updated} updated, ${payload.openingStocks} opening stocks applied${payload.skippedOpeningStocks ? `, ${payload.skippedOpeningStocks} existing stocks left unchanged` : ""}.` });
      setFile(null); await onImported();
    } catch (error) { setNotice({ type: "error", text: error instanceof Error ? error.message : "CSV import failed." }); }
    finally { setBusy(""); }
  }
  return <Surface className="mt-5 p-6"><div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between"><div><div className="grid size-12 place-items-center rounded-2xl bg-blue-50 text-blue-700 dark:bg-blue-400/10 dark:text-blue-300"><FileUp className="size-6" /></div><h2 className="mt-4 font-black">Import item catalog from CSV</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">Updates existing items by SKU. Opening stock is applied only when that item has no stock row yet in the specified branch, so re-importing the same file will not double the quantity.</p></div><button onClick={downloadTemplate} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 text-sm font-black text-blue-700"><Download className="size-4" />Download template</button></div><div className="mt-6 rounded-2xl border border-dashed border-slate-300 p-6 dark:border-white/15"><input type="file" accept=".csv,text/csv" disabled={!canImport} onChange={(event) => setFile(event.target.files?.[0] ?? null)} className="block w-full text-sm file:mr-4 file:rounded-xl file:border-0 file:bg-slate-950 file:px-4 file:py-2.5 file:font-black file:text-white dark:file:bg-emerald-500 dark:file:text-slate-950" /><div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><p className="text-xs text-slate-500">Required: <b>sku</b>, <b>name</b>. Maximum 1,000 rows / 1.5 MB.</p><button disabled={!canImport || !file || busy === "import"} onClick={() => void upload()} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 text-sm font-black text-white disabled:opacity-50">{busy === "import" ? <LoaderCircle className="size-4 animate-spin" /> : <Upload className="size-4" />}Import CSV</button></div>{!canImport && <p className="mt-3 text-xs font-bold text-amber-700">Company-wide inventory import permission is required.</p>}</div></Surface>;
}

type AccessEmployee = {
  id: string; employeeNumber: string; name: string; email: string | null; branchId: string;
  branchName: string; userId: string | null; accessStatus: "ACTIVE" | "DISABLED" | null; inviteExpiresAt: string | null;
};

function EmployeeAccess({ canManage, setNotice }: { canManage: boolean; setNotice: (value: Notice) => void }) {
  const [employees, setEmployees] = useState<AccessEmployee[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [activation, setActivation] = useState<{ employeeName: string; url: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/inventory/employee-access", { cache: "no-store" });
      const result = await readPayload(response) as { employees: AccessEmployee[] };
      setEmployees(result.employees);
    } catch (error) { setNotice({ type: "error", text: error instanceof Error ? error.message : "Unable to load employee access." }); }
    finally { setLoading(false); }
  }, [setNotice]);
  useEffect(() => { if (canManage) void load(); else setLoading(false); }, [canManage, load]);

  async function change(employee: AccessEmployee, action: "CREATE_INVITE" | "ENABLE_ACCESS" | "DISABLE_ACCESS") {
    setBusyId(employee.id);
    try {
      const response = await fetch("/api/inventory/employee-access", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, employeeId: employee.id }) });
      const result = await readPayload(response) as { activationUrl?: string };
      if (result.activationUrl) {
        setActivation({ employeeName: employee.name, url: result.activationUrl });
        setNotice({ type: "success", text: `Activation link created for ${employee.name}. It expires in 24 hours.` });
      } else setNotice({ type: "success", text: `Scanner access ${action === "ENABLE_ACCESS" ? "enabled" : "disabled"} for ${employee.name}.` });
      await load();
    } catch (error) { setNotice({ type: "error", text: error instanceof Error ? error.message : "Unable to change scanner access." }); }
    finally { setBusyId(""); }
  }

  async function copyLink() {
    if (!activation) return;
    await navigator.clipboard.writeText(activation.url);
    setNotice({ type: "success", text: `Activation link copied. Send it privately to ${activation.employeeName}.` });
  }

  if (!canManage) return <Surface className="mt-5 p-10 text-center"><UserRoundCheck className="mx-auto size-10 text-slate-300" /><p className="mt-3 font-black">Company-wide permission required</p><p className="mt-1 text-sm text-slate-500">Only an authorized inventory administrator can create employee scanner logins.</p></Surface>;
  return <Surface className="mt-5 overflow-hidden"><div className="border-b border-slate-200 p-5 dark:border-white/10"><h2 className="font-black">Employee stock scanner access</h2><p className="mt-1 text-xs text-slate-500">Only registered active employees can be activated. Access follows the employee&apos;s assigned branch automatically.</p></div>
    {activation && <div className="border-b border-emerald-200 bg-emerald-50 p-5 dark:border-emerald-400/20 dark:bg-emerald-400/10"><p className="text-xs font-black text-emerald-800 dark:text-emerald-200">One-time link for {activation.employeeName}</p><div className="mt-2 flex gap-2"><input readOnly value={activation.url} className="h-11 min-w-0 flex-1 rounded-xl border border-emerald-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-slate-900" /><button onClick={() => void copyLink()} className="inline-flex h-11 items-center gap-2 rounded-xl bg-emerald-600 px-4 text-xs font-black text-white"><Copy className="size-4" />Copy link</button></div><p className="mt-2 text-[10px] text-emerald-700 dark:text-emerald-300">Share privately. The link expires in 24 hours and works once.</p></div>}
    <div className="overflow-x-auto"><table className="w-full min-w-[820px] text-left"><thead><tr className="border-b border-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-400 dark:border-white/10"><th className="px-5 py-4">Employee</th><th className="px-4 py-4">Branch</th><th className="px-4 py-4">Email</th><th className="px-4 py-4">Scanner access</th><th className="px-5 py-4 text-right">Action</th></tr></thead><tbody>{employees.map((employee) => <tr key={employee.id} className="border-b border-slate-100 text-sm dark:border-white/5"><td className="px-5 py-4"><p className="font-black">{employee.name}</p><p className="text-xs text-slate-500">{employee.employeeNumber}</p></td><td className="px-4 py-4 text-xs font-bold">{employee.branchName}</td><td className="px-4 py-4 text-xs">{employee.email || <span className="font-bold text-amber-600">Email required</span>}</td><td className="px-4 py-4"><span className={`rounded-full px-2 py-1 text-[9px] font-black ${employee.accessStatus === "ACTIVE" ? "bg-emerald-50 text-emerald-700" : employee.accessStatus === "DISABLED" ? "bg-rose-50 text-rose-700" : employee.inviteExpiresAt ? "bg-blue-50 text-blue-700" : "bg-slate-100 text-slate-600"}`}>{employee.accessStatus ?? (employee.inviteExpiresAt ? "INVITED" : "NOT ENABLED")}</span></td><td className="px-5 py-4 text-right">{employee.userId ? <button disabled={busyId === employee.id} onClick={() => void change(employee, employee.accessStatus === "ACTIVE" ? "DISABLE_ACCESS" : "ENABLE_ACCESS")} className={`h-9 rounded-xl px-3 text-xs font-black ${employee.accessStatus === "ACTIVE" ? "border border-rose-200 text-rose-600" : "bg-emerald-600 text-white"}`}>{employee.accessStatus === "ACTIVE" ? "Disable" : "Enable"}</button> : <button disabled={!employee.email || busyId === employee.id} onClick={() => void change(employee, "CREATE_INVITE")} className="h-9 rounded-xl bg-blue-600 px-3 text-xs font-black text-white disabled:opacity-40">{employee.inviteExpiresAt ? "New link" : "Create login"}</button>}</td></tr>)}{!employees.length && !loading && <tr><td colSpan={5} className="p-12 text-center text-sm text-slate-500">No active employees available.</td></tr>}</tbody></table>{loading && <div className="p-10 text-center"><LoaderCircle className="mx-auto size-6 animate-spin text-emerald-600" /></div>}</div>
  </Surface>;
}
