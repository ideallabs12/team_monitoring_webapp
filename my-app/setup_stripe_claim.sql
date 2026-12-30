-- ============================================================================
-- Stripe Payment Claiming → Verified User Revenue
-- Run this SQL in the Supabase SQL Editor.
--
-- Guarantees enforced at the database layer:
--   1. 1-to-1 atomic link (`monthly_revenues.stripe_transaction_id` UNIQUE):
--      two users can never claim the same Stripe payment.
--   2. Server-side `claim_stripe_payment()` reads amount, speaker name, and
--      paid_at directly from `stripe_transactions` — client cannot spoof values.
--   3. Revenue month and week_number (1–4) are always auto-derived from
--      Stripe's `paid_at` date, even across month boundaries.
--   4. Regular users cannot edit, delete, or forge Stripe-verified revenue rows;
--      only Admins/Executives can unclaim via `admin_unclaim_stripe_payment()`.
-- ============================================================================

BEGIN;

-- 1. Link monthly_revenues 1-to-1 with stripe_transactions
ALTER TABLE public.monthly_revenues
  ADD COLUMN IF NOT EXISTS stripe_transaction_id UUID
  REFERENCES public.stripe_transactions(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_monthly_revenues_stripe_tx
  ON public.monthly_revenues (stripe_transaction_id)
  WHERE stripe_transaction_id IS NOT NULL;

-- 2. Protect Stripe-verified revenue rows from user tampering (edit / delete / forge)
CREATE OR REPLACE FUNCTION public.guard_stripe_verified_revenue()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_is_admin BOOLEAN := false;
  v_from_rpc BOOLEAN := (current_setting('app.stripe_claim_rpc', true) = 'true');
BEGIN
  -- Allow server-side RPCs and SQL Editor / service_role operations
  IF v_from_rpc OR v_uid IS NULL THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = v_uid
      AND platform_role IN ('admin', 'executive')
  ) INTO v_is_admin;

  IF v_is_admin THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_OP = 'INSERT' AND NEW.stripe_transaction_id IS NOT NULL THEN
    RAISE EXCEPTION 'Stripe-verified revenue must be logged via Claim.';
  END IF;

  IF TG_OP = 'UPDATE' AND (OLD.stripe_transaction_id IS NOT NULL OR NEW.stripe_transaction_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Stripe-verified revenue entries cannot be edited. Contact an administrator if this was claimed by mistake.';
  END IF;

  IF TG_OP = 'DELETE' AND OLD.stripe_transaction_id IS NOT NULL THEN
    RAISE EXCEPTION 'Stripe-verified revenue entries cannot be deleted. Contact an administrator to unclaim.';
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_stripe_verified_revenue ON public.monthly_revenues;
CREATE TRIGGER trg_guard_stripe_verified_revenue
  BEFORE INSERT OR UPDATE OR DELETE ON public.monthly_revenues
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_stripe_verified_revenue();

-- 3. Recreate get_user_recent_stripe_payments() with claim status & claimant name
DROP FUNCTION IF EXISTS public.get_user_recent_stripe_payments();

CREATE OR REPLACE FUNCTION public.get_user_recent_stripe_payments()
RETURNS TABLE (
  transaction_id UUID,
  customer_name TEXT,
  amount NUMERIC,
  currency TEXT,
  paid_at TIMESTAMPTZ,
  is_claimed BOOLEAN,
  claimed_by_me BOOLEAN,
  claimed_by_name TEXT,
  claimed_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_deactivated BOOLEAN;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT COALESCE(is_deactivated, false)
    INTO v_deactivated
    FROM public.profiles
   WHERE id = v_uid;

  IF v_deactivated IS TRUE THEN
    RAISE EXCEPTION 'Account is deactivated';
  END IF;

  RETURN QUERY
  SELECT
    st.id AS transaction_id,
    COALESCE(NULLIF(TRIM(st.customer_name), ''), 'Unnamed Speaker') AS customer_name,
    st.amount,
    COALESCE(st.currency, 'USD') AS currency,
    st.paid_at,
    (mr.id IS NOT NULL) AS is_claimed,
    (mr.user_id = v_uid) AS claimed_by_me,
    CASE
      WHEN mr.id IS NULL THEN NULL
      ELSE COALESCE(
        NULLIF(TRIM(CONCAT_WS(' ', p.first_name, p.last_name)), ''),
        p.email,
        'Team Member'
      )
    END AS claimed_by_name,
    mr.created_at AS claimed_at
  FROM public.stripe_transactions st
  LEFT JOIN public.monthly_revenues mr
    ON mr.stripe_transaction_id = st.id
  LEFT JOIN public.profiles p
    ON p.id = mr.user_id
  WHERE st.paid_at >= (now() - INTERVAL '7 days')
    AND COALESCE(st.status, 'succeeded') = 'succeeded'
  ORDER BY st.paid_at DESC
  LIMIT 200;
END;
$$;

REVOKE ALL ON FUNCTION public.get_user_recent_stripe_payments() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_user_recent_stripe_payments() TO authenticated;

-- 4. RPC: Atomically claim a Stripe payment and log it to monthly_revenues
CREATE OR REPLACE FUNCTION public.claim_stripe_payment(
  p_transaction_id UUID,
  p_team_id UUID DEFAULT NULL,
  p_source TEXT DEFAULT 'Other'
)
RETURNS TABLE (
  revenue_id UUID,
  revenue_month DATE,
  week_number INTEGER,
  amount NUMERIC,
  customer_name TEXT,
  claimed_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_profile RECORD;
  v_team_id UUID;
  v_tx RECORD;
  v_paid_date DATE;
  v_rev_month DATE;
  v_day INT;
  v_week INT;
  v_source TEXT;
  v_client_name TEXT;
  v_new_rev_id UUID;
  v_created_at TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT
    id,
    team_id,
    secondary_team_id,
    COALESCE(is_deactivated, false) AS is_deactivated,
    COALESCE(has_revenue_logging, true) AS has_revenue_logging
  INTO v_profile
  FROM public.profiles
  WHERE id = v_uid;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User profile not found';
  END IF;

  IF v_profile.is_deactivated IS TRUE THEN
    RAISE EXCEPTION 'Account is deactivated';
  END IF;

  IF v_profile.has_revenue_logging IS FALSE THEN
    RAISE EXCEPTION 'Revenue logging is disabled for your account';
  END IF;

  -- Validate team assignment
  IF p_team_id IS NOT NULL THEN
    IF p_team_id <> v_profile.team_id
       AND (v_profile.secondary_team_id IS NULL OR p_team_id <> v_profile.secondary_team_id) THEN
      RAISE EXCEPTION 'Selected team is not assigned to your profile';
    END IF;
    v_team_id := p_team_id;
  ELSE
    v_team_id := v_profile.team_id;
  END IF;

  IF v_team_id IS NULL THEN
    RAISE EXCEPTION 'No team is assigned to your profile. Please contact an administrator.';
  END IF;

  -- Lock the Stripe transaction row to prevent race conditions
  SELECT
    st.id,
    st.customer_name,
    st.amount,
    COALESCE(st.currency, 'USD') AS currency,
    st.paid_at,
    COALESCE(st.status, 'succeeded') AS status
  INTO v_tx
  FROM public.stripe_transactions st
  WHERE st.id = p_transaction_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stripe payment not found';
  END IF;

  IF v_tx.paid_at < (now() - INTERVAL '7 days') THEN
    RAISE EXCEPTION 'Only payments from the last 7 days can be claimed';
  END IF;

  IF v_tx.status <> 'succeeded' THEN
    RAISE EXCEPTION 'Only succeeded payments can be claimed (status: %)', v_tx.status;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.monthly_revenues mr
    WHERE mr.stripe_transaction_id = p_transaction_id
  ) THEN
    RAISE EXCEPTION 'This payment has already been claimed';
  END IF;

  -- Strictly derive revenue_month & week_number from Stripe's paid_at date
  v_paid_date := (v_tx.paid_at AT TIME ZONE 'UTC')::date;
  v_rev_month := date_trunc('month', v_paid_date)::date;
  v_day := EXTRACT(DAY FROM v_paid_date)::int;
  v_week := CASE
    WHEN v_day <= 7 THEN 1
    WHEN v_day <= 14 THEN 2
    WHEN v_day <= 21 THEN 3
    ELSE 4
  END;

  v_source := COALESCE(NULLIF(TRIM(p_source), ''), 'Other');
  v_client_name := COALESCE(NULLIF(TRIM(v_tx.customer_name), ''), 'Unnamed Speaker');

  -- Signal trigger that this insert is from the trusted server RPC
  PERFORM set_config('app.stripe_claim_rpc', 'true', true);

  BEGIN
    INSERT INTO public.monthly_revenues (
      user_id,
      team_id,
      revenue_month,
      week_number,
      client_name,
      source,
      amount,
      entered_by,
      stripe_transaction_id
    )
    VALUES (
      v_uid,
      v_team_id,
      v_rev_month,
      v_week,
      v_client_name,
      v_source,
      v_tx.amount,
      v_uid,
      v_tx.id
    )
    RETURNING id, created_at INTO v_new_rev_id, v_created_at;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'This payment has already been claimed';
  END;

  -- Best-effort audit log
  BEGIN
    INSERT INTO public.audit_logs (user_id, action_type, details)
    VALUES (
      v_uid,
      'stripe_payment_claimed',
      jsonb_build_object(
        'transaction_id', v_tx.id,
        'revenue_id', v_new_rev_id,
        'amount', v_tx.amount,
        'client_name', v_client_name,
        'revenue_month', v_rev_month,
        'week_number', v_week,
        'team_id', v_team_id,
        'source', v_source
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN QUERY
  SELECT
    v_new_rev_id,
    v_rev_month,
    v_week,
    v_tx.amount,
    v_client_name,
    v_created_at;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_stripe_payment(UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_stripe_payment(UUID, UUID, TEXT) TO authenticated;

-- 5. RPC: Admin-only unclaim (removes linked revenue row so rightful user can claim)
CREATE OR REPLACE FUNCTION public.admin_unclaim_stripe_payment(p_transaction_id UUID)
RETURNS TABLE (
  unclaimed BOOLEAN,
  previous_user_id UUID,
  previous_amount NUMERIC
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_is_admin BOOLEAN := false;
  v_deleted RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = v_uid
      AND platform_role IN ('admin', 'executive')
  ) INTO v_is_admin;

  IF NOT v_is_admin THEN
    RAISE EXCEPTION 'Only administrators can unclaim a Stripe payment';
  END IF;

  PERFORM set_config('app.stripe_claim_rpc', 'true', true);

  DELETE FROM public.monthly_revenues
  WHERE stripe_transaction_id = p_transaction_id
  RETURNING id, user_id, amount, client_name, revenue_month INTO v_deleted;

  IF NOT FOUND THEN
    RETURN QUERY SELECT FALSE, NULL::UUID, NULL::NUMERIC;
    RETURN;
  END IF;

  BEGIN
    INSERT INTO public.audit_logs (user_id, action_type, details)
    VALUES (
      v_uid,
      'stripe_payment_unclaimed',
      jsonb_build_object(
        'transaction_id', p_transaction_id,
        'deleted_revenue_id', v_deleted.id,
        'previous_user_id', v_deleted.user_id,
        'amount', v_deleted.amount,
        'client_name', v_deleted.client_name,
        'revenue_month', v_deleted.revenue_month
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN QUERY SELECT TRUE, v_deleted.user_id, v_deleted.amount;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_unclaim_stripe_payment(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_unclaim_stripe_payment(UUID) TO authenticated;

COMMIT;
