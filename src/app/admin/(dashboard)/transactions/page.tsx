import { requireStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { TransactionsClient } from "./TransactionsClient";
import { parsePaymentPlanFromNotes } from "@/lib/packages/payment-helpers";

export default async function TransactionsPage() {
  await requireStaff();
  const supabase = await createClient();

  // Fetch retail sales, appointments with handler & treatments, and active staff
  const [{ data: sales }, { data: appointments }, { data: staffList }, { data: receivables }, { data: packages }] = await Promise.all([
    supabase
      .from("pos_sales")
      .select("*, customers(first_name, last_name), pos_sale_items(quantity, inventory_items(name))")
      .order("created_at", { ascending: false })
      .limit(100),
    supabase
      .from("appointments")
      .select("*, customers(first_name, last_name), treatments(name), staff:handled_by(id, full_name)")
      .in("payment_status", ["paid", "partially_paid", "voided", "refunded"])
      .order("appointment_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(100),
    supabase
      .from("staff")
      .select("id, full_name, branch_id, roles(name)")
      .eq("is_active", true)
      .order("full_name"),
    supabase
      .from("customer_receivable_balances")
      .select("id, appointment_id, payment_status, original_amount, total_paid, outstanding_balance")
      .order("created_at", { ascending: false }),
    supabase
      .from("customer_packages")
      .select("id, customer_id, package_name, price_paid, start_date, notes, created_at, status, customers(first_name, last_name)")
      .neq("status", "cancelled")
      .order("created_at", { ascending: false })
      .limit(100),
  ]);

  const apptCustomerDates = new Set(
    (appointments ?? []).map((a: any) => `${a.customer_id}|${a.appointment_date}`)
  );

  const packageTransactions = (packages ?? [])
    .filter((pkg: any) => {
      if (String(pkg.notes || "").includes("[LinkedTx:")) return false;
      const pkgDate = pkg.start_date || String(pkg.created_at || "").slice(0, 10);
      if (pkgDate < "2026-12-01") return false;
      if (apptCustomerDates.has(`${pkg.customer_id}|${pkgDate}`)) return false;
      return true;
    })
    .map((pkg: any) => {
      const plan = parsePaymentPlanFromNotes(pkg.notes, pkg.id, Number(pkg.price_paid || 0), pkg.created_at);
      const handlerMatch = String(pkg.notes || "").match(/\[HandledBy:([^\]]+)\]/i);
      const handlerId = handlerMatch ? handlerMatch[1].trim() : null;
      const handlerObj = handlerId ? (staffList ?? []).find((s: any) => s.id === handlerId) || null : null;
      return {
        id: `pkg-${pkg.id}`,
        reference_number: plan.reference_number,
        appointment_date: pkg.start_date || String(pkg.created_at || "").slice(0, 10),
        appointment_time: "00:00:00",
        amount_due: plan.total_price,
        amount_paid: plan.total_paid,
        payment_status:
          plan.payment_status === "FULLY PAID"
            ? "paid"
            : plan.payment_status === "PARTIALLY PAID"
            ? "partially_paid"
            : "pending",
        payment_method: plan.payments?.[0]?.payment_method || "cash",
        customers: pkg.customers,
        treatments: { name: pkg.package_name },
        handled_by: handlerId,
        staff: handlerObj ? { id: handlerObj.id, full_name: handlerObj.full_name } : null,
        notes: pkg.notes,
        created_at: pkg.created_at,
        packagePlan: {
          total_paid: plan.total_paid,
          total_price: plan.total_price,
          remaining_balance: Math.max(0, plan.total_price - plan.total_paid),
          payment_status: plan.payment_status,
        },
      };
    });

  const combinedAppointments = [...(appointments || []), ...packageTransactions].sort((a: any, b: any) =>
    String(b.created_at || b.appointment_date || "").localeCompare(String(a.created_at || a.appointment_date || ""))
  );

  const formattedStaffList = (staffList ?? []).map((s: any) => {
    const rolesObj = s.roles;
    const roleName = Array.isArray(rolesObj) ? rolesObj[0]?.name : rolesObj?.name;
    return {
      id: s.id,
      full_name: s.full_name,
      branch_id: s.branch_id,
      role: roleName || "Staff",
    };
  });

  return (
    <TransactionsClient 
      sales={sales || []} 
      appointments={combinedAppointments} 
      staffList={formattedStaffList}
      receivables={receivables || []}
    />
  );
}
