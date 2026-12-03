-- ============================================================
-- 20261201120000_c7_fgo_slots_shop_missions_and_product_bonus.sql
-- FASE C7 (sobre feat/fgo-restructure) — CIERRE M0-AUDIT:
--   1) Unlock-Slots 1-4 y multiplicador base indexados por
--      PARTICIPACIONES COMPUTABLES (FGO §6 Abs. 3: rechnerisch voll
--      eingezahlte Anteile + aktiv vorgemerkte perspektivische Anteile
--      de PARKED_WEG_B), no por XP. El nivel XP (fgo_xp_levels_table +
--      profiles.xp) queda SOLO para node.min_level, grados del micelio
--      y get_max_degree1_contacts (Bestandsschutz intacto).
--   2) Tienda digital Cat. 1 (MISSION_UNLOCK / mission_cooldown_remove)
--      escribe en mission_unlock_log (ON CONFLICT DO NOTHING) tras cobrar
--      vía internal_spend_p_priority (UNMATURED LIFO → STAGE_B FIFO →
--      STAGE_A FIFO) y rechaza doble cobro (MISSION_ALREADY_UNLOCKED).
--      Firma compatible: nueva firma opcional p_metadata jsonb; la firma
--      (uuid, int, uuid) queda como wrapper que delega.
--   3) Bono cooperativo en productos (fgo_product_bonus_pct global +
--      exchange_products.bonus_pct por producto, 0-50 %) y canje de
--      productos Trueque SOLO con puntos maduros (MATURED_STAGE_B FIFO →
--      MATURED_STAGE_A FIFO; jamás UNMATURED ni PARKED_WEG_B), con el
--      desglose del bono en p_ledger_events.
--   4) Aktiven-Agio (FGO §8 Abs. 2, 5-10 %): aplica EXCLUSIVAMENTE al
--      convertir puntos reservados (convert_weg_b_to_shares) en
--      participaciones; los tramos en efectivo (create_participation_tranche)
--      pagan el Agio completo y quedan INTACTOS (sin conectar agio_config_history).
--   5) Saneamiento idempotente del catálogo Ola 1 y traducciones:
--      misiones Día-1 activas con wave_number NULL → wave 1, points_cost 0,
--      códigos limpios 1.x; typo de xp_rewards de la misión 2.5; dedup de
--      genesis_mission_translations + índice único + paridad es/de/en/fr.
--
-- Reglas: idempotente (IF NOT EXISTS / OR REPLACE / ON CONFLICT / guards),
--   sin BOM, sin BEGIN/COMMIT (el runner envuelve la migración),
--   CERO DROP TABLE. Toda SECURITY DEFINER usa SET search_path = public y
--   valida auth.uid() (o require_admin() en RPCs admin).
--   0 ic_ledger, 0 user_xp, 0 subscriptions, 0 P × F_eff, 0 P por nivel.
--   Intocables: resolve_qr_code, generate-wallet-pass, rutas QR
--   https://www.reforest.al.
-- ============================================================

-- ------------------------------------------------------------
-- 0) Regla configurable del bono cooperativo de productos (cero hardcode;
--    editable vía admin_update_system_rule('fgo_product_bonus_pct', …))
-- ------------------------------------------------------------
INSERT INTO public.system_rules_config (rule_key, category, numeric_value, json_value, label_es, label_de, description_es, description_de)
VALUES (
  'fgo_product_bonus_pct', 'fgo', 10, NULL,
  'Bono cooperativo global en productos del Trueque (%)', 'Globaler Kooperationsbonus auf Trueque-Produkte (%)',
  'Descuento cooperativo global (0-50 %) aplicado al precio en Puntos de exchange_products; por producto se puede fijar bonus_pct propio. Editable vía admin_update_system_rule.',
  'Globaler Kooperationsrabatt (0-50 %) auf den Punktepreis von exchange_products; pro Produkt kann bonus_pct individuell gesetzt werden. Editierbar über admin_update_system_rule.'
)
ON CONFLICT (rule_key) DO NOTHING;

-- Columna opcional de bono por producto (idempotente, 0-50 %)
ALTER TABLE public.exchange_products
  ADD COLUMN IF NOT EXISTS bonus_pct numeric(5,2)
  CHECK (bonus_pct IS NULL OR (bonus_pct >= 0 AND bonus_pct <= 50));

-- ------------------------------------------------------------
-- 1) fgo_tier_thresholds pasa a clave "shares" (base: participaciones
--    computables). Idempotente: solo si aún usa la clave legacy "xp".
-- ------------------------------------------------------------
UPDATE public.system_rules_config
SET json_value = (
  SELECT jsonb_object_agg(e.key, (e.value - 'xp') || jsonb_build_object('shares', e.value -> 'xp'))
  FROM jsonb_each(json_value) AS e(key, value)
),
    updated_at = NOW()
WHERE rule_key = 'fgo_tier_thresholds'
  AND json_value IS NOT NULL
  AND jsonb_typeof(json_value) = 'object'
  AND (json_value -> '1') ? 'xp'
  AND NOT (json_value -> '1') ? 'shares';

-- ------------------------------------------------------------
-- 2) get_effective_xp_multiplier — etapa (tier), multiplicador base y
--    allowed_slots 1-4 se evalúan contra v_computable_shares =
--    rechnerisch_voll_eingezahlte_anteile + perspektivische_anteile
--    (FGO §6 Abs. 3). El nivel XP solo alimenta level/min_level/grad.
--    B_Synergie (FGO §6 Abs. 4): tramo ACTIVO planmäßig + PARKED_WEG_B > 0
--    (solo sobre XP, jamás sobre P). Mora (IN_DEFAULT) → M_Stufe 1.0, B 0.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_effective_xp_multiplier(p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_xp int; v_level int;
  v_tiers jsonb := COALESCE(public.get_rule_json('fgo_tier_thresholds'),
    '{"1":{"shares":0,"mult":1.0,"slots":1},"2":{"shares":1500,"mult":1.5,"slots":2},"3":{"shares":6000,"mult":2.2,"slots":3},"4":{"shares":18000,"mult":3.0,"slots":4}}'::jsonb);
  v_cap numeric := COALESCE(public.get_rule_num('fgo_xp_cap'), 4.0);
  v_syn_cfg numeric := COALESCE(public.get_rule_num('fgo_synergy_bonus'), 0.1);
  v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  v_voll int := 0; v_parked bigint := 0; v_persp bigint := 0;
  v_computable_shares numeric := 0;
  v_agio numeric(12,6); v_disc numeric(5,2); v_price numeric(12,6);
  v_in_default boolean := false; v_has_active_tranche boolean := false;
  v_tier text := '1'; v_tier_threshold numeric := -1; v_mult numeric := 1.0; v_slots int := 1;
  v_bshop numeric := 0; v_f numeric; v_syn numeric := 0;
  k text; t jsonb;
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'USER_REQUIRED'; END IF;
  v_xp := public.myzel_total_xp(p_user_id);
  v_level := public.myzel_total_level(p_user_id);
  -- FGO §6 Abs. 3: base de la etapa = participaciones computables
  -- (pagadas + en perspectiva de PARKED_WEG_B), NO la XP.
  SELECT COALESCE(SUM(nominal_eur), 0) INTO v_voll
  FROM public.member_share_register WHERE user_id = p_user_id;
  v_voll := FLOOR(v_voll / 0.01)::int;
  SELECT COALESCE(SUM(micro_p_remaining), 0) INTO v_parked
  FROM public.p_lots WHERE user_id = p_user_id AND state = 'PARKED_WEG_B';
  SELECT agio_per_share_eur, aktiven_agio_discount_pct INTO v_agio, v_disc
  FROM public.agio_config_history WHERE valid_from <= NOW() ORDER BY valid_from DESC LIMIT 1;
  v_price := 0.01 + COALESCE(v_agio, 0) * (1 - COALESCE(v_disc, 10) / 100);
  IF v_price > 0 THEN
    v_persp := FLOOR(v_parked::numeric / (v_mpp * 100) / v_price)::bigint;
  END IF;
  v_computable_shares := v_voll + v_persp;
  -- Etapa desde fgo_tier_thresholds evaluada contra participaciones computables
  FOR k, t IN SELECT * FROM jsonb_each(v_tiers) LOOP
    IF COALESCE((t ->> 'shares')::numeric, (t ->> 'xp')::numeric, 0) <= v_computable_shares
       AND COALESCE((t ->> 'shares')::numeric, (t ->> 'xp')::numeric, 0) >= v_tier_threshold THEN
      v_tier := k;
      v_tier_threshold := COALESCE((t ->> 'shares')::numeric, (t ->> 'xp')::numeric, 0);
      v_mult := (t ->> 'mult')::numeric; v_slots := (t ->> 'slots')::int;
    END IF;
  END LOOP;
  -- mora > 14 días: el cron marca IN_DEFAULT; fuerza M_Stufe = 1.0 y B_Synergie = 0
  SELECT EXISTS (SELECT 1 FROM public.participation_tranches
                  WHERE user_id = p_user_id AND status = 'IN_DEFAULT') INTO v_in_default;
  -- FGO §6 Abs. 4: B_Synergie exige tramo ACTIVO en regla + puntos reservados (Weg B)
  SELECT EXISTS (SELECT 1 FROM public.participation_tranches
                  WHERE user_id = p_user_id AND status = 'ACTIVE') INTO v_has_active_tranche;
  IF v_in_default THEN
    v_mult := 1.0; v_syn := 0.0;
  ELSIF v_has_active_tranche AND v_parked > 0 THEN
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
    'tier', v_tier, 'tier_basis', 'computable_shares', 'tier_threshold', v_tier_threshold,
    'level', v_level, 'total_xp', v_xp,
    'rechnerisch_voll_eingezahlte_anteile', v_voll,
    'perspektivische_anteile', v_persp,
    'anteile_total', v_voll + v_persp,
    'computable_shares', v_computable_shares,
    'in_default', v_in_default,
    'has_active_tranche', v_has_active_tranche,
    'allowed_slots', LEAST(4, GREATEST(1, v_slots)),
    'points_emitted', 0
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.get_effective_xp_multiplier(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_effective_xp_multiplier(uuid) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 3) get_user_xp_and_progression_summary — replica el cálculo vía
--    get_effective_xp_multiplier y expone allowed_slots / etapa por
--    participaciones computables (no por XP).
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
            'f_cap', COALESCE((v_mult ->> 'f_cap')::numeric, 4),
            'tier', COALESCE(v_mult ->> 'tier', '1'),
            'tier_basis', COALESCE(v_mult ->> 'tier_basis', 'computable_shares'),
            'computable_shares', COALESCE((v_mult ->> 'computable_shares')::numeric, 0),
            'anteile_total', COALESCE((v_mult ->> 'anteile_total')::numeric, 0),
            'allowed_slots', COALESCE((v_mult ->> 'allowed_slots')::int, 1)
        ),
        'd_myzel_permeability', v_d,
        'genesis_quest_completed', v_genesis OR EXISTS (SELECT 1 FROM public.p_lots WHERE user_id = v_uid AND source_type = 'GENESIS_QUEST'),
        'profile_bonus_claimed', v_profile OR EXISTS (SELECT 1 FROM public.p_lots WHERE user_id = v_uid AND source_type = 'PROFILE_COMPLETION')
    );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.get_user_xp_and_progression_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_xp_and_progression_summary() TO authenticated, service_role;

-- ------------------------------------------------------------
-- 4) Gasto SOLO con puntos maduros: MATURED_STAGE_B FIFO →
--    MATURED_STAGE_A FIFO. Nunca UNMATURED ni PARKED_WEG_B.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.internal_spend_matured_p(
  p_user_id uuid, p_micro_p bigint, p_context text, p_ref_id uuid, p_meta jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_needed bigint := p_micro_p; v_taken bigint; v_total bigint := 0; r record;
BEGIN
  IF p_user_id IS NULL OR p_micro_p IS NULL OR p_micro_p <= 0 THEN RAISE EXCEPTION 'MICRO_P_POSITIVE_REQUIRED'; END IF;
  FOR r IN SELECT id, micro_p_remaining FROM public.p_lots
            WHERE user_id = p_user_id AND state = 'MATURED_STAGE_B' AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
            ORDER BY earned_at ASC FOR UPDATE LOOP
    EXIT WHEN v_needed <= 0;
    v_taken := LEAST(r.micro_p_remaining, v_needed);
    UPDATE public.p_lots SET micro_p_remaining = micro_p_remaining - v_taken WHERE id = r.id;
    INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, metadata)
    VALUES (p_user_id, r.id, -v_taken, 'MATURED_STAGE_B', 'MATURED_STAGE_B', 'SPEND',
            jsonb_build_object('context', COALESCE(p_context, ''), 'ref_id', p_ref_id, 'priority', 1, 'matured_only', true)
            || COALESCE(p_meta, '{}'::jsonb));
    v_needed := v_needed - v_taken; v_total := v_total + v_taken;
  END LOOP;
  FOR r IN SELECT id, micro_p_remaining FROM public.p_lots
            WHERE user_id = p_user_id AND state = 'MATURED_STAGE_A' AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
            ORDER BY matures_at ASC FOR UPDATE LOOP
    EXIT WHEN v_needed <= 0;
    v_taken := LEAST(r.micro_p_remaining, v_needed);
    UPDATE public.p_lots SET micro_p_remaining = micro_p_remaining - v_taken WHERE id = r.id;
    INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, metadata)
    VALUES (p_user_id, r.id, -v_taken, 'MATURED_STAGE_A', 'MATURED_STAGE_A', 'SPEND',
            jsonb_build_object('context', COALESCE(p_context, ''), 'ref_id', p_ref_id, 'priority', 2, 'matured_only', true)
            || COALESCE(p_meta, '{}'::jsonb));
    v_needed := v_needed - v_taken; v_total := v_total + v_taken;
  END LOOP;
  IF v_needed > 0 THEN RAISE EXCEPTION 'MATURED_P_INSUFFICIENT: faltan % micro-P maduros (los puntos en maduración no se pueden gastar aquí)', v_needed; END IF;
  RETURN jsonb_build_object('ok', true, 'user_id', p_user_id, 'spent_micro_p', v_total,
                            'spent_eur', public.internal_micro_p_to_eur(v_total), 'context', COALESCE(p_context, ''));
END $fn$;
REVOKE EXECUTE ON FUNCTION public.internal_spend_matured_p(uuid, bigint, text, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_spend_matured_p(uuid, bigint, text, uuid, jsonb) TO service_role;

-- ------------------------------------------------------------
-- 5) purchase_digital_shop_item — firma ampliada con p_metadata jsonb
--    opcional (mission_id). MISSION_UNLOCK / mission_cooldown_remove:
--    valida misión, rechaza doble cobro, cobra vía
--    internal_spend_p_priority y escribe mission_unlock_log
--    (ON CONFLICT DO NOTHING) para que internal_mission_access otorgue
--    acceso inmediato. La firma legacy (uuid, int, uuid) queda como
--    wrapper que delega.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.purchase_digital_shop_item(
  p_item_id uuid, p_target_slot_index int DEFAULT NULL, p_target_mission_id uuid DEFAULT NULL,
  p_metadata jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_item record; v_slot record; v_meta jsonb;
  v_mission_id uuid; v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT * INTO v_item FROM public.digital_shop_catalog WHERE id = p_item_id AND is_active = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'ITEM_NOT_FOUND_OR_INACTIVE'; END IF;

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
    -- Registro del desbloqueo → internal_mission_access otorga acceso inmediato
    INSERT INTO public.mission_unlock_log (user_id, mission_id, method, paid_points)
    VALUES (v_uid, v_mission_id, 'LIFO_BUYIN', GREATEST(1, ROUND(v_item.price_micro_p::numeric / v_mpp)::int))
    ON CONFLICT (user_id, mission_id, method) DO NOTHING;
    v_meta := jsonb_build_object('sku', v_item.sku, 'kind', v_item.kind, 'price_micro_p', v_item.price_micro_p,
                                 'effect', 'mission_cooldown_remove', 'mission_id', v_mission_id);
    INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, metadata)
    VALUES (v_uid, NULL, -v_item.price_micro_p, 'UNMATURED', 'UNMATURED', 'DIGITAL_SHOP_PURCHASE',
            v_meta || jsonb_build_object('item_id', p_item_id, 'target_mission_id', v_mission_id, 'points_emitted', 0));
    RETURN jsonb_build_object('ok', true, 'item_id', p_item_id, 'sku', v_item.sku, 'kind', v_item.kind,
      'spent_micro_p', v_item.price_micro_p, 'effect', v_meta, 'mission_unlocked', v_mission_id, 'points_emitted', 0);
  END IF;

  -- Resto de artículos: cobro primero (falla con P_INSUFFICIENT sin efectos)
  PERFORM public.internal_spend_p_priority(v_uid, v_item.price_micro_p, 'DIGITAL_SHOP:' || v_item.sku, p_item_id);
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
                                       'target_mission_id', p_target_mission_id, 'points_emitted', 0));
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
-- 6) purchase_trueque_item — bono cooperativo configurable
--    (COALESCE(exchange_products.bonus_pct, fgo_product_bonus_pct, 0))
--    y canje SOLO con puntos maduros (nunca en maduración ni reservados),
--    con desglose del bono en p_ledger_events.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.purchase_trueque_item(p_product_id uuid, p_quantity int DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_prod record; v_stage text; v_wax text;
  v_qty int; v_base_points int; v_bonus_pct numeric := 0; v_points int;
  v_base_micro bigint; v_disc_micro bigint; v_bills int; v_key text;
  v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  v_qty := COALESCE(p_quantity, 1);
  IF v_qty <= 0 THEN RAISE EXCEPTION 'QUANTITY_MUST_BE_POSITIVE'; END IF;

  SELECT * INTO v_prod FROM public.exchange_products WHERE id = p_product_id AND is_active = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'PRODUCT_NOT_FOUND_OR_INACTIVE'; END IF;
  IF v_prod.price_points IS NULL OR v_prod.price_points <= 0 THEN RAISE EXCEPTION 'PRODUCT_HAS_NO_POINT_PRICE'; END IF;

  SELECT membership_stage, wax_seal_privilege_tier INTO v_stage, v_wax FROM public.profiles WHERE id = v_uid;

  -- Artículos físicos (incl. pull de Land-Dollars físicos y Wachssiegel)
  -- exigen membresía verificada
  IF v_prod.kind IN ('PHYSICAL', 'LD_PHYSICAL', 'LD_WAX') AND v_stage <> 'VERIFIED_MEMBER_15GENG' THEN
    RAISE EXCEPTION 'PHYSICAL_REQUIRES_VERIFIED_MEMBER_15GENG';
  END IF;
  IF v_prod.wax_seal AND COALESCE(v_wax, 'NONE') NOT IN ('TRIAL_LVL3', 'FULL_PRIVILEGE') THEN
    RAISE EXCEPTION 'WAX_SEAL_PRIVILEGE_REQUIRED (TRIAL_LVL3 o FULL_PRIVILEGE)';
  END IF;

  -- Bono cooperativo determinista: por producto si lo fija, si no el global de la regla
  v_bonus_pct := COALESCE(v_prod.bonus_pct, public.get_rule_num('fgo_product_bonus_pct'), 0);
  IF v_bonus_pct IS NULL OR v_bonus_pct < 0 OR v_bonus_pct > 50 THEN v_bonus_pct := 0; END IF;
  v_base_points := v_prod.price_points * v_qty;
  v_points := GREATEST(0, ROUND(v_base_points * (100 - v_bonus_pct) / 100.0)::int);
  v_base_micro := v_base_points::bigint * v_mpp;
  v_disc_micro := v_base_micro - (v_points::bigint * v_mpp);
  v_key := 'trueque:' || v_uid::text || ':' || p_product_id::text || ':' || v_qty::text || ':' || to_char(NOW(), 'YYYYMMDDHH24MI');

  -- Canje SOLO con puntos maduros: MATURED_STAGE_B FIFO → MATURED_STAGE_A FIFO
  -- (nunca UNMATURED ni PARKED_WEG_B); el desglose del bono viaja en el metadata
  -- de los eventos SPEND de p_ledger_events.
  PERFORM public.internal_spend_matured_p(
    v_uid, v_points::bigint * v_mpp, 'TRUEQUE:' || v_prod.kind, p_product_id,
    jsonb_build_object('product_id', p_product_id, 'kind', v_prod.kind, 'qty', v_qty, 'idem', v_key,
                       'base_micro_p', v_base_micro, 'bonus_pct', v_bonus_pct,
                       'discount_micro_p', v_disc_micro, 'final_micro_p', v_points::bigint * v_mpp));

  INSERT INTO public.user_purchases (user_id, product_id, credits_spent, quantity, status)
  VALUES (v_uid, p_product_id, v_points, v_qty, 'Completed');

  IF v_prod.kind IN ('LD_PHYSICAL', 'LD_WAX') THEN
    INSERT INTO public.pool_counter_financing_ledger (pool, amount_points, reason, related_user_id)
    VALUES ('TOPF_B', v_points, 'trueque_ld_recycle:' || v_prod.kind, v_uid);
    v_bills := v_qty * COALESCE(v_prod.ld_bills_per_unit, 1);
    PERFORM set_config('app.bypass_profile_guard', 'on', true);
    UPDATE public.profiles SET prepaid_ld_credits = prepaid_ld_credits + v_bills, last_active_at = NOW() WHERE id = v_uid;
    PERFORM set_config('app.bypass_profile_guard', 'off', true);
  END IF;

  IF COALESCE(v_prod.eur_fee, 0) > 0 THEN
    PERFORM public.myzel_distribute_cashflow(v_uid, v_prod.eur_fee * v_qty, 'trueque_eur', jsonb_build_object('product_id', p_product_id, 'qty', v_qty));
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'product_id', p_product_id,
    'kind', v_prod.kind,
    'quantity', v_qty,
    'base_points', v_base_points,
    'bonus_pct', v_bonus_pct,
    'bonus_discount_points', v_disc_micro::numeric / v_mpp,
    'points_spent', v_points,
    'matured_only', true,
    'eur_fee_charged', COALESCE(v_prod.eur_fee, 0) * v_qty,
    'ld_bills_credited', CASE WHEN v_prod.kind IN ('LD_PHYSICAL','LD_WAX') THEN v_qty * COALESCE(v_prod.ld_bills_per_unit, 1) ELSE 0 END,
    'recycled_to_topf_b', CASE WHEN v_prod.kind IN ('LD_PHYSICAL','LD_WAX') THEN v_points ELSE 0 END,
    'points_emitted', 0
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.purchase_trueque_item(uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.purchase_trueque_item(uuid, int) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 7) Admin: bono por producto (require_admin + auditoría)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_update_trueque_product_bonus(p_product_id uuid, p_bonus_pct numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_old numeric; v_n int;
BEGIN
  PERFORM public.require_admin();
  IF p_product_id IS NULL THEN RAISE EXCEPTION 'PRODUCT_ID_REQUIRED'; END IF;
  IF p_bonus_pct IS NOT NULL AND (p_bonus_pct < 0 OR p_bonus_pct > 50) THEN
    RAISE EXCEPTION 'BONUS_PCT_INVALID: 0-50 %% (o NULL para heredar el global)';
  END IF;
  SELECT bonus_pct INTO v_old FROM public.exchange_products WHERE id = p_product_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'PRODUCT_NOT_FOUND'; END IF;
  UPDATE public.exchange_products SET bonus_pct = p_bonus_pct WHERE id = p_product_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'exchange_product_bonus', p_product_id::text,
          jsonb_build_object('bonus_pct', v_old),
          jsonb_build_object('bonus_pct', p_bonus_pct, 'rows', v_n));
  RETURN jsonb_build_object('ok', true, 'product_id', p_product_id, 'bonus_pct', p_bonus_pct, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_update_trueque_product_bonus(uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_trueque_product_bonus(uuid, numeric) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 8) Catálogo de misiones Ola 1 (Día-1) — saneamiento genérico e
--    idempotente (sin UUIDs de prueba):
--    · activas con wave_number NULL → wave_number = 1 y points_cost = 0
--      (todo usuario nuevo inicia la Ola 1 sin bloqueo de 100 P)
--    · códigos limpios 1.x donde falten
--    · typo de xp_rewards de la misión 2.5 (valor anómalo > 50 XP por
--      pilar → 30, coherente con el catálogo de la ola)
-- ------------------------------------------------------------
UPDATE public.genesis_missions
SET wave_number = 1, points_cost = 0, updated_at = NOW()
WHERE status = 'active' AND wave_number IS NULL;

UPDATE public.genesis_missions
SET points_cost = 0, updated_at = NOW()
WHERE status = 'active' AND COALESCE(wave_number, 1) = 1 AND COALESCE(points_cost, 0) > 0;

WITH ranked AS (
  SELECT m.id, row_number() OVER (ORDER BY COALESCE(m.sort_order, 0), m.created_at, m.id) AS rn
  FROM public.genesis_missions m
  WHERE m.status = 'active' AND COALESCE(m.wave_number, 1) = 1
    AND (m.mission_code IS NULL OR btrim(m.mission_code) = '')
)
UPDATE public.genesis_missions m
SET mission_code = '1.' || r.rn::text, updated_at = NOW()
FROM ranked r
WHERE m.id = r.id
  AND NOT EXISTS (SELECT 1 FROM public.genesis_missions x
                  WHERE x.mission_code = '1.' || r.rn::text AND x.id <> m.id);

UPDATE public.genesis_missions
SET xp_rewards = (
  SELECT jsonb_object_agg(e.key, CASE WHEN e.value ~ '^[0-9]+(\.[0-9]+)?$' THEN
                                        CASE WHEN (e.value::text)::numeric > 50 THEN to_jsonb(30::numeric) ELSE to_jsonb((e.value::text)::numeric) END
                                      ELSE to_jsonb(e.value) END)
  FROM jsonb_each_text(xp_rewards) AS e(key, value)
), updated_at = NOW()
WHERE mission_code = '2.5'
  AND xp_rewards IS NOT NULL AND jsonb_typeof(xp_rewards) = 'object'
  AND EXISTS (SELECT 1 FROM jsonb_each_text(xp_rewards) e2 WHERE e2.value ~ '^[0-9]+(\.[0-9]+)?$' AND (e2.value::text)::numeric > 50);

-- ------------------------------------------------------------
-- 9) Traducciones: dedup (1 fila por mission+lang) + índice único +
--    paridad es/de/en/fr en las misiones activas y 'en' faltante.
-- ------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public'
                 AND tablename = 'genesis_mission_translations' AND indexname = 'uq_gmt_mission_lang') THEN
    DELETE FROM public.genesis_mission_translations a
    WHERE a.language_code IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.genesis_mission_translations b
      WHERE b.genesis_mission_id = a.genesis_mission_id
        AND b.language_code = a.language_code
        AND (b.created_at, b.id) < (a.created_at, a.id));
    CREATE UNIQUE INDEX uq_gmt_mission_lang ON public.genesis_mission_translations (genesis_mission_id, language_code);
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS uq_gmt_mission_lang ON public.genesis_mission_translations (genesis_mission_id, language_code);

-- Traducciones reales de las misiones Día-1 (Ola 1, códigos 1.1 / 1.2)
INSERT INTO public.genesis_mission_translations (genesis_mission_id, language_code, title, description, subtitle, extra_info, success_message, response_options, steps_translation)
SELECT m.id, v.lang, v.title, v.description, v.subtitle, v.extra_info, v.success_message, '[]'::jsonb, v.steps
FROM public.genesis_missions m
CROSS JOIN (VALUES
  ('es', '1.1 Puntos y Trueque',
   'Entiende qué significa un punto dentro del micelio y diseña tu primer trueque. Recompensa: +15 P para ti, eco para tu padrino, +25 XP Comunidad y +25 XP Datos.',
   'Día 1 · Misión 1', 'Aprende cómo circulan los puntos en la red cooperativa.',
   '¡Misión completada! +15 P y XP de Comunidad y Datos.',
   '[{"title":"¿Qué significa un punto en el micelio?","content":"Elige la mejor respuesta.","options":["Una unidad de trueque con valor real para la comunidad","Un certificado de impacto medible","Solo una cifra dentro de una app"]},{"title":"¿Qué parte de tu presupuesto digital destinarías a la comunidad?","content":"0 % a 100 % comunidad."},{"title":"Distribuye 100 % entre categorías del trueque","content":"La suma debe ser exactamente 100 %.","poles":["Alimentos regionales","Artesanía local","Conocimiento abierto","Cuidado y salud","Movilidad compartida","Vivienda regenerativa"]},{"title":"¿Qué te gustaría intercambiar primero?","content":"Texto libre, mínimo 15 caracteres."}]'::jsonb),
  ('de', '1.1 Punkte und Tausch',
   'Verstehe, was ein Punkt im Myzel bedeutet, und gestalte deinen ersten Tausch. Belohnung: +15 P für dich, Echo für deinen Paten, +25 XP Community und +25 XP Daten.',
   'Tag 1 · Mission 1', 'Lerne, wie Punkte im kooperativen Netz zirkulieren.',
   'Mission abgeschlossen! +15 P und XP in Community und Daten.',
   '[{"title":"Was bedeutet ein Punkt im Myzel?","content":"Wähle die beste Antwort.","options":["Eine Tauscheinheit mit echtem Wert für die Gemeinschaft","Ein messbares Impact-Zertifikat","Nur eine Zahl in einer App"]},{"title":"Welchen Anteil deines digitalen Budgets würdest du der Gemeinschaft geben?","content":"0 % bis 100 % Gemeinschaft."},{"title":"Verteile 100 % auf Tausch-Kategorien","content":"Die Summe muss genau 100 % ergeben.","poles":["Regionale Lebensmittel","Lokales Handwerk","Offenes Wissen","Pflege und Gesundheit","Geteilte Mobilität","Regeneratives Wohnen"]},{"title":"Was möchtest du zuerst tauschen?","content":"Freitext, mindestens 15 Zeichen."}]'::jsonb),
  ('en', '1.1 Points and Barter',
   'Understand what a point means inside the mycelium and design your first barter. Reward: +15 P for you, echo for your sponsor, +25 Community XP and +25 Data XP.',
   'Day 1 · Mission 1', 'Learn how points circulate in the cooperative network.',
   'Mission complete! +15 P and Community + Data XP.',
   '[{"title":"What does a point mean in the mycelium?","content":"Choose the best answer.","options":["A barter unit with real value for the community","A measurable impact certificate","Just a number in an app"]},{"title":"What share of your digital budget would you give to the community?","content":"0 % to 100 % community."},{"title":"Distribute 100 % across barter categories","content":"The sum must be exactly 100 %.","poles":["Regional food","Local crafts","Open knowledge","Care and health","Shared mobility","Regenerative housing"]},{"title":"What would you like to barter first?","content":"Free text, min. 15 characters."}]'::jsonb),
  ('fr', '1.1 Points et troc',
   'Comprends ce qu''un point signifie dans le mycélium et conçois ton premier troc. Récompense : +15 P pour toi, écho pour ton parrain, +25 XP Communauté et +25 XP Données.',
   'Jour 1 · Mission 1', 'Apprends comment circulent les points dans le réseau coopératif.',
   'Mission terminée ! +15 P et XP Communauté et Données.',
   '[{"title":"Que signifie un point dans le mycélium ?","content":"Choisis la meilleure réponse.","options":["Une unité de troc avec une valeur réelle pour la communauté","Un certificat d''impact mesurable","Juste un chiffre dans une appli"]},{"title":"Quelle part de ton budget numérique donnerais-tu à la communauté ?","content":"0 % à 100 % communauté."},{"title":"Répartis 100 % entre les catégories du troc","content":"La somme doit faire exactement 100 %.","poles":["Aliments régionaux","Artisanat local","Savoirs ouverts","Soins et santé","Mobilité partagée","Logement régénératif"]},{"title":"Que voudrais-tu troquer en premier ?","content":"Texte libre, 15 caractères min."}]'::jsonb)
) AS v(lang, title, description, subtitle, extra_info, success_message, steps)
WHERE m.status = 'active' AND m.mission_code = '1.1'
ON CONFLICT (genesis_mission_id, language_code) DO NOTHING;

INSERT INTO public.genesis_mission_translations (genesis_mission_id, language_code, title, description, subtitle, extra_info, success_message, response_options, steps_translation)
SELECT m.id, v.lang, v.title, v.description, v.subtitle, v.extra_info, v.success_message, '[]'::jsonb, v.steps
FROM public.genesis_missions m
CROSS JOIN (VALUES
  ('es', '1.2 m² vs. árboles sueltos',
   'El suelo vivo se mide en m², no en árboles sueltos. Recompensa: +10 P para ti, eco para tu padrino, +25 XP Ambiente y +25 XP Datos.',
   'Día 1 · Misión 2', 'La medida de impacto es el metro cuadrado de ecosistema creado.',
   '¡Misión completada! +10 P y XP de Ambiente y Datos.',
   '[{"title":"¿Qué prefieres asegurar y contar: m² de suelo vivo o árboles sueltos?","content":"Elige una opción.","options":["Metros cuadrados de suelo vivo (m²)","Árboles individuales plantados","Ambos por igual"]},{"title":"Distribuye 100 % de importancia entre los pilares del impacto","content":"La suma debe ser exactamente 100 %.","poles":["Salud del suelo y biochar","Agua","Biodiversidad","Familias locales"]},{"title":"¿Cuánto te inspira este equilibrio entre suelo vivo y comunidad?","content":"1 = poco, 5 = mucho."}]'::jsonb),
  ('de', '1.2 m² statt einzelner Bäume',
   'Lebendiger Boden wird in m² gemessen, nicht in einzelnen Bäumen. Belohnung: +10 P für dich, Echo für deinen Paten, +25 XP Umwelt und +25 XP Daten.',
   'Tag 1 · Mission 2', 'Die Impact-Einheit ist der Quadratmeter geschaffenen Ökosystems.',
   'Mission abgeschlossen! +10 P und XP in Umwelt und Daten.',
   '[{"title":"Was sicherst und zählst du lieber: m² lebendiger Boden oder einzelne Bäume?","content":"Wähle eine Option.","options":["Quadratmeter lebendigen Bodens (m²)","Einzeln gepflanzte Bäume","Beides gleich"]},{"title":"Verteile 100 % Gewichtung auf die Impact-Säulen","content":"Die Summe muss genau 100 % ergeben.","poles":["Bodengesundheit und Biokohle","Wasser","Biodiversität","Lokale Familien"]},{"title":"Wie sehr inspiriert dich dieses Gleichgewicht aus Boden und Gemeinschaft?","content":"1 = wenig, 5 = sehr."}]'::jsonb),
  ('en', '1.2 m² vs. loose trees',
   'Living soil is measured in m², not in loose trees. Reward: +10 P for you, echo for your sponsor, +25 Environment XP and +25 Data XP.',
   'Day 1 · Mission 2', 'The impact unit is the square meter of ecosystem created.',
   'Mission complete! +10 P and Environment + Data XP.',
   '[{"title":"What do you prefer to secure and count: m² of living soil or loose trees?","content":"Choose one.","options":["Square meters of living soil (m²)","Individually planted trees","Both equally"]},{"title":"Distribute 100 % importance across the impact pillars","content":"The sum must be exactly 100 %.","poles":["Soil health and biochar","Water","Biodiversity","Local families"]},{"title":"How much does this balance of living soil and community inspire you?","content":"1 = little, 5 = very much."}]'::jsonb),
  ('fr', '1.2 m² plutôt que des arbres isolés',
   'Le sol vivant se mesure en m², pas en arbres isolés. Récompense : +10 P pour toi, écho pour ton parrain, +25 XP Environnement et +25 XP Données.',
   'Jour 1 · Mission 2', 'L''unité d''impact est le mètre carré d''écosystème créé.',
   'Mission terminée ! +10 P et XP Environnement et Données.',
   '[{"title":"Que préfères-tu sécuriser et compter : des m² de sol vivant ou des arbres isolés ?","content":"Choisis une option.","options":["Mètres carrés de sol vivant (m²)","Arbres plantés individuellement","Les deux également"]},{"title":"Répartis 100 % d''importance entre les piliers d''impact","content":"La somme doit faire exactement 100 %.","poles":["Santé du sol et biochar","Eau","Biodiversité","Familles locales"]},{"title":"À quel point cet équilibre entre sol vivant et communauté t''inspire-t-il ?","content":"1 = peu, 5 = beaucoup."}]'::jsonb)
) AS v(lang, title, description, subtitle, extra_info, success_message, steps)
WHERE m.status = 'active' AND m.mission_code = '1.2'
ON CONFLICT (genesis_mission_id, language_code) DO NOTHING;

-- Paridad 100 % (es/de/en/fr) en TODAS las misiones activas: faltan →
-- fila de respaldo desde la fila base de la misión (idempotente)
INSERT INTO public.genesis_mission_translations (genesis_mission_id, language_code, title, description, subtitle, extra_info, success_message, response_options, steps_translation)
SELECT m.id, l.lang, m.title, m.description, m.subtitle, m.extra_info, NULL, '[]'::jsonb, '[]'::jsonb
FROM public.genesis_missions m
CROSS JOIN (VALUES ('es'), ('de'), ('en'), ('fr')) AS l(lang)
WHERE m.status = 'active'
  AND NOT EXISTS (SELECT 1 FROM public.genesis_mission_translations t
                  WHERE t.genesis_mission_id = m.id AND t.language_code = l.lang)
ON CONFLICT (genesis_mission_id, language_code) DO NOTHING;

-- Completar traducciones 'en' faltantes (paridad global es = de = fr = en):
-- se copia la fila 'es' como respaldo donde falte 'en'
INSERT INTO public.genesis_mission_translations (genesis_mission_id, language_code, title, description, subtitle, extra_info, success_message, response_options, steps_translation)
SELECT t.genesis_mission_id, 'en', t.title, t.description, t.subtitle, t.extra_info, t.success_message, t.response_options, t.steps_translation
FROM public.genesis_mission_translations t
WHERE t.language_code = 'es'
  AND NOT EXISTS (SELECT 1 FROM public.genesis_mission_translations e
                  WHERE e.genesis_mission_id = t.genesis_mission_id AND e.language_code = 'en')
ON CONFLICT (genesis_mission_id, language_code) DO NOTHING;

-- ------------------------------------------------------------
-- 10) Nota de alcance del Aktiven-Agio (FGO §8 Abs. 2, 5-10 %):
--     el descuento aplica EXCLUSIVAMENTE al convertir puntos reservados
--     (PARKED_WEG_B → convert_weg_b_to_shares) en participaciones nuevas;
--     los tramos en efectivo (create_participation_tranche) pagan el Agio
--     completo y NO se tocan aquí. La UI refleja esta distinción.
-- ------------------------------------------------------------
