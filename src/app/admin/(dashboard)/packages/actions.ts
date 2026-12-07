"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { requireStaff } from "@/lib/auth";
import { hasServerPermission } from "@/lib/rbac";
import { revalidatePath } from "next/cache";
import {
  computePackagePaymentStatus,
  generatePackageReference,
  parsePaymentPlanFromNotes,
  upsertPaymentPlanInNotes,
  type PackagePaymentRecord,
} from "@/lib/packages/payment-helpers";

export async function sellCustomerPackage(data: {
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  treatmentId?: string;
  packageName: string;
  branchId?: string;
  totalSessions: number;
  pricePaid: number;
  totalPrice?: number;
  paymentMode?: "full" | "partial";
  paymentMethod?: string;
  paymentReference?: string;
  expiryMonths?: number;
  notes?: string;
}) {
  const staff = await requireStaff();
  const canCreate = await hasServerPermission("packages.create");
  if (!canCreate && staff.role !== "super_admin" && staff.role !== "admin" && staff.role !== "manager" && staff.role !== "cashier") {
    return { error: "Forbidden: You do not have permission to sell or assign packages." };
  }

  const supabase = createAdminClient();

  // 1. Resolve customer
  let resolvedCustomerId = data.customerId;
  if (!resolvedCustomerId && data.customerPhone) {
    const { data: existingCust } = await supabase
      .from("customers")
      .select("id")
      .eq("phone", data.customerPhone)
      .maybeSingle();

    if (existingCust) {
      resolvedCustomerId = existingCust.id;
    } else if (data.customerName) {
      const parts = data.customerName.trim().split(" ");
      const firstName = parts[0] || "Customer";
      const lastName = parts.slice(1).join(" ") || "";
      const { data: newCust, error: newCustErr } = await supabase
        .from("customers")
        .insert({
          first_name: firstName,
          last_name: lastName,
          phone: data.customerPhone,
          email: `pkg-${Date.now()}@cindyrellaclinic.com`,
          client_classification: "walk-in"
        })
        .select("id")
        .single();

      if (newCustErr || !newCust) {
        return { error: "Failed to create customer record for this package." };
      }
      resolvedCustomerId = newCust.id;
    }
  }

  if (!resolvedCustomerId) {
    return { error: "Please select an existing customer or enter their name and phone number." };
  }

  // 2. Compute expiry date (default 12 months)
  const months = Number(data.expiryMonths) || 12;
  const expiryDate = new Date();
  expiryDate.setMonth(expiryDate.getMonth() + months);
  const expiryDateStr = expiryDate.toISOString().slice(0, 10);
  const startDateStr = new Date().toISOString().slice(0, 10);

  const totalSessions = Math.max(1, Number(data.totalSessions) || 6);
  const totalPackagePrice = Math.max(0, Number(data.totalPrice ?? data.pricePaid) || 0);
  const initialAmountPaid = Math.min(
    totalPackagePrice,
    Math.max(0, Number(data.pricePaid) || 0)
  );
  const { remainingBalance, paymentStatus } = computePackagePaymentStatus(
    totalPackagePrice,
    initialAmountPaid
  );

  const packageRef = generatePackageReference("PKG");
  const paymentRef = generatePackageReference("PAY");
  const nowIso = new Date().toISOString();
  const initialPaymentRecord: PackagePaymentRecord[] =
    initialAmountPaid > 0
      ? [
          {
            id: crypto.randomUUID(),
            reference_number: paymentRef,
            amount: initialAmountPaid,
            payment_method: data.paymentMethod || "cash",
            payment_reference: data.paymentReference || null,
            payment_type:
              initialAmountPaid >= totalPackagePrice ? "full_payment" : "down_payment",
            cashier_id: staff.id,
            cashier_name: staff.fullName,
            status: "completed",
            notes: data.notes || null,
            created_at: nowIso,
          },
        ]
      : [];

  const baseNotes = data.notes ? `[Notes: ${data.notes}]` : null;
  const notesWithPlan = upsertPaymentPlanInNotes(baseNotes, {
    reference_number: packageRef,
    total_price: totalPackagePrice,
    total_paid: initialAmountPaid,
    remaining_balance: remainingBalance,
    payment_status: paymentStatus,
    payments: initialPaymentRecord,
  });

  // 3. Insert customer package
  const { data: pkg, error: pkgError } = await supabase
    .from("customer_packages")
    .insert({
      customer_id: resolvedCustomerId,
      package_name: data.packageName,
      treatment_id: data.treatmentId || null,
      branch_id: data.branchId || staff.branchId || null,
      total_sessions: totalSessions,
      sessions_remaining: totalSessions,
      price_paid: initialAmountPaid,
      start_date: startDateStr,
      expiry_date: expiryDateStr,
      status: "active",
      notes: notesWithPlan,
    })
    .select("id")
    .single();

  if (pkgError || !pkg) {
    console.error("Failed to sell package:", pkgError);
    return { error: pkgError?.message || "Failed to create customer package." };
  }

  // 4. Log in client audit logs
  try {
    await supabase.from("client_audit_logs").insert({
      customer_id: resolvedCustomerId,
      actor_id: staff.id,
      action: "PACKAGE_PURCHASED",
      export_type: "CREATE",
      branch_id: data.branchId || staff.branchId || null,
      metadata: {
        actor: staff.fullName,
        package_name: data.packageName,
        total_sessions: totalSessions,
        price_paid: data.pricePaid,
        payment_method: data.paymentMethod || "cash",
      },
    });
  } catch (logErr) {
    console.error("Failed to log package purchase:", logErr);
  }

  revalidatePath("/admin/packages");
  revalidatePath("/admin/customers");
  return { success: true, packageId: pkg.id };
}

export async function redeemPackageSession(data: {
  packageId: string;
  staffId?: string;
  notes?: string;
  branchId?: string;
}) {
  const staff = await requireStaff();
  const canRedeem = await hasServerPermission("packages.redeem");
  if (!canRedeem && staff.role !== "super_admin" && staff.role !== "admin" && staff.role !== "manager" && staff.role !== "staff" && staff.role !== "cashier") {
    return { error: "Forbidden: You do not have permission to redeem package sessions." };
  }

  const supabase = createAdminClient();

  // 1. Fetch current package state
  const { data: pkg, error: fetchErr } = await supabase
    .from("customer_packages")
    .select("*, customer:customer_id(first_name, last_name, phone)")
    .eq("id", data.packageId)
    .single();

  if (fetchErr || !pkg) {
    return { error: "Customer package not found." };
  }

  if (pkg.status !== "active") {
    return { error: `This package is currently ${pkg.status} and cannot be redeemed.` };
  }

  if (pkg.sessions_remaining <= 0) {
    return { error: "This package has no remaining sessions." };
  }

  // Check expiration
  if (pkg.expiry_date && new Date(pkg.expiry_date) < new Date()) {
    await supabase.from("customer_packages").update({ status: "expired" }).eq("id", pkg.id);
    return { error: "This package has already expired." };
  }

  // 2. Calculate new remaining sessions
  const newRemaining = pkg.sessions_remaining - 1;
  const sessionNum = pkg.total_sessions - newRemaining;
  const newStatus = newRemaining === 0 ? "fully_redeemed" : "active";

  // Fetch attending staff name
  let handlerName = staff.fullName;
  if (data.staffId && data.staffId !== staff.id) {
    const { data: handler } = await supabase
      .from("staff")
      .select("full_name")
      .eq("id", data.staffId)
      .maybeSingle();
    if (handler) handlerName = handler.full_name;
  }

  const redemptionDateStr = new Date().toLocaleDateString("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });

  const redemptionEntry = `[Session ${sessionNum}/${pkg.total_sessions} redeemed on ${redemptionDateStr} by ${handlerName}${data.notes ? `: ${data.notes}` : ""}]`;
  const existingNotes = pkg.notes || "";
  const updatedNotes = existingNotes ? `${existingNotes}\n${redemptionEntry}` : redemptionEntry;

  // 3. Update customer package
  const { error: updateErr } = await supabase
    .from("customer_packages")
    .update({
      sessions_remaining: newRemaining,
      status: newStatus,
      notes: updatedNotes,
      updated_at: new Date().toISOString()
    })
    .eq("id", pkg.id);

  if (updateErr) {
    return { error: updateErr.message };
  }

  // 4. Log in client audit logs
  try {
    await supabase.from("client_audit_logs").insert({
      customer_id: pkg.customer_id,
      actor_id: staff.id,
      action: "PACKAGE_SESSION_REDEEMED",
      export_type: "UPDATE",
      branch_id: data.branchId || pkg.branch_id || staff.branchId || null,
      metadata: {
        actor: staff.fullName,
        handler: handlerName,
        package_name: pkg.package_name,
        session_number: sessionNum,
        total_sessions: pkg.total_sessions,
        remaining_sessions: newRemaining,
        notes: data.notes || null,
      },
    });
  } catch (logErr) {
    console.error("Failed to log package redemption:", logErr);
  }

  // 5. Try inserting into package_redemptions if table exists
  try {
    await supabase.from("package_redemptions").insert({
      customer_package_id: pkg.id,
      session_number: sessionNum,
      branch_id: data.branchId || pkg.branch_id || staff.branchId || null,
      performed_by: data.staffId || staff.id,
      notes: data.notes || null,
    });
  } catch {
    // Graceful fallback if migration 0048 not yet executed in remote DB
  }

  // 6. Automated Consumables / Back-Bar Inventory Auto-Deduction
  let deductedConsumables: { itemName: string; quantity: number; unit: string }[] = [];
  try {
    const { deductPackageSessionInventory } = await import("@/lib/inventory/deduction");
    const deductionResult = await deductPackageSessionInventory(
      pkg.id,
      sessionNum,
      data.staffId || staff.id,
      data.branchId || pkg.branch_id || staff.branchId || undefined,
      data.notes || undefined
    );
    if (deductionResult.success && deductionResult.deductedItems) {
      deductedConsumables = deductionResult.deductedItems.map((i) => ({
        itemName: i.itemName,
        quantity: i.quantity,
        unit: i.unit,
      }));
    }
  } catch (deductErr) {
    console.error("Auto inventory deduction failed on package redemption:", deductErr);
  }

  revalidatePath("/admin/packages");
  revalidatePath("/admin/customers");
  revalidatePath("/admin/inventory");
  return { 
    success: true, 
    sessionNumber: sessionNum, 
    remainingSessions: newRemaining, 
    status: newStatus,
    deductedItems: deductedConsumables,
  };
}

export async function updatePackageStatus(data: {
  packageId: string;
  status: "active" | "fully_redeemed" | "expired" | "cancelled";
  extensionMonths?: number;
  notes?: string;
}) {
  const staff = await requireStaff();
  if (staff.role !== "super_admin" && staff.role !== "admin" && staff.role !== "manager") {
    return { error: "Forbidden: Only management can modify package status." };
  }

  const supabase = createAdminClient();

  const updates: Record<string, unknown> = {
    status: data.status,
    updated_at: new Date().toISOString()
  };

  if (data.extensionMonths && data.extensionMonths > 0) {
    const { data: pkg } = await supabase
      .from("customer_packages")
      .select("expiry_date")
      .eq("id", data.packageId)
      .single();

    const currentExpiry = pkg?.expiry_date ? new Date(pkg.expiry_date) : new Date();
    currentExpiry.setMonth(currentExpiry.getMonth() + data.extensionMonths);
    updates.expiry_date = currentExpiry.toISOString().slice(0, 10);
  }

  if (data.notes) {
    const { data: pkg } = await supabase
      .from("customer_packages")
      .select("notes")
      .eq("id", data.packageId)
      .single();
    updates.notes = pkg?.notes ? `${pkg.notes}\n[Admin note: ${data.notes}]` : `[Admin note: ${data.notes}]`;
  }

  const { error } = await supabase
    .from("customer_packages")
    .update(updates)
    .eq("id", data.packageId);

  if (error) return { error: error.message };

  revalidatePath("/admin/packages");
  return { success: true };
}

export async function editCustomerPackage(data: {
  packageId: string;
  packageName?: string;
  totalSessions?: number;
  sessionsRemaining?: number;
  pricePaid?: number;
  expiryDate?: string | null;
  status?: "active" | "fully_redeemed" | "expired" | "cancelled";
  notes?: string;
}) {
  const staff = await requireStaff();
  const canEdit = await hasServerPermission("packages.edit");
  if (
    !canEdit &&
    staff.role !== "super_admin" &&
    staff.role !== "admin" &&
    staff.role !== "manager"
  ) {
    return { error: "Forbidden: You do not have permission to edit customer packages." };
  }

  const supabase = createAdminClient();

  // 1. Fetch current package
  const { data: existing, error: fetchErr } = await supabase
    .from("customer_packages")
    .select("*, customer:customer_id(first_name, last_name, phone)")
    .eq("id", data.packageId)
    .single();

  if (fetchErr || !existing) {
    return { error: "Customer package not found." };
  }

  const totalSessions =
    data.totalSessions !== undefined
      ? Math.max(1, Number(data.totalSessions))
      : existing.total_sessions;

  const sessionsRemaining =
    data.sessionsRemaining !== undefined
      ? Math.max(0, Math.min(totalSessions, Number(data.sessionsRemaining)))
      : existing.sessions_remaining;

  let computedStatus = data.status || existing.status;
  if (data.sessionsRemaining !== undefined && !data.status) {
    if (sessionsRemaining === 0) {
      computedStatus = "fully_redeemed";
    } else if (existing.status === "fully_redeemed" && sessionsRemaining > 0) {
      computedStatus = "active";
    }
  }

  const updates: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (data.packageName !== undefined) updates.package_name = data.packageName.trim();
  if (data.totalSessions !== undefined) updates.total_sessions = totalSessions;
  if (data.sessionsRemaining !== undefined) updates.sessions_remaining = sessionsRemaining;
  if (data.pricePaid !== undefined) updates.price_paid = Math.max(0, Number(data.pricePaid));
  if (data.expiryDate !== undefined) updates.expiry_date = data.expiryDate || null;
  if (computedStatus) updates.status = computedStatus;
  if (data.notes !== undefined) updates.notes = data.notes;

  const { data: updated, error: updateErr } = await supabase
    .from("customer_packages")
    .update(updates)
    .eq("id", data.packageId)
    .select(`
      *,
      customer:customer_id(id, first_name, last_name, phone, email),
      treatment:treatment_id(id, name, session_price),
      branch:branch_id(id, name)
    `)
    .single();

  if (updateErr) {
    console.error("Failed to update customer package:", updateErr);
    return { error: updateErr.message || "Failed to update package." };
  }

  // Audit log
  try {
    await supabase.from("client_audit_logs").insert({
      customer_id: existing.customer_id,
      actor_id: staff.id,
      action: "PACKAGE_UPDATED",
      export_type: "UPDATE",
      branch_id: existing.branch_id || staff.branchId || null,
      metadata: {
        actor: staff.fullName,
        package_id: data.packageId,
        package_name: data.packageName || existing.package_name,
        changes: updates,
      },
    });
  } catch (logErr) {
    console.error("Failed to log package update audit:", logErr);
  }

  revalidatePath("/admin/packages");
  revalidatePath("/admin/customers");
  return { success: true, package: updated };
}

export async function deleteCustomerPackage(packageId: string) {
  const staff = await requireStaff();
  const canDelete = await hasServerPermission("packages.delete");
  if (
    !canDelete &&
    staff.role !== "super_admin" &&
    staff.role !== "admin" &&
    staff.role !== "manager"
  ) {
    return { error: "Forbidden: You do not have permission to delete customer packages." };
  }

  const supabase = createAdminClient();

  // Fetch package first for logging
  const { data: existing, error: fetchErr } = await supabase
    .from("customer_packages")
    .select("*, customer:customer_id(first_name, last_name)")
    .eq("id", packageId)
    .single();

  if (fetchErr || !existing) {
    return { error: "Customer package not found." };
  }

  // Unlink or clean up dependent records before deleting to avoid FK constraint errors
  await supabase.from("customer_receivables").update({ customer_package_id: null }).eq("customer_package_id", packageId);
  await supabase.from("package_redemptions").delete().eq("customer_package_id", packageId);

  const { error: deleteErr } = await supabase
    .from("customer_packages")
    .delete()
    .eq("id", packageId);

  if (deleteErr) {
    if (deleteErr.code === "23503") {
      // Referenced by immutable A/R ledger; soft-delete by marking cancelled
      const { error: cancelErr } = await supabase
        .from("customer_packages")
        .update({ status: "cancelled" })
        .eq("id", packageId);
      if (cancelErr) {
        console.error("Failed to cancel customer package:", cancelErr);
        return { error: cancelErr.message || "Failed to delete package." };
      }
    } else {
      console.error("Failed to delete customer package:", deleteErr);
      return { error: deleteErr.message || "Failed to delete package." };
    }
  }

  // Audit log
  try {
    await supabase.from("client_audit_logs").insert({
      customer_id: existing.customer_id,
      actor_id: staff.id,
      action: "PACKAGE_DELETED",
      export_type: "DELETE",
      branch_id: existing.branch_id || staff.branchId || null,
      metadata: {
        actor: staff.fullName,
        package_id: packageId,
        package_name: existing.package_name,
        price_paid: existing.price_paid,
        customer_name: `${existing.customer?.first_name || ""} ${existing.customer?.last_name || ""}`.trim(),
      },
    });
  } catch (logErr) {
    console.error("Failed to log package deletion audit:", logErr);
  }

  revalidatePath("/admin/packages");
  revalidatePath("/admin/customers");
  return { success: true };
}

export async function collectPackagePayment(input: {
  packageId: string;
  amount: number;
  paymentMethod: string;
  paymentReference?: string;
  notes?: string;
  idempotencyKey?: string;
}) {
  const staff = await requireStaff();
  const canCollect =
    (await hasServerPermission("pos.create_sale")) ||
    (await hasServerPermission("packages.create")) ||
    ["super_admin", "admin", "manager", "cashier"].includes(staff.role);

  if (!canCollect) {
    return { error: "Forbidden: You do not have permission to collect payments." };
  }

  const amount = Math.round((Number(input.amount) || 0) * 100) / 100;
  if (amount <= 0) {
    return { error: "Payment amount must be greater than zero." };
  }

  const supabase = createAdminClient();
  const { data: pkg, error: fetchErr } = await supabase
    .from("customer_packages")
    .select("id, customer_id, branch_id, package_name, price_paid, notes, created_at, customer:customers(first_name, last_name, phone)")
    .eq("id", input.packageId)
    .single();

  if (fetchErr || !pkg) {
    return { error: "Package record not found." };
  }

  // Branch-level RBAC check (unless super_admin/admin)
  if (
    !["super_admin", "admin"].includes(staff.role) &&
    (!staff.branchId || !pkg.branch_id || pkg.branch_id !== staff.branchId)
  ) {
    return { error: "Forbidden: You can only collect payments for your assigned branch." };
  }

  const plan = parsePaymentPlanFromNotes(
    pkg.notes,
    pkg.id,
    Number(pkg.price_paid || 0),
    pkg.created_at
  );

  if (plan.remaining_balance <= 0) {
    return { error: "This package is already FULLY PAID." };
  }

  if (amount > plan.remaining_balance) {
    return {
      error: `Overpayment prevented: amount (₱${amount.toLocaleString()}) exceeds remaining balance (₱${plan.remaining_balance.toLocaleString()}).`,
    };
  }

  const nowIso = new Date().toISOString();
  const paymentMethod = input.paymentMethod || "cash";
  const normalizedPaymentMethod = paymentMethod === "maya" ? "gcash" :
    paymentMethod === "credit_card" ? "card" : paymentMethod;
  const idempotencyKey = input.idempotencyKey || crypto.randomUUID();
  const { data: paymentResult, error: paymentError } = await supabase.rpc("record_customer_package_payment", {
    p_package_id: pkg.id,
    p_amount: amount,
    p_payment_method: normalizedPaymentMethod,
    p_payment_date: nowIso,
    p_cashier_id: staff.id,
    p_cashier_name: staff.fullName,
    p_idempotency_key: idempotencyKey,
    p_notes: [input.paymentReference ? `External reference: ${input.paymentReference}` : "", input.notes || ""].filter(Boolean).join(" · ") || null,
  });
  if (paymentError) return { error: paymentError.message || "Failed to record payment." };
  if (!paymentResult || typeof paymentResult !== "object" ||
    !("payment_reference" in paymentResult) || !("paid_total" in paymentResult) || !("remaining_balance" in paymentResult)) {
    return { error: "Payment was recorded but the receipt details could not be loaded." };
  }
  const paymentRef = String(paymentResult.payment_reference);
  const newTotalPaid = Number(paymentResult.paid_total);
  const remainingBalance = Number(paymentResult.remaining_balance);
  const { paymentStatus } = computePackagePaymentStatus(plan.total_price, newTotalPaid);

  // Audit log
  try {
    await supabase.from("client_audit_logs").insert({
      customer_id: pkg.customer_id,
      actor_id: staff.id,
      action: "PACKAGE_PAYMENT_COLLECTED",
      export_type: "UPDATE",
      branch_id: pkg.branch_id || staff.branchId || null,
      metadata: {
        actor: staff.fullName,
        package_id: pkg.id,
        package_reference: plan.reference_number,
        payment_reference: paymentRef,
        amount_paid_now: amount,
        total_paid: newTotalPaid,
        remaining_balance: remainingBalance,
        payment_status: paymentStatus,
        payment_method: paymentMethod,
      },
    });
  } catch (logErr) {
    console.error("Failed to log package payment:", logErr);
  }

  revalidatePath("/admin/packages");
  revalidatePath("/admin/customers");
  revalidatePath("/admin/reports/sales");

  const cust = pkg.customer as unknown as { first_name?: string; last_name?: string; phone?: string } | null;

  return {
    success: true,
    receipt: {
      packageId: pkg.id,
      packageReference: plan.reference_number,
      paymentReference: paymentRef,
      packageName: pkg.package_name,
      customerName: cust ? `${cust.first_name || ""} ${cust.last_name || ""}`.trim() : "Customer",
      customerPhone: cust?.phone || "",
      totalPackagePrice: plan.total_price,
      amountPaidNow: amount,
      totalPaymentsReceived: newTotalPaid,
      remainingBalance,
      paymentStatus,
      paymentMethod,
      cashierName: staff.fullName,
      paidAt: nowIso,
    },
  };
}

export async function voidOrRefundPackagePayment(input: {
  packageId: string;
  paymentId: string;
  action: "voided" | "refunded";
  reason: string;
}) {
  const staff = await requireStaff();
  if (!["super_admin", "admin", "manager"].includes(staff.role)) {
    return { error: "Forbidden: Only Manager or Admin can authorize voids or refunds." };
  }

  const supabase = createAdminClient();
  const { data: pkg, error: fetchErr } = await supabase
    .from("customer_packages")
    .select("id, customer_id, branch_id, package_name, price_paid, notes, created_at")
    .eq("id", input.packageId)
    .single();

  if (fetchErr || !pkg) {
    return { error: "Package record not found." };
  }

  const plan = parsePaymentPlanFromNotes(
    pkg.notes,
    pkg.id,
    Number(pkg.price_paid || 0),
    pkg.created_at
  );

  const target = plan.payments.find((p) => p.id === input.paymentId);
  if (!target) {
    return { error: "Payment record not found." };
  }
  if (target.status !== "completed") {
    return { error: `Payment is already ${target.status}.` };
  }

  // Preserve historical record, mark status as voided/refunded
  const updatedPayments = plan.payments.map((p) =>
    p.id === input.paymentId
      ? {
          ...p,
          status: input.action,
          notes: `${p.notes ? p.notes + " | " : ""}[${input.action.toUpperCase()} by ${staff.fullName}: ${input.reason}]`,
        }
      : p
  );

  const newTotalPaid = updatedPayments
    .filter((p) => p.status === "completed")
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);

  const { remainingBalance, paymentStatus } = computePackagePaymentStatus(
    plan.total_price,
    newTotalPaid
  );

  const updatedPlan = {
    ...plan,
    total_paid: newTotalPaid,
    remaining_balance: remainingBalance,
    payment_status: paymentStatus,
    payments: updatedPayments,
  };

  const updatedNotes = upsertPaymentPlanInNotes(pkg.notes, updatedPlan);

  const { error: updErr } = await supabase
    .from("customer_packages")
    .update({
      price_paid: newTotalPaid,
      notes: updatedNotes,
      updated_at: new Date().toISOString(),
    })
    .eq("id", pkg.id);

  if (updErr) {
    return { error: updErr.message || "Failed to update payment status." };
  }

  try {
    await supabase.from("client_audit_logs").insert({
      customer_id: pkg.customer_id,
      actor_id: staff.id,
      action: input.action === "refunded" ? "PACKAGE_PAYMENT_REFUNDED" : "PACKAGE_PAYMENT_VOIDED",
      export_type: "UPDATE",
      branch_id: pkg.branch_id || staff.branchId || null,
      metadata: {
        actor: staff.fullName,
        package_id: pkg.id,
        package_reference: plan.reference_number,
        payment_reference: target.reference_number,
        amount: target.amount,
        reason: input.reason,
        new_total_paid: newTotalPaid,
        remaining_balance: remainingBalance,
        payment_status: paymentStatus,
      },
    });
  } catch (logErr) {
    console.error("Failed to log void/refund:", logErr);
  }

  revalidatePath("/admin/packages");
  revalidatePath("/admin/customers");
  revalidatePath("/admin/reports/sales");
  return { success: true };
}
