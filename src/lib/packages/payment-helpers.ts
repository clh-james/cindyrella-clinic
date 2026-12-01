export type PackagePaymentStatus = "UNPAID" | "PARTIALLY PAID" | "FULLY PAID";

export interface PackagePaymentRecord {
  id: string;
  reference_number: string;
  amount: number;
  payment_method: string;
  payment_reference?: string | null;
  payment_type: "full_payment" | "down_payment" | "subsequent_payment" | "refund";
  cashier_id?: string | null;
  cashier_name?: string | null;
  status: "completed" | "voided" | "refunded";
  notes?: string | null;
  created_at: string;
}

export interface PackagePaymentPlanMeta {
  reference_number: string;
  total_price: number;
  total_paid: number;
  remaining_balance: number;
  payment_status: PackagePaymentStatus;
  payments: PackagePaymentRecord[];
}

export function computePackagePaymentStatus(
  totalPrice: number,
  totalPaid: number
): { remainingBalance: number; paymentStatus: PackagePaymentStatus } {
  const safeTotal = Math.max(0, Number(totalPrice) || 0);
  const safePaid = Math.max(0, Number(totalPaid) || 0);
  const remainingBalance = Math.max(0, Math.round((safeTotal - safePaid) * 100) / 100);

  let paymentStatus: PackagePaymentStatus = "FULLY PAID";
  if (safePaid <= 0 && safeTotal > 0) {
    paymentStatus = "UNPAID";
  } else if (safePaid < safeTotal) {
    paymentStatus = "PARTIALLY PAID";
  }

  return { remainingBalance, paymentStatus };
}

export function generatePackageReference(prefix: "PKG" | "PAY" = "PKG"): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `${prefix}-${code}`;
}

export function parsePaymentPlanFromNotes(
  notes: string | null | undefined,
  fallbackId: string,
  fallbackPricePaid: number,
  fallbackCreatedAt?: string
): PackagePaymentPlanMeta {
  if (notes) {
    const match = notes.match(/\[PaymentPlan:(\{[\s\S]*?\})\]/);
    if (match) {
      try {
        const parsed = JSON.parse(match[1]) as PackagePaymentPlanMeta;
        const { remainingBalance, paymentStatus } = computePackagePaymentStatus(
          parsed.total_price,
          parsed.total_paid
        );
        return {
          ...parsed,
          remaining_balance: remainingBalance,
          payment_status: paymentStatus,
          payments: Array.isArray(parsed.payments) ? parsed.payments : [],
        };
      } catch {
        // ignore malformed JSON
      }
    }
  }

  const safePaid = Math.max(0, Number(fallbackPricePaid) || 0);
  return {
    reference_number: `PKG-${fallbackId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
    total_price: safePaid,
    total_paid: safePaid,
    remaining_balance: 0,
    payment_status: safePaid > 0 ? "FULLY PAID" : "UNPAID",
    payments:
      safePaid > 0
        ? [
            {
              id: `legacy-${fallbackId}`,
              reference_number: `PAY-${fallbackId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
              amount: safePaid,
              payment_method: "cash",
              payment_type: "full_payment",
              status: "completed",
              created_at: fallbackCreatedAt || new Date().toISOString(),
            },
          ]
        : [],
  };
}

export function upsertPaymentPlanInNotes(
  notes: string | null | undefined,
  plan: PackagePaymentPlanMeta
): string {
  const cleanNotes = (notes || "").replace(/\n?\[PaymentPlan:\{[\s\S]*?\}\]/g, "").trim();
  const tag = `[PaymentPlan:${JSON.stringify(plan)}]`;
  return cleanNotes ? `${cleanNotes}\n${tag}` : tag;
}
