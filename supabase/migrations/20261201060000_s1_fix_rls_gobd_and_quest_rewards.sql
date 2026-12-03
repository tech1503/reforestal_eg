-- ============================================================
-- 20261201060000_s1_fix_rls_gobd_and_quest_rewards.sql
-- FASE S1 (sobre feat/fgo-restructure) — SOLO BACKEND:
--   1) Permisos SELECT + políticas RLS que faltan (quita HTTP 403 42501)
--      en p_ledger_events, p_lots, digital_shop_catalog, unlock_nodes_catalog.
--   2) pgcrypto en schema extensions + redefinición de TODAS las
--      funciones R2/R3/R5 que usan digest(...) con extensions.digest(...)
--      (quita HTTP 404 42883 bajo SET search_path = public).
--   3) Reconexión real de Genesis Quest, Perfil y XP al motor FGO
--      (0 tablas legacy de recompensa): P solo vía internal_issue_p_lot
--      (1 P = 1.000 Micro-P, UNMATURED 30d, sin multiplicador sobre P),
--      XP vía ROUND(base_xp * F_eff) de get_effective_xp_multiplier sobre
--      profiles.xp + last_qualified_activity_at, idempotente 1 entrega/usuario.
--
-- Reglas: idempotente (IF NOT EXISTS / OR REPLACE / guards en pg_policies),
--   sin BOM, sin BEGIN/COMMIT, CERO DROP TABLE.
--   Intocables: resolve_qr_code, generate-wallet-pass, rutas QR
--   https://www.reforest.al.
-- ============================================================

-- ------------------------------------------------------------
-- 1) pgcrypto SIEMPRE en schema extensions (digest vive ahí en Supabase)
-- ------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- ------------------------------------------------------------
-- 2) GRANT SELECT + políticas RLS SELECT (authenticated)
--    R1 dejó solo service_role: los usuarios autenticados recibían 42501.
-- ------------------------------------------------------------
GRANT SELECT ON public.p_ledger_events, public.digital_shop_catalog, public.unlock_nodes_catalog, public.p_lots TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'p_ledger_events' AND policyname = 'p_ledger_events_select_own_or_admin') THEN
    EXECUTE 'CREATE POLICY "p_ledger_events_select_own_or_admin" ON public.p_ledger_events FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin())';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'p_lots' AND policyname = 'p_lots_select_own_or_admin') THEN
    EXECUTE 'CREATE POLICY "p_lots_select_own_or_admin" ON public.p_lots FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin())';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'digital_shop_catalog' AND policyname = 'digital_shop_catalog_select_active_or_admin') THEN
    EXECUTE 'CREATE POLICY "digital_shop_catalog_select_active_or_admin" ON public.digital_shop_catalog FOR SELECT TO authenticated USING (is_active = true OR public.is_admin())';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'unlock_nodes_catalog' AND policyname = 'unlock_nodes_catalog_select_active_or_admin') THEN
    EXECUTE 'CREATE POLICY "unlock_nodes_catalog_select_active_or_admin" ON public.unlock_nodes_catalog FOR SELECT TO authenticated USING (is_active = true OR public.is_admin())';
  END IF;
END $$;

-- ------------------------------------------------------------
-- 3) profiles: XP y flags de recompensa FGO (idempotente)
-- ------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS xp integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS genesis_quest_completed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS profile_bonus_claimed boolean NOT NULL DEFAULT false;

-- ------------------------------------------------------------
-- 4) Parámetros de recompensa FGO en system_rules_config (cero hardcode,
--    editables desde /admin; ON CONFLICT DO NOTHING)
-- ------------------------------------------------------------
INSERT INTO public.system_rules_config (rule_key, category, numeric_value, json_value, label_es, label_de, description_es, description_de) VALUES
  ('fgo_genesis_quest_reward_p', 'fgo', 15, NULL,
   'Recompensa P al cerrar la Genesis Quest', 'P-Belohnung beim Genesis-Quest-Abschluss',
   'P emitidos en el ledger de 4 estados (UNMATURED 30 días, sin multiplicador sobre P) al cerrar la Genesis Quest.', 'P, die beim Abschluss der Genesis-Quest im 4-Zustände-Ledger emittiert werden (UNMATURED 30 Tage, kein Multiplikator auf P).'),
  ('fgo_genesis_quest_reward_xp', 'fgo', 20, NULL,
   'XP base de la Genesis Quest', 'Genesis-Quest-XP-Basis',
   'XP base antes del multiplicador F_eff al cerrar la Genesis Quest.', 'XP-Basis vor dem F_eff-Multiplikator beim Abschluss der Genesis-Quest.'),
  ('fgo_profile_complete_reward_p', 'fgo', 10, NULL,
   'Recompensa P por perfil completado', 'P-Belohnung für vollständiges Profil',
   'P emitidos en el ledger de 4 estados (UNMATURED 30 días, sin multiplicador sobre P) al completar el perfil.', 'P, die bei Profil-Vervollständigung im 4-Zustände-Ledger emittiert werden (UNMATURED 30 Tage, kein Multiplikator auf P).'),
  ('fgo_profile_complete_reward_xp', 'fgo', 10, NULL,
   'XP base por perfil completado', 'XP-Basis für vollständiges Profil',
   'XP base antes del multiplicador F_eff al completar el perfil.', 'XP-Basis vor dem F_eff-Multiplikator bei Profil-Vervollständigung.')
ON CONFLICT (rule_key) DO NOTHING;

-- ------------------------------------------------------------
-- 5) complete_onboarding — recompensa por completar el perfil:
--    P vía internal_issue_p_lot('PROFILE_COMPLETION') + XP con F_eff
--    sobre profiles.xp; idempotente (1 sola entrega por usuario).
--    Misma firma (p_idempotency_key text DEFAULT NULL).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.complete_onboarding(
    p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $onboarding$
DECLARE
    v_uid uuid := auth.uid();
    v_claimed boolean;
    v_reserved_dm2 int;
    v_points_per_dm2 int;
    v_reward_p numeric;
    v_reward_xp numeric;
    v_mpp bigint;
    v_micro_p bigint;
    v_f numeric;
    v_xp int;
    v_lot jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'AUTH_REQUIRED';
    END IF;

    -- Idempotencia FGO: 1 sola recompensa de perfil por usuario,
    -- anclada al flag de profiles y al ledger de 4 estados.
    SELECT COALESCE(p.profile_bonus_claimed, false)
        OR EXISTS (SELECT 1 FROM public.p_lots WHERE user_id = v_uid AND source_type = 'PROFILE_COMPLETION')
      INTO v_claimed
      FROM public.profiles p WHERE p.id = v_uid;
    v_claimed := COALESCE(v_claimed, false);

    IF v_claimed THEN
        RETURN jsonb_build_object(
            'status', 'duplicate',
            'user_id', v_uid,
            'source_type', 'PROFILE_COMPLETION',
            'profile_bonus_claimed', true,
            'xp', COALESCE((SELECT xp FROM public.profiles WHERE id = v_uid), 0)
        );
    END IF;

    -- Reserva fiduciaria del dm² inicial (idempotente; NO es recompensa P del usuario)
    v_reserved_dm2 := GREATEST(0, COALESCE(public.get_rule_num('day1_initial_reserved_dm2'), 1)::int);
    v_points_per_dm2 := GREATEST(1, COALESCE(public.get_rule_num('points_per_dm2'), 100)::int);
    IF v_reserved_dm2 > 0 AND NOT EXISTS (
        SELECT 1 FROM public.pool_counter_financing_ledger
        WHERE related_user_id = v_uid AND reason LIKE 'seedling_reserve_%'
    ) THEN
        INSERT INTO public.pool_counter_financing_ledger (pool, amount_points, reason, related_user_id)
        VALUES ('TOPF_B', v_reserved_dm2 * v_points_per_dm2, 'seedling_reserve_' || v_reserved_dm2 || 'dm2', v_uid);
    END IF;

    -- Etapa fiduciaria del prospecto (server-only; el default ya es SEEDLING_PROSPECT)
    PERFORM set_config('app.bypass_profile_guard', 'on', true);
    UPDATE public.profiles
    SET membership_stage = CASE WHEN membership_stage IS NULL OR btrim(membership_stage) = ''
                                 THEN 'SEEDLING_PROSPECT' ELSE membership_stage END,
        last_active_at = NOW()
    WHERE id = v_uid;
    PERFORM set_config('app.bypass_profile_guard', 'off', true);

    -- Cero hardcode: recompensas leídas de system_rules_config
    v_reward_p  := GREATEST(0, COALESCE(public.get_rule_num('fgo_profile_complete_reward_p'), 0));
    v_reward_xp := GREATEST(0, COALESCE(public.get_rule_num('fgo_profile_complete_reward_xp'), 0));
    v_mpp := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
    v_micro_p := (v_reward_p * v_mpp)::bigint;

    -- P exclusivamente en el ledger de 4 estados: UNMATURED 30 días, sin multiplicador sobre P
    IF v_micro_p > 0 THEN
        v_lot := public.internal_issue_p_lot(v_uid, v_micro_p, 'PROFILE_COMPLETION', NULL, true);
    END IF;

    -- XP con el multiplicador aditivo vigente: ROUND(base_xp * F_eff); D_Myzel vuelve al 100 %
    SELECT COALESCE((public.get_effective_xp_multiplier(v_uid) ->> 'f_eff')::numeric, 1) INTO v_f;
    v_xp := ROUND(v_reward_xp * v_f)::int;

    PERFORM set_config('app.bypass_profile_guard', 'on', true);
    UPDATE public.profiles
    SET xp = COALESCE(xp, 0) + v_xp,
        profile_bonus_claimed = true,
        last_qualified_activity_at = NOW()
    WHERE id = v_uid;
    PERFORM set_config('app.bypass_profile_guard', 'off', true);

    RETURN jsonb_build_object(
        'status', 'ok',
        'user_id', v_uid,
        'source_type', 'PROFILE_COMPLETION',
        'idempotency_key', COALESCE(NULLIF(btrim(COALESCE(p_idempotency_key, '')), ''), 'profile_completion:' || v_uid::text),
        'reserved_dm2', v_reserved_dm2,
        'points_reserved', v_reserved_dm2 * v_points_per_dm2,
        'reward_p', v_reward_p,
        'micro_p', v_micro_p,
        'lot', v_lot,
        'base_xp', v_reward_xp,
        'f_eff', v_f,
        'xp_awarded', v_xp,
        'profile_bonus_claimed', true,
        'xp', COALESCE((SELECT xp FROM public.profiles WHERE id = v_uid), 0),
        'points_emitted', v_reward_p
    );
END;
$onboarding$;

REVOKE ALL ON FUNCTION public.complete_onboarding(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_onboarding(text) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 6) submit_genesis_quest — cierre de Genesis Quest reconectado al
--    motor FGO: P vía internal_issue_p_lot('GENESIS_QUEST') + XP con
--    F_eff sobre profiles.xp; idempotente (1 sola entrega por usuario).
--    Misma firma (uuid, text, text, text, jsonb).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_genesis_quest(
    p_user_id uuid,
    p_profile_result text,
    p_session_id text,
    p_idempotency_key text DEFAULT NULL,
    p_answers jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $genesis$
DECLARE
    v_uid uuid := auth.uid();
    v_already boolean;
    v_reward_p numeric;
    v_reward_xp numeric;
    v_mpp bigint;
    v_micro_p bigint;
    v_f numeric;
    v_xp int;
    v_lot jsonb;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
    IF p_user_id <> v_uid THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
    IF p_profile_result IS NULL OR p_profile_result NOT IN ('Ambiente','Colaboracion','Datos_solidos') THEN
        RAISE EXCEPTION 'INVALID_PROFILE_RESULT';
    END IF;

    -- Idempotencia FGO: 1 sola entrega por usuario, anclada al flag de
    -- profiles y al ledger de 4 estados (source_type = 'GENESIS_QUEST').
    SELECT COALESCE(p.genesis_quest_completed, false)
        OR EXISTS (SELECT 1 FROM public.p_lots WHERE user_id = p_user_id AND source_type = 'GENESIS_QUEST')
      INTO v_already
      FROM public.profiles p WHERE p.id = p_user_id;
    v_already := COALESCE(v_already, false);

    IF v_already THEN
        RETURN jsonb_build_object(
            'status', 'duplicate',
            'user_id', p_user_id,
            'source_type', 'GENESIS_QUEST',
            'genesis_quest_completed', true,
            'xp', COALESCE((SELECT xp FROM public.profiles WHERE id = p_user_id), 0)
        );
    END IF;

    -- Cero hardcode: recompensas leídas de system_rules_config
    v_reward_p  := GREATEST(0, COALESCE(public.get_rule_num('fgo_genesis_quest_reward_p'), 0));
    v_reward_xp := GREATEST(0, COALESCE(public.get_rule_num('fgo_genesis_quest_reward_xp'), 0));
    v_mpp := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
    v_micro_p := (v_reward_p * v_mpp)::bigint;

    INSERT INTO public.genesis_quest_attempts (user_id, profile_result, session_id)
    VALUES (p_user_id, p_profile_result, p_session_id);

    -- P exclusivamente en el ledger de 4 estados: UNMATURED 30 días, mission_verified, sin multiplicador sobre P
    IF v_micro_p > 0 THEN
        v_lot := public.internal_issue_p_lot(p_user_id, v_micro_p, 'GENESIS_QUEST', NULL, true);
    END IF;

    -- XP con el multiplicador aditivo vigente: ROUND(base_xp * F_eff); D_Myzel vuelve al 100 %
    SELECT COALESCE((public.get_effective_xp_multiplier(p_user_id) ->> 'f_eff')::numeric, 1) INTO v_f;
    v_xp := ROUND(v_reward_xp * v_f)::int;

    PERFORM set_config('app.bypass_profile_guard', 'on', true);
    UPDATE public.profiles
    SET xp = COALESCE(xp, 0) + v_xp,
        genesis_quest_completed = true,
        last_qualified_activity_at = NOW()
    WHERE id = p_user_id;
    PERFORM set_config('app.bypass_profile_guard', 'off', true);

    INSERT INTO public.founding_pioneer_metrics (user_id, reputation_score, total_impact_credits_earned, genesis_quest_completed, genesis_quest_completion_date, updated_at)
    VALUES (p_user_id, 0, v_reward_p::int, true, now(), now())
    ON CONFLICT (user_id) DO UPDATE SET
        genesis_quest_completed = true,
        genesis_quest_completion_date = now(),
        updated_at = now();

    RETURN jsonb_build_object(
        'status', 'ok',
        'user_id', p_user_id,
        'source_type', 'GENESIS_QUEST',
        'idempotency_key', COALESCE(NULLIF(btrim(COALESCE(p_idempotency_key, '')), ''), 'genesis_quest:' || p_user_id::text),
        'reward_p', v_reward_p,
        'micro_p', v_micro_p,
        'lot', v_lot,
        'base_xp', v_reward_xp,
        'f_eff', v_f,
        'xp_awarded', v_xp,
        'genesis_quest_completed', true,
        'xp', COALESCE((SELECT xp FROM public.profiles WHERE id = p_user_id), 0),
        'points_emitted', v_reward_p
    );
END;
$genesis$;

REVOKE ALL ON FUNCTION public.submit_genesis_quest(uuid,text,text,text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_genesis_quest(uuid,text,text,text,jsonb) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 7) get_user_xp_and_progression_summary — XP, nivel, umbral del
--    siguiente nivel, desglose del multiplicador, D_Myzel y flags
--    de recompensa en UNA sola llamada (SECURITY DEFINER).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_user_xp_and_progression_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
    v_uid uuid := auth.uid();
    v_xp int := 0;
    v_level int;
    v_next int;
    v_mult jsonb;
    v_d numeric;
    v_genesis boolean := false;
    v_profile boolean := false;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;

    SELECT COALESCE(p.xp, 0)::int, COALESCE(p.genesis_quest_completed, false), COALESCE(p.profile_bonus_claimed, false)
      INTO v_xp, v_genesis, v_profile
      FROM public.profiles p WHERE p.id = v_uid;

    v_level := COALESCE((SELECT t.level FROM public.xp_level_thresholds t
                          WHERE t.xp_required <= v_xp ORDER BY t.xp_required DESC LIMIT 1), 1);
    SELECT t.xp_required INTO v_next FROM public.xp_level_thresholds t
     WHERE t.level = v_level + 1 ORDER BY t.xp_required ASC LIMIT 1;

    v_mult := public.get_effective_xp_multiplier(v_uid);
    v_d := public.get_myzel_permeability(v_uid);

    RETURN jsonb_build_object(
        'ok', true,
        'user_id', v_uid,
        'xp', v_xp,
        'xp_level', v_level,
        'xp_next_level_threshold', v_next,
        'effective_multiplier', jsonb_build_object(
            'f_eff', COALESCE((v_mult ->> 'f_eff')::numeric, 1),
            'm_stufe', COALESCE((v_mult ->> 'm_stufe')::numeric, 1),
            'b_synergie', COALESCE((v_mult ->> 'b_synergie')::numeric, 0),
            'b_shop', COALESCE((v_mult ->> 'b_shop')::numeric, 0),
            'f_cap', COALESCE((v_mult ->> 'f_cap')::numeric, 4)
        ),
        'd_myzel_permeability', v_d,
        'genesis_quest_completed', v_genesis OR EXISTS (SELECT 1 FROM public.p_lots WHERE user_id = v_uid AND source_type = 'GENESIS_QUEST'),
        'profile_bonus_claimed', v_profile OR EXISTS (SELECT 1 FROM public.p_lots WHERE user_id = v_uid AND source_type = 'PROFILE_COMPLETION')
    );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.get_user_xp_and_progression_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_xp_and_progression_summary() TO authenticated, service_role;

-- ------------------------------------------------------------
-- 8) R2/R3/R5: redefinición de TODAS las funciones que usan digest(...)
--    con extensions.digest(...) para que funcionen bajo
--    SET search_path = public (quita HTTP 404 42883).
--    Los cuerpos se inyectan abajo sin tocar su lógica (solo el prefijo
--    extensions. en la llamada a digest; en GoBD además convert_to(...,'UTF8')).
-- ------------------------------------------------------------
-- S1: redefinida desde supabase/migrations/20261201020000_r2_tranches_agio_sepa.sql — solo se prefija extensions.digest(...) (pgcrypto en schema extensions)
CREATE OR REPLACE FUNCTION public.settle_mandatory_first_share(p_payment_source text, p_gobd_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_stage text; v_src text; v_cfg record;
  v_entry numeric(12,6) := 0; v_pool numeric(12,4) := 0;
  v_doc uuid; v_hash text; v_payload jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT membership_stage INTO v_stage FROM public.profiles WHERE id = v_uid;
  IF v_stage <> 'VERIFIED_MEMBER_15GENG' THEN
    RAISE EXCEPTION 'LEGAL_VERIFICATION_15_GENG_REQUIRED: socio verificado § 15 GenG antes del 1.er aporte';
  END IF;
  v_src := upper(btrim(COALESCE(p_payment_source, '')));
  IF v_src NOT IN ('SELF_PAYMENT', 'WELCOME_SPONSORSHIP_POOL') THEN
    RAISE EXCEPTION 'PAYMENT_SOURCE_NOT_ALLOWED: solo SELF_PAYMENT o WELCOME_SPONSORSHIP_POOL (§ 22 Abs. 5 GenG: jamas community_pool_ledger)';
  END IF;
  IF EXISTS (SELECT 1 FROM public.member_share_register WHERE user_id = v_uid AND shares_delta > 0) THEN
    RAISE EXCEPTION 'FIRST_SHARE_ALREADY_SETTLED';
  END IF;
  SELECT * INTO v_cfg FROM public.agio_config_history WHERE valid_from <= NOW() ORDER BY valid_from DESC LIMIT 1;
  v_entry := COALESCE(v_cfg.entry_agio_eur, 0);
  IF v_src = 'WELCOME_SPONSORSHIP_POOL' THEN
    -- Lock atómico del saldo Weg X § 267 BGB (la caja comunitaria queda excluida)
    SELECT COALESCE(SUM(delta_eur), 0) INTO v_pool FROM public.welcome_sponsorship_pool FOR UPDATE;
    IF v_pool < 0.01 + v_entry THEN
      RAISE EXCEPTION 'WEG_X_POOL_INSUFFICIENT: saldo % < 0.01 + entry_agio %', v_pool, v_entry;
    END IF;
    INSERT INTO public.welcome_sponsorship_pool (delta_eur, direction, donor_or_newcomer_id)
    VALUES (-(0.01 + v_entry), 'MANDATORY_SHARE_SETTLEMENT_267BGB', v_uid);
  END IF;
  v_payload := COALESCE(p_gobd_payload, '{}'::jsonb) || jsonb_build_object(
    'doc', 'MANDATORY_FIRST_SHARE_SETTLEMENT', 'user_id', v_uid, 'payment_source', v_src,
    'nominal_eur', 0.01, 'entry_agio_eur', v_entry, 'vat_eur', 0, 'points_emitted', 0, 'settled_at', NOW());
  v_hash := encode(extensions.digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');
  INSERT INTO public.gobd_documents (doc_type, user_id, sha256_hash, payload_json)
  VALUES ('MANDATORY_FIRST_SHARE_SETTLEMENT', v_uid, v_hash, v_payload) RETURNING id INTO v_doc;
  INSERT INTO public.member_share_register (user_id, shares_delta, nominal_eur, agio_eur, payment_source, gobd_document_id)
  VALUES (v_uid, 1, 0.01, v_entry, v_src, v_doc);
  INSERT INTO public.finanz_event_log (event_kind, user_id, nominal_eur, agio_kap_ruecklage_eur, vat_eur, related_gobd_document_id, metadata)
  VALUES ('MANDATORY_FIRST_SHARE_PAID', v_uid, 0.01, v_entry, 0, v_doc,
          jsonb_build_object('payment_source', v_src, 'points_emitted', 0));
  RETURN jsonb_build_object('ok', true, 'user_id', v_uid, 'payment_source', v_src,
    'nominal_eur', 0.01, 'entry_agio_eur', v_entry, 'vat_eur', 0,
    'gobd_document_id', v_doc, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.settle_mandatory_first_share(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.settle_mandatory_first_share(text, jsonb) TO authenticated, service_role;

-- 5.2) Wrapper service_role para el webhook de Stripe (mismo patrón
--      que los stripe_internal_* existentes: setea jwt claims y llama al RPC de socio)

-- S1: redefinida desde supabase/migrations/20261201020000_r2_tranches_agio_sepa.sql — solo se prefija extensions.digest(...) (pgcrypto en schema extensions)
CREATE OR REPLACE FUNCTION public.create_participation_tranche(
  p_shares_count int, p_duration_months int, p_declaration_accepted boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_stage text; v_cfg record; v_open_months int[];
  v_prev_max int := 0; v_allowed int[];
  v_had_default boolean := false; v_kulanz boolean := false;
  v_agio numeric(12,6);
  v_nom_total int; v_agio_total int; v_nom_base int; v_agio_base int;
  v_tranche uuid; v_doc uuid; v_hash text; v_payload jsonb;
  i int; v_due date; v_nom_c int; v_agio_c int;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT membership_stage INTO v_stage FROM public.profiles WHERE id = v_uid;
  IF v_stage <> 'VERIFIED_MEMBER_15GENG' THEN
    RAISE EXCEPTION 'LEGAL_VERIFICATION_15_15B_GENG_REQUIRED';
  END IF;
  IF p_shares_count IS NULL OR p_shares_count <= 0 THEN RAISE EXCEPTION 'SHARES_COUNT_REQUIRED'; END IF;
  IF p_duration_months IS NULL OR p_duration_months NOT IN (1, 3, 6, 12, 24, 30) THEN
    RAISE EXCEPTION 'INVALID_DURATION_MONTHS: 1/3/6/12/24/30';
  END IF;
  IF p_declaration_accepted IS NOT TRUE THEN
    RAISE EXCEPTION 'DECLARATION_15B_REQUIRED: confirma la declaracion § 15b GenG';
  END IF;
  -- 1.er aporte pagado
  IF NOT EXISTS (SELECT 1 FROM public.member_share_register WHERE user_id = v_uid AND shares_delta > 0) THEN
    RAISE EXCEPTION 'MANDATORY_FIRST_SHARE_REQUIRED: liquida antes el 1.er aporte';
  END IF;
  -- § 15b Abs. 2 GenG: 0 tramos abiertos (el índice parcial lo refuerza)
  IF EXISTS (SELECT 1 FROM public.participation_tranches WHERE user_id = v_uid AND status <> 'PAID_IN_FULL') THEN
    RAISE EXCEPTION 'TRANCHE_OPEN_EXISTS_15B_ABS_2_GENG: max. 1 tramo abierto por socio';
  END IF;
  -- Agio vigente
  SELECT * INTO v_cfg FROM public.agio_config_history WHERE valid_from <= NOW() ORDER BY valid_from DESC LIMIT 1;
  IF v_cfg.id IS NULL THEN RAISE EXCEPTION 'NO_AGIO_CONFIG'; END IF;
  v_open_months := v_cfg.open_tranche_months;
  IF NOT (p_duration_months = ANY(v_open_months)) THEN
    RAISE EXCEPTION 'DURATION_NOT_OPEN: % no esta en open_tranche_months %', p_duration_months, v_open_months;
  END IF;
  -- Mora previa: bloquea salvo kulanz_override de admin
  SELECT COALESCE(BOOL_OR(had_default), false), COALESCE(BOOL_OR(kulanz_override), false)
    INTO v_had_default, v_kulanz
    FROM public.participation_tranches WHERE user_id = v_uid;
  IF v_had_default AND NOT v_kulanz THEN
    RAISE EXCEPTION 'DEFAULT_BLOCK_NO_KULANZ: mora previa sin kulanz_override de admin';
  END IF;
  -- Escalera individual
  SELECT COALESCE(MAX(duration_months), 0) INTO v_prev_max
    FROM public.participation_tranches WHERE user_id = v_uid;
  IF v_prev_max = 0 THEN v_allowed := ARRAY[1, 3];
  ELSIF v_prev_max < 6 THEN v_allowed := ARRAY[6];
  ELSIF v_prev_max < 12 THEN v_allowed := ARRAY[12];
  ELSIF v_prev_max < 24 THEN v_allowed := ARRAY[24];
  ELSIF v_prev_max < 30 THEN v_allowed := ARRAY[30];
  ELSE v_allowed := ARRAY[]::int[]; END IF;
  IF NOT (p_duration_months = ANY(v_allowed)) THEN
    RAISE EXCEPTION 'LADDER_VIOLATION: tras tramo de % meses solo se admite %', v_prev_max, v_allowed;
  END IF;
  -- Fija el Agio al timestamp del servidor
  v_agio := v_cfg.agio_per_share_eur;
  -- Importes en céntimos: nominal 0,01 €/acción = 1 céntimo; 0 % interes § 506 BGB
  v_nom_total := p_shares_count * 1;
  v_agio_total := ROUND(p_shares_count * v_agio * 100)::int;
  v_nom_base := v_nom_total / p_duration_months;   -- división entera (trunca)
  v_agio_base := v_agio_total / p_duration_months;
  -- Archivo GoBD: declaración § 15b + admisión § 37 Abs. 3
  v_payload := jsonb_build_object(
    'doc', 'TRANCHE_DECLARATION_15B_ADMISSION_37_ABS_3', 'user_id', v_uid,
    'shares_count', p_shares_count, 'duration_months', p_duration_months,
    'locked_agio_per_share', v_agio, 'declaration_accepted', true,
    'interest_pct', 0, 'points_emitted', 0, 'created_at', NOW());
  v_hash := encode(extensions.digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');
  INSERT INTO public.gobd_documents (doc_type, user_id, sha256_hash, payload_json)
  VALUES ('TRANCHE_DECLARATION_15B_ADMISSION_37_ABS_3', v_uid, v_hash, v_payload) RETURNING id INTO v_doc;

  INSERT INTO public.participation_tranches (user_id, status, duration_months, shares_count, locked_agio_per_share, gobd_document_id)
  VALUES (v_uid, 'SUBSCRIBED_PENDING_PAYMENT', p_duration_months, p_shares_count, v_agio, v_doc)
  RETURNING id INTO v_tranche;

  -- Plan de cuotas: redondeo a céntimos, diferencia en la ÚLTIMA cuota
  FOR i IN 1..p_duration_months LOOP
    v_due := (CURRENT_DATE + (i * interval '1 month'))::date;
    IF i < p_duration_months THEN
      v_nom_c := v_nom_base;
      v_agio_c := v_agio_base;
    ELSE
      v_nom_c := v_nom_total - v_nom_base * (p_duration_months - 1);
      v_agio_c := v_agio_total - v_agio_base * (p_duration_months - 1);
    END IF;
    INSERT INTO public.tranche_installments (tranche_id, installment_no, due_date, amount_total_cents, nominal_cents, agio_cents, status)
    VALUES (v_tranche, i, v_due, v_nom_c + v_agio_c, v_nom_c, v_agio_c, 'PENDING');
  END LOOP;

  INSERT INTO public.finanz_event_log (event_kind, user_id, tranche_id, nominal_eur, agio_kap_ruecklage_eur, vat_eur, related_gobd_document_id, metadata)
  VALUES ('TRANCHE_CREATED', v_uid, v_tranche, v_nom_total / 100.0, v_agio_total / 100.0, 0, v_doc,
          jsonb_build_object('duration_months', p_duration_months, 'interest_pct', 0, 'points_emitted', 0));

  RETURN jsonb_build_object(
    'ok', true, 'tranche_id', v_tranche, 'shares_count', p_shares_count,
    'duration_months', p_duration_months, 'locked_agio_per_share', v_agio,
    'nominal_total_cents', v_nom_total, 'agio_total_cents', v_agio_total,
    'installments', p_duration_months, 'gobd_document_id', v_doc, 'points_emitted', 0
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.create_participation_tranche(int, int, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_participation_tranche(int, int, boolean) TO authenticated, service_role;

-- 5.4) Pausa de tramo (§ 7 Nr. 1 GenG: >= 10 % del nominal pagado;
--      topes 3m:0, 6m:1, 12m:2, 24m:4, 30m:6; máx. total 36 meses;
--      máx. 2 pausas consecutivas; cooldown >= 3 cuotas regulares pagadas)

-- S1: redefinida desde supabase/migrations/20261201020000_r2_tranches_agio_sepa.sql — solo se prefija extensions.digest(...) (pgcrypto en schema extensions)
CREATE OR REPLACE FUNCTION public.internal_settle_tranche_installment(
  p_tranche_id uuid, p_installment_no int, p_payment_intent_id text DEFAULT NULL,
  p_amount_cents int DEFAULT NULL, p_idempotency_key text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_i record; v_t record;
  v_doc uuid; v_hash text; v_payload jsonb;
  v_shares int; v_paid_count int; v_total int;
BEGIN
  SELECT * INTO v_i FROM public.tranche_installments
  WHERE tranche_id = p_tranche_id AND installment_no = p_installment_no FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'INSTALLMENT_NOT_FOUND'; END IF;
  IF v_i.status = 'PAID' THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true, 'tranche_id', p_tranche_id,
      'installment_no', p_installment_no, 'points_emitted', 0);
  END IF;
  IF v_i.status IN ('SKIPPED_PAUSE', 'CANCELLED') THEN RAISE EXCEPTION 'INSTALLMENT_NOT_PAYABLE: %', v_i.status; END IF;
  SELECT * INTO v_t FROM public.participation_tranches WHERE id = p_tranche_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TRANCHE_NOT_FOUND'; END IF;

  UPDATE public.tranche_installments
  SET status = 'PAID', paid_at = NOW(), stripe_payment_intent_id = COALESCE(p_payment_intent_id, stripe_payment_intent_id)
  WHERE id = v_i.id;

  -- Acredita participaciones: 1 céntimo nominal = 1 acción de 0,01 €
  v_shares := v_i.nominal_cents;
  v_payload := jsonb_build_object(
    'doc', 'TRANCHE_INSTALLMENT_SETTLEMENT', 'user_id', v_t.user_id, 'tranche_id', p_tranche_id,
    'installment_no', p_installment_no, 'nominal_cents', v_i.nominal_cents, 'agio_cents', v_i.agio_cents,
    'stripe_payment_intent_id', p_payment_intent_id, 'idempotency_key', p_idempotency_key,
    'vat_eur', 0, 'interest_pct', 0, 'points_emitted', 0, 'settled_at', NOW());
  v_hash := encode(extensions.digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');
  INSERT INTO public.gobd_documents (doc_type, user_id, sha256_hash, payload_json)
  VALUES ('TRANCHE_INSTALLMENT_SETTLEMENT', v_t.user_id, v_hash, v_payload) RETURNING id INTO v_doc;

  INSERT INTO public.member_share_register (user_id, shares_delta, nominal_eur, agio_eur, payment_source, gobd_document_id)
  VALUES (v_t.user_id, v_shares, v_i.nominal_cents / 100.0, v_i.agio_cents / 100.0, 'SELF_PAYMENT', v_doc);

  -- Nominal vs Agio § 39a separados, 0 % IVA
  INSERT INTO public.finanz_event_log (event_kind, user_id, tranche_id, nominal_eur, agio_kap_ruecklage_eur, vat_eur, related_gobd_document_id, metadata)
  VALUES ('TRANCHE_INSTALLMENT_PAID', v_t.user_id, p_tranche_id, v_i.nominal_cents / 100.0, v_i.agio_cents / 100.0, 0, v_doc,
          jsonb_build_object('installment_no', p_installment_no, 'stripe_payment_intent_id', p_payment_intent_id,
                             'idempotency_key', p_idempotency_key, 'points_emitted', 0, 'interest_pct', 0));

  UPDATE public.participation_tranches
  SET regular_paid_since_pause = regular_paid_since_pause + 1,
      consecutive_pauses = 0,
      status = CASE WHEN status = 'SUBSCRIBED_PENDING_PAYMENT' THEN 'ACTIVE' ELSE status END,
      updated_at = NOW()
  WHERE id = p_tranche_id;

  SELECT COUNT(*) INTO v_total FROM public.tranche_installments WHERE tranche_id = p_tranche_id;
  SELECT COUNT(*) INTO v_paid_count FROM public.tranche_installments WHERE tranche_id = p_tranche_id AND status = 'PAID';
  IF v_paid_count >= v_total THEN
    UPDATE public.participation_tranches SET status = 'PAID_IN_FULL', completed_at = NOW(), updated_at = NOW()
    WHERE id = p_tranche_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'tranche_id', p_tranche_id, 'installment_no', p_installment_no,
    'nominal_eur', v_i.nominal_cents / 100.0, 'agio_eur', v_i.agio_cents / 100.0, 'vat_eur', 0,
    'shares_credited', v_shares, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.internal_settle_tranche_installment(uuid, int, text, int, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_settle_tranche_installment(uuid, int, text, int, text) TO service_role;

-- 6.2) Mora > 14 días: marca IN_DEFAULT, had_default = true,
--      multiplicador XP a 1.0 y sinergia a 0.0 (metadatos auditados).

-- S1: redefinida desde supabase/migrations/20261201030000_r3_p_ledger_and_two_pools.sql — solo se prefija extensions.digest(...) (pgcrypto en schema extensions)
CREATE OR REPLACE FUNCTION public.convert_weg_b_to_shares(p_declaration_accepted boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_stage text; v_last_paid timestamptz;
  v_agio numeric(12,6); v_disc numeric(5,2); v_aktiven numeric(12,6); v_price numeric(12,6);
  v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  r record; v_eur numeric(12,6); v_shares int; v_cost_micro bigint; v_cost_eur numeric(12,6);
  v_total_shares int := 0; v_total_nom numeric(12,4) := 0; v_total_agio numeric(12,6) := 0; v_total_cost_eur numeric(12,6) := 0;
  v_doc uuid; v_hash text; v_payload jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  IF p_declaration_accepted IS NOT TRUE THEN RAISE EXCEPTION 'DECLARATION_15B_REQUIRED: confirma la declaracion § 15b GenG'; END IF;
  SELECT membership_stage INTO v_stage FROM public.profiles WHERE id = v_uid;
  IF v_stage <> 'VERIFIED_MEMBER_15GENG' THEN RAISE EXCEPTION 'LEGAL_VERIFICATION_15_GENG_REQUIRED'; END IF;
  IF EXISTS (SELECT 1 FROM public.participation_tranches WHERE user_id = v_uid AND status <> 'PAID_IN_FULL') THEN
    RAISE EXCEPTION 'TRANCHE_OPEN_EXISTS_15B_ABS_2_GENG: cierra el tramo abierto antes de convertir Weg B';
  END IF;
  SELECT MAX(completed_at) INTO v_last_paid FROM public.participation_tranches
   WHERE user_id = v_uid AND status = 'PAID_IN_FULL';
  IF v_last_paid IS NULL THEN RAISE EXCEPTION 'NO_PAID_IN_FULL_TRANCHE'; END IF;
  IF v_last_paid < NOW() - interval '30 days' THEN RAISE EXCEPTION 'WEG_B_WINDOW_CLOSED: ventana de 30 días tras PAID_IN_FULL'; END IF;
  SELECT agio_per_share_eur, aktiven_agio_discount_pct INTO v_agio, v_disc
    FROM public.agio_config_history WHERE valid_from <= NOW() ORDER BY valid_from DESC LIMIT 1;
  v_agio := COALESCE(v_agio, 0); v_disc := COALESCE(v_disc, 10);
  v_aktiven := v_agio * (1 - v_disc / 100);   -- Aktiven-Agio: descuento sobre el Agio
  v_price := 0.01 + v_aktiven;
  FOR r IN SELECT id, micro_p_remaining FROM public.p_lots
           WHERE user_id = v_uid AND state = 'PARKED_WEG_B' AND micro_p_remaining > 0
           ORDER BY matures_at ASC FOR UPDATE LOOP
    v_eur := r.micro_p_remaining::numeric / (v_mpp * 100);
    v_shares := CASE WHEN v_price > 0 THEN FLOOR(v_eur / v_price)::int ELSE 0 END;
    IF v_shares >= 1 THEN
      v_cost_eur := v_shares * v_price;
      v_cost_micro := ROUND(v_cost_eur * v_mpp * 100)::bigint;
      v_cost_micro := LEAST(v_cost_micro, r.micro_p_remaining);
      UPDATE public.p_lots SET micro_p_remaining = micro_p_remaining - v_cost_micro WHERE id = r.id;
      INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, eur_tax_value, metadata)
      VALUES (v_uid, r.id, -v_cost_micro, 'PARKED_WEG_B', 'PARKED_WEG_B', 'WEG_B_CONVERSION', v_cost_eur,
              jsonb_build_object('shares', v_shares, 'aktiven_agio_eur', v_aktiven, 'price_eur', v_price));
      v_total_shares := v_total_shares + v_shares;
      v_total_nom := v_total_nom + v_shares * 0.01;
      v_total_agio := v_total_agio + v_shares * v_aktiven;
      v_total_cost_eur := v_total_cost_eur + v_cost_eur;
    END IF;
  END LOOP;
  IF v_total_shares <= 0 THEN RAISE EXCEPTION 'WEG_B_NOTHING_TO_CONVERT: aparcado insuficiente para 1 participación'; END IF;
  v_payload := jsonb_build_object(
    'doc', 'WEG_B_CONVERSION', 'user_id', v_uid, 'shares', v_total_shares,
    'nominal_eur', v_total_nom, 'agio_eur', v_total_agio, 'aktiven_agio_eur', v_aktiven,
    'aktiven_agio_discount_pct', v_disc, 'cost_eur', v_total_cost_eur, 'vat_eur', 0,
    'declaration_accepted', true, 'points_emitted', 0, 'converted_at', NOW());
  v_hash := encode(extensions.digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');
  INSERT INTO public.gobd_documents (doc_type, user_id, sha256_hash, payload_json)
  VALUES ('WEG_B_CONVERSION', v_uid, v_hash, v_payload) RETURNING id INTO v_doc;
  INSERT INTO public.member_share_register (user_id, shares_delta, nominal_eur, agio_eur, payment_source, gobd_document_id)
  VALUES (v_uid, v_total_shares, v_total_nom, v_total_agio, 'WEG_B_CONVERSION', v_doc);
  -- Disolución de provisión § 249 HGB + contador fiscal 256 € (§ 22 Nr. 3 EStG)
  INSERT INTO public.finanz_event_log (event_kind, user_id, nominal_eur, agio_kap_ruecklage_eur, provision_249hgb_eur, vat_eur, related_gobd_document_id, metadata)
  VALUES ('WEG_B_CONVERSION', v_uid, v_total_nom, v_total_agio, -v_total_cost_eur, 0, v_doc,
          jsonb_build_object('shares', v_total_shares, 'aktiven_agio_eur', v_aktiven, 'tax_info_256_eur', v_total_cost_eur, 'points_emitted', 0));
  RETURN jsonb_build_object('ok', true, 'shares_converted', v_total_shares, 'nominal_eur', v_total_nom,
    'agio_eur', v_total_agio, 'aktiven_agio_eur', v_aktiven, 'cost_eur', v_total_cost_eur,
    'gobd_document_id', v_doc, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.convert_weg_b_to_shares(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.convert_weg_b_to_shares(boolean) TO authenticated, service_role;

-- 6.4) Weg A: amortización anticipada de cuotas desde el final del calendario
--      (cuotas mensuales fijas; se acorta el plazo). P de STAGE_B (FIFO) y
--      luego STAGE_A (FIFO), 1:1 (1.000 Micro-P = 1 céntimo).

-- S1: redefinida desde supabase/migrations/20261201030000_r3_p_ledger_and_two_pools.sql — solo se prefija extensions.digest(...) (pgcrypto en schema extensions)
CREATE OR REPLACE FUNCTION public.amortize_tranche_weg_a(p_tranche_id uuid, p_micro_p bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_t record; v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  v_avail_cents int := 0; v_pay_cents int := 0; v_needed bigint; v_taken bigint; v_used bigint := 0;
  r record; i record; v_paid_ids uuid[] := '{}'; v_nom_c int := 0; v_agio_c int := 0; v_cnt int := 0;
  v_doc uuid; v_hash text; v_payload jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  IF p_micro_p IS NULL OR p_micro_p <= 0 THEN RAISE EXCEPTION 'MICRO_P_POSITIVE_REQUIRED'; END IF;
  SELECT * INTO v_t FROM public.participation_tranches WHERE id = p_tranche_id AND user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TRANCHE_NOT_FOUND'; END IF;
  IF v_t.status NOT IN ('ACTIVE','PAUSED','IN_DEFAULT','SUBSCRIBED_PENDING_PAYMENT') THEN
    RAISE EXCEPTION 'TRANCHE_NOT_AMORTIZABLE: %', v_t.status;
  END IF;
  -- Capacidad en céntimos: 1.000 Micro-P = 1 céntimo (1 P = 0,01 EUR)
  SELECT COALESCE(SUM(micro_p_remaining), 0) INTO v_avail_cents FROM (
    SELECT micro_p_remaining FROM public.p_lots WHERE user_id = v_uid AND state = 'MATURED_STAGE_B' AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
    UNION ALL
    SELECT micro_p_remaining FROM public.p_lots WHERE user_id = v_uid AND state = 'MATURED_STAGE_A' AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
  ) s;
  v_avail_cents := (v_avail_cents / v_mpp)::int;
  IF (p_micro_p / v_mpp)::int > v_avail_cents THEN
    RAISE EXCEPTION 'P_INSUFFICIENT_WEG_A: % céntimos solicitados > % disponibles (STAGE_B+STAGE_A)', (p_micro_p / v_mpp)::int, v_avail_cents;
  END IF;
  -- Cuotas pendientes desde el FINAL del calendario (installment_no DESC), completas (cuotas fijas)
  FOR i IN SELECT id, installment_no, amount_total_cents, nominal_cents, agio_cents FROM public.tranche_installments
           WHERE tranche_id = p_tranche_id AND status IN ('PENDING','SCHEDULED','FAILED')
           ORDER BY installment_no DESC FOR UPDATE LOOP
    EXIT WHEN (p_micro_p / v_mpp)::int - v_pay_cents < i.amount_total_cents;
    v_pay_cents := v_pay_cents + i.amount_total_cents;
    v_paid_ids := v_paid_ids || i.id;
    v_nom_c := v_nom_c + i.nominal_cents; v_agio_c := v_agio_c + i.agio_cents; v_cnt := v_cnt + 1;
  END LOOP;
  IF v_cnt = 0 THEN RAISE EXCEPTION 'WEG_A_NOTHING_TO_AMORTIZE'; END IF;
  v_needed := v_pay_cents * v_mpp;
  -- Consume P: 1) STAGE_B FIFO, 2) STAGE_A FIFO
  FOR r IN SELECT id, micro_p_remaining FROM public.p_lots
           WHERE user_id = v_uid AND state = 'MATURED_STAGE_B' AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
           ORDER BY earned_at ASC FOR UPDATE LOOP
    EXIT WHEN v_needed <= 0;
    v_taken := LEAST(r.micro_p_remaining, v_needed);
    UPDATE public.p_lots SET micro_p_remaining = micro_p_remaining - v_taken WHERE id = r.id;
    INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, eur_tax_value, metadata)
    VALUES (v_uid, r.id, -v_taken, 'MATURED_STAGE_B', 'MATURED_STAGE_B', 'WEG_A_AMORTIZATION',
            public.internal_micro_p_to_eur(v_taken),
            jsonb_build_object('tranche_id', p_tranche_id, 'priority', 1));
    v_needed := v_needed - v_taken; v_used := v_used + v_taken;
  END LOOP;
  FOR r IN SELECT id, micro_p_remaining FROM public.p_lots
           WHERE user_id = v_uid AND state = 'MATURED_STAGE_A' AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
           ORDER BY matures_at ASC FOR UPDATE LOOP
    EXIT WHEN v_needed <= 0;
    v_taken := LEAST(r.micro_p_remaining, v_needed);
    UPDATE public.p_lots SET micro_p_remaining = micro_p_remaining - v_taken WHERE id = r.id;
    INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, eur_tax_value, metadata)
    VALUES (v_uid, r.id, -v_taken, 'MATURED_STAGE_A', 'MATURED_STAGE_A', 'WEG_A_AMORTIZATION',
            public.internal_micro_p_to_eur(v_taken),
            jsonb_build_object('tranche_id', p_tranche_id, 'priority', 2));
    v_needed := v_needed - v_taken; v_used := v_used + v_taken;
  END LOOP;
  IF v_needed > 0 THEN RAISE EXCEPTION 'P_INSUFFICIENT_WEG_A: faltan % micro-P', v_needed; END IF;
  -- Liquida las cuotas amortizadas (desde el final)
  UPDATE public.tranche_installments SET status = 'PAID', paid_at = NOW()
  WHERE id = ANY(v_paid_ids);
  SELECT COUNT(*) INTO v_cnt FROM public.tranche_installments WHERE tranche_id = p_tranche_id;
  IF (SELECT COUNT(*) FROM public.tranche_installments WHERE tranche_id = p_tranche_id AND status = 'PAID') >= v_cnt THEN
    UPDATE public.participation_tranches SET status = 'PAID_IN_FULL', completed_at = NOW(), early_payoff_at = NOW(), updated_at = NOW()
    WHERE id = p_tranche_id;
  END IF;
  v_payload := jsonb_build_object(
    'doc', 'WEG_A_AMORTIZATION', 'user_id', v_uid, 'tranche_id', p_tranche_id,
    'installments_paid', v_cnt, 'nominal_cents', v_nom_c, 'agio_cents', v_agio_c,
    'micro_p_spent', v_used, 'eur_amortized', public.internal_micro_p_to_eur(v_used),
    'vat_eur', 0, 'interest_pct', 0, 'points_emitted', 0, 'amortized_at', NOW());
  v_hash := encode(extensions.digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');
  INSERT INTO public.gobd_documents (doc_type, user_id, sha256_hash, payload_json)
  VALUES ('WEG_A_AMORTIZATION', v_uid, v_hash, v_payload) RETURNING id INTO v_doc;
  INSERT INTO public.member_share_register (user_id, shares_delta, nominal_eur, agio_eur, payment_source, gobd_document_id)
  VALUES (v_uid, v_nom_c, v_nom_c / 100.0, v_agio_c / 100.0, 'WEG_A_AMORTIZATION', v_doc);
  INSERT INTO public.finanz_event_log (event_kind, user_id, tranche_id, nominal_eur, agio_kap_ruecklage_eur, vat_eur, related_gobd_document_id, metadata)
  VALUES ('WEG_A_AMORTIZATION', v_uid, p_tranche_id, v_nom_c / 100.0, v_agio_c / 100.0, 0, v_doc,
          jsonb_build_object('installments_paid', v_cnt, 'micro_p_spent', v_used, 'tax_info_256_eur', public.internal_micro_p_to_eur(v_used), 'points_emitted', 0));
  RETURN jsonb_build_object('ok', true, 'tranche_id', p_tranche_id, 'installments_amortized', v_cnt,
    'micro_p_spent', v_used, 'eur_amortized', public.internal_micro_p_to_eur(v_used),
    'gobd_document_id', v_doc, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.amortize_tranche_weg_a(uuid, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.amortize_tranche_weg_a(uuid, bigint) TO authenticated, service_role;

-- 6.5) Weg A automático por tramo (flag)

-- S1: redefinida desde supabase/migrations/20261201050000_r5_gobd_register_board_workflows.sql — solo se prefija extensions.digest(...) (pgcrypto en schema extensions)
CREATE OR REPLACE FUNCTION public.get_gobd_documents_archive(
  p_doc_type text DEFAULT NULL, p_user_id uuid DEFAULT NULL, p_limit int DEFAULT 100
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_rows jsonb;
BEGIN
  PERFORM public.require_admin();
  SELECT COALESCE(jsonb_agg(to_jsonb(d) ORDER BY d.created_at DESC), '[]'::jsonb)
    INTO v_rows
    FROM (
      SELECT g.id, g.doc_type, g.user_id, g.sha256_hash, g.payload_json, g.pdf_storage_path, g.created_at,
             encode(extensions.digest(convert_to(g.payload_json::text, 'UTF8'), 'sha256'), 'hex') = g.sha256_hash AS hash_verified
      FROM public.gobd_documents g
      WHERE (p_doc_type IS NULL OR g.doc_type = p_doc_type)
        AND (p_user_id IS NULL OR g.user_id = p_user_id)
      ORDER BY g.created_at DESC
      LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 1000)
    ) d;
  RETURN jsonb_build_object('ok', true, 'doc_type_filter', p_doc_type, 'user_id_filter', p_user_id,
                            'count', COALESCE(jsonb_array_length(v_rows), 0), 'documents', v_rows, 'generated_at', NOW());
END $fn$;
REVOKE EXECUTE ON FUNCTION public.get_gobd_documents_archive(text, uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_gobd_documents_archive(text, uuid, int) TO authenticated, service_role;

-- S1: redefinida desde supabase/migrations/20261201050000_r5_gobd_register_board_workflows.sql — solo se prefija extensions.digest(...) (pgcrypto en schema extensions)
CREATE OR REPLACE FUNCTION public.verify_gobd_document_hash(p_doc_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_doc record;
  v_recomputed text;
BEGIN
  PERFORM public.require_admin();
  SELECT * INTO v_doc FROM public.gobd_documents WHERE id = p_doc_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'GOBD_DOCUMENT_NOT_FOUND: %', p_doc_id; END IF;
  -- recálculo en vivo del hash: encode(extensions.digest(convert_to(payload_json::text, 'UTF8'), 'sha256'), 'hex')
  v_recomputed := encode(extensions.digest(convert_to(v_doc.payload_json::text, 'UTF8'), 'sha256'), 'hex');
  RETURN jsonb_build_object(
    'ok', true, 'doc_id', v_doc.id, 'doc_type', v_doc.doc_type, 'user_id', v_doc.user_id,
    'sha256_hash', v_doc.sha256_hash, 'recomputed_sha256', v_recomputed,
    'integrity_ok', v_recomputed = v_doc.sha256_hash,
    'verified_at', NOW()
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.verify_gobd_document_hash(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_gobd_document_hash(uuid) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 4) EXPORTACIÓN CONTABLE / FOTOGRAFÍA DE PROVISIONES (§ 249 HGB,
--    § 39a; 0 % IVA en participaciones y agio)
-- ------------------------------------------------------------

-- S1: redefinida desde supabase/migrations/20261201050000_r5_gobd_register_board_workflows.sql — solo se prefija extensions.digest(...) (pgcrypto en schema extensions)
CREATE OR REPLACE FUNCTION public.admin_transfer_share_credit(
  p_from_user_id uuid, p_to_user_id uuid, p_shares_count int, p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_from record; v_to record;
  v_voll int := 0; v_from_after int := 0; v_to_after int := 0;
  v_doc uuid; v_hash text; v_payload jsonb;
BEGIN
  PERFORM public.require_admin();
  IF p_from_user_id IS NULL OR p_to_user_id IS NULL OR p_from_user_id = p_to_user_id THEN
    RAISE EXCEPTION 'TRANSFER_SEC6_PARTIES_INVALID';
  END IF;
  IF p_shares_count IS NULL OR p_shares_count <= 0 THEN
    RAISE EXCEPTION 'SHARES_COUNT_POSITIVE_REQUIRED';
  END IF;
  SELECT * INTO v_from FROM public.profiles WHERE id = p_from_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TRANSFEROR_NOT_FOUND'; END IF;
  SELECT * INTO v_to FROM public.profiles WHERE id = p_to_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TRANSFEREE_NOT_FOUND'; END IF;
  IF v_from.membership_stage <> 'VERIFIED_MEMBER_15GENG' OR v_from.coop_membership_status <> 'ACTIVE_MEMBER' THEN
    RAISE EXCEPTION 'TRANSFEROR_NOT_VERIFIED_ACTIVE_MEMBER_SEC6';
  END IF;
  IF v_to.membership_stage <> 'VERIFIED_MEMBER_15GENG' OR v_to.coop_membership_status <> 'ACTIVE_MEMBER' THEN
    RAISE EXCEPTION 'TRANSFEREE_NOT_VERIFIED_ACTIVE_MEMBER_SEC6';
  END IF;
  -- cedente con >= p_shares_count participaciones ya pagadas
  SELECT GREATEST(0, COALESCE(SUM(shares_delta), 0))::int INTO v_voll
    FROM public.member_share_register WHERE user_id = p_from_user_id;
  IF v_voll < p_shares_count THEN
    RAISE EXCEPTION 'TRANSFER_SEC6_INSUFFICIENT_PAID_SHARES: % < %', v_voll, p_shares_count;
  END IF;
  -- comprobante GoBD inmutable (sin precio: cero mercado secundario)
  v_payload := jsonb_build_object(
    'doc', 'SHARE_TRANSFER_SEC6', 'from_user_id', p_from_user_id, 'to_user_id', p_to_user_id,
    'shares_count', p_shares_count, 'nominal_eur', 0, 'agio_eur', 0, 'price_eur', NULL,
    'secondary_market', false, 'note', COALESCE(p_note, ''), 'registered_by', auth.uid(), 'registered_at', NOW());
  v_hash := encode(extensions.digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');
  INSERT INTO public.gobd_documents (doc_type, user_id, sha256_hash, payload_json)
  VALUES ('SHARE_TRANSFER_SEC6', p_from_user_id, v_hash, v_payload) RETURNING id INTO v_doc;
  -- asientos simétricos (las cuotas pendientes del tramo activo del
  -- cedente quedan INTACTAS § 37 Abs. 5 Satzung: no se toca
  -- tranche_installments aquí)
  INSERT INTO public.member_share_register (user_id, shares_delta, nominal_eur, agio_eur, payment_source, gobd_document_id)
  VALUES (p_from_user_id, -p_shares_count, 0, 0, 'TRANSFER_SEC6', v_doc);
  INSERT INTO public.member_share_register (user_id, shares_delta, nominal_eur, agio_eur, payment_source, gobd_document_id)
  VALUES (p_to_user_id, p_shares_count, 0, 0, 'TRANSFER_SEC6', v_doc);
  INSERT INTO public.finanz_event_log (event_kind, user_id, nominal_eur, agio_kap_ruecklage_eur, vat_eur, related_gobd_document_id, metadata)
  VALUES ('SHARE_TRANSFER_SEC6', p_from_user_id, 0, 0, 0, v_doc,
          jsonb_build_object('to_user_id', p_to_user_id, 'shares_count', p_shares_count,
                             'note', COALESCE(p_note, ''), 'secondary_market', false, 'points_emitted', 0));
  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'share_transfer_sec6', p_from_user_id::text || '->' || p_to_user_id::text, NULL,
          jsonb_build_object('shares_count', p_shares_count, 'note', COALESCE(p_note, ''), 'gobd_document_id', v_doc));
  SELECT GREATEST(0, COALESCE(SUM(shares_delta), 0))::int INTO v_from_after FROM public.member_share_register WHERE user_id = p_from_user_id;
  SELECT GREATEST(0, COALESCE(SUM(shares_delta), 0))::int INTO v_to_after   FROM public.member_share_register WHERE user_id = p_to_user_id;
  RETURN jsonb_build_object(
    'ok', true, 'payment_source', 'TRANSFER_SEC6', 'from_user_id', p_from_user_id, 'to_user_id', p_to_user_id,
    'shares_count', p_shares_count, 'price_eur', NULL, 'secondary_market', false,
    'from_voll_after', v_from_after, 'to_voll_after', v_to_after,
    'gobd_document_id', v_doc, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_transfer_share_credit(uuid, uuid, int, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_transfer_share_credit(uuid, uuid, int, text) TO authenticated, service_role;

-- 5.2) Aviso de baja (§ 37 Abs. 5 Satzung): NOTICE_GIVEN. Si hay
--      tramos activos impagos, el vencimiento debe ser al cierre del
--      ejercicio (>= 1 año).

-- S1: redefinida desde supabase/migrations/20261201050000_r5_gobd_register_board_workflows.sql — solo se prefija extensions.digest(...) (pgcrypto en schema extensions)
CREATE OR REPLACE FUNCTION public.admin_register_member_termination(
  p_user_id uuid, p_notice_date date, p_effective_date date, p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_p record; v_has_unpaid boolean := false;
  v_min_effective date; v_doc uuid; v_hash text; v_payload jsonb;
BEGIN
  PERFORM public.require_admin();
  IF p_user_id IS NULL OR p_notice_date IS NULL OR p_effective_date IS NULL THEN
    RAISE EXCEPTION 'USER_NOTICE_EFFECTIVE_REQUIRED';
  END IF;
  IF p_effective_date < p_notice_date THEN
    RAISE EXCEPTION 'EFFECTIVE_BEFORE_NOTICE_DATE';
  END IF;
  SELECT * INTO v_p FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MEMBER_NOT_FOUND'; END IF;
  IF v_p.coop_membership_status NOT IN ('ACTIVE_MEMBER','NOTICE_GIVEN') THEN
    RAISE EXCEPTION 'MEMBERSHIP_STATUS_INVALID_FOR_NOTICE: %', v_p.coop_membership_status;
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM public.participation_tranches pt
    JOIN public.tranche_installments ti ON ti.tranche_id = pt.id
    WHERE pt.user_id = p_user_id AND pt.status <> 'PAID_IN_FULL'
      AND ti.status IN ('PENDING','SCHEDULED','FAILED')
  ) INTO v_has_unpaid;
  IF v_has_unpaid THEN
    -- vencimiento al cierre del ejercicio: >= 1 año desde el aviso
    v_min_effective := GREATEST((p_notice_date + interval '1 year')::date,
                                (date_trunc('year', p_notice_date) + interval '2 years')::date);
    IF p_effective_date < v_min_effective THEN
      RAISE EXCEPTION 'TERMINATION_EFFECTIVE_TOO_EARLY_37_ABS_5: tramos impagos → vencimiento al cierre del ejercicio (mínimo %)', v_min_effective;
    END IF;
  END IF;
  UPDATE public.profiles
  SET coop_membership_status = 'NOTICE_GIVEN',
      coop_notice_date = p_notice_date,
      coop_termination_effective_date = p_effective_date
  WHERE id = p_user_id;
  v_payload := jsonb_build_object(
    'doc', 'MEMBER_TERMINATION_NOTICE_37_ABS_5', 'user_id', p_user_id,
    'notice_date', p_notice_date, 'effective_date', p_effective_date,
    'has_unpaid_open_tranche', v_has_unpaid, 'note', COALESCE(p_note, ''),
    'registered_by', auth.uid(), 'registered_at', NOW());
  v_hash := encode(extensions.digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');
  INSERT INTO public.gobd_documents (doc_type, user_id, sha256_hash, payload_json)
  VALUES ('MEMBER_TERMINATION_NOTICE_37_ABS_5', p_user_id, v_hash, v_payload) RETURNING id INTO v_doc;
  INSERT INTO public.finanz_event_log (event_kind, user_id, vat_eur, related_gobd_document_id, metadata)
  VALUES ('MEMBER_TERMINATION_NOTICE_REGISTERED', p_user_id, 0, v_doc,
          jsonb_build_object('notice_date', p_notice_date, 'effective_date', p_effective_date,
                             'has_unpaid_open_tranche', v_has_unpaid, 'points_emitted', 0));
  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'member_termination_notice', p_user_id::text,
          jsonb_build_object('coop_membership_status', v_p.coop_membership_status),
          jsonb_build_object('coop_membership_status', 'NOTICE_GIVEN', 'notice_date', p_notice_date,
                             'effective_date', p_effective_date, 'gobd_document_id', v_doc));
  RETURN jsonb_build_object(
    'ok', true, 'user_id', p_user_id, 'coop_membership_status', 'NOTICE_GIVEN',
    'notice_date', p_notice_date, 'effective_date', p_effective_date,
    'has_unpaid_open_tranche', v_has_unpaid, 'gobd_document_id', v_doc, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_register_member_termination(uuid, date, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_register_member_termination(uuid, date, date, text) TO authenticated, service_role;

-- 5.3) Liquidación por baja con candado del 80 % (§ 37 Abs. 4a
--      Satzung): bloquea si (total_paid - socio) < pico * pct/100.

-- S1: redefinida desde supabase/migrations/20261201050000_r5_gobd_register_board_workflows.sql — solo se prefija extensions.digest(...) (pgcrypto en schema extensions)
CREATE OR REPLACE FUNCTION public.admin_settle_member_termination(
  p_user_id uuid, p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_p record;
  v_member_shares int := 0; v_member_nominal numeric(14,2) := 0;
  v_total numeric(14,2) := 0; v_peak numeric(14,2) := 0; v_peak_log numeric(14,2) := 0;
  v_pct numeric := COALESCE(public.get_rule_num('fgo_min_capital_retention_pct'), 80);
  v_doc uuid; v_hash text; v_payload jsonb;
BEGIN
  PERFORM public.require_admin();
  SELECT * INTO v_p FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MEMBER_NOT_FOUND'; END IF;
  IF v_p.coop_membership_status <> 'NOTICE_GIVEN' THEN
    RAISE EXCEPTION 'NOTICE_NOT_GIVEN: ejecute antes admin_register_member_termination';
  END IF;
  -- si quedan cuotas impagas, solo se liquida cuando el vencimiento ya es efectivo
  IF EXISTS (
    SELECT 1 FROM public.participation_tranches pt
    JOIN public.tranche_installments ti ON ti.tranche_id = pt.id
    WHERE pt.user_id = p_user_id AND pt.status <> 'PAID_IN_FULL'
      AND ti.status IN ('PENDING','SCHEDULED','FAILED')
  ) AND (v_p.coop_termination_effective_date IS NULL OR v_p.coop_termination_effective_date > CURRENT_DATE) THEN
    RAISE EXCEPTION 'TERMINATION_NOT_EFFECTIVE_YET_37_ABS_5: quedan cuotas impagas y el vencimiento aun no es efectivo';
  END IF;
  SELECT GREATEST(0, COALESCE(SUM(shares_delta), 0))::int INTO v_member_shares
    FROM public.member_share_register WHERE user_id = p_user_id;
  IF v_member_shares <= 0 THEN RAISE EXCEPTION 'NOTHING_TO_SETTLE'; END IF;
  v_member_nominal := v_member_shares * 0.01;
  -- capital social pagado total actual (nominal 0,01 €/acción, neto de cesiones/bajas)
  SELECT COALESCE(SUM(shares_delta), 0) * 0.01 INTO v_total FROM public.member_share_register;
  -- máximo histórico alcanzado (cumulativo del libro finanz, jamás decreciente)
  SELECT COALESCE(MAX(cum), 0) INTO v_peak_log
    FROM (
      SELECT SUM(nominal_eur) OVER (ORDER BY created_at, id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS cum
      FROM public.finanz_event_log
      WHERE nominal_eur <> 0
    ) w;
  v_peak := GREATEST(v_total, v_peak_log);
  -- CANDADO § 37 Abs. 4a Satzung
  IF (v_total - v_member_nominal) < v_peak * (v_pct / 100.0) THEN
    RAISE EXCEPTION 'MIN_CAPITAL_RETENTION_LOCK_37_ABS_4A: (total % - socio %) < % %% del pico histórico %',
      v_total, v_member_nominal, v_pct, v_peak;
  END IF;
  v_payload := jsonb_build_object(
    'doc', 'MEMBER_TERMINATION_SETTLEMENT_37_ABS_4A', 'user_id', p_user_id,
    'shares_settled', v_member_shares, 'nominal_eur_liquidated', v_member_nominal,
    'total_paid_before_eur', v_total, 'peak_paid_eur', v_peak, 'retention_pct', v_pct,
    'total_paid_after_eur', v_total - v_member_nominal,
    'note', COALESCE(p_note, ''), 'settled_by', auth.uid(), 'settled_at', NOW());
  v_hash := encode(extensions.digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');
  INSERT INTO public.gobd_documents (doc_type, user_id, sha256_hash, payload_json)
  VALUES ('MEMBER_TERMINATION_SETTLEMENT_37_ABS_4A', p_user_id, v_hash, v_payload) RETURNING id INTO v_doc;
  -- asiento de liquidación: baja total de las participaciones del socio
  INSERT INTO public.member_share_register (user_id, shares_delta, nominal_eur, agio_eur, payment_source, gobd_document_id)
  VALUES (p_user_id, -v_member_shares, 0, 0, 'TERMINATION_SETTLEMENT', v_doc);
  UPDATE public.profiles
  SET coop_membership_status = 'TERMINATED',
      coop_termination_effective_date = COALESCE(v_p.coop_termination_effective_date, CURRENT_DATE)
  WHERE id = p_user_id;
  INSERT INTO public.finanz_event_log (event_kind, user_id, nominal_eur, agio_kap_ruecklage_eur, vat_eur, related_gobd_document_id, metadata)
  VALUES ('MEMBER_TERMINATION_SETTLED', p_user_id, -v_member_nominal, 0, 0, v_doc,
          jsonb_build_object('shares_settled', v_member_shares, 'peak_paid_eur', v_peak,
                             'retention_pct', v_pct, 'points_emitted', 0));
  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'member_termination_settlement', p_user_id::text,
          jsonb_build_object('coop_membership_status', 'NOTICE_GIVEN'),
          jsonb_build_object('coop_membership_status', 'TERMINATED', 'shares_settled', v_member_shares,
                             'nominal_eur_liquidated', v_member_nominal, 'gobd_document_id', v_doc));
  RETURN jsonb_build_object(
    'ok', true, 'user_id', p_user_id, 'coop_membership_status', 'TERMINATED',
    'shares_settled', v_member_shares, 'nominal_eur_liquidated', v_member_nominal,
    'total_paid_before_eur', v_total, 'peak_paid_eur', v_peak, 'retention_pct', v_pct,
    'total_paid_after_eur', v_total - v_member_nominal, 'gobd_document_id', v_doc, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_settle_member_termination(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_settle_member_termination(uuid, text) TO authenticated, service_role;

-- 5.4) Publicación de cambios FGO con preaviso >= 28 días (§ 10 Abs. 3 FGO)

-- S1: redefinida desde supabase/migrations/20261201050000_r5_gobd_register_board_workflows.sql — solo se prefija extensions.digest(...) (pgcrypto en schema extensions)
CREATE OR REPLACE FUNCTION public.admin_publish_fgo_notice(
  p_title text, p_summary text, p_effective_at timestamptz, p_rule_updates jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_doc uuid; v_hash text; v_payload jsonb;
BEGIN
  PERFORM public.require_admin();
  IF p_title IS NULL OR btrim(p_title) = '' THEN RAISE EXCEPTION 'TITLE_REQUIRED'; END IF;
  -- § 10 Abs. 3 FGO: preaviso de 4 semanas antes de la entrada en vigor
  IF p_effective_at IS NULL OR p_effective_at < NOW() + INTERVAL '28 days' THEN
    RAISE EXCEPTION 'FGO_NOTICE_MIN_28_DAYS_10_ABS_3_FGO: p_effective_at debe ser >= NOW() + INTERVAL ''28 days''';
  END IF;
  v_payload := jsonb_build_object(
    'doc', 'FGO_CHANGE_NOTICE', 'title', btrim(p_title), 'summary', COALESCE(p_summary, ''),
    'effective_at', p_effective_at, 'rule_updates', COALESCE(p_rule_updates, '{}'::jsonb),
    'published_by', auth.uid(), 'published_at', NOW());
  v_hash := encode(extensions.digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');
  INSERT INTO public.gobd_documents (doc_type, user_id, sha256_hash, payload_json)
  VALUES ('FGO_CHANGE_NOTICE', auth.uid(), v_hash, v_payload) RETURNING id INTO v_doc;
  INSERT INTO public.finanz_event_log (event_kind, user_id, vat_eur, related_gobd_document_id, metadata)
  VALUES ('FGO_CHANGE_NOTICE_PUBLISHED', auth.uid(), 0, v_doc,
          jsonb_build_object('title', btrim(p_title), 'effective_at', p_effective_at,
                             'rule_updates', COALESCE(p_rule_updates, '{}'::jsonb), 'points_emitted', 0));
  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'fgo_change_notice', v_doc::text, NULL,
          jsonb_build_object('title', btrim(p_title), 'summary', COALESCE(p_summary, ''),
                             'effective_at', p_effective_at, 'rule_updates', COALESCE(p_rule_updates, '{}'::jsonb)));
  RETURN jsonb_build_object(
    'ok', true, 'doc_type', 'FGO_CHANGE_NOTICE', 'gobd_document_id', v_doc,
    'title', btrim(p_title), 'effective_at', p_effective_at,
    'days_until_effective', GREATEST(0, CEIL(EXTRACT(EPOCH FROM (p_effective_at - NOW())) / 86400))::int,
    'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_publish_fgo_notice(text, text, timestamptz, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_publish_fgo_notice(text, text, timestamptz, jsonb) TO authenticated, service_role;
