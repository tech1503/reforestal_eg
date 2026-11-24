BEGIN;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.ic_ledger
        WHERE source IN ('golden_hour_endowment', 'genesis_quest')
        GROUP BY user_id, source
        HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'P0_PREFLIGHT_DUPLICATE_ONE_TIME_EMISSIONS';
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_ic_ledger_one_time_sources
    ON public.ic_ledger (user_id, source)
    WHERE source IN ('golden_hour_endowment', 'genesis_quest');

CREATE OR REPLACE FUNCTION public.check_profile_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $function$
DECLARE
    v_privileged boolean;
BEGIN
    v_privileged := current_user::text IN (
        'postgres',
        'service_role',
        'supabase_admin',
        'supabase_auth_admin'
    ) OR public.is_admin_safe();

    IF v_privileged THEN
        RETURN NEW;
    END IF;

    IF NEW.role IS DISTINCT FROM OLD.role THEN
        RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: role cannot be changed';
    END IF;

    IF NEW.prepaid_ld_credits IS DISTINCT FROM OLD.prepaid_ld_credits THEN
        RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: prepaid_ld_credits cannot be changed';
    END IF;

    IF NEW.membership_stage IS DISTINCT FROM OLD.membership_stage THEN
        RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: membership_stage cannot be changed directly';
    END IF;

    IF NEW.referrer_id IS DISTINCT FROM OLD.referrer_id THEN
        RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: referrer_id cannot be changed directly';
    END IF;

    IF NEW.referral_code IS DISTINCT FROM OLD.referral_code THEN
        RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: referral_code cannot be changed directly';
    END IF;

    IF NEW.personal_ld_points_cap IS NULL OR NEW.personal_ld_points_cap < 0 THEN
        RAISE EXCEPTION 'INVALID_PERSONAL_LD_POINTS_CAP';
    END IF;

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.check_profile_escalation() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.harvest_mature_dm2(p_shares_count integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $harvest$
DECLARE
    v_uid uuid := auth.uid();
    v_required integer;
    v_maturity_days constant integer := 90;
    v_mature_available integer;
    v_spend_id bigint;
    v_need integer;
    v_take integer;
    v_alloc_count integer := 0;
    v_allocations jsonb := '[]'::jsonb;
    v_conversion_id uuid;
    v_lot record;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'AUTH_REQUIRED';
    END IF;

    IF p_shares_count IS NULL OR p_shares_count <= 0 THEN
        RAISE EXCEPTION 'INVALID_SHARES_COUNT';
    END IF;

    IF p_shares_count > 1000000 THEN
        RAISE EXCEPTION 'INVALID_SHARES_COUNT';
    END IF;

    v_required := p_shares_count * 100;

    PERFORM pg_advisory_xact_lock(hashtextextended(v_uid::text, 72614));

    SELECT COALESCE(SUM(d.remaining_amount), 0)
    INTO v_mature_available
    FROM public.wallet_lifo_distributed_lots(v_uid, v_maturity_days, NULL) d
    WHERE d.is_mature;

    IF v_mature_available < v_required THEN
        RAISE EXCEPTION 'INSUFFICIENT_MATURE_POINTS: requested %, mature available %',
            v_required, v_mature_available;
    END IF;

    INSERT INTO public.ic_ledger (user_id, amount, source, metadata, tax_origin, created_at)
    VALUES (
        v_uid,
        -v_required,
        'harvest_mature_dm2',
        jsonb_build_object(
            'type', 'mature_harvest',
            'shares_count', p_shares_count,
            'mature_points_spent', v_required,
            'maturity_days', v_maturity_days
        ),
        'SELF_REBATE',
        now()
    )
    RETURNING id INTO v_spend_id;

    v_need := v_required;

    FOR v_lot IN
        SELECT d.lot_id, d.created_at, d.remaining_amount
        FROM public.wallet_lifo_distributed_lots(v_uid, v_maturity_days, v_spend_id) d
        WHERE d.is_mature
          AND d.remaining_amount > 0
        ORDER BY d.created_at ASC, d.lot_id ASC
    LOOP
        EXIT WHEN v_need <= 0;

        v_take := LEAST(v_need, v_lot.remaining_amount);

        INSERT INTO public.ic_ledger_lifo_allocations (
            spend_ledger_id,
            source_ledger_id,
            user_id,
            amount
        ) VALUES (
            v_spend_id,
            v_lot.lot_id,
            v_uid,
            v_take
        );

        v_alloc_count := v_alloc_count + 1;
        v_allocations := v_allocations || jsonb_build_object('lot_id', v_lot.lot_id, 'amount', v_take);
        v_need := v_need - v_take;
    END LOOP;

    IF v_need > 0 THEN
        RAISE EXCEPTION 'HARVEST_ALLOCATION_INCOMPLETE: missing %', v_need;
    END IF;

    UPDATE public.impact_credits
    SET balance = balance - v_required,
        updated_at = now()
    WHERE user_id = v_uid;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'IMPACT_CREDITS_ROW_MISSING';
    END IF;

    INSERT INTO public.share_conversions (
        user_id,
        shares_converted,
        mature_points_spent,
        created_at
    ) VALUES (
        v_uid,
        p_shares_count,
        v_required,
        now()
    )
    RETURNING id INTO v_conversion_id;

    RETURN jsonb_build_object(
        'status', 'ok',
        'shares_converted', p_shares_count,
        'mature_points_spent', v_required,
        'conversion_id', v_conversion_id,
        'spend_ledger_id', v_spend_id,
        'mature_available_before', v_mature_available,
        'mature_remaining_after', v_mature_available - v_required,
        'allocation_count', v_alloc_count,
        'allocations', v_allocations
    );
END;
$harvest$;

REVOKE ALL ON FUNCTION public.harvest_mature_dm2(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.harvest_mature_dm2(integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.myzel_current_grade(p_user_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $grade$
    SELECT COALESCE((
        SELECT CASE
            WHEN s.plan_type::text ILIKE '%palad%' THEN 4
            WHEN s.plan_type::text ILIKE '%campe%' THEN 3
            WHEN s.plan_type::text ILIKE '%guardi%' THEN 2
            ELSE 1
        END
        FROM public.subscriptions s
        WHERE s.user_id = p_user_id
          AND s.status::text = 'active'
          AND (s.end_date IS NULL OR s.end_date > now())
        ORDER BY CASE
            WHEN s.plan_type::text ILIKE '%palad%' THEN 4
            WHEN s.plan_type::text ILIKE '%campe%' THEN 3
            WHEN s.plan_type::text ILIKE '%guardi%' THEN 2
            ELSE 1
        END DESC
        LIMIT 1
    ), 1)::integer;
$grade$;

REVOKE ALL ON FUNCTION public.myzel_current_grade(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.myzel_current_grade(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.enforce_mission_access()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $mission$
DECLARE
    v_mission record;
    v_grade integer;
    v_cost integer;
BEGIN
    SELECT status, grade_unlock, points_cost
    INTO v_mission
    FROM public.genesis_missions
    WHERE id = NEW.mission_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'MISSION_NOT_FOUND';
    END IF;

    IF COALESCE(v_mission.status, 'inactive') <> 'active' THEN
        RAISE EXCEPTION 'MISSION_NOT_ACTIVE';
    END IF;

    v_grade := public.myzel_current_grade(NEW.user_id);

    IF COALESCE(v_mission.grade_unlock, 1) > v_grade THEN
        RAISE EXCEPTION 'GRADE_LOCKED: mission requires grade %, user has %',
            v_mission.grade_unlock, v_grade;
    END IF;

    v_cost := COALESCE(v_mission.points_cost, 0);

    IF v_cost > 0
       AND COALESCE(auth.role(), '') <> 'service_role'
       AND NOT public.is_admin_safe()
    THEN
        PERFORM public.wallet_lifo_deduct(
            NEW.user_id,
            v_cost,
            'mission_entry',
            jsonb_build_object(
                'mission_id', NEW.mission_id,
                'response_id', NEW.id,
                'via', 'user_quest_responses'
            ),
            90
        );
    END IF;

    RETURN NEW;
END;
$mission$;

REVOKE ALL ON FUNCTION public.enforce_mission_access() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_mission_access() TO service_role;

DROP TRIGGER IF EXISTS trg_enforce_mission_access ON public.user_quest_responses;
CREATE TRIGGER trg_enforce_mission_access
    BEFORE INSERT ON public.user_quest_responses
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_mission_access();

COMMIT;
