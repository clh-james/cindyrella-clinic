// ==============================================================================
// Cindyrella Aesthetic & Wellness / Clinic & Spa Management System
// Payroll Calculation Engine: Authoritative Server-side Computation
// Computes Gross, Statutory Deductions, Taxes, Overtime, Commissions, and Net Pay
// ==============================================================================

import {
  calculateSSS,
  calculatePhilHealth,
  calculatePagIbig,
  calculateWithholdingTax,
  calculateOvertimePay,
  OvertimeType,
} from "./philippine-tax";
import {
  EmployeeCompensation,
  AttendanceRecord,
  CommissionRecord,
  PayrollItem,
  EarningsDetail,
  DeductionsDetail,
  AttendanceSummary,
} from "@/app/admin/(dashboard)/payroll/types";

export interface CalculationOptions {
  payrollRunId: string;
  runNumber: string;
  periodStart: string;
  periodEnd: string;
  frequency: "semi_monthly" | "monthly" | "weekly" | "custom";
  contributionSchedule?: "split_50_50" | "first_cutoff_only" | "second_cutoff_only";
  cutoffIndex?: number; // 1 for 1st half, 2 for 2nd half
  lateRatePerMinute?: number; // Clinic policy: 10 pesos per minute late (default 10)
  standardDailyHours?: number; // Clinic standard shift hours (default 10)
  isAesthetician?: boolean;
}

export function computeEmployeePayrollItem(
  comp: EmployeeCompensation,
  attendance: AttendanceRecord[],
  commissions: CommissionRecord[],
  options: CalculationOptions
): PayrollItem {
  const frequency = options.frequency || comp.payroll_frequency || "semi_monthly";
  const schedule = options.contributionSchedule || "split_50_50";
  const cutoffIndex = options.cutoffIndex || 1;

  // Aesthetician check (role, position, or Cloisa)
  const isAes =
    options.isAesthetician ??
    ((comp.position || "").toLowerCase().includes("aesthetician") ||
      comp.employee_id === "54b6f2d8-4dd9-4075-982b-551692254de1" ||
      (((comp as unknown as { employee_name?: string }).employee_name) || "").toLowerCase().includes("cloisa") ||
      ((comp as unknown as { employee?: { roles?: { name?: string } } }).employee?.roles?.name || "").toLowerCase() === "aesthetician" ||
      ((comp as unknown as { role?: string }).role || "").toLowerCase() === "aesthetician");

  // 1. Attendance Summary
  let daysPresent = 0;
  let daysAbsent = 0;
  let daysOnLeave = 0;
  let totalHoursWorked = 0;
  let totalLateMinutes = 0;
  let totalUndertimeMinutes = 0;
  let approvedOTHours = 0;
  let totalOTPay = 0;

  // Track holiday pay if worked on holidays
  const holidayPay = 0;

  attendance.forEach((att) => {
    const st = ((att as unknown as { attendance_status?: string }).attendance_status || att.status) as string;
    const hasClockedIn = Boolean(att.time_in);

    if (isAes) {
      // Aesthetician rule: Once an aesthetician clocks in, count them as present for the day.
      // They should not be marked late or have their pay reduced for clocking in after 10:00 AM.
      if (hasClockedIn || st === "present" || st === "timed_out" || st === "late" || st === "on_break") {
        daysPresent++;
        totalHoursWorked += Number(att.hours_worked || 0);
        // late minutes and undertime are completely waived for aestheticians
      } else if (st === "half_day") {
        daysPresent += 0.5;
        totalHoursWorked += Number(att.hours_worked || 0);
      } else if (st === "absent") {
        daysAbsent++;
      } else if (st === "on_leave") {
        daysOnLeave++;
        if (att.is_approved_leave) {
          totalHoursWorked += 8;
          daysPresent++;
        } else {
          daysAbsent++;
        }
      }
    } else {
      if (st === "present" || st === "timed_out" || st === "late") {
        daysPresent++;
        totalHoursWorked += Number(att.hours_worked || 0);
        totalLateMinutes += Number(att.late_minutes || 0);
        totalUndertimeMinutes += Number(att.undertime_minutes || 0);
      } else if (st === "half_day") {
        // Half-day duty: automatically counts as 0.5 day worked (kalahati ng arawang sahod)
        daysPresent += 0.5;
        if (comp.salary_type === "monthly") {
          // For monthly salaried staff, deduct 0.5 day (half-day absence) from base monthly salary
          daysAbsent += 0.5;
        }
        totalHoursWorked += Number(att.hours_worked || 0);
        totalLateMinutes += Number(att.late_minutes || 0);
        totalUndertimeMinutes += Number(att.undertime_minutes || 0);
      } else if (st === "absent") {
        daysAbsent++;
      } else if (st === "on_leave") {
        daysOnLeave++;
        if (att.is_approved_leave) {
          // Paid approved leave counts as paid hours
          totalHoursWorked += 8;
          daysPresent++;
        } else {
          daysAbsent++;
        }
      }
    }

    // Process Overtime if approved and employee is eligible
    if (
      comp.overtime_eligible &&
      att.overtime_status === "approved" &&
      att.overtime_hours > 0
    ) {
      approvedOTHours += Number(att.overtime_hours);
      const otAmt = calculateOvertimePay(
        comp.hourly_rate,
        att.overtime_hours,
        att.overtime_type as OvertimeType
      );
      totalOTPay += otAmt;
    }
  });

  // 2. Base Salary Calculation based on Salary Type
  let basicPay = 0;
  const standardDailyRate = isAes
    ? (comp.daily_rate > 0 ? comp.daily_rate : 800)
    : comp.daily_rate > 0
    ? comp.daily_rate
    : comp.basic_salary > 0
    ? Math.round((comp.basic_salary / 26) * 100) / 100
    : 0;

  const standardDailyHours = options.standardDailyHours || 10;
  const standardHourlyRate =
    comp.hourly_rate > 0
      ? comp.hourly_rate
      : standardDailyRate > 0
      ? Math.round((standardDailyRate / standardDailyHours) * 100) / 100
      : 0;

  if (isAes) {
    // Aesthetician rule: Pay them ₱800 for that day, even if they clock in after 10:00 AM
    basicPay = Math.round(daysPresent * standardDailyRate * 100) / 100;
  } else if (comp.salary_type === "monthly") {
    if (frequency === "semi_monthly") {
      basicPay = Math.round((comp.basic_salary / 2) * 100) / 100;
    } else if (frequency === "monthly") {
      basicPay = comp.basic_salary;
    } else if (frequency === "weekly") {
      basicPay = Math.round((comp.basic_salary / 4.33) * 100) / 100;
    } else {
      basicPay = Math.round((comp.basic_salary / 2) * 100) / 100;
    }
  } else if (comp.salary_type === "daily") {
    basicPay = Math.round(daysPresent * standardDailyRate * 100) / 100;
  } else if (comp.salary_type === "hourly") {
    basicPay = Math.round(totalHoursWorked * standardHourlyRate * 100) / 100;
  } else if (comp.salary_type === "commission_based") {
    basicPay = 0.0;
  } else if (comp.salary_type === "mixed") {
    // Mixed: guaranteed base + commissions
    if (frequency === "semi_monthly") {
      basicPay = Math.round((comp.basic_salary / 2) * 100) / 100;
    } else {
      basicPay = comp.basic_salary;
    }
  }

  // 3. Approved Commissions
  let totalCommissionPay = 0;
  if (comp.commission_eligible && commissions.length > 0) {
    commissions.forEach((c) => {
      if (c.status === "approved" || c.status === "pending") {
        totalCommissionPay += Number(c.commission_amount || 0);
      }
    });
  }
  totalCommissionPay = Math.round(totalCommissionPay * 100) / 100;

  // 4. Allowances (Prorated for semi-monthly if applicable)
  let totalAllowancePay = 0;
  let taxableAllowances = 0;
  const allowancesList = comp.allowances || [];

  allowancesList.forEach((al) => {
    let amt = Number(al.amount || 0);
    if (frequency === "semi_monthly") {
      amt = Math.round((amt / 2) * 100) / 100;
    }
    totalAllowancePay += amt;
    if (al.is_taxable) {
      taxableAllowances += amt;
    }
  });

  // 5. Tardy, Undertime, and Absence Deductions
  let lateDeduction = 0;
  let undertimeDeduction = 0;
  let lateUndertimeTotal = 0;
  // Clinic policy: ₱10 per minute late (e.g. 11 mins late = ₱110.00 deduction)
  const lateRatePerMinute =
    options.lateRatePerMinute !== undefined ? options.lateRatePerMinute : 10;

  if (isAes) {
    // Aestheticians should not be marked late or have their pay reduced for clocking in after 10:00 AM
    totalLateMinutes = 0;
    totalUndertimeMinutes = 0;
    lateDeduction = 0;
    undertimeDeduction = 0;
    lateUndertimeTotal = 0;
  } else {
    const minuteRate = standardHourlyRate > 0 ? standardHourlyRate / 60 : 0;
    lateDeduction = Math.round(totalLateMinutes * lateRatePerMinute * 100) / 100;
    undertimeDeduction = Math.round(totalUndertimeMinutes * minuteRate * 100) / 100;
    lateUndertimeTotal = Math.round((lateDeduction + undertimeDeduction) * 100) / 100;
  }

  // Unexcused Absence Deduction (for monthly salaried employees)
  let absenceDeduction = 0;
  if (comp.salary_type === "monthly" && daysAbsent > 0) {
    absenceDeduction = Math.round(daysAbsent * standardDailyRate * 100) / 100;
  }

  // 6. Gross Pay
  const grossPay =
    Math.round(
      (basicPay +
        totalOTPay +
        totalCommissionPay +
        totalAllowancePay +
        holidayPay) *
        100
    ) / 100;

  // 7. Statutory Contributions
  // Compute monthly equivalent salary basis for statutory tiers
  const monthlySalaryBasis =
    comp.basic_salary > 0
      ? comp.basic_salary
      : standardDailyRate * 26;

  let sssEE = 0;
  let sssER = 0;
  let phEE = 0;
  let phER = 0;
  let pagibigEE = 0;
  let pagibigER = 0;

  if (comp.sss_enabled) {
    const sss = calculateSSS(monthlySalaryBasis);
    if (frequency === "semi_monthly") {
      if (schedule === "split_50_50") {
        sssEE = Math.round((sss.employeeShare / 2) * 100) / 100;
        sssER = Math.round((sss.employerShare / 2) * 100) / 100;
      } else if (schedule === "first_cutoff_only") {
        sssEE = cutoffIndex === 1 ? sss.employeeShare : 0;
        sssER = cutoffIndex === 1 ? sss.employerShare : 0;
      } else {
        sssEE = cutoffIndex === 2 ? sss.employeeShare : 0;
        sssER = cutoffIndex === 2 ? sss.employerShare : 0;
      }
    } else {
      sssEE = sss.employeeShare;
      sssER = sss.employerShare;
    }
  }

  if (comp.philhealth_enabled) {
    const ph = calculatePhilHealth(monthlySalaryBasis);
    if (frequency === "semi_monthly") {
      if (schedule === "split_50_50") {
        phEE = Math.round((ph.employeeShare / 2) * 100) / 100;
        phER = Math.round((ph.employerShare / 2) * 100) / 100;
      } else if (schedule === "second_cutoff_only") {
        phEE = cutoffIndex === 2 ? ph.employeeShare : 0;
        phER = cutoffIndex === 2 ? ph.employerShare : 0;
      } else {
        phEE = cutoffIndex === 1 ? ph.employeeShare : 0;
        phER = cutoffIndex === 1 ? ph.employerShare : 0;
      }
    } else {
      phEE = ph.employeeShare;
      phER = ph.employerShare;
    }
  }

  if (comp.pagibig_enabled) {
    const pi = calculatePagIbig(monthlySalaryBasis, comp.pagibig_custom_amount);
    if (frequency === "semi_monthly") {
      if (schedule === "split_50_50") {
        pagibigEE = Math.round((pi.employeeShare / 2) * 100) / 100;
        pagibigER = Math.round((pi.employerShare / 2) * 100) / 100;
      } else if (schedule === "second_cutoff_only") {
        pagibigEE = cutoffIndex === 2 ? pi.employeeShare : 0;
        pagibigER = cutoffIndex === 2 ? pi.employerShare : 0;
      } else {
        pagibigEE = cutoffIndex === 1 ? pi.employeeShare : 0;
        pagibigER = cutoffIndex === 1 ? pi.employerShare : 0;
      }
    } else {
      pagibigEE = pi.employeeShare;
      pagibigER = pi.employerShare;
    }
  }

  // 8. Withholding Tax Calculation (TRAIN Law)
  // Taxable Base = (Gross - Non-Taxable Allowances - Tardiness/Absence) - (SSS EE + PhilHealth EE + Pag-IBIG EE)
  const taxableGross =
    basicPay +
    totalOTPay +
    totalCommissionPay +
    taxableAllowances -
    lateUndertimeTotal -
    absenceDeduction;

  const totalMandatoryStatutoryEE = sssEE + phEE + pagibigEE;
  const taxableNetIncome = Math.max(0, taxableGross - totalMandatoryStatutoryEE);

  let withholdingTax = 0;
  if (!comp.tax_exempt) {
    const taxRes = calculateWithholdingTax(
      taxableNetIncome,
      frequency === "monthly" ? "monthly" : "semi_monthly",
      comp.is_minimum_wage_earner
    );
    withholdingTax = taxRes.taxAmount;
  }

  // 9. Non-statutory & Recurring Deductions (e.g. Uniform installment, loans / cash advances)
  let uniformDeduction = 0;
  let loanAdvanceDeduction = 0;
  if (comp.notes) {
    const uMatch =
      comp.notes.match(/(\d+(?:\.\d+)?)\s*(?:pesos|php)?\s*uniform/i) ||
      comp.notes.match(/uniform[^\d]*(\d+(?:\.\d+)?)/i);
    if (uMatch) {
      uniformDeduction = parseFloat(uMatch[1]) || 0;
    }

    const caMatch =
      comp.notes.match(/(\d+(?:\.\d+)?)\s*(?:pesos|php)?\s*(?:cash\s*advance|ca\b|loan\s*advance|advance|vale)/i) ||
      comp.notes.match(/(?:cash\s*advance|ca\b|loan\s*advance|advance|vale)[^\d]*(\d+(?:\.\d+)?)/i);
    if (caMatch) {
      loanAdvanceDeduction = parseFloat(caMatch[1]) || 0;
    }
  }

  // 10. Total Deductions & Net Pay
  const totalDeductions =
    Math.round(
      (sssEE +
        phEE +
        pagibigEE +
        withholdingTax +
        lateUndertimeTotal +
        absenceDeduction +
        uniformDeduction +
        loanAdvanceDeduction) *
        100
    ) / 100;

  const netPay = Math.round((grossPay - totalDeductions) * 100) / 100;

  // 11. Total Employer Cost (Gross + Employer Contributions)
  const totalEmployerContributions =
    Math.round((sssER + phER + pagibigER) * 100) / 100;
  const totalEmployerCost =
    Math.round((grossPay + totalEmployerContributions) * 100) / 100;

  // 11. Itemized Earnings Breakdown
  const basicLabel =
    comp.salary_type === "daily"
      ? `Basic Pay (${daysPresent} day${daysPresent === 1 ? "" : "s"} on duty @ ₱${standardDailyRate.toFixed(2)}/day)`
      : "Basic Pay";
  const earningsBreakdown: EarningsDetail[] = [
    { code: "BASIC", label: basicLabel, amount: basicPay, is_taxable: true },
  ];
  if (totalOTPay > 0) {
    earningsBreakdown.push({
      code: "OT",
      label: `Overtime Pay (${approvedOTHours.toFixed(1)} hrs)`,
      amount: totalOTPay,
      is_taxable: true,
    });
  }
  if (totalCommissionPay > 0) {
    earningsBreakdown.push({
      code: "COMM",
      label: "Commissions",
      amount: totalCommissionPay,
      is_taxable: true,
    });
  }
  allowancesList.forEach((al) => {
    let amt = Number(al.amount || 0);
    if (frequency === "semi_monthly") amt = Math.round((amt / 2) * 100) / 100;
    earningsBreakdown.push({
      code: "ALW",
      label: al.name,
      amount: amt,
      is_taxable: al.is_taxable,
    });
  });

  // 12. Itemized Deductions Breakdown
  const deductionsBreakdown: DeductionsDetail[] = [];
  if (sssEE > 0) {
    deductionsBreakdown.push({
      code: "SSS_EE",
      label: "SSS Contribution (Employee)",
      amount: sssEE,
      is_statutory: true,
    });
  }
  if (phEE > 0) {
    deductionsBreakdown.push({
      code: "PH_EE",
      label: "PhilHealth (Employee)",
      amount: phEE,
      is_statutory: true,
    });
  }
  if (pagibigEE > 0) {
    deductionsBreakdown.push({
      code: "HDMF_EE",
      label: "Pag-IBIG / HDMF",
      amount: pagibigEE,
      is_statutory: true,
    });
  }
  if (withholdingTax > 0) {
    deductionsBreakdown.push({
      code: "TAX",
      label: "BIR Withholding Tax",
      amount: withholdingTax,
      is_statutory: true,
    });
  }
  if (lateUndertimeTotal > 0) {
    let lateLabel = `Tardiness & Undertime (${totalLateMinutes + totalUndertimeMinutes} mins)`;
    if (totalLateMinutes > 0 && totalUndertimeMinutes === 0) {
      lateLabel = `Tardiness / Late Penalty (${totalLateMinutes} min${totalLateMinutes === 1 ? "" : "s"} @ ₱${lateRatePerMinute}/min)`;
    } else if (totalLateMinutes === 0 && totalUndertimeMinutes > 0) {
      lateLabel = `Undertime Deduction (${totalUndertimeMinutes} mins)`;
    } else if (totalLateMinutes > 0 && totalUndertimeMinutes > 0) {
      lateLabel = `Tardiness (${totalLateMinutes}m @ ₱${lateRatePerMinute}/min: ₱${lateDeduction.toFixed(2)}) & Undertime (${totalUndertimeMinutes}m: ₱${undertimeDeduction.toFixed(2)})`;
    }

    deductionsBreakdown.push({
      code: "LATE_UT",
      label: lateLabel,
      amount: lateUndertimeTotal,
      is_statutory: false,
    });
  }
  if (absenceDeduction > 0) {
    deductionsBreakdown.push({
      code: "ABS",
      label: `Absence Deduction (${daysAbsent} days)`,
      amount: absenceDeduction,
      is_statutory: false,
    });
  }
  if (loanAdvanceDeduction > 0) {
    deductionsBreakdown.push({
      code: "CASH_ADVANCE",
      label: `Cash Advance / Vale (₱${loanAdvanceDeduction.toFixed(2)})`,
      amount: loanAdvanceDeduction,
      is_statutory: false,
    });
  }
  if (uniformDeduction > 0) {
    deductionsBreakdown.push({
      code: "UNIFORM",
      label: `Uniform Deduction (₱${uniformDeduction.toFixed(2)})`,
      amount: uniformDeduction,
      is_statutory: false,
    });
  }

  const attendanceSummary: AttendanceSummary = {
    days_present: daysPresent,
    days_absent: daysAbsent,
    days_on_leave: daysOnLeave,
    hours_worked: totalHoursWorked,
    late_minutes: totalLateMinutes,
    undertime_minutes: totalUndertimeMinutes,
    approved_ot_hours: approvedOTHours,
  };

  const payslipNumber = `PS-${options.runNumber.replace(/^PR-/, "")}-${comp.employee_id.slice(0, 5).toUpperCase()}`;

  return {
    id: `item-${comp.employee_id}`,
    payroll_run_id: options.payrollRunId,
    employee_id: comp.employee_id,
    employee_name: comp.staff?.full_name || "Employee",
    position: comp.position,
    branch_id: comp.branch_id,
    branch_name: comp.staff?.branches?.name || "Main Branch",
    salary_type: comp.salary_type,
    base_salary_rate: comp.basic_salary,
    days_worked: daysPresent,
    hours_worked: totalHoursWorked,
    basic_pay: basicPay,
    overtime_pay: totalOTPay,
    commission_pay: totalCommissionPay,
    allowance_pay: totalAllowancePay,
    holiday_pay: holidayPay,
    other_earnings: 0.0,
    gross_pay: grossPay,
    sss_employee: sssEE,
    sss_employer: sssER,
    philhealth_employee: phEE,
    philhealth_employer: phER,
    pagibig_employee: pagibigEE,
    pagibig_employer: pagibigER,
    withholding_tax: withholdingTax,
    late_undertime_deduction: lateUndertimeTotal,
    absence_deduction: absenceDeduction,
    loan_advance_deduction: loanAdvanceDeduction,
    other_deductions: uniformDeduction,
    total_deductions: totalDeductions,
    net_pay: netPay,
    total_employer_cost: totalEmployerCost,
    earnings_breakdown: earningsBreakdown,
    deductions_breakdown: deductionsBreakdown,
    attendance_summary: attendanceSummary,
    status: "pending",
    payslip_number: payslipNumber,
    created_at: new Date().toISOString(),
  };
}
