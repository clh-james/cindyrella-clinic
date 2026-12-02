"use server";

import { requireStaff } from "@/lib/auth";
import { hasServerPermission } from "@/lib/rbac";
import { createAdminClient } from "@/lib/supabase/admin";
import { revalidatePath } from "next/cache";

const PRIVILEGED_ROLES = new Set(["super_admin", "admin", "manager"]);
const ALL_BRANCH_ROLES = new Set(["super_admin", "admin"]);
const PAYMENT_METHODS = new Set(["cash", "gcash", "bank_transfer", "card"]);

async function requireARPermission(permission: string) {
  const staff = await requireStaff();
  if (!(await hasServerPermission(permission))) {
    throw new Error("You do not have permission to access this A/R action.");
  }
  return staff;
}

function assertBranchAccess(staff: Awaited<ReturnType<typeof requireStaff>>, branchId: string | null) {
  if (ALL_BRANCH_ROLES.has(staff.role)) return;
  if (!staff.branchId || !branchId || staff.branchId !== branchId) {
    throw new Error("Forbidden: You can only access receivables assigned to your branch.");
  }
}

export async function collectReceivablePayment(input: {
  receivableId: string;
  amount: number;
  paymentMethod: string;
  paymentDate: string;
  idempotencyKey: string;
}) {
  const staff = await requireARPermission("accounts_receivable.collect");
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) return { error: "Enter a payment amount greater than zero." };
  if (!PAYMENT_METHODS.has(input.paymentMethod)) return { error: "Select a valid payment method." };
  if (!input.idempotencyKey || input.idempotencyKey.length < 8) return { error: "Invalid payment submission key." };

  const supabase = createAdminClient();
  const { data: receivable, error: loadError } = await supabase
    .from("customer_receivable_balances")
    .select("*")
    .eq("id", input.receivableId)
    .maybeSingle();

  if (loadError) return { error: `Unable to load receivable: ${loadError.message}` };
  if (!receivable || receivable.state !== "open" || Number(receivable.outstanding_balance) <= 0) {
    return { error: "This transaction has no collectible balance." };
  }
  try {
    assertBranchAccess(staff, receivable.branch_id);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Branch access denied." };
  }
  if (amount > Number(receivable.outstanding_balance)) {
    return { error: `Payment exceeds the outstanding balance of ₱${Number(receivable.outstanding_balance).toLocaleString("en-PH")}.` };
  }
  if (input.paymentDate && Number.isNaN(Date.parse(input.paymentDate))) {
    return { error: "Select a valid payment date." };
  }

  const { data: result, error: paymentError } = await supabase.rpc("record_customer_receivable_payment", {
    p_receivable_id: input.receivableId,
    p_amount: amount,
    p_payment_method: input.paymentMethod,
    p_payment_date: input.paymentDate ? new Date(input.paymentDate).toISOString() : new Date().toISOString(),
    p_cashier_id: staff.id,
    p_cashier_name: staff.fullName,
    p_idempotency_key: input.idempotencyKey,
    p_notes: null,
  });

  if (paymentError) return { error: paymentError.message };

  const record = result as {
    payment_id: string;
    payment_reference: string;
    receipt_type: string;
    paid_total: number;
    remaining_balance: number;
  };
  revalidatePath("/admin/accounts-receivable");
  revalidatePath("/admin/transactions");
  revalidatePath("/admin/packages");
  revalidatePath("/admin/customers");
  revalidatePath("/admin/reports/financials");

  return {
    success: true,
    receipt: {
      id: record.payment_id,
      reference: record.payment_reference,
      receiptType: record.receipt_type,
      customerName: `${receivable.first_name} ${receivable.last_name}`.trim(),
      customerPhone: receivable.phone || "",
      branchName: receivable.branch_name || "Main Clinic",
      originalReference: receivable.original_reference,
      description: receivable.description,
      originalAmount: Number(receivable.original_amount),
      previousPayments: Math.max(0, Number(record.paid_total) - amount),
      currentPayment: amount,
      totalPaid: Number(record.paid_total),
      remainingBalance: Number(record.remaining_balance),
      paymentMethod: input.paymentMethod,
      paymentDate: input.paymentDate || new Date().toISOString(),
      cashierName: staff.fullName,
    },
  };
}

export async function reverseReceivablePayment(input: { paymentId: string; reason: string }) {
  const staff = await requireARPermission("accounts_receivable.adjust");
  if (!PRIVILEGED_ROLES.has(staff.role)) return { error: "Only a manager or administrator may reverse a payment." };
  const reason = input.reason.trim();
  if (reason.length < 5) return { error: "Provide a clear reason for the reversal." };

  const supabase = createAdminClient();
  const { error } = await supabase.rpc("reverse_customer_receivable_payment", {
    p_payment_id: input.paymentId,
    p_reason: reason,
    p_approved_by: staff.id,
    p_approved_by_name: staff.fullName,
  });
  if (error) return { error: error.message };

  revalidatePath("/admin/accounts-receivable");
  revalidatePath("/admin/transactions");
  revalidatePath("/admin/reports/financials");
  return { success: true };
}

export async function adjustReceivable(input: {
  receivableId: string;
  amount: number;
  reason: string;
}) {
  const staff = await requireARPermission("accounts_receivable.adjust");
  if (!PRIVILEGED_ROLES.has(staff.role)) return { error: "Only a manager or administrator may adjust a receivable." };
  const amount = Number(input.amount);
  const reason = input.reason.trim();
  if (!Number.isFinite(amount) || amount === 0) return { error: "Enter a non-zero adjustment amount." };
  if (reason.length < 5) return { error: "Provide a clear adjustment reason." };

  const supabase = createAdminClient();
  const { data: receivable, error: loadError } = await supabase
    .from("customer_receivable_balances")
    .select("*")
    .eq("id", input.receivableId)
    .maybeSingle();
  if (loadError) return { error: loadError.message };
  if (!receivable || receivable.state !== "open") return { error: "Receivable is unavailable." };
  try {
    assertBranchAccess(staff, receivable.branch_id);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Branch access denied." };
  }
  if (Number(receivable.outstanding_balance) + amount < 0) {
    return { error: "An adjustment cannot reduce the balance below zero." };
  }

  const { error } = await supabase.rpc("adjust_customer_receivable", {
    p_receivable_id: receivable.id,
    p_amount: amount,
    p_reason: reason,
    p_created_by: staff.id,
    p_approved_by_name: staff.fullName,
  });
  if (error) return { error: error.message };

  revalidatePath("/admin/accounts-receivable");
  revalidatePath("/admin/reports/financials");
  revalidatePath("/admin/reports/sales");
  revalidatePath("/admin/transactions");
  revalidatePath("/admin/packages");
  return { success: true };
}

export async function getFinancialReconciliationAction(branchId?: string | null) {
  const { runFinancialReconciliation } = await import("@/lib/reports/financial-reconciliation");
  const { requireStaff } = await import("@/lib/auth");
  const staff = await requireStaff();
  const effectiveBranch =
    staff.role === "super_admin" || staff.role === "admin"
      ? branchId || "all"
      : staff.branchId || branchId || "all";
  return runFinancialReconciliation(effectiveBranch);
}
