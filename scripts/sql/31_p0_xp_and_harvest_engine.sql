BEGIN;

-- ============================================================
-- 31. P0-04: Motor XP (Suelo Consolidado) + Cosecha de dm2
-- ============================================================

-- 1) xp_award_log (idempotencia interna de XP)
CREATE TABLE IF NOT EXISTS public.xp_award_log (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    pillar text NOT NULL CHECK (pillar IN ('environment','data','community')),
    amount integer NOT NULL CHECK (amount > 0),
    source text NOT NULL,
    idempotency_key text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, idempotency_key)
);

ALTER TABLE public.xp_award_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS xp_award_log_select_own ON public.xp_award_log;
CREATE POLICY xp_award_log_select_own ON public.xp_award_log
    FOR SELECT TO authenticated
    USING (user_id = auth.uid());

REVOKE ALL ON public.xp_award_log FROM anon, authenticated;
GRANT SELECT ON public.xp_award_log TO authenticated;
GRANT ALL ON public.xp_award_log TO service_role;

-- 2) internal_award_pillar_xp (solo service_role / funciones internas)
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
    v_bonus integer := 0;
    v_bonus_idem text;
    v_ledger_id bigint;
    v_new_balance integer;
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
        RETURN jsonb_build_object('status','duplicate','idempotency_key',p_idempotency_key);
    END IF;

    SELECT COALESCE(xp,0) INTO v_old_xp
    FROM public.user_xp WHERE user_id = p_user_id AND pillar = p_pillar;

    INSERT INTO public.user_xp (user_id, pillar, xp, updated_at)
    VALUES (p_user_id, p_pillar, p_amount, now())
    ON CONFLICT (user_id, pillar) DO UPDATE
        SET xp = public.user_xp.xp + EXCLUDED.xp,
            updated_at = now();

    v_new_xp := v_old_xp + p_amount;

    SELECT COALESCE((SELECT level FROM public.xp_level_thresholds WHERE xp_required <= v_old_xp ORDER BY xp_required DESC LIMIT 1),1)
    INTO v_old_level;
    SELECT COALESCE((SELECT level FROM public.xp_level_thresholds WHERE xp_required <= v_new_xp ORDER BY xp_required DESC LIMIT 1),1)
    INTO v_new_level;

    IF v_new_level > v_old_level THEN
        SELECT COALESCE(level_up_bonus_points,0) INTO v_bonus
        FROM public.xp_level_thresholds WHERE level = v_new_level;
        IF COALESCE(v_bonus,0) > 0 THEN
            v_bonus_idem := 'level_up:' || p_user_id::text || ':' || p_pillar || ':' || v_new_level::text;
            INSERT INTO public.xp_award_log (user_id, pillar, amount, source, idempotency_key)
            VALUES (p_user_id, p_pillar, v_bonus, 'level_up_bonus', v_bonus_idem)
            ON CONFLICT (user_id, idempotency_key) DO NOTHING
            RETURNING id INTO v_idem_id;

            IF v_idem_id IS NOT NULL THEN
                INSERT INTO public.impact_credits (user_id, balance, updated_at)
                VALUES (p_user_id, v_bonus, now())
                ON CONFLICT (user_id) DO UPDATE
                    SET balance = public.impact_credits.balance + EXCLUDED.balance,
                        updated_at = now()
                RETURNING balance INTO v_new_balance;

                INSERT INTO public.ic_ledger (user_id, amount, source, metadata, tax_origin, created_at)
                VALUES (p_user_id, v_bonus, 'level_up', jsonb_build_object('pillar',p_pillar,'level',v_new_level,'idempotency_key',v_bonus_idem), 'SELF_REBATE', now())
                RETURNING id INTO v_ledger_id;
            ELSE
                v_bonus := 0;
            END IF;
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'status','ok',
        'pillar',p_pillar,
        'amount',p_amount,
        'pillar_xp',v_new_xp,
        'level',v_new_level,
        'level_up_bonus',COALESCE(v_bonus,0)
    );
END;
$xp$;

REVOKE ALL ON FUNCTION public.internal_award_pillar_xp(uuid,text,integer,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_award_pillar_xp(uuid,text,integer,text,text) TO service_role;

-- 3) RLS user_xp
ALTER TABLE public.user_xp ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_xp_select_own ON public.user_xp;
CREATE POLICY user_xp_select_own ON public.user_xp
    FOR SELECT TO authenticated
    USING (user_id = auth.uid());

REVOKE INSERT, UPDATE, DELETE ON public.user_xp FROM anon, authenticated;
GRANT SELECT ON public.user_xp TO authenticated;
GRANT ALL ON public.user_xp TO service_role;

DROP FUNCTION IF EXISTS public.submit_genesis_quest(uuid, text, text, text);

-- 4) submit_genesis_quest: aÃ±adir p_answers + otorgar XP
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
    v_idem_key text;
    v_idem_id uuid;
    v_ledger_id bigint;
    v_new_balance integer;
    v_reward constant integer := 100;
    v_pillars text[] := ARRAY[]::text[];
    v_key text;
    v_val text;
    v_pillar text;
    v_i integer;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
    IF p_user_id <> v_uid THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
    IF p_profile_result IS NULL OR p_profile_result NOT IN ('Ambiente','Colaboracion','Datos_solidos') THEN
        RAISE EXCEPTION 'INVALID_PROFILE_RESULT';
    END IF;

    v_idem_key := COALESCE(NULLIF(btrim(COALESCE(p_idempotency_key, '')), ''), 'genesis_quest:' || p_user_id::text);

    INSERT INTO public.ic_emission_idempotency (user_id, idempotency_key)
    VALUES (p_user_id, v_idem_key)
    ON CONFLICT (user_id, idempotency_key) DO NOTHING
    RETURNING id INTO v_idem_id;

    IF v_idem_id IS NULL THEN
        SELECT e.ledger_id INTO v_ledger_id
        FROM public.ic_emission_idempotency e
        WHERE e.user_id = p_user_id AND e.idempotency_key = v_idem_key;

        RETURN jsonb_build_object(
            'status','duplicate',
            'idempotency_key', v_idem_key,
            'ledger_id', v_ledger_id,
            'balance', COALESCE((SELECT balance FROM public.impact_credits WHERE user_id = p_user_id),0)
        );
    END IF;

    INSERT INTO public.genesis_quest_attempts (user_id, profile_result, session_id)
    VALUES (p_user_id, p_profile_result, p_session_id);

    INSERT INTO public.impact_credits (user_id, balance, updated_at)
    VALUES (p_user_id, v_reward, now())
    ON CONFLICT (user_id) DO UPDATE
        SET balance = public.impact_credits.balance + EXCLUDED.balance,
            updated_at = now()
    RETURNING balance INTO v_new_balance;

    INSERT INTO public.ic_ledger (user_id, amount, source, metadata, tax_origin, created_at)
    VALUES (p_user_id, v_reward, 'genesis_quest', jsonb_build_object('user_id', p_user_id::text, 'idempotency_key', v_idem_key, 'profile_result', p_profile_result), 'SELF_REBATE', now())
    RETURNING id INTO v_ledger_id;

    UPDATE public.ic_emission_idempotency SET ledger_id = v_ledger_id WHERE id = v_idem_id;

    INSERT INTO public.founding_pioneer_metrics (user_id, reputation_score, total_impact_credits_earned, genesis_quest_completed, genesis_quest_completion_date, updated_at)
    VALUES (p_user_id, 0, v_reward, true, now(), now())
    ON CONFLICT (user_id) DO UPDATE SET
        reputation_score = COALESCE(public.founding_pioneer_metrics.reputation_score,0) + 0,
        total_impact_credits_earned = COALESCE(public.founding_pioneer_metrics.total_impact_credits_earned,0) + v_reward,
        genesis_quest_completed = true,
        genesis_quest_completion_date = now(),
        updated_at = now();

    -- XP: +20 environment base + 5 por cada pilar elegido
    PERFORM public.internal_award_pillar_xp(p_user_id, 'environment', 20, 'genesis_quest', 'genesis_xp_base:' || p_user_id::text);

    IF p_answers IS NOT NULL AND jsonb_typeof(p_answers) = 'object' THEN
        FOR v_key IN SELECT jsonb_object_keys(p_answers) LOOP
            v_val := lower(btrim(COALESCE(p_answers ->> v_key, '')));
            v_pillar := CASE v_val
                WHEN 'ambiente' THEN 'environment'
                WHEN 'colaboracion' THEN 'community'
                WHEN 'datos_solidos' THEN 'data'
                WHEN 'environment' THEN 'environment'
                WHEN 'community' THEN 'community'
                WHEN 'data' THEN 'data'
                ELSE NULL
            END;
            IF v_pillar IS NOT NULL AND NOT (v_pillar = ANY(v_pillars)) THEN
                v_pillars := array_append(v_pillars, v_pillar);
            END IF;
        END LOOP;
    END IF;

    IF array_length(v_pillars, 1) IS NULL THEN
        v_pillar := CASE p_profile_result
            WHEN 'Ambiente' THEN 'environment'
            WHEN 'Colaboracion' THEN 'community'
            WHEN 'Datos_solidos' THEN 'data'
            ELSE 'environment'
        END;
        v_pillars := ARRAY[v_pillar];
    END IF;

    FOR v_i IN 1..array_length(v_pillars, 1) LOOP
        PERFORM public.internal_award_pillar_xp(p_user_id, v_pillars[v_i], 5, 'genesis_quest', 'genesis_xp_pillar:' || p_user_id::text || ':' || v_pillars[v_i]);
    END LOOP;

    RETURN jsonb_build_object(
        'status','ok',
        'user_id',p_user_id,
        'amount',v_reward,
        'balance',v_new_balance,
        'tax_origin','SELF_REBATE',
        'ledger_id',v_ledger_id,
        'idempotency_key',v_idem_key
    );
END;
$genesis$;

REVOKE ALL ON FUNCTION public.submit_genesis_quest(uuid,text,text,text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_genesis_quest(uuid,text,text,text,jsonb) TO authenticated, service_role;

-- 5) harvest_mature_dm2
CREATE OR REPLACE FUNCTION public.harvest_mature_dm2(p_shares_count integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $harvest$
DECLARE
    v_uid uuid := auth.uid();
    v_required integer;
    v_deducted integer;
    v_conversion_id uuid;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
    IF p_shares_count IS NULL OR p_shares_count <= 0 THEN RAISE EXCEPTION 'INVALID_SHARES_COUNT'; END IF;
    v_required := p_shares_count * 100;

    v_deducted := public.spend_points_lifo(v_uid, v_required);
    IF v_deducted < v_required THEN
        RAISE EXCEPTION 'INSUFFICIENT_MATURE_POINTS';
    END IF;

    INSERT INTO public.share_conversions (user_id, shares_converted, mature_points_spent, created_at)
    VALUES (v_uid, p_shares_count, v_required, now())
    RETURNING id INTO v_conversion_id;

    RETURN jsonb_build_object(
        'status','ok',
        'shares_converted', p_shares_count,
        'mature_points_spent', v_required,
        'conversion_id', v_conversion_id
    );
END;
$harvest$;

REVOKE ALL ON FUNCTION public.harvest_mature_dm2(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.harvest_mature_dm2(integer) TO authenticated, service_role;

-- 6) Triggers XP automÃ¡tico
CREATE OR REPLACE FUNCTION public.trg_xp_on_padrino_grade1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $t$
BEGIN
    IF NEW.source = 'padrino_grade1' THEN
        PERFORM public.internal_award_pillar_xp(
            NEW.user_id,
            'community',
            25,
            'claim_padrino_grade1',
            'padrino_xp:' || COALESCE(NEW.metadata->>'ahijado_id', NEW.id::text)
        );
    END IF;
    RETURN NEW;
END;
$t$;

DROP TRIGGER IF EXISTS trg_xp_on_padrino_grade1 ON public.ic_ledger;
CREATE TRIGGER trg_xp_on_padrino_grade1
    AFTER INSERT ON public.ic_ledger
    FOR EACH ROW
    WHEN (NEW.source = 'padrino_grade1')
    EXECUTE FUNCTION public.trg_xp_on_padrino_grade1();

CREATE OR REPLACE FUNCTION public.trg_xp_on_mission_response()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $t$
DECLARE
    v_skill text;
    v_pillar text;
    v_xp integer;
BEGIN
    IF NEW.review_status IS DISTINCT FROM 'auto_approved' THEN RETURN NEW; END IF;

    SELECT skill_category, COALESCE(reputation_reward,0)::integer
    INTO v_skill, v_xp
    FROM public.genesis_missions WHERE id = NEW.mission_id;

    v_pillar := CASE v_skill
        WHEN 'community' THEN 'community'
        WHEN 'it' THEN 'data'
        WHEN 'environment' THEN 'environment'
        WHEN 'ambiente' THEN 'environment'
        ELSE 'environment'
    END;

    IF v_xp > 0 THEN
        PERFORM public.internal_award_pillar_xp(
            NEW.user_id,
            v_pillar,
            v_xp,
            'submit_mission_response',
            'mission_xp:' || NEW.id::text
        );
    END IF;
    RETURN NEW;
END;
$t$;

DROP TRIGGER IF EXISTS trg_xp_on_mission_response ON public.user_quest_responses;
CREATE TRIGGER trg_xp_on_mission_response
    AFTER INSERT ON public.user_quest_responses
    FOR EACH ROW
    WHEN (NEW.review_status = 'auto_approved')
    EXECUTE FUNCTION public.trg_xp_on_mission_response();

COMMIT;
