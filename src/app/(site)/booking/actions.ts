"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import type { NewCustomer, PaymentMethod } from "@/lib/supabase/types";
import { sendSms } from "@/lib/sms";
import { sendEmail, bookingConfirmationEmail } from "@/lib/email";
import { createCheckoutSession } from "@/lib/paymongo";
import { insertCalendarEvent } from "@/lib/googleCalendar";
import { sendWhatsAppMessage } from "@/lib/whatsapp";

export type BookingInput = {
  treatmentId: string;
  branchId: string;
  date: string; // ISO yyyy-mm-dd
  time: string; // e.g. "10AM"
  paymentMethod: PaymentMethod;
  amountDue: number;
  customer: NewCustomer;
  applied_promo_code?: string;
};

export type BookingResult =
  | { ok: true; referenceNumber: string; checkoutUrl?: string }
  | { ok: false; error: string };

function generateReference() {
  const year = new Date().getFullYear();
  const rand = Math.floor(Math.random() * 90000 + 10000);
  return `CMG-${year}${rand}`;
}

export async function createBooking(input: BookingInput): Promise<BookingResult> {
  const supabase = createAdminClient();

  // 1. Availability check — capacity and blocked dates, via a security-
  // definer function (the public key has no SELECT on `appointments`).
  const { data: available, error: availabilityError } = await supabase.rpc(
    "is_slot_available",
    { p_branch_id: input.branchId, p_date: input.date, p_time: input.time }
  );

  if (availabilityError) {
    return { ok: false, error: "Could not check slot availability. Please try again." };
  }
  if (!available) {
    return { ok: false, error: "That time slot isn't available — please choose another." };
  }

  // Find existing customer by email
  const { data: existingCustomer } = await supabase
    .from("customers")
    .select("id, loyalty_points")
    .eq("email", input.customer.email)
    .maybeSingle();

  let customer = existingCustomer;
  let customerError = null;

  if (customer) {
    // Update existing customer
    const { data: updated, error: updateErr } = await supabase
      .from("customers")
      .update({ ...input.customer, auth_id: input.customer.auth_id || undefined })
      .eq("id", customer.id)
      .select("id, loyalty_points")
      .single();
    if (!updateErr) customer = updated;
    customerError = updateErr;
  } else {
    // Insert new customer
    const { data: inserted, error: insertErr } = await supabase
      .from("customers")
      .insert({ ...input.customer, auth_id: input.customer.auth_id || undefined })
      .select("id, loyalty_points")
      .single();
    if (!insertErr) customer = inserted;
    customerError = insertErr;
  }

  if (customerError || !customer) {
    return { ok: false, error: "Could not save your details. Please check the form and try again." };
  }

  // Cash payment is only allowed for repeat customers
  if (input.paymentMethod === "cash") {
    const { count, error: countError } = await supabase
      .from("appointments")
      .select("*", { count: "exact", head: true })
      .eq("customer_id", customer.id)
      .eq("status", "completed");

    if (countError || count === 0) {
      return { ok: false, error: "Cash payment is only available for repeat customers. Please choose an online payment method for your first visit." };
    }
  }

  // Fetch authoritative treatment details and calculate trusted price on server
  const [{ data: treatment, error: tErr }, { data: branch }] = await Promise.all([
    supabase
      .from("treatments")
      .select("id, name, session_price, duration_minutes, is_active")
      .eq("id", input.treatmentId)
      .maybeSingle(),
    supabase.from("branches").select("id, name").eq("id", input.branchId).maybeSingle(),
  ]);

  if (tErr || !treatment || !treatment.is_active) {
    return { ok: false, error: "The selected treatment is unavailable. Please select another service." };
  }

  if (Number(treatment.session_price || 0) <= 0) {
    return { ok: false, error: "This package requires an in-clinic consultation/quote and cannot be booked directly online." };
  }

  // Authoritative price calculation (protects against parameter tampering)
  let authoritativeAmountDue = Number(treatment.session_price || 0);

  if (input.applied_promo_code) {
    const { data: promo } = await supabase
      .from("promo_codes")
      .select("*")
      .or(`id.eq.${input.applied_promo_code},code.eq.${input.applied_promo_code.toUpperCase()}`)
      .eq("is_active", true)
      .maybeSingle();

    if (promo) {
      const isNotExpired = !promo.valid_until || new Date(promo.valid_until) >= new Date();
      const isWithinUses = promo.max_uses === null || promo.current_uses < promo.max_uses;
      if (isNotExpired && isWithinUses) {
        if (promo.discount_type === "percentage") {
          const discount = Math.round(authoritativeAmountDue * (Number(promo.discount_value) / 100));
          authoritativeAmountDue = Math.max(0, authoritativeAmountDue - discount);
        } else if (promo.discount_type === "fixed") {
          authoritativeAmountDue = Math.max(0, authoritativeAmountDue - Number(promo.discount_value));
        }
      }
    }
  }

  // Calculate new points (1 point per ₱100)
  const earnedPoints = Math.floor(authoritativeAmountDue / 100);
  
  if (customer.id && earnedPoints > 0) {
    await supabase.rpc('increment_loyalty_points', { 
      customer_id_param: customer.id, 
      points_param: earnedPoints 
    });
    // In absence of RPC, fallback direct update:
    await supabase.from("customers").update({
      loyalty_points: (customer.loyalty_points || 0) + earnedPoints
    }).eq("id", customer.id);
  }

  // 3. Create the appointment.
  const referenceNumber = generateReference();
  const { data: appointment, error: appointmentError } = await supabase
    .from("appointments")
    .insert({
      reference_number: referenceNumber,
      customer_id: customer.id,
      treatment_id: input.treatmentId,
      branch_id: input.branchId,
      appointment_date: input.date,
      appointment_time: input.time,
      payment_method: input.paymentMethod,
      amount_due: authoritativeAmountDue,
      applied_promo_code: input.applied_promo_code || null,
    })
    .select("id")
    .single();

  if (appointmentError || !appointment) {
    return { ok: false, error: "Could not confirm your booking. Please try again." };
  }
  
  if (input.applied_promo_code) {
    await supabase.rpc('increment_promo_usage', { promo_id: input.applied_promo_code });
  }

  // 4. Online payment methods get a PayMongo checkout session; cash doesn't.
  let checkoutUrl: string | undefined;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

  if (input.paymentMethod !== "cash") {
    const session = await createCheckoutSession({
      amount: authoritativeAmountDue,
      description: treatment?.name ?? "IV Drip Therapy",
      referenceNumber,
      method: input.paymentMethod,
      successUrl: `${siteUrl}/booking/confirmed?ref=${referenceNumber}`,
      cancelUrl: `${siteUrl}/booking?cancelled=1`,
    });

    await supabase.from("payments").insert({
      appointment_id: appointment.id,
      amount: authoritativeAmountDue,
      method: input.paymentMethod,
      status: "pending",
      external_reference: session?.id ?? null,
    });

    checkoutUrl = session?.checkoutUrl;
  } else {
    await supabase.from("payments").insert({
      appointment_id: appointment.id,
      amount: authoritativeAmountDue,
      method: input.paymentMethod,
      status: "pending",
    });
  }

  // 5. Confirmation SMS + email — best-effort; a failed send never fails the booking.
  const messageBody = `Cindyrella Medical Group: Your ${treatment?.name ?? "session"} is booked at ${
      branch?.name ?? "our clinic"
    } on ${input.date} at ${input.time}. Ref: ${referenceNumber}. See you soon!`;

  await sendSms(input.customer.phone, messageBody);
  await sendWhatsAppMessage(input.customer.phone, messageBody);

  await sendEmail({
    to: input.customer.email,
    subject: `Your Cindyrella booking — ${referenceNumber}`,
    html: bookingConfirmationEmail({
      treatmentName: treatment?.name ?? "IV Drip Therapy",
      branchName: branch?.name ?? "our clinic",
      date: input.date,
      time: input.time,
      referenceNumber,
      paymentUrl: checkoutUrl,
    }),
  });
  
  // 6. Sync to Google Calendar
  // Parse time (e.g. "10AM") into ISO string
  try {
    const isPM = input.time.includes("PM") && !input.time.includes("12PM");
    const is12AM = input.time.includes("12AM");
    const hour = parseInt(input.time.replace(/AM|PM/, "")) + (isPM ? 12 : (is12AM ? -12 : 0));
    
    const startTime = new Date(`${input.date}T${hour.toString().padStart(2, '0')}:00:00+08:00`);
    const endTime = new Date(startTime.getTime() + (treatment?.duration_minutes ?? 30) * 60000);
    
    await insertCalendarEvent({
      summary: `Booking: ${input.customer.first_name} ${input.customer.last_name} - ${treatment?.name}`,
      description: `Reference: ${referenceNumber}\nPhone: ${input.customer.phone}\nBranch: ${branch?.name}`,
      startTime: startTime.toISOString(),
      endTime: endTime.toISOString(),
    });
  } catch (err) {
    console.error("Failed to parse date for Google Calendar:", err);
  }

  return { ok: true, referenceNumber, checkoutUrl };
}
