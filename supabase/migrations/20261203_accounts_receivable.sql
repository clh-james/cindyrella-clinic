-- Accounts receivable ledger for service appointments, packages, and retail sales.
-- Payments are append-only; corrections and refunds are represented by reversals.

ALTER TABLE public.customer_packages
  ADD COLUMN IF NOT EXISTS reference_number TEXT,
  ADD COLUMN IF NOT EXISTS total_price NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_paid NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS remaining_balance NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'FULLY PAID'
    CHECK (payment_status IN ('UNPAID', 'PARTIALLY PAID', 'FULLY PAID'));

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS amount_paid NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  ADD COLUMN IF NOT EXISTS cashier_id UUID REFERENCES public.staff(id) ON DELETE SET NULL;

UPDATE public.appointments
SET amount_paid = amount_due
WHERE payment_status = 'paid' AND amount_paid = 0;

CREATE OR REPLACE FUNCTION public.parse_package_payment_plan(p_notes TEXT)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_json TEXT;
BEGIN
  IF p_notes IS NULL THEN
    RETURN NULL;
  END IF;
  v_json := substring(p_notes from E'\\[PaymentPlan:(\\{[^\\n]*\\})\\]');
  IF v_json IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN v_json::jsonb;
EXCEPTION WHEN invalid_text_representation THEN
  RETURN NULL;
END;
$$;

UPDATE public.customer_packages cp
SET reference_number = 'PKG-' || upper(replace(cp.id::text, '-', ''))
WHERE cp.reference_number IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_packages_reference_number
  ON public.customer_packages(reference_number);

WITH plans AS (
  SELECT id, public.parse_package_payment_plan(notes) AS plan
  FROM public.customer_packages
)
UPDATE public.customer_packages cp
SET total_price = COALESCE(
      NULLIF(CASE WHEN (plans.plan ->> 'total_price') ~ '^[0-9]+([.][0-9]{1,2})?$'
        THEN (plans.plan ->> 'total_price')::numeric END, 0),
      NULLIF(cp.total_price, 0),
      cp.price_paid
    ),
    total_paid = COALESCE(
      CASE WHEN (plans.plan ->> 'total_paid') ~ '^[0-9]+([.][0-9]{1,2})?$'
        THEN (plans.plan ->> 'total_paid')::numeric END,
      NULLIF(cp.total_paid, 0),
      cp.price_paid
    ),
    remaining_balance = GREATEST(0,
      COALESCE(
        NULLIF(CASE WHEN (plans.plan ->> 'total_price') ~ '^[0-9]+([.][0-9]{1,2})?$'
          THEN (plans.plan ->> 'total_price')::numeric END, 0),
        NULLIF(cp.total_price, 0),
        cp.price_paid
      ) - COALESCE(
        CASE WHEN (plans.plan ->> 'total_paid') ~ '^[0-9]+([.][0-9]{1,2})?$'
          THEN (plans.plan ->> 'total_paid')::numeric END,
        NULLIF(cp.total_paid, 0),
        cp.price_paid
      )
    ),
    payment_status = CASE
      WHEN COALESCE(
        CASE WHEN (plans.plan ->> 'total_paid') ~ '^[0-9]+([.][0-9]{1,2})?$'
          THEN (plans.plan ->> 'total_paid')::numeric END,
        NULLIF(cp.total_paid, 0),
        cp.price_paid
      ) <= 0 THEN 'UNPAID'
      WHEN COALESCE(
        CASE WHEN (plans.plan ->> 'total_paid') ~ '^[0-9]+([.][0-9]{1,2})?$'
          THEN (plans.plan ->> 'total_paid')::numeric END,
        NULLIF(cp.total_paid, 0),
        cp.price_paid
      ) < COALESCE(
        NULLIF(CASE WHEN (plans.plan ->> 'total_price') ~ '^[0-9]+([.][0-9]{1,2})?$'
          THEN (plans.plan ->> 'total_price')::numeric END, 0),
        NULLIF(cp.total_price, 0),
        cp.price_paid
      ) THEN 'PARTIALLY PAID'
      ELSE 'FULLY PAID'
    END
FROM plans
WHERE cp.id = plans.id;

CREATE TABLE IF NOT EXISTS public.customer_receivables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  branch_id UUID REFERENCES public.branches(id) ON DELETE RESTRICT,
  source_type TEXT NOT NULL CHECK (source_type IN ('appointment', 'customer_package', 'pos_sale')),
  appointment_id UUID REFERENCES public.appointments(id) ON DELETE RESTRICT,
  customer_package_id UUID REFERENCES public.customer_packages(id) ON DELETE RESTRICT,
  pos_sale_id UUID REFERENCES public.pos_sales(id) ON DELETE RESTRICT,
  original_reference TEXT NOT NULL,
  description TEXT NOT NULL,
  original_amount NUMERIC(12,2) NOT NULL CHECK (original_amount >= 0),
  purchase_date TIMESTAMPTZ NOT NULL DEFAULT now(),
  due_date DATE,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'cancelled')),
  created_by UUID REFERENCES public.staff(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (source_type = 'appointment' AND appointment_id IS NOT NULL AND customer_package_id IS NULL AND pos_sale_id IS NULL)
    OR (source_type = 'customer_package' AND appointment_id IS NULL AND customer_package_id IS NOT NULL AND pos_sale_id IS NULL)
    OR (source_type = 'pos_sale' AND appointment_id IS NULL AND customer_package_id IS NULL AND pos_sale_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_receivables_appointment
  ON public.customer_receivables(appointment_id) WHERE appointment_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_receivables_package
  ON public.customer_receivables(customer_package_id) WHERE customer_package_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_receivables_pos_sale
  ON public.customer_receivables(pos_sale_id) WHERE pos_sale_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customer_receivables_customer ON public.customer_receivables(customer_id);
CREATE INDEX IF NOT EXISTS idx_customer_receivables_branch ON public.customer_receivables(branch_id);
CREATE INDEX IF NOT EXISTS idx_customer_receivables_due_date ON public.customer_receivables(due_date);

CREATE TABLE IF NOT EXISTS public.customer_receivable_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receivable_id UUID NOT NULL REFERENCES public.customer_receivables(id) ON DELETE RESTRICT,
  payment_reference TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'gcash', 'bank_transfer', 'card')),
  payment_date TIMESTAMPTZ NOT NULL DEFAULT now(),
  branch_id UUID REFERENCES public.branches(id) ON DELETE RESTRICT,
  cashier_id UUID REFERENCES public.staff(id) ON DELETE SET NULL,
  cashier_name TEXT NOT NULL,
  receipt_type TEXT NOT NULL CHECK (receipt_type IN ('PAYMENT RECEIPT', 'DOWN PAYMENT RECEIPT')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customer_receivable_payments_receivable
  ON public.customer_receivable_payments(receivable_id, payment_date);
CREATE INDEX IF NOT EXISTS idx_customer_receivable_payments_branch
  ON public.customer_receivable_payments(branch_id, payment_date);

CREATE TABLE IF NOT EXISTS public.customer_receivable_reversals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id UUID NOT NULL UNIQUE REFERENCES public.customer_receivable_payments(id) ON DELETE RESTRICT,
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  reason TEXT NOT NULL,
  approved_by UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.customer_receivable_adjustments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receivable_id UUID NOT NULL REFERENCES public.customer_receivables(id) ON DELETE RESTRICT,
  amount NUMERIC(12,2) NOT NULL CHECK (amount <> 0),
  reason TEXT NOT NULL,
  created_by UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  approved_by UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.customer_receivable_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receivable_id UUID REFERENCES public.customer_receivables(id) ON DELETE SET NULL,
  payment_id UUID REFERENCES public.customer_receivable_payments(id) ON DELETE SET NULL,
  actor_id UUID REFERENCES public.staff(id) ON DELETE SET NULL,
  branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.prevent_ar_ledger_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'A/R ledger history is immutable; add a reversal or adjustment instead.';
END;
$$;

DROP TRIGGER IF EXISTS customer_receivable_payments_immutable ON public.customer_receivable_payments;
CREATE TRIGGER customer_receivable_payments_immutable
  BEFORE UPDATE OR DELETE ON public.customer_receivable_payments
  FOR EACH ROW EXECUTE FUNCTION public.prevent_ar_ledger_mutation();

DROP TRIGGER IF EXISTS customer_receivable_reversals_immutable ON public.customer_receivable_reversals;
CREATE TRIGGER customer_receivable_reversals_immutable
  BEFORE UPDATE OR DELETE ON public.customer_receivable_reversals
  FOR EACH ROW EXECUTE FUNCTION public.prevent_ar_ledger_mutation();

DROP TRIGGER IF EXISTS customer_receivable_adjustments_immutable ON public.customer_receivable_adjustments;
CREATE TRIGGER customer_receivable_adjustments_immutable
  BEFORE UPDATE OR DELETE ON public.customer_receivable_adjustments
  FOR EACH ROW EXECUTE FUNCTION public.prevent_ar_ledger_mutation();

CREATE OR REPLACE FUNCTION public.guard_customer_receivable_payment()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_receivable public.customer_receivables%ROWTYPE;
  v_paid NUMERIC(12,2);
  v_reversed NUMERIC(12,2);
  v_adjustments NUMERIC(12,2);
  v_source_status TEXT;
BEGIN
  SELECT * INTO v_receivable
  FROM public.customer_receivables
  WHERE id = NEW.receivable_id
  FOR UPDATE;

  IF NOT FOUND OR v_receivable.state <> 'open' THEN
    RAISE EXCEPTION 'Receivable is unavailable for collection.';
  END IF;

  IF NEW.branch_id IS DISTINCT FROM v_receivable.branch_id THEN
    RAISE EXCEPTION 'Payment branch does not match the receivable branch.';
  END IF;

  IF v_receivable.source_type = 'appointment' THEN
    SELECT payment_status INTO v_source_status
    FROM public.appointments WHERE id = v_receivable.appointment_id;
    IF v_source_status IN ('voided', 'refunded', 'cancelled') THEN
      RAISE EXCEPTION 'Cannot collect against a voided, refunded, or cancelled transaction.';
    END IF;
  ELSIF v_receivable.source_type = 'customer_package' THEN
    SELECT status INTO v_source_status
    FROM public.customer_packages WHERE id = v_receivable.customer_package_id;
    IF v_source_status = 'cancelled' THEN
      RAISE EXCEPTION 'Cannot collect against a cancelled package.';
    END IF;
  ELSIF v_receivable.source_type = 'pos_sale' THEN
    SELECT status INTO v_source_status
    FROM public.pos_sales WHERE id = v_receivable.pos_sale_id;
    IF v_source_status IN ('voided', 'refunded') THEN
      RAISE EXCEPTION 'Cannot collect against a voided or refunded transaction.';
    END IF;
  END IF;

  SELECT COALESCE(SUM(p.amount), 0) INTO v_paid
  FROM public.customer_receivable_payments p
  WHERE p.receivable_id = NEW.receivable_id;
  SELECT COALESCE(SUM(r.amount), 0) INTO v_reversed
  FROM public.customer_receivable_reversals r
  JOIN public.customer_receivable_payments p ON p.id = r.payment_id
  WHERE p.receivable_id = NEW.receivable_id;
  SELECT COALESCE(SUM(a.amount), 0) INTO v_adjustments
  FROM public.customer_receivable_adjustments a
  WHERE a.receivable_id = NEW.receivable_id;

  IF NEW.amount > v_receivable.original_amount - v_paid + v_reversed + v_adjustments THEN
    RAISE EXCEPTION 'Payment exceeds the outstanding balance.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS customer_receivable_payment_guard ON public.customer_receivable_payments;
CREATE TRIGGER customer_receivable_payment_guard
  BEFORE INSERT ON public.customer_receivable_payments
  FOR EACH ROW EXECUTE FUNCTION public.guard_customer_receivable_payment();

CREATE OR REPLACE FUNCTION public.guard_customer_receivable_reversal()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_payment_amount NUMERIC(12,2);
  v_role TEXT;
BEGIN
  SELECT amount INTO v_payment_amount
  FROM public.customer_receivable_payments
  WHERE id = NEW.payment_id
  FOR UPDATE;

  IF NOT FOUND OR NEW.amount <> v_payment_amount THEN
    RAISE EXCEPTION 'A/R payment reversals must reverse the full original payment amount.';
  END IF;

  SELECT r.name INTO v_role
  FROM public.staff s JOIN public.roles r ON r.id = s.role_id
  WHERE s.id = NEW.approved_by AND s.is_active = true;

  IF v_role NOT IN ('super_admin', 'admin', 'manager') THEN
    RAISE EXCEPTION 'Only an active manager or administrator may approve an A/R reversal.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS customer_receivable_reversal_guard ON public.customer_receivable_reversals;
CREATE TRIGGER customer_receivable_reversal_guard
  BEFORE INSERT ON public.customer_receivable_reversals
  FOR EACH ROW EXECUTE FUNCTION public.guard_customer_receivable_reversal();

CREATE OR REPLACE FUNCTION public.sync_customer_receivable_source_state()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_receivable_id UUID;
  v_branch_id UUID;
  v_source_id UUID;
  v_new_state TEXT;
  v_status TEXT;
BEGIN
  IF TG_TABLE_NAME = 'appointments' THEN
    v_source_id := NEW.id;
    v_status := NEW.payment_status::text;
    IF v_status IN ('voided', 'refunded') THEN
      v_new_state := 'cancelled';
    END IF;
    SELECT id, branch_id INTO v_receivable_id, v_branch_id
    FROM public.customer_receivables WHERE appointment_id = v_source_id;
  ELSIF TG_TABLE_NAME = 'customer_packages' THEN
    v_source_id := NEW.id;
    v_status := NEW.status::text;
    IF v_status = 'cancelled' THEN
      v_new_state := 'cancelled';
    END IF;
    SELECT id, branch_id INTO v_receivable_id, v_branch_id
    FROM public.customer_receivables WHERE customer_package_id = v_source_id;
  ELSE
    v_source_id := NEW.id;
    v_status := NEW.status::text;
    IF v_status IN ('voided', 'refunded') THEN
      v_new_state := 'cancelled';
    END IF;
    SELECT id, branch_id INTO v_receivable_id, v_branch_id
    FROM public.customer_receivables WHERE pos_sale_id = v_source_id;
  END IF;

  IF v_new_state IS NOT NULL AND v_receivable_id IS NOT NULL THEN
    UPDATE public.customer_receivables SET state = v_new_state, updated_at = now()
    WHERE id = v_receivable_id AND state <> v_new_state;
    INSERT INTO public.customer_receivable_audit_logs (
      receivable_id, branch_id, action, details
    ) VALUES (
      v_receivable_id, v_branch_id, 'SOURCE_CANCELLED',
      jsonb_build_object('source_type', TG_TABLE_NAME, 'source_id', v_source_id, 'source_status', v_status)
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS appointments_sync_customer_receivable ON public.appointments;
CREATE TRIGGER appointments_sync_customer_receivable
  AFTER UPDATE OF payment_status ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.sync_customer_receivable_source_state();
DROP TRIGGER IF EXISTS packages_sync_customer_receivable ON public.customer_packages;
CREATE TRIGGER packages_sync_customer_receivable
  AFTER UPDATE OF status ON public.customer_packages
  FOR EACH ROW EXECUTE FUNCTION public.sync_customer_receivable_source_state();
DROP TRIGGER IF EXISTS pos_sales_sync_customer_receivable ON public.pos_sales;
CREATE TRIGGER pos_sales_sync_customer_receivable
  AFTER UPDATE OF status ON public.pos_sales
  FOR EACH ROW EXECUTE FUNCTION public.sync_customer_receivable_source_state();

CREATE OR REPLACE FUNCTION public.create_customer_receivable(
  p_source_type TEXT,
  p_appointment_id UUID DEFAULT NULL,
  p_customer_package_id UUID DEFAULT NULL,
  p_pos_sale_id UUID DEFAULT NULL,
  p_original_amount NUMERIC DEFAULT NULL,
  p_description TEXT DEFAULT NULL,
  p_due_date DATE DEFAULT NULL,
  p_created_by UUID DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer_id UUID;
  v_branch_id UUID;
  v_reference TEXT;
  v_actual_amount NUMERIC(12,2);
  v_actual_description TEXT;
  v_receivable_id UUID;
  v_package_paid NUMERIC(12,2) := 0;
  v_package_created_at TIMESTAMPTZ;
  v_source_created_at TIMESTAMPTZ;
  v_package_plan JSONB;
  v_plan_payment JSONB;
  v_package_payment_amount NUMERIC(12,2);
  v_imported_payment_total NUMERIC(12,2);
  v_payment_index INTEGER;
  v_payment_method TEXT;
BEGIN
  IF auth.uid() IS NOT NULL
    AND NOT public.has_permission(auth.uid(), 'accounts_receivable.collect')
    AND NOT public.has_permission(auth.uid(), 'pos.create_sale')
    AND NOT (
      p_source_type = 'customer_package'
      AND public.has_permission(auth.uid(), 'packages.create')
    ) THEN
    RAISE EXCEPTION 'Not authorized to create an A/R record.';
  END IF;

  IF p_source_type = 'appointment' THEN
    SELECT a.customer_id, a.branch_id, a.reference_number, a.amount_due, COALESCE(p_description, t.name, a.reference_number), a.created_at
      INTO v_customer_id, v_branch_id, v_reference, v_actual_amount, v_actual_description, v_source_created_at
    FROM public.appointments a
    LEFT JOIN public.treatments t ON t.id = a.treatment_id
    WHERE a.id = p_appointment_id AND a.payment_status NOT IN ('voided', 'refunded')
    FOR UPDATE OF a;
  ELSIF p_source_type = 'customer_package' THEN
    SELECT cp.customer_id, cp.branch_id,
      COALESCE(
        public.parse_package_payment_plan(cp.notes) ->> 'reference_number',
        cp.reference_number,
        'PKG-' || upper(left(replace(cp.id::text, '-', ''), 6))
      ),
      COALESCE(NULLIF(cp.total_price, 0), cp.price_paid),
      COALESCE(p_description, cp.package_name),
      COALESCE(NULLIF(cp.total_paid, 0), cp.price_paid),
      cp.created_at
      INTO v_customer_id, v_branch_id, v_reference, v_actual_amount, v_actual_description, v_package_paid, v_package_created_at
    FROM public.customer_packages cp
    WHERE cp.id = p_customer_package_id AND cp.status <> 'cancelled'
    FOR UPDATE OF cp;
  ELSIF p_source_type = 'pos_sale' THEN
    SELECT s.customer_id, s.branch_id, s.reference_number, s.total_amount, COALESCE(p_description, 'Retail sale'), s.created_at
      INTO v_customer_id, v_branch_id, v_reference, v_actual_amount, v_actual_description, v_source_created_at
    FROM public.pos_sales s
    WHERE s.id = p_pos_sale_id AND s.status NOT IN ('voided', 'refunded')
    FOR UPDATE OF s;
  ELSE
    RAISE EXCEPTION 'Unsupported receivable source type.';
  END IF;
  v_source_created_at := COALESCE(v_source_created_at, v_package_created_at, now());
  IF p_source_type = 'customer_package' THEN
    SELECT public.parse_package_payment_plan(notes) INTO v_package_plan
    FROM public.customer_packages WHERE id = p_customer_package_id;
    IF COALESCE(v_package_plan ->> 'total_price', '') ~ '^[0-9]+([.][0-9]{1,2})?$' THEN
      v_actual_amount := (v_package_plan ->> 'total_price')::numeric;
    END IF;
    IF COALESCE(v_package_plan ->> 'total_paid', '') ~ '^[0-9]+([.][0-9]{1,2})?$' THEN
      v_package_paid := (v_package_plan ->> 'total_paid')::numeric;
    END IF;
    v_package_paid := LEAST(GREATEST(COALESCE(v_package_paid, 0), 0), v_actual_amount);
    UPDATE public.customer_packages
    SET total_price = v_actual_amount,
        total_paid = v_package_paid,
        price_paid = v_package_paid,
        remaining_balance = GREATEST(0, v_actual_amount - v_package_paid),
        payment_status = CASE
          WHEN v_package_paid <= 0 THEN 'UNPAID'
          WHEN v_package_paid < v_actual_amount THEN 'PARTIALLY PAID'
          ELSE 'FULLY PAID'
        END,
        updated_at = now()
    WHERE id = p_customer_package_id;
  END IF;

  IF v_customer_id IS NULL OR v_reference IS NULL THEN
    RAISE EXCEPTION 'Source transaction not found or is not eligible for collection.';
  END IF;
  IF auth.uid() IS NOT NULL AND p_created_by IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'The creator must match the authenticated staff member.';
  END IF;
  IF auth.uid() IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.staff s JOIN public.roles r ON r.id = s.role_id
      WHERE s.id = auth.uid() AND r.name IN ('super_admin', 'admin')
    )
    AND v_branch_id IS DISTINCT FROM (
      SELECT s.branch_id FROM public.staff s WHERE s.id = auth.uid()
    ) THEN
    RAISE EXCEPTION 'Forbidden: You can only create receivables assigned to your branch.';
  END IF;
  IF p_original_amount IS NOT NULL AND p_original_amount <> v_actual_amount THEN
    RAISE EXCEPTION 'Receivable amount does not match the source transaction.';
  END IF;
  IF v_actual_amount <= 0 THEN
    RAISE EXCEPTION 'Receivable amount must be greater than zero.';
  END IF;

  INSERT INTO public.customer_receivables (
    customer_id, branch_id, source_type, appointment_id, customer_package_id, pos_sale_id,
    original_reference, description, original_amount, purchase_date, due_date, created_by
  ) VALUES (
    v_customer_id, v_branch_id, p_source_type, p_appointment_id, p_customer_package_id, p_pos_sale_id,
    v_reference, v_actual_description, v_actual_amount, v_source_created_at, p_due_date, p_created_by
  )
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_receivable_id;

  IF v_receivable_id IS NULL THEN
    SELECT id INTO v_receivable_id
    FROM public.customer_receivables
    WHERE (p_appointment_id IS NOT NULL AND appointment_id = p_appointment_id)
       OR (p_customer_package_id IS NOT NULL AND customer_package_id = p_customer_package_id)
       OR (p_pos_sale_id IS NOT NULL AND pos_sale_id = p_pos_sale_id)
    LIMIT 1;
  END IF;

  IF v_receivable_id IS NULL THEN
    RAISE EXCEPTION 'Failed to create or locate receivable.';
  END IF;

  IF p_source_type = 'customer_package'
    AND v_package_paid > 0
    AND NOT EXISTS (
      SELECT 1 FROM public.customer_receivable_payments
      WHERE receivable_id = v_receivable_id
    ) THEN
    v_imported_payment_total := 0;
    v_payment_index := 0;

    FOR v_plan_payment IN
      SELECT item
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(v_package_plan -> 'payments') = 'array'
          THEN v_package_plan -> 'payments'
          ELSE '[]'::jsonb
        END
      ) AS payment_items(item)
    LOOP
      v_payment_index := v_payment_index + 1;
      IF COALESCE(v_plan_payment ->> 'status', 'completed') <> 'completed'
        OR COALESCE(v_plan_payment ->> 'amount', '') !~ '^[0-9]+([.][0-9]{1,2})?$' THEN
        CONTINUE;
      END IF;

      v_package_payment_amount := (v_plan_payment ->> 'amount')::numeric;
      IF v_package_payment_amount <= 0 THEN
        CONTINUE;
      END IF;
      IF v_imported_payment_total + v_package_payment_amount > LEAST(v_package_paid, v_actual_amount) THEN
        RAISE EXCEPTION 'Package payment plan exceeds the recorded paid amount for package %.', p_customer_package_id;
      END IF;

      v_payment_method := CASE v_plan_payment ->> 'payment_method'
        WHEN 'gcash' THEN 'gcash'
        WHEN 'bank_transfer' THEN 'bank_transfer'
        WHEN 'card' THEN 'card'
        WHEN 'credit_card' THEN 'card'
        ELSE 'cash'
      END;

      INSERT INTO public.customer_receivable_payments (
        receivable_id, payment_reference, idempotency_key, amount, payment_method,
        payment_date, branch_id, cashier_name, receipt_type, notes
      ) VALUES (
        v_receivable_id,
        'AR-IMPORT-' || v_receivable_id::text || '-' || v_payment_index::text,
        'package-import-' || v_receivable_id::text || '-' || v_payment_index::text,
        v_package_payment_amount,
        v_payment_method,
        CASE
          WHEN COALESCE(v_plan_payment ->> 'created_at', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
            THEN (v_plan_payment ->> 'created_at')::timestamptz
          ELSE v_package_created_at
        END,
        v_branch_id,
        COALESCE(NULLIF(v_plan_payment ->> 'cashier_name', ''), 'Imported package payment'),
        CASE
          WHEN v_imported_payment_total = 0 AND v_package_payment_amount < v_actual_amount
            THEN 'DOWN PAYMENT RECEIPT'
          ELSE 'PAYMENT RECEIPT'
        END,
        COALESCE(v_plan_payment ->> 'notes', 'Imported from the existing package payment plan.')
      );
      v_imported_payment_total := v_imported_payment_total + v_package_payment_amount;
    END LOOP;

    IF v_imported_payment_total < LEAST(v_package_paid, v_actual_amount) THEN
      v_payment_method := CASE v_package_plan -> 'payments' -> 0 ->> 'payment_method'
        WHEN 'gcash' THEN 'gcash'
        WHEN 'bank_transfer' THEN 'bank_transfer'
        WHEN 'card' THEN 'card'
        WHEN 'credit_card' THEN 'card'
        ELSE 'cash'
      END;
      INSERT INTO public.customer_receivable_payments (
        receivable_id, payment_reference, idempotency_key, amount, payment_method,
        payment_date, branch_id, cashier_name, receipt_type, notes
      ) VALUES (
        v_receivable_id,
        'AR-IMPORT-' || v_receivable_id::text || '-summary',
        'package-import-' || v_receivable_id::text || '-summary',
        LEAST(v_package_paid, v_actual_amount) - v_imported_payment_total,
        v_payment_method,
        v_package_created_at,
        v_branch_id,
        'Imported package payment',
        CASE
          WHEN v_imported_payment_total = 0 AND v_package_paid < v_actual_amount
            THEN 'DOWN PAYMENT RECEIPT'
          ELSE 'PAYMENT RECEIPT'
        END,
        'Imported balance of payments from the existing package payment plan.'
      );
    END IF;

    INSERT INTO public.customer_receivable_audit_logs (
      receivable_id, branch_id, action, details
    ) VALUES (
      v_receivable_id, v_branch_id, 'PACKAGE_PAYMENT_IMPORTED',
      jsonb_build_object(
        'amount', LEAST(v_package_paid, v_actual_amount),
        'imported_payment_count', v_payment_index
      )
    );
  END IF;
  RETURN v_receivable_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_customer_receivable_payment(
  p_receivable_id UUID,
  p_amount NUMERIC,
  p_payment_method TEXT,
  p_payment_date TIMESTAMPTZ,
  p_cashier_id UUID,
  p_cashier_name TEXT,
  p_idempotency_key TEXT,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_receivable public.customer_receivables%ROWTYPE;
  v_payment_id UUID;
  v_reference TEXT;
  v_receipt_type TEXT;
  v_balance NUMERIC(12,2);
  v_paid NUMERIC(12,2);
  v_reversed NUMERIC(12,2);
  v_adjustments NUMERIC(12,2);
  v_is_new_payment BOOLEAN := false;
  v_existing_payment public.customer_receivable_payments%ROWTYPE;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero.';
  END IF;
  IF p_idempotency_key IS NULL OR length(trim(p_idempotency_key)) < 8 THEN
    RAISE EXCEPTION 'A valid payment idempotency key is required.';
  END IF;
  IF p_payment_method NOT IN ('cash', 'gcash', 'bank_transfer', 'card') THEN
    RAISE EXCEPTION 'Unsupported payment method.';
  END IF;
  IF auth.uid() IS NOT NULL
    AND NOT public.has_permission(auth.uid(), 'accounts_receivable.collect') THEN
    RAISE EXCEPTION 'Not authorized to collect A/R payments.';
  END IF;
  IF auth.uid() IS NOT NULL AND p_cashier_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'The cashier must match the authenticated staff member.';
  END IF;

  SELECT * INTO v_receivable
  FROM public.customer_receivables WHERE id = p_receivable_id FOR UPDATE;
  IF NOT FOUND OR v_receivable.state <> 'open' THEN
    RAISE EXCEPTION 'Receivable is unavailable for collection.';
  END IF;
  IF auth.uid() IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.staff s JOIN public.roles r ON r.id = s.role_id
      WHERE s.id = auth.uid() AND r.name IN ('super_admin', 'admin')
    )
    AND v_receivable.branch_id IS DISTINCT FROM (
      SELECT s.branch_id FROM public.staff s WHERE s.id = auth.uid()
    ) THEN
    RAISE EXCEPTION 'Forbidden: You can only collect receivables assigned to your branch.';
  END IF;

  SELECT * INTO v_existing_payment
  FROM public.customer_receivable_payments
  WHERE idempotency_key = p_idempotency_key;
  v_payment_id := v_existing_payment.id;
  v_reference := v_existing_payment.payment_reference;

  IF v_payment_id IS NULL THEN
    v_reference := 'AR-' || upper(left(replace(gen_random_uuid()::text, '-', ''), 10));
    v_receipt_type := CASE
      WHEN COALESCE((
        SELECT SUM(amount) FROM public.customer_receivable_payments
        WHERE receivable_id = p_receivable_id
      ), 0) = 0 AND p_amount < v_receivable.original_amount
      THEN 'DOWN PAYMENT RECEIPT'
      ELSE 'PAYMENT RECEIPT'
    END;

    INSERT INTO public.customer_receivable_payments (
      receivable_id, payment_reference, idempotency_key, amount, payment_method,
      payment_date, branch_id, cashier_id, cashier_name, receipt_type, notes
    ) VALUES (
      p_receivable_id, v_reference, p_idempotency_key, p_amount, p_payment_method,
      COALESCE(p_payment_date, now()), v_receivable.branch_id, p_cashier_id,
      p_cashier_name, v_receipt_type, p_notes
    ) RETURNING id INTO v_payment_id;
    v_is_new_payment := true;

    INSERT INTO public.customer_receivable_audit_logs (
      receivable_id, payment_id, actor_id, branch_id, action, details
    ) VALUES (
      p_receivable_id, v_payment_id, p_cashier_id, v_receivable.branch_id,
      'PAYMENT_CREATED',
      jsonb_build_object('amount', p_amount, 'payment_method', p_payment_method, 'reference', v_reference)
    );
  ELSE
    IF v_existing_payment.receivable_id <> p_receivable_id
      OR v_existing_payment.amount <> p_amount
      OR v_existing_payment.payment_method <> p_payment_method THEN
      RAISE EXCEPTION 'The idempotency key was already used for a different payment.';
    END IF;
    SELECT receipt_type INTO v_receipt_type
    FROM public.customer_receivable_payments WHERE id = v_payment_id;
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO v_paid
  FROM public.customer_receivable_payments WHERE receivable_id = p_receivable_id;
  SELECT COALESCE(SUM(r.amount), 0) INTO v_reversed
  FROM public.customer_receivable_reversals r
  JOIN public.customer_receivable_payments p ON p.id = r.payment_id
  WHERE p.receivable_id = p_receivable_id;
  SELECT COALESCE(SUM(amount), 0) INTO v_adjustments
  FROM public.customer_receivable_adjustments WHERE receivable_id = p_receivable_id;
  v_balance := GREATEST(0, v_receivable.original_amount - v_paid + v_reversed + v_adjustments);

  IF v_receivable.source_type = 'appointment' THEN
    UPDATE public.appointments
    SET amount_paid = GREATEST(0, v_paid - v_reversed),
        payment_status = CASE
          WHEN v_paid - v_reversed >= v_receivable.original_amount THEN 'paid'::public.payment_status
          WHEN v_paid - v_reversed <= 0 THEN 'pending'::public.payment_status
          ELSE 'partially_paid'::public.payment_status
        END
    WHERE id = v_receivable.appointment_id;
  ELSIF v_receivable.source_type = 'customer_package' THEN
    DECLARE
      v_plan JSONB;
      v_clean_notes TEXT;
      v_new_payment JSONB;
      v_package_notes TEXT;
    BEGIN
      SELECT public.parse_package_payment_plan(notes) INTO v_plan
      FROM public.customer_packages
      WHERE id = v_receivable.customer_package_id;

      v_plan := COALESCE(v_plan, jsonb_build_object(
        'reference_number', v_receivable.original_reference,
        'total_price', v_receivable.original_amount,
        'total_paid', 0,
        'remaining_balance', v_receivable.original_amount,
        'payment_status', 'UNPAID',
        'payments', '[]'::jsonb
      ));
      v_new_payment := jsonb_build_object(
        'id', v_payment_id,
        'reference_number', v_reference,
        'amount', p_amount,
        'payment_method', p_payment_method,
        'payment_type', CASE WHEN v_paid - p_amount - v_reversed <= 0 THEN 'down_payment' ELSE 'subsequent_payment' END,
        'cashier_id', p_cashier_id,
        'cashier_name', p_cashier_name,
        'status', 'completed',
        'notes', p_notes,
        'created_at', COALESCE(p_payment_date, now())
      );
      v_plan := jsonb_set(v_plan, '{total_price}', to_jsonb(v_receivable.original_amount), true);
      v_plan := jsonb_set(v_plan, '{total_paid}', to_jsonb(v_paid - v_reversed), true);
      v_plan := jsonb_set(v_plan, '{remaining_balance}', to_jsonb(v_balance), true);
      v_plan := jsonb_set(v_plan, '{payment_status}', to_jsonb(
        CASE WHEN v_paid - v_reversed <= 0 THEN 'UNPAID'
             WHEN v_paid - v_reversed < v_receivable.original_amount THEN 'PARTIALLY PAID'
             ELSE 'FULLY PAID' END
      ), true);
      IF v_is_new_payment THEN
        v_plan := jsonb_set(v_plan, '{payments}', COALESCE(v_plan -> 'payments', '[]'::jsonb) || v_new_payment, true);
      END IF;

      SELECT regexp_replace(COALESCE(notes, ''), E'\\n?\\[PaymentPlan:[^\\n]*\\]', '', 'g')
        INTO v_clean_notes
      FROM public.customer_packages WHERE id = v_receivable.customer_package_id;
      v_package_notes := concat_ws(E'\\n', NULLIF(trim(v_clean_notes), ''), '[PaymentPlan:' || v_plan::text || ']');
      UPDATE public.customer_packages
      SET total_price = v_receivable.original_amount,
          total_paid = v_paid - v_reversed,
          price_paid = v_paid - v_reversed,
          remaining_balance = v_balance,
          payment_status = CASE
            WHEN v_paid - v_reversed <= 0 THEN 'UNPAID'
            WHEN v_paid - v_reversed < v_receivable.original_amount THEN 'PARTIALLY PAID'
            ELSE 'FULLY PAID'
          END,
          notes = v_package_notes,
          updated_at = now()
      WHERE id = v_receivable.customer_package_id;
    END;
  END IF;

  RETURN jsonb_build_object(
    'payment_id', v_payment_id,
    'payment_reference', v_reference,
    'receipt_type', v_receipt_type,
    'receivable_id', p_receivable_id,
    'original_reference', v_receivable.original_reference,
    'original_amount', v_receivable.original_amount,
    'paid_total', v_paid - v_reversed,
    'remaining_balance', v_balance
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.reverse_customer_receivable_payment(
  p_payment_id UUID,
  p_reason TEXT,
  p_approved_by UUID,
  p_approved_by_name TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_receivable public.customer_receivables%ROWTYPE;
  v_payment public.customer_receivable_payments%ROWTYPE;
  v_paid NUMERIC(12,2);
  v_reversed NUMERIC(12,2);
  v_adjustments NUMERIC(12,2);
  v_balance NUMERIC(12,2);
  v_plan JSONB;
  v_clean_notes TEXT;
BEGIN
  IF p_reason IS NULL OR length(trim(p_reason)) < 5 THEN
    RAISE EXCEPTION 'Provide a clear reason for the reversal.';
  END IF;
  IF auth.uid() IS NOT NULL
    AND NOT public.has_permission(auth.uid(), 'accounts_receivable.adjust') THEN
    RAISE EXCEPTION 'Not authorized to reverse A/R payments.';
  END IF;
  IF auth.uid() IS NOT NULL AND p_approved_by IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'The approver must match the authenticated staff member.';
  END IF;

  SELECT r.* INTO v_receivable
  FROM public.customer_receivables r
  JOIN public.customer_receivable_payments p ON p.receivable_id = r.id
  WHERE p.id = p_payment_id
  FOR UPDATE OF r;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment record not found.';
  END IF;

  SELECT * INTO v_payment
  FROM public.customer_receivable_payments
  WHERE id = p_payment_id;

  IF auth.uid() IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.staff s JOIN public.roles ro ON ro.id = s.role_id
      WHERE s.id = auth.uid() AND ro.name IN ('super_admin', 'admin')
    )
    AND v_receivable.branch_id IS DISTINCT FROM (
      SELECT s.branch_id FROM public.staff s WHERE s.id = auth.uid()
    ) THEN
    RAISE EXCEPTION 'Forbidden: You can only reverse receivables assigned to your branch.';
  END IF;

  INSERT INTO public.customer_receivable_reversals (payment_id, amount, reason, approved_by)
  VALUES (v_payment.id, v_payment.amount, trim(p_reason), p_approved_by);

  INSERT INTO public.customer_receivable_audit_logs (
    receivable_id, payment_id, actor_id, branch_id, action, details
  ) VALUES (
    v_receivable.id, v_payment.id, p_approved_by, v_receivable.branch_id,
    'PAYMENT_REVERSED',
    jsonb_build_object('amount', v_payment.amount, 'reason', trim(p_reason), 'approved_by', p_approved_by_name)
  );

  SELECT COALESCE(SUM(amount), 0) INTO v_paid
  FROM public.customer_receivable_payments WHERE receivable_id = v_receivable.id;
  SELECT COALESCE(SUM(rv.amount), 0) INTO v_reversed
  FROM public.customer_receivable_reversals rv
  JOIN public.customer_receivable_payments p ON p.id = rv.payment_id
  WHERE p.receivable_id = v_receivable.id;
  SELECT COALESCE(SUM(amount), 0) INTO v_adjustments
  FROM public.customer_receivable_adjustments WHERE receivable_id = v_receivable.id;
  v_balance := GREATEST(0, v_receivable.original_amount - v_paid + v_reversed + v_adjustments);

  IF v_receivable.source_type = 'appointment' THEN
    UPDATE public.appointments
    SET amount_paid = GREATEST(0, v_paid - v_reversed),
        payment_status = CASE
          WHEN v_paid - v_reversed >= v_receivable.original_amount THEN 'paid'::public.payment_status
          WHEN v_paid - v_reversed <= 0 THEN 'pending'::public.payment_status
          ELSE 'partially_paid'::public.payment_status
        END
    WHERE id = v_receivable.appointment_id;
  ELSIF v_receivable.source_type = 'customer_package' THEN
    SELECT public.parse_package_payment_plan(notes) INTO v_plan
    FROM public.customer_packages WHERE id = v_receivable.customer_package_id;
    v_plan := COALESCE(v_plan, jsonb_build_object(
      'reference_number', v_receivable.original_reference,
      'total_price', v_receivable.original_amount,
      'payments', '[]'::jsonb
    ));
    v_plan := jsonb_set(v_plan, '{total_price}', to_jsonb(v_receivable.original_amount), true);
    v_plan := jsonb_set(v_plan, '{total_paid}', to_jsonb(GREATEST(0, v_paid - v_reversed)), true);
    v_plan := jsonb_set(v_plan, '{remaining_balance}', to_jsonb(v_balance), true);
    v_plan := jsonb_set(v_plan, '{payment_status}', to_jsonb(
      CASE WHEN v_paid - v_reversed <= 0 THEN 'UNPAID'
           WHEN v_paid - v_reversed < v_receivable.original_amount THEN 'PARTIALLY PAID'
           ELSE 'FULLY PAID' END
    ), true);
    v_plan := jsonb_set(v_plan, '{payments}', COALESCE((
      SELECT jsonb_agg(
        CASE WHEN item ->> 'id' = p_payment_id::text
          THEN jsonb_set(item, '{status}', '"reversed"'::jsonb, true)
          ELSE item END
      )
      FROM jsonb_array_elements(COALESCE(v_plan -> 'payments', '[]'::jsonb)) AS entries(item)
    ), '[]'::jsonb), true);
    SELECT regexp_replace(COALESCE(notes, ''), E'\\n?\\[PaymentPlan:[^\\n]*\\]', '', 'g')
      INTO v_clean_notes
    FROM public.customer_packages WHERE id = v_receivable.customer_package_id;
    UPDATE public.customer_packages
    SET total_price = v_receivable.original_amount,
        total_paid = GREATEST(0, v_paid - v_reversed),
        price_paid = GREATEST(0, v_paid - v_reversed),
        remaining_balance = v_balance,
        payment_status = CASE WHEN v_paid - v_reversed <= 0 THEN 'UNPAID'
                              WHEN v_paid - v_reversed < v_receivable.original_amount THEN 'PARTIALLY PAID'
                              ELSE 'FULLY PAID' END,
        notes = concat_ws(E'\\n', NULLIF(trim(v_clean_notes), ''), '[PaymentPlan:' || v_plan::text || ']'),
        updated_at = now()
    WHERE id = v_receivable.customer_package_id;
  END IF;

  RETURN jsonb_build_object('success', true, 'balance', v_balance);
END;
$$;

CREATE OR REPLACE FUNCTION public.adjust_customer_receivable(
  p_receivable_id UUID,
  p_amount NUMERIC,
  p_reason TEXT,
  p_created_by UUID,
  p_approved_by_name TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_receivable public.customer_receivables%ROWTYPE;
  v_adjustments NUMERIC(12,2);
  v_paid NUMERIC(12,2);
  v_balance NUMERIC(12,2);
  v_plan JSONB;
  v_clean_notes TEXT;
BEGIN
  IF p_amount IS NULL OR p_amount = 0 OR p_reason IS NULL OR length(trim(p_reason)) < 5 THEN
    RAISE EXCEPTION 'A non-zero adjustment and clear reason are required.';
  END IF;
  IF auth.uid() IS NOT NULL
    AND NOT public.has_permission(auth.uid(), 'accounts_receivable.adjust') THEN
    RAISE EXCEPTION 'Not authorized to adjust A/R.';
  END IF;
  IF auth.uid() IS NOT NULL AND p_created_by IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'The approver must match the authenticated staff member.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.staff s JOIN public.roles ro ON ro.id = s.role_id
    WHERE s.id = p_created_by AND s.is_active = true
      AND ro.name IN ('super_admin', 'admin', 'manager')
  ) THEN
    RAISE EXCEPTION 'Only an active manager or administrator may approve an A/R adjustment.';
  END IF;

  SELECT * INTO v_receivable
  FROM public.customer_receivables
  WHERE id = p_receivable_id
  FOR UPDATE;
  IF NOT FOUND OR v_receivable.state <> 'open' THEN
    RAISE EXCEPTION 'Receivable is unavailable.';
  END IF;
  IF auth.uid() IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.staff s JOIN public.roles ro ON ro.id = s.role_id
      WHERE s.id = auth.uid() AND ro.name IN ('super_admin', 'admin')
    )
    AND v_receivable.branch_id IS DISTINCT FROM (
      SELECT s.branch_id FROM public.staff s WHERE s.id = auth.uid()
    ) THEN
    RAISE EXCEPTION 'Forbidden: You can only adjust receivables assigned to your branch.';
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO v_adjustments
  FROM public.customer_receivable_adjustments WHERE receivable_id = p_receivable_id;
  SELECT COALESCE(SUM(p.amount), 0) INTO v_paid
  FROM public.customer_receivable_payments p
  LEFT JOIN public.customer_receivable_reversals rv ON rv.payment_id = p.id
  WHERE p.receivable_id = p_receivable_id AND rv.id IS NULL;
  IF v_receivable.original_amount - v_paid + v_adjustments + p_amount < 0 THEN
    RAISE EXCEPTION 'An adjustment cannot reduce the balance below zero.';
  END IF;

  INSERT INTO public.customer_receivable_adjustments (
    receivable_id, amount, reason, created_by, approved_by
  ) VALUES (
    p_receivable_id, p_amount, trim(p_reason), p_created_by, p_created_by
  );
  INSERT INTO public.customer_receivable_audit_logs (
    receivable_id, actor_id, branch_id, action, details
  ) VALUES (
    p_receivable_id, p_created_by, v_receivable.branch_id, 'RECEIVABLE_ADJUSTED',
    jsonb_build_object('amount', p_amount, 'reason', trim(p_reason), 'approved_by', p_approved_by_name)
  );

  SELECT COALESCE(SUM(p.amount), 0) INTO v_paid
  FROM public.customer_receivable_payments p
  LEFT JOIN public.customer_receivable_reversals rv ON rv.payment_id = p.id
  WHERE p.receivable_id = p_receivable_id AND rv.id IS NULL;
  SELECT COALESCE(SUM(amount), 0) INTO v_adjustments
  FROM public.customer_receivable_adjustments WHERE receivable_id = p_receivable_id;
  v_balance := GREATEST(0, v_receivable.original_amount - v_paid + v_adjustments);

  IF v_receivable.source_type = 'customer_package' THEN
    SELECT public.parse_package_payment_plan(notes) INTO v_plan
    FROM public.customer_packages WHERE id = v_receivable.customer_package_id;
    v_plan := COALESCE(v_plan, jsonb_build_object(
      'reference_number', v_receivable.original_reference,
      'total_price', v_receivable.original_amount,
      'payments', '[]'::jsonb
    ));
    v_plan := jsonb_set(v_plan, '{total_price}', to_jsonb(v_receivable.original_amount), true);
    v_plan := jsonb_set(v_plan, '{total_paid}', to_jsonb(v_paid), true);
    v_plan := jsonb_set(v_plan, '{remaining_balance}', to_jsonb(v_balance), true);
    v_plan := jsonb_set(v_plan, '{payment_status}', to_jsonb(
      CASE WHEN v_paid <= 0 THEN 'UNPAID'
           WHEN v_paid < v_receivable.original_amount THEN 'PARTIALLY PAID'
           ELSE 'FULLY PAID' END
    ), true);
    v_plan := jsonb_set(v_plan, '{adjustments}', COALESCE(v_plan -> 'adjustments', '[]'::jsonb) ||
      jsonb_build_array(jsonb_build_object('amount', p_amount, 'reason', trim(p_reason), 'created_by', p_created_by)), true);
    SELECT regexp_replace(COALESCE(notes, ''), E'\\n?\\[PaymentPlan:[^\\n]*\\]', '', 'g')
      INTO v_clean_notes
    FROM public.customer_packages WHERE id = v_receivable.customer_package_id;
    UPDATE public.customer_packages
    SET total_price = v_receivable.original_amount,
        total_paid = v_paid,
        price_paid = v_paid,
        remaining_balance = v_balance,
        payment_status = CASE WHEN v_paid <= 0 THEN 'UNPAID'
                              WHEN v_paid < v_receivable.original_amount THEN 'PARTIALLY PAID'
                              ELSE 'FULLY PAID' END,
        notes = concat_ws(E'\\n', NULLIF(trim(v_clean_notes), ''), '[PaymentPlan:' || v_plan::text || ']'),
        updated_at = now()
    WHERE id = v_receivable.customer_package_id;
  END IF;

  RETURN jsonb_build_object('success', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.record_customer_package_payment(
  p_package_id UUID,
  p_amount NUMERIC,
  p_payment_method TEXT,
  p_payment_date TIMESTAMPTZ,
  p_cashier_id UUID,
  p_cashier_name TEXT,
  p_idempotency_key TEXT,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_package public.customer_packages%ROWTYPE;
  v_receivable_id UUID;
BEGIN
  SELECT * INTO v_package
  FROM public.customer_packages
  WHERE id = p_package_id
  FOR UPDATE;
  IF NOT FOUND OR v_package.status = 'cancelled' THEN
    RAISE EXCEPTION 'Package is unavailable for payment.';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero.';
  END IF;
  IF auth.uid() IS NOT NULL AND p_cashier_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'The cashier must match the authenticated staff member.';
  END IF;

  v_receivable_id := public.create_customer_receivable(
    'customer_package', NULL, p_package_id, NULL, NULL, NULL, NULL, p_cashier_id
  );
  RETURN public.record_customer_receivable_payment(
    v_receivable_id,
    p_amount,
    p_payment_method,
    COALESCE(p_payment_date, now()),
    p_cashier_id,
    p_cashier_name,
    p_idempotency_key,
    p_notes
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.create_pos_appointment_receivable()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_receivable_id UUID;
  v_cashier_name TEXT;
BEGIN
  IF COALESCE(NEW.reference_number, '') NOT LIKE 'POS-%' THEN
    RETURN NEW;
  END IF;
  IF NEW.amount_due <= 0 THEN
    RETURN NEW;
  END IF;
  IF NEW.amount_paid < 0 OR NEW.amount_paid > NEW.amount_due THEN
    RAISE EXCEPTION 'Collected amount must be between zero and the transaction total.';
  END IF;
  IF NEW.customer_id IS NULL THEN
    RAISE EXCEPTION 'A customer is required for POS transactions linked to receivables.';
  END IF;

  SELECT full_name INTO v_cashier_name FROM public.staff WHERE id = NEW.cashier_id;
  v_receivable_id := public.create_customer_receivable(
    'appointment', NEW.id, NULL, NULL, NULL, NULL, NULL, NEW.cashier_id
  );
  IF NEW.amount_paid > 0 THEN
    PERFORM public.record_customer_receivable_payment(
      v_receivable_id,
      NEW.amount_paid,
      CASE NEW.payment_method::text
        WHEN 'maya' THEN 'gcash'
        WHEN 'credit_card' THEN 'card'
        ELSE NEW.payment_method::text
      END,
      NEW.created_at,
      NEW.cashier_id,
      COALESCE(v_cashier_name, 'POS cashier'),
      'pos-initial-' || NEW.id::text,
      'Initial payment recorded at POS checkout.'
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS appointments_create_pos_receivable ON public.appointments;
CREATE TRIGGER appointments_create_pos_receivable
  AFTER INSERT ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.create_pos_appointment_receivable();

CREATE OR REPLACE FUNCTION public.create_customer_package_receivable()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status <> 'cancelled' THEN
    PERFORM public.create_customer_receivable(
      'customer_package', NULL, NEW.id, NULL, NULL, NULL, NULL, auth.uid()
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS customer_packages_create_receivable ON public.customer_packages;
CREATE TRIGGER customer_packages_create_receivable
  AFTER INSERT ON public.customer_packages
  FOR EACH ROW EXECUTE FUNCTION public.create_customer_package_receivable();

CREATE OR REPLACE VIEW public.customer_receivable_balances
WITH (security_invoker = true)
AS
SELECT
  r.*,
  c.first_name,
  c.last_name,
  c.phone,
  b.name AS branch_name,
  COALESCE(p.paid_total, 0) AS total_paid,
  COALESCE(a.adjustment_total, 0) AS adjustment_total,
  GREATEST(0, r.original_amount - COALESCE(p.paid_total, 0) + COALESCE(a.adjustment_total, 0)) AS outstanding_balance,
  p.last_payment_date,
  CASE
    WHEN r.state = 'cancelled' THEN 'CANCELLED'
    WHEN r.original_amount - COALESCE(p.paid_total, 0) + COALESCE(a.adjustment_total, 0) <= 0 THEN 'FULLY PAID'
    WHEN r.due_date IS NOT NULL AND r.due_date < CURRENT_DATE THEN 'OVERDUE'
    WHEN COALESCE(p.paid_total, 0) <= 0 THEN 'UNPAID'
    ELSE 'PARTIALLY PAID'
  END AS payment_status
FROM public.customer_receivables r
JOIN public.customers c ON c.id = r.customer_id
LEFT JOIN public.branches b ON b.id = r.branch_id
LEFT JOIN LATERAL (
  SELECT
    COALESCE(SUM(pay.amount), 0) - COALESCE(SUM(rev.amount), 0) AS paid_total,
    MAX(pay.payment_date) FILTER (WHERE rev.payment_id IS NULL) AS last_payment_date
  FROM public.customer_receivable_payments pay
  LEFT JOIN public.customer_receivable_reversals rev ON rev.payment_id = pay.id
  WHERE pay.receivable_id = r.id
) p ON true
LEFT JOIN LATERAL (
  SELECT COALESCE(SUM(adj.amount), 0) AS adjustment_total
  FROM public.customer_receivable_adjustments adj
  WHERE adj.receivable_id = r.id
) a ON true;

INSERT INTO public.customer_receivables (
  customer_id, branch_id, source_type, appointment_id, original_reference,
  description, original_amount, purchase_date, created_at
)
SELECT a.customer_id, a.branch_id, 'appointment', a.id, a.reference_number,
       COALESCE(t.name, a.reference_number), a.amount_due, a.created_at, a.created_at
FROM public.appointments a
LEFT JOIN public.treatments t ON t.id = a.treatment_id
WHERE a.reference_number IN ('POS-LABDMG', 'POS-3SA8FV', 'POS-78K6WZ')
ON CONFLICT DO NOTHING;

INSERT INTO public.customer_receivable_payments (
  receivable_id, payment_reference, idempotency_key, amount, payment_method,
  payment_date, branch_id, cashier_name, receipt_type, notes
)
SELECT r.id,
       'AR-IMPORT-' || r.original_reference,
       'legacy-import-' || lower(r.original_reference),
       CASE r.original_reference
         WHEN 'POS-LABDMG' THEN 41000
         WHEN 'POS-3SA8FV' THEN 20000
         WHEN 'POS-78K6WZ' THEN 51000
       END,
       CASE a.payment_method::text
         WHEN 'gcash' THEN 'gcash'
         WHEN 'bank_transfer' THEN 'bank_transfer'
         WHEN 'credit_card' THEN 'card'
         ELSE 'cash'
       END,
       a.created_at, r.branch_id, 'Historical payment record',
       'DOWN PAYMENT RECEIPT', 'Imported from the existing package balance record.'
FROM public.customer_receivables r
JOIN public.appointments a ON a.id = r.appointment_id
WHERE r.original_reference IN ('POS-LABDMG', 'POS-3SA8FV', 'POS-78K6WZ')
ON CONFLICT DO NOTHING;

INSERT INTO public.customer_receivable_audit_logs (
  receivable_id, payment_id, branch_id, action, details
)
SELECT r.id, p.id, r.branch_id, 'HISTORICAL_RECEIVABLE_IMPORTED',
       jsonb_build_object('original_reference', r.original_reference, 'amount_paid', p.amount)
FROM public.customer_receivables r
JOIN public.customer_receivable_payments p ON p.receivable_id = r.id
WHERE r.original_reference IN ('POS-LABDMG', 'POS-3SA8FV', 'POS-78K6WZ')
;

UPDATE public.appointments a
SET payment_status = CASE
      WHEN b.total_paid >= b.original_amount THEN 'paid'::public.payment_status
      WHEN b.total_paid <= 0 THEN 'pending'::public.payment_status
      ELSE 'partially_paid'::public.payment_status
    END,
    amount_paid = b.total_paid
FROM public.customer_receivable_balances b
WHERE b.appointment_id = a.id
  AND a.reference_number IN ('POS-LABDMG', 'POS-3SA8FV', 'POS-78K6WZ');

DO $$
DECLARE
  v_package RECORD;
BEGIN
  FOR v_package IN
    SELECT id
    FROM public.customer_packages
    WHERE status <> 'cancelled'
      AND remaining_balance > 0
      AND total_price > total_paid
  LOOP
    PERFORM public.create_customer_receivable(
      'customer_package', NULL, v_package.id, NULL, NULL, NULL, NULL, NULL
    );
  END LOOP;
END;
$$;

ALTER TABLE public.customer_receivables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_receivable_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_receivable_reversals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_receivable_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_receivable_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "A/R view branch receivables" ON public.customer_receivables;
CREATE POLICY "A/R view branch receivables" ON public.customer_receivables FOR SELECT
  USING (
    public.has_permission(auth.uid(), 'accounts_receivable.view')
    AND (
      EXISTS (SELECT 1 FROM public.staff s JOIN public.roles r ON r.id = s.role_id WHERE s.id = auth.uid() AND r.name IN ('super_admin', 'admin'))
      OR branch_id = (SELECT s.branch_id FROM public.staff s WHERE s.id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "A/R view branch payments" ON public.customer_receivable_payments;
CREATE POLICY "A/R view branch payments" ON public.customer_receivable_payments FOR SELECT
  USING (
    public.has_permission(auth.uid(), 'accounts_receivable.view')
    AND (
      EXISTS (SELECT 1 FROM public.staff s JOIN public.roles r ON r.id = s.role_id WHERE s.id = auth.uid() AND r.name IN ('super_admin', 'admin'))
      OR branch_id = (SELECT s.branch_id FROM public.staff s WHERE s.id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "A/R view branch reversals" ON public.customer_receivable_reversals;
CREATE POLICY "A/R view branch reversals" ON public.customer_receivable_reversals FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.customer_receivable_payments p
    JOIN public.customer_receivables r ON r.id = p.receivable_id
    WHERE p.id = payment_id
      AND public.has_permission(auth.uid(), 'accounts_receivable.view')
      AND (
        EXISTS (SELECT 1 FROM public.staff s JOIN public.roles ro ON ro.id = s.role_id WHERE s.id = auth.uid() AND ro.name IN ('super_admin', 'admin'))
        OR r.branch_id = (SELECT s.branch_id FROM public.staff s WHERE s.id = auth.uid())
      )
  ));

DROP POLICY IF EXISTS "A/R view branch adjustments" ON public.customer_receivable_adjustments;
CREATE POLICY "A/R view branch adjustments" ON public.customer_receivable_adjustments FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.customer_receivables r
    WHERE r.id = receivable_id
      AND public.has_permission(auth.uid(), 'accounts_receivable.view')
      AND (
        EXISTS (SELECT 1 FROM public.staff s JOIN public.roles ro ON ro.id = s.role_id WHERE s.id = auth.uid() AND ro.name IN ('super_admin', 'admin'))
        OR r.branch_id = (SELECT s.branch_id FROM public.staff s WHERE s.id = auth.uid())
      )
  ));

DROP POLICY IF EXISTS "A/R view branch audit" ON public.customer_receivable_audit_logs;
CREATE POLICY "A/R view branch audit" ON public.customer_receivable_audit_logs FOR SELECT
  USING (
    public.has_permission(auth.uid(), 'accounts_receivable.view')
    AND (
      EXISTS (SELECT 1 FROM public.staff s JOIN public.roles ro ON ro.id = s.role_id WHERE s.id = auth.uid() AND ro.name IN ('super_admin', 'admin'))
      OR branch_id = (SELECT s.branch_id FROM public.staff s WHERE s.id = auth.uid())
    )
  );

INSERT INTO public.permissions (key, name, module) VALUES
  ('accounts_receivable.view', 'View Accounts Receivable', 'accounts_receivable'),
  ('accounts_receivable.collect', 'Collect Accounts Receivable Payments', 'accounts_receivable'),
  ('accounts_receivable.adjust', 'Approve Accounts Receivable Adjustments', 'accounts_receivable'),
  ('pos.create_credit_sale', 'Create POS Credit Sales', 'pos')
ON CONFLICT (key) DO NOTHING;

DO $$
DECLARE
  v_super_admin UUID;
  v_admin UUID;
  v_manager UUID;
  v_cashier UUID;
BEGIN
  SELECT id INTO v_super_admin FROM public.roles WHERE name = 'super_admin';
  SELECT id INTO v_admin FROM public.roles WHERE name = 'admin';
  SELECT id INTO v_manager FROM public.roles WHERE name = 'manager';
  SELECT id INTO v_cashier FROM public.roles WHERE name = 'cashier';

  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_super_admin, p.id FROM public.permissions p WHERE p.module = 'accounts_receivable'
  ON CONFLICT DO NOTHING;
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_admin, p.id FROM public.permissions p WHERE p.module = 'accounts_receivable'
  ON CONFLICT DO NOTHING;
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_manager, p.id FROM public.permissions p WHERE p.key IN ('accounts_receivable.view', 'accounts_receivable.collect', 'accounts_receivable.adjust')
  ON CONFLICT DO NOTHING;
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_cashier, p.id FROM public.permissions p WHERE p.key IN ('accounts_receivable.view', 'accounts_receivable.collect')
  ON CONFLICT DO NOTHING;
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT rp.role_id, collect_permission.id
  FROM public.role_permissions rp
  JOIN public.permissions pos_permission ON pos_permission.id = rp.permission_id
  JOIN public.permissions collect_permission ON collect_permission.key = 'accounts_receivable.collect'
  WHERE pos_permission.key = 'pos.create_sale'
  ON CONFLICT DO NOTHING;
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT role_id, p.id
  FROM (VALUES (v_super_admin), (v_admin), (v_manager)) AS authorized_roles(role_id)
  CROSS JOIN public.permissions p
  WHERE p.key = 'pos.create_credit_sale'
  ON CONFLICT DO NOTHING;
END;
$$;

GRANT SELECT ON public.customer_receivable_balances TO authenticated, service_role;
GRANT SELECT ON public.customer_receivables, public.customer_receivable_payments,
  public.customer_receivable_reversals, public.customer_receivable_adjustments,
  public.customer_receivable_audit_logs TO authenticated;
GRANT ALL ON public.customer_receivables, public.customer_receivable_payments,
  public.customer_receivable_reversals, public.customer_receivable_adjustments,
  public.customer_receivable_audit_logs TO service_role;
REVOKE ALL ON FUNCTION public.create_customer_receivable(TEXT, UUID, UUID, UUID, NUMERIC, TEXT, DATE, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_customer_receivable_payment(UUID, NUMERIC, TEXT, TIMESTAMPTZ, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.reverse_customer_receivable_payment(UUID, TEXT, UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.adjust_customer_receivable(UUID, NUMERIC, TEXT, UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_customer_package_payment(UUID, NUMERIC, TEXT, TIMESTAMPTZ, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_customer_receivable(TEXT, UUID, UUID, UUID, NUMERIC, TEXT, DATE, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_customer_receivable_payment(UUID, NUMERIC, TEXT, TIMESTAMPTZ, UUID, TEXT, TEXT, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reverse_customer_receivable_payment(UUID, TEXT, UUID, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.adjust_customer_receivable(UUID, NUMERIC, TEXT, UUID, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_customer_package_payment(UUID, NUMERIC, TEXT, TIMESTAMPTZ, UUID, TEXT, TEXT, TEXT) TO authenticated, service_role;
