-- Partial Payment & Down Payment System for Cindyrella POS
-- 1. Extend customer_packages with payment tracking columns
ALTER TABLE public.customer_packages
  ADD COLUMN IF NOT EXISTS reference_number TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS total_price NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_paid NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS remaining_balance NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'FULLY PAID'
    CHECK (payment_status IN ('UNPAID', 'PARTIALLY PAID', 'FULLY PAID'));

-- Backfill existing customer_packages
UPDATE public.customer_packages
SET
  total_price = COALESCE(NULLIF(total_price, 0), price_paid, 0),
  total_paid = COALESCE(NULLIF(total_paid, 0), price_paid, 0),
  remaining_balance = GREATEST(0, COALESCE(NULLIF(total_price, 0), price_paid, 0) - COALESCE(NULLIF(total_paid, 0), price_paid, 0)),
  payment_status = CASE
    WHEN COALESCE(NULLIF(total_paid, 0), price_paid, 0) <= 0 THEN 'UNPAID'
    WHEN COALESCE(NULLIF(total_paid, 0), price_paid, 0) < COALESCE(NULLIF(total_price, 0), price_paid, 0) THEN 'PARTIALLY PAID'
    ELSE 'FULLY PAID'
  END,
  reference_number = COALESCE(reference_number, 'PKG-' || UPPER(SUBSTRING(REPLACE(id::text, '-', ''), 1, 6)))
WHERE total_price = 0 OR reference_number IS NULL;

-- 2. Create package_payments table for down payments, subsequent payments, and refunds
CREATE TABLE IF NOT EXISTS public.package_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id UUID NOT NULL REFERENCES public.customer_packages(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES public.branches(id),
  reference_number TEXT NOT NULL UNIQUE,
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  payment_method TEXT NOT NULL DEFAULT 'cash',
  payment_reference TEXT,
  payment_type TEXT NOT NULL DEFAULT 'subsequent_payment'
    CHECK (payment_type IN ('full_payment', 'down_payment', 'subsequent_payment', 'refund')),
  cashier_id UUID REFERENCES public.staff(id),
  cashier_name TEXT,
  status TEXT NOT NULL DEFAULT 'completed'
    CHECK (status IN ('completed', 'voided', 'refunded')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_package_payments_package_id ON public.package_payments(package_id);
CREATE INDEX IF NOT EXISTS idx_package_payments_customer_id ON public.package_payments(customer_id);
CREATE INDEX IF NOT EXISTS idx_package_payments_branch_id ON public.package_payments(branch_id);
CREATE INDEX IF NOT EXISTS idx_package_payments_created_at ON public.package_payments(created_at);

-- 3. Atomic RPC to record a package payment and prevent overpayment
CREATE OR REPLACE FUNCTION public.record_package_payment(
  p_package_id UUID,
  p_amount NUMERIC,
  p_payment_method TEXT,
  p_payment_reference TEXT DEFAULT NULL,
  p_payment_type TEXT DEFAULT 'subsequent_payment',
  p_cashier_id UUID DEFAULT NULL,
  p_cashier_name TEXT DEFAULT NULL,
  p_branch_id UUID DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_reference_number TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_pkg RECORD;
  v_new_total_paid NUMERIC(12,2);
  v_new_balance NUMERIC(12,2);
  v_new_status TEXT;
  v_ref TEXT;
  v_payment_id UUID;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero.';
  END IF;

  -- Lock package row to prevent concurrent overpayment
  SELECT * INTO v_pkg
  FROM public.customer_packages
  WHERE id = p_package_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Package not found.';
  END IF;

  IF p_payment_type <> 'refund' AND p_amount > v_pkg.remaining_balance THEN
    RAISE EXCEPTION 'Overpayment prevented: amount (%) exceeds remaining balance (%).', p_amount, v_pkg.remaining_balance;
  END IF;

  v_ref := COALESCE(
    NULLIF(TRIM(p_reference_number), ''),
    'PAY-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', ''), 1, 6))
  );

  INSERT INTO public.package_payments (
    package_id, customer_id, branch_id, reference_number,
    amount, payment_method, payment_reference, payment_type,
    cashier_id, cashier_name, status, notes
  ) VALUES (
    p_package_id, v_pkg.customer_id, COALESCE(p_branch_id, v_pkg.branch_id), v_ref,
    p_amount, COALESCE(NULLIF(TRIM(p_payment_method), ''), 'cash'), p_payment_reference, p_payment_type,
    p_cashier_id, p_cashier_name, 'completed', p_notes
  )
  RETURNING id INTO v_payment_id;

  IF p_payment_type = 'refund' THEN
    v_new_total_paid := GREATEST(0, v_pkg.total_paid - p_amount);
  ELSE
    v_new_total_paid := v_pkg.total_paid + p_amount;
  END IF;

  v_new_balance := GREATEST(0, v_pkg.total_price - v_new_total_paid);
  v_new_status := CASE
    WHEN v_new_total_paid <= 0 THEN 'UNPAID'
    WHEN v_new_total_paid < v_pkg.total_price THEN 'PARTIALLY PAID'
    ELSE 'FULLY PAID'
  END;

  UPDATE public.customer_packages
  SET
    total_paid = v_new_total_paid,
    price_paid = v_new_total_paid,
    remaining_balance = v_new_balance,
    payment_status = v_new_status,
    updated_at = NOW()
  WHERE id = p_package_id;

  RETURN jsonb_build_object(
    'payment_id', v_payment_id,
    'payment_reference', v_ref,
    'package_id', p_package_id,
    'package_reference', v_pkg.reference_number,
    'total_price', v_pkg.total_price,
    'total_paid', v_new_total_paid,
    'remaining_balance', v_new_balance,
    'payment_status', v_new_status
  );
END;
$$;
