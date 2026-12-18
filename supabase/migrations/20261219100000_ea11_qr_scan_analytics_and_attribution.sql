-- ============================================================
-- 20261219100000_ea11_qr_scan_analytics_and_attribution.sql
-- PRELAUNCH-FIX ea11 — Trazabilidad dinámica de escaneos QR +
-- atribución de registros por QR (campañas, tokens, miembros):
--   1) Tabla public.qr_scan_events (RLS + índices + grants).
--   2) RPC public.log_qr_scan (anon/authenticated, VOLATILE SECURITY
--      DEFINER): normaliza como resolve_qr_code, clasifica contra
--      campaigns_and_events / land_dollar_tokens / profiles, deduplica
--      (raw_code, visitor_session_key) en ventana de 10 min e inserta.
--   3) Atribución de registros: profiles.acquisition_qr_code +
--      acquisition_qr_at, trigger BEFORE INSERT aislado que lee
--      auth.users.raw_user_meta_data->>'invite_code', y RPC
--      public.attach_my_qr_attribution (post-login / genesis-quest).
--   4) RPC Admin public.admin_get_qr_analytics (solo is_admin()):
--      por código: total_scans, unique_visitors, registrations_count
--      (cruza profiles.acquisition_qr_code, profiles.referrer_id y
--      land_dollar_tokens.first_claimed_by_user_id) y last_scanned_at.
--
-- Reglas: idempotente, sin BOM, sin BEGIN/COMMIT, CERO DROP TABLE,
-- 0 variables RECORD sin asignar, WHERE explícito en toda modificación.
-- ============================================================

-- ------------------------------------------------------------
-- 1) Tabla de eventos de escaneo QR
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.qr_scan_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  raw_code text NOT NULL,
  target_kind text NOT NULL DEFAULT 'unknown'
    CHECK (target_kind IN ('campaign', 'token', 'member', 'unknown')),
  campaign_slug text,
  token_short_code text,
  sponsor_user_id uuid,
  visitor_session_key text,
  landing_path text,
  referrer text,
  scanned_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_qr_scan_events_code_time
  ON public.qr_scan_events (raw_code, scanned_at DESC);
CREATE INDEX IF NOT EXISTS idx_qr_scan_events_campaign
  ON public.qr_scan_events (campaign_slug);
CREATE INDEX IF NOT EXISTS idx_qr_scan_events_token
  ON public.qr_scan_events (token_short_code);

ALTER TABLE public.qr_scan_events ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'qr_scan_events' AND policyname = 'qr_scan_events_select') THEN
    EXECUTE 'CREATE POLICY "qr_scan_events_select" ON public.qr_scan_events FOR SELECT TO authenticated USING (public.is_admin() OR sponsor_user_id = auth.uid())';
  END IF;
END $$;

GRANT SELECT ON public.qr_scan_events TO authenticated;
GRANT ALL ON public.qr_scan_events TO service_role;

-- ------------------------------------------------------------
-- 2) RPC público: log_qr_scan (anon + authenticated)
--    Normalización idéntica a resolve_qr_code (dominios + lower +
--    btrim '/'), clasificación exacta (sin LIKE salvo an_), dedup
--    (raw_code, visitor_session_key) en 10 minutos.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.log_qr_scan(
  p_code text,
  p_session_key text DEFAULT NULL,
  p_landing_path text DEFAULT NULL,
  p_referrer text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_code text := lower(btrim(COALESCE(p_code, '')));
  v_key text := btrim(COALESCE(p_session_key, ''));
  v_kind text := 'unknown';
  v_slug text;
  v_token text;
  v_sponsor uuid;
BEGIN
  IF v_code = '' THEN RAISE EXCEPTION 'CODE_REQUIRED'; END IF;
  -- Fase 10: limpiar prefijos de dominio (www.reforest.al / reforest.al / rfr.st)
  v_code := regexp_replace(v_code, '^https?://', '');
  v_code := regexp_replace(v_code, '^www\.', '');
  v_code := regexp_replace(v_code, '^(reforest\.al|rfr\.st)/', '');
  v_code := btrim(v_code, '/');
  IF v_code = '' THEN RAISE EXCEPTION 'CODE_REQUIRED'; END IF;
  IF v_key = '' THEN v_key := 'anon-' || gen_random_uuid()::text; END IF;

  -- 1) campaña (igualdad exacta, protege '$' y '_')
  SELECT c.campaign_slug, c.default_sponsor_user_id INTO v_slug, v_sponsor
  FROM public.campaigns_and_events c
  WHERE lower(btrim(c.campaign_slug)) = v_code AND c.is_active
  LIMIT 1;
  IF v_slug IS NOT NULL THEN
    v_kind := 'campaign';
  ELSE
    -- 2) short_code Land-Dollar (Base62 4-5)
    IF v_code ~ '^[a-z0-9]{4,5}$' THEN
      SELECT t.short_code, COALESCE(t.assigned_sponsor_id, t.user_id) INTO v_token, v_sponsor
      FROM public.land_dollar_tokens t
      WHERE lower(t.short_code) = v_code
      LIMIT 1;
      IF v_token IS NOT NULL THEN v_kind := 'token'; END IF;
    END IF;
    -- 3) miembro (nickname / referral_code, case-insensitive)
    IF v_kind = 'unknown' THEN
      SELECT p.id INTO v_sponsor
      FROM public.profiles p
      WHERE lower(btrim(p.nickname)) = v_code OR lower(btrim(p.referral_code)) = v_code
      ORDER BY (lower(btrim(p.nickname)) = v_code) DESC, p.created_at ASC
      LIMIT 1;
      IF v_sponsor IS NOT NULL THEN v_kind := 'member'; END IF;
    END IF;
  END IF;

  -- dedup: mismo (raw_code, visitor_session_key) en los últimos 10 min
  IF EXISTS (
    SELECT 1 FROM public.qr_scan_events e
    WHERE e.raw_code = v_code
      AND e.visitor_session_key = v_key
      AND e.scanned_at > now() - interval '10 minutes'
  ) THEN
    RETURN jsonb_build_object('status', 'duplicate', 'raw_code', v_code, 'target_kind', v_kind);
  END IF;

  INSERT INTO public.qr_scan_events
    (raw_code, target_kind, campaign_slug, token_short_code, sponsor_user_id, visitor_session_key, landing_path, referrer)
  VALUES
    (v_code, v_kind, v_slug, v_token, v_sponsor, v_key, p_landing_path, p_referrer);

  RETURN jsonb_build_object('status', 'ok', 'raw_code', v_code, 'target_kind', v_kind);
END $fn$;

REVOKE EXECUTE ON FUNCTION public.log_qr_scan(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.log_qr_scan(text, text, text, text) TO anon, authenticated;

-- ------------------------------------------------------------
-- 3) Atribución de registros por QR
-- ------------------------------------------------------------
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS acquisition_qr_code text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS acquisition_qr_at timestamptz;

-- 3.1) Trigger aislado BEFORE INSERT: lee invite_code de auth.users
CREATE OR REPLACE FUNCTION public.ea11_capture_profile_qr_from_auth()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_code text;
BEGIN
  IF NEW.acquisition_qr_code IS NULL OR btrim(COALESCE(NEW.acquisition_qr_code, '')) = '' THEN
    SELECT lower(btrim(COALESCE(u.raw_user_meta_data->>'invite_code', ''))) INTO v_code
    FROM auth.users u
    WHERE u.id = NEW.id;
    v_code := btrim(COALESCE(v_code, ''));
    IF v_code <> '' THEN
      NEW.acquisition_qr_code := v_code;
      NEW.acquisition_qr_at := now();
    END IF;
  END IF;
  RETURN NEW;
END $fn$;

DROP TRIGGER IF EXISTS ea11_capture_profile_qr_from_auth ON public.profiles;
CREATE TRIGGER ea11_capture_profile_qr_from_auth
  BEFORE INSERT ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.ea11_capture_profile_qr_from_auth();

-- 3.2) RPC authenticated: completa la atribución si sigue NULL
--      (cubre flujos /genesis-quest y post-login)
CREATE OR REPLACE FUNCTION public.attach_my_qr_attribution(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_code text := lower(btrim(COALESCE(p_code, '')));
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  v_code := regexp_replace(v_code, '^https?://', '');
  v_code := regexp_replace(v_code, '^www\.', '');
  v_code := regexp_replace(v_code, '^(reforest\.al|rfr\.st)/', '');
  v_code := btrim(v_code, '/');
  IF v_code = '' THEN RAISE EXCEPTION 'CODE_REQUIRED'; END IF;

  PERFORM set_config('app.bypass_profile_guard', 'on', true);
  UPDATE public.profiles
     SET acquisition_qr_code = v_code,
         acquisition_qr_at = COALESCE(acquisition_qr_at, now()),
         updated_at = now()
   WHERE id = v_uid
     AND acquisition_qr_code IS NULL;
  PERFORM set_config('app.bypass_profile_guard', 'off', true);

  RETURN jsonb_build_object('ok', true, 'user_id', v_uid, 'acquisition_qr_code', v_code, 'updated', FOUND);
END $fn$;

REVOKE EXECUTE ON FUNCTION public.attach_my_qr_attribution(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.attach_my_qr_attribution(text) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 4) RPC Admin: analíticas QR por código (solo is_admin())
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_get_qr_analytics()
RETURNS TABLE (
  raw_code text,
  campaign_slug text,
  token_short_code text,
  sponsor_user_id uuid,
  total_scans bigint,
  unique_visitors bigint,
  registrations_count bigint,
  last_scanned_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'INSUFFICIENT_PRIVILEGE: admin role required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH g AS (
    SELECT e.raw_code AS g_raw_code,
           MAX(e.campaign_slug) AS g_campaign_slug,
           MAX(e.token_short_code) AS g_token_short_code,
           MAX(e.sponsor_user_id) AS g_sponsor_user_id,
           COUNT(*)::bigint AS g_total_scans,
           COUNT(DISTINCT e.visitor_session_key)::bigint AS g_unique_visitors,
           MAX(e.scanned_at) AS g_last_scanned_at
    FROM public.qr_scan_events e
    GROUP BY e.raw_code
  )
  SELECT g.g_raw_code,
         g.g_campaign_slug,
         g.g_token_short_code,
         g.g_sponsor_user_id,
         g.g_total_scans,
         g.g_unique_visitors,
         (
           (SELECT COUNT(*)::bigint FROM public.profiles p WHERE p.acquisition_qr_code = g.g_raw_code)
           + COALESCE((SELECT COUNT(*)::bigint FROM public.profiles p2
                        WHERE g.g_sponsor_user_id IS NOT NULL
                          AND p2.referrer_id = g.g_sponsor_user_id
                          AND p2.acquisition_qr_code IS NULL), 0)
           + COALESCE((SELECT COUNT(*)::bigint FROM public.land_dollar_tokens t
                        WHERE g.g_token_short_code IS NOT NULL
                          AND t.first_claimed_by_user_id IS NOT NULL
                          AND lower(t.short_code) = lower(g.g_token_short_code)), 0)
         )::bigint,
         g.g_last_scanned_at
  FROM g;
END $fn$;

REVOKE EXECUTE ON FUNCTION public.admin_get_qr_analytics() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_qr_analytics() TO authenticated, service_role;

-- ------------------------------------------------------------
-- VERIFICACIÓN (solo lectura):
-- SELECT raw_code, target_kind, total_scans, unique_visitors, registrations_count, last_scanned_at
--   FROM public.admin_get_qr_analytics() ORDER BY total_scans DESC LIMIT 20;
-- SELECT count(*) FROM public.qr_scan_events;
-- ============================================================
