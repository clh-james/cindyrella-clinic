import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { hasServerPermission } from "@/lib/rbac";
import { createAdminClient } from "@/lib/supabase/admin";
import { AccountsReceivableClient } from "./AccountsReceivableClient";

export default async function AccountsReceivablePage() {
  const staff = await requireStaff();
  const isPrivileged = ["super_admin", "admin"].includes(staff.role);
  if (!(await hasServerPermission("accounts_receivable.view"))) redirect("/admin");

  const supabase = createAdminClient();
  let receivablesQuery = supabase
    .from("customer_receivable_balances")
    .select("*")
    .order("created_at", { ascending: false });
  let paymentsQuery = supabase
    .from("customer_receivable_payments")
    .select("*")
    .order("payment_date", { ascending: false });

  if (!isPrivileged) {
    if (!staff.branchId) {
      return (
        <AccountsReceivableClient
          receivables={[]}
          payments={[]}
          reversals={[]}
          adjustments={[]}
          branches={[]}
          canCollect={await hasServerPermission("accounts_receivable.collect")}
          canAdjust={await hasServerPermission("accounts_receivable.adjust")}
          cashierName={staff.fullName}
        />
      );
    }
    receivablesQuery = receivablesQuery.eq("branch_id", staff.branchId);
    paymentsQuery = paymentsQuery.eq("branch_id", staff.branchId);
  }

  const [{ data: rawReceivables, error: receivableError }, { data: rawPayments, error: paymentError }, { data: branches, error: branchError }] = await Promise.all([
    receivablesQuery,
    paymentsQuery,
    supabase.from("branches").select("id, name").eq("is_active", true).order("name"),
  ]);
  if (receivableError) throw new Error(`Failed to load A/R records: ${receivableError.message}`);
  if (paymentError) throw new Error(`Failed to load A/R payments: ${paymentError.message}`);
  if (branchError) throw new Error(`Failed to load branches: ${branchError.message}`);

  // Exclude fully-paid standalone package imports (e.g. Lagrama) from A/R ledger & payment history,
  // while keeping partially-paid packages (e.g. Mark Gil Calvo) in A/R
  const paidByRecId = new Map<string, number>();
  for (const p of rawPayments || []) {
    paidByRecId.set(p.receivable_id, (paidByRecId.get(p.receivable_id) || 0) + Number(p.amount || 0));
  }
  const receivables = (rawReceivables || []).filter((r) => {
    const isPkg = r.source_type === "customer_package" || Boolean(r.customer_package_id);
    if (!isPkg) return true;
    const paid = paidByRecId.get(r.id) || 0;
    return Number(r.original_amount || 0) - paid > 0.01;
  });
  const validReceivableIds = new Set(receivables.map((r) => r.id));
  const payments = (rawPayments || []).filter((p) => validReceivableIds.has(p.receivable_id));

  const paymentIds = (payments || []).map((payment) => payment.id);
  const { data: reversals, error: reversalError } = paymentIds.length
    ? await supabase
        .from("customer_receivable_reversals")
        .select("id, payment_id, amount, reason, approved_by, created_at")
        .in("payment_id", paymentIds)
        .order("created_at", { ascending: false })
    : { data: [], error: null };
  if (reversalError) throw new Error(`Failed to load A/R reversals: ${reversalError.message}`);

  const receivableIds = (receivables || []).map((receivable) => receivable.id);
  const { data: adjustments, error: adjustmentError } = receivableIds.length
    ? await supabase
        .from("customer_receivable_adjustments")
        .select("id, receivable_id, amount, reason, created_at, created_by, approved_by")
        .in("receivable_id", receivableIds)
        .order("created_at", { ascending: false })
    : { data: [], error: null };
  if (adjustmentError) throw new Error(`Failed to load A/R adjustments: ${adjustmentError.message}`);

  const branchOptions = isPrivileged
    ? branches || []
    : (branches || []).filter((branch) => branch.id === staff.branchId);

  return (
    <AccountsReceivableClient
      receivables={receivables || []}
      payments={payments || []}
      reversals={reversals || []}
      adjustments={adjustments || []}
      branches={branchOptions}
      canCollect={await hasServerPermission("accounts_receivable.collect")}
      canAdjust={await hasServerPermission("accounts_receivable.adjust")}
      cashierName={staff.fullName}
    />
  );
}
