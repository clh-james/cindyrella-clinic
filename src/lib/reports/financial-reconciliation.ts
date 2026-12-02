import { createAdminClient } from "@/lib/supabase/admin";

export type ReconciliationStatus =
  | "MATCHED"
  | "DISCREPANCY DETECTED"
  | "PENDING SYNCHRONIZATION"
  | "FAILED";

export interface ReconciliationDiscrepancy {
  type:
    | "INCORRECT_BALANCE"
    | "MISSING_PAYMENT_RECORD"
    | "DUPLICATE_PAYMENT"
    | "UNLINKED_AR"
    | "AMOUNT_MISMATCH";
  referenceNumber: string;
  branchId: string | null;
  expectedAmount: number;
  actualAmount: number;
  message: string;
  detectedAt: string;
}

export interface ReconciliationReport {
  status: ReconciliationStatus;
  checkedAt: string;
  totalReceivablesChecked: number;
  totalPaymentsChecked: number;
  discrepancyCount: number;
  discrepancies: ReconciliationDiscrepancy[];
}

export async function runFinancialReconciliation(
  branchId?: string | null
): Promise<ReconciliationReport> {
  const supabase = createAdminClient();
  const checkedAt = new Date().toISOString();
  const discrepancies: ReconciliationDiscrepancy[] = [];

  try {
    let recQuery = supabase
      .from("customer_receivables")
      .select("id, reference_number, branch_id, original_amount, total_paid, remaining_balance, payment_status");

    if (branchId && branchId !== "all") {
      recQuery = recQuery.eq("branch_id", branchId);
    }

    const { data: receivables, error: recErr } = await recQuery;
    if (recErr) {
      return {
        status: "FAILED",
        checkedAt,
        totalReceivablesChecked: 0,
        totalPaymentsChecked: 0,
        discrepancyCount: 0,
        discrepancies: [],
      };
    }

    const recList = receivables || [];
    const recIds = recList.map((r) => r.id);

    let payments: Array<{
      id: string;
      receivable_id: string;
      reference_number: string;
      amount: number;
      status: string;
    }> = [];

    if (recIds.length > 0) {
      const { data: payRows } = await supabase
        .from("customer_receivable_payments")
        .select("id, receivable_id, reference_number, amount, status")
        .in("receivable_id", recIds);
      payments = payRows || [];
    }

    // Group payments by receivable_id and check for duplicate payment references
    const seenPayRefs = new Set<string>();
    const paidByRec = new Map<string, number>();

    for (const p of payments) {
      if (seenPayRefs.has(p.reference_number)) {
        discrepancies.push({
          type: "DUPLICATE_PAYMENT",
          referenceNumber: p.reference_number,
          branchId: null,
          expectedAmount: 1,
          actualAmount: 2,
          message: `Duplicate payment reference ${p.reference_number} detected.`,
          detectedAt: checkedAt,
        });
      }
      seenPayRefs.add(p.reference_number);

      if (p.status === "completed") {
        paidByRec.set(
          p.receivable_id,
          Math.round(((paidByRec.get(p.receivable_id) || 0) + Number(p.amount || 0)) * 100) / 100
        );
      }
    }

    // Check each receivable's balance math
    for (const r of recList) {
      const orig = Number(r.original_amount || 0);
      const paid = Number(r.total_paid || 0);
      const bal = Number(r.remaining_balance || 0);
      const expectedBal = Math.max(0, Math.round((orig - paid) * 100) / 100);

      if (Math.abs(expectedBal - bal) > 0.01) {
        discrepancies.push({
          type: "INCORRECT_BALANCE",
          referenceNumber: r.reference_number || r.id,
          branchId: r.branch_id || null,
          expectedAmount: expectedBal,
          actualAmount: bal,
          message: `Balance mismatch on ${r.reference_number || r.id}: expected ₱${expectedBal.toLocaleString()}, found ₱${bal.toLocaleString()}.`,
          detectedAt: checkedAt,
        });
      }
    }

    return {
      status: discrepancies.length > 0 ? "DISCREPANCY DETECTED" : "MATCHED",
      checkedAt,
      totalReceivablesChecked: recList.length,
      totalPaymentsChecked: payments.length,
      discrepancyCount: discrepancies.length,
      discrepancies,
    };
  } catch {
    return {
      status: "FAILED",
      checkedAt,
      totalReceivablesChecked: 0,
      totalPaymentsChecked: 0,
      discrepancyCount: 0,
      discrepancies: [],
    };
  }
}
