-- ============================================================
-- 20261201040000_r4_symmetric_myzel_slots_shop.sql
-- FASE R4-A — SOLO BACKEND: micelio P2P simétrico 50/50 con
--   permeabilidad D_Myzel, límite de contactos G1 por nivel XP,
--   unlock-slots paralelos 1-4, multiplicador XP aditivo F_eff y
--   tienda digital de puntos (UNMATURED LIFO → STAGE_B FIFO →
--   STAGE_A FIFO vía internal_spend_p_priority).
--
-- Reglas: idempotente (IF NOT EXISTS / OR REPLACE / guards),
--   sin BOM, sin BEGIN/COMMIT (el runner envuelve la migración),
--   CERO DROP TABLE. Solo toca tablas creadas en R1/R2/R3.
--   Intocables: resolve_qr_code, generate-wallet-pass, rutas QR
--   https://www.reforest.al.
--
-- LÍNEAS ROJAS (FGO §§ 5, 6, 6a, 7 / UWG / VermAnlG):
--   · Cero multiplicación sobre P: F_eff solo multiplica XP.
--   · 0 P por subir de nivel XP, comprar participaciones o invitar.
--   · No-Grind-No-Level-Up: tener participaciones no sube nivel.
--   · Bestandsschutz: un nodo COMPLETED jamás se re-bloquea; los
--     slots ACTIVE en curso terminan aunque bajen los slots.
-- ============================================================

-- ------------------------------------------------------------
-- 1) COLUMNAS AUXILIARES IDEMPOTENTES + MIGRACIÓN DE ARISTAS
-- ------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS last_qualified_activity_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS unlocked_myzel_degree INT NOT NULL DEFAULT 1;

ALTER TABLE public.user_unlock_slots
  ADD COLUMN IF NOT EXISTS node_id UUID REFERENCES public.unlock_nodes_catalog(id),
  ADD COLUMN IF NOT EXISTS timer_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_grandfathered BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE public.digital_shop_catalog
  ADD COLUMN IF NOT EXISTS effect_json JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Backfill idempotente: referrer_id + anastomosis COMPLETED →
-- mycelium_edges (orden canónico LEAST < GREATEST, ACTIVE, sin duplicar)
CREATE OR REPLACE FUNCTION public.internal_backfill_mycelium_edges()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_ref int := 0; v_ana int := 0;
BEGIN
  INSERT INTO public.mycelium_edges (user_low_id, user_high_id, origin, status, activated_at)
  SELECT LEAST(p.referrer_id, p.id), GREATEST(p.referrer_id, p.id), 'INVITE', 'ACTIVE', NOW()
  FROM public.profiles p
  WHERE p.referrer_id IS NOT NULL
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_ref = ROW_COUNT;
  IF to_regclass('public.anastomosis_log') IS NOT NULL THEN
    INSERT INTO public.mycelium_edges (user_low_id, user_high_id, origin, status, activated_at)
    SELECT LEAST(a.user_a_id, a.user_b_id), GREATEST(a.user_a_id, a.user_b_id), 'PEER_REQUEST', 'ACTIVE', NOW()
    FROM public.anastomosis_log a
    WHERE a.status = 'COMPLETED'
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS v_ana = ROW_COUNT;
  END IF;
  RETURN jsonb_build_object('ok', true, 'referrer_edges', v_ref, 'anastomosis_edges', v_ana);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.internal_backfill_mycelium_edges() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_backfill_mycelium_edges() TO service_role;

-- Ejecuta la migración de aristas una vez al final
DO $$
BEGIN
  PERFORM public.internal_backfill_mycelium_edges();
END $$;

-- ------------------------------------------------------------
-- 2) MICELIO SIMÉTRICO P2P, LÍMITE G1 POR XP Y D_Myzel
-- ------------------------------------------------------------

-- 2.1) D_Myzel ∈ [0,1] desde last_qualified_activity_at y la curva
--      fgo_myzel_permeability_curve (0-7d: 1.00, 8-14d: 0.75,
--      15-21d: 0.45, 22-30d: 0.20, 31+d: 0.00)
CREATE OR REPLACE FUNCTION public.get_myzel_permeability(p_user_id uuid)
RETURNS numeric LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_last timestamptz;
  v_days int;
  v_curve jsonb := COALESCE(public.get_rule_json('fgo_myzel_permeability_curve'),
    '{"0-7":1.0,"8-14":0.75,"15-21":0.45,"22-30":0.2,"31+":0.0}'::jsonb);
  v_val numeric := NULL;
  k text; v text; lo int; hi int;
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'USER_REQUIRED'; END IF;
  SELECT last_qualified_activity_at INTO v_last FROM public.profiles WHERE id = p_user_id;
  IF v_last IS NULL THEN RETURN 1.0; END IF;
  v_days := GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - v_last)) / 86400)::int);
  FOR k, v IN SELECT * FROM jsonb_each_text(v_curve) LOOP
    IF position('+' in k) > 0 THEN
      lo := split_part(k, '+', 1)::int;
      IF v_days >= lo THEN v_val := v::numeric; EXIT; END IF;
    ELSE
      lo := split_part(k, '-', 1)::int;
      hi := split_part(k, '-', 2)::int;
      IF v_days BETWEEN lo AND hi THEN v_val := v::numeric; EXIT; END IF;
    END IF;
  END LOOP;
  RETURN COALESCE(v_val, 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.get_myzel_permeability(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_myzel_permeability(uuid) TO authenticated, service_role;

-- 2.2) Tope de contactos directos G1 según nivel XP
--      (fgo_degree1_contact_limits; nivel 1 = 5, escalando
--      gradualmente hasta 50-100 más allá de la tabla)
CREATE OR REPLACE FUNCTION public.get_max_degree1_contacts(p_user_id uuid)
RETURNS int LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_level int;
  v_limits jsonb := COALESCE(public.get_rule_json('fgo_degree1_contact_limits'),
    '{"1":5,"2":8,"3":12,"4":16,"5":20}'::jsonb);
  v_lim int;
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'USER_REQUIRED'; END IF;
  v_level := public.myzel_total_level(p_user_id);
  v_lim := (v_limits ->> v_level::text)::int;
  IF v_lim IS NULL THEN
    v_lim := LEAST(100, GREATEST(50, v_level * 10));
  END IF;
  RETURN v_lim;
END $fn$;
REVOKE EXECUTE ON FUNCTION public.get_max_degree1_contacts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_max_degree1_contacts(uuid) TO authenticated, service_role;

-- 2.3) Contactos G1 activos actuales (helper interno)
CREATE OR REPLACE FUNCTION public.internal_degree1_count(p_user_id uuid)
RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT COUNT(*)::int FROM public.mycelium_edges
  WHERE status = 'ACTIVE' AND (user_low_id = p_user_id OR user_high_id = p_user_id);
$fn$;
REVOKE EXECUTE ON FUNCTION public.internal_degree1_count(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_degree1_count(uuid) TO service_role, authenticated;

-- 2.4) Solicitud de conexión P2P simétrica (PENDING)
CREATE OR REPLACE FUNCTION public.request_peer_connection(p_target_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_lo uuid; v_hi uuid; v_edge uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  IF p_target_user_id IS NULL OR p_target_user_id = v_uid THEN RAISE EXCEPTION 'TARGET_INVALID'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_target_user_id) THEN
    RAISE EXCEPTION 'TARGET_NOT_FOUND';
  END IF;
  v_lo := LEAST(v_uid, p_target_user_id);
  v_hi := GREATEST(v_uid, p_target_user_id);
  IF EXISTS (SELECT 1 FROM public.mycelium_edges WHERE user_low_id = v_lo AND user_high_id = v_hi) THEN
    RAISE EXCEPTION 'EDGE_EXISTS';
  END IF;
  IF public.internal_degree1_count(v_uid) >= public.get_max_degree1_contacts(v_uid) THEN
    RAISE EXCEPTION 'DEGREE1_LIMIT_REACHED: tope G1 del nivel XP alcanzado';
  END IF;
  INSERT INTO public.mycelium_edges (user_low_id, user_high_id, origin, status)
  VALUES (v_lo, v_hi, 'PEER_REQUEST', 'PENDING')
  RETURNING id INTO v_edge;
  RETURN jsonb_build_object('ok', true, 'edge_id', v_edge, 'origin', 'PEER_REQUEST', 'status', 'PENDING');
END $fn$;
REVOKE EXECUTE ON FUNCTION public.request_peer_connection(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_peer_connection(uuid) TO authenticated, service_role;

-- 2.5) Respuesta P2P: PENDING → ACTIVE solo si AMBOS nodos respetan el tope G1
CREATE OR REPLACE FUNCTION public.respond_peer_connection(p_edge_id uuid, p_accept boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_e record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT * INTO v_e FROM public.mycelium_edges WHERE id = p_edge_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EDGE_NOT_FOUND'; END IF;
  IF v_e.user_low_id <> v_uid AND v_e.user_high_id <> v_uid THEN RAISE EXCEPTION 'EDGE_NOT_YOURS'; END IF;
  IF v_e.status <> 'PENDING' THEN RAISE EXCEPTION 'EDGE_NOT_PENDING: %', v_e.status; END IF;
  IF p_accept IS NOT TRUE THEN
    DELETE FROM public.mycelium_edges WHERE id = p_edge_id;
    RETURN jsonb_build_object('ok', true, 'edge_id', p_edge_id, 'status', 'REJECTED');
  END IF;
  IF public.internal_degree1_count(v_e.user_low_id) >= public.get_max_degree1_contacts(v_e.user_low_id)
     OR public.internal_degree1_count(v_e.user_high_id) >= public.get_max_degree1_contacts(v_e.user_high_id) THEN
    RAISE EXCEPTION 'DEGREE1_LIMIT_REACHED: tope G1 alcanzado en uno de los dos nodos';
  END IF;
  UPDATE public.mycelium_edges SET status = 'ACTIVE', activated_at = NOW() WHERE id = p_edge_id;
  RETURN jsonb_build_object('ok', true, 'edge_id', p_edge_id, 'status', 'ACTIVE');
END $fn$;
REVOKE EXECUTE ON FUNCTION public.respond_peer_connection(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.respond_peer_connection(uuid, boolean) TO authenticated, service_role;

-- 2.6) Actividad cualificada: restaura D_Myzel al 100% al instante
--      y otorga SOLO XP (F_eff sobre XP; 0 P jamás)
CREATE OR REPLACE FUNCTION public.refresh_myzel_activity(p_mission_code text DEFAULT 'daily_refresh')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_code text := COALESCE(NULLIF(btrim(p_mission_code), ''), 'daily_refresh');
  v_f numeric; v_xp int; v_idem text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  UPDATE public.profiles SET last_qualified_activity_at = NOW(), last_active_at = NOW() WHERE id = v_uid;
  SELECT COALESCE((public.get_effective_xp_multiplier(v_uid) ->> 'f_eff')::numeric, 1) INTO v_f;
  v_xp := GREATEST(1, ROUND(10 * v_f)::int);
  v_idem := 'myzel_refresh:' || v_uid::text || ':' || v_code || ':' || to_char(NOW(), 'YYYYMMDD');
  PERFORM public.internal_award_pillar_xp(v_uid, 'community', v_xp, 'myzel_refresh:' || v_code, v_idem);
  RETURN jsonb_build_object('ok', true, 'user_id', v_uid, 'mission_code', v_code,
    'last_qualified_activity_at', NOW(), 'd_myzel', 1.0, 'xp_awarded', v_xp, 'f_eff', v_f,
    'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.refresh_myzel_activity(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.refresh_myzel_activity(text) TO authenticated, service_role;

-- 2.7) Distribución de actividad 50/50 sobre el micelio (sobrecarga
--      nueva (uuid, uuid, bigint); la firma vieja (uuid, integer, ...)
--      queda intacta). BFS no dirigido depth ≤ 4 sin duplicados.
--      Reparto exacto en Micro-P: P_Actor + sum(p_v) + P_Pool = B,
--      con P_Pool = resto exacto ≥ 3,125 % * B a community_pool_ledger.
CREATE OR REPLACE FUNCTION public.myzel_distribute_activity(
  p_actor_id uuid, p_mission_id uuid, p_budget_micro_p bigint
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_splits jsonb := COALESCE(public.get_rule_json('fgo_myzel_splits'),
    '{"actor":0.5,"g1":0.25,"g2":0.125,"g3":0.0625,"g4":0.03125,"pool_min":0.03125}'::jsonb);
  v_b bigint; v_actor bigint; v_pool bigint; v_sum bigint := 0;
  v_share numeric; v_d numeric; v_raw bigint; v_p bigint; v_n int;
  r record; d int;
  v_credits jsonb := '[]'::jsonb;
BEGIN
  IF p_actor_id IS NULL OR p_mission_id IS NULL OR p_budget_micro_p IS NULL OR p_budget_micro_p <= 0 THEN
    RAISE EXCEPTION 'ACTOR_MISSION_BUDGET_REQUIRED';
  END IF;
  v_b := p_budget_micro_p;
  -- BFS no dirigido sobre aristas ACTIVE, profundidad ≤ 4, sin duplicados (d=0 excluido)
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
  -- sus miembros; cada vecino v cobra × D_Myzel(v) si su grado está abierto
  FOR d IN 1..4 LOOP
    v_share := COALESCE((v_splits ->> ('g' || d::text))::numeric, 0);
    IF v_share <= 0 THEN CONTINUE; END IF;
    SELECT COUNT(*)::int INTO v_n FROM _r4_myzel_reach WHERE depth = d;
    IF v_n = 0 THEN CONTINUE; END IF;
    FOR r IN SELECT peer_id FROM _r4_myzel_reach WHERE depth = d LOOP
      IF COALESCE((SELECT unlocked_myzel_degree FROM public.profiles WHERE id = r.peer_id), 1) < d THEN
        CONTINUE; -- grado bloqueado: su parte cae al pool vía el resto exacto
      END IF;
      v_d := public.get_myzel_permeability(r.peer_id);
      v_raw := FLOOR(v_b * v_share * v_d / v_n)::bigint;
      IF v_raw < 1 THEN v_p := 0; ELSE v_p := v_raw; END IF; -- filtro de polvo < 1 Micro-P
      IF v_p > 0 THEN
        PERFORM public.internal_issue_p_lot(r.peer_id, v_p, 'MYZEL_ACTIVITY', p_mission_id, true);
        v_sum := v_sum + v_p;
        v_credits := v_credits || jsonb_build_object('user_id', r.peer_id, 'degree', d,
                                                       'micro_p', v_p, 'd_myzel', v_d);
      END IF;
    END LOOP;
  END LOOP;
  -- Resto exacto al pool: garantiza P_Actor + sum(p_v) + P_Pool = B (≥ 3,125 % * B)
  v_pool := v_b - v_actor - v_sum;
  IF v_pool < FLOOR(v_b * COALESCE((v_splits ->> 'pool_min')::numeric, 0.03125))::bigint THEN
    RAISE EXCEPTION 'POOL_INVARIANT: resto % < mínimo 3,125%% de %', v_pool, v_b;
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

-- 2.8) Motor XP: 0 P al subir de nivel (solo XP / permeabilidad).
--      Se reemplaza el cuerpo (misma firma): el bono de nivel ya NO
--      emite impact_credits ni ic_ledger (línea roja FGO).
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

    -- LÍNEA ROJA FGO: subir de nivel otorga 0 P (jamás impact_credits /
    -- ic_ledger / p_lots). Solo XP y, vía refresh, permeabilidad D_Myzel.
    RETURN jsonb_build_object(
        'status','ok',
        'pillar',p_pillar,
        'amount',p_amount,
        'pillar_xp',v_new_xp,
        'level',v_new_level,
        'level_up', v_new_level > v_old_level,
        'level_up_bonus_points', 0,
        'points_emitted', 0
    );
END;
$xp$;
REVOKE ALL ON FUNCTION public.internal_award_pillar_xp(uuid,text,integer,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_award_pillar_xp(uuid,text,integer,text,text) TO service_role;

-- ------------------------------------------------------------
-- 3) UNLOCK-SLOTS PARALELOS (1-4) Y MULTIPLICADOR ADITIVO F_eff
-- ------------------------------------------------------------

-- 3.1) F_eff = min(F_Cap, M_Stufe + B_Synergie + B_Shop) — solo XP.
--      M_Stufe desde fgo_tier_thresholds vía XP total; anteile desde
--      rechnerisch_voll_eingezahlte_anteile + perspektivische_anteile.
--      Mora > 14 días (tramo IN_DEFAULT) fuerza M_Stufe = 1.0 y
--      B_Synergie = 0.0. Devuelve también allowed_slots (1..4).
CREATE OR REPLACE FUNCTION public.get_effective_xp_multiplier(p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_xp int; v_level int;
  v_tiers jsonb := COALESCE(public.get_rule_json('fgo_tier_thresholds'),
    '{"1":{"xp":0,"mult":1.0,"slots":1},"2":{"xp":1500,"mult":1.5,"slots":2},"3":{"xp":6000,"mult":2.2,"slots":3},"4":{"xp":18000,"mult":3.0,"slots":4}}'::jsonb);
  v_cap numeric := COALESCE(public.get_rule_num('fgo_xp_cap'), 4.0);
  v_syn_cfg numeric := COALESCE(public.get_rule_num('fgo_synergy_bonus'), 0.1);
  v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  v_voll int := 0; v_parked bigint := 0; v_persp bigint := 0;
  v_agio numeric(12,6); v_disc numeric(5,2); v_price numeric(12,6);
  v_in_default boolean := false;
  v_tier text := '1'; v_tier_xp numeric := -1; v_mult numeric := 1.0; v_slots int := 1;
  v_bshop numeric := 0; v_f numeric; v_syn numeric := 0;
  k text; t jsonb;
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'USER_REQUIRED'; END IF;
  v_xp := public.myzel_total_xp(p_user_id);
  v_level := public.myzel_total_level(p_user_id);
  FOR k, t IN SELECT * FROM jsonb_each(v_tiers) LOOP
    IF (t ->> 'xp')::numeric <= v_xp AND (t ->> 'xp')::numeric >= v_tier_xp THEN
      v_tier := k; v_tier_xp := (t ->> 'xp')::numeric;
      v_mult := (t ->> 'mult')::numeric; v_slots := (t ->> 'slots')::int;
    END IF;
  END LOOP;
  -- rechnerisch_voll_eingezahlte_anteile (solo nominal pagado)
  SELECT COALESCE(SUM(nominal_eur), 0) INTO v_voll
  FROM public.member_share_register WHERE user_id = p_user_id;
  v_voll := FLOOR(v_voll / 0.01)::int;
  -- perspektivische_anteile (PARKED_WEG_B → € → participaciones)
  SELECT COALESCE(SUM(micro_p_remaining), 0) INTO v_parked
  FROM public.p_lots WHERE user_id = p_user_id AND state = 'PARKED_WEG_B';
  SELECT agio_per_share_eur, aktiven_agio_discount_pct INTO v_agio, v_disc
  FROM public.agio_config_history WHERE valid_from <= NOW() ORDER BY valid_from DESC LIMIT 1;
  v_price := 0.01 + COALESCE(v_agio, 0) * (1 - COALESCE(v_disc, 10) / 100);
  IF v_price > 0 THEN
    v_persp := FLOOR(v_parked::numeric / (v_mpp * 100) / v_price)::bigint;
  END IF;
  -- mora > 14 días: el cron marca IN_DEFAULT; fuerza M_Stufe = 1.0 y B_Synergie = 0
  SELECT EXISTS (SELECT 1 FROM public.participation_tranches
                 WHERE user_id = p_user_id AND status = 'IN_DEFAULT') INTO v_in_default;
  IF v_in_default THEN
    v_mult := 1.0; v_syn := 0.0;
  ELSIF v_voll + v_persp > 0 THEN
    v_syn := v_syn_cfg;
  END IF;
  -- B_Shop: boosts activos de la tienda digital (solo XP)
  SELECT COALESCE(SUM(boost_add), 0) INTO v_bshop
  FROM public.user_active_xp_boosts WHERE user_id = p_user_id AND expires_at > NOW();
  v_f := LEAST(v_cap, v_mult + v_syn + v_bshop);
  RETURN jsonb_build_object(
    'ok', true, 'user_id', p_user_id,
    'f_eff', v_f, 'f_cap', v_cap,
    'm_stufe', v_mult, 'b_synergie', v_syn, 'b_shop', v_bshop,
    'tier', v_tier, 'level', v_level, 'total_xp', v_xp,
    'rechnerisch_voll_eingezahlte_anteile', v_voll,
    'perspektivische_anteile', v_persp,
    'anteile_total', v_voll + v_persp,
    'in_default', v_in_default,
    'allowed_slots', LEAST(4, GREATEST(1, v_slots)),
    'points_emitted', 0
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.get_effective_xp_multiplier(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_effective_xp_multiplier(uuid) TO authenticated, service_role;

-- 3.2) Semilla del catálogo de nodos (solo si está vacío)
INSERT INTO public.unlock_nodes_catalog (code, title_es, title_de, description_es, description_de, xp_reward, min_level, duration_hours)
SELECT * FROM (VALUES
  ('myzel_degree_2', 'Grado Myzel 2', 'Myzel-Grad 2', 'Abre el grado 2 del micelio (12,5 %).', 'Öffnet Myzel-Grad 2 (12,5 %).', 100, 2, 72),
  ('myzel_degree_3', 'Grado Myzel 3', 'Myzel-Grad 3', 'Abre el grado 3 del micelio (6,25 %).', 'Öffnet Myzel-Grad 3 (6,25 %).', 250, 3, 168),
  ('myzel_degree_4', 'Grado Myzel 4', 'Myzel-Grad 4', 'Abre el grado 4 del micelio (3,125 %).', 'Öffnet Myzel-Grad 4 (3,125 %).', 500, 5, 336),
  ('satellite_layer_alpha', 'Capa satelital Alfa', 'Satellitenschicht Alpha', 'Capa satelital alfa de la red.', 'Satellitenschicht Alpha des Netzes.', 150, 3, 120),
  ('satellite_layer_beta', 'Capa satelital Beta', 'Satellitenschicht Beta', 'Capa satelital beta de la red.', 'Satellitenschicht Beta des Netzes.', 300, 4, 240),
  ('governance_tool_proposals', 'Herramienta de gobernanza: propuestas', 'Governance-Tool: Anträge', 'Permite crear propuestas de gobernanza.', 'Ermöglicht Governance-Anträge.', 200, 4, 96),
  ('governance_tool_voting', 'Herramienta de gobernanza: votación', 'Governance-Tool: Abstimmung', 'Permite votar propuestas de gobernanza.', 'Ermöglicht Abstimmungen.', 200, 5, 96)
) AS v(code, title_es, title_de, description_es, description_de, xp_reward, min_level, duration_hours)
WHERE NOT EXISTS (SELECT 1 FROM public.unlock_nodes_catalog);

-- 3.3) start_unlock_slot: valida slot ≤ allowed_slots, modo
--      PARALLEL/SEQUENTIAL y nodo no completado (Bestandsschutz)
CREATE OR REPLACE FUNCTION public.start_unlock_slot(p_slot_index int, p_node_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_allowed int; v_level int;
  v_node record; v_slot record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  IF p_slot_index IS NULL OR p_slot_index NOT BETWEEN 1 AND 4 THEN
    RAISE EXCEPTION 'SLOT_INDEX_INVALID: 1..4';
  END IF;
  SELECT * INTO v_node FROM public.unlock_nodes_catalog WHERE id = p_node_id AND is_active = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'NODE_NOT_FOUND_OR_INACTIVE'; END IF;
  v_level := public.myzel_total_level(v_uid);
  IF v_node.min_level > v_level THEN
    RAISE EXCEPTION 'LEVEL_TOO_LOW: el nodo requiere nivel %', v_node.min_level;
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_completed_unlocks WHERE user_id = v_uid AND node_id = p_node_id) THEN
    RAISE EXCEPTION 'NODE_ALREADY_COMPLETED: Bestandsschutz permanente';
  END IF;
  v_allowed := COALESCE((public.get_effective_xp_multiplier(v_uid) ->> 'allowed_slots')::int, 1);
  IF p_slot_index > v_allowed THEN
    RAISE EXCEPTION 'SLOT_NOT_ALLOWED: slots permitidos para tu nivel: %', v_allowed;
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_unlock_slots WHERE user_id = v_uid AND mode = 'SEQUENTIAL')
     AND EXISTS (SELECT 1 FROM public.user_unlock_slots
                 WHERE user_id = v_uid AND slot_index <> p_slot_index
                   AND state IN ('ACTIVE','READY_TO_CLAIM')) THEN
    RAISE EXCEPTION 'SEQUENTIAL_MODE: ya hay otro slot en curso';
  END IF;
  SELECT * INTO v_slot FROM public.user_unlock_slots
  WHERE user_id = v_uid AND slot_index = p_slot_index FOR UPDATE;
  IF FOUND AND v_slot.state <> 'EMPTY' THEN
    RAISE EXCEPTION 'SLOT_OCCUPIED: estado actual %', v_slot.state;
  END IF;
  INSERT INTO public.user_unlock_slots
    (user_id, slot_index, node_id, state, mode, tasks_done, timer_started_at, started_at, maturing_ends_at, is_grandfathered)
  VALUES
    (v_uid, p_slot_index, p_node_id, 'ACTIVE', 'PARALLEL', false, NOW(), NOW(),
     CASE WHEN v_node.duration_hours IS NOT NULL THEN NOW() + (v_node.duration_hours || ' hours')::interval ELSE NULL END,
     true)
  ON CONFLICT (user_id, slot_index) DO UPDATE SET
    node_id = EXCLUDED.node_id, state = 'ACTIVE', tasks_done = false,
    timer_started_at = EXCLUDED.timer_started_at, started_at = EXCLUDED.started_at,
    maturing_ends_at = EXCLUDED.maturing_ends_at, updated_at = NOW();
  RETURN jsonb_build_object('ok', true, 'user_id', v_uid, 'slot_index', p_slot_index,
    'node_id', p_node_id, 'state', 'ACTIVE', 'mode', 'PARALLEL', 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.start_unlock_slot(int, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_unlock_slot(int, uuid) TO authenticated, service_role;

-- 3.4) Marca las tareas del slot como hechas (motor de misiones)
CREATE OR REPLACE FUNCTION public.mark_unlock_slot_tasks_done(p_slot_index int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  UPDATE public.user_unlock_slots
  SET tasks_done = true, updated_at = NOW()
  WHERE user_id = v_uid AND slot_index = p_slot_index AND state = 'ACTIVE';
  IF NOT FOUND THEN RAISE EXCEPTION 'SLOT_NOT_ACTIVE'; END IF;
  RETURN jsonb_build_object('ok', true, 'slot_index', p_slot_index, 'tasks_done', true);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.mark_unlock_slot_tasks_done(int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_unlock_slot_tasks_done(int) TO authenticated, service_role;

-- 3.5) abandon_unlock_slot: solo slots ACTIVE vuelven a EMPTY;
--      los ACTIVE en curso terminan solos (Bestandsschutz) y un
--      READY_TO_CLAIM no se puede abandonar (hay que reclamarlo)
CREATE OR REPLACE FUNCTION public.abandon_unlock_slot(p_slot_index int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_slot record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT * INTO v_slot FROM public.user_unlock_slots
  WHERE user_id = v_uid AND slot_index = p_slot_index FOR UPDATE;
  IF NOT FOUND OR v_slot.state = 'EMPTY' THEN RAISE EXCEPTION 'SLOT_EMPTY'; END IF;
  IF v_slot.state <> 'ACTIVE' THEN
    RAISE EXCEPTION 'SLOT_NOT_ABANDONABLE: estado % (reclama READY_TO_CLAIM)', v_slot.state;
  END IF;
  UPDATE public.user_unlock_slots
  SET state = 'EMPTY', node_id = NULL, tasks_done = false,
      timer_started_at = NULL, started_at = NULL, maturing_ends_at = NULL, updated_at = NOW()
  WHERE id = v_slot.id;
  RETURN jsonb_build_object('ok', true, 'slot_index', p_slot_index, 'state', 'EMPTY');
END $fn$;
REVOKE EXECUTE ON FUNCTION public.abandon_unlock_slot(int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.abandon_unlock_slot(int) TO authenticated, service_role;

-- 3.6) claim_unlock_slot: exige tasks_done AND maturing_ends_at <= NOW();
--      inserta user_completed_unlocks (Bestandsschutz permanente),
--      desbloquea el grado/funcionalidad y devuelve el slot a EMPTY
CREATE OR REPLACE FUNCTION public.claim_unlock_slot(p_slot_index int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_slot record; v_node record; v_degree int;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT * INTO v_slot FROM public.user_unlock_slots
  WHERE user_id = v_uid AND slot_index = p_slot_index FOR UPDATE;
  IF NOT FOUND OR v_slot.state = 'EMPTY' THEN RAISE EXCEPTION 'SLOT_EMPTY'; END IF;
  IF v_slot.state = 'ACTIVE' THEN
    IF NOT (v_slot.tasks_done = true AND v_slot.maturing_ends_at IS NOT NULL AND v_slot.maturing_ends_at <= NOW()) THEN
      RAISE EXCEPTION 'SLOT_NOT_READY: requiere tasks_done y maduración cumplida';
    END IF;
    UPDATE public.user_unlock_slots SET state = 'READY_TO_CLAIM', updated_at = NOW() WHERE id = v_slot.id;
    v_slot.state := 'READY_TO_CLAIM';
  END IF;
  IF v_slot.state <> 'READY_TO_CLAIM' THEN
    RAISE EXCEPTION 'SLOT_NOT_CLAIMABLE: estado %', v_slot.state;
  END IF;
  SELECT * INTO v_node FROM public.unlock_nodes_catalog WHERE id = v_slot.node_id;
  -- Bestandsschutz: un nodo COMPLETED jamás vuelve a bloquearse
  INSERT INTO public.user_completed_unlocks (user_id, node_id)
  VALUES (v_uid, v_slot.node_id)
  ON CONFLICT (user_id, node_id) DO NOTHING;
  -- desbloquea el grado myzel correspondiente
  IF v_node.code ~ '^myzel_degree_[2-4]$' THEN
    v_degree := (regexp_match(v_node.code, 'myzel_degree_([2-4])'))[1]::int;
    UPDATE public.profiles
    SET unlocked_myzel_degree = GREATEST(unlocked_myzel_degree, v_degree)
    WHERE id = v_uid;
  END IF;
  -- recompensa en XP del nodo (solo XP; 0 P)
  IF v_node.xp_reward > 0 THEN
    PERFORM public.internal_award_pillar_xp(v_uid, 'community', v_node.xp_reward,
      'unlock_node:' || v_node.code, 'unlock:' || v_uid::text || ':' || v_node.id::text);
  END IF;
  -- el slot vuelve a EMPTY (el nodo ya quedó permanente en completed_unlocks)
  UPDATE public.user_unlock_slots
  SET state = 'EMPTY', node_id = NULL, tasks_done = false,
      timer_started_at = NULL, started_at = NULL, maturing_ends_at = NULL,
      claimed_at = NOW(), updated_at = NOW()
  WHERE id = v_slot.id;
  RETURN jsonb_build_object('ok', true, 'slot_index', p_slot_index, 'node_id', v_slot.node_id,
    'node_code', v_node.code, 'state', 'EMPTY', 'completed', true, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.claim_unlock_slot(int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_unlock_slot(int) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 4) TIENDA DIGITAL (cobro vía internal_spend_p_priority:
--    UNMATURED LIFO → STAGE_B FIFO → STAGE_A FIFO)
-- ------------------------------------------------------------

-- 4.1) Semilla de artículos digitales base (solo si está vacía)
INSERT INTO public.digital_shop_catalog (sku, kind, title_es, title_de, description_es, description_de, price_micro_p, boost_add, duration_hours, is_active, effect_json)
SELECT * FROM (VALUES
  ('mission_unlock_early', 'MISSION_UNLOCK', 'Desbloqueo anticipado de misión', 'Vorzeitiges Missions-Unlock', 'Quita el cooldown de una misión.', 'Entfernt den Cooldown einer Mission.', 50000, NULL, NULL, true, '{"effect":"mission_cooldown_remove"}'::jsonb),
  ('xp_boost_05_24h', 'XP_BOOST', 'XP-Boost +0.5 durante 24 h', 'XP-Boost +0,5 für 24 h', 'Multiplicador XP aditivo +0.5 (24 h).', 'Additiver XP-Multiplikator +0,5 (24 h).', 25000, 0.50, 24, true, '{}'::jsonb),
  ('xp_boost_10_6h', 'XP_BOOST', 'XP-Boost +1.0 durante 6 h', 'XP-Boost +1,0 für 6 h', 'Multiplicador XP aditivo +1.0 (6 h).', 'Additiver XP-Multiplikator +1,0 (6 h).', 40000, 1.00, 6, true, '{}'::jsonb),
  ('slot_accel_25pct', 'SLOT_ACCELERATOR', 'Acelerador de slot -25 %', 'Slot-Beschleuniger -25 %', 'Reduce un 25 % el tiempo de maduración de un slot.', 'Verkürzt die Reifezeit eines Slots um 25 %.', 30000, NULL, NULL, true, '{"mode":"pct","value":0.25}'::jsonb),
  ('slot_accel_50pct', 'SLOT_ACCELERATOR', 'Acelerador de slot -50 %', 'Slot-Beschleuniger -50 %', 'Reduce un 50 % el tiempo de maduración de un slot.', 'Verkürzt die Reifezeit eines Slots um 50 %.', 55000, NULL, NULL, true, '{"mode":"pct","value":0.50}'::jsonb),
  ('slot_accel_24h', 'SLOT_ACCELERATOR', 'Acelerador de slot -24 h', 'Slot-Beschleuniger -24 h', 'Resta 24 h a la maduración de un slot.', 'Zieht 24 h von der Slot-Reife ab.', 45000, NULL, NULL, true, '{"mode":"hours","value":24}'::jsonb),
  ('badge_pionero_digital', 'COSMETIC', 'Insignia Pionero Digital', 'Abzeichen Digitaler Pionier', 'Insignia cosmética de perfil.', 'Kosmetisches Profil-Abzeichen.', 10000, NULL, NULL, true, '{"badge":"pionero_digital"}'::jsonb)
) AS v(sku, kind, title_es, title_de, description_es, description_de, price_micro_p, boost_add, duration_hours, is_active, effect_json)
WHERE NOT EXISTS (SELECT 1 FROM public.digital_shop_catalog);

-- 4.2) Compra: cobra en Micro-P (UNMATURED LIFO → STAGE_B FIFO →
--      STAGE_A FIFO), aplica el efecto y audita en p_ledger_events
CREATE OR REPLACE FUNCTION public.purchase_digital_shop_item(
  p_item_id uuid, p_target_slot_index int DEFAULT NULL, p_target_mission_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_item record; v_slot record; v_meta jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT * INTO v_item FROM public.digital_shop_catalog WHERE id = p_item_id AND is_active = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'ITEM_NOT_FOUND_OR_INACTIVE'; END IF;
  -- Cobro con prioridad estricta: UNMATURED LIFO → STAGE_B FIFO → STAGE_A FIFO
  PERFORM public.internal_spend_p_priority(v_uid, v_item.price_micro_p, 'DIGITAL_SHOP:' || v_item.sku, p_item_id);
  v_meta := jsonb_build_object('sku', v_item.sku, 'kind', v_item.kind, 'price_micro_p', v_item.price_micro_p);
  IF v_item.kind = 'XP_BOOST' THEN
    -- activa o EXTIENDE un boost activo de la misma fuerza (aditivo, solo XP)
    UPDATE public.user_active_xp_boosts
    SET expires_at = expires_at + (v_item.duration_hours || ' hours')::interval
    WHERE user_id = v_uid AND shop_item_id = p_item_id AND boost_add = v_item.boost_add AND expires_at > NOW();
    IF NOT FOUND THEN
      INSERT INTO public.user_active_xp_boosts (user_id, shop_item_id, boost_add, starts_at, expires_at)
      VALUES (v_uid, p_item_id, v_item.boost_add, NOW(), NOW() + (v_item.duration_hours || ' hours')::interval);
    END IF;
    v_meta := v_meta || jsonb_build_object('effect', 'xp_boost', 'boost_add', v_item.boost_add,
                                           'duration_hours', v_item.duration_hours);
  ELSIF v_item.kind = 'SLOT_ACCELERATOR' THEN
    IF p_target_slot_index IS NULL THEN RAISE EXCEPTION 'TARGET_SLOT_REQUIRED'; END IF;
    SELECT * INTO v_slot FROM public.user_unlock_slots
    WHERE user_id = v_uid AND slot_index = p_target_slot_index AND state = 'ACTIVE' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'SLOT_NOT_ACTIVE'; END IF;
    IF v_item.effect_json ->> 'mode' = 'pct' THEN
      UPDATE public.user_unlock_slots
      SET maturing_ends_at = NOW() + (maturing_ends_at - NOW()) * (1 - (v_item.effect_json ->> 'value')::numeric),
          updated_at = NOW()
      WHERE id = v_slot.id;
    ELSE
      UPDATE public.user_unlock_slots
      SET maturing_ends_at = maturing_ends_at - ((v_item.effect_json ->> 'value')::int || ' hours')::interval,
          updated_at = NOW()
      WHERE id = v_slot.id;
    END IF;
    UPDATE public.user_unlock_slots SET state = 'READY_TO_CLAIM', updated_at = NOW()
    WHERE id = v_slot.id AND tasks_done = true AND maturing_ends_at <= NOW();
    v_meta := v_meta || jsonb_build_object('effect', 'slot_accelerator', 'slot_index', p_target_slot_index,
                                           'mode', v_item.effect_json ->> 'mode', 'value', v_item.effect_json ->> 'value');
  ELSIF v_item.kind = 'MISSION_UNLOCK' THEN
    IF p_target_mission_id IS NULL THEN RAISE EXCEPTION 'TARGET_MISSION_REQUIRED'; END IF;
    v_meta := v_meta || jsonb_build_object('effect', 'mission_cooldown_remove', 'mission_id', p_target_mission_id);
  ELSIF v_item.kind = 'COSMETIC' THEN
    v_meta := v_meta || jsonb_build_object('effect', 'cosmetic_badge', 'badge', v_item.effect_json ->> 'badge');
  END IF;
  -- Auditoría del efecto (el débito ya quedó en los eventos SPEND)
  INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, metadata)
  VALUES (v_uid, NULL, -v_item.price_micro_p, 'UNMATURED', 'UNMATURED', 'DIGITAL_SHOP_PURCHASE',
          v_meta || jsonb_build_object('item_id', p_item_id, 'target_slot_index', p_target_slot_index,
                                       'target_mission_id', p_target_mission_id, 'points_emitted', 0));
  RETURN jsonb_build_object('ok', true, 'item_id', p_item_id, 'sku', v_item.sku, 'kind', v_item.kind,
    'spent_micro_p', v_item.price_micro_p, 'effect', v_meta, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.purchase_digital_shop_item(uuid, int, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.purchase_digital_shop_item(uuid, int, uuid) TO authenticated, service_role;

-- 4.3) Limpieza de XP-boosts expirados (cron, service_role)
CREATE OR REPLACE FUNCTION public.internal_cleanup_expired_xp_boosts()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_n int := 0;
BEGIN
  DELETE FROM public.user_active_xp_boosts WHERE expires_at <= NOW();
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'deleted_expired_boosts', v_n);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.internal_cleanup_expired_xp_boosts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_cleanup_expired_xp_boosts() TO service_role;

-- ------------------------------------------------------------
-- 5) RPCs DE ADMIN (require_admin() + admin_config_audit_log)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_upsert_unlock_node(
  p_code text, p_title_es text DEFAULT NULL, p_title_de text DEFAULT NULL,
  p_description_es text DEFAULT NULL, p_description_de text DEFAULT NULL,
  p_xp_reward int DEFAULT 0, p_min_level int DEFAULT 1,
  p_duration_hours int DEFAULT NULL, p_is_active boolean DEFAULT true
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_old jsonb; v_id uuid;
BEGIN
  PERFORM public.require_admin();
  IF p_code IS NULL OR btrim(p_code) = '' THEN RAISE EXCEPTION 'CODE_REQUIRED'; END IF;
  IF p_xp_reward IS NULL OR p_xp_reward < 0 THEN RAISE EXCEPTION 'XP_REWARD_INVALID'; END IF;
  IF p_min_level IS NULL OR p_min_level < 1 THEN RAISE EXCEPTION 'MIN_LEVEL_INVALID'; END IF;
  IF p_duration_hours IS NOT NULL AND p_duration_hours <= 0 THEN RAISE EXCEPTION 'DURATION_INVALID'; END IF;
  SELECT jsonb_build_object('title_es', title_es, 'title_de', title_de, 'xp_reward', xp_reward,
                            'min_level', min_level, 'duration_hours', duration_hours, 'is_active', is_active)
    INTO v_old FROM public.unlock_nodes_catalog WHERE code = p_code;
  INSERT INTO public.unlock_nodes_catalog (code, title_es, title_de, description_es, description_de,
                                           xp_reward, min_level, duration_hours, is_active)
  VALUES (btrim(p_code), p_title_es, p_title_de, p_description_es, p_description_de,
          p_xp_reward, p_min_level, p_duration_hours, COALESCE(p_is_active, true))
  ON CONFLICT (code) DO UPDATE SET
    title_es = COALESCE(EXCLUDED.title_es, unlock_nodes_catalog.title_es),
    title_de = COALESCE(EXCLUDED.title_de, unlock_nodes_catalog.title_de),
    description_es = COALESCE(EXCLUDED.description_es, unlock_nodes_catalog.description_es),
    description_de = COALESCE(EXCLUDED.description_de, unlock_nodes_catalog.description_de),
    xp_reward = EXCLUDED.xp_reward, min_level = EXCLUDED.min_level,
    duration_hours = EXCLUDED.duration_hours, is_active = EXCLUDED.is_active
  RETURNING id INTO v_id;
  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'unlock_node', p_code, v_old,
          jsonb_build_object('id', v_id, 'xp_reward', p_xp_reward, 'min_level', p_min_level,
                             'duration_hours', p_duration_hours, 'is_active', COALESCE(p_is_active, true)));
  RETURN jsonb_build_object('ok', true, 'node_id', v_id, 'code', p_code, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_upsert_unlock_node(text, text, text, text, text, int, int, int, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_upsert_unlock_node(text, text, text, text, text, int, int, int, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_upsert_digital_shop_item(
  p_sku text, p_kind text, p_title_es text DEFAULT NULL, p_title_de text DEFAULT NULL,
  p_description_es text DEFAULT NULL, p_description_de text DEFAULT NULL,
  p_price_micro_p bigint DEFAULT NULL, p_boost_add numeric DEFAULT NULL,
  p_duration_hours int DEFAULT NULL, p_is_active boolean DEFAULT true,
  p_effect_json jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_old jsonb; v_id uuid;
BEGIN
  PERFORM public.require_admin();
  IF p_sku IS NULL OR btrim(p_sku) = '' THEN RAISE EXCEPTION 'SKU_REQUIRED'; END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('MISSION_UNLOCK','XP_BOOST','SLOT_ACCELERATOR','COSMETIC') THEN
    RAISE EXCEPTION 'KIND_INVALID';
  END IF;
  IF p_price_micro_p IS NULL OR p_price_micro_p <= 0 THEN RAISE EXCEPTION 'PRICE_MICRO_P_POSITIVE_REQUIRED'; END IF;
  IF p_boost_add IS NOT NULL AND p_boost_add <= 0 THEN RAISE EXCEPTION 'BOOST_ADD_INVALID'; END IF;
  IF p_duration_hours IS NOT NULL AND p_duration_hours <= 0 THEN RAISE EXCEPTION 'DURATION_INVALID'; END IF;
  SELECT jsonb_build_object('kind', kind, 'price_micro_p', price_micro_p, 'boost_add', boost_add,
                            'duration_hours', duration_hours, 'is_active', is_active, 'effect_json', effect_json)
    INTO v_old FROM public.digital_shop_catalog WHERE sku = p_sku;
  INSERT INTO public.digital_shop_catalog (sku, kind, title_es, title_de, description_es, description_de,
                                           price_micro_p, boost_add, duration_hours, is_active, effect_json)
  VALUES (btrim(p_sku), p_kind, p_title_es, p_title_de, p_description_es, p_description_de,
          p_price_micro_p, p_boost_add, p_duration_hours, COALESCE(p_is_active, true), COALESCE(p_effect_json, '{}'::jsonb))
  ON CONFLICT (sku) DO UPDATE SET
    kind = EXCLUDED.kind,
    title_es = COALESCE(EXCLUDED.title_es, digital_shop_catalog.title_es),
    title_de = COALESCE(EXCLUDED.title_de, digital_shop_catalog.title_de),
    description_es = COALESCE(EXCLUDED.description_es, digital_shop_catalog.description_es),
    description_de = COALESCE(EXCLUDED.description_de, digital_shop_catalog.description_de),
    price_micro_p = EXCLUDED.price_micro_p, boost_add = EXCLUDED.boost_add,
    duration_hours = EXCLUDED.duration_hours, is_active = EXCLUDED.is_active,
    effect_json = EXCLUDED.effect_json
  RETURNING id INTO v_id;
  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'digital_shop_item', p_sku, v_old,
          jsonb_build_object('id', v_id, 'kind', p_kind, 'price_micro_p', p_price_micro_p,
                             'boost_add', p_boost_add, 'duration_hours', p_duration_hours,
                             'is_active', COALESCE(p_is_active, true), 'effect_json', COALESCE(p_effect_json, '{}'::jsonb)));
  RETURN jsonb_build_object('ok', true, 'item_id', v_id, 'sku', p_sku, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_upsert_digital_shop_item(text, text, text, text, text, text, bigint, numeric, int, boolean, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_upsert_digital_shop_item(text, text, text, text, text, text, bigint, numeric, int, boolean, jsonb) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 6) FLAGS DE UI: micelio simétrico, unlock-slots y tienda digital
-- ------------------------------------------------------------
UPDATE public.system_rules_config
SET json_value = COALESCE(json_value, '{}'::jsonb) || '{"fgo_symmetric_myzel_enabled": true, "fgo_unlock_slots_enabled": true, "fgo_digital_shop_enabled": true}'::jsonb,
    updated_at = NOW()
WHERE rule_key = 'ui_feature_flags';
