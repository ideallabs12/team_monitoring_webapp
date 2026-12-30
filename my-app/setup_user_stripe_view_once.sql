-- ============================================================================
-- User Stripe Payments (Last 7 Days Only — No View-Once)
-- Run this SQL in Supabase SQL Editor.
--
-- What this script does:
--   1. Removes the old view-once RPC (`reveal_stripe_payment_once`) and
--      tracking table (`user_stripe_payment_views`).
--   2. Recreates `get_user_recent_stripe_payments()` so authenticated,
--      non-deactivated users can view ONLY `customer_name` (speaker name),
--      `amount`, `currency`, and `paid_at` for payments in the last 7 days
--      without granting direct SELECT access to `stripe_transactions`.
-- ============================================================================

BEGIN;

-- 1. Remove view-once RPC and tracking table
DROP FUNCTION IF EXISTS public.reveal_stripe_payment_once(UUID);
DROP TABLE IF EXISTS public.user_stripe_payment_views CASCADE;

-- 2. Drop existing RPC before recreating with updated return columns
DROP FUNCTION IF EXISTS public.get_user_recent_stripe_payments();

-- 3. RPC: List payments from the last 7 days (speaker name, amount, currency, time)
CREATE OR REPLACE FUNCTION public.get_user_recent_stripe_payments()
RETURNS TABLE (
  transaction_id UUID,
  customer_name TEXT,
  amount NUMERIC,
  currency TEXT,
  paid_at TIMESTAMPTZ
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
    st.paid_at
  FROM public.stripe_transactions st
  WHERE st.paid_at >= (now() - INTERVAL '7 days')
    AND COALESCE(st.status, 'succeeded') <> 'disputed'
  ORDER BY st.paid_at DESC
  LIMIT 200;
END;
$$;

REVOKE ALL ON FUNCTION public.get_user_recent_stripe_payments() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_user_recent_stripe_payments() TO authenticated;

COMMIT;
