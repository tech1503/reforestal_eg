-- ============================================================
-- 20261124010000_p0_myzel_lifo_and_harvest.sql
-- FASE 1 (no destructiva): capa P0 de RPCs usada por el frontend.
-- Consolida, en orden estricto e idempotente (CREATE OR REPLACE /
-- CREATE TABLE IF NOT EXISTS), los scripts:
--   26_wallet_lifo_deduct.sql        (wallet_lifo_deduct + lots)
--   28_mission_myzel_dispersion.sql  (submit_mission_response + dispersión Myzel)
--   30_p0_complete_onboarding_rpc.sql(complete_onboarding + submit_genesis_quest)
--   31_p0_xp_and_harvest_engine.sql  (harvest_mature_dm2 + motor XP)
--   32_p0_security_hardening.sql     (hardening de permisos / REVOKE a anon)
-- NO contiene ningún DROP TABLE ni DROP FUNCTION sobre esquemas legacy
-- (referrals, mlm_*, beneficios_startnext): eso es Fase 3.
-- Los BEGIN;/COMMIT; internos se omiten porque Supabase ya envuelve
-- cada migración en una transacción.
-- ============================================================

-- ===== 26_wallet_lifo_deduct.sql =====
-- ============================================================
-- 26_wallet_lifo_deduct.sql
-- PASO 4 — Tokenomics / REQ-02 (Cartera de 3 cuentas) / REQ-08 (LIFO)
--
-- RPC `wallet_lifo_deduct`: deducción estricta LIFO para senkes digitales.
--   · Extrae EXCLUSIVAMENTE puntos inmaduros (< 90 días), del más reciente al
--     más antiguo (created_at DESC, id DESC). Criterio de Aceptación 3:
--     los puntos antiguos (>= 90 días) conservan su maduración inalterada.
--   · Ledger append-only: el gasto se registra como asiento negativo en
--     ic_ledger y se acota a sus lots de origen vía la tabla
--     public.ic_ledger_lifo_allocations (auditoría exacta por lot).
--   · Los gastos legacy sin allocations (spend_ic / spend_points_lifo) se
--     reparten newest-first sobre los lots al leer, para mantener consistencia
--     con la agregación de public.financial_context_view (21_ledger_lifo.sql),
--     que NO se modifica.
--
-- Espejo funcional (TDD): src/utils/lifoEngine.js + src/tests/lifoEngine.test.js.
-- Cualquier cambio aquí debe replicarse allí.
--
-- Orden de aplicación: DESPUÉS de 21_ledger_lifo.sql y 24_core_rpcs.sql.
-- No se ejecuta automáticamente: revisar y aplicar manualmente en Staging.
-- ============================================================


-- 1. Tabla de allocations LIFO (append-only, 1 fila por porción de lot consumida)
CREATE TABLE IF NOT EXISTS public.ic_ledger_lifo_allocations (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    spend_ledger_id BIGINT NOT NULL REFERENCES public.ic_ledger(id) ON DELETE CASCADE,
    source_ledger_id BIGINT NOT NULL REFERENCES public.ic_ledger(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    amount INTEGER NOT NULL CHECK (amount > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_lifo_alloc_spend ON public.ic_ledger_lifo_allocations (spend_ledger_id);
CREATE INDEX IF NOT EXISTS idx_lifo_alloc_source ON public.ic_ledger_lifo_allocations (source_ledger_id);
CREATE INDEX IF NOT EXISTS idx_lifo_alloc_user ON public.ic_ledger_lifo_allocations (user_id);

ALTER TABLE public.ic_ledger_lifo_allocations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ic_ledger_lifo_allocations_select_own_or_admin ON public.ic_ledger_lifo_allocations;
CREATE POLICY ic_ledger_lifo_allocations_select_own_or_admin
    ON public.ic_ledger_lifo_allocations
    FOR SELECT
    USING (user_id = auth.uid() OR public.is_admin_safe());

REVOKE ALL ON TABLE public.ic_ledger_lifo_allocations FROM anon, authenticated;
GRANT SELECT ON TABLE public.ic_ledger_lifo_allocations TO authenticated;

-- 2. Función interna: lots positivos distribuidos newest-first.
--    rem_pre = amount - allocations explícitas del lot.
--    Sobre rem_pre se reparte, newest-first, el gasto legacy no trazado
--    (asientos negativos sin allocations) con el clamp
--    GREATEST(0, LEAST(rem_pre, unallocated_spend - newer_rem)).
--    p_exclude_spend_id permite excluir el asiento negativo recién insertado
--    por wallet_lifo_deduct para que el snapshot sea coherente con la
--    comprobación de disponibilidad previa.
CREATE OR REPLACE FUNCTION public.wallet_lifo_distributed_lots(
    p_user_id UUID,
    p_maturity_days INTEGER DEFAULT 90,
    p_exclude_spend_id BIGINT DEFAULT NULL
)
RETURNS TABLE(
    lot_id BIGINT,
    created_at TIMESTAMPTZ,
    original_amount INTEGER,
    allocated_amount INTEGER,
    unallocated_burn INTEGER,
    remaining_amount INTEGER,
    is_mature BOOLEAN,
    days_to_maturity INTEGER,
    matures_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $dist$
WITH pos AS (
    SELECT
        l.id AS lot_id,
        l.created_at,
        l.amount::INTEGER AS original_amount,
        COALESCE(a.allocated, 0)::INTEGER AS allocated_amount,
        GREATEST(0, l.amount - COALESCE(a.allocated, 0))::INTEGER AS rem_pre
    FROM public.ic_ledger l
    LEFT JOIN (
        SELECT source_ledger_id, SUM(amount) AS allocated
        FROM public.ic_ledger_lifo_allocations
        GROUP BY source_ledger_id
    ) a ON a.source_ledger_id = l.id
    WHERE l.user_id = p_user_id
      AND l.amount > 0
),
unalloc AS (
    SELECT COALESCE(SUM(-l.amount), 0)::INTEGER AS unallocated_spend
    FROM public.ic_ledger l
    WHERE l.user_id = p_user_id
      AND l.amount < 0
      AND l.id IS DISTINCT FROM p_exclude_spend_id
      AND NOT EXISTS (
          SELECT 1
          FROM public.ic_ledger_lifo_allocations al
          WHERE al.spend_ledger_id = l.id
      )
),
ranked AS (
    SELECT
        p.*,
        COALESCE(SUM(p.rem_pre) OVER (
            ORDER BY p.created_at DESC, p.lot_id DESC
            ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
        ), 0)::INTEGER AS newer_rem
    FROM pos p
)
SELECT
    r.lot_id,
    r.created_at,
    r.original_amount,
    r.allocated_amount,
    LEAST(r.rem_pre, GREATEST(0, u.unallocated_spend - r.newer_rem))::INTEGER AS unallocated_burn,
    (r.rem_pre - LEAST(r.rem_pre, GREATEST(0, u.unallocated_spend - r.newer_rem)))::INTEGER AS remaining_amount,
    (r.created_at <= NOW() - make_interval(days => p_maturity_days)) AS is_mature,
    GREATEST(0, CEIL(EXTRACT(EPOCH FROM (r.created_at + make_interval(days => p_maturity_days) - NOW())) / 86400.0))::INTEGER AS days_to_maturity,
    (r.created_at + make_interval(days => p_maturity_days)) AS matures_at
FROM ranked r
CROSS JOIN unalloc u
ORDER BY r.created_at DESC, r.lot_id DESC;
$dist$;

ALTER FUNCTION public.wallet_lifo_distributed_lots(uuid, integer, bigint) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.wallet_lifo_distributed_lots(uuid, integer, bigint) FROM PUBLIC, anon, authenticated, service_role;

-- 3. RPC pública de deducción LIFO estricta (senkes digitales)
CREATE OR REPLACE FUNCTION public.wallet_lifo_deduct(
    p_user_id UUID,
    p_amount INTEGER,
    p_source TEXT DEFAULT 'lifo_digital_spend',
    p_metadata JSONB DEFAULT '{}'::jsonb,
    p_maturity_days INTEGER DEFAULT 90
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $wallet_lifo$
DECLARE
    v_uid UUID := auth.uid();
    v_source TEXT := COALESCE(NULLIF(btrim(p_source), ''), 'lifo_digital_spend');
    v_immature_available INTEGER;
    v_mature_gross INTEGER;
    v_spend_id BIGINT;
    v_need INTEGER := p_amount;
    v_take INTEGER;
    v_alloc_count INTEGER := 0;
    v_allocations JSONB := '[]'::jsonb;
    v_lot RECORD;
BEGIN
    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'USER_ID_REQUIRED';
    END IF;

    IF p_user_id IS DISTINCT FROM v_uid
       AND COALESCE(auth.role(), '') <> 'service_role'
       AND NOT public.is_admin_safe() THEN
        RAISE EXCEPTION 'FRAUD_BLOCKED: cannot deduct points from another user';
    END IF;

    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'INVALID_AMOUNT: p_amount must be a positive integer';
    END IF;

    IF p_maturity_days IS NULL OR p_maturity_days < 1 THEN
        RAISE EXCEPTION 'INVALID_MATURITY_DAYS';
    END IF;

    IF char_length(v_source) > 64 THEN
        RAISE EXCEPTION 'INVALID_SOURCE: p_source exceeds 64 characters';
    END IF;

    -- Serializa deducciones concurrentes por usuario (anti-overspend).
    PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 72613));

    -- Disponible inmaduro estricto (los maduros jamás participan).
    SELECT COALESCE(SUM(d.remaining_amount), 0)
    INTO v_immature_available
    FROM public.wallet_lifo_distributed_lots(p_user_id, p_maturity_days, NULL) d
    WHERE NOT d.is_mature;

    IF v_immature_available < p_amount THEN
        RAISE EXCEPTION 'INSUFFICIENT_IMMATURE_POINTS: requested %, immature available %. Mature points (>= % days) are never consumed by digital senkes.',
            p_amount, v_immature_available, p_maturity_days;
    END IF;

    -- Asiento negativo (senke) en el ledger inmutable.
    INSERT INTO public.ic_ledger (user_id, amount, source, metadata, created_at, tax_origin)
    VALUES (
        p_user_id,
        -p_amount,
        v_source,
        COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object('type', 'lifo_deduct', 'maturity_days', p_maturity_days),
        NOW(),
        'SELF_REBATE'
    )
    RETURNING id INTO v_spend_id;

    -- Allocación LIFO sobre el mismo snapshot pre-gasto (excluye v_spend_id).
    FOR v_lot IN
        SELECT d.lot_id, d.created_at, d.remaining_amount
        FROM public.wallet_lifo_distributed_lots(p_user_id, p_maturity_days, v_spend_id) d
        WHERE NOT d.is_mature
          AND d.remaining_amount > 0
        ORDER BY d.created_at DESC, d.lot_id DESC
    LOOP
        EXIT WHEN v_need <= 0;
        v_take := LEAST(v_need, v_lot.remaining_amount);

        INSERT INTO public.ic_ledger_lifo_allocations (spend_ledger_id, source_ledger_id, user_id, amount)
        VALUES (v_spend_id, v_lot.lot_id, p_user_id, v_take);

        v_alloc_count := v_alloc_count + 1;
        v_allocations := v_allocations || jsonb_build_object('lot_id', v_lot.lot_id, 'amount', v_take);
        v_need := v_need - v_take;
    END LOOP;

    -- Sincronizar caché (ic_ledger sigue siendo la fuente de verdad).
    UPDATE public.impact_credits
    SET balance = balance - p_amount, updated_at = NOW()
    WHERE user_id = p_user_id;

    -- Snapshot informativo de maduros (NO se consumen en este RPC).
    SELECT COALESCE(SUM(amount), 0)
    INTO v_mature_gross
    FROM public.ic_ledger
    WHERE user_id = p_user_id
      AND amount > 0
      AND created_at <= NOW() - make_interval(days => p_maturity_days);

    RETURN jsonb_build_object(
        'status', 'ok',
        'spent', p_amount,
        'spend_ledger_id', v_spend_id,
        'allocations', v_allocations,
        'allocation_count', v_alloc_count,
        'immature_available_before', v_immature_available,
        'immature_remaining_after', v_immature_available - p_amount,
        'mature_gross', v_mature_gross,
        'mature_untouched', true,
        'source', v_source
    );
END;
$wallet_lifo$;

ALTER FUNCTION public.wallet_lifo_deduct(uuid, integer, text, jsonb, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.wallet_lifo_deduct(uuid, integer, text, jsonb, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.wallet_lifo_deduct(uuid, integer, text, jsonb, integer) TO authenticated, service_role;

-- 4. Helper de lectura para la Cartera (Paneles Bolsa Verde / Bolsa Dorada).
--    Devuelve los lots inmaduros y maduros con saldo restante y días para
--    completar la maduración LIFO. Solo el propio usuario o un admin.
CREATE OR REPLACE FUNCTION public.wallet_lifo_lots(
    p_user_id UUID,
    p_maturity_days INTEGER DEFAULT 90
)
RETURNS TABLE(
    lot_id BIGINT,
    created_at TIMESTAMPTZ,
    original_amount INTEGER,
    allocated_amount INTEGER,
    unallocated_burn INTEGER,
    remaining_amount INTEGER,
    is_mature BOOLEAN,
    days_to_maturity INTEGER,
    matures_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $lots$
BEGIN
    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'USER_ID_REQUIRED';
    END IF;

    IF p_user_id IS DISTINCT FROM auth.uid()
       AND COALESCE(auth.role(), '') <> 'service_role'
       AND NOT public.is_admin_safe() THEN
        RAISE EXCEPTION 'FRAUD_BLOCKED: cannot read lots of another user';
    END IF;

    RETURN QUERY
    SELECT d.lot_id, d.created_at, d.original_amount, d.allocated_amount,
           d.unallocated_burn, d.remaining_amount, d.is_mature, d.days_to_maturity, d.matures_at
    FROM public.wallet_lifo_distributed_lots(p_user_id, p_maturity_days, NULL) d
    WHERE d.remaining_amount > 0
    ORDER BY d.created_at DESC, d.lot_id DESC;
END;
$lots$;

ALTER FUNCTION public.wallet_lifo_lots(uuid, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.wallet_lifo_lots(uuid, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.wallet_lifo_lots(uuid, integer) TO authenticated, service_role;

-- ===== 28_mission_myzel_dispersion.sql =====
-- ============================================================
-- 28_mission_myzel_dispersion.sql
-- PASO 6 — Dispersión de misiones vía submit_mission_response (REQ-06)
--
-- Redefine public.submit_mission_response para que, en un intento
-- auto-aprobado, el presupuesto de actividad se disperse
-- omnidireccionalmente por la red (myzel_distribute_activity) DENTRO de la
-- misma transacción plpgsql. Atomicidad contable estricta del ledger.
--
-- Cambios respecto a 25_mission_steps_engine.sql (sección 10 y RETURN):
--   - emit_ic (100% actor)  →  myzel_distribute_activity (50/25/12.5/6.25/6.25).
--   - Modul II, Cap. 6 (Punkte- & XP-Katalog): la recompensa de misión que se
--     muestra al usuario (credits_awarded) es el Eigenverdienst del actor (50%).
--     Por tanto el presupuesto que Topf B paga es 2× ese valor:
--         budget = floor(credits_awarded) * 2   →   actor = credits_awarded (100% de lo mostrado)
--     La red recibe otro tanto. Ejemplo: misión de 15 P mostrados ⇒ 30 P del Pool.
--   - credits_awarded conserva el valor mostrado al usuario (compat).
--     Nuevos campos: personal_credits (= abono del actor = credits_awarded),
--     network_budget (= lo que recibe la red), degree_pools, zero_waste,
--     dispersion_credits, ledger_balance.
--   - gamification_history / founding_pioneer_metrics conservan el valor
--     mostrado como histórico; ic_ledger refleja la dispersión real.
--
-- Orden: DESPUÉS de 25_mission_steps_engine.sql y 27_myzel_network.sql.
-- No se ejecuta automáticamente: revisión en Staging antes de aplicar.
-- ============================================================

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
    v_wrong integer := 0;
    v_needs_review boolean := false;
    v_normalized jsonb := '{}'::jsonb;
    v_options jsonb;
    v_poles jsonb;
    v_sum integer;
    v_opt integer;
    v_chosen_text text;
    v_correct jsonb;
    v_correct_items text[];
    v_answer_items text[];
    v_is_correct boolean;
    v_step_penalty numeric;
    v_text text;
    v_phase1 text;
    v_phase2 text;
    v_attempt integer;
    v_reward_numeric numeric;
    v_reward_int integer;
    v_review_status text;
    v_idem_key text;
    v_existing record;
    v_dispersion jsonb;
    v_personal_share integer := 0;
    v_reputation numeric;
BEGIN
    -- (1) Autenticación obligatoria
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'AUTH_REQUIRED';
    END IF;

    -- (2) Respuestas deben ser un objeto {"0": ..., "1": ...}
    IF p_responses IS NULL OR jsonb_typeof(p_responses) <> 'object' THEN
        RAISE EXCEPTION 'INVALID_RESPONSES: expected a JSON object keyed by step index';
    END IF;

    -- Serializa envíos concurrentes del mismo usuario a la misma misión
    PERFORM pg_advisory_xact_lock(hashtext(v_uid::text || ':' || p_mission_id::text));

    -- (3) Cargar misión y validar estado/ventana
    SELECT *
    INTO v_mission
    FROM public.genesis_missions
    WHERE id = p_mission_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'MISSION_NOT_FOUND';
    END IF;

    IF COALESCE(v_mission.status, 'inactive') <> 'active' THEN
        RAISE EXCEPTION 'MISSION_NOT_ACTIVE';
    END IF;

    IF v_mission.start_date IS NOT NULL AND now() < v_mission.start_date THEN
        RAISE EXCEPTION 'MISSION_NOT_STARTED';
    END IF;

    IF v_mission.end_date IS NOT NULL AND now() > v_mission.end_date THEN
        RAISE EXCEPTION 'MISSION_EXPIRED';
    END IF;

    -- (4) Idempotencia de aplicación: un intento activo por usuario+misión
    SELECT r.id, r.review_status, r.credits_awarded
    INTO v_existing
    FROM public.user_quest_responses r
    WHERE r.user_id = v_uid
      AND r.mission_id = p_mission_id
      AND r.review_status IN ('auto_approved', 'approved', 'pending')
    ORDER BY r.created_at DESC
    LIMIT 1;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'status', 'duplicate',
            'mission_id', p_mission_id,
            'review_status', v_existing.review_status,
            'credits_awarded', COALESCE(v_existing.credits_awarded, 0)
        );
    END IF;

    -- (5) Parsear steps
    v_steps := CASE
        WHEN jsonb_typeof(v_mission.steps) = 'array' THEN v_mission.steps
        ELSE '[]'::jsonb
    END;
    v_n_steps := jsonb_array_length(v_steps);
    v_base_reward := COALESCE(v_mission.impact_credit_reward, 0);

    -- (6) Validación paso a paso en el servidor
    FOR v_idx IN 0..(GREATEST(v_n_steps, 1) - 1) LOOP
        EXIT WHEN v_idx >= v_n_steps;

        v_step := v_steps -> v_idx;
        v_stype := lower(COALESCE(v_step ->> 'type', 'question'));
        v_ui := lower(COALESCE(v_step ->> 'ui_type', ''));
        v_required := COALESCE((v_step ->> 'is_required')::boolean, false);
        v_answer := p_responses -> (v_idx::text);
        v_is_correct := NULL;

        -- Pasos de contenido no se validan
        IF v_stype = 'content' THEN
            CONTINUE;
        END IF;

        -- --- OPCION MÚLTIPLE / ÚNICA --------------------------------------
        IF v_ui IN ('multiple_choice', 'single_choice') THEN
            v_options := CASE WHEN jsonb_typeof(v_step -> 'options') = 'array'
                              THEN v_step -> 'options' ELSE '[]'::jsonb END;

            IF v_answer IS NOT NULL AND jsonb_typeof(v_answer) = 'null' THEN
                v_answer := NULL; -- respuesta json 'null' se trata como ausente
            END IF;

            IF v_ui = 'multiple_choice' THEN
                IF v_answer IS NOT NULL AND jsonb_typeof(v_answer) <> 'array' THEN
                    RAISE EXCEPTION 'INVALID_OPTION: step % expects an array of option indices', v_idx;
                END IF;
                IF v_required AND (v_answer IS NULL OR jsonb_array_length(v_answer) = 0) THEN
                    RAISE EXCEPTION 'MISSING_ANSWER: step %', v_idx;
                END IF;

                IF v_answer IS NOT NULL THEN
                    SELECT COALESCE(array_agg(DISTINCT lower(trim(value)) ORDER BY lower(trim(value))), '{}')
                    INTO v_answer_items
                    FROM jsonb_array_elements_text(v_answer) AS t(value);

                    FOREACH v_chosen_text IN ARRAY v_answer_items LOOP
                        IF v_chosen_text !~ '^\d+$' OR v_chosen_text::integer >= jsonb_array_length(v_options) THEN
                            RAISE EXCEPTION 'INVALID_OPTION: step % option % out of range', v_idx, v_chosen_text;
                        END IF;
                    END LOOP;

                    v_normalized := v_normalized || jsonb_build_object(v_idx::text, to_jsonb(v_answer_items));
                ELSE
                    v_normalized := v_normalized || jsonb_build_object(v_idx::text, '[]'::jsonb);
                END IF;

                -- Calificación solo si el paso define correct_answer y hubo respuesta
                IF v_answer IS NOT NULL
                   AND v_step ? 'correct_answer' AND NULLIF(btrim(v_step ->> 'correct_answer'), '') IS NOT NULL THEN
                    v_correct := v_step -> 'correct_answer';
                    IF jsonb_typeof(v_correct) = 'array' THEN
                        SELECT COALESCE(array_agg(DISTINCT lower(trim(value)) ORDER BY lower(trim(value))), '{}')
                        INTO v_correct_items
                        FROM jsonb_array_elements_text(v_correct) AS t(value);
                    ELSE
                        v_correct_items := ARRAY[lower(trim(both '"' from v_correct::text))];
                    END IF;

                    v_is_correct := COALESCE(v_answer_items, '{}') = v_correct_items;
                    IF NOT v_is_correct THEN
                        v_wrong := v_wrong + 1;
                    END IF;
                END IF;

            ELSE -- single_choice
                IF v_answer IS NOT NULL AND jsonb_typeof(v_answer) NOT IN ('string', 'number') THEN
                    IF v_required THEN
                        RAISE EXCEPTION 'MISSING_ANSWER: step %', v_idx;
                    END IF;
                    v_answer := NULL;
                END IF;

                v_chosen_text := trim(both '"' from COALESCE(v_answer::text, ''));

                IF v_required AND v_chosen_text = '' THEN
                    RAISE EXCEPTION 'MISSING_ANSWER: step %', v_idx;
                END IF;

                IF v_chosen_text <> '' THEN
                    IF v_chosen_text !~ '^\d+$' OR v_chosen_text::integer >= jsonb_array_length(v_options) THEN
                        RAISE EXCEPTION 'INVALID_OPTION: step % option % out of range', v_idx, v_chosen_text;
                    END IF;
                    v_normalized := v_normalized || jsonb_build_object(v_idx::text, to_jsonb(v_chosen_text));
                END IF;

                IF v_chosen_text <> ''
                   AND v_step ? 'correct_answer' AND NULLIF(btrim(v_step ->> 'correct_answer'), '') IS NOT NULL THEN
                    v_is_correct := v_chosen_text = lower(trim(both '"' from (v_step -> 'correct_answer')::text));
                    IF NOT v_is_correct THEN
                        v_wrong := v_wrong + 1;
                    END IF;
                END IF;
            END IF;

        -- --- REGULADOR 100% (alias legacy circular_slider) -----------------
        ELSIF v_ui IN ('percent_regulator', 'circular_slider') THEN
            v_poles := CASE WHEN jsonb_typeof(v_step -> 'poles') = 'array'
                            THEN v_step -> 'poles' ELSE '[]'::jsonb END;
            v_sum := 0;

            IF v_answer IS NOT NULL AND jsonb_typeof(v_answer) = 'null' THEN
                v_answer := NULL; -- respuesta json 'null' se trata como ausente
            END IF;

            IF v_required AND v_answer IS NULL THEN
                RAISE EXCEPTION 'MISSING_ANSWER: step %', v_idx;
            END IF;

            IF v_answer IS NOT NULL THEN
                IF jsonb_typeof(v_answer) <> 'object' THEN
                    RAISE EXCEPTION 'INVALID_PERCENT: step % expects an object {pole: percent}', v_idx;
                END IF;

                IF EXISTS (
                    SELECT 1 FROM jsonb_object_keys(v_answer) AS t(pole_name)
                    WHERE NOT EXISTS (
                        SELECT 1 FROM jsonb_array_elements_text(v_poles) p(pole) WHERE p.pole = t.pole_name
                    )
                ) THEN
                    RAISE EXCEPTION 'INVALID_POLE: step % contains a pole outside the declared list', v_idx;
                END IF;

                FOR v_chosen_text IN SELECT jsonb_object_keys(v_answer) LOOP
                    v_text := btrim((v_answer -> v_chosen_text) #>> '{}');
                    IF v_text !~ '^\d+$' THEN
                        RAISE EXCEPTION 'INVALID_PERCENT: step % value for pole % is not an integer', v_idx, v_chosen_text;
                    END IF;
                    IF v_text::integer < 0 OR v_text::integer > 100 THEN
                        RAISE EXCEPTION 'OUT_OF_RANGE: step % pole % must be between 0 and 100', v_idx, v_chosen_text;
                    END IF;
                    v_sum := v_sum + v_text::integer;
                END LOOP;

                IF v_required AND v_sum <> 100 THEN
                    RAISE EXCEPTION 'INVALID_100_PERCENT: step % must sum exactly 100 (got %)', v_idx, v_sum;
                END IF;

                v_normalized := v_normalized || jsonb_build_object(v_idx::text, v_answer);
            END IF;

        -- --- BARÓMETRO 1..5 ESTRELLAS (alias legacy scale_5) ---------------
        ELSIF v_ui IN ('star_barometer', 'scale_5') THEN
            IF v_answer IS NULL OR jsonb_typeof(v_answer) = 'null' THEN
                IF v_required THEN
                    RAISE EXCEPTION 'MISSING_ANSWER: step %', v_idx;
                END IF;
                v_text := '';
            ELSE
                v_text := trim(both '"' from v_answer::text);
            END IF;

            IF v_text <> '' THEN
                IF v_text !~ '^[1-5](\.0+)?$' THEN
                    RAISE EXCEPTION 'OUT_OF_RANGE: step % must be an integer between 1 and 5', v_idx;
                END IF;
                v_normalized := v_normalized || jsonb_build_object(v_idx::text, to_jsonb(v_text::numeric::integer));
            END IF;

            IF v_text <> ''
               AND v_step ? 'correct_answer' AND NULLIF(btrim(v_step ->> 'correct_answer'), '') IS NOT NULL THEN
                v_is_correct := v_text = lower(trim(both '"' from (v_step -> 'correct_answer')::text));
                IF NOT v_is_correct THEN
                    v_wrong := v_wrong + 1;
                END IF;
            END IF;

        -- --- CAJA DE TEXTO LIBRE EN 2 FASES ---------------------------------
        ELSIF v_ui = 'two_phase_text' THEN
            v_phase1 := NULL;
            v_phase2 := NULL;

            IF v_answer IS NULL OR jsonb_typeof(v_answer) = 'null' THEN
                IF v_required THEN
                    RAISE EXCEPTION 'MISSING_ANSWER: step %', v_idx;
                END IF;
            ELSIF jsonb_typeof(v_answer) = 'array' THEN
                v_phase1 := btrim(COALESCE(v_answer ->> 0, ''));
                v_phase2 := btrim(COALESCE(v_answer ->> 1, ''));
            ELSIF jsonb_typeof(v_answer) = 'object' THEN
                v_phase1 := btrim(COALESCE(v_answer ->> 'phase1', ''));
                v_phase2 := btrim(COALESCE(v_answer ->> 'phase2', ''));
            ELSIF jsonb_typeof(v_answer) = 'string' THEN
                v_phase1 := btrim(v_answer #>> '{}');
                v_phase2 := '';
            ELSE
                RAISE EXCEPTION 'INVALID_TEXT: step % expects {phase1, phase2}', v_idx;
            END IF;

            IF length(COALESCE(v_phase1, '')) > 5000 OR length(COALESCE(v_phase2, '')) > 5000 THEN
                RAISE EXCEPTION 'TEXT_TOO_LONG: step % exceeds 5000 characters', v_idx;
            END IF;

            IF v_required AND (COALESCE(v_phase1, '') = '' OR COALESCE(v_phase2, '') = '') THEN
                RAISE EXCEPTION 'MISSING_ANSWER: step % requires both phases', v_idx;
            END IF;

            v_normalized := v_normalized || jsonb_build_object(
                v_idx::text,
                jsonb_build_object('phase1', COALESCE(v_phase1, ''), 'phase2', COALESCE(v_phase2, ''))
            );

            IF v_required THEN
                v_needs_review := true;
            END IF;

        -- --- TEXTO LIBRE CLÁSICO (legacy) -----------------------------------
        ELSIF v_ui = 'free_text' THEN
            v_text := btrim(COALESCE(v_answer #>> '{}', ''));

            IF v_required AND v_text = '' THEN
                RAISE EXCEPTION 'MISSING_ANSWER: step %', v_idx;
            END IF;
            IF length(v_text) > 5000 THEN
                RAISE EXCEPTION 'TEXT_TOO_LONG: step % exceeds 5000 characters', v_idx;
            END IF;

            v_normalized := v_normalized || jsonb_build_object(v_idx::text, to_jsonb(v_text));

            IF v_required THEN
                v_needs_review := true;
            END IF;

        -- --- Tipo desconocido: se exige al menos presencia si es required ---
        ELSE
            IF v_required AND (v_answer IS NULL OR v_answer::text IN ('', 'null')) THEN
                RAISE EXCEPTION 'MISSING_ANSWER: step %', v_idx;
            END IF;
            IF v_answer IS NOT NULL THEN
                v_normalized := v_normalized || jsonb_build_object(v_idx::text, v_answer);
            END IF;
        END IF;

        -- Penalización por respuesta calificada incorrecta
        IF v_is_correct IS FALSE THEN
            IF COALESCE((v_step ->> 'apply_penalty')::boolean, false)
               AND COALESCE((v_step ->> 'penalty_value')::numeric, 0) > 0 THEN
                IF lower(COALESCE(v_step ->> 'penalty_type', 'fixed')) = 'percentage' THEN
                    v_step_penalty := round(v_base_reward * (v_step ->> 'penalty_value')::numeric / 100);
                ELSE
                    v_step_penalty := (v_step ->> 'penalty_value')::numeric;
                END IF;
            ELSIF COALESCE(v_mission.global_penalty_percentage, 0) > 0 THEN
                v_step_penalty := round(v_base_reward * v_mission.global_penalty_percentage / 100);
            ELSE
                v_step_penalty := 0;
            END IF;
            v_penalty := v_penalty + COALESCE(v_step_penalty, 0);
        END IF;
    END LOOP;

    -- (7) La revisión manual solo aplica si hay texto libre y la misión no auto-aprueba
    IF COALESCE(v_mission.auto_approve, false) THEN
        v_needs_review := false;
    END IF;

    v_reward_numeric := GREATEST(0, v_base_reward - v_penalty);
    v_reward_int := floor(v_reward_numeric)::integer;
    v_review_status := CASE WHEN v_needs_review THEN 'pending' ELSE 'auto_approved' END;
    v_reputation := COALESCE(v_mission.reputation_reward, 0);

    -- (8) Contador de intentos (para clave idempotente tras rechazo)
    SELECT count(*) INTO v_attempt
    FROM public.user_quest_responses r
    WHERE r.user_id = v_uid AND r.mission_id = p_mission_id;

    v_idem_key := COALESCE(NULLIF(btrim(p_idempotency_key), ''),
                           'mission:' || p_mission_id::text || ':' || v_uid::text || ':' || v_attempt::text);

    -- (9) Persistir la respuesta (RLS la protege: el cliente ya no escribe)
    INSERT INTO public.user_quest_responses (
        user_id,
        mission_id,
        response_data,
        is_correct,
        credits_awarded,
        review_status,
        earned_reputation
    ) VALUES (
        v_uid,
        p_mission_id,
        v_normalized,
        (v_wrong = 0 AND NOT v_needs_review),
        v_reward_numeric,
        v_review_status,
        CASE WHEN v_needs_review THEN 0 ELSE v_reputation END
    );

    -- (10) Acreditación solo en auto-aprobado, vía contabilidad oficial
    IF NOT v_needs_review THEN
        IF v_reward_int > 0 THEN
            -- Modul II Cap. 6: credits_awarded mostrado = Eigenverdienst (50%).
            -- Topf B paga el budget completo: actor recibe el 100% de lo mostrado,
            -- la red otro tanto. Misma transacción plpgsql.
            SELECT public.myzel_distribute_activity(
                v_uid,
                v_reward_int * 2,
                'quest_completion',
                jsonb_build_object(
                    'mission_id', p_mission_id,
                    'title', COALESCE(v_mission.title, 'Mission'),
                    'penalties', v_penalty,
                    'wrong_answers', v_wrong,
                    'via', 'submit_mission_response'
                ),
                v_idem_key
            ) INTO v_dispersion;
            v_personal_share := COALESCE((v_dispersion ->> 'actor_share')::integer, 0);
        END IF;

        INSERT INTO public.gamification_history (
            user_id,
            action_id,
            action_name,
            action_type,
            impact_credits_awarded,
            action_date,
            notes
        ) VALUES (
            v_uid,
            NULL,
            'Mission: ' || COALESCE(v_mission.title, p_mission_id::text),
            'Mission Quest',
            v_reward_numeric,
            now(),
            'Completed via submit_mission_response. Penalties: -' || COALESCE(v_penalty, 0)::text
        );

        INSERT INTO public.founding_pioneer_metrics (
            user_id,
            reputation_score,
            total_impact_credits_earned,
            mission_quests_participated,
            last_activity_date,
            updated_at
        ) VALUES (
            v_uid,
            v_reputation,
            v_reward_numeric,
            1,
            now(),
            now()
        )
        ON CONFLICT (user_id) DO UPDATE SET
            reputation_score = COALESCE(public.founding_pioneer_metrics.reputation_score, 0) + v_reputation,
            total_impact_credits_earned = COALESCE(public.founding_pioneer_metrics.total_impact_credits_earned, 0) + v_reward_numeric,
            mission_quests_participated = COALESCE(public.founding_pioneer_metrics.mission_quests_participated, 0) + 1,
            last_activity_date = now(),
            updated_at = now();

        INSERT INTO public.notifications (
            user_id,
            title,
            message,
            notification_type,
            metadata
        ) VALUES (
            v_uid,
            'Misión completada',
            'Has completado la misión y recibido ' || v_personal_share::text || ' puntos. Tu micelio recibe +' || v_personal_share::text || ' P.',
            'success',
            jsonb_build_object(
                'mission_id', p_mission_id,
                'credits', v_reward_int,
                'penalties', v_penalty,
                'source', 'submit_mission_response'
            )
        );
    ELSE
        INSERT INTO public.notifications (
            user_id,
            title,
            message,
            notification_type,
            metadata
        ) VALUES (
            v_uid,
            'Misión enviada a revisión',
            'Tus respuestas de la misión han sido enviadas a revisión.',
            'info',
            jsonb_build_object(
                'mission_id', p_mission_id,
                'credits_pending', v_reward_numeric,
                'source', 'submit_mission_response'
            )
        );
    END IF;

    RETURN jsonb_build_object(
        'status', CASE WHEN v_needs_review THEN 'pending' ELSE 'ok' END,
        'mission_id', p_mission_id,
        'review_status', v_review_status,
        'credits_awarded', v_reward_numeric,
        'personal_credits', v_personal_share,
        'network_budget', COALESCE((v_dispersion ->> 'network_budget')::numeric, 0),
        'degree_pools', v_dispersion -> 'degree_pools',
        'zero_waste', v_dispersion -> 'zero_waste',
        'dispersion_credits', v_dispersion -> 'credits',
        'reputation_awarded', CASE WHEN v_needs_review THEN 0 ELSE v_reputation END,
        'penalties', v_penalty,
        'wrong_answers', v_wrong,
        'ledger_balance', CASE WHEN v_dispersion IS NOT NULL THEN (v_dispersion ->> 'actor_balance')::numeric ELSE NULL END,
        'idempotency_key', v_idem_key
    );
END;
$mission$;


ALTER FUNCTION public.submit_mission_response(uuid, jsonb, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.submit_mission_response(uuid, jsonb, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.submit_mission_response(uuid, jsonb, text) TO authenticated, service_role;

-- ===== 30_p0_complete_onboarding_rpc.sql =====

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

-- ===== 31_p0_xp_and_harvest_engine.sql =====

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

-- ===== 32_p0_security_hardening.sql =====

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

