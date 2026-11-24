-- ============================================================
-- 20261124020000_myzel30_full_schema_and_engines.sql
-- FASE 3 — Myzel 3.0: esquema completo, aislamiento legacy NO destructivo
-- y motores RPC transaccionales (SECURITY DEFINER).
--
-- Reglas: idempotente (IF NOT EXISTS / OR REPLACE / DO $$ guards),
-- sin BOM, sin BEGIN/COMMIT (el runner de Supabase envuelve la migración).
-- CERO DROP TABLE. Solo DROP FUNCTION IF EXISTS sobre firmas propias que
-- se reemplazan (wallet_lifo_deduct, harvest_mature_dm2) para ampliar firma.
-- ============================================================

-- ------------------------------------------------------------
-- 1) AISLAMIENTO NO DESTRUCTIVO DE TABLAS LEGACY
--    Sin DROP: se revocan escrituras a clientes y se marcan DEPRECATED.
-- ------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['mlm_actions','mlm_referrals','referrals','beneficios_startnext',
                           'tier_benefits','support_levels','support_benefits','user_support_levels']
  LOOP
    IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
               WHERE n.nspname='public' AND c.relname=t AND c.relkind='r') THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON public.%I FROM anon, authenticated', t);
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('COMMENT ON TABLE public.%I IS ''DEPRECATED_MYZEL_3_0 — isolated in Phase 3. Do not write.''', t);
    END IF;
  END LOOP;
END $$;

-- Aislamiento de RPCs verticales legacy (el frontend ya no los llama desde Fase 2)
REVOKE EXECUTE ON FUNCTION public.claim_padrino_grade1(text, text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.spend_ic(uuid, integer, text, jsonb) FROM authenticated;

-- ------------------------------------------------------------
-- 2) EXTENSIONES DE profiles (ADD COLUMN IF NOT EXISTS)
-- ------------------------------------------------------------
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS nickname VARCHAR(32);
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS pioneer_harvested_dm2 INTEGER NOT NULL DEFAULT 0 CHECK (pioneer_harvested_dm2 >= 0);
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS pioneer_verification_status TEXT NOT NULL DEFAULT 'NONE';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS identity_dedup_hash TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_nickname_lower ON public.profiles (lower(nickname)) WHERE nickname IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_identity_dedup_hash ON public.profiles (identity_dedup_hash) WHERE identity_dedup_hash IS NOT NULL;

-- Trigger protector ampliado (reemplaza la función existente, el trigger ya existe)
CREATE OR REPLACE FUNCTION public.check_profile_escalation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_bypass boolean := COALESCE(current_setting('app.bypass_profile_guard', true), '') = 'on';
BEGIN
  IF v_bypass OR auth.role() = 'service_role' THEN
    RETURN NEW;
  END IF;
  -- Inmutables una vez fijados: referrer_id, membership_stage, prepaid_ld_credits,
  -- pioneer_harvested_dm2, identity_dedup_hash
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
  RETURN NEW;
END $$;

-- ------------------------------------------------------------
-- 3) ic_ledger: índice fiscal y default NETWORK_BOUNTY
-- ------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_ic_ledger_user_tax_created ON public.ic_ledger (user_id, tax_origin, created_at);
ALTER TABLE public.ic_ledger ALTER COLUMN tax_origin SET DEFAULT 'NETWORK_BOUNTY';

-- ------------------------------------------------------------
-- 4) sponsor_pool_queue: ampliar source_type + semilla Lote #1 (5.000 cuotas)
-- ------------------------------------------------------------
ALTER TABLE public.sponsor_pool_queue DROP CONSTRAINT IF EXISTS sponsor_pool_queue_source_type_check;
ALTER TABLE public.sponsor_pool_queue ADD CONSTRAINT sponsor_pool_queue_source_type_check
  CHECK (source_type IN ('EUR_DONATION','LIFO_POINTS','TRUEQUE_PHYSICAL'));
CREATE INDEX IF NOT EXISTS idx_sponsor_pool_fifo ON public.sponsor_pool_queue (created_at ASC) WHERE shares_remaining > 0;

DO $$
DECLARE v_founder uuid;
BEGIN
  SELECT id INTO v_founder FROM public.profiles WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1;
  IF v_founder IS NOT NULL THEN
    INSERT INTO public.sponsor_pool_queue (batch_id, sponsor_user_id, shares_total, shares_remaining, source_type, is_public)
    VALUES ('00000000-0000-0000-0000-000000000001', v_founder, 5000, 5000, 'EUR_DONATION', true)
    ON CONFLICT (batch_id) DO NOTHING;
  END IF;
END $$;

-- ------------------------------------------------------------
-- 5) anastomosis_log: orden canónico + unicidad de pareja
-- ------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'anastomosis_log_pair_order_check') THEN
    ALTER TABLE public.anastomosis_log ADD CONSTRAINT anastomosis_log_pair_order_check CHECK (user_a_id < user_b_id);
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS idx_anastomosis_pair ON public.anastomosis_log (user_a_id, user_b_id);
ALTER TABLE public.anastomosis_log ADD COLUMN IF NOT EXISTS challenge_question TEXT;
ALTER TABLE public.anastomosis_log ADD COLUMN IF NOT EXISTS challenge_answer_hash TEXT;

-- ------------------------------------------------------------
-- 6) campaigns_and_events: semillas idempotentes
-- ------------------------------------------------------------
INSERT INTO public.campaigns_and_events (campaign_slug, custom_headline, custom_subline, show_manual_sponsor_input, is_active)
SELECT 'start', 'Willkommen im Myzel', 'Dein Padrino kann hier eingetragen werden', true, true
WHERE NOT EXISTS (SELECT 1 FROM public.campaigns_and_events WHERE campaign_slug = 'start');
INSERT INTO public.campaigns_and_events (campaign_slug, custom_headline, custom_subline, show_manual_sponsor_input, is_active)
SELECT 'community', 'Gemeinsam reforsten', 'Community-Kampagne', false, true
WHERE NOT EXISTS (SELECT 1 FROM public.campaigns_and_events WHERE campaign_slug = 'community');

-- ------------------------------------------------------------
-- 7) TABLAS NUEVAS DEL SISTEMA MYZEL 3.0 (RLS estricto: solo lectura propia)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.opinion_shift_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id),
  mission_id UUID REFERENCES public.genesis_missions(id),
  step_index INTEGER NOT NULL,
  old_value JSONB, new_value JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS public.myzel_grade_unlocks (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id),
  grade INTEGER NOT NULL CHECK (grade IN (2,3,4)),
  points_spent INTEGER NOT NULL CHECK (points_spent > 0),
  points_received INTEGER NOT NULL DEFAULT 0,
  min_guarantee_target INTEGER NOT NULL,   -- 1.5x points_spent
  hard_cap_target INTEGER NOT NULL,        -- 5x points_spent
  unlocked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,          -- +30 días
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','EXPIRED','CAPPED')),
  UNIQUE (user_id, grade, status) 
);
-- la UNIQUE anterior falla si hay filas; usar índice parcial seguro:
DROP INDEX IF EXISTS idx_myzel_grade_unlocks_active;
CREATE UNIQUE INDEX IF NOT EXISTS idx_myzel_grade_unlocks_active ON public.myzel_grade_unlocks (user_id, grade) WHERE status = 'ACTIVE';
CREATE TABLE IF NOT EXISTS public.myzel_knocking_impulses (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  from_user_id UUID NOT NULL REFERENCES public.profiles(id),
  to_user_id UUID NOT NULL REFERENCES public.profiles(id),
  grade INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  week_start DATE NOT NULL DEFAULT date_trunc('week', NOW())::date,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS public.pending_sponsor_echoes (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sponsor_id UUID NOT NULL REFERENCES public.profiles(id),
  child_id UUID NOT NULL REFERENCES public.profiles(id),
  amount INTEGER NOT NULL DEFAULT 25,
  status TEXT NOT NULL DEFAULT 'PENDING_GERMINATION' CHECK (status IN ('PENDING_GERMINATION','RELEASED','CANCELLED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  released_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS public.sybil_rate_limits (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  fingerprint TEXT NOT NULL,          -- IP / device fingerprint
  rooted_count INTEGER NOT NULL DEFAULT 0,
  window_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS public.event_ip_whitelists (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  fingerprint TEXT NOT NULL,
  reason TEXT,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '12 hours')
);
CREATE TABLE IF NOT EXISTS public.pool_counter_financing_ledger (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pool TEXT NOT NULL CHECK (pool IN ('TOPF_A','TOPF_B')),
  amount_points INTEGER NOT NULL,
  reason TEXT NOT NULL,
  related_user_id UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS public.quarterly_share_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id),
  dm2_claimed INTEGER NOT NULL CHECK (dm2_claimed > 0),
  skr04_account TEXT NOT NULL DEFAULT '3510',           -- 3510 -> RESERVED_QUARTERLY -> 2900
  status TEXT NOT NULL DEFAULT 'RESERVED_QUARTERLY' CHECK (status IN ('RESERVED_QUARTERLY','APPROVED_30GENG')),
  quarter TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  approved_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS public.pioneer_legacy_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id),
  platform TEXT NOT NULL CHECK (platform IN ('terra_utopia','startnext')),
  legacy_email TEXT, legacy_amount NUMERIC, legacy_proof TEXT, notes TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS public.serendipity_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id),
  month TEXT NOT NULL,               -- 'YYYY-MM'
  points_spent INTEGER NOT NULL DEFAULT 50,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, month, id)
);

-- RLS + políticas de solo lectura para las tablas nuevas
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['opinion_shift_log','myzel_grade_unlocks','myzel_knocking_impulses','pending_sponsor_echoes',
                           'sybil_rate_limits','event_ip_whitelists','pool_counter_financing_ledger','quarterly_share_claims',
                           'pioneer_legacy_claims','serendipity_tickets','ic_ledger_lifo_allocations','sponsor_pool_queue',
                           'node_brightness','user_xp','anastomosis_log','campaigns_and_events']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
  END LOOP;
END $$;

GRANT SELECT ON public.campaigns_and_events TO anon, authenticated;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='campaigns_and_events' AND policyname='campaigns_public_read') THEN EXECUTE 'CREATE POLICY "campaigns_public_read" ON public.campaigns_and_events FOR SELECT TO anon, authenticated USING (is_active = true)'; END IF; END $$;

GRANT SELECT ON public.ic_ledger_lifo_allocations TO authenticated;
CREATE POLICY "lifo_alloc_select_own" ON public.ic_ledger_lifo_allocations FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.ic_ledger l WHERE l.id = spend_ledger_id AND l.user_id = auth.uid()));

GRANT SELECT ON public.sponsor_pool_queue TO authenticated;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='sponsor_pool_queue' AND policyname='pool_queue_read') THEN EXECUTE 'CREATE POLICY "pool_queue_read" ON public.sponsor_pool_queue FOR SELECT TO authenticated USING (is_public = true)'; END IF; END $$;

GRANT SELECT ON public.node_brightness TO authenticated;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='node_brightness' AND policyname='brightness_read') THEN EXECUTE 'CREATE POLICY "brightness_read" ON public.node_brightness FOR SELECT TO authenticated USING (true)'; END IF; END $$;

DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='user_xp' AND policyname='user_xp_select_own') THEN EXECUTE 'CREATE POLICY "user_xp_select_own" ON public.user_xp FOR SELECT TO authenticated USING (user_id = auth.uid())'; END IF; END $$;

GRANT SELECT ON public.anastomosis_log TO authenticated;
CREATE POLICY "anastomosis_read_own" ON public.anastomosis_log FOR SELECT TO authenticated
  USING (user_a_id = auth.uid() OR user_b_id = auth.uid() OR is_admin_safe());

GRANT SELECT ON public.opinion_shift_log TO authenticated;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='opinion_shift_log' AND policyname='opinion_shift_read_own') THEN EXECUTE 'CREATE POLICY "opinion_shift_read_own" ON public.opinion_shift_log FOR SELECT TO authenticated USING (user_id = auth.uid())'; END IF; END $$;

GRANT SELECT ON public.myzel_grade_unlocks TO authenticated;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='myzel_grade_unlocks' AND policyname='grade_unlocks_read_own') THEN EXECUTE 'CREATE POLICY "grade_unlocks_read_own" ON public.myzel_grade_unlocks FOR SELECT TO authenticated USING (user_id = auth.uid())'; END IF; END $$;

GRANT SELECT ON public.myzel_knocking_impulses TO authenticated;
CREATE POLICY "knocking_read_own" ON public.myzel_knocking_impulses FOR SELECT TO authenticated
  USING (to_user_id = auth.uid() OR from_user_id = auth.uid());

GRANT SELECT ON public.pending_sponsor_echoes TO authenticated;
CREATE POLICY "pending_echoes_read_own" ON public.pending_sponsor_echoes FOR SELECT TO authenticated
  USING (sponsor_id = auth.uid() OR child_id = auth.uid() OR is_admin_safe());

GRANT SELECT ON public.pool_counter_financing_ledger TO authenticated;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='pool_counter_financing_ledger' AND policyname='pool_ledger_admin_read') THEN EXECUTE 'CREATE POLICY "pool_ledger_admin_read" ON public.pool_counter_financing_ledger FOR SELECT TO authenticated USING (is_admin_safe())'; END IF; END $$;

GRANT SELECT ON public.quarterly_share_claims TO authenticated;
CREATE POLICY "qsc_read_own" ON public.quarterly_share_claims FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_admin_safe());

GRANT SELECT ON public.pioneer_legacy_claims TO authenticated;
CREATE POLICY "plc_read_own" ON public.pioneer_legacy_claims FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_admin_safe());

GRANT SELECT ON public.serendipity_tickets TO authenticated;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='serendipity_tickets' AND policyname='serendipity_read_own') THEN EXECUTE 'CREATE POLICY "serendipity_read_own" ON public.serendipity_tickets FOR SELECT TO authenticated USING (user_id = auth.uid())'; END IF; END $$;

-- Índices útiles
CREATE INDEX IF NOT EXISTS idx_pending_echoes_sponsor ON public.pending_sponsor_echoes (sponsor_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_quarterly_claims_user ON public.quarterly_share_claims (user_id, status, quarter);
CREATE INDEX IF NOT EXISTS idx_knocking_to_user_week ON public.myzel_knocking_impulses (to_user_id, week_start);

-- ============================================================
-- 8) MOTORES RPC — HELPERS
-- ============================================================

-- Nivel XP de un pilar (usa get_xp_level existente)
CREATE OR REPLACE FUNCTION public.myzel_pillar_level(p_user_id uuid, p_pillar text)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.get_xp_level(COALESCE((SELECT xp FROM public.user_xp WHERE user_id = p_user_id AND pillar = p_pillar), 0));
$$;

-- Grados abiertos por suscripción activa + pases LIFO activos
CREATE OR REPLACE FUNCTION public.myzel_open_grades(p_user_id uuid)
RETURNS integer LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_plan_grades int := 1; v_max int := 1;
BEGIN
  SELECT CASE s.plan_type::text
           WHEN 'Paladín/a' THEN 4 WHEN 'Campeón/a' THEN 3 WHEN 'Guardián/a' THEN 2 ELSE 1 END
  INTO v_plan_grades
  FROM public.subscriptions s
  WHERE s.user_id = p_user_id AND s.status::text = 'active'
  ORDER BY s.start_date DESC LIMIT 1;
  v_max := GREATEST(1, COALESCE(v_plan_grades, 1));
  SELECT GREATEST(v_max, COALESCE(MAX(grade), 1)) INTO v_max
  FROM public.myzel_grade_unlocks
  WHERE user_id = p_user_id AND status = 'ACTIVE' AND expires_at > NOW();
  RETURN v_max;
END $$;

-- LIFO interno reutilizable por otros RPCs (solo service_role / owner)
CREATE OR REPLACE FUNCTION public.internal_lifo_deduct(
  p_user_id uuid, p_amount integer, p_source text DEFAULT 'lifo_digital_spend', p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_spend_id bigint; v_remaining integer := p_amount; v_lot record; v_take integer;
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'AMOUNT_MUST_BE_POSITIVE'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('lifo:' || p_user_id::text));
  INSERT INTO public.ic_ledger (user_id, amount, source, metadata, tax_origin)
  VALUES (p_user_id, -p_amount, p_source, p_metadata, 'NETWORK_BOUNTY')
  RETURNING id INTO v_spend_id;
  FOR v_lot IN
    SELECT lot_id, remaining_amount FROM public.wallet_lifo_distributed_lots(p_user_id, 90, v_spend_id)
    WHERE remaining_amount > 0 ORDER BY created_at DESC, lot_id DESC
  LOOP
    EXIT WHEN v_remaining <= 0;
    v_take := LEAST(v_remaining, v_lot.remaining_amount);
    INSERT INTO public.ic_ledger_lifo_allocations (spend_ledger_id, source_ledger_id)
    VALUES (v_spend_id, v_lot.lot_id);
    v_remaining := v_remaining - v_take;
  END LOOP;
  IF v_remaining > 0 THEN RAISE EXCEPTION 'INSUFFICIENT_UNRIPE_POINTS'; END IF;
  RETURN jsonb_build_object('ok', true, 'spend_ledger_id', v_spend_id, 'amount', p_amount);
END $$;
REVOKE EXECUTE ON FUNCTION public.internal_lifo_deduct(uuid, integer, text, jsonb) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_lifo_deduct(uuid, integer, text, jsonb) TO service_role;

-- Reescribe wallet_lifo_deduct delegando al interno (misma firma externa)
DROP FUNCTION IF EXISTS public.wallet_lifo_deduct(uuid, integer, text, jsonb, integer);
CREATE OR REPLACE FUNCTION public.wallet_lifo_deduct(
  p_user_id uuid, p_amount integer, p_source text DEFAULT 'lifo_digital_spend',
  p_metadata jsonb DEFAULT '{}'::jsonb, p_maturity_days integer DEFAULT 90
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_user_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'FORBIDDEN: can only deduct own wallet'; END IF;
  IF p_maturity_days <> 90 THEN RAISE EXCEPTION 'ONLY_90D_LIFO_SUPPORTED'; END IF;
  RETURN public.internal_lifo_deduct(p_user_id, p_amount, p_source, p_metadata);
END $$;
GRANT EXECUTE ON FUNCTION public.wallet_lifo_deduct(uuid, integer, text, jsonb, integer) TO authenticated, service_role;

-- BFS omnidireccional 4 grados (aristas simétricas: referrer_id ambos sentidos + anastomosis COMPLETED)
CREATE OR REPLACE FUNCTION public.myzel_grade_peers(p_user_id uuid, p_max_depth integer DEFAULT 4)
RETURNS TABLE(degree integer, peer_id uuid) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN QUERY
  WITH RECURSIVE edges AS (
    SELECT p.referrer_id AS a, p.id AS b FROM public.profiles p WHERE p.id = p_user_id AND p.referrer_id IS NOT NULL
    UNION SELECT p.id, p.referrer_id FROM public.profiles p WHERE p.referrer_id = p_user_id
    UNION SELECT CASE WHEN a.user_a_id = p_user_id THEN a.user_b_id ELSE a.user_a_id END,
                 CASE WHEN a.user_a_id = p_user_id THEN a.user_a_id ELSE a.user_b_id END
    FROM public.anastomosis_log a WHERE a.status = 'COMPLETED' AND (a.user_a_id = p_user_id OR a.user_b_id = p_user_id)
  ), walk AS (
    SELECT e.b AS peer_id, 1 AS depth FROM edges e WHERE e.a = p_user_id
    UNION
    SELECT e.b, w.depth + 1 FROM walk w JOIN edges e ON e.a = w.peer_id WHERE w.depth < p_max_depth
  )
  SELECT DISTINCT ON (w.peer_id) w.depth, w.peer_id FROM walk w WHERE w.peer_id <> p_user_id ORDER BY w.peer_id, w.depth ASC;
END $$;
GRANT EXECUTE ON FUNCTION public.myzel_grade_peers(uuid, integer) TO authenticated, service_role;

-- ============================================================
-- 9) RPC: resolve_qr_code — router universal rfr.st
-- ============================================================
CREATE OR REPLACE FUNCTION public.resolve_qr_code(p_code text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_code text := btrim(p_code); v_uid uuid := auth.uid(); r jsonb;
BEGIN
  IF v_code IS NULL OR v_code = '' THEN RAISE EXCEPTION 'CODE_REQUIRED'; END IF;
  -- 1) nickname personal
  SELECT jsonb_build_object('type','nickname','code',v_code,'user_id',p.id,'membership_stage',p.membership_stage,
                            'viewer','authenticated','can_anastomose', public.myzel_pillar_level(p.id,'C') >= 4)
  INTO r FROM public.profiles p WHERE lower(p.nickname) = lower(v_code) OR lower(p.referral_code) = lower(v_code) LIMIT 1;
  IF r IS NOT NULL THEN RETURN r; END IF;
  -- 2) campaña
  SELECT jsonb_build_object('type','campaign','code',v_code,'campaign_slug',c.campaign_slug,
                            'headline',c.custom_headline,'subline',c.custom_subline,
                            'show_manual_sponsor_input',c.show_manual_sponsor_input,
                            'default_sponsor_user_id',c.default_sponsor_user_id,
                            'viewer', CASE WHEN v_uid IS NULL THEN 'anonymous' ELSE 'authenticated' END)
  INTO r FROM public.campaigns_and_events c WHERE c.campaign_slug = v_code AND c.is_active LIMIT 1;
  IF r IS NOT NULL THEN RETURN r; END IF;
  -- 3) short_code Land-Dollar (Base62 4-5)
  IF v_code ~ '^[A-Za-z0-9]{4,5}$' THEN
    SELECT jsonb_build_object('type','land_dollar','code',v_code,'token_status',t.status,
                              'assigned_sponsor_id',t.assigned_sponsor_id,'first_claimed_by_user_id',t.first_claimed_by_user_id,
                              'viewer', CASE WHEN v_uid IS NULL THEN 'anonymous' ELSE 'authenticated' END)
    INTO r FROM public.land_dollar_tokens t WHERE t.short_code = v_code LIMIT 1;
    IF r IS NOT NULL THEN RETURN r; END IF;
  END IF;
  -- 4) token anastomose an_...
  IF v_code LIKE 'an\_%' ESCAPE '\' THEN
    RETURN jsonb_build_object('type','anastomosis','code',v_code,'viewer', CASE WHEN v_uid IS NULL THEN 'anonymous' ELSE 'authenticated' END);
  END IF;
  RETURN jsonb_build_object('type','unknown','code',v_code);
END $$;
GRANT EXECUTE ON FUNCTION public.resolve_qr_code(text) TO anon, authenticated;

-- ============================================================
-- 10) RPC: get_financial_context — wallet de 3 cestas + topes
-- ============================================================
CREATE OR REPLACE FUNCTION public.get_financial_context(p_user_id uuid DEFAULT auth.uid())
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := COALESCE(p_user_id, auth.uid());
  v_view record; v_profile record; v_dm2 int := 0; v_month_effort int := 0; v_year_bounty int := 0; v_bright numeric := 1;
BEGIN
  IF v_uid IS DISTINCT FROM auth.uid() AND auth.role() <> 'service_role' THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  SELECT * INTO v_view FROM public.financial_context_view WHERE user_id = v_uid;
  SELECT membership_stage, pioneer_harvested_dm2, prepaid_ld_credits, personal_ld_points_cap, wallet_display_name_mode, nickname
  INTO v_profile FROM public.profiles WHERE id = v_uid;
  SELECT COALESCE(SUM(shares_converted),0) INTO v_dm2 FROM public.share_conversions WHERE user_id = v_uid;
  -- Tope mensual de esfuerzo 300 P (sources de etapa 2/3, mes actual)
  SELECT COALESCE(SUM(amount),0) INTO v_month_effort FROM public.ic_ledger
  WHERE user_id = v_uid AND amount > 0 AND created_at >= date_trunc('month', NOW())
    AND source IN ('mission','checkin','vote','anastomosis','co_creation','onboarding');
  -- Tope fiscal anual 255,00 € = 2.550.000 P (1 € = 10.000 P) en conversiones NETWORK_BOUNTY del año
  SELECT COALESCE(SUM(shares_converted),0) * 100 INTO v_year_bounty FROM public.share_conversions
  WHERE user_id = v_uid AND created_at >= date_trunc('year', NOW());
  SELECT COALESCE(luminosity, 1) INTO v_bright FROM public.node_brightness WHERE node_id = v_uid::text;
  RETURN jsonb_build_object(
    'user_id', v_uid,
    'fixed_dm2', v_dm2,
    'unripe_points_lifo', COALESCE(v_view.green_basket_points, 0),
    'mature_points', COALESCE(v_view.gold_basket_points, 0),
    'total_points', COALESCE(v_view.total_ic_ledger_balance, 0),
    'pioneer_harvested_dm2', COALESCE(v_profile.pioneer_harvested_dm2, 0),
    'pioneer_corridor_remaining_dm2', GREATEST(0, 100 - COALESCE(v_profile.pioneer_harvested_dm2, 0)),
    'monthly_effort_points_used', v_month_effort,
    'monthly_effort_cap', 300,
    'yearly_conversion_eur_used', ROUND(v_year_bounty / 10000.0, 2),
    'yearly_conversion_cap_eur', 255.00,
    'brightness_pct', ROUND(v_bright * 100),
    'membership_stage', v_profile.membership_stage,
    'prepaid_ld_credits', COALESCE(v_profile.prepaid_ld_credits, 0),
    'personal_ld_points_cap', COALESCE(v_profile.personal_ld_points_cap, 0),
    'wallet_display_name_mode', v_profile.wallet_display_name_mode,
    'nickname', v_profile.nickname
  );
END $$;
GRANT EXECUTE ON FUNCTION public.get_financial_context(uuid) TO authenticated, service_role;

-- ============================================================
-- 11) RPC: myzel_distribute_cashflow — Fórmula B (cashflow)
--     Suscripción: 90% Topf B, 10% a G1-G4 (50/25/12,5/12,5) + 50 XP A/D/C
--     1 € neto = 10.000 P
-- ============================================================
CREATE OR REPLACE FUNCTION public.myzel_distribute_cashflow(
  p_payer_id uuid, p_amount_eur_net numeric, p_source text DEFAULT 'subscription', p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_total int; v_pool int; v_net int; v_open int; g record; v_deg int; v_share int; v_bright numeric;
  v_knocked int := 0; v_disbursed int := 0;
BEGIN
  IF p_amount_eur_net <= 0 THEN RAISE EXCEPTION 'AMOUNT_MUST_BE_POSITIVE'; END IF;
  v_total := ROUND(p_amount_eur_net * 10000)::int;
  v_pool := ROUND(v_total * 0.90)::int;
  v_net  := v_total - v_pool;                       -- 10% al micelio
  v_open := public.myzel_open_grades(p_payer_id);
  INSERT INTO public.pool_counter_financing_ledger (pool, amount_points, reason, related_user_id)
  VALUES ('TOPF_B', v_pool, 'cashflow_90pct:' || p_source, p_payer_id);
  FOR v_deg IN 1..4 LOOP
    v_share := CASE v_deg WHEN 1 THEN ROUND(v_net*0.50)::int WHEN 2 THEN ROUND(v_net*0.25)::int ELSE ROUND(v_net*0.125)::int END;
    IF v_share <= 0 THEN CONTINUE; END IF;
    IF v_deg > v_open THEN
      -- Zero-Waste: vuelve 100% a Topf B y deja "llamada a la puerta" (knocking)
      INSERT INTO public.pool_counter_financing_ledger (pool, amount_points, reason, related_user_id)
      VALUES ('TOPF_B', v_share, 'zero_waste_grade_locked:g' || v_deg, p_payer_id);
      FOR g IN SELECT peer_id FROM public.myzel_grade_peers(p_payer_id, v_deg) WHERE degree = v_deg LOOP
        INSERT INTO public.myzel_knocking_impulses (from_user_id, to_user_id, grade, amount)
        VALUES (p_payer_id, g.peer_id, v_deg, v_share);
      END LOOP;
      v_knocked := v_knocked + v_share;
      CONTINUE;
    END IF;
    FOR g IN SELECT peer_id FROM public.myzel_grade_peers(p_payer_id, v_deg) WHERE degree = v_deg LOOP
      SELECT COALESCE(luminosity,1) INTO v_bright FROM public.node_brightness WHERE node_id = g.peer_id::text;
      PERFORM public.emit_ic(g.peer_id, ROUND(v_share * v_bright)::int, 'network_bounty',
                             jsonb_build_object('from', p_payer_id, 'grade', v_deg, 'source', p_source) || p_metadata,
                             'cashflow:' || p_payer_id || ':' || g.peer_id || ':' || v_deg || ':' || p_source, 'NETWORK_BOUNTY');
      v_disbursed := v_disbursed + ROUND(v_share * v_bright)::int;
    END LOOP;
  END LOOP;
  PERFORM public.internal_award_pillar_xp(p_payer_id, 'A', 50, 'cashflow', 'cf-xp-a:' || p_payer_id || ':' || p_source);
  PERFORM public.internal_award_pillar_xp(p_payer_id, 'D', 50, 'cashflow', 'cf-xp-d:' || p_payer_id || ':' || p_source);
  PERFORM public.internal_award_pillar_xp(p_payer_id, 'C', 50, 'cashflow', 'cf-xp-c:' || p_payer_id || ':' || p_source);
  RETURN jsonb_build_object('ok', true, 'total_points', v_total, 'topf_b', v_pool, 'disbursed', v_disbursed, 'zero_waste', v_knocked);
END $$;
REVOKE EXECUTE ON FUNCTION public.myzel_distribute_cashflow(uuid, numeric, text, jsonb) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.myzel_distribute_cashflow(uuid, numeric, text, jsonb) TO service_role;

-- ============================================================
-- 12) RPC: complete_step3_rooting — enraizamiento Paso 3 con cascada Stop-Loss
-- ============================================================
CREATE OR REPLACE FUNCTION public.complete_step3_rooting(
  p_sponsor_code text DEFAULT NULL, p_email text DEFAULT NULL,
  p_fingerprint text DEFAULT NULL, p_idempotency_key text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_sponsor uuid; v_stage text;
  v_rooted_24h int; v_whitelisted boolean := false; v_key text;
  v_prepaid int; v_cap int; v_wallet int; v_mode text; v_batch uuid; v_week_children int;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  v_key := COALESCE(p_idempotency_key, 'step3:' || v_uid::text);
  IF EXISTS (SELECT 1 FROM public.ic_ledger WHERE user_id = v_uid AND source = 'step3_rooted' AND metadata->>'idem' = v_key) THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true);
  END IF;

  -- Nivel 1 Sybil: trash-mail + rate-limit 3/24h salvo whitelist de evento
  IF p_email IS NOT NULL AND p_email ~* '@(mailinator|trashmail|guerrillamail|10minutemail|tempmail)\.' THEN
    RAISE EXCEPTION 'TRASH_MAIL_DOMAIN_BLOCKED';
  END IF;
  IF p_fingerprint IS NOT NULL AND btrim(p_fingerprint) <> '' THEN
    SELECT EXISTS (SELECT 1 FROM public.event_ip_whitelists w WHERE w.fingerprint = p_fingerprint AND w.expires_at > NOW())
    INTO v_whitelisted;
    IF NOT v_whitelisted THEN
      SELECT COUNT(*) INTO v_rooted_24h FROM public.sybil_rate_limits
      WHERE fingerprint = p_fingerprint AND window_start > NOW() - INTERVAL '24 hours';
      IF v_rooted_24h >= 3 THEN RAISE EXCEPTION 'SYBIL_RATE_LIMIT: max 3 rootings per 24h per fingerprint'; END IF;
      INSERT INTO public.sybil_rate_limits (fingerprint, rooted_count, window_start) VALUES (p_fingerprint, 1, NOW());
    END IF;
  END IF;

  -- Fijar padrino (inmutable) resolviendo código
  IF p_sponsor_code IS NOT NULL AND btrim(p_sponsor_code) <> '' THEN
    SELECT id INTO v_sponsor FROM public.profiles
    WHERE lower(nickname) = lower(btrim(p_sponsor_code)) OR lower(referral_code) = lower(btrim(p_sponsor_code))
    LIMIT 1;
    IF v_sponsor IS NULL OR v_sponsor = v_uid THEN RAISE EXCEPTION 'SPONSOR_NOT_FOUND'; END IF;
    PERFORM set_config('app.bypass_profile_guard', 'on', true);
    UPDATE public.profiles SET referrer_id = v_sponsor WHERE id = v_uid AND referrer_id IS NULL;
    PERFORM set_config('app.bypass_profile_guard', 'off', true);
  END IF;
  IF v_sponsor IS NULL THEN SELECT referrer_id INTO v_sponsor FROM public.profiles WHERE id = v_uid; END IF;
  SELECT membership_stage INTO v_stage FROM public.profiles WHERE id = v_uid;

  -- Reserva fiduciaria 1 dm² del prospecto
  INSERT INTO public.pool_counter_financing_ledger (pool, amount_points, reason, related_user_id)
  VALUES ('TOPF_B', 100, 'seedling_reserve_1dm2', v_uid);

  -- ===== Cascada Stop-Loss del padrino =====
  v_mode := NULL;
  IF v_sponsor IS NOT NULL THEN
    SELECT prepaid_ld_credits, personal_ld_points_cap INTO v_prepaid, v_cap FROM public.profiles WHERE id = v_sponsor;
    IF v_prepaid > 0 THEN
      v_mode := 'prepaid';
      PERFORM set_config('app.bypass_profile_guard', 'on', true);
      UPDATE public.profiles SET prepaid_ld_credits = prepaid_ld_credits - 1 WHERE id = v_sponsor;
      PERFORM set_config('app.bypass_profile_guard', 'off', true);
    ELSIF v_cap >= 100 THEN
      SELECT COALESCE(green_basket_points, 0) INTO v_wallet FROM public.financial_context_view WHERE user_id = v_sponsor;
      IF v_wallet >= 100 THEN
        v_mode := 'points_cap';
        PERFORM public.internal_lifo_deduct(v_sponsor, 100, 'sponsor_ld_points_cap', jsonb_build_object('child', v_uid));
        PERFORM set_config('app.bypass_profile_guard', 'on', true);
        UPDATE public.profiles SET personal_ld_points_cap = personal_ld_points_cap - 100 WHERE id = v_sponsor;
        PERFORM set_config('app.bypass_profile_guard', 'off', true);
        PERFORM public.internal_award_pillar_xp(v_sponsor, 'C', 25, 'ld_cap_spend', 'ldcap:' || v_sponsor || ':' || v_uid);
      ELSE
        v_mode := 'fifo';
      END IF;
    ELSE
      v_mode := 'fifo';
    END IF;
    IF v_mode = 'fifo' THEN
      -- Zero-Dead-End: 1 acción del lote más antiguo FIFO
      UPDATE public.sponsor_pool_queue SET shares_remaining = shares_remaining - 1
      WHERE batch_id = (SELECT batch_id FROM public.sponsor_pool_queue WHERE shares_remaining > 0 ORDER BY created_at ASC LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING batch_id INTO v_batch;
      IF NOT FOUND THEN RAISE EXCEPTION 'SPONSOR_POOL_EMPTY'; END IF;
    END IF;
    -- Eco +25 P al padrino; >=3er ahijado en 7 días queda PENDING_GERMINATION
    SELECT COUNT(*) INTO v_week_children FROM public.profiles WHERE referrer_id = v_sponsor AND created_at > NOW() - INTERVAL '7 days';
    IF v_week_children >= 3 THEN
      INSERT INTO public.pending_sponsor_echoes (sponsor_id, child_id, amount, status)
      VALUES (v_sponsor, v_uid, 25, 'PENDING_GERMINATION');
    ELSE
      PERFORM public.emit_ic(v_sponsor, 25, 'sponsor_echo_day1', jsonb_build_object('child', v_uid, 'idem', v_key), v_key || ':echo', 'NETWORK_BOUNTY');
    END IF;
  END IF;

  -- Acreditación Paso 3: +10 P actor + 20 XP C (+15 P Genesis aparcados)
  PERFORM public.emit_ic(v_uid, 10, 'step3_rooted', jsonb_build_object('idem', v_key, 'sponsor', v_sponsor), v_key, 'SELF_REBATE');
  PERFORM public.internal_award_pillar_xp(v_uid, 'C', 20, 'step3_rooting', 'step3xp:' || v_uid);
  PERFORM public.internal_award_pillar_xp(v_uid, 'C', 15, 'genesis_parked_release', 'genesisparked:' || v_uid);
  UPDATE public.profiles SET last_active_at = NOW() WHERE id = v_uid;

  RETURN jsonb_build_object('ok', true, 'user_id', v_uid, 'sponsor_id', v_sponsor, 'stage', v_stage, 'stop_loss_mode', v_mode);
END $fn$;
GRANT EXECUTE ON FUNCTION public.complete_step3_rooting(text, text, text, text) TO authenticated;

-- ============================================================
-- 13) RPCs Anastomose: initiate / confirm (Nivel C >= 4, ventana 60s, escala 3+27)
-- ============================================================
CREATE OR REPLACE FUNCTION public.initiate_anastomosis(p_partner_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_a uuid; v_b uuid; v_mine int; v_theirs int;
BEGIN
  IF v_uid IS NULL OR p_partner_id IS NULL OR p_partner_id = v_uid THEN RAISE EXCEPTION 'INVALID_PARTNER'; END IF;
  v_mine := public.myzel_pillar_level(v_uid, 'C'); v_theirs := public.myzel_pillar_level(p_partner_id, 'C');
  IF v_mine < 4 OR v_theirs < 4 THEN RAISE EXCEPTION 'NEED_LEVEL_C_4: ambos socios requieren 250 XP en Community';
  END IF;
  v_a := LEAST(v_uid, p_partner_id); v_b := GREATEST(v_uid, p_partner_id);
  INSERT INTO public.anastomosis_log (user_a_id, user_b_id, initiated_by_user_id, status, scan_initiated_at)
  VALUES (v_a, v_b, v_uid, 'PENDING_CONFIRMATION', NOW())
  ON CONFLICT (user_a_id, user_b_id) DO UPDATE SET status = 'PENDING_CONFIRMATION', scan_initiated_at = NOW(), initiated_by_user_id = v_uid;
  RETURN jsonb_build_object('ok', true, 'pair', jsonb_build_object('a', v_a, 'b', v_b), 'window_s', 60);
END $fn$;
GRANT EXECUTE ON FUNCTION public.initiate_anastomosis(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_anastomosis(p_partner_id uuid, p_answer text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_a uuid; v_b uuid; v_pair record; v_elapsed numeric; v_month_count int;
  v_actor_pts int; v_net_pts int; v_xp int; v_cooldown_active boolean := false;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  v_a := LEAST(v_uid, p_partner_id); v_b := GREATEST(v_uid, p_partner_id);
  SELECT * INTO v_pair FROM public.anastomosis_log WHERE user_a_id = v_a AND user_b_id = v_b;
  IF NOT FOUND OR v_pair.status <> 'PENDING_CONFIRMATION' THEN RAISE EXCEPTION 'NO_PENDING_PAIR'; END IF;
  v_elapsed := EXTRACT(EPOCH FROM (NOW() - v_pair.scan_initiated_at));
  IF v_elapsed > 60 AND (p_answer IS NULL OR lower(btrim(p_answer)) <> COALESCE(v_pair.challenge_answer_hash, '')) THEN
    RAISE EXCEPTION 'CHALLENGE_REQUIRED_OR_WRONG';
  END IF;
  IF v_pair.last_handshake_at IS NOT NULL AND v_pair.last_handshake_at > NOW() - INTERVAL '30 days' THEN
    v_cooldown_active := true;
  END IF;
  SELECT COUNT(*) INTO v_month_count FROM public.anastomosis_log
  WHERE (user_a_id = v_uid OR user_b_id = v_uid) AND date_trunc('month', last_handshake_at) = date_trunc('month', NOW());
  IF v_month_count < 3 THEN v_actor_pts := 10; v_net_pts := 10; v_xp := 25;
  ELSIF v_month_count < 30 THEN v_actor_pts := 2; v_net_pts := 2; v_xp := 10;
  ELSE v_actor_pts := 0; v_net_pts := 0; v_xp := 5; END IF;

  UPDATE public.anastomosis_log SET status = 'COMPLETED', last_handshake_at = NOW(),
    handshake_count_total = handshake_count_total + 1 WHERE user_a_id = v_a AND user_b_id = v_b;

  IF v_actor_pts > 0 AND NOT v_cooldown_active THEN
    PERFORM public.emit_ic(v_uid, v_actor_pts, 'anastomosis', jsonb_build_object('partner', p_partner_id), 'ana:' || v_a || ':' || v_b || ':' || NOW()::date, 'SELF_REBATE');
    PERFORM public.emit_ic(p_partner_id, v_net_pts, 'anastomosis', jsonb_build_object('partner', v_uid), 'ana-net:' || v_a || ':' || v_b || ':' || NOW()::date, 'NETWORK_BOUNTY');
  END IF;
  PERFORM public.internal_award_pillar_xp(v_uid, 'C', v_xp, 'anastomosis', 'anaxp:' || v_uid || ':' || v_a || ':' || v_b || ':' || NOW()::date);
  INSERT INTO public.node_brightness (node_id, luminosity) VALUES (v_uid::text, 1.0), (p_partner_id::text, 1.0)
  ON CONFLICT (node_id) DO UPDATE SET luminosity = 1.0, updated_at = NOW();
  UPDATE public.profiles SET last_active_at = NOW() WHERE id IN (v_uid, p_partner_id);
  RETURN jsonb_build_object('ok', true, 'completed', true, 'actor_points', v_actor_pts, 'network_points', v_net_pts, 'xp_c', v_xp, 'cooldown_active', v_cooldown_active);
END $fn$;
GRANT EXECUTE ON FUNCTION public.confirm_anastomosis(uuid, text) TO authenticated;

-- ============================================================
-- 14) RPC: unlock_myzel_grade_lifo — Dual-Unlocking 1,5x / 5x, 30 días
-- ============================================================
CREATE OR REPLACE FUNCTION public.unlock_myzel_grade_lifo(p_grade int, p_idempotency_key text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_level int; v_cost int; v_has_sub boolean; v_key text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  IF p_grade NOT IN (2,3,4) THEN RAISE EXCEPTION 'GRADE_MUST_BE_2_3_4'; END IF;
  v_level := public.myzel_pillar_level(v_uid, 'C');
  IF (p_grade = 2 AND v_level < 3) OR (p_grade = 3 AND (v_level < 5 OR public.myzel_open_grades(v_uid) < 2))
     OR (p_grade = 4 AND (v_level < 7 OR public.myzel_open_grades(v_uid) < 3)) THEN
    RAISE EXCEPTION 'LEVEL_REQUIREMENT_NOT_MET';
  END IF;
  IF EXISTS (SELECT 1 FROM public.myzel_grade_unlocks WHERE user_id = v_uid AND grade = p_grade AND status = 'ACTIVE' AND expires_at > NOW()) THEN
    RETURN jsonb_build_object('ok', true, 'already_active', true);
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.subscriptions WHERE user_id = v_uid AND status::text = 'active') INTO v_has_sub;
  v_cost := CASE p_grade WHEN 2 THEN CASE WHEN v_has_sub THEN 100 ELSE 125 END
                         WHEN 3 THEN CASE WHEN v_has_sub THEN 150 ELSE 190 END
                         ELSE CASE WHEN v_has_sub THEN 200 ELSE 250 END END;
  v_key := COALESCE(p_idempotency_key, 'unlock-g' || p_grade || ':' || v_uid);
  PERFORM public.internal_lifo_deduct(v_uid, v_cost, 'myzel_grade_unlock', jsonb_build_object('grade', p_grade, 'idem', v_key));
  INSERT INTO public.pool_counter_financing_ledger (pool, amount_points, reason, related_user_id)
  VALUES ('TOPF_B', v_cost, 'grade_unlock_recycle:g' || p_grade, v_uid);
  INSERT INTO public.myzel_grade_unlocks (user_id, grade, points_spent, min_guarantee_target, hard_cap_target, expires_at)
  VALUES (v_uid, p_grade, v_cost, ROUND(v_cost * 1.5)::int, v_cost * 5, NOW() + INTERVAL '30 days');
  RETURN jsonb_build_object('ok', true, 'grade', p_grade, 'points_spent', v_cost, 'expires_at', NOW() + INTERVAL '30 days', 'min_guarantee_target', ROUND(v_cost*1.5)::int, 'hard_cap_target', v_cost*5);
END $fn$;
GRANT EXECUTE ON FUNCTION public.unlock_myzel_grade_lifo(int, text) TO authenticated;

-- ============================================================
-- 15) RPC: register_member_verification_15geng — promoción legal GenG §§15/15b
-- ============================================================
CREATE OR REPLACE FUNCTION public.register_member_verification_15geng(
  p_first_name text, p_last_name text, p_street text, p_zip text, p_city text, p_country text,
  p_birth_date date, p_declaration_accepted boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_hash text; v_stage text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  IF NOT p_declaration_accepted THEN RAISE EXCEPTION 'DECLARATION_15_15B_REQUIRED'; END IF;
  IF p_first_name IS NULL OR p_last_name IS NULL OR p_street IS NULL OR p_zip IS NULL OR p_city IS NULL OR p_birth_date IS NULL THEN
    RAISE EXCEPTION 'ALL_FIELDS_REQUIRED';
  END IF;
  v_hash := encode(digest(lower(btrim(p_first_name)) || '|' || lower(btrim(p_last_name)) || '|' || p_birth_date::text || '|' || btrim(p_zip), 'sha256'), 'hex');
  IF EXISTS (SELECT 1 FROM public.member_verifications WHERE identity_hash = v_hash AND user_id <> v_uid) THEN
    RAISE EXCEPTION 'DUPLICATE_IDENTITY_HASH';
  END IF;
  INSERT INTO public.member_verifications (user_id, first_name, last_name, street, zip, city, birth_date, declaration_accepted_at, identity_hash)
  VALUES (v_uid, btrim(p_first_name), btrim(p_last_name), btrim(p_street), btrim(p_zip), btrim(p_city), p_birth_date, NOW(), v_hash)
  ON CONFLICT (user_id) DO UPDATE SET identity_hash = v_hash, declaration_accepted_at = NOW();
  PERFORM set_config('app.bypass_profile_guard', 'on', true);
  UPDATE public.profiles SET membership_stage = 'VERIFIED_MEMBER_15GENG', pioneer_verification_status = 'VERIFIED', identity_dedup_hash = v_hash, last_active_at = NOW() WHERE id = v_uid;
  PERFORM set_config('app.bypass_profile_guard', 'off', true);
  SELECT membership_stage INTO v_stage FROM public.profiles WHERE id = v_uid;
  -- Liberar ecos pendientes del padrino cuyos ahijados se verificaron
  UPDATE public.pending_sponsor_echoes pe SET status = 'RELEASED', released_at = NOW()
  FROM public.profiles p WHERE pe.child_id = p.id AND p.membership_stage = 'VERIFIED_MEMBER_15GENG' AND pe.status = 'PENDING_GERMINATION';
  RETURN jsonb_build_object('ok', true, 'membership_stage', v_stage, 'identity_hash', v_hash);
END $fn$;
GRANT EXECUTE ON FUNCTION public.register_member_verification_15geng(text, text, text, text, text, text, date, boolean) TO authenticated;

-- ============================================================
-- 16) RPC: harvest_mature_dm2 — Corredor Pionero + Escudo Fiscal 255 € + SKR 04
--     Firma ampliada (reemplaza la anterior de 1 parámetro; el frontend usa p_shares_count)
-- ============================================================
DROP FUNCTION IF EXISTS public.harvest_mature_dm2(integer);
CREATE OR REPLACE FUNCTION public.harvest_mature_dm2(p_shares_count integer, p_accept_15b_geng boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_stage text; v_harvested int; v_cost int; v_pioneer_ok boolean;
  v_mature int; v_year_eur numeric; v_quarter text; v_spend_id bigint;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  IF p_shares_count <= 0 THEN RAISE EXCEPTION 'COUNT_MUST_BE_POSITIVE'; END IF;
  IF NOT p_accept_15b_geng THEN RAISE EXCEPTION 'ACCEPT_15B_GENG_REQUIRED'; END IF;
  SELECT membership_stage, pioneer_harvested_dm2 INTO v_stage, v_harvested FROM public.profiles WHERE id = v_uid;
  IF v_stage <> 'VERIFIED_MEMBER_15GENG' THEN RAISE EXCEPTION 'VERIFIED_MEMBER_15GENG_REQUIRED'; END IF;
  v_cost := p_shares_count * 100; -- 100 P = 1 dm²
  v_pioneer_ok := v_harvested < 100; -- Corredor Pionero: sin espera de 90d
  -- Tope fiscal anual: 255,00 € = 2.550.000 P (1 € = 1 m² = 10.000 P; 1 dm² = 100 P = 0,01 €)
  SELECT COALESCE(SUM(shares_converted),0) * 0.01 INTO v_year_eur FROM public.share_conversions
  WHERE user_id = v_uid AND created_at >= date_trunc('year', NOW());
  IF COALESCE(v_year_eur,0) + p_shares_count * 0.01 > 255.00 THEN RAISE EXCEPTION 'TAX_SHIELD_255EUR_YEAR_CAP_REACHED'; END IF;

  IF v_pioneer_ok THEN
    -- Corredor Pionero: cualquier punto (incluye inmaduros) vía LIFO
    PERFORM public.internal_lifo_deduct(v_uid, v_cost, 'harvest_pioneer_dm2', jsonb_build_object('dm2', p_shares_count));
  ELSE
    -- Fuera del corredor: solo lotes maduros (>=90d), FIFO de maduración
    SELECT COALESCE(SUM(remaining_amount),0) INTO v_mature FROM public.wallet_lifo_lots(v_uid, 90) WHERE is_mature;
    IF v_mature < v_cost THEN RAISE EXCEPTION 'INSUFFICIENT_MATURE_POINTS: need %P maduros (>=90d), have %P', v_cost, v_mature; END IF;
    INSERT INTO public.ic_ledger (user_id, amount, source, metadata, tax_origin)
    VALUES (v_uid, -v_cost, 'harvest_mature_dm2', jsonb_build_object('dm2', p_shares_count, 'mature_only', true), 'SELF_REBATE')
    RETURNING id INTO v_spend_id;
  END IF;

  v_quarter := to_char(NOW(), 'YYYY-"Q"Q');
  INSERT INTO public.share_conversions (user_id, shares_converted, mature_points_spent) VALUES (v_uid, p_shares_count, v_cost);
  INSERT INTO public.quarterly_share_claims (user_id, dm2_claimed, skr04_account, status, quarter)
  VALUES (v_uid, p_shares_count, '3510', 'RESERVED_QUARTERLY', v_quarter);
  PERFORM set_config('app.bypass_profile_guard', 'on', true);
  UPDATE public.profiles SET pioneer_harvested_dm2 = pioneer_harvested_dm2 + p_shares_count, last_active_at = NOW() WHERE id = v_uid;
  PERFORM set_config('app.bypass_profile_guard', 'off', true);
  RETURN jsonb_build_object('ok', true, 'dm2_claimed', p_shares_count, 'points_spent', v_cost, 'pioneer', v_pioneer_ok, 'quarter', v_quarter, 'skr04', '3510 RESERVED_QUARTERLY');
END $fn$;
GRANT EXECUTE ON FUNCTION public.harvest_mature_dm2(integer, boolean) TO authenticated, service_role;

-- ============================================================
-- 17) RPCs complementarios de negocio
-- ============================================================

-- Donación al Paten-Pool: EUR 50/50 o 100 P LIFO (Nivel C >= 2)
CREATE OR REPLACE FUNCTION public.donate_to_sponsor_pool(
  p_eur_amount numeric DEFAULT NULL, p_points_amount integer DEFAULT NULL, p_idempotency_key text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_level int; v_shares int; v_key text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  v_level := public.myzel_pillar_level(v_uid, 'C');
  v_key := COALESCE(p_idempotency_key, 'donate:' || v_uid || ':' || NOW());
  IF p_points_amount IS NOT NULL THEN
    IF v_level < 2 THEN RAISE EXCEPTION 'NEED_LEVEL_C_2_FOR_POINT_DONATION'; END IF;
    IF p_points_amount < 100 OR p_points_amount % 100 <> 0 THEN RAISE EXCEPTION 'POINTS_MUST_BE_MULTIPLE_OF_100'; END IF;
    v_shares := p_points_amount / 100;
    PERFORM public.internal_lifo_deduct(v_uid, p_points_amount, 'sponsor_pool_donation', jsonb_build_object('idem', v_key));
    INSERT INTO public.sponsor_pool_queue (sponsor_user_id, shares_total, shares_remaining, source_type)
    VALUES (v_uid, v_shares, v_shares, 'LIFO_POINTS');
    PERFORM public.internal_award_pillar_xp(v_uid, 'C', 25 * v_shares, 'pool_donation', 'donxp:' || v_key);
    RETURN jsonb_build_object('ok', true, 'mode', 'points', 'dm2_to_pool', v_shares);
  ELSIF p_eur_amount IS NOT NULL AND p_eur_amount > 0 THEN
    v_shares := FLOOR(p_eur_amount)::int; -- 1 € = 1 dm² a la parte de cuotas (50%)
    INSERT INTO public.sponsor_pool_queue (sponsor_user_id, shares_total, shares_remaining, source_type)
    VALUES (v_uid, v_shares, v_shares, 'EUR_DONATION');
    -- 50% restante en puntos inmediatos (SELF_REBATE) + 30 XP C por dm²
    PERFORM public.emit_ic(v_uid, ROUND(p_eur_amount * 10000 * 0.5)::int, 'pool_donation_eur', jsonb_build_object('idem', v_key), v_key, 'SELF_REBATE');
    PERFORM public.internal_award_pillar_xp(v_uid, 'C', 30 * v_shares, 'pool_donation', 'donxpeur:' || v_key);
    RETURN jsonb_build_object('ok', true, 'mode', 'eur', 'dm2_to_pool', v_shares);
  END IF;
  RAISE EXCEPTION 'PROVIDE_EUR_OR_POINTS';
END $fn$;
GRANT EXECUTE ON FUNCTION public.donate_to_sponsor_pool(numeric, integer, text) TO authenticated;

-- Reclamar billete físico POOL de un lote (1 clic al escanear Charge 2)
CREATE OR REPLACE FUNCTION public.claim_physical_ld_bundle(p_short_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_batch uuid; v_status text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT status INTO v_status FROM public.land_dollar_tokens WHERE short_code = p_short_code;
  IF NOT FOUND THEN RAISE EXCEPTION 'TOKEN_NOT_FOUND'; END IF;
  IF v_status <> 'POOL' THEN RAISE EXCEPTION 'TOKEN_NOT_IN_POOL'; END IF;
  SELECT batch_id INTO v_batch FROM public.sponsor_pool_queue WHERE shares_remaining > 0 ORDER BY created_at ASC LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RAISE EXCEPTION 'SPONSOR_POOL_EMPTY'; END IF;
  UPDATE public.land_dollar_tokens SET status = 'ASSIGNED', assigned_sponsor_id = v_batch, first_claimed_by_user_id = v_uid, user_id = v_uid
  WHERE short_code = p_short_code;
  UPDATE public.sponsor_pool_queue SET shares_remaining = shares_remaining - 1 WHERE batch_id = v_batch;
  RETURN jsonb_build_object('ok', true, 'short_code', p_short_code, 'batch_id', v_batch);
END $fn$;
GRANT EXECUTE ON FUNCTION public.claim_physical_ld_bundle(text) TO authenticated;

-- Kündigungsbremse: cancela suscripción y recicla el 50% de los inmaduros a Topf B
CREATE OR REPLACE FUNCTION public.cancel_subscription_with_brake(p_subscription_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_sub record; v_unripe int; v_half int;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT * INTO v_sub FROM public.subscriptions WHERE user_id = v_uid AND status::text = 'active'
    AND (p_subscription_id IS NULL OR id = p_subscription_id) ORDER BY start_date DESC LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'NO_ACTIVE_SUBSCRIPTION'; END IF;
  UPDATE public.subscriptions SET status = 'cancelled', end_date = NOW() WHERE id = v_sub.id;
  SELECT COALESCE(green_basket_points, 0) INTO v_unripe FROM public.financial_context_view WHERE user_id = v_uid;
  v_half := FLOOR(v_unripe * 0.5)::int;
  IF v_half > 0 THEN
    PERFORM public.internal_lifo_deduct(v_uid, v_half, 'kuendigungsbremse_50pct', jsonb_build_object('sub', v_sub.id));
    INSERT INTO public.pool_counter_financing_ledger (pool, amount_points, reason, related_user_id)
    VALUES ('TOPF_B', v_half, 'kuendigungsbremse_recycle', v_uid);
  END IF;
  -- Conserva 100% dm², 100% maduros, 100% XP, 50% inmaduros
  RETURN jsonb_build_object('ok', true, 'subscription_id', v_sub.id, 'unripe_kept', v_unripe - v_half, 'unripe_recycled_to_topf_b', v_half);
END $fn$;
GRANT EXECUTE ON FUNCTION public.cancel_subscription_with_brake(uuid) TO authenticated;

-- Votación de gobernanza (Nivel D >= 4)
CREATE OR REPLACE FUNCTION public.submit_governance_vote(p_proposal_id uuid, p_vote text, p_comment text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_level int;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  v_level := public.myzel_pillar_level(v_uid, 'D');
  IF v_level < 4 THEN RAISE EXCEPTION 'NEED_LEVEL_D_4';
  END IF;
  INSERT INTO public.votes (proposal_id, user_id, vote, comment) VALUES (p_proposal_id, v_uid, p_vote, p_comment)
  ON CONFLICT DO NOTHING;
  PERFORM public.emit_ic(v_uid, 10, 'governance_vote', jsonb_build_object('proposal', p_proposal_id), 'vote:' || p_proposal_id || ':' || v_uid, 'SELF_REBATE');
  PERFORM public.internal_award_pillar_xp(v_uid, 'D', 20, 'governance_vote', 'votexp:' || p_proposal_id || ':' || v_uid);
  PERFORM public.internal_award_pillar_xp(v_uid, 'C', 10, 'governance_vote', 'votexpc:' || p_proposal_id || ':' || v_uid);
  RETURN jsonb_build_object('ok', true);
END $fn$;
GRANT EXECUTE ON FUNCTION public.submit_governance_vote(uuid, text, text) TO authenticated;

-- Boleto Lotería Serendipity: 50 P, >= 2 dm², VERIFIED, máx 2/mes en Corredor Pionero
CREATE OR REPLACE FUNCTION public.buy_serendipity_ticket(p_idempotency_key text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_dm2 int; v_stage text; v_month_count int; v_pioneer boolean; v_key text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT membership_stage INTO v_stage FROM public.profiles WHERE id = v_uid;
  IF v_stage <> 'VERIFIED_MEMBER_15GENG' THEN RAISE EXCEPTION 'VERIFIED_MEMBER_15GENG_REQUIRED'; END IF;
  SELECT COALESCE(SUM(shares_converted),0) INTO v_dm2 FROM public.share_conversions WHERE user_id = v_uid;
  IF v_dm2 < 2 THEN RAISE EXCEPTION 'BODEN_FIRST: need >= 2 dm2 consolidated';
  END IF;
  SELECT pioneer_harvested_dm2 < 100 INTO v_pioneer FROM public.profiles WHERE id = v_uid;
  IF v_pioneer THEN
    SELECT COUNT(*) INTO v_month_count FROM public.serendipity_tickets WHERE user_id = v_uid AND month = to_char(NOW(), 'YYYY-MM');
    IF v_month_count >= 2 THEN RAISE EXCEPTION 'MAX_2_TICKETS_PER_MONTH_IN_PIONEER_CORRIDOR'; END IF;
  END IF;
  v_key := COALESCE(p_idempotency_key, 'serendipity:' || v_uid || ':' || to_char(NOW(), 'YYYY-MM'));
  PERFORM public.internal_lifo_deduct(v_uid, 50, 'serendipity_ticket', jsonb_build_object('idem', v_key));
  INSERT INTO public.serendipity_tickets (user_id, month, points_spent) VALUES (v_uid, to_char(NOW(), 'YYYY-MM'), 50);
  RETURN jsonb_build_object('ok', true, 'dm2_consolidated', v_dm2);
END $fn$;
GRANT EXECUTE ON FUNCTION public.buy_serendipity_ticket(text) TO authenticated;
