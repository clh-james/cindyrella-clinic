import { requireStaff } from "@/lib/auth";
import { ReportsClient } from "./ReportsClient";
import { createClient } from "@/lib/supabase/server";
import { generateMonthlySalesReport } from "@/lib/reports/monthly-sales-engine";

interface PageProps {
  searchParams?: Promise<{
    month?: string;
    year?: string;
  }>;
}

export default async function ReportsPage({ searchParams }: PageProps) {
  await requireStaff();
  
  const supabase = await createClient();
  const resolvedParams = searchParams ? await searchParams : {};
  
  const now = new Date();
  const year = resolvedParams.year ? parseInt(resolvedParams.year, 10) : now.getFullYear();
  const month = resolvedParams.month ? parseInt(resolvedParams.month, 10) : (now.getMonth() + 1);

  const mPadded = String(month).padStart(2, "0");
  const lastDay = new Date(year, month, 0).getDate();
  const startDate = `${year}-${mPadded}-01`;
  const endDate = `${year}-${mPadded}-${String(lastDay).padStart(2, "0")}`;
  const startIso = `${startDate}T00:00:00.000Z`;
  const endIso = `${endDate}T23:59:59.999Z`;
  
  const [appointmentsRes, salesRes, staffRes, pkgRes, arPayRes, laterPayRes] = await Promise.all([
    supabase
      .from("appointments")
      .select("id, amount_due, amount_paid, status, payment_status, appointment_date, created_at, treatment_id, treatments(name), payment_method, handled_by, commission_amount")
      .gte("appointment_date", startDate)
      .lte("appointment_date", endDate),
    supabase
      .from("pos_sales")
      .select("id, total_amount, payment_method, created_at, created_by")
      .gte("created_at", startIso)
      .lte("created_at", endIso),
    supabase
      .from("staff")
      .select("id, full_name, is_active, roles(name)"),
    year > 2026 || (year === 2026 && month >= 12)
      ? supabase
          .from("customer_packages")
          .select("id, price_paid, start_date, notes, status")
          .neq("status", "cancelled")
          .gte("start_date", startDate)
          .lte("start_date", endDate)
      : Promise.resolve({ data: [] }),
    year > 2026 || (year === 2026 && month >= 12)
      ? supabase
          .from("customer_receivable_payments")
          .select("id, amount, payment_date, payment_method, payment_reference, customer_receivables(customer_package_id, purchase_date)")
          .gte("payment_date", `${startDate}T00:00:00+08:00`)
          .lte("payment_date", `${endDate}T23:59:59+08:00`)
      : Promise.resolve({ data: [] }),
    supabase
      .from("customer_receivable_payments")
      .select("amount, customer_receivables(appointment_id)")
      .gt("payment_date", `${endDate}T23:59:59+08:00`),
  ]);

  const laterPaidByAppt = new Map<string, number>();
  for (const lp of (laterPayRes.data || []) as { amount?: number; customer_receivables?: { appointment_id?: string | null } | null }[]) {
    const apptId = lp.customer_receivables?.appointment_id;
    if (apptId) {
      laterPaidByAppt.set(apptId, (laterPaidByAppt.get(apptId) || 0) + Number(lp.amount || 0));
    }
  }
  const adjustedAppointments = (appointmentsRes.data || []).map((a) => {
    const later = laterPaidByAppt.get(a.id) || 0;
    if (later <= 0) return a;
    return {
      ...a,
      amount_due: Math.max(0, Number(a.amount_due || 0) - later),
      amount_paid: Math.max(0, Number(a.amount_paid || 0) - later),
    };
  });

  const extraPayments: { amount: number; payment_method: string; handled_by: string | null }[] = [];
  for (const pkg of (pkgRes.data || []) as { price_paid?: number; notes?: string }[]) {
    if (String(pkg.notes || "").includes("[LinkedTx:")) continue;
    const amt = Number(pkg.price_paid || 0);
    if (amt <= 0) continue;
    const methodMatch = String(pkg.notes || "").match(/"payment_method"\s*:\s*"([^"]+)"/i);
    const handlerMatch = String(pkg.notes || "").match(/\[HandledBy:([^\]]+)\]/i);
    extraPayments.push({
      amount: amt,
      payment_method: methodMatch ? methodMatch[1] : "cash",
      handled_by: handlerMatch ? handlerMatch[1].trim() : null,
    });
  }
  for (const p of (arPayRes.data || []) as { amount?: number; payment_date?: string; payment_method?: string; payment_reference?: string; customer_receivables?: { customer_package_id?: string | null; purchase_date?: string | null } | null }[]) {
    if (String(p.payment_reference || "").startsWith("AR-IMPORT-")) continue;
    const rec = p.customer_receivables;
    if (!rec || rec.customer_package_id) continue;
    const pDate = String(p.payment_date || "").slice(0, 10);
    const purchDate = String(rec.purchase_date || "").slice(0, 10);
    if (purchDate && pDate <= purchDate) continue;
    const amt = Number(p.amount || 0);
    if (amt <= 0) continue;
    extraPayments.push({
      amount: amt,
      payment_method: p.payment_method || "cash",
      handled_by: null,
    });
  }

  const monthNames = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ];

  const salesReport = await generateMonthlySalesReport(supabase, { month, year, branchId: "all" });

  return (
    <ReportsClient 
      appointments={adjustedAppointments} 
      sales={salesRes.data || []} 
      staff={staffRes.data || []}
      selectedMonth={month}
      selectedYear={year}
      monthName={monthNames[month - 1] || "Current Month"}
      monthlyGrandTotal={salesReport.summary.grandTotalSales}
      extraPayments={extraPayments}
    />
  );
}
