-- ============================================================================
-- Stripe Payment Claiming (Full + Progressive Split Share) → Verified Revenue
-- Run this SQL in the Supabase SQL Editor.
--
-- Guarantees enforced at the database layer:
--   1. Composite unique index (`monthly_revenues(stripe_transaction_id, user_id)`):
--      a user can never claim the same Stripe payment twice, while multiple
--      teammates can split a single payment's shares.
--   2. Row-level locking (`SELECT ... FOR UPDATE` on `stripe_transactions`)
--      prevents race conditions and guarantees total claimed shares across
--      all users NEVER exceed `stripe_transactions.amount`.
--   3. Server-side `claim_stripe_payment()` supports:
--        - 'full'   : claims 100% of the remaining unclaimed balance
--        - 'half'   : claims 50% of the remaining balance (server-rounded to cents)
--        - 'custom' : claims a validated custom amount (0.01 <= amount <= remaining)
--   4. Revenue month and week_number (1–4) are always auto-derived from
--      Stripe's `paid_at` date, even across month boundaries.
--   5. Privacy: speaker name stays visible while a balance remains so the
--      co-claimant can find and claim their share, and is masked from
--      non-claimants as soon as 100% of the payment is claimed. Speaker email
--      is only returned to users who have claimed a share of that payment.
--   6. Regular users cannot edit, delete, or forge Stripe-verified revenue rows;
--      Admins/Executives can unclaim an individual share OR the entire payment
--      via `admin_unclaim_stripe_payment(p_transaction_id, p_revenue_id)`.
-- ============================================================================

BEGIN;

-- 1. Link monthly_revenues with stripe_transactions (supports split shares)
ALTER TABLE public.monthly_revenues
  ADD COLUMN IF NOT EXISTS stripe_transaction_id UUID
  REFERENCES public.stripe_transactions(id) ON DELETE SET NULL;

-- Drop old 1-to-1 unique index if upgrading from single-claim version
DROP INDEX IF EXISTS public.uq_monthly_revenues_stripe_tx;

-- Prevent the same user from claiming the same Stripe payment more than once
CREATE UNIQUE INDEX IF NOT EXISTS uq_monthly_revenues_stripe_tx_user
  ON public.monthly_revenues (stripe_transaction_id, user_id)
  WHERE stripe_transaction_id IS NOT NULL;

-- Fast lookup of all shares belonging to a Stripe transaction
CREATE INDEX IF NOT EXISTS idx_monthly_revenues_stripe_tx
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

-- 3. Recreate get_user_recent_stripe_payments() with split-share totals & claimants
DROP FUNCTION IF EXISTS public.get_user_recent_stripe_payments();

CREATE OR REPLACE FUNCTION public.get_user_recent_stripe_payments()
RETURNS TABLE (
  transaction_id UUID,
  customer_name TEXT,
  customer_email TEXT,
  amount NUMERIC,
  currency TEXT,
  paid_at TIMESTAMPTZ,
  is_claimed BOOLEAN,
  is_partially_claimed BOOLEAN,
  claimed_amount NUMERIC,
  remaining_amount NUMERIC,
  claim_count INTEGER,
  claimed_by_me BOOLEAN,
  my_claimed_amount NUMERIC,
  claimed_by_name TEXT,
  claims JSONB,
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
  WITH claim_agg AS (
    SELECT
      mr.stripe_transaction_id,
      ROUND(COALESCE(SUM(mr.amount), 0)::numeric, 2) AS total_claimed,
      COUNT(*)::integer AS claim_count,
      BOOL_OR(mr.user_id = v_uid) AS claimed_by_me,
      ROUND(COALESCE(SUM(CASE WHEN mr.user_id = v_uid THEN mr.amount ELSE 0 END), 0)::numeric, 2) AS my_claimed_amount,
      STRING_AGG(
        COALESCE(
          NULLIF(TRIM(CONCAT_WS(' ', p.first_name, p.last_name)), ''),
          p.email,
          'Team Member'
        ),
        ', '
        ORDER BY mr.created_at ASC
      ) AS claimed_by_name,
      JSONB_AGG(
        JSONB_BUILD_OBJECT(
          'name', COALESCE(
            NULLIF(TRIM(CONCAT_WS(' ', p.first_name, p.last_name)), ''),
            p.email,
            'Team Member'
          ),
          'amount', ROUND(mr.amount::numeric, 2),
          'claimed_by_me', (mr.user_id = v_uid),
          'claimed_at', mr.created_at
        )
        ORDER BY mr.created_at ASC
      ) AS claims,
      MAX(mr.created_at) AS last_claimed_at
    FROM public.monthly_revenues mr
    LEFT JOIN public.profiles p
      ON p.id = mr.user_id
    WHERE mr.stripe_transaction_id IS NOT NULL
    GROUP BY mr.stripe_transaction_id
  )
  SELECT
    st.id AS transaction_id,
    CASE
      WHEN COALESCE(ca.claim_count, 0) > 0
           AND ROUND((st.amount - COALESCE(ca.total_claimed, 0))::numeric, 2) <= 0
           AND NOT COALESCE(ca.claimed_by_me, false)
      THEN NULL::TEXT
      ELSE COALESCE(NULLIF(TRIM(st.customer_name), ''), 'Unnamed Speaker')
    END AS customer_name,
    CASE
      WHEN COALESCE(ca.claimed_by_me, false)
      THEN NULLIF(TRIM(st.customer_email), '')
      ELSE NULL::TEXT
    END AS customer_email,
    ROUND(st.amount::numeric, 2) AS amount,
    COALESCE(st.currency, 'USD') AS currency,
    st.paid_at,
    (
      COALESCE(ca.claim_count, 0) > 0
      AND ROUND((st.amount - COALESCE(ca.total_claimed, 0))::numeric, 2) <= 0
    ) AS is_claimed,
    (
      COALESCE(ca.claim_count, 0) > 0
      AND ROUND((st.amount - COALESCE(ca.total_claimed, 0))::numeric, 2) > 0
    ) AS is_partially_claimed,
    ROUND(COALESCE(ca.total_claimed, 0)::numeric, 2) AS claimed_amount,
    GREATEST(0::numeric, ROUND((st.amount - COALESCE(ca.total_claimed, 0))::numeric, 2)) AS remaining_amount,
    COALESCE(ca.claim_count, 0) AS claim_count,
    COALESCE(ca.claimed_by_me, false) AS claimed_by_me,
    ROUND(COALESCE(ca.my_claimed_amount, 0)::numeric, 2) AS my_claimed_amount,
    ca.claimed_by_name,
    COALESCE(ca.claims, '[]'::jsonb) AS claims,
    ca.last_claimed_at AS claimed_at
  FROM public.stripe_transactions st
  LEFT JOIN claim_agg ca
    ON ca.stripe_transaction_id = st.id
  WHERE st.paid_at >= (now() - INTERVAL '7 days')
    AND COALESCE(st.status, 'succeeded') = 'succeeded'
  ORDER BY st.paid_at DESC
  LIMIT 200;
END;
$$;

REVOKE ALL ON FUNCTION public.get_user_recent_stripe_payments() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_user_recent_stripe_payments() TO authenticated;

-- 4. RPC: Atomically claim a Stripe payment (full, 50/50 split, or custom share)
DROP FUNCTION IF EXISTS public.claim_stripe_payment(UUID, UUID, TEXT);
DROP FUNCTION IF EXISTS public.claim_stripe_payment(UUID, UUID, TEXT, TEXT, NUMERIC);

CREATE OR REPLACE FUNCTION public.claim_stripe_payment(
  p_transaction_id UUID,
  p_team_id UUID DEFAULT NULL,
  p_source TEXT DEFAULT 'Other',
  p_claim_mode TEXT DEFAULT 'full',
  p_amount NUMERIC DEFAULT NULL
)
RETURNS TABLE (
  revenue_id UUID,
  revenue_month DATE,
  week_number INTEGER,
  amount NUMERIC,
  remaining_amount NUMERIC,
  is_split BOOLEAN,
  customer_name TEXT,
  customer_email TEXT,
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
  v_total_amount NUMERIC;
  v_claimed_so_far NUMERIC;
  v_existing_claims INT;
  v_remaining NUMERIC;
  v_mode TEXT;
  v_claim_amount NUMERIC;
  v_new_remaining NUMERIC;
  v_is_split BOOLEAN;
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

  -- Lock the Stripe transaction row to prevent concurrent over-claiming
  SELECT
    st.id,
    st.customer_name,
    st.customer_email,
    ROUND(st.amount::numeric, 2) AS amount,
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

  -- Prevent the same user from claiming twice on the same payment
  IF EXISTS (
    SELECT 1
    FROM public.monthly_revenues mr
    WHERE mr.stripe_transaction_id = p_transaction_id
      AND mr.user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'You have already claimed a share of this payment';
  END IF;

  -- Calculate remaining unclaimed balance under the row lock
  SELECT
    ROUND(COALESCE(SUM(mr.amount), 0)::numeric, 2),
    COUNT(*)::int
  INTO v_claimed_so_far, v_existing_claims
  FROM public.monthly_revenues mr
  WHERE mr.stripe_transaction_id = p_transaction_id;

  v_total_amount := v_tx.amount;
  v_remaining := ROUND((v_total_amount - v_claimed_so_far)::numeric, 2);

  IF v_remaining <= 0 THEN
    RAISE EXCEPTION 'This payment has already been fully claimed';
  END IF;

  -- Determine & validate claim amount based on mode
  v_mode := LOWER(COALESCE(NULLIF(TRIM(p_claim_mode), ''), 'full'));

  IF v_mode = 'full' THEN
    v_claim_amount := v_remaining;
  ELSIF v_mode = 'half' THEN
    IF v_remaining < 0.02 THEN
      RAISE EXCEPTION 'Remaining balance is too small to split 50/50';
    END IF;
    v_claim_amount := ROUND((v_remaining / 2.0)::numeric, 2);
  ELSIF v_mode = 'custom' THEN
    IF p_amount IS NULL THEN
      RAISE EXCEPTION 'Please enter a valid custom amount';
    END IF;
    IF p_amount <> ROUND(p_amount, 2) THEN
      RAISE EXCEPTION 'Amount cannot have more than 2 decimal places';
    END IF;
    IF p_amount < 0.01 THEN
      RAISE EXCEPTION 'Claim amount must be at least 0.01';
    END IF;
    IF p_amount > v_remaining THEN
      RAISE EXCEPTION 'Claim amount (%) exceeds remaining unclaimed balance (%)',
        ROUND(p_amount, 2), v_remaining;
    END IF;
    v_claim_amount := ROUND(p_amount, 2);
  ELSE
    RAISE EXCEPTION 'Invalid claim mode: %', v_mode;
  END IF;

  v_new_remaining := GREATEST(0::numeric, ROUND((v_remaining - v_claim_amount)::numeric, 2));
  v_is_split := (v_existing_claims > 0 OR v_new_remaining > 0);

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
      v_claim_amount,
      v_uid,
      v_tx.id
    )
    RETURNING id, created_at INTO v_new_rev_id, v_created_at;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'You have already claimed a share of this payment';
  END;

  -- Best-effort audit log
  BEGIN
    INSERT INTO public.audit_logs (user_id, action_type, details)
    VALUES (
      v_uid,
      CASE WHEN v_is_split THEN 'stripe_payment_split_claimed' ELSE 'stripe_payment_claimed' END,
      jsonb_build_object(
        'transaction_id', v_tx.id,
        'revenue_id', v_new_rev_id,
        'claim_mode', v_mode,
        'amount', v_claim_amount,
        'total_payment_amount', v_total_amount,
        'remaining_amount', v_new_remaining,
        'is_split', v_is_split,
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
    v_claim_amount,
    v_new_remaining,
    v_is_split,
    v_client_name,
    NULLIF(TRIM(v_tx.customer_email), ''),
    v_created_at;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_stripe_payment(UUID, UUID, TEXT, TEXT, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_stripe_payment(UUID, UUID, TEXT, TEXT, NUMERIC) TO authenticated;

-- 5. RPC: Admin-only unclaim (single share via p_revenue_id, or all shares if NULL)
DROP FUNCTION IF EXISTS public.admin_unclaim_stripe_payment(UUID);
DROP FUNCTION IF EXISTS public.admin_unclaim_stripe_payment(UUID, UUID);

CREATE OR REPLACE FUNCTION public.admin_unclaim_stripe_payment(
  p_transaction_id UUID,
  p_revenue_id UUID DEFAULT NULL
)
RETURNS TABLE (
  unclaimed BOOLEAN,
  unclaimed_count INTEGER,
  total_unclaimed_amount NUMERIC
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_is_admin BOOLEAN := false;
  v_deleted_count INT := 0;
  v_deleted_total NUMERIC := 0;
  v_deleted_rows JSONB := '[]'::jsonb;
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

  WITH deleted AS (
    DELETE FROM public.monthly_revenues
    WHERE stripe_transaction_id = p_transaction_id
      AND (p_revenue_id IS NULL OR id = p_revenue_id)
    RETURNING id, user_id, amount, client_name, revenue_month
  )
  SELECT
    COUNT(*)::int,
    ROUND(COALESCE(SUM(amount), 0)::numeric, 2),
    COALESCE(
      JSONB_AGG(
        JSONB_BUILD_OBJECT(
          'revenue_id', id,
          'previous_user_id', user_id,
          'amount', ROUND(amount::numeric, 2),
          'client_name', client_name,
          'revenue_month', revenue_month
        )
      ),
      '[]'::jsonb
    )
  INTO v_deleted_count, v_deleted_total, v_deleted_rows
  FROM deleted;

  IF v_deleted_count = 0 THEN
    RETURN QUERY SELECT FALSE, 0, 0::numeric;
    RETURN;
  END IF;

  BEGIN
    INSERT INTO public.audit_logs (user_id, action_type, details)
    VALUES (
      v_uid,
      'stripe_payment_unclaimed',
      jsonb_build_object(
        'transaction_id', p_transaction_id,
        'scope', CASE WHEN p_revenue_id IS NULL THEN 'all' ELSE 'single_share' END,
        'unclaimed_count', v_deleted_count,
        'total_unclaimed_amount', v_deleted_total,
        'deleted_rows', v_deleted_rows
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN QUERY SELECT TRUE, v_deleted_count, v_deleted_total;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_unclaim_stripe_payment(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_unclaim_stripe_payment(UUID, UUID) TO authenticated;

COMMIT;
