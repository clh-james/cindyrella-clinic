import fs from "fs";
import { createClient } from "@supabase/supabase-js";

const envFile = fs.readFileSync(".env.local", "utf-8");
const env = {};
for (const line of envFile.split("\n")) {
  const m = line.match(/^([^=]+)=(.*)$/);
  if (m) env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, "");
}

const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);

async function run() {
  // 1. Fetch POS-V8FJNI appointment
  const { data: appt, error: apptErr } = await supabase
    .from("appointments")
    .select("id, reference_number, amount_due, commission_amount, notes")
    .eq("reference_number", "POS-V8FJNI")
    .single();
  if (apptErr) throw apptErr;
  console.log("Appointment:", appt.reference_number, "amount_due:", appt.amount_due, "old comm:", appt.commission_amount);

  // 2. Fetch existing commission_record
  const { data: commRec, error: commErr } = await supabase
    .from("commission_records")
    .select("*")
    .eq("source_id", appt.id)
    .eq("source_type", "appointment");
  if (commErr) throw commErr;
  console.log("Existing commission records:", commRec.map(r => ({ id: r.id, base: r.base_amount, rate: r.commission_rate, comm: r.commission_amount, item: r.item_name })));

  if (commRec.length === 1 && commRec[0].commission_amount === 3750 && commRec[0].base_amount === 7500) {
    console.log("Already updated to 3750!");
    return;
  }

  const oldComm = commRec.reduce((s, r) => s + Number(r.commission_amount || 0), 0);
  const newComm = 3750;
  const delta = newComm - oldComm; // -2368
  console.log("Delta:", delta);

  // 3. Update commission_record
  const recId = commRec[0].id;
  const { error: updCommErr } = await supabase
    .from("commission_records")
    .update({
      base_amount: 7500,
      commission_rate: 50,
      commission_amount: 3750,
      item_name: "Eyebrow Microshading"
    })
    .eq("id", recId);
  if (updCommErr) throw updCommErr;

  // 4. Update appointment
  const { error: updApptErr } = await supabase
    .from("appointments")
    .update({ commission_amount: 3750 })
    .eq("id", appt.id);
  if (updApptErr) throw updApptErr;

  // 5. Update Cloisa's payroll_item (6bfb450f-8b57-48c9-a578-d1ec79bd63ce)
  const { data: pItem, error: pItemErr } = await supabase
    .from("payroll_items")
    .select("*")
    .eq("id", "6bfb450f-8b57-48c9-a578-d1ec79bd63ce")
    .single();
  if (pItemErr) throw pItemErr;

  const newCommPay = Math.round((Number(pItem.commission_pay) + delta) * 100) / 100;
  const newGrossPay = Math.round((Number(pItem.gross_pay) + delta) * 100) / 100;
  const newNetPay = Math.round((Number(pItem.net_pay) + delta) * 100) / 100;

  let breakdown = Array.isArray(pItem.earnings_breakdown) ? [...pItem.earnings_breakdown] : [];
  breakdown = breakdown.map(b => {
    if (b.code === "COMM" || (b.name && b.name.toLowerCase().includes("commission"))) {
      return { ...b, amount: newCommPay };
    }
    return b;
  });

  const { error: updPItemErr } = await supabase
    .from("payroll_items")
    .update({
      commission_pay: newCommPay,
      gross_pay: newGrossPay,
      net_pay: newNetPay,
      earnings_breakdown: breakdown
    })
    .eq("id", pItem.id);
  if (updPItemErr) throw updPItemErr;
  console.log(`Cloisa payroll_item updated: comm ${pItem.commission_pay} -> ${newCommPay}, gross ${pItem.gross_pay} -> ${newGrossPay}, net ${pItem.net_pay} -> ${newNetPay}`);

  // 6. Update PR-20261115-H1SI payroll_run (993ade47-9fc0-4e4a-a4ef-25d903a576c3)
  const { data: pRun, error: pRunErr } = await supabase
    .from("payroll_runs")
    .select("*")
    .eq("id", "993ade47-9fc0-4e4a-a4ef-25d903a576c3")
    .single();
  if (pRunErr) throw pRunErr;

  const newTotalGross = Math.round((Number(pRun.total_gross_pay) + delta) * 100) / 100;
  const newTotalNet = Math.round((Number(pRun.total_net_pay) + delta) * 100) / 100;

  const { error: updPRunErr } = await supabase
    .from("payroll_runs")
    .update({
      total_gross_pay: newTotalGross,
      total_net_pay: newTotalNet
    })
    .eq("id", pRun.id);
  if (updPRunErr) throw updPRunErr;
  console.log(`Payroll run updated: gross ${pRun.total_gross_pay} -> ${newTotalGross}, net ${pRun.total_net_pay} -> ${newTotalNet}`);
}

run().catch(e => { console.error(e); process.exit(1); });

