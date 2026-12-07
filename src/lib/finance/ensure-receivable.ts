import { SupabaseClient } from "@supabase/supabase-js";

export interface EnsureReceivableInput {
  supabase: SupabaseClient;
  customerId: string;
  branchId: string | null;
  sourceType: "appointment" | "customer_package" | "pos_sale";
  appointmentId?: string | null;
  customerPackageId?: string | null;
  posSaleId?: string | null;
  originalReference: string;
  description: string;
  totalAmount: number;
  amountPaid: number;
  paymentMethod?: string;
  purchaseDate?: string;
  dueDate?: string | null;
  createdBy?: string | null;
  cashierName?: string | null;
}

/**
 * Automatically creates a customer_receivables record (and initial payment if any)
 * whenever totalAmount > amountPaid, with strict duplicate prevention.
 */
export async function ensureReceivableForRecord(input: EnsureReceivableInput) {
  const {
    supabase,
    customerId,
    branchId,
    sourceType,
    appointmentId = null,
    customerPackageId = null,
    posSaleId = null,
    originalReference,
    description,
    totalAmount,
    amountPaid,
    paymentMethod = "cash",
    purchaseDate = new Date().toISOString(),
    dueDate = null,
    createdBy = null,
    cashierName = "Cashier",
  } = input;

  if (totalAmount - amountPaid <= 0.01) {
    return { created: false, reason: "fully_paid" };
  }

  // Duplicate prevention: check if receivable already exists for this source
  let existingQuery = supabase.from("customer_receivables").select("id");
  if (appointmentId) {
    existingQuery = existingQuery.eq("appointment_id", appointmentId);
  } else if (customerPackageId) {
    existingQuery = existingQuery.eq("customer_package_id", customerPackageId);
  } else if (posSaleId) {
    existingQuery = existingQuery.eq("pos_sale_id", posSaleId);
  } else {
    existingQuery = existingQuery.eq("original_reference", originalReference);
  }

  const { data: existing } = await existingQuery.maybeSingle();
  if (existing?.id) {
    return { created: false, receivableId: existing.id, reason: "already_exists" };
  }

  const { data: createdRec, error: recErr } = await supabase
    .from("customer_receivables")
    .insert({
      customer_id: customerId,
      branch_id: branchId,
      source_type: sourceType,
      appointment_id: appointmentId,
      customer_package_id: customerPackageId,
      pos_sale_id: posSaleId,
      original_reference: originalReference,
      description,
      original_amount: totalAmount,
      purchase_date: purchaseDate,
      due_date: dueDate,
      state: "open",
      created_by: createdBy,
    })
    .select("id")
    .single();

  if (recErr || !createdRec) {
    console.error("ensureReceivableForRecord insert error:", recErr);
    return { created: false, error: recErr?.message };
  }

  if (amountPaid > 0) {
    const idempotencyKey = `initial-${sourceType}-${appointmentId || customerPackageId || posSaleId || createdRec.id}`;
    await supabase.from("customer_receivable_payments").insert({
      receivable_id: createdRec.id,
      payment_reference: `AR-INIT-${originalReference}`,
      idempotency_key: idempotencyKey,
      amount: amountPaid,
      payment_method: paymentMethod,
      payment_date: purchaseDate,
      branch_id: branchId,
      cashier_id: createdBy,
      cashier_name: cashierName || "Cashier",
      receipt_type: "INITIAL PAYMENT",
      notes: "Initial partial payment",
    });
  }

  return { created: true, receivableId: createdRec.id };
}
