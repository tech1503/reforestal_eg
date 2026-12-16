-- ============================================================
-- EA6 / SYNC-1 — Unificación de red micelio, ledger de tienda
-- digital, nivel XP y notificaciones descriptivas en SQL.
-- Idempotente y no destructiva de esquema (sin DROP de tablas):
-- las RPCs existentes conservan firma y JSON de salida exactos.
-- Fixes: B1 (myzel_network + mycelium_edges ACTIVE), B3 (nivel
-- XP vía GREATEST(profiles.xp, user_xp)), B4 (asiento único
-- DIGITAL_SHOP_PURCHASE + saneamiento + notificaciones),
-- B2 (campana en bonos/misiones admin), B6-RLS (SELECT admin
-- sobre cofounder_waitlist).
-- ============================================================

-- ------------------------------------------------------------
-- 1) B1 — myzel_network: el recorrido G1..G4 incorpora las
--    aristas P2P activas de mycelium_edges (bidireccionales).
--    Firma y columnas de retorno intactas; control de visitados
--    y DISTINCT ON (menor grado) ya existentes se conservan.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.myzel_network(
    p_user_id UUID DEFAULT auth.uid(),
    p_max_depth INTEGER DEFAULT 4
)
RETURNS TABLE(
    degree INTEGER,
    peer_id UUID,
    public_handle TEXT,
    via TEXT,
    luminosity NUMERIC,
    membership_stage TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $network$
BEGIN
    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'USER_ID_REQUIRED';
    END IF;

    IF p_user_id IS DISTINCT FROM auth.uid()
       AND COALESCE(auth.role(), '') <> 'service_role'
       AND NOT public.is_admin_safe() THEN
        RAISE EXCEPTION 'FRAUD_BLOCKED: cannot read the network of another user';
    END IF;

    IF p_max_depth IS NULL OR p_max_depth < 1 OR p_max_depth > 4 THEN
        RAISE EXCEPTION 'INVALID_DEPTH: p_max_depth must be between 1 and 4';
    END IF;

    RETURN QUERY
    WITH RECURSIVE edges AS (
        SELECT p.referrer_id AS a, p.id AS b, 'referral'::TEXT AS via
        FROM public.profiles p
        WHERE p.referrer_id IS NOT NULL
        UNION
        SELECT al.user_a_id, al.user_b_id, 'anastomosis'::TEXT
        FROM public.anastomosis_log al
        WHERE al.status = 'COMPLETED'
        UNION
        SELECT e.user_low_id, e.user_high_id, 'mycelium'::TEXT
        FROM public.mycelium_edges e
        WHERE e.status = 'ACTIVE'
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
        WHERE r.depth < p_max_depth
          AND NOT (n.dst = ANY(r.path))
    ),
    dedup AS (
        SELECT DISTINCT ON (r.peer_id)
            r.peer_id, r.depth, r.via
        FROM reach r
        ORDER BY r.peer_id, r.depth ASC
    )
    SELECT
        d.depth AS degree,
        d.peer_id,
        p.referral_code AS public_handle,
        d.via,
        COALESCE(nb.luminosity, 1.0)::NUMERIC AS luminosity,
        p.membership_stage
    FROM dedup d
    JOIN public.profiles p ON p.id = d.peer_id
    LEFT JOIN public.node_brightness nb ON nb.node_id = d.peer_id::TEXT
    ORDER BY d.depth, p.referral_code NULLS LAST;
END;
$network$;
ALTER FUNCTION public.myzel_network(uuid, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.myzel_network(uuid, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.myzel_network(uuid, integer) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 2) B3 — Fuente única de nivel XP: GREATEST entre el nivel de
--    profiles.xp (producción real) y el nivel legacy user_xp, vía
--    xp_level_thresholds. Firma intacta.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.myzel_total_level(p_user_id uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((
    SELECT t.level
    FROM public.xp_level_thresholds t
    WHERE t.xp_required <= GREATEST(
      COALESCE((SELECT p.xp FROM public.profiles p WHERE p.id = p_user_id), 0),
      public.myzel_total_xp(p_user_id)
    )
    ORDER BY t.xp_required DESC
    LIMIT 1
  ), 1)::integer;
$$;
REVOKE EXECUTE ON FUNCTION public.myzel_total_level(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.myzel_total_level(uuid) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 3) B3 — Cupo G1: mismo nivel GREATEST(profiles.xp, user_xp)
--    alimenta fgo_xp_levels_table / fgo_degree1_contact_limits
--    (cupos 5 / 8 / 12 ... 100). Firma intacta.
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
  v_level := COALESCE((
    SELECT t.level FROM public.xp_level_thresholds t
    WHERE t.xp_required <= GREATEST(
      COALESCE((SELECT p.xp FROM public.profiles p WHERE p.id = p_user_id), 0),
      public.myzel_total_xp(p_user_id))
    ORDER BY t.xp_required DESC LIMIT 1
  ), 1);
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
-- 4) B4 — Helper server-only de notificación de canje (usuario
--    + admin_alert). Dedupe por txid (clave única por transacción).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.internal_shop_purchase_notify(
  p_user_id uuid, p_item_id uuid, p_sku text, p_item_title text,
  p_kind text, p_price_p numeric, p_effect_summary text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_nick text;
  v_key text := 'shop_purchase:' || txid_current()::text;
BEGIN
  SELECT COALESCE(nickname, referral_code, 'usuario') INTO v_nick
  FROM public.profiles WHERE id = p_user_id;
  INSERT INTO public.notifications (user_id, title, message, notification_type, metadata)
  VALUES (p_user_id,
    'Canje completado: ' || COALESCE(p_item_title, p_sku),
    'Has canjeado [' || COALESCE(p_item_title, p_sku) || '] por -' || p_price_p::text ||
      ' P. Beneficio activado: ' || COALESCE(NULLIF(p_effect_summary, ''), p_kind) || '.',
    'success',
    jsonb_build_object('route', '/dashboard/wallet', 'sku', p_sku, 'item_id', p_item_id,
      'category', p_kind, 'price_p', p_price_p, 'effect_summary', p_effect_summary,
      'dedupe_key', v_key));
  INSERT INTO public.notifications (user_id, title, message, notification_type, metadata)
  SELECT a.id,
    'Canje en tienda digital',
    '@' || COALESCE(v_nick, 'usuario') || ' canjeó [' || COALESCE(p_item_title, p_sku) ||
      '] (' || p_sku || ') por ' || p_price_p::text || ' P',
    'admin_alert',
    jsonb_build_object('route', '/admin', 'sku', p_sku, 'item_id', p_item_id,
      'buyer_id', p_user_id, 'price_p', p_price_p, 'dedupe_key', 'admin_' || v_key)
  FROM public.profiles a
  WHERE a.role = 'admin'
    AND NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.user_id = a.id
        AND n.notification_type = 'admin_alert'
        AND n.metadata ->> 'dedupe_key' = 'admin_' || v_key
    );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.internal_shop_purchase_notify(uuid, uuid, text, text, text, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_shop_purchase_notify(uuid, uuid, text, text, text, numeric, text) TO service_role;

-- ------------------------------------------------------------
-- 5) B4 — purchase_digital_shop_item (4 args): el descuento real
--    de lotes sigue vía internal_spend_p_priority (1 vez), pero
--    sus filas SPEND de esta transacción se consolidan en un único
--    asiento negativo DIGITAL_SHOP_PURCHASE con metadata enriquecida
--    + notificación descriptiva (usuario y admins).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.purchase_digital_shop_item(
  p_item_id uuid, p_target_slot_index int DEFAULT NULL, p_target_mission_id uuid DEFAULT NULL,
  p_metadata jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_item record; v_slot record; v_meta jsonb;
  v_mission_id uuid; v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  v_nick text; v_price_p numeric;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT * INTO v_item FROM public.digital_shop_catalog WHERE id = p_item_id AND is_active = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'ITEM_NOT_FOUND_OR_INACTIVE'; END IF;
  SELECT COALESCE(p.nickname, p.referral_code, 'usuario') INTO v_nick
  FROM public.profiles p WHERE p.id = v_uid;
  v_price_p := ROUND(v_item.price_micro_p::numeric / v_mpp, 6);

  -- Cat. 1 — desbloqueo de misión (mission_cooldown_remove / MISSION_UNLOCK)
  IF v_item.kind = 'MISSION_UNLOCK' OR COALESCE(v_item.effect_json ->> 'effect', '') = 'mission_cooldown_remove' THEN
    v_mission_id := CASE WHEN COALESCE(p_metadata ->> 'mission_id', '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                         THEN (p_metadata ->> 'mission_id')::uuid ELSE p_target_mission_id END;
    IF v_mission_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.genesis_missions WHERE id = v_mission_id) THEN
      RAISE EXCEPTION 'TARGET_MISSION_REQUIRED: indica mission_id en p_metadata o p_target_mission_id';
    END IF;
    -- evitar doble cobro: si ya consta desbloqueada, no se cobra de nuevo
    IF EXISTS (SELECT 1 FROM public.mission_unlock_log u WHERE u.user_id = v_uid AND u.mission_id = v_mission_id) THEN
      RAISE EXCEPTION 'MISSION_ALREADY_UNLOCKED: la misión ya está desbloqueada para ti';
    END IF;
    -- Cobro con prioridad estricta: UNMATURED LIFO → STAGE_B FIFO → STAGE_A FIFO
    PERFORM public.internal_spend_p_priority(v_uid, v_item.price_micro_p, 'DIGITAL_SHOP:' || v_item.sku, p_item_id);
    -- Consolidación: se elimina el asiento SPEND redundante de esta transacción
    DELETE FROM public.p_ledger_events
    WHERE user_id = v_uid AND event_type = 'SPEND' AND delta_micro_p < 0
      AND metadata ->> 'context' = 'DIGITAL_SHOP:' || v_item.sku
      AND metadata ->> 'ref_id' = p_item_id::text
      AND created_at >= NOW() - interval '5 seconds';
    -- Registro del desbloqueo → internal_mission_access otorga acceso inmediato
    INSERT INTO public.mission_unlock_log (user_id, mission_id, method, paid_points)
    VALUES (v_uid, v_mission_id, 'LIFO_BUYIN', GREATEST(1, ROUND(v_item.price_micro_p::numeric / v_mpp)::int))
    ON CONFLICT (user_id, mission_id, method) DO NOTHING;
    v_meta := jsonb_build_object('sku', v_item.sku, 'kind', v_item.kind, 'price_micro_p', v_item.price_micro_p,
                                 'effect', 'mission_cooldown_remove', 'mission_id', v_mission_id);
    INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, metadata)
    VALUES (v_uid, NULL, -v_item.price_micro_p, 'UNMATURED', 'UNMATURED', 'DIGITAL_SHOP_PURCHASE',
            v_meta || jsonb_build_object('item_id', p_item_id, 'target_mission_id', v_mission_id, 'points_emitted', 0,
              'item_title', COALESCE(v_item.title_es, v_item.sku), 'category', v_item.kind,
              'effect_summary', 'mission_cooldown_remove', 'price_p', v_price_p, 'user_nickname', v_nick));
    PERFORM public.internal_shop_purchase_notify(v_uid, p_item_id, v_item.sku,
      COALESCE(v_item.title_es, v_item.sku), v_item.kind, v_price_p, 'mission_cooldown_remove');
    RETURN jsonb_build_object('ok', true, 'item_id', p_item_id, 'sku', v_item.sku, 'kind', v_item.kind,
      'spent_micro_p', v_item.price_micro_p, 'effect', v_meta, 'mission_unlocked', v_mission_id, 'points_emitted', 0);
  END IF;

  -- Resto de artículos: cobro primero (falla con P_INSUFFICIENT sin efectos)
  PERFORM public.internal_spend_p_priority(v_uid, v_item.price_micro_p, 'DIGITAL_SHOP:' || v_item.sku, p_item_id);
  -- Consolidación: asiento único negativo en el ledger (ver arriba)
  DELETE FROM public.p_ledger_events
  WHERE user_id = v_uid AND event_type = 'SPEND' AND delta_micro_p < 0
    AND metadata ->> 'context' = 'DIGITAL_SHOP:' || v_item.sku
    AND metadata ->> 'ref_id' = p_item_id::text
    AND created_at >= NOW() - interval '5 seconds';
  v_meta := jsonb_build_object('sku', v_item.sku, 'kind', v_item.kind, 'price_micro_p', v_item.price_micro_p);
  IF v_item.kind = 'XP_BOOST' THEN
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
  ELSIF v_item.kind = 'COSMETIC' THEN
    v_meta := v_meta || jsonb_build_object('effect', 'cosmetic_badge', 'badge', v_item.effect_json ->> 'badge');
  END IF;
  INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, metadata)
  VALUES (v_uid, NULL, -v_item.price_micro_p, 'UNMATURED', 'UNMATURED', 'DIGITAL_SHOP_PURCHASE',
          v_meta || jsonb_build_object('item_id', p_item_id, 'target_slot_index', p_target_slot_index,
                                       'target_mission_id', p_target_mission_id, 'points_emitted', 0,
                                       'item_title', COALESCE(v_item.title_es, v_item.sku), 'category', v_item.kind,
                                       'effect_summary', COALESCE(v_meta ->> 'effect', v_item.effect_json ->> 'effect', v_item.kind),
                                       'price_p', v_price_p, 'user_nickname', v_nick));
  PERFORM public.internal_shop_purchase_notify(v_uid, p_item_id, v_item.sku,
    COALESCE(v_item.title_es, v_item.sku), v_item.kind, v_price_p,
    COALESCE(v_meta ->> 'effect', v_item.effect_json ->> 'effect', v_item.kind));
  RETURN jsonb_build_object('ok', true, 'item_id', p_item_id, 'sku', v_item.sku, 'kind', v_item.kind,
    'spent_micro_p', v_item.price_micro_p, 'effect', v_meta, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.purchase_digital_shop_item(uuid, int, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.purchase_digital_shop_item(uuid, int, uuid, jsonb) TO authenticated, service_role;

-- Wrapper de compatibilidad: firma legacy (uuid, int, uuid) → delega a la de 4 args
CREATE OR REPLACE FUNCTION public.purchase_digital_shop_item(
  p_item_id uuid, p_target_slot_index int DEFAULT NULL, p_target_mission_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
  RETURN public.purchase_digital_shop_item(p_item_id, p_target_slot_index, p_target_mission_id, NULL);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.purchase_digital_shop_item(uuid, int, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.purchase_digital_shop_item(uuid, int, uuid) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 6) B4 — Saneamiento idempotente del ledger: elimina SOLO las
--    filas SPEND duplicadas de compras digitales pasadas cuando
--    existe su par DIGITAL_SHOP_PURCHASE (mismo user, mismo
--    delta_micro_p < 0, a ≤ 5 s). Corrige el doble -10 P de
--    @cotillon en Staging; segunda ejecución no toca nada.
-- ------------------------------------------------------------
DELETE FROM public.p_ledger_events s
USING public.p_ledger_events d
WHERE s.event_type = 'SPEND'
  AND s.delta_micro_p < 0
  AND s.metadata ->> 'context' LIKE 'DIGITAL_SHOP:%'
  AND d.event_type = 'DIGITAL_SHOP_PURCHASE'
  AND d.user_id = s.user_id
  AND d.delta_micro_p = s.delta_micro_p
  AND d.created_at >= s.created_at - interval '5 seconds'
  AND d.created_at <= s.created_at + interval '5 seconds';

-- ------------------------------------------------------------
-- 7) B2 — Campana al aprobar bono de Co-Creación: +P / +XP con
--    título/motivo, route /dashboard/quests. Firma intacta.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_award_cocreation_bonus(
  p_response_id uuid, p_bonus_points int, p_admin_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid;
  v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
BEGIN
  PERFORM public.require_admin();
  IF p_bonus_points IS NULL OR p_bonus_points < 50 OR p_bonus_points > 100 THEN
    RAISE EXCEPTION 'BONUS_OUT_OF_RANGE: p_bonus_points debe estar entre 50 y 100';
  END IF;
  SELECT user_id INTO v_uid FROM public.user_quest_responses WHERE id = p_response_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'RESPONSE_NOT_FOUND'; END IF;
  IF EXISTS (SELECT 1 FROM public.user_quest_responses WHERE id = p_response_id AND innovation_awarded) THEN
    RAISE EXCEPTION 'ALREADY_AWARDED: este bono ya fue pagado';
  END IF;

  -- 50–100 P como lote FGO (0 ic_ledger, 0 multiplicador sobre P)
  PERFORM public.internal_issue_p_lot(v_uid, p_bonus_points::bigint * v_mpp, 'COCREATION_BONUS', p_response_id, true);
  -- Pulso micelial 50 P (50/50 actor/micelio) vía firma C3 de 3 argumentos
  PERFORM public.myzel_distribute_activity(v_uid, p_response_id, 50::bigint * v_mpp);
  -- 50 XP en profiles.xp (0 user_xp)
  PERFORM public.internal_award_pillar_xp(v_uid, 'community', 50, 'cocreation_bonus', 'cocreate-xp-' || p_response_id::text);

  UPDATE public.user_quest_responses
  SET innovation_awarded = TRUE, admin_feedback = COALESCE(NULLIF(p_admin_note, ''), admin_feedback), updated_at = NOW()
  WHERE id = p_response_id;

  PERFORM public.log_admin_action('award_cocreation_bonus', 'user_quest_responses', p_response_id::text,
    jsonb_build_object('points', p_bonus_points, 'myzel_pulse', 50, 'xp_c', 50));

  -- B2: notificación al beneficiado con los importes acreditados
  INSERT INTO public.notifications (user_id, title, message, notification_type, metadata)
  VALUES (v_uid,
    'Bono de Co-Creación acreditado',
    'Has recibido +' || p_bonus_points::text || ' P (pulso micelial +50 P) y +50 XP por tu aporte de co-creación.',
    'success',
    jsonb_build_object('route', '/dashboard/quests', 'points', p_bonus_points, 'myzel_pulse', 50,
      'xp', 50, 'response_id', p_response_id, 'dedupe_key', 'cocreation_bonus:' || p_response_id::text));

  RETURN jsonb_build_object('ok', true, 'user_id', v_uid, 'bonus_points', p_bonus_points,
                            'myzel_pulse', 50, 'xp_c', 50);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_award_cocreation_bonus(uuid, int, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_award_cocreation_bonus(uuid, int, text) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 8) B2 — Campana al conceder misión por admin (UNLOCK /
--    COMPLETE_AND_REWARD): +P / +XP y título de la misión.
--    Firma intacta.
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

-- ------------------------------------------------------------
-- 9) B6-RLS — Asegura SELECT de admin sobre cofounder_waitlist
--    (además del FOR ALL admin existente y del RPC), para que
--    UserManagement cruce el estado Cofundador EA en SYNC-2.
--    Idempotente vía pg_policies.
-- ------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'cofounder_waitlist' AND policyname = 'cofounder_waitlist_select_admin') THEN
    EXECUTE 'CREATE POLICY "cofounder_waitlist_select_admin" ON public.cofounder_waitlist FOR SELECT TO authenticated USING (public.is_admin())';
  END IF;
END $$;
