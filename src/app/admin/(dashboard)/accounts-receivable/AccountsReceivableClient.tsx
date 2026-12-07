"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { Banknote, Clock3, Download, Eye, FileClock, Printer, RefreshCw, Search, WalletCards } from "lucide-react";
import toast from "react-hot-toast";
import {
  adjustReceivable,
  collectReceivablePayment,
  reverseReceivablePayment,
} from "./actions";

type Receivable = {
  id: string;
  customer_id: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  branch_id: string | null;
  branch_name: string | null;
  source_type: string;
  original_reference: string;
  description: string;
  original_amount: number;
  total_paid: number;
  adjustment_total: number;
  outstanding_balance: number;
  payment_status: "UNPAID" | "PARTIALLY PAID" | "FULLY PAID" | "OVERDUE" | "CANCELLED";
  due_date: string | null;
  last_payment_date: string | null;
  state: "open" | "cancelled";
  purchase_date: string;
  created_at: string;
};

type Payment = {
  id: string;
  receivable_id: string;
  payment_reference: string;
  amount: number;
  payment_method: string;
  payment_date: string;
  cashier_name: string;
  receipt_type: string;
  notes: string | null;
};

type Reversal = { payment_id: string; reason: string; created_at: string };
type Adjustment = {
  id: string;
  receivable_id: string;
  amount: number;
  reason: string;
  created_at: string;
};
type Receipt = {
  id: string;
  reference: string;
  receiptType: string;
  customerName: string;
  customerPhone: string;
  branchName: string;
  originalReference: string;
  description: string;
  originalAmount: number;
  previousPayments: number;
  currentPayment: number;
  totalPaid: number;
  remainingBalance: number;
  paymentMethod: string;
  paymentDate: string;
  cashierName: string;
};

const peso = (value: number) => `₱${(Number(value) || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const tabs = [
  "A/R Dashboard",
  "Customer Outstanding Balances",
  "Payment Collection",
  "Payment History",
  "A/R Aging Report",
] as const;
type Tab = (typeof tabs)[number];
const tabByParam: Record<string, Tab> = {
  dashboard: "A/R Dashboard",
  outstanding: "Customer Outstanding Balances",
  collection: "Payment Collection",
  history: "Payment History",
  aging: "A/R Aging Report",
};

function getAgingCategory(receivable: Receivable, today = new Date()) {
  if (!receivable.due_date) return "Current";
  const due = new Date(`${receivable.due_date}T00:00:00`);
  const days = Math.max(0, Math.floor((today.getTime() - due.getTime()) / 86_400_000));
  if (days <= 0) return "Current";
  if (days <= 30) return "1–30 Days Overdue";
  if (days <= 60) return "31–60 Days Overdue";
  if (days <= 90) return "61–90 Days Overdue";
  return "Over 90 Days Overdue";
}

export function AccountsReceivableClient({
  receivables,
  payments,
  reversals,
  adjustments,
  branches,
  canCollect,
  canAdjust,
  cashierName,
}: {
  receivables: Receivable[];
  payments: Payment[];
  reversals: Reversal[];
  adjustments: Adjustment[];
  branches: { id: string; name: string }[];
  canCollect: boolean;
  canAdjust: boolean;
  cashierName: string;
}) {
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const [activeTab, setActiveTab] = useState<Tab>(() => tabByParam[tabParam || ""] || tabs[0]);
  const [search, setSearch] = useState("");
  const [branchId, setBranchId] = useState("all");
  const [customerId, setCustomerId] = useState("all");
  const [packageName, setPackageName] = useState("all");
  const [status, setStatus] = useState("all");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [selectedReceivableId, setSelectedReceivableId] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("cash");
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().slice(0, 10));
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<Receivable | null>(null);
  const [adjustmentAmount, setAdjustmentAmount] = useState("");
  const [adjustmentReason, setAdjustmentReason] = useState("");
  const [reverseTarget, setReverseTarget] = useState<Payment | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [detailTarget, setDetailTarget] = useState<Receivable | null>(null);
  const [isPending, startTransition] = useTransition();
  const idempotencyKeyRef = useRef<{ signature: string; key: string } | null>(null);
  const router = useRouter();

  useEffect(() => {
    setActiveTab(tabByParam[tabParam || ""] || tabs[0]);
  }, [tabParam]);

  const filtered = useMemo(() => receivables.filter((r) => {
    if (branchId !== "all" && r.branch_id !== branchId) return false;
    if (customerId !== "all" && r.customer_id !== customerId) return false;
    if (packageName !== "all" && r.description !== packageName) return false;
    if (status !== "all" && r.payment_status !== status) return false;
    if (startDate && r.purchase_date.slice(0, 10) < startDate) return false;
    if (endDate && r.purchase_date.slice(0, 10) > endDate) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const haystack = [
        r.customer_id, r.first_name, r.last_name, r.phone, r.original_reference,
        r.description, r.branch_name, r.source_type,
      ].filter(Boolean).join(" ").toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  }), [receivables, branchId, customerId, packageName, status, startDate, endDate, search]);
  const customerOptions = Array.from(
    new Map(receivables.map((r) => [r.customer_id, `${r.first_name} ${r.last_name}`.trim()])).entries()
  ).sort((a, b) => a[1].localeCompare(b[1]));
  const packageOptions = Array.from(new Set(receivables.map((r) => r.description))).sort((a, b) => a.localeCompare(b));

  const outstanding = filtered.filter((r) => r.state === "open" && r.outstanding_balance > 0);
  const totalOutstanding = outstanding.reduce((sum, r) => sum + Number(r.outstanding_balance), 0);
  const totalAR = totalOutstanding;
  const paymentIds = new Set(reversals.map((r) => r.payment_id));
  const filteredPayments = payments.filter((payment) => {
    return outstanding.some((r) => r.id === payment.receivable_id);
  });
  const historyPayments = payments.filter((payment) => {
    if (String(payment.payment_reference || "").startsWith("AR-IMPORT-")) return false;
    const rec = filtered.find((r) => r.id === payment.receivable_id);
    if (!rec) return false;
    return String(payment.payment_date || "").slice(0, 10) > String(rec.purchase_date || "").slice(0, 10);
  });
  const totalCollections = historyPayments
    .filter((payment) => {
      if (paymentIds.has(payment.id)) return false;
      const rec = filtered.find((r) => r.id === payment.receivable_id);
      if (!rec) return false;
      return String(payment.payment_date || "").slice(0, 10) > String(rec.purchase_date || "").slice(0, 10);
    })
    .reduce((sum, p) => sum + Number(p.amount), 0);
  const clientsWithBalance = new Set(outstanding.map((r) => r.customer_id)).size;
  const partiallyPaid = outstanding.filter((r) => r.payment_status === "PARTIALLY PAID").length;
  const overdue = outstanding.filter((r) => r.payment_status === "OVERDUE");
  const selectedReceivable = outstanding.find((r) => r.id === selectedReceivableId) || null;

  const submitPayment = () => {
    if (!selectedReceivable) return toast.error("Choose a receivable with a remaining balance.");
    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) return toast.error("Enter a valid payment amount.");
    if (parsedAmount > selectedReceivable.outstanding_balance) return toast.error("Payment cannot exceed the remaining balance.");

    const signature = [selectedReceivable.id, parsedAmount.toFixed(2), method, paymentDate].join("|");
    const idempotencyKey = idempotencyKeyRef.current?.signature === signature
      ? idempotencyKeyRef.current.key
      : crypto.randomUUID();
    idempotencyKeyRef.current = { signature, key: idempotencyKey };
    startTransition(async () => {
      const result = await collectReceivablePayment({
        receivableId: selectedReceivable.id,
        amount: parsedAmount,
        paymentMethod: method,
        paymentDate: new Date(`${paymentDate}T12:00:00`).toISOString(),
        idempotencyKey,
      });
      if ("error" in result) {
        toast.error(result.error || "Could not record payment.");
        return;
      }
      setReceipt(result.receipt);
      setAmount("");
      idempotencyKeyRef.current = null;
      toast.success(`Payment recorded: ${result.receipt.reference}`);
      router.refresh();
    });
  };

  const submitAdjustment = () => {
    if (!adjustTarget) return;
    startTransition(async () => {
      const result = await adjustReceivable({
        receivableId: adjustTarget.id,
        amount: Number(adjustmentAmount),
        reason: adjustmentReason,
      });
      if ("error" in result) {
        toast.error(result.error || "Could not adjust receivable.");
        return;
      }
      toast.success("A/R adjustment recorded.");
      setAdjustTarget(null);
      setAdjustmentAmount("");
      setAdjustmentReason("");
      router.refresh();
    });
  };

  const submitReversal = () => {
    if (!reverseTarget) return;
    startTransition(async () => {
      const result = await reverseReceivablePayment({ paymentId: reverseTarget.id, reason: reverseReason });
      if ("error" in result) {
        toast.error(result.error || "Could not reverse payment.");
        return;
      }
      toast.success("Payment reversed.");
      setReverseTarget(null);
      setReverseReason("");
      router.refresh();
    });
  };

  const exportPaymentsCsv = () => {
    const headers = ["Date", "Receipt", "Customer", "Transaction Ref", "Package / Service", "Cashier", "Method", "Amount"];
    const csvRows = historyPayments.map((p) => {
      const r = receivables.find((item) => item.id === p.receivable_id);
      return [
        new Date(p.payment_date).toLocaleString("en-PH"),
        p.payment_reference,
        r ? `${r.first_name} ${r.last_name}` : "",
        r?.original_reference || "",
        r?.description || "",
        p.cashier_name,
        p.payment_method,
        String(p.amount),
      ].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",");
    });
    const blob = new Blob([[headers.join(","), ...csvRows].join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ar-payment-history-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="font-serif text-2xl font-bold text-ink">Accounts Receivable</h1>
            <span className="rounded-full border border-royal/20 bg-royal/5 px-2.5 py-0.5 text-[11px] font-semibold text-royal">
              {branchFilter === "all" ? "All Branches" : branches.find((b) => b.id === branchFilter)?.name || "Branch"}
            </span>
          </div>
          <p className="mt-1 text-sm text-ink-soft">Track customer balances, collect payments, and review aging.</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={exportPaymentsCsv}
            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3 py-2 text-xs font-semibold text-ink hover:bg-pale"
          >
            <Download size={14} /> Export CSV
          </button>
          <button
            type="button"
            onClick={() => router.refresh()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3 py-2 text-xs font-semibold text-ink hover:bg-pale"
          >
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </header>

      <nav className="flex gap-2 overflow-x-auto pb-1" aria-label="Accounts receivable sections">
        {tabs.map((tab) => (
          <button key={tab} type="button" onClick={() => setActiveTab(tab)}
            className={`shrink-0 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${activeTab === tab ? "border-royal bg-royal text-white" : "border-line bg-white text-ink-soft hover:bg-pale"}`}>
            {tab}
          </button>
        ))}
      </nav>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        {[
          ["Total Accounts Receivable", peso(totalAR), WalletCards],
          ["Total Outstanding Balances", peso(totalOutstanding), Banknote],
          ["Total Collections", peso(totalCollections), Banknote],
          ["Clients with Outstanding", String(clientsWithBalance), Search],
          ["Partially Paid Transactions", String(partiallyPaid), FileClock],
          ["Overdue Receivables", peso(overdue.reduce((sum, r) => sum + Number(r.outstanding_balance), 0)), Clock3],
        ].map(([label, value, Icon]) => {
          const CardIcon = Icon as typeof WalletCards;
          return (
            <div key={label as string} className="rounded-2xl border border-line bg-white p-4 shadow-xs">
              <CardIcon size={17} className="mb-2 text-royal" />
              <p className="text-[11px] font-semibold text-ink-soft">{label as string}</p>
              <p className="mt-1 text-lg font-bold text-ink">{value as string}</p>
            </div>
          );
        })}
      </section>

      <section className="flex flex-col gap-2 rounded-2xl border border-line bg-white p-3 sm:flex-row sm:items-center">
        <div className="relative min-w-48 flex-1">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-soft" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Customer, reference, package..."
            className="w-full rounded-xl border border-line py-2 pl-9 pr-3 text-sm outline-none focus:border-royal" />
        </div>
        <select value={branchId} onChange={(e) => setBranchId(e.target.value)} className="rounded-xl border border-line bg-white px-3 py-2 text-sm">
          {branches.length > 1 && <option value="all">All Branches</option>}
          {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
        </select>
        <select aria-label="Filter by customer" value={customerId} onChange={(e) => setCustomerId(e.target.value)} className="rounded-xl border border-line bg-white px-3 py-2 text-sm">
          <option value="all">All Customers</option>
          {customerOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select aria-label="Filter by package" value={packageName} onChange={(e) => setPackageName(e.target.value)} className="rounded-xl border border-line bg-white px-3 py-2 text-sm">
          <option value="all">All Packages / Services</option>
          {packageOptions.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <input aria-label="Start date" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="rounded-xl border border-line px-3 py-2 text-sm" />
        <input aria-label="End date" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="rounded-xl border border-line px-3 py-2 text-sm" />
        <select value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-xl border border-line bg-white px-3 py-2 text-sm">
          <option value="all">All Payment Statuses</option>
          {["UNPAID", "PARTIALLY PAID", "FULLY PAID", "OVERDUE", "CANCELLED"].map((item) => <option key={item}>{item}</option>)}
        </select>
      </section>

      {(activeTab === "A/R Dashboard" || activeTab === "Customer Outstanding Balances") && (
        <section className="overflow-hidden rounded-2xl border border-line bg-white">
          <div className="border-b border-line px-4 py-3">
            <h2 className="font-semibold text-ink">{activeTab}</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1050px] text-left text-xs">
              <thead className="bg-pale text-[10px] uppercase tracking-wide text-ink-soft">
                <tr>
                  <th className="px-4 py-3">Customer</th><th className="px-4 py-3">Transaction</th><th className="px-4 py-3">Purchase Date</th>
                  <th className="px-4 py-3 text-right">Original</th><th className="px-4 py-3 text-right">Paid</th><th className="px-4 py-3 text-right">Balance</th>
                  <th className="px-4 py-3">Last Payment</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Branch</th><th className="px-4 py-3">Aging</th>
                  <th className="px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {outstanding.map((r) => (
                  <tr key={r.id} className="hover:bg-pale/40">
                    <td className="px-4 py-3"><strong>{r.first_name} {r.last_name}</strong><div className="text-ink-soft">{r.phone || "No phone"} · {r.customer_id.slice(0, 8)}</div></td>
                    <td className="px-4 py-3"><strong>{r.original_reference}</strong><div className="max-w-64 truncate text-ink-soft" title={r.description}>{r.description}</div></td>
                    <td className="px-4 py-3">{new Date(r.purchase_date).toLocaleDateString("en-PH")}</td>
                    <td className="px-4 py-3 text-right">{peso(r.original_amount)}</td>
                    <td className="px-4 py-3 text-right">{peso(r.total_paid)}</td>
                    <td className="px-4 py-3 text-right font-bold text-amber-700">{peso(r.outstanding_balance)}</td>
                    <td className="px-4 py-3">{r.last_payment_date ? new Date(r.last_payment_date).toLocaleDateString("en-PH") : "—"}</td>
                    <td className="px-4 py-3"><StatusBadge status={r.payment_status} /></td>
                    <td className="px-4 py-3">{r.branch_name || "—"}</td>
                    <td className="px-4 py-3">{getAgingCategory(r)}</td>
                    <td className="px-4 py-3">
                      <button type="button" onClick={() => setDetailTarget(r)} className="rounded-lg border border-line px-2 py-1.5">View</button>
                      {canCollect && r.outstanding_balance > 0 && (
                        <button type="button" onClick={() => { setSelectedReceivableId(r.id); setAmount(String(r.outstanding_balance)); setActiveTab("Payment Collection"); }}
                          className="ml-1 rounded-lg bg-royal px-3 py-1.5 font-semibold text-white">Collect</button>
                      )}
                      {canAdjust && r.outstanding_balance >= 0 && (
                        <button type="button" onClick={() => setAdjustTarget(r)} className="ml-1 rounded-lg border border-line px-2 py-1.5">Adjust</button>
                      )}
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && <tr><td colSpan={11} className="p-8 text-center text-ink-soft">No receivable records match these filters.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {activeTab === "Payment Collection" && (
        <section className="mx-auto max-w-3xl rounded-2xl border border-line bg-white p-5 shadow-xs">
          <h2 className="mb-4 font-semibold text-ink">Collect Payment</h2>
          {!canCollect ? <p className="text-sm text-red-700">You do not have permission to collect payments.</p> : (
            <div className="space-y-4">
              <label className="block text-xs font-semibold text-ink-soft">Customer / Outstanding Transaction
                <select value={selectedReceivableId} onChange={(e) => setSelectedReceivableId(e.target.value)} className="mt-1 block w-full rounded-xl border border-line bg-white px-3 py-2.5 text-sm text-ink">
                  <option value="">Select a customer receivable</option>
                  {outstanding.map((r) => <option key={r.id} value={r.id}>{r.first_name} {r.last_name} · {r.original_reference} · {peso(r.outstanding_balance)} due</option>)}
                </select>
              </label>
              {selectedReceivable && (
                <div className="grid gap-2 rounded-xl bg-pale p-4 text-sm sm:grid-cols-3">
                  <div><span className="text-xs text-ink-soft">Original transaction</span><p className="font-bold">{selectedReceivable.original_reference}</p></div>
                  <div><span className="text-xs text-ink-soft">Amount / Paid</span><p className="font-bold">{peso(selectedReceivable.original_amount)} / {peso(selectedReceivable.total_paid)}</p></div>
                  <div><span className="text-xs text-ink-soft">Remaining balance</span><p className="font-bold text-amber-700">{peso(selectedReceivable.outstanding_balance)}</p></div>
                  <div className="sm:col-span-3"><span className="text-xs text-ink-soft">Customer & service</span><p className="font-semibold">{selectedReceivable.first_name} {selectedReceivable.last_name} · {selectedReceivable.description}</p></div>
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="text-xs font-semibold text-ink-soft">Payment Amount
                  <input type="number" min="0.01" step="0.01" max={selectedReceivable?.outstanding_balance} value={amount} onChange={(e) => setAmount(e.target.value)} className="mt-1 block w-full rounded-xl border border-line px-3 py-2 text-sm text-ink" />
                </label>
                <label className="text-xs font-semibold text-ink-soft">Payment Method
                  <select value={method} onChange={(e) => setMethod(e.target.value)} className="mt-1 block w-full rounded-xl border border-line bg-white px-3 py-2 text-sm text-ink">
                    <option value="cash">Cash</option><option value="gcash">GCash</option><option value="bank_transfer">Bank Transfer</option><option value="card">Card</option>
                  </select>
                </label>
                <label className="text-xs font-semibold text-ink-soft">Payment Date
                  <input type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} className="mt-1 block w-full rounded-xl border border-line px-3 py-2 text-sm text-ink" />
                </label>
              </div>
              <p className="text-xs text-ink-soft">Cashier: {cashierName}. A unique payment reference and receipt are generated when saved.</p>
              <button type="button" onClick={submitPayment} disabled={isPending || !selectedReceivable} className="w-full rounded-xl bg-royal px-4 py-3 text-sm font-bold text-white disabled:opacity-50">
                {isPending ? "Recording payment..." : "Record Payment"}
              </button>
            </div>
          )}
        </section>
      )}

      {activeTab === "Payment History" && (
        <section className="overflow-hidden rounded-2xl border border-line bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
            <h2 className="font-semibold">Payment History</h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={exportPaymentsCsv}
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[11px] font-semibold text-ink hover:bg-pale"
              >
                <Download size={13} /> Export Excel
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[11px] font-semibold text-ink hover:bg-pale"
              >
                <Printer size={13} /> Print / PDF
              </button>
            </div>
          </div>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[800px] text-left text-xs">
              <thead className="bg-pale text-[10px] uppercase tracking-wide text-ink-soft"><tr><th className="px-4 py-3">Date / Receipt</th><th className="px-4 py-3">Customer / Transaction</th><th className="px-4 py-3">Cashier</th><th className="px-4 py-3">Method</th><th className="px-4 py-3 text-right">Payment</th><th className="px-4 py-3">Actions</th></tr></thead>
              <tbody className="divide-y divide-line">
                {historyPayments.map((p) => {
                  const r = receivables.find((item) => item.id === p.receivable_id);
                  if (!r) return null;
                  const reversal = reversals.find((item) => item.payment_id === p.id);
                  return (
                    <tr key={p.id} className={reversal ? "opacity-60" : ""}>
                      <td className="px-4 py-3"><strong>{p.payment_reference}</strong><div className="text-ink-soft">{new Date(p.payment_date).toLocaleString("en-PH")}</div></td>
                      <td className="px-4 py-3">{r.first_name} {r.last_name}<div className="text-ink-soft">{r.original_reference} · {r.description}</div></td>
                      <td className="px-4 py-3">{p.cashier_name}</td>
                      <td className="px-4 py-3 capitalize">{p.payment_method.replace(/_/g, " ")}</td>
                      <td className="px-4 py-3 text-right font-bold">{peso(p.amount)}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <button type="button" onClick={() => setDetailTarget(r)} className="inline-flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-[11px] font-semibold text-ink hover:bg-pale" title="View Details"><Eye size={12} /> View</button>
                          <button type="button" onClick={() => setReceipt({ paymentReference: p.payment_reference, receiptType: p.receipt_type, paymentDate: p.payment_date, customerName: `${r.first_name} ${r.last_name}`, customerPhone: r.phone || "", originalReference: r.original_reference, description: r.description, totalDue: r.original_amount, previousPaid: Math.max(0, r.total_paid - p.amount), amountPaid: p.amount, remainingBalance: r.outstanding_balance, paymentMethod: p.payment_method, cashierName: p.cashier_name, branchName: r.branch_name || "" })} className="inline-flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-[11px] font-semibold text-ink hover:bg-pale" title="Print Receipt"><Printer size={12} /></button>
                          {reversal ? <span className="text-red-700" title={reversal.reason}>REVERSED</span> : canAdjust && <button type="button" onClick={() => setReverseTarget(p)} className="rounded-lg border border-red-200 px-2 py-1 text-[11px] text-red-700 hover:bg-red-50">Reverse</button>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {historyPayments.length === 0 && <tr><td colSpan={6} className="p-8 text-center text-ink-soft">No payment history found.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="divide-y divide-line md:hidden">
            {historyPayments.map((p) => {
              const r = receivables.find((item) => item.id === p.receivable_id);
              if (!r) return null;
              const reversal = reversals.find((item) => item.payment_id === p.id);
              return (
                <div key={p.id} className={`space-y-2 p-4 text-xs ${reversal ? "opacity-60" : ""}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-bold text-ink">{r.first_name} {r.last_name}</p>
                      <p className="text-[11px] text-ink-soft">{p.payment_reference} · {new Date(p.payment_date).toLocaleDateString("en-PH")}</p>
                    </div>
                    <p className="font-bold text-ink">{peso(p.amount)}</p>
                  </div>
                  <p className="text-[11px] text-ink-soft">{r.original_reference} · {r.description}</p>
                  <div className="flex items-center justify-between pt-1">
                    <span className="capitalize text-ink-soft">{p.payment_method.replace(/_/g, " ")} · {p.cashier_name}</span>
                    <div className="flex items-center gap-1.5">
                      <button type="button" onClick={() => setDetailTarget(r)} className="rounded-lg border border-line px-2 py-1 text-[11px] font-semibold">View</button>
                      {reversal ? <span className="text-red-700">REVERSED</span> : canAdjust && <button type="button" onClick={() => setReverseTarget(p)} className="rounded-lg border border-red-200 px-2 py-1 text-[11px] text-red-700">Reverse</button>}
                    </div>
                  </div>
                </div>
              );
            })}
            {historyPayments.length === 0 && <p className="p-8 text-center text-xs text-ink-soft">No payment history found.</p>}
          </div>
        </section>
      )}

      {activeTab === "A/R Aging Report" && (
        <section className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {["Current", "1–30 Days Overdue", "31–60 Days Overdue", "61–90 Days Overdue", "Over 90 Days Overdue"].map((category) => {
              const rows = outstanding.filter((r) => getAgingCategory(r) === category);
              return <div key={category} className="rounded-xl border border-line bg-white p-4"><p className="text-xs font-semibold text-ink-soft">{category}</p><p className="mt-1 font-bold">{peso(rows.reduce((sum, r) => sum + Number(r.outstanding_balance), 0))}</p><p className="text-xs text-ink-soft">{rows.length} receivables</p></div>;
            })}
          </div>
          <div className="overflow-x-auto rounded-2xl border border-line bg-white">
            <table className="w-full min-w-[760px] text-left text-xs"><thead className="bg-pale text-[10px] uppercase tracking-wide text-ink-soft"><tr><th className="px-4 py-3">Customer</th><th className="px-4 py-3">Branch</th><th className="px-4 py-3">Original transaction</th><th className="px-4 py-3">Due date</th><th className="px-4 py-3">Aging</th><th className="px-4 py-3 text-right">Balance</th></tr></thead><tbody className="divide-y divide-line">
              {outstanding.map((r) => <tr key={r.id}><td className="px-4 py-3">{r.first_name} {r.last_name}<div className="text-ink-soft">{r.phone}</div></td><td className="px-4 py-3">{r.branch_name || "—"}</td><td className="px-4 py-3">{r.original_reference}<div className="text-ink-soft">{r.description}</div></td><td className="px-4 py-3">{r.due_date || "Not set"}</td><td className="px-4 py-3">{getAgingCategory(r)}</td><td className="px-4 py-3 text-right font-bold text-amber-700">{peso(r.outstanding_balance)}</td></tr>)}
            </tbody></table>
          </div>
        </section>
      )}

      {receipt && <ReceiptModal receipt={receipt} onClose={() => setReceipt(null)} />}

      {detailTarget && (
        <Modal title="Receivable Details" onClose={() => setDetailTarget(null)}>
          <div className="space-y-3 text-xs">
            <div className="rounded-xl bg-pale p-3">
              <p className="font-bold">{detailTarget.first_name} {detailTarget.last_name}</p>
              <p>{detailTarget.phone || "No contact number"} · {detailTarget.branch_name || "No branch"}</p>
              <p className="mt-2 font-semibold">{detailTarget.original_reference} · {detailTarget.description}</p>
              <p>Purchased {new Date(detailTarget.purchase_date).toLocaleDateString("en-PH")}{detailTarget.due_date ? ` · Due ${detailTarget.due_date}` : ""}</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <p>Original: <strong>{peso(detailTarget.original_amount)}</strong></p>
              <p>Paid: <strong>{peso(detailTarget.total_paid)}</strong></p>
              <p>Adjustments: <strong>{peso(detailTarget.adjustment_total)}</strong></p>
              <p>Balance: <strong>{peso(detailTarget.outstanding_balance)}</strong></p>
            </div>
            <StatusBadge status={detailTarget.payment_status} />
            <div>
              <h3 className="mb-1 font-semibold">Payments</h3>
              {payments.filter((payment) => payment.receivable_id === detailTarget.id).map((payment) => {
                const reversal = reversals.find((item) => item.payment_id === payment.id);
                return <div key={payment.id} className="border-t border-line py-2">
                  <p className="flex justify-between"><strong>{payment.payment_reference}</strong><strong>{peso(payment.amount)}</strong></p>
                  <p>{new Date(payment.payment_date).toLocaleString("en-PH")} · {payment.payment_method.replace(/_/g, " ")} · {payment.cashier_name}</p>
                  {reversal && <p className="text-red-700">Reversed: {reversal.reason}</p>}
                </div>;
              })}
              {payments.every((payment) => payment.receivable_id !== detailTarget.id) && <p className="text-ink-soft">No payments recorded.</p>}
            </div>
            <div>
              <h3 className="mb-1 font-semibold">Adjustments</h3>
              {adjustments.filter((item) => item.receivable_id === detailTarget.id).map((item) => (
                <div key={item.id} className="border-t border-line py-2">
                  <p className="flex justify-between"><span>{new Date(item.created_at).toLocaleString("en-PH")}</span><strong>{peso(item.amount)}</strong></p>
                  <p>{item.reason}</p>
                </div>
              ))}
              {adjustments.every((item) => item.receivable_id !== detailTarget.id) && <p className="text-ink-soft">No adjustments recorded.</p>}
            </div>
          </div>
        </Modal>
      )}

      {adjustTarget && (
        <Modal title="Approve Receivable Adjustment" onClose={() => setAdjustTarget(null)}>
          <p className="mb-3 text-xs text-ink-soft">{adjustTarget.original_reference} · Current balance {peso(adjustTarget.outstanding_balance)}. Positive adds to the balance; negative reduces it.</p>
          <input type="number" step="0.01" value={adjustmentAmount} onChange={(e) => setAdjustmentAmount(e.target.value)} placeholder="Adjustment amount (+/-)" className="mb-3 w-full rounded-xl border border-line px-3 py-2 text-sm" />
          <textarea value={adjustmentReason} onChange={(e) => setAdjustmentReason(e.target.value)} placeholder="Reason (required)" className="mb-4 w-full rounded-xl border border-line px-3 py-2 text-sm" />
          <button type="button" onClick={submitAdjustment} disabled={isPending} className="w-full rounded-xl bg-royal py-2.5 font-bold text-white">Approve Adjustment</button>
        </Modal>
      )}

      {reverseTarget && (
        <Modal title="Reverse A/R Payment" onClose={() => setReverseTarget(null)}>
          <p className="mb-3 text-xs text-ink-soft">This reverses {peso(reverseTarget.amount)} from receipt {reverseTarget.payment_reference}; the action is audited.</p>
          <textarea value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} placeholder="Reason (required)" className="mb-4 w-full rounded-xl border border-line px-3 py-2 text-sm" />
          <button type="button" onClick={submitReversal} disabled={isPending} className="w-full rounded-xl bg-red-700 py-2.5 font-bold text-white">Confirm Reversal</button>
        </Modal>
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const color = status === "FULLY PAID" ? "bg-emerald-100 text-emerald-700" :
    status === "OVERDUE" ? "bg-red-100 text-red-700" :
    status === "CANCELLED" ? "bg-slate-100 text-slate-600" :
    status === "UNPAID" ? "bg-orange-100 text-orange-700" : "bg-amber-100 text-amber-700";
  return <span className={`whitespace-nowrap rounded-full px-2 py-1 text-[10px] font-bold ${color}`}>{status}</span>;
}

function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"><div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl"><div className="mb-4 flex items-center justify-between"><h2 className="font-semibold">{title}</h2><button type="button" onClick={onClose} className="text-sm text-ink-soft">Close</button></div>{children}</div></div>;
}

function ReceiptModal({ receipt, onClose }: { receipt: Receipt; onClose: () => void }) {
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"><div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
    <div className="mb-4 flex justify-between print:hidden"><span className="font-semibold">{receipt.receiptType}</span><button type="button" onClick={onClose} className="text-sm text-ink-soft">Close</button></div>
    <div className="receipt-print text-sm text-ink">
      <h2 className="text-center font-serif text-lg font-bold">Cindyrella Drip Aesthetic &amp; Wellness</h2>
      <p className="text-center text-xs">{receipt.branchName}</p>
      <p className="my-4 border-b border-dashed border-slate-400 pb-3 text-center font-bold">{receipt.receiptType}</p>
      <div className="space-y-2 text-xs">
        <ReceiptLine label="Receipt No." value={receipt.reference} />
        <ReceiptLine label="Date" value={new Date(receipt.paymentDate).toLocaleString("en-PH")} />
        <ReceiptLine label="Customer" value={receipt.customerName} />
        <ReceiptLine label="Contact" value={receipt.customerPhone || "—"} />
        <ReceiptLine label="Original Transaction" value={receipt.originalReference} />
        <ReceiptLine label="Package / Service" value={receipt.description} />
        <ReceiptLine label="Original Amount" value={peso(receipt.originalAmount)} />
        <ReceiptLine label="Previous Payments" value={peso(receipt.previousPayments)} />
        <ReceiptLine label="Current Payment" value={peso(receipt.currentPayment)} />
        <ReceiptLine label="Total Payments Received" value={peso(receipt.totalPaid)} />
        <ReceiptLine label="Remaining Balance" value={peso(receipt.remainingBalance)} />
        <ReceiptLine label="Payment Method" value={receipt.paymentMethod.replace(/_/g, " ")} />
        <ReceiptLine label="Cashier" value={receipt.cashierName} />
      </div>
      <p className="mt-5 text-center text-[10px] text-slate-500">Thank you for choosing Cindyrella.</p>
    </div>
    <div className="mt-5 flex justify-end gap-2 print:hidden"><button type="button" onClick={onClose} className="rounded-xl border border-line px-4 py-2 text-sm">Done</button><button type="button" onClick={() => window.print()} className="rounded-xl bg-royal px-4 py-2 text-sm font-semibold text-white">Print Receipt</button></div>
    <style jsx>{`@media print { body * { visibility: hidden; } .receipt-print, .receipt-print * { visibility: visible; } .receipt-print { position: absolute; inset: 0; width: 100%; padding: 24px; } }`}</style>
  </div></div>;
}

function ReceiptLine({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between gap-5 border-b border-dotted border-slate-200 py-1"><span className="text-slate-500">{label}</span><span className="text-right font-medium capitalize">{value}</span></div>;
}
