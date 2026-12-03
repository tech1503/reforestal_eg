-- ============================================================
-- 20261201100000_c4_secondary_rpcs_and_final_fgo_cut.sql
-- C4 — Corte final FGO de RPCs secundarios (Pionero, Co-Creación,
-- Trueque, SuperAdmin) y barrido global 0 legacy.
--
-- PROHIBIDO TOCAR: ic_ledger, user_xp, support_levels, subscriptions,
-- impact_credits. Toda recompensa P vive SOLO en p_lots/p_ledger_events
-- (internal_issue_p_lot / internal_spend_p_priority / myzel_distribute_activity,
-- 0 multiplicador sobre P) y todo XP en profiles.xp (internal_award_pillar_xp).
--
-- Verificación: certify_field_pioneer ya NO toca legacy (C3: myzel_total_xp
-- lee profiles.xp); no se redefine aquí.
--
-- Idempotente, sin BOM, sin BEGIN/COMMIT, sin DROP TABLE.
-- ============================================================

-- ------------------------------------------------------------
-- 1) emit_ic — reescrito sobre p_lots (0 ic_ledger / 0 impact_credits).
--    Misma firma; idempotencia y escudo fiscal anual leídos de
--    p_ledger_events (metadata tax_origin / idempotency_key).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.emit_ic(
    p_user_id UUID,
    p_amount INTEGER,
    p_source TEXT DEFAULT 'contribution',
    p_metadata JSONB DEFAULT '{}'::JSONB,
    p_idempotency_key TEXT DEFAULT NULL,
    p_tax_origin TEXT DEFAULT 'SELF_REBATE'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
    v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
    v_role TEXT := COALESCE(auth.role(), '');
    v_year_total bigint := 0;
    v_cap bigint;
    v_res jsonb;
    v_lot uuid;
BEGIN
    IF p_user_id IS NULL THEN RAISE EXCEPTION 'USER_ID_REQUIRED'; END IF;
    IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'INVALID_AMOUNT: %', p_amount; END IF;
    IF p_source IS NULL OR btrim(p_source) = '' THEN RAISE EXCEPTION 'SOURCE_REQUIRED'; END IF;
    IF p_tax_origin NOT IN ('SELF_REBATE', 'NETWORK_BOUNTY') THEN RAISE EXCEPTION 'INVALID_TAX_ORIGIN: %', p_tax_origin; END IF;
    IF v_role <> 'service_role' AND auth.uid() IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
    IF v_role <> 'service_role' AND auth.uid() <> p_user_id AND NOT public.is_admin_safe() THEN
        RAISE EXCEPTION 'FORBIDDEN: cannot emit IC to another user';
    END IF;

    -- Escudo fiscal anual NETWORK_BOUNTY leído de p_ledger_events (0 ic_ledger)
    IF p_tax_origin = 'NETWORK_BOUNTY' THEN
        v_cap := ROUND(COALESCE(public.get_rule_num('yearly_network_bounty_eur_cap'), 255)
                       * COALESCE(public.get_rule_num('points_per_dm2'), 100)
                       * COALESCE(public.get_rule_num('dm2_per_m2'), 100))::bigint * v_mpp;
        SELECT COALESCE(SUM(delta_micro_p), 0) INTO v_year_total
        FROM public.p_ledger_events
        WHERE user_id = p_user_id
          AND event_type = 'ISSUE'
          AND metadata->>'tax_origin' = 'NETWORK_BOUNTY'
          AND created_at >= date_trunc('year', now())
          AND created_at < date_trunc('year', now()) + interval '1 year';
        IF v_year_total + p_amount::bigint * v_mpp > v_cap THEN
            RAISE EXCEPTION 'NETWORK_BOUNTY_CAP_EXCEEDED: % + % > %', v_year_total, p_amount::bigint * v_mpp, v_cap;
        END IF;
    END IF;

    -- Idempotencia sobre p_ledger_events (0 tablas legacy)
    IF p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> '' THEN
        IF EXISTS (
            SELECT 1 FROM public.p_ledger_events
            WHERE user_id = p_user_id AND event_type = 'ISSUE'
              AND metadata->>'idempotency_key' = btrim(p_idempotency_key)
        ) THEN
            RETURN jsonb_build_object('status', 'duplicate', 'idempotency_key', p_idempotency_key, 'points_emitted', 0);
        END IF;
    END IF;

    -- Emisión FGO: lote P en p_lots + evento ISSUE en p_ledger_events (0 multiplicador)
    SELECT public.internal_issue_p_lot(p_user_id, p_amount::bigint * v_mpp, upper(btrim(p_source)), NULL, true) INTO v_res;
    v_lot := (v_res->>'lot_id')::uuid;
    UPDATE public.p_ledger_events
       SET metadata = metadata || jsonb_build_object(
             'idempotency_key', p_idempotency_key,
             'tax_origin', p_tax_origin,
             'extra', COALESCE(p_metadata, '{}'::jsonb))
     WHERE lot_id = v_lot AND event_type = 'ISSUE';

    RETURN jsonb_build_object('ok', true, 'lot_id', v_lot, 'points', p_amount,
                              'micro_p', p_amount::bigint * v_mpp, 'source', p_source);
END $function$;
REVOKE EXECUTE ON FUNCTION public.emit_ic(UUID, INTEGER, TEXT, JSONB, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.emit_ic(UUID, INTEGER, TEXT, JSONB, TEXT, TEXT) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 2) internal_lifo_deduct — delegación FGO a internal_spend_p_priority
--    (gasto con prioridad UNMATURED LIFO → STAGE_B FIFO → STAGE_A FIFO
--    sobre p_lots; 0 ic_ledger, 0 ic_ledger_lifo_allocations).
--    Firma conservada (uuid, integer, text, jsonb) para todos los
--    llamadores activos (purchase_trueque_item, buy_serendipity_ticket,
--    donate_to_sponsor_pool, wallet_lifo_deduct, crons).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.internal_lifo_deduct(
  p_user_id uuid, p_amount integer, p_source text DEFAULT 'lifo_digital_spend', p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  v_ref uuid;
  v_res jsonb;
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'USER_REQUIRED'; END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'AMOUNT_MUST_BE_POSITIVE'; END IF;
  v_ref := CASE WHEN COALESCE(p_metadata->>'ref_id', '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                THEN (p_metadata->>'ref_id')::uuid ELSE NULL END;
  SELECT public.internal_spend_p_priority(p_user_id, p_amount::bigint * v_mpp, COALESCE(p_source, 'lifo_digital_spend'), v_ref) INTO v_res;
  RETURN jsonb_build_object('ok', true, 'amount', p_amount,
                            'spent_micro_p', COALESCE((v_res->>'spent_micro_p')::bigint, 0),
                            'context', COALESCE(p_source, 'lifo_digital_spend'));
END $$;
REVOKE EXECUTE ON FUNCTION public.internal_lifo_deduct(uuid, integer, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_lifo_deduct(uuid, integer, text, jsonb) TO service_role;

-- ------------------------------------------------------------
-- 3) Lecturas de nivel/grado/suscripción redirigidas a FGO:
--    myzel_pillar_level → profiles.xp (XP global, 0 user_xp)
--    myzel_open_grades  → solo desbloqueos de grados activos (0 subscriptions)
--    has_active_subscription → coop_membership_status (0 subscriptions)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.myzel_pillar_level(p_user_id uuid, p_pillar text)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((
    SELECT t.level FROM public.xp_level_thresholds t
    WHERE t.xp_required <= COALESCE(p.xp, 0)
    ORDER BY t.xp_required DESC LIMIT 1
  ), 1)
  FROM public.profiles p WHERE p.id = p_user_id;
$$;
REVOKE EXECUTE ON FUNCTION public.myzel_pillar_level(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.myzel_pillar_level(uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.myzel_open_grades(p_user_id uuid)
RETURNS integer LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN GREATEST(1, COALESCE((
    SELECT MAX(grade) FROM public.myzel_grade_unlocks
    WHERE user_id = p_user_id AND status = 'ACTIVE' AND expires_at > NOW()
  ), 1));
END $$;
REVOKE EXECUTE ON FUNCTION public.myzel_open_grades(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.myzel_open_grades(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.has_active_subscription(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(coop_membership_status = 'ACTIVE_MEMBER', false) FROM public.profiles WHERE id = p_user_id;
$$;
REVOKE EXECUTE ON FUNCTION public.has_active_subscription(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_active_subscription(uuid) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 4) admin_award_cocreation_bonus — bono de Co-Creación 100 % FGO:
--    P solo en p_lots (internal_issue_p_lot), pulso 50 P vía
--    myzel_distribute_activity(actor, mission, micro-P) 3 args,
--    XP en profiles.xp vía internal_award_pillar_xp.
--    (La versión anterior escribía ic_ledger + user_xp y llamaba a
--    myzel_distribute_activity con 5 args → rota desde C3.)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_award_cocreation_bonus(
  p_response_id uuid, p_bonus_points int, p_admin_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid;
  v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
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

  -- 50–100 P como lote FGO (0 ic_ledger, 0 multiplicador sobre P)
  PERFORM public.internal_issue_p_lot(v_uid, p_bonus_points::bigint * v_mpp, 'COCREATION_BONUS', p_response_id, true);
  -- Pulso micelial 50 P (50/50 actor/micelio) vía firma C3 de 3 argumentos
  PERFORM public.myzel_distribute_activity(v_uid, p_response_id, 50::bigint * v_mpp);
  -- 50 XP en profiles.xp (0 user_xp)
  PERFORM public.internal_award_pillar_xp(v_uid, 'community', 50, 'cocreation_bonus', 'cocreate-xp-' || p_response_id::text);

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

-- ------------------------------------------------------------
-- 5) admin_grant_user_mission — COMPLETE_AND_REWARD acredita P en
--    p_lots vía emit_ic (ya FGO en §1) + XP en profiles.xp desde
--    xp_rewards de la misión (el trigger de C3 ya no otorga XP).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_grant_user_mission(
  p_target_user_id uuid,
  p_mission_id uuid,
  p_mode text
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_mode text := upper(btrim(COALESCE(p_mode, '')));
  v_m record;
  v_referrer uuid;
  v_reward int;
  v_xp int := 0;
  v_k text;
  v_key text := 'adminmission:' || p_target_user_id::text || ':' || p_mission_id::text || ':' || gen_random_uuid()::text;
  v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
BEGIN
  PERFORM public.require_admin();
  IF p_target_user_id IS NULL OR p_mission_id IS NULL THEN RAISE EXCEPTION 'USER_AND_MISSION_REQUIRED'; END IF;
  IF v_mode NOT IN ('UNLOCK', 'COMPLETE_AND_REWARD') THEN RAISE EXCEPTION 'INVALID_MODE: %', v_mode; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_target_user_id) THEN RAISE EXCEPTION 'USER_NOT_FOUND'; END IF;

  SELECT * INTO v_m FROM public.genesis_missions WHERE id = p_mission_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'MISSION_NOT_FOUND'; END IF;

  IF v_mode = 'UNLOCK' THEN
    INSERT INTO public.mission_unlock_log (user_id, mission_id, method, paid_points)
    VALUES (p_target_user_id, p_mission_id, 'FREE', 0)
    ON CONFLICT DO NOTHING;
  ELSE
    v_reward := COALESCE(v_m.impact_credit_reward, 0)::int;
    IF v_m.xp_rewards IS NOT NULL AND jsonb_typeof(v_m.xp_rewards) = 'object' THEN
      FOR v_k IN SELECT jsonb_object_keys(v_m.xp_rewards) LOOP
        v_xp := v_xp + COALESCE((v_m.xp_rewards ->> v_k)::int, 0);
      END LOOP;
    END IF;
    INSERT INTO public.user_quest_responses (user_id, mission_id, response_data, is_correct, credits_awarded, review_status, earned_reputation)
    VALUES (p_target_user_id, p_mission_id, jsonb_build_object('admin_granted', true, 'by', auth.uid()), true,
            v_reward, 'auto_approved', COALESCE(v_m.reputation_reward, 0))
    ON CONFLICT DO NOTHING;

    IF v_reward > 0 THEN
      -- P en lote FGO (emit_ic reescrito en §1 → p_lots/p_ledger_events)
      PERFORM public.emit_ic(p_target_user_id, v_reward, 'mission',
        jsonb_build_object('mission_id', p_mission_id, 'title', v_m.title, 'via', 'admin_grant_user_mission'),
        v_key, 'SELF_REBATE');
      SELECT referrer_id INTO v_referrer FROM public.profiles WHERE id = p_target_user_id;
      IF v_referrer IS NOT NULL AND COALESCE(v_m.referrer_reward, 0) > 0 THEN
        PERFORM public.internal_issue_p_lot(v_referrer, COALESCE(v_m.referrer_reward, 0)::bigint * v_mpp, 'MISSION_REFERRER_REWARD', p_mission_id, true);
      END IF;
    END IF;
    IF v_xp > 0 THEN
      PERFORM public.internal_award_pillar_xp(p_target_user_id, 'community', v_xp, 'admin_mission', v_key || '-xp');
    END IF;
  END IF;

  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'user_mission', p_target_user_id::text || ':' || p_mission_id::text, NULL,
          jsonb_build_object('mode', v_mode, 'mission_title', v_m.title, 'reward', v_reward, 'xp', v_xp, 'at', NOW()));

  RETURN jsonb_build_object('ok', true, 'user_id', p_target_user_id, 'mission_id', p_mission_id, 'mode', v_mode, 'reward', v_reward, 'xp', v_xp);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_grant_user_mission(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_grant_user_mission(uuid, uuid, text) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 6) admin_manage_user_subscription — 0 lecturas/escrituras en
--    `subscriptions`: ACTIVATE/DEACTIVATE actúan sobre el estado
--    cooperativo real del socio (profiles.coop_membership_status).
--    El plan (p_plan_code) queda solo como etiqueta auditada.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_manage_user_subscription(
  p_target_user_id uuid,
  p_action text,
  p_plan_code text DEFAULT NULL,
  p_reason text DEFAULT ''
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_action text := upper(btrim(COALESCE(p_action, '')));
  v_plan_code text := lower(btrim(COALESCE(p_plan_code, '')));
  v_old text;
BEGIN
  PERFORM public.require_admin();
  IF p_target_user_id IS NULL THEN RAISE EXCEPTION 'TARGET_USER_ID_REQUIRED'; END IF;
  IF v_action NOT IN ('ACTIVATE', 'DEACTIVATE') THEN RAISE EXCEPTION 'INVALID_ACTION: %', v_action; END IF;
  IF v_action = 'ACTIVATE' AND v_plan_code <> '' AND v_plan_code NOT IN ('explorador', 'guardian', 'campeon', 'paladin') THEN
    RAISE EXCEPTION 'INVALID_PLAN_CODE: explorador|guardian|campeon|paladin';
  END IF;
  SELECT coop_membership_status INTO v_old FROM public.profiles WHERE id = p_target_user_id;
  IF v_old IS NULL THEN RAISE EXCEPTION 'USER_NOT_FOUND'; END IF;

  PERFORM set_config('app.bypass_profile_guard', 'on', true);
  IF v_action = 'ACTIVATE' THEN
    UPDATE public.profiles SET coop_membership_status = 'ACTIVE_MEMBER', last_active_at = NOW(), updated_at = NOW()
    WHERE id = p_target_user_id;
  ELSE
    UPDATE public.profiles SET coop_membership_status = 'NOTICE_GIVEN', last_active_at = NOW(), updated_at = NOW()
    WHERE id = p_target_user_id;
  END IF;
  PERFORM set_config('app.bypass_profile_guard', 'off', true);

  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'coop_membership', p_target_user_id::text,
          jsonb_build_object('coop_membership_status', v_old),
          jsonb_build_object('action', v_action, 'plan_code', NULLIF(v_plan_code, ''),
                             'coop_membership_status', CASE WHEN v_action = 'ACTIVATE' THEN 'ACTIVE_MEMBER' ELSE 'NOTICE_GIVEN' END,
                             'reason', COALESCE(p_reason, ''), 'at', NOW()));

  RETURN jsonb_build_object('ok', true, 'user_id', p_target_user_id, 'action', v_action,
                            'plan_code', NULLIF(v_plan_code, ''),
                            'coop_membership_status', CASE WHEN v_action = 'ACTIVATE' THEN 'ACTIVE_MEMBER' ELSE 'NOTICE_GIVEN' END);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_manage_user_subscription(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_manage_user_subscription(uuid, text, text, text) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 7) GRANT SELECT + RLS (own o admin) sin 403 para la ficha 360° FGO
--    del SuperAdmin: member_share_register y participation_tranches.
-- ------------------------------------------------------------
ALTER TABLE public.member_share_register ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.participation_tranches ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.member_share_register TO authenticated;
GRANT SELECT ON public.participation_tranches TO authenticated;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='member_share_register' AND policyname='msr_select_own_or_admin') THEN
    EXECUTE 'CREATE POLICY "msr_select_own_or_admin" ON public.member_share_register FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin_safe())';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='participation_tranches' AND policyname='pt_select_own_or_admin') THEN
    EXECUTE 'CREATE POLICY "pt_select_own_or_admin" ON public.participation_tranches FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin_safe())';
  END IF;
END $$;
