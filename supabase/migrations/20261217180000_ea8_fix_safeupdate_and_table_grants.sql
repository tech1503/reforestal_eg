-- ============================================================================
-- EA8 — SYNC-5: fix pg_safeupdate (21000 DELETE sin WHERE) + GRANT/RLS de
-- public.user_active_xp_boosts (42501 permission denied desde el cliente).
--
-- 1) pg_safeupdate bloquea todo DELETE/UPDATE sin WHERE (SQLSTATE 21000).
--    Los únicos DELETE sin WHERE de todo el esquema son los vaciados de las
--    tablas TEMPORALES de alcance (_myzel_reach / _c3_myzel_reach) dentro de
--    myzel_distribute_activity — justo la ruta que ejecuta
--    submit_mission_response al aprobar una misión (reparto 50/50 FGO).
--    Se re-crean SOLO esas firmas con WHERE explícito sobre la tabla temporal
--    de sesión (nunca sobre tablas reales de usuarios).
-- 2) user_active_xp_boosts quedó sin GRANT para authenticated en r1
--    (REVOKE ALL … FROM authenticated) y WalletSection la consulta directa →
--    42501. Se repone SELECT para authenticated + service_role con RLS
--    (propietario + admin) idempotente.
-- 3) Verificación: en submit_mission_response (ea7) los pasos de reflexión /
--    valores con correct_answer NULL o vacío ya otorgaban recompensa completa
--    sin penalización (condición `v_step ? 'correct_answer' AND NULLIF(...)
--    IS NOT NULL …`); se mantiene intacto.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1a) Firma (uuid, uuid, bigint) — la que llama submit_mission_response.
--     Body idéntico a c3 salvo el DELETE del temporal con WHERE explícito.
-- ----------------------------------------------------------------------------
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
  -- EA8: pg_safeupdate exige WHERE en todo DELETE (21000). Tabla TEMPORAL de
  -- sesión propia de la transacción: se vacía por completo de forma acotada.
  DELETE FROM _c3_myzel_reach WHERE true;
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

-- ----------------------------------------------------------------------------
-- 1b) Firma (uuid, integer, text, jsonb, text) — versión phase95 (5 args).
--     Mismo fix: DELETE del temporal _myzel_reach con WHERE explícito.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.myzel_distribute_activity(
    p_user_id UUID,
    p_budget INTEGER,
    p_source TEXT DEFAULT 'myzel_activity',
    p_metadata JSONB DEFAULT '{}'::jsonb,
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $dispersion$
DECLARE
    v_uid UUID := auth.uid();
    v_source TEXT := COALESCE(NULLIF(btrim(p_source), ''), 'myzel_activity');
    v_idem TEXT := NULLIF(btrim(COALESCE(p_idempotency_key, '')), '');
    v_idem_id UUID;
    v_actor_ledger_id BIGINT;
    v_new_balance INTEGER;

    v_actor_share INTEGER;
    v_splits JSONB;
    v_frac NUMERIC[];
    v_pool INTEGER[];
    v_rem NUMERIC[];
    v_residual INTEGER;
    v_best INTEGER;
    v_k INTEGER;
    v_i INTEGER;

    v_zero_1 INTEGER := 0; v_zero_2 INTEGER := 0; v_zero_3 INTEGER := 0; v_zero_4 INTEGER := 0;
    v_zero_total INTEGER := 0;
    v_credited_total INTEGER := 0;

    v_deg INTEGER;
    v_count INTEGER;
    v_base INTEGER;
    v_rem_alloc INTEGER;
    v_alloc INTEGER;
    v_open_grade INTEGER;
    v_peer RECORD;

    v_credits JSONB := '[]'::jsonb;
BEGIN
    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'USER_ID_REQUIRED';
    END IF;

    IF p_user_id IS DISTINCT FROM v_uid
       AND COALESCE(auth.role(), '') <> 'service_role'
       AND NOT public.is_admin_safe() THEN
        RAISE EXCEPTION 'FRAUD_BLOCKED: cannot distribute activity points for another user';
    END IF;

    IF p_budget IS NULL OR p_budget <= 0 THEN
        RAISE EXCEPTION 'INVALID_BUDGET: p_budget must be a positive integer';
    END IF;

    IF char_length(v_source) > 64 THEN
        RAISE EXCEPTION 'INVALID_SOURCE: p_source exceeds 64 characters';
    END IF;

    IF v_idem IS NOT NULL AND char_length(v_idem) > 128 THEN
        RAISE EXCEPTION 'INVALID_IDEMPOTENCY_KEY: exceeds 128 characters';
    END IF;

    -- Serializa emisiones por actor (anti doble abono concurrente).
    PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 72614));

    -- Idempotencia (misma tabla que emit_ic, namespace por actor).
    IF v_idem IS NOT NULL THEN
        INSERT INTO public.ic_emission_idempotency (user_id, idempotency_key)
        VALUES (p_user_id, v_idem)
        ON CONFLICT (user_id, idempotency_key) DO NOTHING
        RETURNING id INTO v_idem_id;

        IF v_idem_id IS NULL THEN
            RETURN jsonb_build_object('status', 'duplicate', 'idempotency_key', v_idem);
        END IF;
    END IF;

    -- Materializar la vecindad 4 grados una sola vez (transaccional).
    CREATE TEMP TABLE IF NOT EXISTS _myzel_reach (
        peer_id UUID PRIMARY KEY,
        depth INTEGER NOT NULL,
        via TEXT NOT NULL
    ) ON COMMIT DROP;
    -- EA8: pg_safeupdate exige WHERE en todo DELETE (21000). Tabla TEMPORAL de
    -- sesión propia de la transacción: se vacía por completo de forma acotada.
    DELETE FROM _myzel_reach WHERE true;

    INSERT INTO _myzel_reach (peer_id, depth, via)
    WITH RECURSIVE edges AS (
        SELECT p.referrer_id AS a, p.id AS b, 'referral'::TEXT AS via
        FROM public.profiles p
        WHERE p.referrer_id IS NOT NULL
        UNION
        SELECT al.user_a_id, al.user_b_id, 'anastomosis'::TEXT
        FROM public.anastomosis_log al
        WHERE al.status = 'COMPLETED'
    ),
    norm AS (
        SELECT e.a AS src, e.b AS dst, e.via FROM edges e
        UNION ALL
        SELECT e.b AS src, e.a AS dst, e.via FROM edges e
    ),
    reach(peer_id, depth, via, path) AS (
        SELECT n.dst, 1, n.via, ARRAY[p_user_id, n.dst]
        FROM norm n
        WHERE n.src = p_user_id
        UNION ALL
        SELECT n.dst, r.depth + 1, n.via, r.path || n.dst
        FROM reach r
        JOIN norm n ON n.src = r.peer_id
        WHERE r.depth < 4
          AND NOT (n.dst = ANY(r.path))
    )
    SELECT DISTINCT ON (peer_id) peer_id, depth, via
    FROM reach
    ORDER BY peer_id, depth ASC;

    -- Budget desde myzel_activity_splits: actor + g1..g4 (fracciones del total)
    v_splits := COALESCE(public.get_rule_json('myzel_activity_splits'),
                         '{"actor":0.50,"g1":0.25,"g2":0.125,"g3":0.0625,"g4":0.0625}'::jsonb);
    v_actor_share := ROUND(p_budget * COALESCE((v_splits->>'actor')::numeric, 0.50))::INTEGER;
    v_frac := ARRAY[
        COALESCE((v_splits->>'g1')::numeric, 0.25),
        COALESCE((v_splits->>'g2')::numeric, 0.125),
        COALESCE((v_splits->>'g3')::numeric, 0.0625),
        COALESCE((v_splits->>'g4')::numeric, 0.0625)
    ];
    FOR v_i IN 1..4 LOOP
        v_pool[v_i] := FLOOR(p_budget * v_frac[v_i]);
        v_rem[v_i] := p_budget * v_frac[v_i] - v_pool[v_i];
    END LOOP;
    v_residual := p_budget - v_actor_share - (v_pool[1] + v_pool[2] + v_pool[3] + v_pool[4]);
    -- Resto mayor (desempate: grado menor primero), igual que splitIntegerShares() en JS
    FOR v_k IN 1..GREATEST(v_residual, 0) LOOP
        v_best := 1;
        FOR v_i IN 2..4 LOOP
            IF v_rem[v_i] > v_rem[v_best] THEN v_best := v_i; END IF;
        END LOOP;
        v_pool[v_best] := v_pool[v_best] + 1;
        v_rem[v_best] := v_rem[v_best] - 1;
    END LOOP;

    -- Abono al actor (SELF_REBATE).
    INSERT INTO public.ic_ledger (user_id, amount, source, metadata, tax_origin, created_at)
    VALUES (
        p_user_id,
        v_actor_share,
        v_source,
        COALESCE(p_metadata, '{}'::jsonb)
            || jsonb_build_object('role', 'actor', 'actor_id', p_user_id, 'budget', p_budget)
            || CASE WHEN v_idem IS NOT NULL THEN jsonb_build_object('idempotency_key', v_idem) ELSE '{}'::jsonb END,
        'SELF_REBATE',
        NOW()
    )
    RETURNING id INTO v_actor_ledger_id;

    INSERT INTO public.impact_credits (user_id, balance, updated_at)
    VALUES (p_user_id, v_actor_share, NOW())
    ON CONFLICT (user_id)
    DO UPDATE SET balance = impact_credits.balance + EXCLUDED.balance, updated_at = NOW()
    RETURNING balance INTO v_new_balance;

    v_credited_total := v_actor_share;
    v_credits := v_credits || jsonb_build_object('user_id', p_user_id, 'degree', 'actor', 'amount', v_actor_share);

    -- Abono a la red, grado a grado.
    FOR v_deg IN 1..4 LOOP
        CONTINUE WHEN v_pool[v_deg] <= 0;

        SELECT COUNT(*) INTO v_count FROM _myzel_reach WHERE depth = v_deg;

        IF v_count = 0 THEN
            IF v_deg = 1 THEN v_zero_1 := v_zero_1 + v_pool[v_deg];
            ELSIF v_deg = 2 THEN v_zero_2 := v_zero_2 + v_pool[v_deg];
            ELSIF v_deg = 3 THEN v_zero_3 := v_zero_3 + v_pool[v_deg];
            ELSE v_zero_4 := v_zero_4 + v_pool[v_deg]; END IF;
            v_zero_total := v_zero_total + v_pool[v_deg];
            CONTINUE;
        END IF;

        v_base := v_pool[v_deg] / v_count;
        v_rem_alloc := v_pool[v_deg] % v_count;

        FOR v_peer IN SELECT peer_id FROM _myzel_reach WHERE depth = v_deg ORDER BY peer_id ASC LOOP
            v_alloc := v_base + CASE WHEN v_rem_alloc > 0 THEN 1 ELSE 0 END;
            IF v_rem_alloc > 0 THEN v_rem_alloc := v_rem_alloc - 1; END IF;

            -- Grado 1 siempre abierto; grados 2-4 según subscription_plans del par
            IF v_deg = 1 THEN
                v_open_grade := 1;
            ELSE
                SELECT COALESCE(sp.unlocked_myzel_grades, 1) INTO v_open_grade
                FROM public.subscriptions s
                LEFT JOIN public.subscription_plans sp ON sp.display_name = s.plan_type::text AND sp.is_active = TRUE
                WHERE s.user_id = v_peer.peer_id
                  AND s.status::text = 'active'
                  AND (s.end_date IS NULL OR s.end_date > NOW())
                ORDER BY s.start_date DESC NULLS LAST
                LIMIT 1;
                v_open_grade := GREATEST(1, COALESCE(v_open_grade, 1));
            END IF;

            IF v_open_grade >= v_deg THEN
                INSERT INTO public.ic_ledger (user_id, amount, source, metadata, tax_origin, created_at)
                VALUES (
                    v_peer.peer_id,
                    v_alloc,
                    v_source,
                    COALESCE(p_metadata, '{}'::jsonb)
                        || jsonb_build_object('role', 'network', 'actor_id', p_user_id, 'degree', v_deg, 'budget', p_budget)
                        || CASE WHEN v_idem IS NOT NULL THEN jsonb_build_object('idempotency_key', v_idem) ELSE '{}'::jsonb END,
                    'NETWORK_BOUNTY',
                    NOW()
                );

                INSERT INTO public.impact_credits (user_id, balance, updated_at)
                VALUES (v_peer.peer_id, v_alloc, NOW())
                ON CONFLICT (user_id)
                DO UPDATE SET balance = impact_credits.balance + EXCLUDED.balance, updated_at = NOW();

                v_credited_total := v_credited_total + v_alloc;
                v_credits := v_credits || jsonb_build_object('user_id', v_peer.peer_id, 'degree', v_deg, 'amount', v_alloc);
            ELSE
                IF v_deg = 2 THEN v_zero_2 := v_zero_2 + v_alloc;
                ELSIF v_deg = 3 THEN v_zero_3 := v_zero_3 + v_alloc;
                ELSE v_zero_4 := v_zero_4 + v_alloc; END IF;
                v_zero_total := v_zero_total + v_alloc;
            END IF;
        END LOOP;
    END LOOP;

    -- Enlazar el asiento de idempotencia con el ledger del actor.
    IF v_idem_id IS NOT NULL THEN
        UPDATE public.ic_emission_idempotency
        SET ledger_id = v_actor_ledger_id
        WHERE id = v_idem_id;
    END IF;

    RETURN jsonb_build_object(
        'status', 'ok',
        'budget', p_budget,
        'actor_share', v_actor_share,
        'network_budget', p_budget - v_actor_share,
        'degree_pools', jsonb_build_object('1', v_pool[1], '2', v_pool[2], '3', v_pool[3], '4', v_pool[4]),
        'credits', v_credits,
        'credited_total', v_credited_total,
        'zero_waste', jsonb_build_object('1', v_zero_1, '2', v_zero_2, '3', v_zero_3, '4', v_zero_4, 'total', v_zero_total),
        'idempotency_key', v_idem,
        'actor_balance', v_new_balance,
        'actor_ledger_id', v_actor_ledger_id
    );
END;
$dispersion$;

ALTER FUNCTION public.myzel_distribute_activity(uuid, integer, text, jsonb, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.myzel_distribute_activity(uuid, integer, text, jsonb, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.myzel_distribute_activity(uuid, integer, text, jsonb, text) TO service_role;

-- ----------------------------------------------------------------------------
-- 2) GRANT + RLS de public.user_active_xp_boosts (fix 42501 desde el cliente).
--    r1 hizo REVOKE ALL … FROM authenticated y nunca repuso el SELECT.
-- ----------------------------------------------------------------------------
ALTER TABLE public.user_active_xp_boosts ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.user_active_xp_boosts TO authenticated;
GRANT ALL ON public.user_active_xp_boosts TO service_role;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='user_active_xp_boosts' AND policyname='uaxb_select_own') THEN
    EXECUTE 'CREATE POLICY "uaxb_select_own" ON public.user_active_xp_boosts FOR SELECT TO authenticated USING (auth.uid() = user_id)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='user_active_xp_boosts' AND policyname='uaxb_select_admin') THEN
    EXECUTE 'CREATE POLICY "uaxb_select_admin" ON public.user_active_xp_boosts FOR SELECT TO authenticated USING (public.is_admin())';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='user_active_xp_boosts' AND policyname='user_active_xp_boosts_service_all') THEN
    EXECUTE 'CREATE POLICY "user_active_xp_boosts_service_all" ON public.user_active_xp_boosts FOR ALL TO service_role USING (true) WITH CHECK (true)';
  END IF;
END $$;
