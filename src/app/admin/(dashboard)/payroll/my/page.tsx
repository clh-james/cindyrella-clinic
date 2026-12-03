import { requireStaff } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { MyPayrollClient } from "./MyPayrollClient";

export const metadata = {
  title: "My Payroll & Payslips — Cindyrella",
  description: "Personal payslip history, commission earnings, and payroll profile.",
};

export default async function MyPayrollPage() {
  const staff = await requireStaff();
  const supabase = createAdminClient();

  const [{ data: comp }, { data: branch }, { data: payslips }, { data: commissions }] =
    await Promise.all([
      supabase
        .from("employee_compensation")
        .select("*")
        .eq("employee_id", staff.id)
        .maybeSingle(),
      staff.branchId
        ? supabase.from("branches").select("name").eq("id", staff.branchId).maybeSingle()
        : Promise.resolve({ data: null }),
      supabase
        .from("payroll_items")
        .select(
          "id, payroll_run_id, days_worked, basic_pay, overtime_pay, commission_pay, allowances, bonuses, gross_pay, total_deductions, net_pay, earnings_breakdown, deductions_breakdown, payment_status, created_at, payroll_runs(run_number, period_start, period_end, pay_date, status)"
        )
        .eq("employee_id", staff.id)
        .order("created_at", { ascending: false })
        .limit(50),
      supabase
        .from("commission_records")
        .select(
          "id, reference_number, item_name, base_amount, commission_rate, commission_amount, date_earned, status"
        )
        .eq("employee_id", staff.id)
        .order("date_earned", { ascending: false })
        .limit(100),
    ]);

  return (
    <MyPayrollClient
      staff={{
        id: staff.id,
        fullName: staff.fullName,
        role: staff.role,
        branchName: branch?.name || "Main Clinic",
      }}
      compensation={comp || null}
      payslips={(payslips || []) as unknown as Parameters<typeof MyPayrollClient>[0]["payslips"]}
      commissions={commissions || []}
    />
  );
}
