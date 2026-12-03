-- ============================================================
-- 20261201070000_s3_grant_r4_rls_and_xp_levels_admin.sql
-- FASE S3 (sobre feat/fgo-restructure) — SOLO BACKEND:
--   1) Quita los ultimos HTTP 403 (42501) en consola: GRANT SELECT
--      a authenticated en user_completed_unlocks, user_unlock_slots
--      y mycelium_edges + politicas RLS SELECT idempotentes
--      (propias filas; is_admin() ve todas; aristas donde participa).
--   2) Blindaje Anti-Sybil en Weg X (settle_mandatory_first_share):
--      al financiar el 1.er aporte con WELCOME_SPONSORSHIP_POOL se
--      exige correo confirmado (auth.users.email_confirmed_at) y un
--      solo uso previo del fondo; community_pool_ledger sigue
--      bloqueado (solo SELF_PAYMENT / WELCOME_SPONSORSHIP_POOL).
--   3) Tabla configurable de niveles XP, recompensas base y
--      transparencia D_Myzel en system_rules_config
--      (fgo_xp_levels_table con cupo G1 de 5 a 100, 0 P por nivel;
--      fgo_daily_refresh_reward_xp), get_user_xp_and_progression_summary
--      ampliado (xp_levels_table, umbrales, cupo G1, missed_micro_p_last_7d)
--      y RPCs admin: admin_update_fgo_gamification_config (require_admin
--      + auditoria) y admin_get_recent_rewards_log.
--
-- Reglas: idempotente (IF NOT EXISTS / OR REPLACE / guards en
--   pg_policies / ON CONFLICT), sin BOM, sin BEGIN/COMMIT (el runner
--   envuelve la migracion), CERO DROP TABLE.
--   Intocables: resolve_qr_code, generate-wallet-pass, rutas QR
--   https://www.reforest.al.
-- ============================================================

-- ------------------------------------------------------------
-- 1) GRANT SELECT + politicas RLS SELECT (authenticated)
--    R1 dejo solo service_role en estas 3 tablas R4 -> 42501.
-- ------------------------------------------------------------
ALTER TABLE public.user_completed_unlocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_unlock_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mycelium_edges ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.user_completed_unlocks, public.user_unlock_slots, public.mycelium_edges TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user_completed_unlocks' AND policyname = 'user_completed_unlocks_select_own_or_admin') THEN
    EXECUTE 'CREATE POLICY "user_completed_unlocks_select_own_or_admin" ON public.user_completed_unlocks FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin())';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user_unlock_slots' AND policyname = 'user_unlock_slots_select_own_or_admin') THEN
    EXECUTE 'CREATE POLICY "user_unlock_slots_select_own_or_admin" ON public.user_unlock_slots FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin())';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'mycelium_edges' AND policyname = 'mycelium_edges_select_participant_or_admin') THEN
    EXECUTE 'CREATE POLICY "mycelium_edges_select_participant_or_admin" ON public.mycelium_edges FOR SELECT TO authenticated USING (user_low_id = auth.uid() OR user_high_id = auth.uid() OR public.is_admin())';
  END IF;
END $$;

-- ------------------------------------------------------------
-- 2) Trazabilidad de D_Myzel por lote (para missed_micro_p_last_7d)
-- ------------------------------------------------------------
ALTER TABLE public.p_lots
  ADD COLUMN IF NOT EXISTS d_myzel_applied numeric;

-- ------------------------------------------------------------
-- 3) Semillas configurables en system_rules_config (cero hardcode,
--    ON CONFLICT DO NOTHING): tabla de niveles XP (cupo G1 5 -> 100,
--    0 P por subir de nivel) y recompensa diaria de actualizacion.
-- ------------------------------------------------------------
INSERT INTO public.system_rules_config (rule_key, category, numeric_value, json_value, label_es, label_de, description_es, description_de) VALUES
  ('fgo_xp_levels_table', 'fgo', NULL,
   jsonb_build_array(
     jsonb_build_object('level', 1,  'min_xp', 0,    'max_degree1_contacts', 5,   'unlock_summary_es', 'Nivel 1 · hasta 5 aliados directos · 1 slot de desbloqueo', 'unlock_summary_de', 'Stufe 1 · bis 5 direkte Partner · 1 Freischalt-Slot'),
     jsonb_build_object('level', 2,  'min_xp', 40,   'max_degree1_contacts', 8,   'unlock_summary_es', 'Nivel 2 · hasta 8 aliados directos · desbloqueos vía slots', 'unlock_summary_de', 'Stufe 2 · bis 8 direkte Partner · Freischaltungen über Slots'),
     jsonb_build_object('level', 3,  'min_xp', 120,  'max_degree1_contacts', 12,  'unlock_summary_es', 'Nivel 3 · hasta 12 aliados directos · desbloqueos vía slots', 'unlock_summary_de', 'Stufe 3 · bis 12 direkte Partner · Freischaltungen über Slots'),
     jsonb_build_object('level', 4,  'min_xp', 250,  'max_degree1_contacts', 16,  'unlock_summary_es', 'Nivel 4 · hasta 16 aliados directos · desbloqueos vía slots', 'unlock_summary_de', 'Stufe 4 · bis 16 direkte Partner · Freischaltungen über Slots'),
     jsonb_build_object('level', 5,  'min_xp', 450,  'max_degree1_contacts', 20,  'unlock_summary_es', 'Nivel 5 · hasta 20 aliados directos · más slots de desbloqueo', 'unlock_summary_de', 'Stufe 5 · bis 20 direkte Partner · mehr Freischalt-Slots'),
     jsonb_build_object('level', 6,  'min_xp', 750,  'max_degree1_contacts', 30,  'unlock_summary_es', 'Nivel 6 · hasta 30 aliados directos · más slots de desbloqueo', 'unlock_summary_de', 'Stufe 6 · bis 30 direkte Partner · mehr Freischalt-Slots'),
     jsonb_build_object('level', 7,  'min_xp', 1150, 'max_degree1_contacts', 45,  'unlock_summary_es', 'Nivel 7 · hasta 45 aliados directos · más slots de desbloqueo', 'unlock_summary_de', 'Stufe 7 · bis 45 direkte Partner · mehr Freischalt-Slots'),
     jsonb_build_object('level', 8,  'min_xp', 1700, 'max_degree1_contacts', 60,  'unlock_summary_es', 'Nivel 8 · hasta 60 aliados directos · más slots de desbloqueo', 'unlock_summary_de', 'Stufe 8 · bis 60 direkte Partner · mehr Freischalt-Slots'),
     jsonb_build_object('level', 9,  'min_xp', 2400, 'max_degree1_contacts', 80,  'unlock_summary_es', 'Nivel 9 · hasta 80 aliados directos · más slots de desbloqueo', 'unlock_summary_de', 'Stufe 9 · bis 80 direkte Partner · mehr Freischalt-Slots'),
     jsonb_build_object('level', 10, 'min_xp', 3300, 'max_degree1_contacts', 100, 'unlock_summary_es', 'Nivel 10 · hasta 100 aliados directos · todos los slots de desbloqueo', 'unlock_summary_de', 'Stufe 10 · bis 100 direkte Partner · alle Freischalt-Slots')
   ),
   'Tabla de niveles XP (cupo de aliados directos G1 por nivel)', 'XP-Stufentabelle (G1-Partnerlimit pro Stufe)',
   'Subir de nivel otorga 0 Puntos: solo XP, cupo de aliados directos (5 -> 100) y desbloqueos vía unlock-slots.', 'Stufenaufstieg gibt 0 Punkte: nur XP, Partnerlimit (5 -> 100) und Freischaltungen über Unlock-Slots.'),
  ('fgo_daily_refresh_reward_xp', 'fgo', 5, NULL,
   'XP base de la actualización diaria del micelio', 'XP-Basis des täglichen Myzel-Refresh',
   'XP base (antes de F_eff) que otorga refresh_myzel_activity al volver la permeabilidad al 100 %.', 'XP-Basis (vor F_eff), die refresh_myzel_activity bei 100 % Permeabilität vergibt.')
ON CONFLICT (rule_key) DO NOTHING;

-- ------------------------------------------------------------
-- 4) Tope G1 desde la tabla configurable de niveles XP
--    (fgo_xp_levels_table; fallback a fgo_degree1_contact_limits)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_max_degree1_contacts(p_user_id uuid)
RETURNS int LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_level int;
  v_table jsonb := COALESCE(public.get_rule_json('fgo_xp_levels_table'), '[]'::jsonb);
  v_limits jsonb := COALESCE(public.get_rule_json('fgo_degree1_contact_limits'),
    '{"1":5,"2":8,"3":12,"4":16,"5":20}'::jsonb);
  v_lim int;
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'USER_REQUIRED'; END IF;
  v_level := public.myzel_total_level(p_user_id);
  SELECT (e ->> 'max_degree1_contacts')::int INTO v_lim
    FROM jsonb_array_elements(v_table) e
   WHERE (e ->> 'level')::int = v_level;
  IF v_lim IS NULL THEN
    v_lim := (v_limits ->> v_level::text)::int;
  END IF;
  IF v_lim IS NULL THEN
    v_lim := LEAST(100, GREATEST(50, v_level * 10));
  END IF;
  RETURN v_lim;
END $fn$;
REVOKE EXECUTE ON FUNCTION public.get_max_degree1_contacts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_max_degree1_contacts(uuid) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 5) refresh_myzel_activity: 0 hardcode — XP base leída de
--    system_rules_config (fgo_daily_refresh_reward_xp)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.refresh_myzel_activity(p_mission_code text DEFAULT 'daily_refresh')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_code text := COALESCE(NULLIF(btrim(p_mission_code), ''), 'daily_refresh');
  v_base int; v_f numeric; v_xp int; v_idem text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  UPDATE public.profiles SET last_qualified_activity_at = NOW(), last_active_at = NOW() WHERE id = v_uid;
  SELECT COALESCE((public.get_effective_xp_multiplier(v_uid) ->> 'f_eff')::numeric, 1) INTO v_f;
  v_base := GREATEST(1, COALESCE(public.get_rule_num('fgo_daily_refresh_reward_xp'), 5)::int);
  v_xp := GREATEST(1, ROUND(v_base * v_f)::int);
  v_idem := 'myzel_refresh:' || v_uid::text || ':' || v_code || ':' || to_char(NOW(), 'YYYYMMDD');
  PERFORM public.internal_award_pillar_xp(v_uid, 'community', v_xp, 'myzel_refresh:' || v_code, v_idem);
  RETURN jsonb_build_object('ok', true, 'user_id', v_uid, 'mission_code', v_code,
    'last_qualified_activity_at', NOW(), 'd_myzel', 1.0, 'base_xp', v_base, 'xp_awarded', v_xp, 'f_eff', v_f,
    'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.refresh_myzel_activity(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.refresh_myzel_activity(text) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 6) myzel_distribute_activity: registra d_myzel_applied en cada
--    lote de actividad del micelio (para calcular lo no captado
--    en los ultimos 7 dias cuando D_Myzel < 100 %). Misma firma.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.myzel_distribute_activity(
  p_actor_id uuid, p_mission_id uuid, p_budget_micro_p bigint
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_splits jsonb := COALESCE(public.get_rule_json('fgo_myzel_splits'),
    '{"actor":0.5,"g1":0.25,"g2":0.125,"g3":0.0625,"g4":0.03125,"pool_min":0.03125}'::jsonb);
  v_b bigint; v_actor bigint; v_pool bigint; v_sum bigint := 0;
  v_share numeric; v_d numeric; v_raw bigint; v_p bigint; v_n int;
  r record; d int;
  v_lot jsonb;
  v_credits jsonb := '[]'::jsonb;
BEGIN
  IF p_actor_id IS NULL OR p_mission_id IS NULL OR p_budget_micro_p IS NULL OR p_budget_micro_p <= 0 THEN
    RAISE EXCEPTION 'ACTOR_MISSION_BUDGET_REQUIRED';
  END IF;
  v_b := p_budget_micro_p;
  -- BFS no dirigido sobre aristas ACTIVE, profundidad <= 4, sin duplicados (d=0 excluido)
  CREATE TEMP TABLE IF NOT EXISTS _r4_myzel_reach (peer_id uuid PRIMARY KEY, depth int NOT NULL) ON COMMIT DROP;
  DELETE FROM _r4_myzel_reach;
  INSERT INTO _r4_myzel_reach (peer_id, depth)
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
  -- Actor 50 %
  v_actor := FLOOR(v_b * (v_splits ->> 'actor')::numeric)::bigint;
  IF v_actor > 0 THEN
    PERFORM public.internal_issue_p_lot(p_actor_id, v_actor, 'MYZEL_ACTIVITY', p_mission_id, true);
  END IF;
  -- Grados 1..4: el estrato d recibe split_d del budget, repartido entre
  -- sus miembros; cada vecino v cobra x D_Myzel(v) si su grado esta abierto
  FOR d IN 1..4 LOOP
    v_share := COALESCE((v_splits ->> ('g' || d::text))::numeric, 0);
    IF v_share <= 0 THEN CONTINUE; END IF;
    SELECT COUNT(*)::int INTO v_n FROM _r4_myzel_reach WHERE depth = d;
    IF v_n = 0 THEN CONTINUE; END IF;
    FOR r IN SELECT peer_id FROM _r4_myzel_reach WHERE depth = d LOOP
      IF COALESCE((SELECT unlocked_myzel_degree FROM public.profiles WHERE id = r.peer_id), 1) < d THEN
        CONTINUE; -- grado bloqueado: su parte cae al pool via el resto exacto
      END IF;
      v_d := public.get_myzel_permeability(r.peer_id);
      v_raw := FLOOR(v_b * v_share * v_d / v_n)::bigint;
      IF v_raw < 1 THEN v_p := 0; ELSE v_p := v_raw; END IF; -- filtro de polvo < 1 unidad interna
      IF v_p > 0 THEN
        v_lot := public.internal_issue_p_lot(r.peer_id, v_p, 'MYZEL_ACTIVITY', p_mission_id, true);
        -- S3: trazabilidad de la permeabilidad aplicada a este lote (missed_micro_p_last_7d)
        UPDATE public.p_lots SET d_myzel_applied = v_d WHERE id = (v_lot ->> 'lot_id')::uuid;
        v_sum := v_sum + v_p;
        v_credits := v_credits || jsonb_build_object('user_id', r.peer_id, 'degree', d,
                                                       'micro_p', v_p, 'd_myzel', v_d);
      END IF;
    END LOOP;
  END LOOP;
  -- Resto exacto al pool: garantiza P_Actor + sum(p_v) + P_Pool = B (>= 3,125 % * B)
  v_pool := v_b - v_actor - v_sum;
  IF v_pool < FLOOR(v_b * COALESCE((v_splits ->> 'pool_min')::numeric, 0.03125))::bigint THEN
    RAISE EXCEPTION 'POOL_INVARIANT: resto % < minimo 3,125%% de %', v_pool, v_b;
  END IF;
  INSERT INTO public.community_pool_ledger (delta_micro_p, reason, ref_id)
  VALUES (v_pool, 'MYZEL_STRUCTURAL_REST', p_mission_id);
  RETURN jsonb_build_object('ok', true, 'actor_id', p_actor_id, 'mission_id', p_mission_id,
    'budget_micro_p', v_b, 'actor_micro_p', v_actor, 'network_micro_p', v_sum,
    'pool_micro_p', v_pool, 'conservation_ok', (v_actor + v_sum + v_pool = v_b),
    'credits', v_credits, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.myzel_distribute_activity(uuid, uuid, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.myzel_distribute_activity(uuid, uuid, bigint) TO service_role;

-- ------------------------------------------------------------
-- 7) get_user_xp_and_progression_summary ampliado: tabla de niveles
--    XP configurable, umbrales actual/siguiente, cupo G1 y puntos
--    no captados en los ultimos 7 dias por D_Myzel < 100 %.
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
    v_cur_min int;
    v_mult jsonb;
    v_d numeric;
    v_genesis boolean := false;
    v_profile boolean := false;
    v_levels jsonb;
    v_max_g1 int;
    v_cur_g1 int;
    v_missed_micro bigint := 0;
    v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;

    SELECT COALESCE(p.xp, 0)::int, COALESCE(p.genesis_quest_completed, false), COALESCE(p.profile_bonus_claimed, false)
      INTO v_xp, v_genesis, v_profile
      FROM public.profiles p WHERE p.id = v_uid;

    v_level := COALESCE((SELECT t.level FROM public.xp_level_thresholds t
                          WHERE t.xp_required <= v_xp ORDER BY t.xp_required DESC LIMIT 1), 1);
    SELECT t.xp_required INTO v_cur_min FROM public.xp_level_thresholds t
     WHERE t.level = v_level ORDER BY t.xp_required ASC LIMIT 1;
    SELECT t.xp_required INTO v_next FROM public.xp_level_thresholds t
     WHERE t.level = v_level + 1 ORDER BY t.xp_required ASC LIMIT 1;

    v_mult := public.get_effective_xp_multiplier(v_uid);
    v_d := public.get_myzel_permeability(v_uid);
    v_levels := COALESCE(public.get_rule_json('fgo_xp_levels_table'), '[]'::jsonb);
    v_max_g1 := public.get_max_degree1_contacts(v_uid);
    v_cur_g1 := public.internal_degree1_count(v_uid);

    -- Puntos no captados en los ultimos 7 dias por D_Myzel < 100 %:
    -- por cada lote de actividad del micelio, lo que un nodo al 100 %
    -- habria recibido menos lo recibido: micro * (1 - d) / d.
    SELECT COALESCE(SUM(ROUND(l.micro_p_initial * (1 - l.d_myzel_applied) / NULLIF(l.d_myzel_applied, 0))), 0)::bigint
      INTO v_missed_micro
      FROM public.p_lots l
     WHERE l.user_id = v_uid
       AND l.source_type = 'MYZEL_ACTIVITY'
       AND l.earned_at >= NOW() - interval '7 days'
       AND l.d_myzel_applied IS NOT NULL
       AND l.d_myzel_applied > 0
       AND l.d_myzel_applied < 1;

    RETURN jsonb_build_object(
        'ok', true,
        'user_id', v_uid,
        'xp', v_xp,
        'xp_level', v_level,
        'xp_next_level_threshold', v_next,
        'current_level_min_xp', COALESCE(v_cur_min, 0),
        'next_level_min_xp', v_next,
        'xp_levels_table', v_levels,
        'max_degree1_contacts', v_max_g1,
        'current_degree1_contacts', v_cur_g1,
        'missed_micro_p_last_7d', v_missed_micro,
        'missed_p_last_7d', ROUND(v_missed_micro::numeric / v_mpp, 6),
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
-- 8) Anti-Sybil en Weg X (settle_mandatory_first_share): con
--    WELCOME_SPONSORSHIP_POOL se exige correo confirmado y un solo
--    uso del fondo por usuario. community_pool_ledger queda fuera
--    de la lista blanca (bloqueo intacto).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.settle_mandatory_first_share(p_payment_source text, p_gobd_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_stage text; v_src text; v_cfg record;
  v_entry numeric(12,6) := 0; v_pool numeric(12,4) := 0;
  v_email_confirmed timestamptz;
  v_doc uuid; v_hash text; v_payload jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT membership_stage INTO v_stage FROM public.profiles WHERE id = v_uid;
  IF v_stage <> 'VERIFIED_MEMBER_15GENG' THEN
    RAISE EXCEPTION 'LEGAL_VERIFICATION_15_GENG_REQUIRED: socio verificado antes del 1.er aporte';
  END IF;
  v_src := upper(btrim(COALESCE(p_payment_source, '')));
  IF v_src NOT IN ('SELF_PAYMENT', 'WELCOME_SPONSORSHIP_POOL') THEN
    RAISE EXCEPTION 'PAYMENT_SOURCE_NOT_ALLOWED: solo SELF_PAYMENT o WELCOME_SPONSORSHIP_POOL (jamas community_pool_ledger)';
  END IF;
  IF EXISTS (SELECT 1 FROM public.member_share_register WHERE user_id = v_uid AND shares_delta > 0) THEN
    RAISE EXCEPTION 'FIRST_SHARE_ALREADY_SETTLED';
  END IF;
  SELECT * INTO v_cfg FROM public.agio_config_history WHERE valid_from <= NOW() ORDER BY valid_from DESC LIMIT 1;
  v_entry := COALESCE(v_cfg.entry_agio_eur, 0);
  IF v_src = 'WELCOME_SPONSORSHIP_POOL' THEN
    -- Anti-Sybil: identidad/correo confirmado obligatorio
    SELECT email_confirmed_at INTO v_email_confirmed FROM auth.users WHERE id = v_uid;
    IF v_email_confirmed IS NULL THEN
      RAISE EXCEPTION 'EMAIL_NOT_CONFIRMED_ANTI_SYBIL: confirma tu correo antes de usar el aporte de bienvenida';
    END IF;
    -- Anti-Sybil: un solo uso del fondo de bienvenida por usuario
    IF EXISTS (SELECT 1 FROM public.welcome_sponsorship_pool
               WHERE donor_or_newcomer_id = v_uid AND direction = 'MANDATORY_SHARE_SETTLEMENT_267BGB') THEN
      RAISE EXCEPTION 'WELCOME_POOL_ALREADY_USED_ANTI_SYBIL: el aporte de bienvenida es de un solo uso por socio';
    END IF;
    -- Lock atomico del saldo Weg X (la caja comunitaria queda excluida)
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

-- ------------------------------------------------------------
-- 9) RPCs ADMIN FGO (require_admin() + admin_config_audit_log)
-- ------------------------------------------------------------

-- 9.1) Configurador global en vivo: recompensas base (P y XP),
--      tabla de niveles XP, niveles de velocidad (slots 1-4) y curva
--      de permeabilidad D_Myzel. Todo en system_rules_config.
CREATE OR REPLACE FUNCTION public.admin_update_fgo_gamification_config(
  p_genesis_p NUMERIC, p_genesis_xp NUMERIC,
  p_profile_p NUMERIC, p_profile_xp NUMERIC,
  p_daily_refresh_xp NUMERIC,
  p_xp_levels_table JSONB, p_tier_thresholds JSONB, p_permeability_curve JSONB
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_old jsonb;
  v_map jsonb;
  k text; v jsonb;
  v_keys text[] := ARRAY[]::text[];
BEGIN
  PERFORM public.require_admin();
  IF p_genesis_p IS NULL OR p_genesis_p < 0
     OR p_genesis_xp IS NULL OR p_genesis_xp < 0
     OR p_profile_p IS NULL OR p_profile_p < 0
     OR p_profile_xp IS NULL OR p_profile_xp < 0
     OR p_daily_refresh_xp IS NULL OR p_daily_refresh_xp < 0 THEN
    RAISE EXCEPTION 'REWARDS_INVALID: recompensas P/XP >= 0 requeridas';
  END IF;
  IF p_xp_levels_table IS NULL OR jsonb_typeof(p_xp_levels_table) <> 'array' OR jsonb_array_length(p_xp_levels_table) < 1 THEN
    RAISE EXCEPTION 'XP_LEVELS_TABLE_INVALID: se requiere un array no vacio';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_xp_levels_table) e
             WHERE (e ->> 'level') IS NULL OR (e ->> 'min_xp') IS NULL OR (e ->> 'max_degree1_contacts') IS NULL) THEN
    RAISE EXCEPTION 'XP_LEVELS_TABLE_INVALID: cada nivel requiere level, min_xp y max_degree1_contacts';
  END IF;
  IF p_tier_thresholds IS NOT NULL AND jsonb_typeof(p_tier_thresholds) <> 'object' THEN
    RAISE EXCEPTION 'TIER_THRESHOLDS_INVALID: se requiere un objeto {"nivel":{"xp":..,"mult":..,"slots":..}}';
  END IF;
  IF p_permeability_curve IS NOT NULL AND jsonb_typeof(p_permeability_curve) <> 'object' THEN
    RAISE EXCEPTION 'PERMEABILITY_CURVE_INVALID: se requiere un objeto {"0-7":1.0, ...}';
  END IF;

  v_map := jsonb_build_object(
    'fgo_genesis_quest_reward_p',   jsonb_build_object('numeric_value', p_genesis_p),
    'fgo_genesis_quest_reward_xp',  jsonb_build_object('numeric_value', p_genesis_xp),
    'fgo_profile_complete_reward_p', jsonb_build_object('numeric_value', p_profile_p),
    'fgo_profile_complete_reward_xp', jsonb_build_object('numeric_value', p_profile_xp),
    'fgo_daily_refresh_reward_xp',  jsonb_build_object('numeric_value', p_daily_refresh_xp),
    'fgo_xp_levels_table',          jsonb_build_object('json_value', p_xp_levels_table),
    'fgo_tier_thresholds',          jsonb_build_object('json_value', p_tier_thresholds),
    'fgo_myzel_permeability_curve', jsonb_build_object('json_value', p_permeability_curve)
  );

  FOR k, v IN SELECT * FROM jsonb_each(v_map) LOOP
    IF v ? 'json_value' AND (v -> 'json_value') = 'null'::jsonb THEN
      CONTINUE; -- no pisar una clave JSON con NULL
    END IF;
    SELECT jsonb_build_object('numeric_value', numeric_value, 'json_value', json_value)
      INTO v_old
      FROM public.system_rules_config WHERE rule_key = k;
    INSERT INTO public.system_rules_config (rule_key, category, numeric_value, json_value, label_es, label_de, description_es, description_de)
    VALUES (k, 'fgo',
            CASE WHEN v ? 'numeric_value' THEN (v ->> 'numeric_value')::numeric ELSE NULL END,
            CASE WHEN v ? 'json_value' THEN v -> 'json_value' ELSE NULL END,
            'Configuracion FGO (gamificacion)', 'FGO-Konfiguration (Gamification)',
            'Parametro editable desde el panel admin (auditado).', 'Über das Admin-Panel editierbarer Parameter (auditiert).')
    ON CONFLICT (rule_key) DO UPDATE SET
      numeric_value = COALESCE(EXCLUDED.numeric_value, public.system_rules_config.numeric_value),
      json_value    = COALESCE(EXCLUDED.json_value, public.system_rules_config.json_value),
      updated_at    = NOW(),
      updated_by    = auth.uid();
    INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
    VALUES (auth.uid(), 'fgo_gamification_config', k, v_old, v);
    v_keys := v_keys || k;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'updated_keys', to_jsonb(v_keys), 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_update_fgo_gamification_config(numeric, numeric, numeric, numeric, numeric, jsonb, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_fgo_gamification_config(numeric, numeric, numeric, numeric, numeric, jsonb, jsonb, jsonb) TO authenticated, service_role;

-- 9.2) Auditoria de Puntos (P) y XP entregados por usuario: ultimos
--      lotes de p_lots con usuario, origen, Puntos, estado y XP actual.
CREATE OR REPLACE FUNCTION public.admin_get_recent_rewards_log(p_limit INT DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  v_rows jsonb;
BEGIN
  PERFORM public.require_admin();
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'lot_id', l.id,
      'user_id', l.user_id,
      'nickname', p.nickname,
      'name', p.name,
      'role', p.role,
      'source_type', l.source_type,
      'points_p', ROUND(l.micro_p_initial::numeric / v_mpp, 6),
      'micro_p', l.micro_p_initial,
      'state', l.state,
      'mission_verified', l.mission_verified,
      'd_myzel_applied', l.d_myzel_applied,
      'xp_actual', COALESCE(p.xp, 0),
      'earned_at', l.earned_at
    ) ORDER BY l.earned_at DESC), '[]'::jsonb)
    INTO v_rows
    FROM (
      SELECT * FROM public.p_lots
      ORDER BY earned_at DESC
      LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 500)
    ) l
    LEFT JOIN public.profiles p ON p.id = l.user_id;
  RETURN jsonb_build_object('ok', true, 'count', COALESCE(jsonb_array_length(v_rows), 0), 'rewards', v_rows, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_get_recent_rewards_log(int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_recent_rewards_log(int) TO authenticated, service_role;
