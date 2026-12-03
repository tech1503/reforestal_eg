-- ============================================================
-- 20261201090000_c3_missions_5050_fgo_and_cut_user_xp.sql
-- FASE C3 (sobre feat/fgo-restructure) — CORTE DEFINITIVO DEL MOTOR
--   LEGACY DE PUNTOS/XP: misiones, check-in semanal y buy-in operan
--   100 % sobre p_lots + profiles.xp + unlock-slots.
--
--   · submit_mission_response: presupuesto total B (Micro-P) vía
--     myzel_distribute_activity(uuid, uuid, bigint) — 50 % actor en
--     lote UNMATURED 30 d sin multiplicador, hasta 46,875 % BFS
--     grados 1-4 según D_Myzel, resto exacto a community_pool_ledger.
--     XP = ROUND(base_xp * F_eff) a profiles.xp (0 P por nivel),
--     last_qualified_activity_at = NOW() y progreso de tareas en
--     user_unlock_slots ACTIVE.
--   · unlock_mission_lifo_buyin: consume lotes reales de p_lots en
--     orden de protección FGO (UNMATURED LIFO → MATURED_STAGE_B FIFO
--     → MATURED_STAGE_A FIFO) vía internal_spend_p_priority (eventos
--     en p_ledger_events).
--   · submit_weekly_field_checkin: mismo reparto 50/50 (10 P de
--     presupuesto) + XP × F_eff.
--   · contribute_p_to_welcome_pool: aporte anónimo a la caja de
--     bienvenida (solo XP, aviso informativo anual 256 € vía
--     eur_tax_value de p_ledger_events).
--   · internal_award_pillar_xp y myzel_total_xp redefinidos sobre
--     profiles.xp (XP global único; el trigger de respuestas ya no
--     otorga XP aparte).
--
-- Reglas: idempotente (IF NOT EXISTS / OR REPLACE / guards en
--   pg_policies / ON CONFLICT), sin BOM, sin transacciones explícitas
--   (el runner envuelve la migración), cero borrado de tablas.
--   Intocables: resolve_qr_code, generate-wallet-pass, rutas QR
--   https://www.reforest.al.
-- ============================================================

-- ------------------------------------------------------------
-- 1) Motor XP: profiles.xp global (0 P por subir de nivel).
--    Misma firma que R4; el log de idempotencia (xp_award_log)
--    se conserva, pero el saldo vive SOLO en profiles.xp.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.internal_award_pillar_xp(
    p_user_id uuid,
    p_pillar text,
    p_amount integer,
    p_source text,
    p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $xp$
DECLARE
    v_idem_id uuid;
    v_old_xp integer;
    v_new_xp integer;
    v_old_level integer;
    v_new_level integer;
BEGIN
    IF p_user_id IS NULL THEN RAISE EXCEPTION 'USER_REQUIRED'; END IF;
    IF p_pillar IS NULL OR p_pillar NOT IN ('environment','data','community') THEN RAISE EXCEPTION 'INVALID_PILLAR'; END IF;
    IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'INVALID_AMOUNT'; END IF;
    IF p_idempotency_key IS NULL OR btrim(p_idempotency_key) = '' THEN RAISE EXCEPTION 'IDEMPOTENCY_KEY_REQUIRED'; END IF;

    INSERT INTO public.xp_award_log (user_id, pillar, amount, source, idempotency_key)
    VALUES (p_user_id, p_pillar, p_amount, COALESCE(NULLIF(btrim(p_source),''),'internal'), p_idempotency_key)
    ON CONFLICT (user_id, idempotency_key) DO NOTHING
    RETURNING id INTO v_idem_id;

    IF v_idem_id IS NULL THEN
        RETURN jsonb_build_object('status','duplicate','idempotency_key',p_idempotency_key,'points_emitted',0);
    END IF;

    SELECT COALESCE(xp, 0) INTO v_old_xp FROM public.profiles WHERE id = p_user_id;
    UPDATE public.profiles SET xp = COALESCE(xp, 0) + p_amount, updated_at = NOW() WHERE id = p_user_id;
    v_new_xp := COALESCE(v_old_xp, 0) + p_amount;

    SELECT COALESCE((SELECT level FROM public.xp_level_thresholds WHERE xp_required <= v_old_xp ORDER BY xp_required DESC LIMIT 1),1)
    INTO v_old_level;
    SELECT COALESCE((SELECT level FROM public.xp_level_thresholds WHERE xp_required <= v_new_xp ORDER BY xp_required DESC LIMIT 1),1)
    INTO v_new_level;

    -- LÍNEA ROJA FGO: subir de nivel otorga 0 P (jamás lotes ni caja).
    RETURN jsonb_build_object(
        'status','ok',
        'pillar',p_pillar,
        'amount',p_amount,
        'total_xp',v_new_xp,
        'level',v_new_level,
        'level_up', v_new_level > v_old_level,
        'level_up_bonus_points', 0,
        'points_emitted', 0
    );
END;
$xp$;
REVOKE ALL ON FUNCTION public.internal_award_pillar_xp(uuid,text,integer,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_award_pillar_xp(uuid,text,integer,text,text) TO service_role;

-- XP total leído de profiles.xp (única fuente)
CREATE OR REPLACE FUNCTION public.myzel_total_xp(p_user_id uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(xp, 0)::integer FROM public.profiles WHERE id = p_user_id;
$$;
REVOKE EXECUTE ON FUNCTION public.myzel_total_xp(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.myzel_total_xp(uuid) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 2) myzel_distribute_activity(uuid, uuid, bigint): firma exacta
--    FGO. Igual que S3 (con d_myzel_applied) pero p_mission_id puede
--    ser NULL (check-ins): se usa uuid nil como referencia interna.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.myzel_distribute_activity(
  p_actor_id uuid, p_mission_id uuid, p_budget_micro_p bigint
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_splits jsonb := COALESCE(public.get_rule_json('fgo_myzel_splits'),
    '{"actor":0.5,"g1":0.25,"g2":0.125,"g3":0.0625,"g4":0.03125,"pool_min":0.03125}'::jsonb);
  v_ref uuid := COALESCE(p_mission_id, '00000000-0000-0000-0000-000000000000'::uuid);
  v_b bigint; v_actor bigint; v_pool bigint; v_sum bigint := 0;
  v_share numeric; v_d numeric; v_raw bigint; v_p bigint; v_n int;
  r record; d int;
  v_lot jsonb;
  v_credits jsonb := '[]'::jsonb;
BEGIN
  IF p_actor_id IS NULL OR p_budget_micro_p IS NULL OR p_budget_micro_p <= 0 THEN
    RAISE EXCEPTION 'ACTOR_MISSION_BUDGET_REQUIRED';
  END IF;
  v_b := p_budget_micro_p;
  -- BFS no dirigido sobre aristas ACTIVE, profundidad <= 4, sin duplicados (d=0 excluido)
  CREATE TEMP TABLE IF NOT EXISTS _c3_myzel_reach (peer_id uuid PRIMARY KEY, depth int NOT NULL) ON COMMIT DROP;
  DELETE FROM _c3_myzel_reach;
  INSERT INTO _c3_myzel_reach (peer_id, depth)
  WITH RECURSIVE edges AS (
    SELECT user_low_id AS a, user_high_id AS b FROM public.mycelium_edges WHERE status = 'ACTIVE'
    UNION
    SELECT user_high_id AS a, user_low_id AS b FROM public.mycelium_edges WHERE status = 'ACTIVE'
  ),
  reach(peer_id, depth, path) AS (
    SELECT e.b, 1, ARRAY[p_actor_id, e.b] FROM edges e WHERE e.a = p_actor_id
    UNION ALL
    SELECT e.b, r.depth + 1, r.path || e.b FROM reach r JOIN edges e ON e.a = r.peer_id
    WHERE r.depth < 4 AND NOT (e.b = ANY(r.path))
  )
  SELECT DISTINCT ON (peer_id) peer_id, depth FROM reach ORDER BY peer_id, depth ASC;
  -- Actor 50 %: lote UNMATURED 30 d, sin multiplicador
  v_actor := FLOOR(v_b * (v_splits ->> 'actor')::numeric)::bigint;
  IF v_actor > 0 THEN
    PERFORM public.internal_issue_p_lot(p_actor_id, v_actor, 'MYZEL_ACTIVITY', v_ref, true);
  END IF;
  -- Grados 1..4: estrato d recibe split_d, repartido entre sus miembros × D_Myzel(v)
  FOR d IN 1..4 LOOP
    v_share := COALESCE((v_splits ->> ('g' || d::text))::numeric, 0);
    IF v_share <= 0 THEN CONTINUE; END IF;
    SELECT COUNT(*)::int INTO v_n FROM _c3_myzel_reach WHERE depth = d;
    IF v_n = 0 THEN CONTINUE; END IF;
    FOR r IN SELECT peer_id FROM _c3_myzel_reach WHERE depth = d LOOP
      IF COALESCE((SELECT unlocked_myzel_degree FROM public.profiles WHERE id = r.peer_id), 1) < d THEN
        CONTINUE; -- grado bloqueado: su parte cae al pool vía el resto exacto
      END IF;
      v_d := public.get_myzel_permeability(r.peer_id);
      v_raw := FLOOR(v_b * v_share * v_d / v_n)::bigint;
      IF v_raw < 1 THEN v_p := 0; ELSE v_p := v_raw; END IF;
      IF v_p > 0 THEN
        v_lot := public.internal_issue_p_lot(r.peer_id, v_p, 'MYZEL_ACTIVITY', v_ref, true);
        UPDATE public.p_lots SET d_myzel_applied = v_d WHERE id = (v_lot ->> 'lot_id')::uuid;
        v_sum := v_sum + v_p;
        v_credits := v_credits || jsonb_build_object('user_id', r.peer_id, 'degree', d,
                                                       'micro_p', v_p, 'd_myzel', v_d);
      END IF;
    END LOOP;
  END LOOP;
  -- Resto exacto al pool: P_Actor + sum(p_v) + P_Pool = B (>= 3,125 % * B)
  v_pool := v_b - v_actor - v_sum;
  IF v_pool < FLOOR(v_b * COALESCE((v_splits ->> 'pool_min')::numeric, 0.03125))::bigint THEN
    RAISE EXCEPTION 'POOL_INVARIANT: resto % < minimo 3,125%% de %', v_pool, v_b;
  END IF;
  INSERT INTO public.community_pool_ledger (delta_micro_p, reason, ref_id)
  VALUES (v_pool, 'MYZEL_STRUCTURAL_REST', v_ref);
  RETURN jsonb_build_object('ok', true, 'actor_id', p_actor_id, 'mission_id', v_ref,
    'budget_micro_p', v_b, 'actor_micro_p', v_actor, 'network_micro_p', v_sum,
    'pool_micro_p', v_pool, 'conservation_ok', (v_actor + v_sum + v_pool = v_b),
    'credits', v_credits, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.myzel_distribute_activity(uuid, uuid, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.myzel_distribute_activity(uuid, uuid, bigint) TO service_role;

-- ------------------------------------------------------------
-- 3) Progreso de tareas en slots ACTIVE (motor de misiones)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.internal_mark_unlock_slots_progress(p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_n int := 0;
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'USER_REQUIRED'; END IF;
  UPDATE public.user_unlock_slots
     SET tasks_done = true, updated_at = NOW()
   WHERE user_id = p_user_id AND state = 'ACTIVE' AND tasks_done = false;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'slots_marked', v_n);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.internal_mark_unlock_slots_progress(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_mark_unlock_slots_progress(uuid) TO service_role;

-- ------------------------------------------------------------
-- 4) submit_mission_response — misiones 50/50 FGO (firma igual).
--    El trigger trg_xp_on_mission_response queda en no-op (apartado 8):
--    la XP se acredita aquí con F_eff sobre profiles.xp.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_mission_response(
    p_mission_id uuid,
    p_responses jsonb,
    p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $mission$
DECLARE
    v_uid uuid := auth.uid();
    v_mission record;
    v_steps jsonb;
    v_n_steps integer;
    v_idx integer;
    v_step jsonb;
    v_stype text;
    v_ui text;
    v_answer jsonb;
    v_required boolean;
    v_base_reward numeric;
    v_penalty numeric := 0;
    v_step_penalty numeric;
    v_wrong integer := 0;
    v_needs_review boolean := false;
    v_normalized jsonb := '{}'::jsonb;
    v_reward_numeric numeric;
    v_reward_int integer;
    v_review_status text;
    v_reputation numeric;
    v_idem_key text;
    v_existing record;
    v_attempt integer;
    v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
    v_budget_micro bigint := 0;
    v_dist jsonb;
    v_f numeric := 1;
    v_base_xp integer := 0;
    v_xp integer := 0;
    v_k text;
    v_answer_text text;
    v_correct_text text;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
    IF p_responses IS NULL OR jsonb_typeof(p_responses) <> 'object' THEN
        RAISE EXCEPTION 'INVALID_RESPONSES: expected a JSON object keyed by step index';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext(v_uid::text || ':' || p_mission_id::text));

    SELECT * INTO v_mission FROM public.genesis_missions WHERE id = p_mission_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'MISSION_NOT_FOUND'; END IF;
    IF COALESCE(v_mission.status, 'inactive') <> 'active' THEN RAISE EXCEPTION 'MISSION_NOT_ACTIVE'; END IF;
    IF v_mission.start_date IS NOT NULL AND now() < v_mission.start_date THEN RAISE EXCEPTION 'MISSION_NOT_STARTED'; END IF;
    IF v_mission.end_date IS NOT NULL AND now() > v_mission.end_date THEN RAISE EXCEPTION 'MISSION_EXPIRED'; END IF;

    SELECT r.id, r.review_status, r.credits_awarded INTO v_existing
    FROM public.user_quest_responses r
    WHERE r.user_id = v_uid AND r.mission_id = p_mission_id
      AND r.review_status IN ('auto_approved', 'approved', 'pending')
    ORDER BY r.created_at DESC LIMIT 1;
    IF FOUND THEN
        RETURN jsonb_build_object('status', 'duplicate', 'mission_id', p_mission_id,
            'review_status', v_existing.review_status, 'credits_awarded', COALESCE(v_existing.credits_awarded, 0));
    END IF;

    v_steps := CASE WHEN jsonb_typeof(v_mission.steps) = 'array' THEN v_mission.steps ELSE '[]'::jsonb END;
    v_n_steps := jsonb_array_length(v_steps);
    v_base_reward := COALESCE(v_mission.impact_credit_reward, 0);

    FOR v_idx IN 0..(GREATEST(v_n_steps, 1) - 1) LOOP
        EXIT WHEN v_idx >= v_n_steps;
        v_step := v_steps -> v_idx;
        v_stype := lower(COALESCE(v_step ->> 'type', 'question'));
        IF v_stype = 'content' THEN CONTINUE; END IF;
        v_ui := lower(COALESCE(v_step ->> 'ui_type', ''));
        v_required := COALESCE((v_step ->> 'is_required')::boolean, false);
        v_answer := p_responses -> (v_idx::text);
        IF v_answer IS NOT NULL AND jsonb_typeof(v_answer) = 'null' THEN v_answer := NULL; END IF;
        v_answer_text := CASE WHEN v_answer IS NULL THEN '' ELSE trim(both '"' from v_answer::text) END;

        IF v_required THEN
            IF v_ui = 'multiple_choice' AND (v_answer IS NULL OR jsonb_array_length(v_answer) = 0) THEN
                RAISE EXCEPTION 'MISSING_ANSWER: step %', v_idx;
            END IF;
            IF v_ui IN ('single_choice', 'star_barometer', 'scale_5') AND v_answer_text = '' THEN
                RAISE EXCEPTION 'MISSING_ANSWER: step %', v_idx;
            END IF;
            IF v_ui IN ('percent_regulator', 'circular_slider') THEN
                IF v_answer IS NULL OR jsonb_typeof(v_answer) <> 'object'
                   OR (SELECT COALESCE(SUM((e.value)::numeric), 0) FROM jsonb_each(v_answer) e) <> 100 THEN
                    RAISE EXCEPTION 'REGULATOR_NOT_100: step %', v_idx;
                END IF;
            END IF;
            IF v_ui = 'two_phase_text' THEN
                IF v_answer IS NULL OR jsonb_typeof(v_answer) <> 'object'
                   OR (length(COALESCE(v_answer ->> 'phase1', '')) + length(COALESCE(v_answer ->> 'phase2', ''))) < COALESCE((v_step ->> 'min_chars')::int, 15) THEN
                    RAISE EXCEPTION 'MISSING_ANSWER: step % (min chars)', v_idx;
                END IF;
            END IF;
            IF v_ui = 'free_text' AND (v_answer IS NULL OR btrim(v_answer_text) = '') THEN
                RAISE EXCEPTION 'MISSING_ANSWER: step %', v_idx;
            END IF;
        END IF;

        v_normalized := v_normalized || jsonb_build_object(v_idx::text, COALESCE(v_answer, 'null'::jsonb));

        -- Calificación + penalización por paso (solo si define correct_answer y hubo respuesta)
        IF v_step ? 'correct_answer' AND NULLIF(btrim(COALESCE(v_step ->> 'correct_answer', '')), '') IS NOT NULL
           AND v_answer IS NOT NULL AND v_ui IN ('single_choice', 'multiple_choice') THEN
            v_correct_text := lower(trim(both '"' from (v_step -> 'correct_answer')::text));
            IF v_ui = 'multiple_choice' THEN
                IF (SELECT COALESCE(array_agg(DISTINCT lower(trim(e.value)) ORDER BY lower(trim(e.value))), '{}')
                    FROM jsonb_array_elements_text(v_answer) e)
                   <> (SELECT COALESCE(array_agg(DISTINCT lower(trim(e.value)) ORDER BY lower(trim(e.value))), '{}')
                       FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(v_step -> 'correct_answer') = 'array'
                                                          THEN v_step -> 'correct_answer'
                                                          ELSE to_jsonb(ARRAY[v_step ->> 'correct_answer']) END) e) THEN
                    v_wrong := v_wrong + 1;
                END IF;
            ELSE
                IF lower(v_answer_text) <> v_correct_text THEN v_wrong := v_wrong + 1; END IF;
            END IF;
            -- Penalización solo cuando el paso quedó mal
            IF (v_ui = 'single_choice' AND lower(v_answer_text) <> v_correct_text)
               OR (v_ui = 'multiple_choice' AND (SELECT COALESCE(array_agg(DISTINCT lower(trim(e.value)) ORDER BY lower(trim(e.value))), '{}')
                    FROM jsonb_array_elements_text(v_answer) e)
                   <> (SELECT COALESCE(array_agg(DISTINCT lower(trim(e.value)) ORDER BY lower(trim(e.value))), '{}')
                       FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(v_step -> 'correct_answer') = 'array'
                                                          THEN v_step -> 'correct_answer'
                                                          ELSE to_jsonb(ARRAY[v_step ->> 'correct_answer']) END) e)) THEN
                IF COALESCE((v_step ->> 'apply_penalty')::boolean, false) AND COALESCE((v_step ->> 'penalty_value')::numeric, 0) > 0 THEN
                    IF lower(COALESCE(v_step ->> 'penalty_type', 'fixed')) = 'percentage' THEN
                        v_step_penalty := round(v_base_reward * (v_step ->> 'penalty_value')::numeric / 100);
                    ELSE
                        v_step_penalty := (v_step ->> 'penalty_value')::numeric;
                    END IF;
                    v_penalty := v_penalty + v_step_penalty;
                ELSIF COALESCE(v_mission.global_penalty_percentage, 0) > 0 THEN
                    v_penalty := v_penalty + round(v_base_reward * v_mission.global_penalty_percentage / 100);
                END IF;
            END IF;
        END IF;
    END LOOP;

    IF NOT COALESCE(v_mission.auto_approve, false) THEN v_needs_review := true; END IF;

    v_reward_numeric := GREATEST(0, v_base_reward - v_penalty);
    v_reward_int := floor(v_reward_numeric)::integer;
    v_review_status := CASE WHEN v_needs_review THEN 'pending' ELSE 'auto_approved' END;
    v_reputation := COALESCE(v_mission.reputation_reward, 0);

    SELECT count(*) INTO v_attempt FROM public.user_quest_responses r
    WHERE r.user_id = v_uid AND r.mission_id = p_mission_id;

    v_idem_key := COALESCE(NULLIF(btrim(p_idempotency_key), ''),
                           'mission:' || p_mission_id::text || ':' || v_uid::text || ':' || v_attempt::text);

    INSERT INTO public.user_quest_responses (
        user_id, mission_id, response_data, is_correct, credits_awarded, review_status, earned_reputation
    ) VALUES (
        v_uid, p_mission_id, v_normalized,
        (v_wrong = 0 AND NOT v_needs_review),
        v_reward_numeric,
        v_review_status,
        CASE WHEN v_needs_review THEN 0 ELSE v_reputation END
    );

    IF NOT v_needs_review THEN
        -- Reparto 50/50 FGO: B = recompensa actor × 2 (Micro-P)
        IF v_reward_int > 0 THEN
            v_budget_micro := v_reward_int * 2 * v_mpp;
            SELECT public.myzel_distribute_activity(v_uid, p_mission_id, v_budget_micro) INTO v_dist;
        END IF;
        -- XP base (suma de xp_rewards; fallback reputación legacy) × F_eff → profiles.xp
        IF v_mission.xp_rewards IS NOT NULL AND jsonb_typeof(v_mission.xp_rewards) = 'object' THEN
            FOR v_k IN SELECT jsonb_object_keys(v_mission.xp_rewards) LOOP
                v_base_xp := v_base_xp + COALESCE((v_mission.xp_rewards ->> v_k)::int, 0);
            END LOOP;
        END IF;
        IF v_base_xp <= 0 THEN v_base_xp := COALESCE(v_mission.reputation_reward, 0)::int; END IF;
        SELECT COALESCE((public.get_effective_xp_multiplier(v_uid) ->> 'f_eff')::numeric, 1) INTO v_f;
        v_xp := GREATEST(0, ROUND(v_base_xp * v_f)::int);
        IF v_xp > 0 THEN
            PERFORM public.internal_award_pillar_xp(v_uid, 'community', v_xp,
                'submit_mission_response', 'mission_xp:' || v_idem_key);
        END IF;
        -- Actividad cualificada + progreso de slots
        UPDATE public.profiles SET last_qualified_activity_at = NOW(), last_active_at = NOW() WHERE id = v_uid;
        PERFORM public.internal_mark_unlock_slots_progress(v_uid);

        INSERT INTO public.gamification_history (
            user_id, action_id, action_name, action_type, impact_credits_awarded, action_date, notes
        ) VALUES (
            v_uid, NULL,
            'Mission: ' || COALESCE(v_mission.title, p_mission_id::text),
            'Mission Quest', v_reward_numeric, now(),
            'FGO 50/50 via submit_mission_response. Penalties: -' || COALESCE(v_penalty, 0)::text
        );

        INSERT INTO public.founding_pioneer_metrics (
            user_id, reputation_score, total_impact_credits_earned, mission_quests_participated, last_activity_date, updated_at
        ) VALUES (v_uid, v_reputation, v_reward_numeric, 1, now(), now())
        ON CONFLICT (user_id) DO UPDATE SET
            reputation_score = COALESCE(public.founding_pioneer_metrics.reputation_score, 0) + v_reputation,
            total_impact_credits_earned = COALESCE(public.founding_pioneer_metrics.total_impact_credits_earned, 0) + v_reward_numeric,
            mission_quests_participated = COALESCE(public.founding_pioneer_metrics.mission_quests_participated, 0) + 1,
            last_activity_date = now(),
            updated_at = now();

        INSERT INTO public.notifications (user_id, title, message, notification_type, metadata)
        VALUES (v_uid, 'Misión completada',
            'Reparto 50/50: +' || floor(COALESCE((v_dist ->> 'actor_micro_p')::bigint, 0)::numeric / v_mpp)::int::text
            || ' P para ti y +' || floor(COALESCE((v_dist ->> 'network_micro_p')::bigint, 0)::numeric / v_mpp)::int::text
            || ' P para tu red (resto a la caja comunitaria). +' || v_xp::text || ' XP.',
            'success',
            jsonb_build_object('mission_id', p_mission_id, 'credits', v_reward_int, 'penalties', v_penalty,
                               'xp_awarded', v_xp, 'f_eff', v_f, 'source', 'submit_mission_response'));
    ELSE
        INSERT INTO public.notifications (user_id, title, message, notification_type, metadata)
        VALUES (v_uid, 'Misión enviada a revisión', 'Tus respuestas de la misión han sido enviadas a revisión.', 'info',
            jsonb_build_object('mission_id', p_mission_id, 'credits_pending', v_reward_numeric, 'source', 'submit_mission_response'));
    END IF;

    RETURN jsonb_build_object(
        'status', CASE WHEN v_needs_review THEN 'pending' ELSE 'ok' END,
        'mission_id', p_mission_id,
        'review_status', v_review_status,
        'credits_awarded', v_reward_numeric,
        'personal_credits', COALESCE((v_dist ->> 'actor_micro_p')::bigint, 0)::numeric / v_mpp,
        'network_budget', COALESCE((v_dist ->> 'network_micro_p')::bigint, 0)::numeric / v_mpp,
        'pool_micro_p', COALESCE((v_dist ->> 'pool_micro_p')::bigint, 0),
        'budget_micro_p', v_budget_micro,
        'xp_base', v_base_xp,
        'f_eff', v_f,
        'xp_awarded', v_xp,
        'reputation_awarded', CASE WHEN v_needs_review THEN 0 ELSE v_reputation END,
        'penalties', v_penalty,
        'wrong_answers', v_wrong,
        'idempotency_key', v_idem_key,
        'points_emitted', 0
    );
END;
$mission$;
ALTER FUNCTION public.submit_mission_response(uuid, jsonb, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.submit_mission_response(uuid, jsonb, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.submit_mission_response(uuid, jsonb, text) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 5) Check-in semanal de campo: reparto 50/50 (10 P de presupuesto:
--    5 P actor + 5 P red/caja) + XP × F_eff. 1× cada 7 días.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_weekly_field_checkin()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_last timestamptz;
  v_week date;
  v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  v_budget bigint := 10 * COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  v_dist jsonb;
  v_f numeric := 1;
  v_base_xp int := COALESCE(public.get_rule_num('fgo_weekly_checkin_xp'), 10)::int;
  v_xp int := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_uid::text, 99173));
  SELECT MAX(checked_in_at) INTO v_last FROM public.weekly_field_checkins WHERE user_id = v_uid;
  IF v_last IS NOT NULL AND v_last > NOW() - INTERVAL '7 days' THEN
    RAISE EXCEPTION 'CHECKIN_COOLDOWN: próximo check-in en %', TO_CHAR(v_last + INTERVAL '7 days', 'YYYY-MM-DD HH24:MI');
  END IF;
  INSERT INTO public.weekly_field_checkins (user_id, checked_in_at) VALUES (v_uid, NOW());
  v_week := date_trunc('week', NOW())::date;
  SELECT public.myzel_distribute_activity(v_uid, NULL, v_budget) INTO v_dist;
  SELECT COALESCE((public.get_effective_xp_multiplier(v_uid) ->> 'f_eff')::numeric, 1) INTO v_f;
  v_xp := GREATEST(1, ROUND(v_base_xp * v_f)::int);
  PERFORM public.internal_award_pillar_xp(v_uid, 'environment', v_xp,
    'weekly_field_checkin', 'field_xp:' || v_uid::text || ':' || v_week::text);
  UPDATE public.profiles SET last_qualified_activity_at = NOW(), last_active_at = NOW() WHERE id = v_uid;
  PERFORM public.internal_mark_unlock_slots_progress(v_uid);
  INSERT INTO public.node_brightness (node_id, luminosity) VALUES (v_uid::text, 1.0)
  ON CONFLICT (node_id) DO UPDATE SET luminosity = 1.0, updated_at = NOW();
  RETURN jsonb_build_object(
    'status', 'ok',
    'actor_points', COALESCE((v_dist ->> 'actor_micro_p')::bigint, 0)::numeric / v_mpp,
    'network_points', COALESCE((v_dist ->> 'network_micro_p')::bigint, 0)::numeric / v_mpp,
    'pool_micro_p', COALESCE((v_dist ->> 'pool_micro_p')::bigint, 0),
    'xp_base', v_base_xp, 'f_eff', v_f, 'xp_awarded', v_xp,
    'node_brightness', 1.0, 'next_checkin_at', NOW() + INTERVAL '7 days',
    'points_emitted', 0
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.submit_weekly_field_checkin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_weekly_field_checkin() TO authenticated, service_role;

-- ------------------------------------------------------------
-- 6) Buy-in de misión: consume lotes REALES de p_lots en orden de
--    protección FGO (UNMATURED LIFO → MATURED_STAGE_B FIFO →
--    MATURED_STAGE_A FIFO) vía internal_spend_p_priority, con evento
--    SPEND en p_ledger_events. Sin suscripciones ni puentes legacy.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.unlock_mission_lifo_buyin(p_mission_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_m record;
  v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  v_cost int; v_cost_micro bigint;
  v_level int; v_req_level int;
  v_done boolean; v_paid boolean;
  v_spend jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT * INTO v_m FROM public.genesis_missions WHERE id = p_mission_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'MISSION_NOT_FOUND'; END IF;
  IF COALESCE(v_m.wave_number, 0) < 3 THEN RAISE EXCEPTION 'BUYIN_NOT_AVAILABLE: solo olas 3-4'; END IF;
  SELECT EXISTS (SELECT 1 FROM public.user_quest_responses r WHERE r.user_id = v_uid AND r.mission_id = p_mission_id
                 AND r.review_status IN ('auto_approved','approved','pending')) INTO v_done;
  IF v_done THEN RAISE EXCEPTION 'ALREADY_COMPLETED'; END IF;
  SELECT EXISTS (SELECT 1 FROM public.mission_unlock_log u WHERE u.user_id = v_uid AND u.mission_id = p_mission_id AND u.method = 'LIFO_BUYIN') INTO v_paid;
  IF v_paid THEN RETURN jsonb_build_object('status', 'already_unlocked', 'mission_id', p_mission_id, 'paid_points', 0); END IF;
  v_level := public.myzel_total_level(v_uid);
  v_req_level := CASE WHEN COALESCE(v_m.wave_number, 0) >= 4 THEN 4 ELSE 3 END;
  IF v_level < v_req_level THEN RAISE EXCEPTION 'LEVEL_REQUIRED: nivel % necesario (tienes %)', v_req_level, v_level; END IF;
  v_cost := CASE WHEN COALESCE(v_m.buy_in_points, 0) > 0 THEN v_m.buy_in_points
                 ELSE GREATEST(1, CEIL(COALESCE(v_m.impact_credit_reward, 0) / 2.0)::int) END; -- 50% de la recompensa
  v_cost_micro := v_cost * v_mpp;
  -- Consumo real de lotes en orden de protección FGO; falla con P_INSUFFICIENT si no alcanza
  SELECT public.internal_spend_p_priority(v_uid, v_cost_micro, 'MISSION_BUYIN', p_mission_id) INTO v_spend;
  INSERT INTO public.mission_unlock_log (user_id, mission_id, method, paid_points)
  VALUES (v_uid, p_mission_id, 'LIFO_BUYIN', v_cost)
  ON CONFLICT (user_id, mission_id, method) DO NOTHING;
  RETURN jsonb_build_object(
    'status', 'unlocked', 'mission_id', p_mission_id, 'mission_code', v_m.mission_code,
    'paid_points', v_cost, 'paid_micro_p', v_cost_micro,
    'gross_reward', COALESCE(v_m.impact_credit_reward, 0)::int,
    'xp_rewards', COALESCE(v_m.xp_rewards, '{}'::jsonb), 'wave', v_m.wave_number,
    'points_emitted', 0
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.unlock_mission_lifo_buyin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unlock_mission_lifo_buyin(uuid) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 7) Acceso a misiones de ola >= 3: sin vía suscripción (FGO);
--    buy-in pagado o cooldown cumplido.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.internal_mission_access(p_user_id uuid, p_mission_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_m record; v_last timestamptz; v_cd int; v_elapsed numeric; v_paid boolean;
BEGIN
  SELECT * INTO v_m FROM public.genesis_missions WHERE id = p_mission_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('allowed', false, 'reason', 'MISSION_NOT_FOUND'); END IF;
  IF COALESCE(v_m.wave_number, 0) < 3 THEN
    RETURN jsonb_build_object('allowed', true, 'method', 'FREE', 'wave', v_m.wave_number, 'buy_in_points', COALESCE(v_m.buy_in_points,0), 'cooldown_hours', COALESCE(v_m.cooldown_hours,0));
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.mission_unlock_log u WHERE u.user_id = p_user_id AND u.mission_id = p_mission_id AND u.method = 'LIFO_BUYIN')
  INTO v_paid;
  IF v_paid THEN
    RETURN jsonb_build_object('allowed', true, 'method', 'LIFO_BUYIN', 'wave', v_m.wave_number, 'buy_in_points', COALESCE(v_m.buy_in_points,0), 'cooldown_hours', 0);
  END IF;
  SELECT MAX(r.created_at) INTO v_last
  FROM public.user_quest_responses r
  JOIN public.genesis_missions m ON m.id = r.mission_id
  WHERE r.user_id = p_user_id AND r.review_status IN ('auto_approved','approved') AND COALESCE(m.wave_number,0) >= 3;
  v_cd := COALESCE(v_m.cooldown_hours, 72);
  IF v_last IS NOT NULL THEN
    v_elapsed := EXTRACT(EPOCH FROM (NOW() - v_last)) / 3600.0;
    IF v_elapsed < v_cd THEN
      RETURN jsonb_build_object('allowed', false, 'reason', 'COOLDOWN', 'wave', v_m.wave_number,
        'buy_in_points', COALESCE(v_m.buy_in_points, GREATEST(1, CEIL(COALESCE(v_m.impact_credit_reward,0) / 2.0)::int)),
        'cooldown_hours', v_cd, 'remaining_hours', ROUND((v_cd - v_elapsed)::numeric, 2));
    END IF;
  END IF;
  RETURN jsonb_build_object('allowed', true, 'method', 'FREE', 'wave', v_m.wave_number,
    'buy_in_points', COALESCE(v_m.buy_in_points, GREATEST(1, CEIL(COALESCE(v_m.impact_credit_reward,0) / 2.0)::int)), 'cooldown_hours', v_cd);
END $$;
REVOKE EXECUTE ON FUNCTION public.internal_mission_access(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_mission_access(uuid, uuid) TO service_role;

-- ------------------------------------------------------------
-- 8) Triggers sobre user_quest_responses saneados:
--    · enforce_mission_access: costo de entrada (points_cost legacy)
--      se cobra de p_lots vía internal_spend_p_priority (nunca del
--      ledger viejo); sin grados por suscripción.
--    · trg_xp_on_mission_response: no-op (la XP la acredita
--      submit_mission_response con F_eff sobre profiles.xp).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_mission_access()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $mission$
DECLARE
    v_mission record;
    v_cost integer;
    v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
BEGIN
    SELECT status, points_cost
    INTO v_mission
    FROM public.genesis_missions
    WHERE id = NEW.mission_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'MISSION_NOT_FOUND';
    END IF;

    IF COALESCE(v_mission.status, 'inactive') <> 'active' THEN
        RAISE EXCEPTION 'MISSION_NOT_ACTIVE';
    END IF;

    v_cost := COALESCE(v_mission.points_cost, 0);
    IF v_cost > 0
       AND COALESCE(auth.role(), '') <> 'service_role'
       AND NOT public.is_admin_safe()
    THEN
        PERFORM public.internal_spend_p_priority(
            NEW.user_id,
            v_cost * v_mpp,
            'MISSION_ENTRY',
            NEW.mission_id
        );
    END IF;

    RETURN NEW;
END;
$mission$;
REVOKE ALL ON FUNCTION public.enforce_mission_access() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_mission_access() TO service_role;

CREATE OR REPLACE FUNCTION public.trg_xp_on_mission_response()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $t$
BEGIN
  -- C3: la XP de misión se acredita en submit_mission_response
  -- (ROUND(base_xp * F_eff) sobre profiles.xp); este trigger ya no otorga nada.
  RETURN NEW;
END $t$;

-- ------------------------------------------------------------
-- 9) Aporte anónimo a la caja de bienvenida (solo XP para el donante;
--    aviso informativo anual 256 € vía eur_tax_value del ledger).
--    Consume 1) lotes UNMATURED verificados (más recientes primero),
--    2) MATURED_STAGE_A (FIFO). Sin destinatario: cero transferencias
--    entre socios.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.contribute_p_to_welcome_pool(p_micro_p bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  v_limit numeric(12,4) := COALESCE(public.get_rule_num('fgo_tax_info_limit_eur'), 256);
  v_avail bigint; v_needed bigint := p_micro_p; v_taken bigint; v_total bigint := 0; r record;
  v_eur numeric(12,6);
  v_year_eur numeric(12,4) := 0;
  v_xp int := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  IF p_micro_p IS NULL OR p_micro_p <= 0 THEN RAISE EXCEPTION 'MICRO_P_POSITIVE_REQUIRED'; END IF;
  SELECT COALESCE(SUM(micro_p_remaining), 0) INTO v_avail FROM (
    SELECT micro_p_remaining FROM public.p_lots
     WHERE user_id = v_uid AND state = 'UNMATURED' AND mission_verified = true AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
    UNION ALL
    SELECT micro_p_remaining FROM public.p_lots
     WHERE user_id = v_uid AND state = 'MATURED_STAGE_A' AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
  ) s;
  IF v_needed > v_avail THEN
    RAISE EXCEPTION 'WELCOME_POOL_INSUFFICIENT: % micro-P > % disponibles (lotes verificados recientes + madurados)', v_needed, v_avail;
  END IF;
  -- 1) Lotes recientes verificados, primero el más reciente
  FOR r IN SELECT id, micro_p_remaining FROM public.p_lots
           WHERE user_id = v_uid AND state = 'UNMATURED' AND mission_verified = true AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
           ORDER BY earned_at DESC FOR UPDATE LOOP
    EXIT WHEN v_needed <= 0;
    v_taken := LEAST(r.micro_p_remaining, v_needed);
    UPDATE public.p_lots SET micro_p_remaining = micro_p_remaining - v_taken WHERE id = r.id;
    INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, eur_tax_value, metadata)
    VALUES (v_uid, r.id, -v_taken, 'UNMATURED', 'UNMATURED', 'EARLY_MATURATION',
            public.internal_micro_p_to_eur(v_taken), jsonb_build_object('welcome_pool', true, 'anonymous', true));
    v_needed := v_needed - v_taken; v_total := v_total + v_taken;
  END LOOP;
  -- 2) Lotes madurados, FIFO
  FOR r IN SELECT id, micro_p_remaining FROM public.p_lots
           WHERE user_id = v_uid AND state = 'MATURED_STAGE_A' AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
           ORDER BY matures_at ASC FOR UPDATE LOOP
    EXIT WHEN v_needed <= 0;
    v_taken := LEAST(r.micro_p_remaining, v_needed);
    UPDATE public.p_lots SET micro_p_remaining = micro_p_remaining - v_taken WHERE id = r.id;
    INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, eur_tax_value, metadata)
    VALUES (v_uid, r.id, -v_taken, 'MATURED_STAGE_A', 'MATURED_STAGE_A', 'WEG_X_CONTRIBUTION',
            public.internal_micro_p_to_eur(v_taken), jsonb_build_object('welcome_pool', true, 'anonymous', true));
    v_needed := v_needed - v_taken; v_total := v_total + v_taken;
  END LOOP;
  IF v_needed > 0 THEN RAISE EXCEPTION 'WELCOME_POOL_INSUFFICIENT_AFTER_CONSUMPTION'; END IF;
  v_eur := public.internal_micro_p_to_eur(v_total);
  -- Caja colectiva anónima: SIN destinatario
  INSERT INTO public.welcome_sponsorship_pool (delta_eur, direction, donor_or_newcomer_id)
  VALUES (v_eur, 'WEG_X_INFLOW', v_uid);
  -- Solo XP para el donante (0 P), sobre profiles.xp
  v_xp := GREATEST(1, (v_total / v_mpp)::int);
  PERFORM public.internal_award_pillar_xp(v_uid, 'community', v_xp, 'welcome_pool_contribution',
    'welcome_pool:' || v_uid::text || ':' || v_total::text || ':' || to_char(NOW(), 'YYYYMMDDHH24MISS'));
  -- Aviso informativo anual (256 €) leído del propio ledger del usuario
  SELECT COALESCE(SUM(eur_tax_value), 0) INTO v_year_eur FROM public.p_ledger_events
   WHERE user_id = v_uid AND created_at >= date_trunc('year', NOW())::timestamptz;
  RETURN jsonb_build_object(
    'ok', true, 'contributed_micro_p', v_total, 'pool_eur', v_eur,
    'pool', 'welcome_sponsorship_pool', 'recipient', NULL,
    'points_granted_to_donor', 0, 'xp_only', true, 'xp_awarded', v_xp,
    'year_eur', v_year_eur, 'limit_eur', v_limit,
    'remaining_eur', GREATEST(0, v_limit - v_year_eur),
    'points_emitted', 0
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.contribute_p_to_welcome_pool(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contribute_p_to_welcome_pool(bigint) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 10) GRANT SELECT / RLS idempotentes (evita 403 en lecturas de
--     catálogo de misiones, check-ins y log de desbloqueos)
-- ------------------------------------------------------------
GRANT SELECT ON public.genesis_missions TO authenticated;
GRANT SELECT ON public.genesis_mission_translations TO authenticated;
GRANT SELECT ON public.weekly_field_checkins TO authenticated;
GRANT SELECT ON public.mission_unlock_log TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='genesis_missions' AND policyname='gm_select_public') THEN
    EXECUTE 'CREATE POLICY "gm_select_public" ON public.genesis_missions FOR SELECT TO authenticated USING (true)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='genesis_mission_translations' AND policyname='gmt_select_public') THEN
    EXECUTE 'CREATE POLICY "gmt_select_public" ON public.genesis_mission_translations FOR SELECT TO authenticated USING (true)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='weekly_field_checkins' AND policyname='wfc_read_own') THEN
    EXECUTE 'CREATE POLICY "wfc_read_own" ON public.weekly_field_checkins FOR SELECT TO authenticated USING (user_id = auth.uid())';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='mission_unlock_log' AND policyname='mul_read_own') THEN
    EXECUTE 'CREATE POLICY "mul_read_own" ON public.mission_unlock_log FOR SELECT TO authenticated USING (user_id = auth.uid())';
  END IF;
END $$;
