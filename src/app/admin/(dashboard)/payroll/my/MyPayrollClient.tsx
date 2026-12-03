"use client";

import { useMemo, useState } from "react";
import {
  Banknote,
  Calendar,
  Coins,
  FileSpreadsheet,
  FileText,
  Printer,
  RotateCcw,
  User,
  Building2,
} from "lucide-react";

interface PayslipRow {
  id: string;
  payroll_run_id: string;
  days_worked: number;
  basic_pay: number;
  overtime_pay: number;
  commission_pay: number;
  allowances: number;
  bonuses: number;
  gross_pay: number;
  total_deductions: number;
  net_pay: number;
  payment_status: string;
  created_at: string;
  payroll_runs: {
    run_number: string;
    period_start: string;
    period_end: string;
    pay_date: string | null;
    status: string;
  } | null;
}

interface CommissionRow {
  id: string;
  reference_number: string | null;
  item_name: string | null;
  base_amount: number;
  commission_rate: number;
  commission_amount: number;
  date_earned: string;
  status: string;
}

type DatePreset =
  | "all"
  | "today"
  | "this_week"
  | "this_month"
  | "last_month"
  | "this_year"
  | "custom";

const peso = (n: number) =>
  `₱${Number(n || 0).toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

function toYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getPresetRange(preset: DatePreset): { start: string; end: string } | null {
  const now = new Date();
  if (preset === "all" || preset === "custom") return null;
  if (preset === "today") {
    const t = toYmd(now);
    return { start: t, end: t };
  }
  if (preset === "this_week") {
    const day = now.getDay();
    const diffToMon = day === 0 ? -6 : 1 - day;
    const mon = new Date(now);
    mon.setDate(now.getDate() + diffToMon);
    const sun = new Date(mon);
    sun.setDate(mon.getDate() + 6);
    return { start: toYmd(mon), end: toYmd(sun) };
  }
  if (preset === "this_month") {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return { start: toYmd(start), end: toYmd(end) };
  }
  if (preset === "last_month") {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth(), 0);
    return { start: toYmd(start), end: toYmd(end) };
  }
  // this_year
  return {
    start: `${now.getFullYear()}-01-01`,
    end: `${now.getFullYear()}-12-31`,
  };
}

export function MyPayrollClient({
  staff,
  compensation,
  payslips,
  commissions,
}: {
  staff: { id: string; fullName: string; role: string; branchName: string };
  compensation: {
    pay_type?: string;
    base_rate?: number;
    payment_method?: string;
    payroll_schedule?: string;
  } | null;
  payslips: PayslipRow[];
  commissions: CommissionRow[];
}) {
  const [tab, setTab] = useState<"payslips" | "commissions">("payslips");
  const [preset, setPreset] = useState<DatePreset>("all");
  const [draftStart, setDraftStart] = useState("");
  const [draftEnd, setDraftEnd] = useState("");
  const [appliedCustom, setAppliedCustom] = useState<{ start: string; end: string } | null>(null);

  const activeRange = useMemo(() => {
    if (preset === "custom") return appliedCustom;
    return getPresetRange(preset);
  }, [preset, appliedCustom]);

  const filteredPayslips = useMemo(() => {
    if (!activeRange) return payslips;
    return payslips.filter((p) => {
      const pStart = p.payroll_runs?.period_start || p.created_at.slice(0, 10);
      const pEnd = p.payroll_runs?.period_end || pStart;
      // Inclusive overlap check
      if (activeRange.start && pEnd < activeRange.start) return false;
      if (activeRange.end && pStart > activeRange.end) return false;
      return true;
    });
  }, [payslips, activeRange]);

  const filteredCommissions = useMemo(() => {
    if (!activeRange) return commissions;
    return commissions.filter((c) => {
      const d = (c.date_earned || "").slice(0, 10);
      if (activeRange.start && d < activeRange.start) return false;
      if (activeRange.end && d > activeRange.end) return false;
      return true;
    });
  }, [commissions, activeRange]);

  const totals = useMemo(() => {
    const basic = filteredPayslips.reduce((s, p) => s + Number(p.basic_pay || 0), 0);
    const gross = filteredPayslips.reduce((s, p) => s + Number(p.gross_pay || 0), 0);
    const deductions = filteredPayslips.reduce((s, p) => s + Number(p.total_deductions || 0), 0);
    const net = filteredPayslips.reduce((s, p) => s + Number(p.net_pay || 0), 0);
    const comm = filteredCommissions.reduce((s, c) => s + Number(c.commission_amount || 0), 0);
    const paidCount = filteredPayslips.filter(
      (p) => (p.payroll_runs?.status || p.payment_status) === "released" || p.payment_status === "paid"
    ).length;
    const pendingCount = filteredPayslips.length - paidCount;
    return { basic, gross, deductions, net, comm, paidCount, pendingCount };
  }, [filteredPayslips, filteredCommissions]);

  const handleApplyCustom = () => {
    if (!draftStart && !draftEnd) return;
    setPreset("custom");
    setAppliedCustom({ start: draftStart, end: draftEnd });
  };

  const handleReset = () => {
    setPreset("all");
    setDraftStart("");
    setDraftEnd("");
    setAppliedCustom(null);
  };

  const handleExportCsv = () => {
    const rows =
      tab === "payslips"
        ? [
            ["Payroll Run", "Period Start", "Period End", "Days", "Basic", "Commissions", "Gross", "Deductions", "Net Pay", "Status"],
            ...filteredPayslips.map((p) => [
              p.payroll_runs?.run_number || "",
              p.payroll_runs?.period_start || "",
              p.payroll_runs?.period_end || "",
              String(p.days_worked),
              String(p.basic_pay),
              String(p.commission_pay),
              String(p.gross_pay),
              String(p.total_deductions),
              String(p.net_pay),
              p.payroll_runs?.status || p.payment_status,
            ]),
          ]
        : [
            ["Date", "Reference", "Service / Item", "Base Amount", "Rate (%)", "Commission", "Status"],
            ...filteredCommissions.map((c) => [
              c.date_earned,
              c.reference_number || "",
              c.item_name || "",
              String(c.base_amount),
              String(c.commission_rate),
              String(c.commission_amount),
              c.status,
            ]),
          ];

    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${staff.fullName.replace(/\s+/g, "_")}_${tab}_${preset}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-ink">Payslips &amp; Commission History</h1>
          <p className="text-xs text-ink-soft mt-0.5">
            Personal salary profile, payslip history, and commission earnings.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-line bg-white text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
          >
            <FileSpreadsheet size={14} /> Excel / CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-line bg-white text-xs font-semibold text-ink hover:bg-pale"
          >
            <Printer size={14} /> Print / PDF
          </button>
        </div>
      </div>

      {/* Date Filter Bar */}
      <div className="bg-white border border-line rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase text-ink-soft mr-2">
            <Calendar size={13} /> Date Filter:
          </span>
          {(
            [
              ["all", "All Records"],
              ["today", "Today"],
              ["this_week", "This Week"],
              ["this_month", "This Month"],
              ["last_month", "Last Month"],
              ["this_year", "This Year"],
              ["custom", "Custom Range"],
            ] as [DatePreset, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setPreset(key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                preset === key
                  ? "bg-royal text-white shadow-xs"
                  : "bg-pale text-ink-soft hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {preset === "custom" && (
          <div className="flex flex-wrap items-end gap-3 pt-2 border-t border-line/60">
            <div>
              <label className="block text-[10px] font-bold uppercase text-ink-soft mb-1">Start Date</label>
              <input
                type="date"
                value={draftStart}
                onChange={(e) => setDraftStart(e.target.value)}
                className="bg-white border border-line rounded-lg px-3 py-1.5 text-xs text-ink"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-ink-soft mb-1">End Date</label>
              <input
                type="date"
                value={draftEnd}
                onChange={(e) => setDraftEnd(e.target.value)}
                className="bg-white border border-line rounded-lg px-3 py-1.5 text-xs text-ink"
              />
            </div>
            <button
              type="button"
              onClick={handleApplyCustom}
              className="px-3.5 py-1.5 rounded-lg bg-royal text-white text-xs font-semibold hover:bg-royal/90"
            >
              Apply Filter
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-line text-xs font-semibold text-ink-soft hover:bg-pale"
            >
              <RotateCcw size={12} /> Reset
            </button>
          </div>
        )}
      </div>

      {/* Staff Profile + Filtered KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="col-span-2 bg-white border border-line rounded-2xl p-4 shadow-xs space-y-1">
          <div className="flex items-center gap-1.5 text-[10px] font-bold text-ink-soft uppercase">
            <User size={12} /> Employee Profile
          </div>
          <div className="text-sm font-bold text-ink">{staff.fullName}</div>
          <div className="text-[11px] text-ink-soft flex items-center gap-1.5">
            <Building2 size={11} /> {staff.branchName} • <span className="uppercase">{staff.role}</span>
          </div>
          {compensation && (
            <div className="text-[11px] text-ink-soft">
              Rate: <span className="font-semibold text-ink">{peso(Number(compensation.base_rate || 0))}</span> ({compensation.pay_type || "daily"})
            </div>
          )}
        </div>

        <div className="bg-white border border-line rounded-2xl p-4 shadow-xs">
          <div className="text-[10px] font-bold text-ink-soft uppercase">Basic Salary</div>
          <div className="text-base font-extrabold font-mono text-ink mt-1">{peso(totals.basic)}</div>
          <p className="text-[10px] text-ink-soft mt-0.5">{filteredPayslips.length} payslip(s)</p>
        </div>

        <div className="bg-white border border-line rounded-2xl p-4 shadow-xs">
          <div className="text-[10px] font-bold text-ink-soft uppercase">Commissions</div>
          <div className="text-base font-extrabold font-mono text-royal mt-1">{peso(totals.comm)}</div>
          <p className="text-[10px] text-ink-soft mt-0.5">{filteredCommissions.length} record(s)</p>
        </div>

        <div className="bg-white border border-line rounded-2xl p-4 shadow-xs">
          <div className="text-[10px] font-bold text-ink-soft uppercase">Deductions</div>
          <div className="text-base font-extrabold font-mono text-rose-600 mt-1">-{peso(totals.deductions)}</div>
          <p className="text-[10px] text-ink-soft mt-0.5">Gross: {peso(totals.gross)}</p>
        </div>

        <div className="bg-white border border-line rounded-2xl p-4 shadow-xs">
          <div className="text-[10px] font-bold text-ink-soft uppercase">Net Pay</div>
          <div className="text-base font-extrabold font-mono text-emerald-700 mt-1">{peso(totals.net)}</div>
          <p className="text-[10px] text-ink-soft mt-0.5">
            Paid: {totals.paidCount} • Pending: {totals.pendingCount}
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 border-b border-line">
        <button
          type="button"
          onClick={() => setTab("payslips")}
          className={`px-4 py-2 text-xs font-bold border-b-2 transition-all ${
            tab === "payslips"
              ? "border-royal text-royal"
              : "border-transparent text-ink-soft hover:text-ink"
          }`}
        >
          <FileText size={14} className="inline mr-1.5" />
          Payslip History ({filteredPayslips.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("commissions")}
          className={`px-4 py-2 text-xs font-bold border-b-2 transition-all ${
            tab === "commissions"
              ? "border-royal text-royal"
              : "border-transparent text-ink-soft hover:text-ink"
          }`}
        >
          <Coins size={14} className="inline mr-1.5" />
          Commission History ({filteredCommissions.length})
        </button>
      </div>

      {tab === "payslips" ? (
        <div className="bg-white border border-line rounded-2xl shadow-xs overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-pale/50 border-b border-line text-ink-soft uppercase text-[10px]">
              <tr>
                <th className="py-3 px-4">Payroll Run</th>
                <th className="py-3 px-4">Period</th>
                <th className="py-3 px-4 text-right">Days</th>
                <th className="py-3 px-4 text-right">Basic</th>
                <th className="py-3 px-4 text-right">Commissions</th>
                <th className="py-3 px-4 text-right">Gross</th>
                <th className="py-3 px-4 text-right">Deductions</th>
                <th className="py-3 px-4 text-right">Net Pay</th>
                <th className="py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {filteredPayslips.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-ink-soft">
                    No payslip records found for this date filter.
                  </td>
                </tr>
              ) : (
                filteredPayslips.map((p) => (
                  <tr key={p.id} className="hover:bg-pale/30">
                    <td className="py-3 px-4 font-mono font-bold text-ink">
                      {p.payroll_runs?.run_number || "—"}
                    </td>
                    <td className="py-3 px-4 text-ink-soft">
                      {p.payroll_runs
                        ? `${p.payroll_runs.period_start} to ${p.payroll_runs.period_end}`
                        : "—"}
                    </td>
                    <td className="py-3 px-4 text-right">{p.days_worked}</td>
                    <td className="py-3 px-4 text-right font-mono">{peso(p.basic_pay)}</td>
                    <td className="py-3 px-4 text-right font-mono text-royal">{peso(p.commission_pay)}</td>
                    <td className="py-3 px-4 text-right font-mono font-semibold">{peso(p.gross_pay)}</td>
                    <td className="py-3 px-4 text-right font-mono text-rose-600">-{peso(p.total_deductions)}</td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-emerald-700">{peso(p.net_pay)}</td>
                    <td className="py-3 px-4">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700 uppercase">
                        {p.payroll_runs?.status || p.payment_status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="bg-white border border-line rounded-2xl shadow-xs overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-pale/50 border-b border-line text-ink-soft uppercase text-[10px]">
              <tr>
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Reference</th>
                <th className="py-3 px-4">Service / Item</th>
                <th className="py-3 px-4 text-right">Base Amount</th>
                <th className="py-3 px-4 text-right">Rate</th>
                <th className="py-3 px-4 text-right">Commission</th>
                <th className="py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {filteredCommissions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-ink-soft">
                    No commission records found for this date filter.
                  </td>
                </tr>
              ) : (
                filteredCommissions.map((c) => (
                  <tr key={c.id} className="hover:bg-pale/30">
                    <td className="py-3 px-4 text-ink-soft">{c.date_earned}</td>
                    <td className="py-3 px-4 font-mono font-semibold text-ink">{c.reference_number || "—"}</td>
                    <td className="py-3 px-4 text-ink">{c.item_name || "Service"}</td>
                    <td className="py-3 px-4 text-right font-mono">{peso(c.base_amount)}</td>
                    <td className="py-3 px-4 text-right">{c.commission_rate}%</td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-emerald-700">
                      {peso(c.commission_amount)}
                    </td>
                    <td className="py-3 px-4">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700 uppercase">
                        {c.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
