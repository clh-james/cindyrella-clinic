import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

type ReceivableSource = "appointment" | "customer_package" | "pos_sale";

export async function createReceivableForSource(input: {
  sourceType: ReceivableSource;
  sourceId: string;
  createdBy: string;
  description?: string;
  dueDate?: string | null;
}) {
  const supabase = createAdminClient();
  const { data, error } = await supabase.rpc("create_customer_receivable", {
    p_source_type: input.sourceType,
    p_appointment_id: input.sourceType === "appointment" ? input.sourceId : null,
    p_customer_package_id: input.sourceType === "customer_package" ? input.sourceId : null,
    p_pos_sale_id: input.sourceType === "pos_sale" ? input.sourceId : null,
    p_original_amount: null,
    p_description: input.description || null,
    p_due_date: input.dueDate || null,
    p_created_by: input.createdBy,
  });

  if (error) throw new Error(`Failed to create A/R record: ${error.message}`);
  if (typeof data !== "string") throw new Error("A/R record creation returned an invalid ID.");
  return data;
}

export async function recordInitialReceivablePayment(input: {
  receivableId: string;
  amount: number;
  paymentMethod: string;
  paymentDate?: string;
  cashierId: string;
  cashierName: string;
  idempotencyKey: string;
}) {
  if (input.amount <= 0) return null;

  const paymentMethod = input.paymentMethod.toLowerCase();
  const safeMethod =
    paymentMethod === "maya" ? "gcash" :
    paymentMethod === "credit_card" ? "card" :
    paymentMethod === "gcash" || paymentMethod === "bank_transfer" || paymentMethod === "card"
      ? paymentMethod
      : "cash";

  const supabase = createAdminClient();
  const { data, error } = await supabase.rpc("record_customer_receivable_payment", {
    p_receivable_id: input.receivableId,
    p_amount: input.amount,
    p_payment_method: safeMethod,
    p_payment_date: input.paymentDate || new Date().toISOString(),
    p_cashier_id: input.cashierId,
    p_cashier_name: input.cashierName,
    p_idempotency_key: input.idempotencyKey,
    p_notes: "Initial payment recorded at POS checkout.",
  });

  if (error) throw new Error(`Failed to record initial A/R payment: ${error.message}`);
  return data;
}
