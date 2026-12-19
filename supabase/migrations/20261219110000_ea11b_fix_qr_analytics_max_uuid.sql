-- ============================================================================
-- EA11B — FIX SQLSTATE 42883 `function max(uuid) does not exist` en
-- public.admin_get_qr_analytics() (migración ea11).
--
-- Causa: en el CTE `g` de ea11 se aplica MAX sobre la columna uuid
-- qr_scan_events.sponsor_user_id. PostgreSQL no dispone del
-- agregado max(uuid) (uuid no tiene operador de comparación de orden
-- por defecto) → 42883 en runtime al llamar el RPC admin.
--
-- Fix: `MAX(e.sponsor_user_id::text)::uuid` — el orden lexicográfico de la
-- representación canónica uuid::text es consistente con el orden del tipo
-- uuid, y el cast de vuelta preserva el tipo de la columna OUT
-- (sponsor_user_id uuid), por lo que `p2.referrer_id = g.g_sponsor_user_id`
-- sigue comparando uuid = uuid.
--
-- Auditoría ea11 (resto sin riesgo de tipos):
--   - log_qr_scan: sin agregados sobre uuid (SELECT..INTO + INSERT) — OK.
--   - ea11_capture_profile_qr_from_auth: trigger, sin agregados — OK.
--   - attach_my_qr_attribution: UPDATE con WHERE id = v_uid (uuid=uuid) — OK.
--   - MAX(e.campaign_slug) / MAX(e.token_short_code) son text — OK.
--   - MAX(e.scanned_at) es timestamptz — OK.
--
-- Reglas: idempotente (CREATE OR REPLACE con firma idéntica), sin BOM,
-- sin BEGIN/COMMIT, sin DROP, firma/SECURITY DEFINER/SET search_path/
-- GRANT conservados respecto a ea11.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- RPC Admin: analíticas QR por código (solo is_admin()) — redefinición
-- idéntica a ea11 salvo el agregado sobre uuid.
-- ----------------------------------------------------------------------------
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
           MAX(e.sponsor_user_id::text)::uuid AS g_sponsor_user_id,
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

-- ============================================================================
-- VERIFICACIÓN (solo lectura):
-- SELECT raw_code, sponsor_user_id, total_scans, unique_visitors, registrations_count, last_scanned_at
--   FROM public.admin_get_qr_analytics() ORDER BY total_scans DESC LIMIT 20;
-- ============================================================================
