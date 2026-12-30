-- ============================================================================
-- Secure User Stripe Payments (Last 3 Days Only + Atomic View-Once)
-- Run this SQL in Supabase SQL Editor.
--
-- Security guarantees enforced at the database layer:
--   1. Normal users NEVER get direct SELECT access to `stripe_transactions`.
--   2. `get_user_recent_stripe_payments()` returns ONLY safe metadata
--      (transaction_id, paid_at, has_viewed, viewed_at) for the last 3 days —
--      NO customer_name, NO amount, NO email, NO charge IDs in the list payload.
--   3. `reveal_stripe_payment_once(p_transaction_id)` atomically records the
--      view in `user_stripe_payment_views` (UNIQUE(user_id, transaction_id))
--      and returns ONLY `customer_name`, `amount`, `currency`, `paid_at` —
--      strictly once per user, and ONLY if paid_at is within the last 3 days.
--   4. Subsequent calls (even via DevTools/API) return `already_viewed = true`
--      with NULL name and NULL amount.
--   5. Every reveal is recorded in `audit_logs` (if the table exists).
-- ============================================================================

-- 1. View-once tracking table
CREATE TABLE IF NOT EXISTS public.user_stripe_payment_views (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  transaction_id UUID NOT NULL REFERENCES public.stripe_transactions(id) ON DELETE CASCADE,
  viewed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_user_stripe_payment_view UNIQUE (user_id, transaction_id)
);

CREATE INDEX IF NOT EXISTS idx_user_stripe_payment_views_user
  ON public.user_stripe_payment_views (user_id, viewed_at DESC);

ALTER TABLE public.user_stripe_payment_views ENABLE ROW LEVEL SECURITY;

-- Users may only read their own view history; direct writes are denied (RPC-only)
DROP POLICY IF EXISTS "Users can read own stripe payment views" ON public.user_stripe_payment_views;
CREATE POLICY "Users can read own stripe payment views"
  ON public.user_stripe_payment_views
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- Admins can audit all views
DROP POLICY IF EXISTS "Admins can read all stripe payment views" ON public.user_stripe_payment_views;
CREATE POLICY "Admins can read all stripe payment views"
  ON public.user_stripe_payment_views
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND platform_role IN ('admin', 'executive')
    )
  );

-- 2. RPC: List payments from the last 3 days (METADATA ONLY — no name, no amount)
CREATE OR REPLACE FUNCTION public.get_user_recent_stripe_payments()
RETURNS TABLE (
  transaction_id UUID,
  paid_at TIMESTAMPTZ,
  has_viewed BOOLEAN,
  viewed_at TIMESTAMPTZ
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
    st.paid_at,
    (v.id IS NOT NULL) AS has_viewed,
    v.viewed_at
  FROM public.stripe_transactions st
  LEFT JOIN public.user_stripe_payment_views v
    ON v.transaction_id = st.id
   AND v.user_id = v_uid
  WHERE st.paid_at >= (now() - INTERVAL '3 days')
    AND COALESCE(st.status, 'succeeded') <> 'disputed'
  ORDER BY st.paid_at DESC
  LIMIT 200;
END;
$$;

REVOKE ALL ON FUNCTION public.get_user_recent_stripe_payments() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_user_recent_stripe_payments() TO authenticated;

-- 3. RPC: Reveal ONLY customer_name and amount — STRICTLY ONCE per user
CREATE OR REPLACE FUNCTION public.reveal_stripe_payment_once(p_transaction_id UUID)
RETURNS TABLE (
  already_viewed BOOLEAN,
  customer_name TEXT,
  amount NUMERIC,
  currency TEXT,
  paid_at TIMESTAMPTZ,
  viewed_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_deactivated BOOLEAN;
  v_tx RECORD;
  v_inserted_at TIMESTAMPTZ;
  v_existing_at TIMESTAMPTZ;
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

  -- Strictly enforce last 3 days window on the server
  SELECT
    st.id,
    st.customer_name,
    st.amount,
    COALESCE(st.currency, 'USD') AS currency,
    st.paid_at
  INTO v_tx
  FROM public.stripe_transactions st
  WHERE st.id = p_transaction_id
    AND st.paid_at >= (now() - INTERVAL '3 days')
    AND COALESCE(st.status, 'succeeded') <> 'disputed';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment not found or outside the 3-day window';
  END IF;

  -- Atomic view-once lock
  INSERT INTO public.user_stripe_payment_views (user_id, transaction_id)
  VALUES (v_uid, p_transaction_id)
  ON CONFLICT (user_id, transaction_id) DO NOTHING
  RETURNING user_stripe_payment_views.viewed_at INTO v_inserted_at;

  IF v_inserted_at IS NULL THEN
    -- Already viewed before: refuse to return sensitive fields
    SELECT v.viewed_at
      INTO v_existing_at
      FROM public.user_stripe_payment_views v
     WHERE v.user_id = v_uid
       AND v.transaction_id = p_transaction_id;

    RETURN QUERY
    SELECT
      TRUE AS already_viewed,
      NULL::TEXT AS customer_name,
      NULL::NUMERIC AS amount,
      NULL::TEXT AS currency,
      v_tx.paid_at,
      v_existing_at AS viewed_at;
    RETURN;
  END IF;

  -- Optional audit log entry (best-effort so missing table never breaks reveal)
  BEGIN
    INSERT INTO public.audit_logs (user_id, action_type, details)
    VALUES (
      v_uid,
      'stripe_payment_view_once',
      jsonb_build_object(
        'transaction_id', p_transaction_id,
        'viewed_at', v_inserted_at
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  -- Return ONLY customer_name and amount (+ currency & timestamp)
  RETURN QUERY
  SELECT
    FALSE AS already_viewed,
    COALESCE(NULLIF(TRIM(v_tx.customer_name), ''), 'Unnamed Customer') AS customer_name,
    v_tx.amount,
    v_tx.currency,
    v_tx.paid_at,
    v_inserted_at AS viewed_at;
END;
$$;

REVOKE ALL ON FUNCTION public.reveal_stripe_payment_once(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reveal_stripe_payment_once(UUID) TO authenticated;
