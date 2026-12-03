"use client";

import { useState } from "react";
import { Banknote, Coins, FileText, Printer, User, Building2 } from "lucide-react";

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

const peso = (n: number) =>
  `₱${Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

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

  const totalNetEarned = payslips.reduce((s, p) => s + Number(p.net_pay || 0), 0);
  const totalCommEarned = commissions.reduce((s, c) => s + Number(c.commission_amount || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-ink">My Payroll &amp; Payslips</h1>
          <p className="text-xs text-ink-soft mt-0.5">
            Personal salary profile, payslip history, and commission earnings.
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-line bg-white text-xs font-semibold text-ink hover:bg-pale"
        >
          <Printer size={14} /> Print / Save PDF
        </button>
      </div>

      {/* Staff Payroll Profile */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-line rounded-2xl p-4 shadow-xs space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-bold text-ink-soft uppercase">
            <User size={14} /> Employee Profile
          </div>
          <div className="text-base font-bold text-ink">{staff.fullName}</div>
          <div className="text-xs text-ink-soft flex items-center gap-1.5">
            <Building2 size={12} /> {staff.branchName} • <span className="uppercase">{staff.role}</span>
          </div>
          {compensation && (
            <div className="text-xs text-ink-soft pt-1">
              Rate: <span className="font-semibold text-ink">{peso(Number(compensation.base_rate || 0))}</span> ({compensation.pay_type || "daily"})
            </div>
          )}
        </div>

        <div className="bg-white border border-line rounded-2xl p-4 shadow-xs">
          <div className="flex items-center gap-2 text-xs font-bold text-ink-soft uppercase">
            <Banknote size={14} /> Total Net Salary Received
          </div>
          <div className="text-2xl font-extrabold font-mono text-emerald-700 mt-1">
            {peso(totalNetEarned)}
          </div>
          <p className="text-[11px] text-ink-soft mt-0.5">{payslips.length} payslip record(s)</p>
        </div>

        <div className="bg-white border border-line rounded-2xl p-4 shadow-xs">
          <div className="flex items-center gap-2 text-xs font-bold text-ink-soft uppercase">
            <Coins size={14} /> Total Commissions Earned
          </div>
          <div className="text-2xl font-extrabold font-mono text-royal mt-1">
            {peso(totalCommEarned)}
          </div>
          <p className="text-[11px] text-ink-soft mt-0.5">{commissions.length} commission record(s)</p>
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
          Payslip History ({payslips.length})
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
          Commission History ({commissions.length})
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
              {payslips.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-ink-soft">
                    No payslip records found yet.
                  </td>
                </tr>
              ) : (
                payslips.map((p) => (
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
              {commissions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-ink-soft">
                    No commission records found yet.
                  </td>
                </tr>
              ) : (
                commissions.map((c) => (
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
