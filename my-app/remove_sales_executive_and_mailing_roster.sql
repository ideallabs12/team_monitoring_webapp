-- ============================================================================
-- Carefully remove Sales Executive (`public.sales_analytics`) and
-- Mass Mailing Roster (`public.mass_mailing_roster`) from Supabase.
--
-- Note: This script ONLY removes the All Hands modules in the `public` schema.
-- It does NOT touch `speakers_crm.sales_executives`.
-- ============================================================================

BEGIN;

-- 1. Safely remove tables from the supabase_realtime publication if present
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'sales_analytics'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.sales_analytics;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'mass_mailing_roster'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.mass_mailing_roster;
  END IF;
END
$$;

-- 2. Drop the two tables (along with their RLS policies, indexes, triggers, and constraints)
DROP TABLE IF EXISTS public.sales_analytics CASCADE;
DROP TABLE IF EXISTS public.mass_mailing_roster CASCADE;

-- 3. Drop any remaining RLS policies on other tables that reference `is_sales_executive`
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE qual ILIKE '%is_sales_executive%'
       OR with_check ILIKE '%is_sales_executive%'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', pol.policyname, pol.schemaname, pol.tablename);
  END LOOP;
END
$$;

-- 4. Remove the `is_sales_executive` column from `public.profiles`
ALTER TABLE public.profiles DROP COLUMN IF EXISTS is_sales_executive;

-- 5. Remove stale `salesAnalytics` key from `system_settings.user_pages_access` JSONB if present
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'system_settings'
      AND column_name = 'user_pages_access'
  ) THEN
    UPDATE public.system_settings
    SET user_pages_access = user_pages_access - 'salesAnalytics'
    WHERE user_pages_access ? 'salesAnalytics';
  END IF;
END
$$;

COMMIT;

-- Verification queries (run after COMMIT if you want to confirm):
-- SELECT to_regclass('public.sales_analytics') AS sales_analytics_exists,
--        to_regclass('public.mass_mailing_roster') AS mass_mailing_roster_exists;
-- SELECT column_name FROM information_schema.columns
--  WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'is_sales_executive';
