-- Migration 000004: Safe self-role lookup RPC for authenticated clients
-- Exposes ONLY the calling user's own role from the protected app_private.user_roles store.
-- Never grants direct table access to app_private.user_roles or derives privileges from profiles.

BEGIN;

CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS app_private.app_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN NULL
    ELSE app_private.current_user_role()
  END;
$$;

REVOKE ALL ON FUNCTION public.get_my_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_role() TO authenticated, service_role;

COMMENT ON FUNCTION public.get_my_role() IS
  'Returns the authenticated caller''s authoritative role from app_private.user_roles; returns NULL when unauthenticated.';

COMMIT;
