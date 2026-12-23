-- ============================================================
-- 20261222120000_ea12_genesis_pillars_onboarding_buckets.sql
-- FASE EA12 (sobre feat/fgo-restructure) — Genesis Quest por peregrinos,
-- separación alta gratuita vs bono de perfil, blindaje EA de la Caja Weg X
-- y buckets de Storage para producción.
--
--   1) submit_genesis_quest (misma firma uuid,text,text,text,jsonb):
--      RESGUARDO 1 anti-doble-conteo: la XP YA NO se suma directo en
--      profiles.xp; se acredita SOLO vía internal_award_pillar_xp (que
--      inserta en xp_award_log y actualiza profiles.xp una sola vez).
--      RESGUARDO 2: las respuestas de p_answers se mapean
--      (ambiente/Ambiente→environment, colaboracion/Colaboracion→community,
--      datos_solidos/Datos_solidos→data), se agrupa la suma por pilar
--      respetando el presupuesto fgo_genesis_quest_reward_xp (× F_eff) y
--      se llama a internal_award_pillar_xp UNA vez por pilar con monto > 0
--      con clave de idempotencia genesis_xp:{uid}:{pillar}. Si p_answers
--      viene vacío/nulo, todo el XP va al pilar derivado de p_profile_result.
--      Se mantiene intacto el lote P GENESIS_QUEST (fgo_genesis_quest_reward_p)
--      y el guard status:'duplicate'.
--      Backfill idempotente en xp_award_log para usuarios existentes con
--      genesis_quest_completed=true (o lote GENESIS_QUEST) con 0 filas en
--      xp_award_log y profiles.xp > 0: una fila de sincronización asignada al
--      pilar de profiles.genesis_profile (fallback 'environment') SIN volver
--      a incrementar profiles.xp (barras fuera de 0/40).
--   2) submit_mission_response (misma firma uuid,jsonb,text): conserve
--      validaciones, cooldowns, olas y reparto 50/50 Myzel; la XP de
--      xp_rewards se mapea (A/environment→environment, C/community→community,
--      D/data→data) y se acredita vía internal_award_pillar_xp por pilar con
--      monto > 0 (mission_xp:{idem}:{pillar}) en lugar de todo a 'community'.
--   3) complete_onboarding (misma firma text,text): SOLO inicialización
--      gratuita de la cuenta (invite, referrer_id, nickname, referral_code,
--      short_code Land-Dollar, arista INVITE, reserva seedling_reserve_*,
--      membership_stage='SEEDLING_PROSPECT') emitiendo 0 P y 0 XP y SIN
--      marcar profile_bonus_claimed. Nuevo RPC claim_profile_completion
--      emite el bono real (lote PROFILE_COMPLETION + XP vía
--      internal_award_pillar_xp a 'community') exigiendo al menos un dato
--      real editable en el perfil.
--   4) contribute_p_to_welcome_pool y contribute_p_weg_x (mismas firmas):
--      PERFORM public.internal_assert_production_payments() al inicio para
--      impedir pasivos § 267 BGB y cómputo fiscal 256 € en early_access.
--   5) Storage buckets 'land-dollars' y 'exchange-products' + políticas RLS
--      idempotentes (acordes a useLandDollar.js y ContentManagement.jsx).
--
-- Reglas: idempotente (IF NOT EXISTS / OR REPLACE / guards en
--   pg_policies / ON CONFLICT), sin BOM, sin transacciones explícitas
--   (el runner envuelve la migración), cero borrado de tablas/funciones
--   críticos. Intocables: resolve_qr_code, generate-wallet-pass, rutas QR
--   https://www.reforest.al.
-- ============================================================

-- ------------------------------------------------------------
-- 1) submit_genesis_quest — XP por pilar vía internal_award_pillar_xp
--    (sin doble conteo en profiles.xp); lote P GENESIS_QUEST intacto.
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
    v_xp_total int;
    v_lot jsonb;
    v_answers jsonb;
    v_k text;
    v_val text;
    v_n_env int := 0;
    v_n_com int := 0;
    v_n_dat int := 0;
    v_n_total int := 0;
    v_pillar_profile text;
    v_xp_env int := 0;
    v_xp_com int := 0;
    v_xp_dat int := 0;
    v_xp_pillar int;
    v_awarded int := 0;
    v_res jsonb;
    v_pillars jsonb := '{}'::jsonb;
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

    -- XP total con el multiplicador aditivo vigente (D_Myzel vuelve al 100 %)
    SELECT COALESCE((public.get_effective_xp_multiplier(p_user_id) ->> 'f_eff')::numeric, 1) INTO v_f;
    v_xp_total := GREATEST(0, ROUND(v_reward_xp * v_f)::int);

    -- RESGUARDO 2: mapeo de respuestas a pilares DB y suma por pilar
    v_answers := CASE WHEN p_answers IS NOT NULL AND jsonb_typeof(p_answers) = 'object'
                      THEN p_answers ELSE '{}'::jsonb END;
    FOR v_k IN SELECT jsonb_object_keys(v_answers) LOOP
        v_val := lower(btrim(COALESCE(v_answers ->> v_k, '')));
        IF v_val IN ('ambiente', 'environment') THEN v_n_env := v_n_env + 1;
        ELSIF v_val IN ('colaboracion', 'community') THEN v_n_com := v_n_com + 1;
        ELSIF v_val IN ('datos_solidos', 'data') THEN v_n_dat := v_n_dat + 1;
        END IF;
    END LOOP;
    v_n_total := v_n_env + v_n_com + v_n_dat;

    -- Pilar derivado del resultado de perfil (fallback si no hay respuestas)
    v_pillar_profile := CASE lower(btrim(COALESCE(p_profile_result, '')))
        WHEN 'colaboracion' THEN 'community'
        WHEN 'datos_solidos' THEN 'data'
        ELSE 'environment' END;

    IF v_n_total > 0 AND v_xp_total > 0 THEN
        -- Reparto del presupuesto total proporcional a las respuestas por pilar
        v_xp_env := (v_xp_total * v_n_env / v_n_total)::int;
        v_xp_com := (v_xp_total * v_n_com / v_n_total)::int;
        v_xp_dat := v_xp_total - v_xp_env - v_xp_com; -- resto exacto al pilar de datos (sin pérdida por redondeo)
        IF v_n_env = 0 THEN v_xp_env := 0; END IF;
        IF v_n_com = 0 THEN v_xp_com := 0; END IF;
        IF v_n_dat = 0 THEN
            v_xp_dat := 0;
            -- el resto acumulado pasa al pilar del resultado de perfil
            IF v_pillar_profile = 'environment' THEN v_xp_env := v_xp_env + v_xp_total - v_xp_env - v_xp_com;
            ELSIF v_pillar_profile = 'community' THEN v_xp_com := v_xp_com + v_xp_total - v_xp_env - v_xp_com;
            ELSE v_xp_dat := v_xp_total - v_xp_env - v_xp_com; END IF;
        END IF;
    ELSE
        -- Sin respuestas: todo el XP al pilar derivado de p_profile_result
        IF v_pillar_profile = 'community' THEN v_xp_com := v_xp_total;
        ELSIF v_pillar_profile = 'data' THEN v_xp_dat := v_xp_total;
        ELSE v_xp_env := v_xp_total; END IF;
    END IF;

    -- RESGUARDO 1: una sola llamada por pilar con monto > 0; la XP entra a
    -- profiles.xp SOLO desde internal_award_pillar_xp (idempotente por clave)
    IF v_xp_env > 0 THEN
        SELECT public.internal_award_pillar_xp(p_user_id, 'environment', v_xp_env, 'genesis_quest',
                'genesis_xp:' || p_user_id::text || ':environment') INTO v_res;
        IF COALESCE(v_res ->> 'status', '') = 'ok' THEN v_awarded := v_awarded + v_xp_env; END IF;
        v_pillars := v_pillars || jsonb_build_object('environment', v_xp_env);
    END IF;
    IF v_xp_com > 0 THEN
        SELECT public.internal_award_pillar_xp(p_user_id, 'community', v_xp_com, 'genesis_quest',
                'genesis_xp:' || p_user_id::text || ':community') INTO v_res;
        IF COALESCE(v_res ->> 'status', '') = 'ok' THEN v_awarded := v_awarded + v_xp_com; END IF;
        v_pillars := v_pillars || jsonb_build_object('community', v_xp_com);
    END IF;
    IF v_xp_dat > 0 THEN
        SELECT public.internal_award_pillar_xp(p_user_id, 'data', v_xp_dat, 'genesis_quest',
                'genesis_xp:' || p_user_id::text || ':data') INTO v_res;
        IF COALESCE(v_res ->> 'status', '') = 'ok' THEN v_awarded := v_awarded + v_xp_dat; END IF;
        v_pillars := v_pillars || jsonb_build_object('data', v_xp_dat);
    END IF;

    PERFORM set_config('app.bypass_profile_guard', 'on', true);
    UPDATE public.profiles
    SET genesis_quest_completed = true,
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
        'xp_awarded', v_awarded,
        'pillars', v_pillars,
        'genesis_quest_completed', true,
        'xp', COALESCE((SELECT xp FROM public.profiles WHERE id = p_user_id), 0),
        'points_emitted', v_reward_p
    );
END;
$genesis$;

REVOKE ALL ON FUNCTION public.submit_genesis_quest(uuid,text,text,text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_genesis_quest(uuid,text,text,text,jsonb) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 1b) Backfill idempotente en xp_award_log: usuarios existentes con
--     genesis_quest_completed=true (o lote GENESIS_QUEST), 0 filas en
--     xp_award_log y profiles.xp > 0 reciben UNA fila de sincronización
--     (sin tocar profiles.xp) en el pilar de genesis_profile.
-- ------------------------------------------------------------
INSERT INTO public.xp_award_log (user_id, pillar, amount, source, idempotency_key)
SELECT p.id,
       CASE lower(btrim(COALESCE(p.genesis_profile, '')))
           WHEN 'colaboracion' THEN 'community'
           WHEN 'datos_solidos' THEN 'data'
           ELSE 'environment' END,
       p.xp,
       'genesis_quest_backfill',
       'backfill_genesis_xp:' || p.id::text || ':' ||
         CASE lower(btrim(COALESCE(p.genesis_profile, '')))
             WHEN 'colaboracion' THEN 'community'
             WHEN 'datos_solidos' THEN 'data'
             ELSE 'environment' END
  FROM public.profiles p
 WHERE (COALESCE(p.genesis_quest_completed, false)
        OR EXISTS (SELECT 1 FROM public.p_lots l WHERE l.user_id = p.id AND l.source_type = 'GENESIS_QUEST'))
   AND COALESCE(p.xp, 0) > 0
   AND NOT EXISTS (SELECT 1 FROM public.xp_award_log x WHERE x.user_id = p.id)
ON CONFLICT (user_id, idempotency_key) DO NOTHING;

-- ------------------------------------------------------------
-- 2) submit_mission_response — misma firma (uuid, jsonb, text) y mismas
--    validaciones/cooldowns/olas + reparto 50/50; XP por pilar vía
--    internal_award_pillar_xp (A→environment, C→community, D→data).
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
    v_pl text;
    v_amt integer;
    v_xp_env integer := 0;
    v_xp_com integer := 0;
    v_xp_dat integer := 0;
    v_xp_pillar integer;
    v_xp_res jsonb;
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
        -- XP por pilar: claves xp_rewards mapeadas (A/environment→environment,
        -- C/community→community, D/data→data); fallback reputación legacy a community
        IF v_mission.xp_rewards IS NOT NULL AND jsonb_typeof(v_mission.xp_rewards) = 'object' THEN
            FOR v_k IN SELECT jsonb_object_keys(v_mission.xp_rewards) LOOP
                v_amt := GREATEST(0, COALESCE((v_mission.xp_rewards ->> v_k)::int, 0));
                IF v_amt <= 0 THEN CONTINUE; END IF;
                v_pl := lower(btrim(v_k));
                IF v_pl IN ('a', 'environment', 'ambiente') THEN v_xp_env := v_xp_env + v_amt;
                ELSIF v_pl IN ('d', 'data', 'datos_solidos') THEN v_xp_dat := v_xp_dat + v_amt;
                ELSE v_xp_com := v_xp_com + v_amt; END IF; -- C/community y claves legacy → community
            END LOOP;
        END IF;
        v_base_xp := v_xp_env + v_xp_com + v_xp_dat;
        IF v_base_xp <= 0 THEN
            v_base_xp := COALESCE(v_mission.reputation_reward, 0)::int;
            v_xp_com := v_xp_com + v_base_xp;
        END IF;
        SELECT COALESCE((public.get_effective_xp_multiplier(v_uid) ->> 'f_eff')::numeric, 1) INTO v_f;
        -- Una llamada a internal_award_pillar_xp por pilar con monto > 0
        -- (mission_xp:{idem}:{pillar}); profiles.xp solo se toca ahí
        IF v_xp_env > 0 THEN
            v_xp_pillar := GREATEST(0, ROUND(v_xp_env * v_f)::int);
            IF v_xp_pillar > 0 THEN
                SELECT public.internal_award_pillar_xp(v_uid, 'environment', v_xp_pillar,
                        'submit_mission_response', 'mission_xp:' || v_idem_key || ':environment') INTO v_xp_res;
                IF COALESCE(v_xp_res ->> 'status', '') = 'ok' THEN v_xp := v_xp + v_xp_pillar; END IF;
            END IF;
        END IF;
        IF v_xp_com > 0 THEN
            v_xp_pillar := GREATEST(0, ROUND(v_xp_com * v_f)::int);
            IF v_xp_pillar > 0 THEN
                SELECT public.internal_award_pillar_xp(v_uid, 'community', v_xp_pillar,
                        'submit_mission_response', 'mission_xp:' || v_idem_key || ':community') INTO v_xp_res;
                IF COALESCE(v_xp_res ->> 'status', '') = 'ok' THEN v_xp := v_xp + v_xp_pillar; END IF;
            END IF;
        END IF;
        IF v_xp_dat > 0 THEN
            v_xp_pillar := GREATEST(0, ROUND(v_xp_dat * v_f)::int);
            IF v_xp_pillar > 0 THEN
                SELECT public.internal_award_pillar_xp(v_uid, 'data', v_xp_pillar,
                        'submit_mission_response', 'mission_xp:' || v_idem_key || ':data') INTO v_xp_res;
                IF COALESCE(v_xp_res ->> 'status', '') = 'ok' THEN v_xp := v_xp + v_xp_pillar; END IF;
            END IF;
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
-- 3) complete_onboarding —misma firma (text, text) de C6— SOLO alta
--    gratuita: 0 P, 0 XP, SIN profile_bonus_claimed. El bono real vive
--    en claim_profile_completion (nuevo RPC más abajo).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.complete_onboarding(
    p_idempotency_key text DEFAULT NULL,
    p_invite_code text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $onboarding$
DECLARE
    v_uid uuid := auth.uid();
    v_reserved_dm2 int;
    v_points_per_dm2 int;
    v_code text;
    v_referrer uuid;
    v_invite text;
    v_host uuid;
    v_bonus_claimed boolean;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'AUTH_REQUIRED';
    END IF;

    -- C6: código de invitación dinámico (p_invite_code) → anfitrión
    -- (nickname / referral_code / short_code activo), referrer_id inmutable
    -- sin auto-conexión y arista INVITE simétrica con 0 P
    v_invite := btrim(COALESCE(p_invite_code, ''));
    IF v_invite <> '' THEN
        v_host := public.internal_resolve_invite_host(v_invite);
        IF v_host IS NOT NULL AND v_host <> v_uid THEN
            PERFORM set_config('app.bypass_profile_guard', 'on', true);
            UPDATE public.profiles
               SET referrer_id = v_host, updated_at = NOW()
             WHERE id = v_uid AND referrer_id IS NULL;
            PERFORM set_config('app.bypass_profile_guard', 'off', true);
            PERFORM public.internal_insert_invite_edge(v_uid, v_host);
        END IF;
    END IF;

    -- C1: nickname siempre poblado y sincronizado con referral_code
    -- (solo rellena vacíos; jamás pisa valores existentes)
    SELECT COALESCE(NULLIF(btrim(nickname), ''), NULLIF(btrim(referral_code), '')) INTO v_code
    FROM public.profiles WHERE id = v_uid;
    v_code := lower(regexp_replace(COALESCE(v_code, ''), '[^a-z0-9]', '', 'g'));
    IF v_code = '' OR length(v_code) < 3 THEN
        v_code := 'socio' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
    END IF;
    PERFORM set_config('app.bypass_profile_guard', 'on', true);
    UPDATE public.profiles
    SET nickname = COALESCE(NULLIF(btrim(nickname), ''), v_code),
        referral_code = COALESCE(NULLIF(btrim(referral_code), ''), v_code),
        updated_at = NOW()
    WHERE id = v_uid
      AND (COALESCE(NULLIF(btrim(nickname), ''), '') = '' OR COALESCE(btrim(referral_code), '') = '');
    PERFORM set_config('app.bypass_profile_guard', 'off', true);

    -- C1: short_code activo del Land-Dollar sincronizado con el nickname
    SELECT COALESCE(NULLIF(btrim(nickname), ''), NULLIF(btrim(referral_code), '')) INTO v_code
    FROM public.profiles WHERE id = v_uid;
    PERFORM public.internal_sync_land_dollar_short_code(v_uid, v_code);

    -- C1/C6: arista INVITE simétrica automática si hay padrino fijado (0 P)
    SELECT referrer_id INTO v_referrer FROM public.profiles WHERE id = v_uid;
    IF v_referrer IS NOT NULL AND v_referrer <> v_uid THEN
        PERFORM public.internal_insert_invite_edge(v_uid, v_referrer);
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

    SELECT COALESCE(profile_bonus_claimed, false) INTO v_bonus_claimed FROM public.profiles WHERE id = v_uid;

    -- Alta GRATUITA: 0 P, 0 XP y SIN marcar profile_bonus_claimed
    RETURN jsonb_build_object(
        'status', 'ok',
        'user_id', v_uid,
        'source_type', 'ACCOUNT_INIT',
        'idempotency_key', COALESCE(NULLIF(btrim(COALESCE(p_idempotency_key, '')), ''), 'account_init:' || v_uid::text),
        'invite_code', NULLIF(v_invite, ''),
        'inviter_id', v_host,
        'reserved_dm2', v_reserved_dm2,
        'points_reserved', v_reserved_dm2 * v_points_per_dm2,
        'reward_p', 0,
        'micro_p', 0,
        'lot', NULL,
        'base_xp', 0,
        'f_eff', 1,
        'xp_awarded', 0,
        'profile_bonus_claimed', COALESCE(v_bonus_claimed, false),
        'xp', COALESCE((SELECT xp FROM public.profiles WHERE id = v_uid), 0),
        'points_emitted', 0
    );
END;
$onboarding$;

REVOKE ALL ON FUNCTION public.complete_onboarding(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_onboarding(text, text) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 3b) claim_profile_completion — bono REAL de perfil: exige al menos un
--     dato real editable, idempotente (profile_bonus_claimed + lote
--     PROFILE_COMPLETION), emite P vía ledger y XP vía
--     internal_award_pillar_xp a 'community' (sin doble conteo).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.claim_profile_completion(
    p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $claim$
DECLARE
    v_uid uuid := auth.uid();
    v_claimed boolean;
    v_name text;
    v_nick text;
    v_bio text;
    v_city text;
    v_country text;
    v_avatar text;
    v_has_data boolean;
    v_reward_p numeric;
    v_reward_xp numeric;
    v_mpp bigint;
    v_micro_p bigint;
    v_f numeric;
    v_xp int;
    v_lot jsonb;
    v_xp_res jsonb;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;

    -- Idempotencia FGO: 1 sola recompensa de perfil por usuario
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
            'xp', COALESCE((SELECT xp FROM public.profiles WHERE id = v_uid), 0),
            'points_emitted', 0
        );
    END IF;

    -- Exige al menos un dato real editable guardado en el perfil
    SELECT COALESCE(NULLIF(btrim(name), ''), ''),
           COALESCE(NULLIF(btrim(nickname), ''), ''),
           COALESCE(NULLIF(btrim(bio), ''), ''),
           COALESCE(NULLIF(btrim(city), ''), ''),
           COALESCE(NULLIF(btrim(country), ''), ''),
           COALESCE(NULLIF(btrim(avatar_url), ''), '')
      INTO v_name, v_nick, v_bio, v_city, v_country, v_avatar
      FROM public.profiles WHERE id = v_uid;

    v_has_data := (v_bio <> '' OR v_city <> '' OR v_country <> '' OR v_avatar <> ''
                   OR (v_name <> '' AND lower(v_name) <> lower(v_nick)));

    IF NOT v_has_data THEN
        RETURN jsonb_build_object(
            'status', 'incomplete_profile',
            'user_id', v_uid,
            'source_type', 'PROFILE_COMPLETION',
            'profile_bonus_claimed', false,
            'xp', COALESCE((SELECT xp FROM public.profiles WHERE id = v_uid), 0),
            'points_emitted', 0
        );
    END IF;

    -- Cero hardcode: recompensas leídas de system_rules_config
    v_reward_p  := GREATEST(0, COALESCE(public.get_rule_num('fgo_profile_complete_reward_p'), 0));
    v_reward_xp := GREATEST(0, COALESCE(public.get_rule_num('fgo_profile_complete_reward_xp'), 0));
    v_mpp := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
    v_micro_p := (v_reward_p * v_mpp)::bigint;

    -- P exclusivamente en el ledger de 4 estados: UNMATURED 30 días, sin multiplicador sobre P
    IF v_micro_p > 0 THEN
        v_lot := public.internal_issue_p_lot(v_uid, v_micro_p, 'PROFILE_COMPLETION', NULL, true);
    END IF;

    -- XP con F_eff vía el motor único de pilares (community); profiles.xp
    -- solo se actualiza dentro de internal_award_pillar_xp (sin doble conteo)
    SELECT COALESCE((public.get_effective_xp_multiplier(v_uid) ->> 'f_eff')::numeric, 1) INTO v_f;
    v_xp := GREATEST(0, ROUND(v_reward_xp * v_f)::int);
    IF v_xp > 0 THEN
        SELECT public.internal_award_pillar_xp(v_uid, 'community', v_xp, 'profile_completion',
                'profile_completion_xp:' || v_uid::text) INTO v_xp_res;
    END IF;

    PERFORM set_config('app.bypass_profile_guard', 'on', true);
    UPDATE public.profiles
    SET profile_bonus_claimed = true,
        last_qualified_activity_at = NOW()
    WHERE id = v_uid;
    PERFORM set_config('app.bypass_profile_guard', 'off', true);

    RETURN jsonb_build_object(
        'status', 'ok',
        'user_id', v_uid,
        'source_type', 'PROFILE_COMPLETION',
        'idempotency_key', COALESCE(NULLIF(btrim(COALESCE(p_idempotency_key, '')), ''), 'profile_completion:' || v_uid::text),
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
$claim$;

REVOKE ALL ON FUNCTION public.claim_profile_completion(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_profile_completion(text) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 4) Blindaje Early Access en la Caja de Patrocinio Weg X:
--    PERFORM public.internal_assert_production_payments() al inicio de
--    ambos RPCs (mismas firmas) — en phase_mode='early_access' lanzan
--    EARLY_ACCESS_PAYMENTS_DISABLED (0 pasivos § 267 BGB, 0 cómputo 256 €).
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
  -- EA12: candado real — en early_access no hay cobros ni cómputo fiscal
  PERFORM public.internal_assert_production_payments();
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
  -- Solo XP para el donante (0 P), sobre profiles.xp vía motor único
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

CREATE OR REPLACE FUNCTION public.contribute_p_weg_x(p_micro_p bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  v_avail bigint; v_needed bigint := p_micro_p; v_taken bigint; v_total bigint := 0; r record;
  v_eur numeric(12,6);
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  -- EA12: candado real — en early_access no hay cobros ni cómputo fiscal
  PERFORM public.internal_assert_production_payments();
  IF p_micro_p IS NULL OR p_micro_p <= 0 THEN RAISE EXCEPTION 'MICRO_P_POSITIVE_REQUIRED'; END IF;
  SELECT COALESCE(SUM(micro_p_remaining), 0) INTO v_avail FROM (
    SELECT micro_p_remaining FROM public.p_lots
     WHERE user_id = v_uid AND state = 'UNMATURED' AND mission_verified = true AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
    UNION ALL
    SELECT micro_p_remaining FROM public.p_lots
     WHERE user_id = v_uid AND state = 'MATURED_STAGE_A' AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
  ) s;
  IF v_needed > v_avail THEN
    RAISE EXCEPTION 'WEG_X_INSUFFICIENT: % micro-P > % disponibles (UNMATURED verificados + STAGE_A; STAGE_B rechazado)', v_needed, v_avail;
  END IF;
  -- 1) UNMATURED verificados, LIFO, evento EARLY_MATURATION
  FOR r IN SELECT id, micro_p_remaining FROM public.p_lots
           WHERE user_id = v_uid AND state = 'UNMATURED' AND mission_verified = true AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
           ORDER BY earned_at DESC FOR UPDATE LOOP
    EXIT WHEN v_needed <= 0;
    v_taken := LEAST(r.micro_p_remaining, v_needed);
    UPDATE public.p_lots SET micro_p_remaining = micro_p_remaining - v_taken WHERE id = r.id;
    INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, eur_tax_value, metadata)
    VALUES (v_uid, r.id, -v_taken, 'UNMATURED', 'UNMATURED', 'EARLY_MATURATION',
            public.internal_micro_p_to_eur(v_taken), jsonb_build_object('weg', 'WEG_X', 'anonymous_pool', true));
    v_needed := v_needed - v_taken; v_total := v_total + v_taken;
  END LOOP;
  -- 2) MATURED_STAGE_A, FIFO
  FOR r IN SELECT id, micro_p_remaining FROM public.p_lots
           WHERE user_id = v_uid AND state = 'MATURED_STAGE_A' AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
           ORDER BY matures_at ASC FOR UPDATE LOOP
    EXIT WHEN v_needed <= 0;
    v_taken := LEAST(r.micro_p_remaining, v_needed);
    UPDATE public.p_lots SET micro_p_remaining = micro_p_remaining - v_taken WHERE id = r.id;
    INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, eur_tax_value, metadata)
    VALUES (v_uid, r.id, -v_taken, 'MATURED_STAGE_A', 'MATURED_STAGE_A', 'WEG_X_CONTRIBUTION',
            public.internal_micro_p_to_eur(v_taken), jsonb_build_object('weg', 'WEG_X', 'anonymous_pool', true));
    v_needed := v_needed - v_taken; v_total := v_total + v_taken;
  END LOOP;
  IF v_needed > 0 THEN RAISE EXCEPTION 'WEG_X_INSUFFICIENT_STAGE_B_FORBIDDEN'; END IF;
  v_eur := public.internal_micro_p_to_eur(v_total);
  -- Caja colectiva anónima: SIN parámetro de destinatario (cero P2P / ZAG)
  INSERT INTO public.welcome_sponsorship_pool (delta_eur, direction, donor_or_newcomer_id)
  VALUES (v_eur, 'WEG_X_INFLOW', v_uid);
  -- Solo XP para el donante (0 P), vía motor XP oficial
  PERFORM public.internal_award_pillar_xp(
    v_uid, 'community', GREATEST(1, (v_total / v_mpp)::int), 'WEG_X',
    'weg_x:' || v_uid::text || ':' || v_total::text || ':' || to_char(NOW(), 'YYYYMMDDHH24MISS'));
  RETURN jsonb_build_object('ok', true, 'contributed_micro_p', v_total, 'pool_eur', v_eur,
    'pool', 'welcome_sponsorship_pool', 'recipient', NULL,
    'points_granted_to_donor', 0, 'xp_only', true);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.contribute_p_weg_x(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contribute_p_weg_x(bigint) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 5) Storage buckets 'land-dollars' y 'exchange-products' + RLS
--    idempotentes (lectura pública; escritura autenticada acotada al
--    propio usuario en land-dollars y a public.is_admin() en
--    exchange-products), acordes a useLandDollar.js y ContentManagement.jsx.
-- ------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES
  ('land-dollars', 'land-dollars', true),
  ('exchange-products', 'exchange-products', true)
ON CONFLICT (id) DO UPDATE SET public = EXCLUDED.public;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'land_dollars_public_read') THEN
    EXECUTE 'CREATE POLICY "land_dollars_public_read" ON storage.objects FOR SELECT TO public USING (bucket_id = ''land-dollars'')';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'land_dollars_owner_insert') THEN
    EXECUTE 'CREATE POLICY "land_dollars_owner_insert" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = ''land-dollars'' AND owner = auth.uid() AND name LIKE (auth.uid()::text || ''/%''))';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'land_dollars_owner_update') THEN
    EXECUTE 'CREATE POLICY "land_dollars_owner_update" ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = ''land-dollars'' AND owner = auth.uid() AND name LIKE (auth.uid()::text || ''/%'')) WITH CHECK (bucket_id = ''land-dollars'' AND owner = auth.uid() AND name LIKE (auth.uid()::text || ''/%''))';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'land_dollars_owner_delete') THEN
    EXECUTE 'CREATE POLICY "land_dollars_owner_delete" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = ''land-dollars'' AND owner = auth.uid() AND name LIKE (auth.uid()::text || ''/%''))';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'exchange_products_public_read') THEN
    EXECUTE 'CREATE POLICY "exchange_products_public_read" ON storage.objects FOR SELECT TO public USING (bucket_id = ''exchange-products'')';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'exchange_products_admin_insert') THEN
    EXECUTE 'CREATE POLICY "exchange_products_admin_insert" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = ''exchange-products'' AND public.is_admin())';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'exchange_products_admin_update') THEN
    EXECUTE 'CREATE POLICY "exchange_products_admin_update" ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = ''exchange-products'' AND public.is_admin()) WITH CHECK (bucket_id = ''exchange-products'' AND public.is_admin())';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'exchange_products_admin_delete') THEN
    EXECUTE 'CREATE POLICY "exchange_products_admin_delete" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = ''exchange-products'' AND public.is_admin())';
  END IF;
END $$;
