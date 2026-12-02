"use client";

import { useState, useTransition } from "react";
import { X, CreditCard, Loader2, Printer, CheckCircle2 } from "lucide-react";
import { collectPackagePayment } from "./actions";
import toast from "react-hot-toast";

export interface CollectPaymentTarget {
  id: string;
  reference_number: string;
  package_name: string;
  customer_name: string;
  total_price: number;
  total_paid: number;
  remaining_balance: number;
  payment_status: string;
}

export function CollectPaymentModal({
  target,
  onClose,
  onSuccess,
}: {
  target: CollectPaymentTarget;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [amount, setAmount] = useState(String(target.remaining_balance));
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [paymentReference, setPaymentReference] = useState("");
  const [notes, setNotes] = useState("");
  const [idempotencyKey] = useState(() => globalThis.crypto.randomUUID());
  const [isPending, startTransition] = useTransition();
  const [receipt, setReceipt] = useState<{
    packageReference: string;
    paymentReference: string;
    packageName: string;
    customerName: string;
    customerPhone: string;
    totalPackagePrice: number;
    amountPaidNow: number;
    totalPaymentsReceived: number;
    remainingBalance: number;
    paymentStatus: string;
    paymentMethod: string;
    cashierName: string;
    paidAt: string;
  } | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const numAmount = Number(amount) || 0;
    if (numAmount <= 0) {
      toast.error("Please enter a valid payment amount.");
      return;
    }
    if (numAmount > target.remaining_balance) {
      toast.error(`Amount cannot exceed remaining balance (₱${target.remaining_balance.toLocaleString()}).`);
      return;
    }

    startTransition(async () => {
      const res = await collectPackagePayment({
        packageId: target.id,
        amount: numAmount,
        paymentMethod,
        paymentReference: paymentReference.trim() || undefined,
        notes: notes.trim() || undefined,
        idempotencyKey,
      });

      if (res?.error) {
        toast.error(res.error);
      } else if (res?.receipt) {
        toast.success("Payment collected successfully!");
        setReceipt(res.receipt);
        onSuccess();
      }
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 backdrop-blur-xs p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-line overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-line bg-pale/40">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <CreditCard size={16} />
            </div>
            <div>
              <h3 className="font-bold text-ink text-sm">
                {receipt ? "Payment Receipt" : "Collect Additional Payment"}
              </h3>
              <p className="text-[11px] text-ink-soft">{target.reference_number} • {target.customer_name}</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-ink-soft hover:bg-pale">
            <X size={16} />
          </button>
        </div>

        {receipt ? (
          <div className="p-5 space-y-4">
            <div className="flex items-center gap-2 text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-xs font-semibold">
              <CheckCircle2 size={16} />
              Payment recorded! Separate receipt generated.
            </div>
            <div className="border border-dashed border-line rounded-xl p-4 space-y-2 text-xs font-mono bg-pale/20">
              <div className="text-center font-bold text-sm text-ink">CINDYRELLA DRIP</div>
              <div className="text-center text-[10px] text-ink-soft pb-2 border-b border-line">
                OFFICIAL PACKAGE PAYMENT RECEIPT
              </div>
              <div className="flex justify-between"><span>Payment Ref:</span><span className="font-bold">{receipt.paymentReference}</span></div>
              <div className="flex justify-between"><span>Package Ref:</span><span className="font-bold">{receipt.packageReference}</span></div>
              <div className="flex justify-between"><span>Customer:</span><span>{receipt.customerName}</span></div>
              <div className="flex justify-between"><span>Package:</span><span>{receipt.packageName}</span></div>
              <div className="flex justify-between"><span>Method:</span><span className="uppercase">{receipt.paymentMethod}</span></div>
              <div className="flex justify-between"><span>Cashier:</span><span>{receipt.cashierName}</span></div>
              <div className="border-t border-line pt-2 mt-2 space-y-1">
                <div className="flex justify-between"><span>Total Package Price:</span><span>₱{receipt.totalPackagePrice.toLocaleString()}</span></div>
                <div className="flex justify-between font-bold text-emerald-700"><span>Paid This Time:</span><span>₱{receipt.amountPaidNow.toLocaleString()}</span></div>
                <div className="flex justify-between"><span>Total Paid to Date:</span><span>₱{receipt.totalPaymentsReceived.toLocaleString()}</span></div>
                <div className="flex justify-between font-bold text-amber-700"><span>Remaining Balance:</span><span>₱{receipt.remainingBalance.toLocaleString()}</span></div>
                <div className="flex justify-between pt-1"><span>Status:</span><span className="font-bold">{receipt.paymentStatus}</span></div>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl border border-line text-xs font-semibold text-ink hover:bg-pale"
              >
                <Printer size={14} /> Print Receipt
              </button>
              <button
                type="button"
                onClick={onClose}
                className="flex-1 px-4 py-2 rounded-xl bg-royal text-white text-xs font-semibold hover:bg-royal/90"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            <div className="rounded-xl bg-pale/50 border border-line p-3 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-ink-soft">Package:</span>
                <span className="font-semibold text-ink">{target.package_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink-soft">Total Price:</span>
                <span>₱{target.total_price.toLocaleString()}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink-soft">Total Paid:</span>
                <span className="text-emerald-700 font-semibold">₱{target.total_paid.toLocaleString()}</span>
              </div>
              <div className="flex justify-between pt-1 border-t border-line/60">
                <span className="text-ink-soft font-semibold">Outstanding Balance:</span>
                <span className="text-amber-700 font-bold">₱{target.remaining_balance.toLocaleString()}</span>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-ink-soft mb-1">Additional Payment Amount (₱)</label>
              <input
                type="number"
                min={0.01}
                max={target.remaining_balance}
                step="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full bg-white border border-line rounded-lg px-3 py-2 text-sm font-bold text-ink focus:outline-none focus:ring-2 focus:ring-royal/30"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-ink-soft mb-1">Payment Method</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="w-full bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink"
                >
                  <option value="cash">Cash</option>
                  <option value="gcash">GCash</option>
                  <option value="maya">Maya / E-Wallet</option>
                  <option value="credit_card">Credit / Debit Card</option>
                  <option value="bank_transfer">Bank Transfer</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-ink-soft mb-1">Ref # (Optional)</label>
                <input
                  type="text"
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                  placeholder="GCash / Bank Ref"
                  className="w-full bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-ink-soft mb-1">Notes (Optional)</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. 2nd installment"
                className="w-full bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 px-4 py-2 rounded-xl border border-line text-xs font-semibold text-ink-soft hover:bg-pale"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50"
              >
                {isPending && <Loader2 size={14} className="animate-spin" />}
                Collect Payment
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
