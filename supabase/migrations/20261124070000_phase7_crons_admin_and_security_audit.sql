-- ============================================================
-- 20261124070000_phase7_crons_admin_and_security_audit.sql
-- FASE 7 (FINAL) — Automatizaciones CRON de entropía y roll-back,
-- Panel de Administración Cooperativo (RPCs admin_*) y auditoría
-- final de seguridad RLS sobre Staging (zbpdmynzossclbkoisgx).
--
-- Reglas: idempotente (IF NOT EXISTS / OR REPLACE / DO $$ guards),
-- sin BOM, sin BEGIN/COMMIT (el runner de Supabase envuelve la migración),
-- CERO DROP TABLE. Solo CREATE OR REPLACE FUNCTION sobre funciones propias.
-- ============================================================

-- ------------------------------------------------------------
-- 1) EXTENSIONES DE ESQUEMA (idempotentes, ADD COLUMN IF NOT EXISTS)
-- ------------------------------------------------------------
-- profiles: roll-back de prospectos (Módulo V Cap. 2.1) + insignia pionero
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS rollback_notified_at TIMESTAMPTZ;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS rollback_completed_at TIMESTAMPTZ;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS pioneer_badge_months INTEGER NOT NULL DEFAULT 0 CHECK (pioneer_badge_months >= 0);

-- node_brightness: columna explícita brightness_pct (piso estricto 20%)
ALTER TABLE public.node_brightness ADD COLUMN IF NOT EXISTS brightness_pct INTEGER NOT NULL DEFAULT 100;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'node_brightness_pct_check') THEN
    ALTER TABLE public.node_brightness ADD CONSTRAINT node_brightness_pct_check CHECK (brightness_pct BETWEEN 20 AND 100);
  END IF;
END $$;
-- backfill idempotente desde luminosity (solo si difiere)
UPDATE public.node_brightness
SET brightness_pct = LEAST(100, GREATEST(20, ROUND(COALESCE(luminosity, 1) * 100)::int))
WHERE brightness_pct <> LEAST(100, GREATEST(20, ROUND(COALESCE(luminosity, 1) * 100)::int));

-- user_quest_responses: marca anti-doble-pago del bono de co-creación
ALTER TABLE public.user_quest_responses ADD COLUMN IF NOT EXISTS innovation_awarded BOOLEAN NOT NULL DEFAULT FALSE;

-- genesis_missions: activación/desactivación operativa desde el panel
ALTER TABLE public.genesis_missions ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
UPDATE public.genesis_missions SET is_active = (status = 'active') WHERE is_active <> (status = 'active');

-- ------------------------------------------------------------
-- 2) TABLAS NUEVAS FASE 7 (RLS estricto, solo lectura admin)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.quarterly_share_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quarter TEXT NOT NULL,                       -- 'YYYY-Qn'
  batch_no TEXT NOT NULL,
  approved_by UUID REFERENCES public.profiles(id),
  claims_count INTEGER NOT NULL DEFAULT 0 CHECK (claims_count >= 0),
  total_dm2 INTEGER NOT NULL DEFAULT 0 CHECK (total_dm2 >= 0),
  skr04_move TEXT NOT NULL DEFAULT '3510->2900',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (quarter, batch_no)
);

CREATE TABLE IF NOT EXISTS public.admin_cron_runs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cron_name TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  affected INTEGER NOT NULL DEFAULT 0,
  details JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_admin_cron_runs_name_started ON public.admin_cron_runs (cron_name, started_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['quarterly_share_batches', 'admin_cron_runs']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated, service_role', t);
  END LOOP;
END $$;

DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='quarterly_share_batches' AND policyname='qsb_admin_read') THEN EXECUTE 'CREATE POLICY "qsb_admin_read" ON public.quarterly_share_batches FOR SELECT TO authenticated USING (is_admin_safe())'; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='admin_cron_runs' AND policyname='acr_admin_read') THEN EXECUTE 'CREATE POLICY "acr_admin_read" ON public.admin_cron_runs FOR SELECT TO authenticated USING (is_admin_safe())'; END IF; END $$;

-- ------------------------------------------------------------
-- 3) TRIGGER PROTECTOR: nuevas columnas server-only en profiles
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_profile_escalation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_bypass boolean := COALESCE(current_setting('app.bypass_profile_guard', true), '') = 'on';
BEGIN
  IF v_bypass OR auth.role() = 'service_role' THEN
    RETURN NEW;
  END IF;
  IF NEW.referrer_id IS DISTINCT FROM OLD.referrer_id AND OLD.referrer_id IS NOT NULL THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: referrer_id is immutable';
  END IF;
  IF NEW.membership_stage IS DISTINCT FROM OLD.membership_stage THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: membership_stage cannot be changed directly';
  END IF;
  IF NEW.prepaid_ld_credits IS DISTINCT FROM OLD.prepaid_ld_credits THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: prepaid_ld_credits is server-only';
  END IF;
  IF NEW.pioneer_harvested_dm2 IS DISTINCT FROM OLD.pioneer_harvested_dm2 THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: pioneer_harvested_dm2 is server-only';
  END IF;
  IF NEW.identity_dedup_hash IS DISTINCT FROM OLD.identity_dedup_hash THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: identity_dedup_hash is server-only';
  END IF;
  IF NEW.field_pioneer_certified IS DISTINCT FROM OLD.field_pioneer_certified THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: field_pioneer_certified is server-only';
  END IF;
  IF NEW.field_pioneer_certified_at IS DISTINCT FROM OLD.field_pioneer_certified_at THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: field_pioneer_certified_at is server-only';
  END IF;
  IF NEW.wax_seal_privilege_tier IS DISTINCT FROM OLD.wax_seal_privilege_tier THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: wax_seal_privilege_tier is server-only';
  END IF;
  IF NEW.rollback_notified_at IS DISTINCT FROM OLD.rollback_notified_at THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: rollback_notified_at is server-only';
  END IF;
  IF NEW.rollback_completed_at IS DISTINCT FROM OLD.rollback_completed_at THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: rollback_completed_at is server-only';
  END IF;
  IF NEW.pioneer_badge_months IS DISTINCT FROM OLD.pioneer_badge_months THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: pioneer_badge_months is server-only';
  END IF;
  RETURN NEW;
END $$;

-- ------------------------------------------------------------
-- 4) HELPERS DE SEGURIDAD FASE 7
-- ------------------------------------------------------------
-- is_admin(): service_role o profiles.role = 'admin' (vía is_admin_safe)
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(auth.role(), '') = 'service_role' OR public.is_admin_safe();
$$;
REVOKE EXECUTE ON FUNCTION public.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;

-- require_admin(): rechaza con SQLSTATE 42501 cualquier no-autorizado
CREATE OR REPLACE FUNCTION public.require_admin()
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'INSUFFICIENT_PRIVILEGE: admin role required' USING ERRCODE = '42501';
  END IF;
END $$;
REVOKE EXECUTE ON FUNCTION public.require_admin() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.require_admin() TO service_role;

-- internal_award_community_xp: pilar Community & Myzel [C] (server-only)
CREATE OR REPLACE FUNCTION public.internal_award_community_xp(
  p_user_id uuid, p_amount integer, p_source text, p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_idem uuid;
BEGIN
  IF p_user_id IS NULL OR p_amount IS NULL OR p_amount <= 0
     OR NULLIF(btrim(COALESCE(p_idempotency_key, '')), '') IS NULL THEN
    RAISE EXCEPTION 'INVALID_ARGS';
  END IF;
  INSERT INTO public.xp_award_log (user_id, pillar, amount, source, idempotency_key)
  VALUES (p_user_id, 'community', p_amount, COALESCE(NULLIF(btrim(p_source), ''), 'internal'), p_idempotency_key)
  ON CONFLICT (user_id, idempotency_key) DO NOTHING
  RETURNING id INTO v_idem;
  IF v_idem IS NULL THEN
    RETURN jsonb_build_object('status', 'duplicate', 'idempotency_key', p_idempotency_key);
  END IF;
  INSERT INTO public.user_xp (user_id, pillar, xp, updated_at)
  VALUES (p_user_id, 'community', p_amount, NOW())
  ON CONFLICT (user_id, pillar) DO UPDATE SET xp = public.user_xp.xp + EXCLUDED.xp, updated_at = NOW();
  RETURN jsonb_build_object('ok', true, 'pillar', 'community', 'amount', p_amount);
END $$;
REVOKE EXECUTE ON FUNCTION public.internal_award_community_xp(uuid, integer, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_award_community_xp(uuid, integer, text, text) TO service_role;

-- ------------------------------------------------------------
-- 5) MOTORES AUTOMATIZADOS (CRONS) — service_role uniquement
-- ------------------------------------------------------------

-- 5.1) Entropía Suave mensual + Autoconversión por abandono (>180 días)
--      Módulo IV Cap. 4: -10% brightness por mes de inactividad (piso 20%)
CREATE OR REPLACE FUNCTION public.run_monthly_soft_entropy()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_started timestamptz := NOW();
  r record;
  v_days int; v_months int; v_new_pct int;
  v_entropy_affected int := 0;
  v_auto_affected int := 0; v_dm2_total int := 0; v_skipped int := 0;
  v_balance int; v_multiples int; v_quarter text; v_year_eur numeric;
BEGIN
  -- 1) Entropía suave: socios SIN suscripción activa e inactividad > 30 días
  FOR r IN
    SELECT p.id, p.last_active_at, COALESCE(nb.brightness_pct, 100) AS pct
    FROM public.profiles p
    LEFT JOIN public.node_brightness nb ON nb.node_id = p.id::text
    WHERE p.rollback_completed_at IS NULL
      AND NOT public.has_active_subscription(p.id)
      AND p.last_active_at < NOW() - INTERVAL '30 days'
  LOOP
    v_days := FLOOR(EXTRACT(EPOCH FROM (NOW() - r.last_active_at)) / 86400)::int;
    v_months := v_days / 30;
    -- nunca muere el nodo (piso 20%) y nunca se sube el brillo: solo se reduce
    v_new_pct := GREATEST(20, LEAST(r.pct, 100 - 10 * v_months));
    IF v_new_pct < r.pct THEN
      INSERT INTO public.node_brightness (node_id, luminosity, brightness_pct)
      VALUES (r.id::text, v_new_pct / 100.0, v_new_pct)
      ON CONFLICT (node_id) DO UPDATE SET luminosity = EXCLUDED.luminosity, brightness_pct = EXCLUDED.brightness_pct, updated_at = NOW();
      v_entropy_affected := v_entropy_affected + 1;
    END IF;
  END LOOP;

  -- 2) Autoconversión por abandono prolongado (>180 días, verificado, sin suscripción, >= 100 P)
  FOR r IN
    SELECT p.id, p.last_active_at
    FROM public.profiles p
    WHERE p.membership_stage = 'VERIFIED_MEMBER_15GENG'
      AND p.rollback_completed_at IS NULL
      AND NOT public.has_active_subscription(p.id)
      AND p.last_active_at < NOW() - INTERVAL '180 days'
  LOOP
    SELECT COALESCE(SUM(amount), 0)::int INTO v_balance FROM public.ic_ledger WHERE user_id = r.id;
    v_multiples := v_balance / 100; -- múltiplos completos de 100 P = 1 dm²
    IF v_multiples >= 1 THEN
      SELECT COALESCE(SUM(shares_converted), 0) * 0.01 INTO v_year_eur
      FROM public.share_conversions WHERE user_id = r.id AND created_at >= date_trunc('year', NOW());
      IF COALESCE(v_year_eur, 0) + v_multiples * 0.01 <= 255.00 THEN
        BEGIN
          PERFORM public.internal_lifo_deduct(r.id, v_multiples * 100, 'soft_entropy_autoconversion',
            jsonb_build_object('dm2', v_multiples, 'reason', 'abandon_prolonged_180d'));
          v_quarter := to_char(NOW(), 'YYYY-"Q"Q');
          INSERT INTO public.quarterly_share_claims (user_id, dm2_claimed, skr04_account, status, quarter)
          VALUES (r.id, v_multiples, '3510', 'RESERVED_QUARTERLY', v_quarter);
          INSERT INTO public.share_conversions (user_id, shares_converted, mature_points_spent)
          VALUES (r.id, v_multiples, v_multiples * 100);
          PERFORM set_config('app.bypass_profile_guard', 'on', true);
          UPDATE public.profiles SET pioneer_harvested_dm2 = pioneer_harvested_dm2 + v_multiples WHERE id = r.id;
          PERFORM set_config('app.bypass_profile_guard', 'off', true);
          v_auto_affected := v_auto_affected + 1;
          v_dm2_total := v_dm2_total + v_multiples;
        EXCEPTION WHEN OTHERS THEN
          v_skipped := v_skipped + 1; -- p. ej. puntos insuficientes en lotes LIFO
        END;
      END IF;
    END IF;
  END LOOP;

  INSERT INTO public.admin_cron_runs (cron_name, started_at, finished_at, affected, details)
  VALUES ('run_monthly_soft_entropy', v_started, NOW(), v_entropy_affected + v_auto_affected,
          jsonb_build_object('entropy_affected', v_entropy_affected, 'autoconverted', v_auto_affected,
                             'dm2_autoconverted', v_dm2_total, 'skipped', v_skipped));
  RETURN jsonb_build_object('ok', true, 'entropy_affected', v_entropy_affected,
                            'autoconverted', v_auto_affected, 'dm2_autoconverted', v_dm2_total, 'skipped', v_skipped);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.run_monthly_soft_entropy() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_monthly_soft_entropy() TO service_role;

-- 5.2) Roll-Back de prospectos: 90 días + 14 días de gracia (Módulo V Cap. 2.1)
CREATE OR REPLACE FUNCTION public.run_seedling_90d_rollback()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_started timestamptz := NOW();
  r record;
  v_notified int := 0; v_rolled int := 0; v_batch uuid;
BEGIN
  FOR r IN
    SELECT p.id, p.referrer_id, p.rollback_notified_at, p.last_active_at
    FROM public.profiles p
    WHERE p.membership_stage = 'SEEDLING_PROSPECT'
      AND p.rollback_completed_at IS NULL
      AND p.last_active_at < NOW() - INTERVAL '90 days'
  LOOP
    IF r.rollback_notified_at IS NULL THEN
      -- primer aviso: 14 días de gracia
      PERFORM set_config('app.bypass_profile_guard', 'on', true);
      UPDATE public.profiles SET rollback_notified_at = NOW(), last_active_at = last_active_at WHERE id = r.id;
      PERFORM set_config('app.bypass_profile_guard', 'off', true);
      v_notified := v_notified + 1;
    ELSIF r.rollback_notified_at < NOW() - INTERVAL '14 days' THEN
      -- roll-back completo: devolver el 1 dm² provisional al lote del padrino original
      IF r.referrer_id IS NOT NULL THEN
        SELECT batch_id INTO v_batch
        FROM public.sponsor_pool_queue
        WHERE sponsor_user_id = r.referrer_id AND shares_remaining < shares_total
        ORDER BY created_at ASC
        LIMIT 1;
        IF v_batch IS NOT NULL THEN
          UPDATE public.sponsor_pool_queue SET shares_remaining = shares_remaining + 1 WHERE batch_id = v_batch;
        END IF;
      END IF;
      -- reciclar los puntos de onboarding no cosechados a TOPF_B
      INSERT INTO public.pool_counter_financing_ledger (pool, amount_points, reason, related_user_id)
      VALUES ('TOPF_B', 100, 'seedling_rollback_recycle_1dm2', r.id);
      PERFORM set_config('app.bypass_profile_guard', 'on', true);
      UPDATE public.profiles SET rollback_completed_at = NOW() WHERE id = r.id;
      PERFORM set_config('app.bypass_profile_guard', 'off', true);
      v_rolled := v_rolled + 1;
    END IF;
  END LOOP;

  INSERT INTO public.admin_cron_runs (cron_name, started_at, finished_at, affected, details)
  VALUES ('run_seedling_90d_rollback', v_started, NOW(), v_notified + v_rolled,
          jsonb_build_object('notified_90d', v_notified, 'rollback_completed', v_rolled));
  RETURN jsonb_build_object('ok', true, 'notified_90d', v_notified, 'rollback_completed', v_rolled);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.run_seedling_90d_rollback() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_seedling_90d_rollback() TO service_role;

-- 5.3) Liberación de Ecos Sybil maduros (Módulo V Cap. 6)
CREATE OR REPLACE FUNCTION public.release_matured_pending_echoes()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_started timestamptz := NOW();
  v_released int := 0;
BEGIN
  -- a la cartera del padrino cuando el ahijado actuó en un segundo día calendario
  -- o completó su verificación §15b GenG / suscripción
  INSERT INTO public.ic_ledger (user_id, amount, source, metadata, tax_origin)
  SELECT pe.sponsor_id, pe.amount, 'sponsor_echo_release',
         jsonb_build_object('echo_id', pe.id, 'child_id', pe.child_id), 'NETWORK_BOUNTY'
  FROM public.pending_sponsor_echoes pe
  JOIN public.profiles p ON p.id = pe.child_id
  WHERE pe.status = 'PENDING_GERMINATION'
    AND (DATE(p.last_active_at) > DATE(pe.created_at)
         OR p.membership_stage = 'VERIFIED_MEMBER_15GENG'
         OR public.has_active_subscription(p.id));

  UPDATE public.pending_sponsor_echoes pe
  SET status = 'RELEASED', released_at = NOW()
  FROM public.profiles p
  WHERE p.id = pe.child_id
    AND pe.status = 'PENDING_GERMINATION'
    AND (DATE(p.last_active_at) > DATE(pe.created_at)
         OR p.membership_stage = 'VERIFIED_MEMBER_15GENG'
         OR public.has_active_subscription(p.id));
  GET DIAGNOSTICS v_released := ROW_COUNT;

  INSERT INTO public.admin_cron_runs (cron_name, started_at, finished_at, affected, details)
  VALUES ('release_matured_pending_echoes', v_started, NOW(), v_released,
          jsonb_build_object('echoes_released', v_released));
  RETURN jsonb_build_object('ok', true, 'echoes_released', v_released);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.release_matured_pending_echoes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_matured_pending_echoes() TO service_role;

-- ------------------------------------------------------------
-- 6) REGISTRO EN pg_cron (solo si la extensión está habilitada)
-- ------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF NOT EXISTS (SELECT 1 FROM cron.job WHERE job_name = 'phase7-monthly-soft-entropy') THEN
      PERFORM cron.schedule('phase7-monthly-soft-entropy', '0 3 1 * *', 'SELECT public.run_monthly_soft_entropy()');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM cron.job WHERE job_name = 'phase7-seedling-90d-rollback') THEN
      PERFORM cron.schedule('phase7-seedling-90d-rollback', '0 4 * * *', 'SELECT public.run_seedling_90d_rollback()');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM cron.job WHERE job_name = 'phase7-release-matured-echoes') THEN
      PERFORM cron.schedule('phase7-release-matured-echoes', '30 * * * *', 'SELECT public.release_matured_pending_echoes()');
    END IF;
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron schedule omitido (entorno sin pg_cron habilitado): %', SQLERRM;
END $$;

-- ------------------------------------------------------------
-- 7) RPCs DEL PANEL DE ADMINISTRACIÓN COOPERATIVO
--    Todos verifican require_admin() (SQLSTATE 42501 si no admin)
-- ------------------------------------------------------------

-- 7.1) Vista general del dashboard (métricas reales en una llamada)
CREATE OR REPLACE FUNCTION public.admin_get_dashboard_overview()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_topfa int; v_topfb int; v_recycled int;
  v_reserved_dm2 int; v_reserved_count int;
  v_oblig_eur numeric; v_avail_eur numeric; v_deficit numeric;
  v_lots int; v_shares_left int; v_lot1 jsonb;
BEGIN
  PERFORM public.require_admin();

  SELECT COALESCE(SUM(amount_points), 0)::int INTO v_topfa
  FROM public.pool_counter_financing_ledger WHERE pool = 'TOPF_A';
  SELECT COALESCE(SUM(amount_points), 0)::int INTO v_topfb
  FROM public.pool_counter_financing_ledger WHERE pool = 'TOPF_B';
  SELECT COALESCE(SUM(amount_points), 0)::int INTO v_recycled
  FROM public.pool_counter_financing_ledger
  WHERE pool = 'TOPF_B'
    AND (reason ILIKE '%recycle%' OR reason ILIKE '%lifo%' OR reason ILIKE '%kuendigungsbremse%' OR reason ILIKE '%grade_unlock%');

  SELECT COALESCE(SUM(dm2_claimed), 0)::int, COUNT(*)::int INTO v_reserved_dm2, v_reserved_count
  FROM public.quarterly_share_claims WHERE status = 'RESERVED_QUARTERLY' AND skr04_account = '3510';

  v_oblig_eur := v_reserved_dm2 * 0.01;                       -- 1 dm² = 0,01 €
  v_avail_eur := v_topfa / 10000.0 * 0.8;                     -- regla del 80% neto sobre Topf A (1 € = 10.000 P)
  v_deficit := GREATEST(0, v_oblig_eur - v_avail_eur);        -- Topf B es la cobertura de respaldo (ámbar)

  SELECT COUNT(*)::int, COALESCE(SUM(shares_remaining), 0)::int INTO v_lots, v_shares_left
  FROM public.sponsor_pool_queue;

  SELECT jsonb_build_object(
           'batch_id', q.batch_id, 'sponsor_user_id', q.sponsor_user_id,
           'sponsor_email', p.email, 'sponsor_name', p.name,
           'shares_total', q.shares_total, 'shares_remaining', q.shares_remaining,
           'source_type', q.source_type, 'created_at', q.created_at)
  INTO v_lot1
  FROM public.sponsor_pool_queue q LEFT JOIN public.profiles p ON p.id = q.sponsor_user_id
  WHERE q.batch_id = '00000000-0000-0000-0000-000000000001';

  RETURN jsonb_build_object(
    'topf_a_points', v_topfa,
    'topf_b_points', v_topfb,
    'recycled_lifo_points', v_recycled,
    'reserved_dm2', v_reserved_dm2,
    'reserved_count', v_reserved_count,
    'obligations_eur', ROUND(v_oblig_eur, 2),
    'available_80pct_eur', ROUND(v_avail_eur, 2),
    'deficit_eur', ROUND(v_deficit, 2),
    'solvency', CASE
                  WHEN v_deficit <= 0 THEN 'GREEN'
                  WHEN v_topfb / 10000.0 >= v_deficit THEN 'AMBER'
                  ELSE 'RED'
                END,
    'pool_lots', v_lots,
    'pool_shares_remaining', v_shares_left,
    'lot_1', COALESCE(v_lot1, 'null'::jsonb),
    'pending_quarterly_claims', v_reserved_count,
    'pending_cocreation', (SELECT COUNT(*)::int FROM public.user_quest_responses WHERE innovation_awarded = FALSE),
    'pending_pioneer_claims', (SELECT COUNT(*)::int FROM public.pioneer_legacy_claims WHERE status = 'PENDING'),
    'pending_echoes', (SELECT COUNT(*)::int FROM public.pending_sponsor_echoes WHERE status = 'PENDING_GERMINATION'),
    'active_whitelists', (SELECT COUNT(*)::int FROM public.event_ip_whitelists WHERE expires_at > NOW())
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_get_dashboard_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_dashboard_overview() TO authenticated, service_role;

-- 7.2) Aprobación colectiva trimestral § 30 GenG (3510 -> 2900)
CREATE OR REPLACE FUNCTION public.admin_approve_quarterly_batch(p_quarter_label text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_quarter text; v_count int; v_dm2 int; v_batch_no text; v_details jsonb;
BEGIN
  PERFORM public.require_admin();
  v_quarter := CASE
    WHEN p_quarter_label ~ '^\d{4}-Q[1-4]$' THEN p_quarter_label
    WHEN p_quarter_label = '31.03' THEN to_char(NOW(), 'YYYY') || '-Q1'
    WHEN p_quarter_label = '30.06' THEN to_char(NOW(), 'YYYY') || '-Q2'
    WHEN p_quarter_label = '30.09' THEN to_char(NOW(), 'YYYY') || '-Q3'
    WHEN p_quarter_label = '31.12' THEN to_char(NOW(), 'YYYY') || '-Q4'
    ELSE NULL
  END;
  IF v_quarter IS NULL THEN
    RAISE EXCEPTION 'INVALID_QUARTER_LABEL: use YYYY-Qn (2026-Q4) o 31.03 / 30.06 / 30.09 / 31.12';
  END IF;

  SELECT COUNT(*)::int, COALESCE(SUM(dm2_claimed), 0)::int INTO v_count, v_dm2
  FROM public.quarterly_share_claims WHERE status = 'RESERVED_QUARTERLY' AND quarter = v_quarter;
  IF v_count = 0 THEN
    RAISE EXCEPTION 'NO_PENDING_CLAIMS_FOR_QUARTER %', v_quarter;
  END IF;

  -- transición atómica SKR 04: 3510 RESERVED_QUARTERLY -> 2900 Capital Social (§ 30 GenG)
  UPDATE public.quarterly_share_claims
  SET status = 'APPROVED_30GENG', skr04_account = '2900', approved_at = NOW()
  WHERE status = 'RESERVED_QUARTERLY' AND quarter = v_quarter;

  v_batch_no := v_quarter || '-B' || to_char(NOW(), 'YYYYMMDDHH24MI');
  INSERT INTO public.quarterly_share_batches (quarter, batch_no, approved_by, claims_count, total_dm2)
  VALUES (v_quarter, v_batch_no, auth.uid(), v_count, v_dm2);
  INSERT INTO public.verification_batches (batch_no, approved_by, expires_at)
  VALUES (v_batch_no, COALESCE(auth.uid()::text, 'service_role'), NOW() + INTERVAL '1 year');

  SELECT jsonb_agg(jsonb_build_object(
           'claim_id', c.id, 'user_id', c.user_id,
           'legal_name', COALESCE(btrim(COALESCE(mv.first_name, '') || ' ' || COALESCE(mv.last_name, '')), p.name),
           'street', mv.street, 'zip', mv.zip, 'city', mv.city, 'birth_date', mv.birth_date,
           'identity_dedup_hash', p.identity_dedup_hash,
           'dm2', c.dm2_claimed, 'quarter', c.quarter, 'skr04_move', '3510->2900'))
  INTO v_details
  FROM public.quarterly_share_claims c
  JOIN public.profiles p ON p.id = c.user_id
  LEFT JOIN public.member_verifications mv ON mv.user_id = c.user_id
  WHERE c.quarter = v_quarter AND c.status = 'APPROVED_30GENG' AND c.approved_at >= NOW() - INTERVAL '5 minutes';

  PERFORM public.log_admin_action('approve_quarterly_batch', 'quarterly_share_claims', v_quarter,
    jsonb_build_object('batch_no', v_batch_no, 'claims', v_count, 'dm2', v_dm2, 'skr04_move', '3510->2900'));

  RETURN jsonb_build_object('ok', true, 'quarter', v_quarter, 'batch_no', v_batch_no,
                            'claims', v_count, 'dm2_total', v_dm2, 'skr04_move', '3510->2900',
                            'details', COALESCE(v_details, '[]'::jsonb));
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_approve_quarterly_batch(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_approve_quarterly_batch(text) TO authenticated, service_role;

-- 7.3) Bono de Co-Creación: 50-100 P + pulso micelial 50 P + 50 XP C
CREATE OR REPLACE FUNCTION public.admin_award_cocreation_bonus(
  p_response_id uuid, p_bonus_points int, p_admin_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid;
BEGIN
  PERFORM public.require_admin();
  IF p_bonus_points IS NULL OR p_bonus_points < 50 OR p_bonus_points > 100 THEN
    RAISE EXCEPTION 'BONUS_OUT_OF_RANGE: p_bonus_points debe estar entre 50 y 100';
  END IF;
  SELECT user_id INTO v_uid FROM public.user_quest_responses WHERE id = p_response_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'RESPONSE_NOT_FOUND'; END IF;
  IF EXISTS (SELECT 1 FROM public.user_quest_responses WHERE id = p_response_id AND innovation_awarded) THEN
    RAISE EXCEPTION 'ALREADY_AWARDED: este bono ya fue pagado';
  END IF;

  INSERT INTO public.ic_ledger (user_id, amount, source, metadata, tax_origin)
  VALUES (v_uid, p_bonus_points, 'cocreation_bonus',
          jsonb_build_object('response_id', p_response_id, 'admin_note', COALESCE(p_admin_note, '')), 'SELF_REBATE');
  PERFORM public.myzel_distribute_activity(v_uid, 50, 'cocreation_bonus_myzel',
    jsonb_build_object('response_id', p_response_id), 'cocreate-myz-' || p_response_id::text);
  PERFORM public.internal_award_community_xp(v_uid, 50, 'cocreation_bonus', 'cocreate-xp-' || p_response_id::text);
  UPDATE public.user_quest_responses
  SET innovation_awarded = TRUE, admin_feedback = COALESCE(NULLIF(p_admin_note, ''), admin_feedback), updated_at = NOW()
  WHERE id = p_response_id;

  PERFORM public.log_admin_action('award_cocreation_bonus', 'user_quest_responses', p_response_id::text,
    jsonb_build_object('points', p_bonus_points, 'myzel_pulse', 50, 'xp_c', 50));

  RETURN jsonb_build_object('ok', true, 'user_id', v_uid, 'bonus_points', p_bonus_points,
                            'myzel_pulse', 50, 'xp_c', 50);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_award_cocreation_bonus(uuid, int, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_award_cocreation_bonus(uuid, int, text) TO authenticated, service_role;

-- 7.4) Resolución de reclamos de pioneros terra utopia / Startnext
CREATE OR REPLACE FUNCTION public.admin_resolve_pioneer_claim(
  p_claim_id uuid, p_decision text, p_granted_months int DEFAULT 0, p_admin_note text DEFAULT ''
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid;
BEGIN
  PERFORM public.require_admin();
  IF p_decision NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'INVALID_DECISION: use APPROVED o REJECTED';
  END IF;
  IF p_decision = 'APPROVED' AND (p_granted_months IS NULL OR p_granted_months < 0 OR p_granted_months > 36) THEN
    RAISE EXCEPTION 'INVALID_MONTHS: p_granted_months entre 0 y 36';
  END IF;
  SELECT user_id INTO v_uid FROM public.pioneer_legacy_claims WHERE id = p_claim_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'CLAIM_NOT_FOUND'; END IF;
  IF EXISTS (SELECT 1 FROM public.pioneer_legacy_claims WHERE id = p_claim_id AND status <> 'PENDING') THEN
    RAISE EXCEPTION 'CLAIM_ALREADY_RESOLVED';
  END IF;

  UPDATE public.pioneer_legacy_claims
  SET status = p_decision,
      notes = COALESCE(notes, '') || CASE WHEN COALESCE(p_admin_note, '') <> '' THEN ' | admin: ' || p_admin_note ELSE '' END
  WHERE id = p_claim_id;

  IF p_decision = 'APPROVED' THEN
    PERFORM set_config('app.bypass_profile_guard', 'on', true);
    UPDATE public.profiles
    SET pioneer_verification_status = 'VERIFIED',
        pioneer_badge_months = pioneer_badge_months + COALESCE(p_granted_months, 0)
    WHERE id = v_uid;
    PERFORM set_config('app.bypass_profile_guard', 'off', true);
  END IF;

  PERFORM public.log_admin_action('resolve_pioneer_claim', 'pioneer_legacy_claims', p_claim_id::text,
    jsonb_build_object('decision', p_decision, 'granted_months', COALESCE(p_granted_months, 0)));

  RETURN jsonb_build_object('ok', true, 'claim_id', p_claim_id, 'user_id', v_uid,
                            'decision', p_decision, 'granted_months', COALESCE(p_granted_months, 0));
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_resolve_pioneer_claim(uuid, text, int, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_resolve_pioneer_claim(uuid, text, int, text) TO authenticated, service_role;

-- 7.5) Whitelist temporal de IP/fingerprint para eventos (12 h por defecto)
CREATE OR REPLACE FUNCTION public.admin_manage_event_whitelist(
  p_action text, p_ip_or_fingerprint text, p_label text DEFAULT '', p_hours int DEFAULT 12
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_hours int; v_count int := 0; v_expires timestamptz;
BEGIN
  PERFORM public.require_admin();
  IF p_action NOT IN ('GRANT', 'REVOKE') THEN
    RAISE EXCEPTION 'INVALID_ACTION: use GRANT o REVOKE';
  END IF;
  IF NULLIF(btrim(COALESCE(p_ip_or_fingerprint, '')), '') IS NULL THEN
    RAISE EXCEPTION 'FINGERPRINT_REQUIRED';
  END IF;

  IF p_action = 'GRANT' THEN
    v_hours := LEAST(72, GREATEST(1, COALESCE(p_hours, 12)));
    v_expires := NOW() + (v_hours || ' hours')::interval;
    INSERT INTO public.event_ip_whitelists (fingerprint, reason, created_by, expires_at)
    VALUES (btrim(p_ip_or_fingerprint), COALESCE(NULLIF(btrim(p_label), ''), 'event_whitelist'), auth.uid(), v_expires);
    PERFORM public.log_admin_action('whitelist_grant', 'event_ip_whitelists', btrim(p_ip_or_fingerprint),
      jsonb_build_object('hours', v_hours, 'label', p_label));
    RETURN jsonb_build_object('ok', true, 'action', 'GRANT', 'fingerprint', btrim(p_ip_or_fingerprint),
                              'hours', v_hours, 'expires_at', v_expires);
  ELSE
    UPDATE public.event_ip_whitelists
    SET expires_at = LEAST(expires_at, NOW())
    WHERE fingerprint = btrim(p_ip_or_fingerprint) AND expires_at > NOW();
    GET DIAGNOSTICS v_count := ROW_COUNT;
    PERFORM public.log_admin_action('whitelist_revoke', 'event_ip_whitelists', btrim(p_ip_or_fingerprint),
      jsonb_build_object('revoked', v_count));
    RETURN jsonb_build_object('ok', true, 'action', 'REVOKE', 'fingerprint', btrim(p_ip_or_fingerprint),
                              'revoked', v_count);
  END IF;
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_manage_event_whitelist(text, text, text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_manage_event_whitelist(text, text, text, int) TO authenticated, service_role;

-- 7.6) Reasignación auditada del titular de un lote del Paten-Pool FIFO
CREATE OR REPLACE FUNCTION public.admin_reassign_sponsor_batch(p_batch_id uuid, p_new_sponsor_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_new uuid; v_old uuid;
BEGIN
  PERFORM public.require_admin();
  IF NULLIF(btrim(COALESCE(p_new_sponsor_email, '')), '') IS NULL THEN
    RAISE EXCEPTION 'NEW_SPONSOR_EMAIL_REQUIRED';
  END IF;
  SELECT id INTO v_new FROM public.profiles WHERE lower(email) = lower(btrim(p_new_sponsor_email)) ORDER BY created_at ASC LIMIT 1;
  IF v_new IS NULL THEN RAISE EXCEPTION 'SPONSOR_NOT_FOUND: %', p_new_sponsor_email; END IF;
  SELECT sponsor_user_id INTO v_old FROM public.sponsor_pool_queue WHERE batch_id = p_batch_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'BATCH_NOT_FOUND: %', p_batch_id; END IF;
  IF v_old = v_new THEN
    RETURN jsonb_build_object('ok', true, 'unchanged', true, 'batch_id', p_batch_id, 'sponsor_user_id', v_new);
  END IF;
  -- no altera shares_remaining ni los vínculos ya creados
  UPDATE public.sponsor_pool_queue SET sponsor_user_id = v_new WHERE batch_id = p_batch_id;
  PERFORM public.log_admin_action('reassign_sponsor_batch', 'sponsor_pool_queue', p_batch_id::text,
    jsonb_build_object('old_sponsor_id', v_old, 'new_sponsor_id', v_new, 'new_sponsor_email', p_new_sponsor_email));
  RETURN jsonb_build_object('ok', true, 'unchanged', false, 'batch_id', p_batch_id,
                            'old_sponsor_id', v_old, 'new_sponsor_id', v_new,
                            'new_sponsor_email', btrim(p_new_sponsor_email));
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_reassign_sponsor_batch(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reassign_sponsor_batch(uuid, text) TO authenticated, service_role;

-- 7.7) Ejecución manual de los crons de mantenimiento desde el panel admin
CREATE OR REPLACE FUNCTION public.admin_run_maintenance_cron(p_cron_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_result jsonb;
BEGIN
  PERFORM public.require_admin();
  IF p_cron_name = 'run_monthly_soft_entropy' THEN
    v_result := public.run_monthly_soft_entropy();
  ELSIF p_cron_name = 'run_seedling_90d_rollback' THEN
    v_result := public.run_seedling_90d_rollback();
  ELSIF p_cron_name = 'release_matured_pending_echoes' THEN
    v_result := public.release_matured_pending_echoes();
  ELSIF p_cron_name = 'all' THEN
    v_result := jsonb_build_object(
      'run_monthly_soft_entropy', public.run_monthly_soft_entropy(),
      'run_seedling_90d_rollback', public.run_seedling_90d_rollback(),
      'release_matured_pending_echoes', public.release_matured_pending_echoes());
  ELSE
    RAISE EXCEPTION 'UNKNOWN_CRON: use run_monthly_soft_entropy, run_seedling_90d_rollback, release_matured_pending_echoes o all';
  END IF;
  RETURN jsonb_build_object('ok', true, 'cron', p_cron_name, 'result', v_result);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_run_maintenance_cron(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_run_maintenance_cron(text) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 8) AUDITORÍA FINAL RLS / HARDENING (cierre de brechas menores)
-- ------------------------------------------------------------
-- 8.1) search_path fijo en TODAS las funciones SECURITY DEFINER legacy
ALTER FUNCTION public.handle_new_user() SET search_path = public;

-- 8.2) RLS reforzado en tablas sensibles del panel admin (lectura solo admin)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sybil_rate_limits', 'event_ip_whitelists', 'member_verifications', 'verification_batches']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON public.%I FROM authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated, service_role', t);
  END LOOP;
END $$;

DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='sybil_rate_limits' AND policyname='sybil_admin_read') THEN EXECUTE 'CREATE POLICY "sybil_admin_read" ON public.sybil_rate_limits FOR SELECT TO authenticated USING (is_admin_safe())'; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='event_ip_whitelists' AND policyname='whitelist_admin_read') THEN EXECUTE 'CREATE POLICY "whitelist_admin_read" ON public.event_ip_whitelists FOR SELECT TO authenticated USING (is_admin_safe())'; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='member_verifications' AND policyname='mv_admin_read') THEN EXECUTE 'CREATE POLICY "mv_admin_read" ON public.member_verifications FOR SELECT TO authenticated USING (is_admin_safe() OR user_id = auth.uid())'; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='verification_batches' AND policyname='vb_admin_read') THEN EXECUTE 'CREATE POLICY "vb_admin_read" ON public.verification_batches FOR SELECT TO authenticated USING (is_admin_safe())'; END IF; END $$;

-- campaigns_and_events: gestión admin (las campañas QR rfr.st/[slug])
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='campaigns_and_events' AND policyname='campaigns_admin_all') THEN EXECUTE 'CREATE POLICY "campaigns_admin_all" ON public.campaigns_and_events FOR ALL TO authenticated USING (is_admin_safe()) WITH CHECK (is_admin_safe())'; END IF; END $$;
REVOKE INSERT, UPDATE, DELETE ON public.campaigns_and_events FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.campaigns_and_events TO authenticated;

-- ic_ledger: lectura admin ya existente; asegurar que no hay escrituras de cliente
REVOKE INSERT, UPDATE, DELETE ON public.ic_ledger FROM anon, authenticated;

-- 8.3) ACL restrictivo en las funciones nuevas sensibles (defense in depth)
REVOKE EXECUTE ON FUNCTION public.run_monthly_soft_entropy() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.run_seedling_90d_rollback() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.release_matured_pending_echoes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_monthly_soft_entropy() TO service_role;
GRANT EXECUTE ON FUNCTION public.run_seedling_90d_rollback() TO service_role;
GRANT EXECUTE ON FUNCTION public.release_matured_pending_echoes() TO service_role;
