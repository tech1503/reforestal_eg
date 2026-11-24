BEGIN;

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
    v_idem_key text;
    v_idem_id uuid;
    v_ledger_id bigint;
    v_new_balance integer;
    v_amount constant integer := 100;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'AUTH_REQUIRED';
    END IF;

    v_idem_key := COALESCE(NULLIF(btrim(COALESCE(p_idempotency_key, '')), ''), 'golden_hour_endowment:' || v_uid::text);

    INSERT INTO public.ic_emission_idempotency (user_id, idempotency_key)
    VALUES (v_uid, v_idem_key)
    ON CONFLICT (user_id, idempotency_key) DO NOTHING
    RETURNING id INTO v_idem_id;

    IF v_idem_id IS NULL THEN
        SELECT e.ledger_id
        INTO v_ledger_id
        FROM public.ic_emission_idempotency e
        WHERE e.user_id = v_uid
          AND e.idempotency_key = v_idem_key;

        RETURN jsonb_build_object(
            'status', 'duplicate',
            'idempotency_key', v_idem_key,
            'ledger_id', v_ledger_id,
            'balance', COALESCE((SELECT balance FROM public.impact_credits WHERE user_id = v_uid), 0)
        );
    END IF;

    INSERT INTO public.impact_credits (user_id, balance, updated_at)
    VALUES (v_uid, v_amount, now())
    ON CONFLICT (user_id) DO UPDATE
        SET balance = public.impact_credits.balance + EXCLUDED.balance,
            updated_at = now()
    RETURNING balance INTO v_new_balance;

    INSERT INTO public.ic_ledger (user_id, amount, source, metadata, tax_origin, created_at)
    VALUES (v_uid, v_amount, 'golden_hour_endowment', jsonb_build_object('user_id', v_uid::text, 'idempotency_key', v_idem_key), 'SELF_REBATE', now())
    RETURNING id INTO v_ledger_id;

    UPDATE public.ic_emission_idempotency
    SET ledger_id = v_ledger_id
    WHERE id = v_idem_id;

    RETURN jsonb_build_object(
        'status', 'ok',
        'user_id', v_uid,
        'amount', v_amount,
        'balance', v_new_balance,
        'tax_origin', 'SELF_REBATE',
        'ledger_id', v_ledger_id,
        'idempotency_key', v_idem_key
    );
END;
$onboarding$;

REVOKE ALL ON FUNCTION public.complete_onboarding(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_onboarding(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.submit_genesis_quest(
    p_user_id uuid,
    p_profile_result text,
    p_session_id text,
    p_idempotency_key text DEFAULT NULL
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
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'AUTH_REQUIRED';
    END IF;

    IF p_user_id <> v_uid THEN
        RAISE EXCEPTION 'FORBIDDEN';
    END IF;

    IF p_profile_result IS NULL OR p_profile_result NOT IN ('Ambiente', 'Colaboracion', 'Datos_solidos') THEN
        RAISE EXCEPTION 'INVALID_PROFILE_RESULT';
    END IF;

    v_idem_key := COALESCE(NULLIF(btrim(COALESCE(p_idempotency_key, '')), ''), 'genesis_quest:' || p_user_id::text);

    INSERT INTO public.ic_emission_idempotency (user_id, idempotency_key)
    VALUES (p_user_id, v_idem_key)
    ON CONFLICT (user_id, idempotency_key) DO NOTHING
    RETURNING id INTO v_idem_id;

    IF v_idem_id IS NULL THEN
        SELECT e.ledger_id
        INTO v_ledger_id
        FROM public.ic_emission_idempotency e
        WHERE e.user_id = p_user_id
          AND e.idempotency_key = v_idem_key;

        RETURN jsonb_build_object(
            'status', 'duplicate',
            'idempotency_key', v_idem_key,
            'ledger_id', v_ledger_id,
            'balance', COALESCE((SELECT balance FROM public.impact_credits WHERE user_id = p_user_id), 0)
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

    UPDATE public.ic_emission_idempotency
    SET ledger_id = v_ledger_id
    WHERE id = v_idem_id;

    INSERT INTO public.founding_pioneer_metrics (
        user_id,
        reputation_score,
        total_impact_credits_earned,
        genesis_quest_completed,
        genesis_quest_completion_date,
        updated_at
    ) VALUES (
        p_user_id,
        0,
        v_reward,
        true,
        now(),
        now()
    )
    ON CONFLICT (user_id) DO UPDATE SET
        reputation_score = COALESCE(public.founding_pioneer_metrics.reputation_score, 0) + 0,
        total_impact_credits_earned = COALESCE(public.founding_pioneer_metrics.total_impact_credits_earned, 0) + v_reward,
        genesis_quest_completed = true,
        genesis_quest_completion_date = now(),
        updated_at = now();

    RETURN jsonb_build_object(
        'status', 'ok',
        'user_id', p_user_id,
        'amount', v_reward,
        'balance', v_new_balance,
        'tax_origin', 'SELF_REBATE',
        'ledger_id', v_ledger_id,
        'idempotency_key', v_idem_key
    );
END;
$genesis$;

REVOKE ALL ON FUNCTION public.submit_genesis_quest(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_genesis_quest(uuid, text, text, text) TO authenticated, service_role;

COMMIT;
