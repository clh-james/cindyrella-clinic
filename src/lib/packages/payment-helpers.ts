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

function extractPaymentPlan(notes: string): PackagePaymentPlanMeta | null {
  const marker = "[PaymentPlan:";
  const start = notes.lastIndexOf(marker);
  if (start < 0) return null;

  const jsonStart = start + marker.length;
  if (notes[jsonStart] !== "{") return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = jsonStart; i < notes.length; i++) {
    const char = notes[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
    } else if (char === "{") {
      depth++;
    } else if (char === "}") {
      depth--;
      if (depth === 0) {
        if (notes[i + 1] === "]") {
          try {
            return JSON.parse(notes.slice(jsonStart, i + 1)) as PackagePaymentPlanMeta;
          } catch {
            return null;
          }
        }
        return null;
      }
    }
  }

  return null;
}

function removePaymentPlanTags(notes: string): string {
  const marker = "[PaymentPlan:";
  let result = notes;

  while (true) {
    const start = result.lastIndexOf(marker);
    if (start < 0) return result.replace(/^\n+|\n+$/g, "").trim();

    const jsonStart = start + marker.length;
    if (result[jsonStart] !== "{") {
      result = result.slice(0, start);
      continue;
    }

    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;

    for (let i = jsonStart; i < result.length; i++) {
      const char = result[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (char === "\\") {
          escaped = true;
        } else if (char === '"') {
          inString = false;
        }
        continue;
      }

      if (char === '"') {
        inString = true;
      } else if (char === "{") {
        depth++;
      } else if (char === "}") {
        depth--;
        if (depth === 0) {
          if (result[i + 1] === "]") end = i + 2;
          break;
        }
      }
    }

    if (end < 0) {
      result = result.slice(0, start);
    } else {
      result = `${result.slice(0, start)}${result.slice(end)}`;
    }
  }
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
    const parsed = extractPaymentPlan(notes);
    if (parsed) {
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
  const cleanNotes = removePaymentPlanTags(notes || "");
  const tag = `[PaymentPlan:${JSON.stringify(plan)}]`;
  return cleanNotes ? `${cleanNotes}\n${tag}` : tag;
}
