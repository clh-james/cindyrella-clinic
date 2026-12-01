// ==============================================================================
// Cindyrella Aesthetic & Wellness / Clinic & Spa Management System
// Type Definitions for Client File Extraction, Installments & Payment History
// ==============================================================================

export type InstallmentFrequency =
  | "weekly"
  | "bi_weekly"
  | "semi_monthly"
  | "monthly"
  | "quarterly"
  | "custom";

export type InstallmentAppStatus =
  | "draft"
  | "pending"
  | "active"
  | "completed"
  | "defaulted"
  | "cancelled"
  | "rejected";

export type InstallmentScheduleStatus =
  | "upcoming"
  | "due_today"
  | "partially_paid"
  | "paid"
  | "overdue"
  | "waived"
  | "cancelled";

export type PaymentRecordStatus =
  | "completed"
  | "reversed"
  | "refunded"
  | "voided"
  | "pending";

export type ActivityType =
  | "client_registration"
  | "appointment_created"
  | "appointment_booked"
  | "appointment_rescheduled"
  | "appointment_completed"
  | "appointment_cancelled"
  | "service_rendered"
  | "pos_sale"
  | "installment_application_submitted"
  | "installment_application_approved"
  | "installment_application_rejected"
  | "down_payment_received"
  | "installment_payment_received"
  | "receipt_generated"
  | "payment_reversed"
  | "payment_refunded"
  | "package_purchased"
  | "package_redeemed"
  | "membership_renewed"
  | "account_adjustment";

export interface CustomerProfile {
  id: string;
  customer_code?: string | null;
  first_name: string;
  last_name: string;
  full_name?: string;
  phone: string;
  email: string;
  address?: string | null;
  birthday?: string | null;
  gender?: string | null;
  medical_conditions?: string | null;
  allergies?: string | null;
  is_pregnant?: boolean | null;
  emergency_contact?: string | null;
  branch_id?: string | null;
  branch_name?: string | null;
  account_status?: string | null;
  loyalty_points?: number;
  created_at: string;
}

export interface InstallmentApplication {
  id: string;
  application_number: string;
  customer_id: string;
  branch_id?: string | null;
  branch_name?: string | null;
  service_package_name: string;
  treatment_id?: string | null;
  treatment_name?: string | null;
  original_contract_amount: number;
  down_payment_required: number;
  down_payment_received: number;
  frequency: InstallmentFrequency;
  installment_amount: number;
  number_of_installments: number;
  contract_start_date: string;
  contract_end_date?: string | null;
  status: InstallmentAppStatus;
  approval_status: "draft" | "pending" | "approved" | "rejected";
  approved_by?: string | null;
  approved_by_name?: string | null;
  approved_at?: string | null;
  notes?: string | null;
  created_at: string;
  updated_at: string;

  // Calculated properties
  valid_payments_total?: number;
  outstanding_balance?: number;
  overdue_balance?: number;
  schedules?: InstallmentSchedule[];
  payments?: InstallmentPayment[];
}

export interface InstallmentSchedule {
  id: string;
  application_id: string;
  installment_number: number;
  due_date: string;
  scheduled_amount: number;
  amount_paid: number;
  remaining_amount: number;
  payment_date?: string | null;
  status: InstallmentScheduleStatus;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface InstallmentPayment {
  id: string;
  payment_number: string;
  application_id: string;
  application_number?: string | null;
  customer_id: string;
  schedule_id?: string | null;
  installment_number?: number | null;
  amount_paid: number;
  payment_method: string;
  payment_date: string;
  branch_id?: string | null;
  branch_name?: string | null;
  received_by?: string | null;
  received_by_name?: string | null;
  shift_id?: string | null;
  receipt_number?: string | null;
  reference_number?: string | null;
  transaction_reference?: string | null;
  status: PaymentRecordStatus;
  reversed_at?: string | null;
  reversed_by?: string | null;
  reversal_reason?: string | null;
  notes?: string | null;
  created_at: string;
}

export interface CustomerPackage {
  id: string;
  customer_id: string;
  package_name: string;
  treatment_id?: string | null;
  treatment_name?: string | null;
  branch_id?: string | null;
  branch_name?: string | null;
  total_sessions: number;
  sessions_remaining: number;
  price_paid: number;
  total_price?: number;
  total_paid?: number;
  remaining_balance?: number;
  payment_status?: "UNPAID" | "PARTIALLY PAID" | "FULLY PAID";
  start_date?: string | null;
  expiry_date?: string | null;
  expires_at?: string | null;
  status: "active" | "fully_redeemed" | "expired" | "cancelled";
  notes?: string | null;
  created_at: string;
}

export interface UnifiedPaymentRecord {
  id: string;
  source: "installment" | "pos_sale" | "appointment";
  payment_date: string;
  payment_reference: string;
  transaction_reference?: string | null;
  application_reference?: string | null;
  installment_number?: number | null;
  amount_paid: number;
  payment_method: string;
  branch_name: string;
  received_by_name?: string | null;
  shift_reference?: string | null;
  receipt_number?: string | null;
  status: PaymentRecordStatus;
  is_valid_collection: boolean;
  notes?: string | null;
}

export interface ClientActivityTimelineItem {
  id: string;
  timestamp: string;
  date_formatted: string;
  type: ActivityType;
  title: string;
  description: string;
  reference_number?: string | null;
  branch_name?: string | null;
  status?: string | null;
  amount?: number | null;
  actor_name?: string | null;
}

export interface ClientPOSItem {
  id?: string;
  item_name?: string;
  product_name?: string;
  pos_sale_id?: string;
  sku?: string | null;
  quantity: number;
  price_per_unit?: number;
  unit_price?: number;
  subtotal: number;
}

export interface ClientPOSTransaction {
  id: string;
  reference_number: string;
  receipt_number?: string | null;
  customer_id?: string;
  transaction_date?: string;
  created_at?: string;
  branch_name: string;
  cashier_name?: string | null;
  items: ClientPOSItem[];
  subtotal?: number;
  tax_amount?: number;
  total_amount: number;
  discount_amount?: number;
  discount_reason?: string | null;
  payment_method: string;
  status: string;
  refunded_amount?: number;
  void_reason?: string | null;
}

export interface ClientRefundAdjustment {
  id: string;
  reference_number: string;
  original_reference: string;
  date: string;
  branch_name: string;
  adjustment_type: "refund" | "void" | "reversal" | string;
  original_amount: number;
  adjustment_amount: number;
  reason: string;
  approval_status: string;
  processed_by?: string | null;
  receipt_url?: string | null;
}

export interface ClientReceiptDocument {
  id?: string;
  receipt_number: string;
  document_type: "POS Sale Receipt" | "Appointment Receipt" | "Installment Receipt" | "Contract Document" | "Official Receipt" | string;
  related_reference: string;
  date: string;
  branch_name: string;
  amount: number;
  receipt_url?: string | null;
  availability?: "available" | "pending_upload" | "archived" | string;
  file_path?: string | null;
  notes?: string | null;
  status?: string;
}

export interface PackageRedemption {
  id?: string;
  package_id?: string;
  package_name?: string;
  session_number?: number;
  appointment_reference?: string;
  treatment_name?: string;
  redeemed_at?: string;
  date?: string;
  branch_name?: string;
  therapist_name?: string;
  sessions_deducted?: number;
}

export interface DataQualityWarning {
  category?: string;
  issue_type?: string;
  description: string;
  reference_id?: string | null;
  severity: "low" | "medium" | "high" | "warning";
  recommended_action?: string;
}

export interface ClientFinancialSummary {
  total_contract_value: number;
  total_pos_sales: number;
  total_installment_contract_value: number;
  total_valid_payments: number;
  total_refunds: number;
  total_refunded_reversed: number;
  total_outstanding_balance: number;
  overdue_balance: number;
  next_due_date: string | null;
  next_scheduled_amount: number | null;
  paid_installments_count: number;
  remaining_installments_count: number;
  active_applications_count: number;
  pos_transactions_count: number;
  appointments_count: number;
  completed_treatments_count: number;
  active_packages_count: number;
  last_visit_date: string | null;
}

export interface ClientAppointmentItem {
  id: string;
  reference_number: string;
  appointment_date: string;
  appointment_time: string;
  treatment_name: string;
  branch_name: string;
  therapist_name?: string | null;
  status: string;
  treatment_status?: string | null;
  cancellation_reason?: string | null;
  payment_method?: string;
  payment_status?: string;
  amount_due?: number;
  notes?: string | null;
  created_at: string;
}

export interface CustomerPhotoRecord {
  id: string;
  customer_id: string;
  branch_id?: string | null;
  service_id?: string | null;
  photo_type: "before" | "after" | "progress";
  photo_url: string;
  thumbnail_url?: string | null;
  treatment_name?: string | null;
  session_number?: number | null;
  date_taken: string;
  notes?: string | null;
  taken_by_staff_id?: string | null;
  taken_by_name?: string | null;
  comparison_group_id?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface MedicalHistoryIntake {
  allergies?: string;
  medical_conditions?: string[];
  current_medications?: string;
  is_pregnant_or_nursing?: boolean;
  past_treatments_6months?: string;
  emergency_contact_name?: string;
  emergency_contact_phone?: string;
}

export interface ConsentAcknowledgements {
  risks_acknowledged: boolean;
  aftercare_commitment: boolean;
  truthful_information: boolean;
  photo_consent: "clinical_records_only" | "promotional_permitted" | "declined";
}

export interface CustomerWaiverRecord {
  id: string;
  customer_id: string;
  appointment_id?: string | null;
  branch_id?: string | null;
  treatment_name: string;
  form_type: string;
  waiver_mode?: "digital" | "paper_upload";
  paper_document_url?: string | null;
  notes?: string | null;
  medical_history: MedicalHistoryIntake;
  consent_acknowledgements: ConsentAcknowledgements;
  signature_data_url: string;
  signer_full_name: string;
  signed_at: string;
  staff_witness_id?: string | null;
  staff_witness_name?: string | null;
  status: "signed" | "revoked" | "expired";
  created_at: string;
  updated_at?: string;
}

export interface NeedleParameters {
  depth_mm?: number | string | null;
  gauge?: string | null;
  technique?: string | null;
}

export interface EnergyParameters {
  machine_name?: string | null;
  intensity_level?: string | null;
  energy_joules?: number | string | null;
  pulse_duration_ms?: number | string | null;
  spot_size_mm?: number | string | null;
  pass_count?: number | null;
}

export interface ProductsUsedParameters {
  serum_brand?: string | null;
  peel_solution?: string | null;
  application_time_minutes?: number | null;
  topical_anesthetic_used?: boolean;
  calming_mask?: string | null;
}

export interface SkinReactionParameters {
  erythema?: "none" | "mild" | "moderate" | "intense";
  edema?: "none" | "mild" | "moderate";
  pinpoint_bleeding?: boolean;
  frosting?: boolean;
  pain_scale?: number;
  client_tolerance?: "excellent" | "good" | "sensitive" | "poor";
}

export interface ClinicalChartRecord {
  id: string;
  customer_id: string;
  treatment_id?: string | null;
  appointment_id?: string | null;
  package_id?: string | null;
  branch_id?: string | null;
  treatment_name: string;
  session_number: number;
  total_sessions_planned?: number | null;
  chart_date: string;
  performed_by_id?: string | null;
  performed_by_name: string;
  performed_by_role?: string | null;
  needle_parameters: NeedleParameters;
  energy_parameters: EnergyParameters;
  products_used: ProductsUsedParameters;
  skin_reaction: SkinReactionParameters;
  clinical_notes?: string | null;
  endorsement_notes?: string | null;
  homecare_advice?: string | null;
  next_recommended_date?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface CompleteClientFile {
  client: CustomerProfile;
  summary: ClientFinancialSummary;
  applications: InstallmentApplication[];
  schedules: InstallmentSchedule[];
  payments: UnifiedPaymentRecord[];
  posTransactions: ClientPOSTransaction[];
  posItems: (ClientPOSItem & { sale_reference: string; date: string; branch_name: string })[];
  appointments: ClientAppointmentItem[];
  packages: CustomerPackage[];
  packageRedemptions: PackageRedemption[];
  refundsAdjustments: ClientRefundAdjustment[];
  receipts: ClientReceiptDocument[];
  photos?: CustomerPhotoRecord[];
  waivers?: CustomerWaiverRecord[];
  charts?: ClinicalChartRecord[];
  timeline: ClientActivityTimelineItem[];
  warnings: DataQualityWarning[];
  generated_at: string;
  generated_by: string;
  branch_scope: string;
  date_range?: { from?: string; to?: string };
}
