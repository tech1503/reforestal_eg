-- ============================================================
-- 20261217120000_ea7_fix_missions_cocreation_and_upsert.sql
-- SYNC-4 (ea7) — Reparación 360° del subsistema de misiones:
--  1) user_quest_responses.admin_feedback + RLS admin (SELECT/UPDATE vía public.is_admin()).
--  2) Sync genesis_missions.status <-> is_active y admin_upsert_mission con
--     p_cooldown_hours (retrocompatible, DEFAULT NULL al final de la firma),
--     mission_code en UPDATE, translations sin pisar claves ausentes y
--     normalización de steps (type='question' en pasos interactivos).
--  3) submit_mission_response tolera correct_answer por texto O por índice
--     ("0"/"1" resueltos contra step->'options').
--  4) admin_grant_user_mission (COMPLETE_AND_REWARD) registra desbloqueo
--     admin en mission_unlock_log si la ola >= 3 está en cooldown, para que
--     la concesión manual no falle con MISSION_COOLDOWN_ACTIVE.
-- Idempotente: ADD COLUMN IF NOT EXISTS, guards pg_policies/pg_constraint,
-- DROP FUNCTION IF EXISTS solo sobre la firma antigua de admin_upsert_mission.
-- ============================================================

-- ------------------------------------------------------------
-- 1) Co-Creación admin: columna admin_feedback + RLS admin
-- ------------------------------------------------------------
ALTER TABLE public.user_quest_responses ADD COLUMN IF NOT EXISTS admin_feedback text;
ALTER TABLE public.user_quest_responses ENABLE ROW LEVEL SECURITY;
GRANT SELECT, UPDATE ON public.user_quest_responses TO authenticated;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user_quest_responses' AND policyname = 'uqr_select_admin') THEN
    EXECUTE 'CREATE POLICY "uqr_select_admin" ON public.user_quest_responses FOR SELECT TO authenticated USING (public.is_admin())';
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user_quest_responses' AND policyname = 'uqr_update_admin') THEN
    EXECUTE 'CREATE POLICY "uqr_update_admin" ON public.user_quest_responses FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin())';
  END IF;
END $$;

-- ------------------------------------------------------------
-- 2) Sync status <-> is_active en genesis_missions (idempotente)
-- ------------------------------------------------------------
UPDATE public.genesis_missions
SET status = CASE WHEN COALESCE(is_active, true) THEN 'active' ELSE 'inactive' END
WHERE status IS DISTINCT FROM (CASE WHEN COALESCE(is_active, true) THEN 'active' ELSE 'inactive' END);

-- ------------------------------------------------------------
-- 2b) admin_upsert_mission — firma ampliada con p_cooldown_hours
--     (DEFAULT NULL, añadida AL FINAL para retrocompatibilidad;
--      hay que DROP la firma antigua antes de CREATE OR REPLACE)
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS public.admin_upsert_mission(uuid, text, text, text, text, integer, text, numeric, jsonb, integer, jsonb, boolean, integer, jsonb);
CREATE OR REPLACE FUNCTION public.admin_upsert_mission(
  p_mission_id uuid DEFAULT NULL,
  p_mission_code text DEFAULT NULL,
  p_title text DEFAULT NULL,
  p_description text DEFAULT NULL,
  p_subtitle text DEFAULT NULL,
  p_wave_number integer DEFAULT 1,
  p_category text DEFAULT 'A',
  p_impact_credit_reward numeric DEFAULT 0,
  p_xp_rewards jsonb DEFAULT '{}'::jsonb,
  p_buy_in_points integer DEFAULT 0,
  p_steps jsonb DEFAULT '[]'::jsonb,
  p_is_active boolean DEFAULT true,
  p_sort_order integer DEFAULT 0,
  p_translations jsonb DEFAULT '{}'::jsonb,
  p_cooldown_hours integer DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_id uuid;
  v_lang text;
  v_tr jsonb;
  v_steps jsonb;
  v_cooldown integer;
BEGIN
  PERFORM public.require_admin();
  IF p_title IS NULL OR btrim(p_title) = '' THEN RAISE EXCEPTION 'INVALID_MISSION_TITLE'; END IF;
  IF p_category NOT IN ('A','C','D') THEN RAISE EXCEPTION 'INVALID_CATEGORY: %', p_category; END IF;
  IF p_wave_number < 1 OR p_wave_number > 4 THEN RAISE EXCEPTION 'INVALID_WAVE: 1-4'; END IF;

  -- EA7: normalización de steps — todo paso interactivo (con ui_type o question)
  -- queda con "type": "question" en BD; los de contenido se respetan.
  v_steps := COALESCE(p_steps, '[]'::jsonb);
  IF jsonb_typeof(v_steps) = 'array' THEN
    SELECT COALESCE(jsonb_agg(
             CASE WHEN (s ? 'ui_type' OR s ? 'question') AND COALESCE(s ->> 'type', '') <> 'content'
                  THEN s || jsonb_build_object('type', 'question')
                  ELSE s
             END
           ), '[]'::jsonb)
    INTO v_steps
    FROM jsonb_array_elements(v_steps) AS s;
  END IF;
  v_cooldown := COALESCE(p_cooldown_hours, CASE WHEN p_wave_number >= 3 THEN 72 ELSE 0 END);

  IF p_mission_id IS NULL THEN
    INSERT INTO public.genesis_missions
      (title, description, subtitle, wave_number, mission_code, category, impact_credit_reward,
       xp_rewards, buy_in_points, steps, is_active, status, sort_order, response_type, target_role, cooldown_hours)
    VALUES
      (btrim(p_title), p_description, p_subtitle, p_wave_number, p_mission_code, p_category, p_impact_credit_reward,
       COALESCE(p_xp_rewards, '{}'::jsonb), p_buy_in_points, v_steps,
       p_is_active, CASE WHEN p_is_active THEN 'active' ELSE 'inactive' END, p_sort_order, 'multi-step', 'all', v_cooldown)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.genesis_missions SET
      title = btrim(p_title), description = p_description, subtitle = COALESCE(p_subtitle, subtitle),
      wave_number = p_wave_number, mission_code = COALESCE(p_mission_code, mission_code), category = p_category,
      impact_credit_reward = p_impact_credit_reward,
      xp_rewards = COALESCE(p_xp_rewards, xp_rewards), buy_in_points = p_buy_in_points,
      steps = v_steps, is_active = p_is_active,
      status = CASE WHEN p_is_active THEN 'active' ELSE 'inactive' END,
      sort_order = p_sort_order, cooldown_hours = v_cooldown, updated_at = now()
    WHERE id = p_mission_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      IF p_mission_code IS NOT NULL THEN
        UPDATE public.genesis_missions SET
          title = btrim(p_title), description = p_description, wave_number = p_wave_number,
          mission_code = p_mission_code, category = p_category,
          impact_credit_reward = p_impact_credit_reward, xp_rewards = COALESCE(p_xp_rewards, xp_rewards),
          buy_in_points = p_buy_in_points, steps = v_steps, is_active = p_is_active,
          status = CASE WHEN p_is_active THEN 'active' ELSE 'inactive' END, sort_order = p_sort_order,
          cooldown_hours = v_cooldown, updated_at = now()
        WHERE mission_code = p_mission_code
        RETURNING id INTO v_id;
      END IF;
    END IF;
    IF v_id IS NULL THEN RAISE EXCEPTION 'MISSION_NOT_FOUND: %', COALESCE(p_mission_id::text, p_mission_code); END IF;
  END IF;

  -- Traducciones (upsert por idioma) — EA7: persiste title/subtitle/description/
  -- steps_translation/response_options SIN pisar valores existentes cuando la
  -- clave no venga en el JSON del idioma.
  IF p_translations IS NOT NULL AND jsonb_typeof(p_translations) = 'object' THEN
    FOR v_lang IN SELECT jsonb_object_keys(p_translations) LOOP
      v_tr := p_translations -> v_lang;
      IF v_tr IS NOT NULL AND jsonb_typeof(v_tr) = 'object' THEN
        INSERT INTO public.genesis_mission_translations
          (genesis_mission_id, language_code, title, subtitle, description, extra_info, success_message, response_options, steps_translation)
        VALUES
          (v_id, v_lang,
           COALESCE(v_tr->>'title', btrim(p_title)),
           v_tr->>'subtitle',
           v_tr->>'description',
           v_tr->>'extra_info',
           v_tr->>'success_message',
           v_tr->'response_options',
           v_tr->'steps_translation')
        ON CONFLICT (genesis_mission_id, language_code) DO UPDATE SET
          title = CASE WHEN v_tr ? 'title' THEN EXCLUDED.title ELSE genesis_mission_translations.title END,
          subtitle = CASE WHEN v_tr ? 'subtitle' THEN EXCLUDED.subtitle ELSE genesis_mission_translations.subtitle END,
          description = CASE WHEN v_tr ? 'description' THEN EXCLUDED.description ELSE genesis_mission_translations.description END,
          extra_info = CASE WHEN v_tr ? 'extra_info' THEN EXCLUDED.extra_info ELSE genesis_mission_translations.extra_info END,
          success_message = CASE WHEN v_tr ? 'success_message' THEN EXCLUDED.success_message ELSE genesis_mission_translations.success_message END,
          response_options = CASE WHEN v_tr ? 'response_options' THEN EXCLUDED.response_options ELSE genesis_mission_translations.response_options END,
          steps_translation = CASE WHEN v_tr ? 'steps_translation' AND v_tr->'steps_translation' IS NOT NULL AND jsonb_typeof(v_tr->'steps_translation') <> 'null'
                                   THEN EXCLUDED.steps_translation
                                   ELSE genesis_mission_translations.steps_translation END;
      END IF;
    END LOOP;
  END IF;

  PERFORM public.log_admin_action('upsert_mission', 'genesis_missions', v_id::text,
    jsonb_build_object('mission_code', p_mission_code, 'wave', p_wave_number, 'is_active', p_is_active, 'cooldown_hours', v_cooldown));

  RETURN jsonb_build_object('ok', true, 'mission_id', v_id);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_upsert_mission(uuid,text,text,text,text,integer,text,numeric,jsonb,integer,jsonb,boolean,integer,jsonb,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_upsert_mission(uuid,text,text,text,text,integer,text,numeric,jsonb,integer,jsonb,boolean,integer,jsonb,integer) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 3) Helpers EA7: resolución índice/texto de opciones + match
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ea7_choice_text(p_step jsonb, p_val text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE
    WHEN p_val ~ '^[0-9]+$'
         AND jsonb_typeof(p_step -> 'options') = 'array'
         AND (p_val::int) < jsonb_array_length(p_step -> 'options')
      THEN trim(both '"' from (p_step -> 'options' -> (p_val::int))::text)
    ELSE p_val
  END;
$$;
REVOKE EXECUTE ON FUNCTION public.ea7_choice_text(jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ea7_choice_text(jsonb, text) TO service_role;

CREATE OR REPLACE FUNCTION public.ea7_choice_match(p_step jsonb, p_answer text, p_correct text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT lower(public.ea7_choice_text(p_step, COALESCE(p_answer, '')))
       = lower(public.ea7_choice_text(p_step, COALESCE(p_correct, '')));
$$;
REVOKE EXECUTE ON FUNCTION public.ea7_choice_match(jsonb, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ea7_choice_match(jsonb, text, text) TO service_role;

-- ------------------------------------------------------------
-- 4) submit_mission_response — misma firma; tolerancia índice/texto
--    en la validación de correct_answer (pasos single/multiple choice)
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
    v_step_wrong boolean := false;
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
    v_correct_raw text;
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
        -- EA7: tolerancia índice/texto — "0"/"1" se resuelven contra step->'options'
        -- igual que el texto de la opción, en cualquier idioma.
        v_step_wrong := false;
        IF v_step ? 'correct_answer' AND NULLIF(btrim(COALESCE(v_step ->> 'correct_answer', '')), '') IS NOT NULL
           AND v_answer IS NOT NULL AND v_ui IN ('single_choice', 'multiple_choice') THEN
            v_correct_raw := btrim(COALESCE(v_step ->> 'correct_answer', ''));
            IF v_ui = 'multiple_choice' THEN
                IF (SELECT COALESCE(array_agg(DISTINCT lower(public.ea7_choice_text(v_step, e.value)) ORDER BY lower(public.ea7_choice_text(v_step, e.value))), '{}')
                    FROM jsonb_array_elements_text(v_answer) e)
                   <> (SELECT COALESCE(array_agg(DISTINCT lower(public.ea7_choice_text(v_step, e.value)) ORDER BY lower(public.ea7_choice_text(v_step, e.value))), '{}')
                       FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(v_step -> 'correct_answer') = 'array'
                                                          THEN v_step -> 'correct_answer'
                                                          ELSE to_jsonb(ARRAY[v_correct_raw]) END) e) THEN
                    v_wrong := v_wrong + 1;
                    v_step_wrong := true;
                END IF;
            ELSE
                IF NOT public.ea7_choice_match(v_step, v_answer_text, v_correct_raw) THEN
                    v_wrong := v_wrong + 1;
                    v_step_wrong := true;
                END IF;
            END IF;
            -- Penalización solo cuando el paso quedó mal
            IF v_step_wrong THEN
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
-- 5) mission_unlock_log: admite método ADMIN_GRANT + cualquier
--    desbloqueo registrado habilita el acceso (bypass cooldown)
-- ------------------------------------------------------------
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conname = 'mission_unlock_log_method_check'
      AND pg_get_constraintdef(c.oid) LIKE '%ADMIN_GRANT%'
  ) THEN
    ALTER TABLE public.mission_unlock_log DROP CONSTRAINT IF EXISTS mission_unlock_log_method_check;
    ALTER TABLE public.mission_unlock_log ADD CONSTRAINT mission_unlock_log_method_check
      CHECK (method IN ('FREE','SUBSCRIPTION','LIFO_BUYIN','ADMIN_GRANT'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.internal_mission_access(p_user_id uuid, p_mission_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_m record; v_last timestamptz; v_cd int; v_elapsed numeric; v_paid boolean; v_method text;
BEGIN
  SELECT * INTO v_m FROM public.genesis_missions WHERE id = p_mission_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('allowed', false, 'reason', 'MISSION_NOT_FOUND'); END IF;
  IF COALESCE(v_m.wave_number, 0) < 3 THEN
    RETURN jsonb_build_object('allowed', true, 'method', 'FREE', 'wave', v_m.wave_number, 'buy_in_points', COALESCE(v_m.buy_in_points,0), 'cooldown_hours', COALESCE(v_m.cooldown_hours,0));
  END IF;
  -- EA7: cualquier desbloqueo registrado (LIFO_BUYIN, FREE de admin, ADMIN_GRANT) habilita
  SELECT EXISTS (SELECT 1 FROM public.mission_unlock_log u WHERE u.user_id = p_user_id AND u.mission_id = p_mission_id) INTO v_paid;
  IF v_paid THEN
    SELECT u.method INTO v_method FROM public.mission_unlock_log u WHERE u.user_id = p_user_id AND u.mission_id = p_mission_id ORDER BY u.created_at DESC LIMIT 1;
    RETURN jsonb_build_object('allowed', true, 'method', COALESCE(v_method, 'LIFO_BUYIN'), 'wave', v_m.wave_number, 'buy_in_points', COALESCE(v_m.buy_in_points,0), 'cooldown_hours', 0);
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
-- 6) admin_grant_user_mission — misma firma; inserta desbloqueo
--    ADMIN_GRANT previo si la ola >= 3 está en cooldown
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
    -- EA7: bypass de cooldown — si la misión es ola >= 3 y está en cooldown,
    -- registra el desbloqueo administrativo ANTES de insertar la respuesta,
    -- para que trg_mission_wave_gate no lance MISSION_COOLDOWN_ACTIVE.
    IF COALESCE(v_m.wave_number, 0) >= 3
       AND NOT COALESCE((public.internal_mission_access(p_target_user_id, p_mission_id) ->> 'allowed')::boolean, false) THEN
      INSERT INTO public.mission_unlock_log (user_id, mission_id, method, paid_points)
      VALUES (p_target_user_id, p_mission_id, 'ADMIN_GRANT', 0)
      ON CONFLICT (user_id, mission_id, method) DO NOTHING;
    END IF;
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

  -- B2: notificación al usuario beneficiado con importes y motivo
  INSERT INTO public.notifications (user_id, title, message, notification_type, metadata)
  VALUES (p_target_user_id,
    CASE WHEN v_mode = 'UNLOCK' THEN 'Misión desbloqueada: ' || v_m.title
         ELSE 'Misión completada por administración: ' || v_m.title END,
    CASE WHEN v_mode = 'UNLOCK'
         THEN 'Un administrador te ha desbloqueado la misión "' || v_m.title || '".'
         ELSE 'Has recibido +' || v_reward::text || ' P y +' || v_xp::text || ' XP por la misión "' || v_m.title || '".' END,
    'success',
    jsonb_build_object('route', '/dashboard/quests', 'mission_id', p_mission_id, 'mode', v_mode,
      'reward_p', v_reward, 'xp', v_xp,
      'dedupe_key', 'admin_mission:' || p_target_user_id::text || ':' || p_mission_id::text || ':' || v_mode));

  RETURN jsonb_build_object('ok', true, 'user_id', p_target_user_id, 'mission_id', p_mission_id, 'mode', v_mode, 'reward', v_reward, 'xp', v_xp);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_grant_user_mission(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_grant_user_mission(uuid, uuid, text) TO authenticated, service_role;
