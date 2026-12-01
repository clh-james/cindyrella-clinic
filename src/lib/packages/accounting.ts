import { parsePaymentPlanFromNotes } from "./payment-helpers";

export interface PackageAccountingSummary {
  totalPackageSales: number;
  actualCashCollections: number;
  accountsReceivable: number;
  outstandingPackageBalances: number;
  dailyDownPayments: number;
  subsequentPayments: number;
  fullyPaidPackages: number;
  partiallyPaidPackages: number;
  unpaidPackages: number;
}

export function computePackageAccountingSummary(
  packages: Array<{
    id: string;
    price_paid: number | null;
    notes: string | null;
    created_at?: string;
  }>,
  targetDate?: string // YYYY-MM-DD for daily down/subsequent payments
): PackageAccountingSummary {
  const todayStr = targetDate || new Date().toISOString().slice(0, 10);

  let totalPackageSales = 0;
  let actualCashCollections = 0;
  let accountsReceivable = 0;
  let dailyDownPayments = 0;
  let subsequentPayments = 0;
  let fullyPaidPackages = 0;
  let partiallyPaidPackages = 0;
  let unpaidPackages = 0;

  for (const pkg of packages) {
    const plan = parsePaymentPlanFromNotes(
      pkg.notes,
      pkg.id,
      Number(pkg.price_paid || 0),
      pkg.created_at
    );

    totalPackageSales += plan.total_price;
    actualCashCollections += plan.total_paid;
    accountsReceivable += plan.remaining_balance;

    if (plan.payment_status === "FULLY PAID") fullyPaidPackages += 1;
    else if (plan.payment_status === "PARTIALLY PAID") partiallyPaidPackages += 1;
    else unpaidPackages += 1;

    for (const p of plan.payments) {
      if (p.status !== "completed") continue;
      const pDate = (p.created_at || "").slice(0, 10);
      if (p.payment_type === "down_payment" && pDate === todayStr) {
        dailyDownPayments += Number(p.amount || 0);
      } else if (p.payment_type === "subsequent_payment") {
        subsequentPayments += Number(p.amount || 0);
      }
    }
  }

  return {
    totalPackageSales: Math.round(totalPackageSales * 100) / 100,
    actualCashCollections: Math.round(actualCashCollections * 100) / 100,
    accountsReceivable: Math.round(accountsReceivable * 100) / 100,
    outstandingPackageBalances: Math.round(accountsReceivable * 100) / 100,
    dailyDownPayments: Math.round(dailyDownPayments * 100) / 100,
    subsequentPayments: Math.round(subsequentPayments * 100) / 100,
    fullyPaidPackages,
    partiallyPaidPackages,
    unpaidPackages,
  };
}
