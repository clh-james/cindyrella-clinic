import { createAdminClient } from "@/lib/supabase/admin";

export interface MonthlyArSummary {
  month: string; // YYYY-MM
  accountsReceivable: number;
  totalCollections: number;
  previousMonthReceivablesCollected: number;
  currentMonthReceivables: number;
  totalOutstandingReceivables: number;
  partiallyPaidCount: number;
  unpaidCount: number;
  fullyPaidCount: number;
}

export async function getMonthlyArSummary(
  month: string,
  branchId?: string | null
): Promise<MonthlyArSummary> {
  const supabase = createAdminClient();
  const startDate = `${month}-01T00:00:00.000Z`;
  const [y, m] = month.split("-").map(Number);
  const nextMonth = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  const endDate = `${nextMonth}-01T00:00:00.000Z`;

  let recQuery = supabase
    .from("customer_receivables")
    .select("id, branch_id, original_amount, purchase_date, state, customer_package_id")
    .lt("purchase_date", endDate);

  if (branchId && branchId !== "all") {
    recQuery = recQuery.eq("branch_id", branchId);
  }

  const { data: recRows } = await recQuery;
  const receivables = recRows || [];

  let payQuery = supabase
    .from("customer_receivable_payments")
    .select("receivable_id, amount, payment_date, branch_id")
    .lt("payment_date", endDate);

  if (branchId && branchId !== "all") {
    payQuery = payQuery.eq("branch_id", branchId);
  }

  const { data: payRows } = await payQuery;
  const payments = payRows || [];

  const paidByRec = new Map<string, number>();
  let totalCollections = 0;
  let previousMonthReceivablesCollected = 0;

  const recPurchaseMonth = new Map<string, string>();
  const recPurchaseDate = new Map<string, string>();
  const recIsStandalonePkg = new Set<string>();
  for (const r of receivables) {
    recPurchaseMonth.set(r.id, (r.purchase_date || "").slice(0, 7));
    recPurchaseDate.set(r.id, (r.purchase_date || "").slice(0, 10));
    if (r.customer_package_id) recIsStandalonePkg.add(r.id);
  }

  const recSettledInMonth = new Set<string>();
  for (const p of payments) {
    const amt = Number(p.amount || 0);
    paidByRec.set(p.receivable_id, (paidByRec.get(p.receivable_id) || 0) + amt);

    const pDate = p.payment_date || "";
    const pDateOnly = pDate.slice(0, 10);
    const origDate = recPurchaseDate.get(p.receivable_id) || "";
    const isPostPurchase = !origDate || pDateOnly > origDate;
    const isImport = String((p as { payment_reference?: string }).payment_reference || "").startsWith("AR-IMPORT-");
    if (pDate >= startDate && pDate < endDate && !recIsStandalonePkg.has(p.receivable_id) && isPostPurchase && !isImport) {
      totalCollections += amt;
      recSettledInMonth.add(p.receivable_id);
      const origMonth = recPurchaseMonth.get(p.receivable_id) || "";
      if (origMonth && origMonth < month) {
        previousMonthReceivablesCollected += amt;
      }
    }
  }

  let currentMonthReceivables = 0;
  let totalOutstandingReceivables = 0;
  let partiallyPaidCount = 0;
  let unpaidCount = 0;
  let fullyPaidCount = 0;

  for (const r of receivables) {
    if (r.state === "cancelled") continue;
    const orig = Number(r.original_amount || 0);
    const paid = paidByRec.get(r.id) || 0;
    const bal = Math.max(0, Math.round((orig - paid) * 100) / 100);
    const rMonth = (r.purchase_date || "").slice(0, 7);

    if (bal <= 0) {
      if (!recIsStandalonePkg.has(r.id) && recSettledInMonth.has(r.id)) fullyPaidCount += 1;
    } else if (paid > 0) {
      if (rMonth === month) partiallyPaidCount += 1;
    } else {
      if (rMonth === month) unpaidCount += 1;
    }

    totalOutstandingReceivables += bal;
    if (rMonth === month) {
      currentMonthReceivables += bal;
    }
  }

  return {
    month,
    accountsReceivable: Math.round(totalOutstandingReceivables * 100) / 100,
    totalCollections: Math.round(totalCollections * 100) / 100,
    previousMonthReceivablesCollected: Math.round(previousMonthReceivablesCollected * 100) / 100,
    currentMonthReceivables: Math.round(currentMonthReceivables * 100) / 100,
    totalOutstandingReceivables: Math.round(totalOutstandingReceivables * 100) / 100,
    partiallyPaidCount,
    unpaidCount,
    fullyPaidCount,
  };
}
