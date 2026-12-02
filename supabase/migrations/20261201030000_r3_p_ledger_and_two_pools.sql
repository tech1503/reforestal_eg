-- ============================================================
-- 20261201030000_r3_p_ledger_and_two_pools.sql
-- FASE R3-A — SOLO BACKEND: Ledger P de 4 estados en Micro-P
--   (UNMATURED → MATURED_STAGE_A → PARKED_WEG_B → MATURED_STAGE_B),
--   dos cajas aisladas (community_pool_ledger vs
--   welcome_sponsorship_pool) y caminos Weg A / Weg B / Weg X +
--   retiro bancario Stage A.
--
-- Reglas: idempotente (IF NOT EXISTS / OR REPLACE / guards),
--   sin BOM, sin BEGIN/COMMIT (el runner envuelve la migración),
--   CERO DROP TABLE. Solo toca tablas creadas en R1/R2.
--   Intocables: resolve_qr_code, generate-wallet-pass, rutas QR
--   https://www.reforest.al.
--
-- Invariantes legales:
--   1 P = 1.000 Micro-P (BIGINT, leído de system_rules_config);
--   100 P = 1,00 EUR. Jamás multiplicadores XP sobre P.
--   Prohibición P2P (ZAG): ningún RPC transfiere P a otro usuario;
--   Weg X ingresa solo en welcome_sponsorship_pool (sin destinatario)
--   y otorga 0 P al donante (solo XP).
--   § 22 Abs. 5 GenG: community_pool_ledger jamás financia el 1.er
--   aporte ni participaciones.
-- ============================================================

-- ------------------------------------------------------------
-- 1) COLUMNAS AUXILIARES IDEMPOTENTES + CHECK Weg A en shares
-- ------------------------------------------------------------
ALTER TABLE public.p_lots
  ADD COLUMN IF NOT EXISTS parked_at timestamptz,
  ADD COLUMN IF NOT EXISTS legacy_ic_ledger_id bigint,
  ADD COLUMN IF NOT EXISTS cashout_locked_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS idx_p_lots_legacy_ic
  ON public.p_lots (legacy_ic_ledger_id) WHERE legacy_ic_ledger_id IS NOT NULL;

ALTER TABLE public.participation_tranches
  ADD COLUMN IF NOT EXISTS auto_weg_a_amortization boolean NOT NULL DEFAULT false;

-- Weg A paga cuotas con P: fuente de pago nueva (additiva, sin tocar R1)
ALTER TABLE public.member_share_register DROP CONSTRAINT IF EXISTS member_share_register_payment_source_check;
ALTER TABLE public.member_share_register ADD CONSTRAINT member_share_register_payment_source_check
  CHECK (payment_source IN ('SELF_PAYMENT','WELCOME_SPONSORSHIP_POOL','WEG_B_CONVERSION','TRANSFER_SEC6','WEG_A_AMORTIZATION'));

-- ------------------------------------------------------------
-- 2) HELPERS DE CONVERSIÓN Micro-P ↔ EUR (leen system_rules_config)
--    1 P = fgo_micro_p_per_p Micro-P; 100 P = 1,00 EUR
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.internal_micro_p_to_eur(p_micro_p bigint)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT COALESCE(p_micro_p, 0)::numeric / (COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000) * 100);
$fn$;
REVOKE EXECUTE ON FUNCTION public.internal_micro_p_to_eur(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_micro_p_to_eur(bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.internal_eur_to_micro_p(p_eur numeric)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT ROUND(COALESCE(p_eur, 0) * COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000) * 100)::bigint;
$fn$;
REVOKE EXECUTE ON FUNCTION public.internal_eur_to_micro_p(numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_eur_to_micro_p(numeric) TO service_role;

-- ------------------------------------------------------------
-- 3) CONCILIACIÓN INICIAL: ic_ledger histórico vivo → p_lots
--    (1 P = 1.000 Micro-P; antigüedad < fgo_unmatured_days →
--    UNMATURED, >= → MATURED_STAGE_A; sin duplicar por
--    legacy_ic_ledger_id). Solo service_role.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.internal_backfill_ic_to_p_lots()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  v_unm int := COALESCE(public.get_rule_num('fgo_unmatured_days'), 30)::int;
  v_sa int := COALESCE(public.get_rule_num('fgo_stage_a_months'), 12)::int;
  r record; v_n int := 0; v_matures timestamptz; v_state text; v_exp timestamptz; v_micro bigint;
BEGIN
  FOR r IN
    SELECT l.id, l.user_id, l.amount, l.source, l.created_at
    FROM public.ic_ledger l
    WHERE l.amount > 0
      AND NOT EXISTS (SELECT 1 FROM public.p_lots p WHERE p.legacy_ic_ledger_id = l.id)
    ORDER BY l.created_at ASC
  LOOP
    v_micro := r.amount * v_mpp;
    v_matures := r.created_at + (v_unm || ' days')::interval;
    IF v_matures > NOW() THEN
      v_state := 'UNMATURED'; v_exp := NULL;
    ELSE
      v_state := 'MATURED_STAGE_A'; v_exp := v_matures + (v_sa || ' months')::interval;
    END IF;
    INSERT INTO public.p_lots (user_id, micro_p_initial, micro_p_remaining, state, mission_verified,
                               earned_at, matures_at, stage_a_expires_at, source_type, source_ref, legacy_ic_ledger_id)
    VALUES (r.user_id, v_micro, v_micro, v_state, false, r.created_at, v_matures, v_exp, 'LEGACY_IC_BACKFILL', NULL, r.id);
    INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, metadata)
    SELECT r.user_id, p.id, v_micro, NULL, v_state, 'LEGACY_BACKFILL',
           jsonb_build_object('legacy_ic_ledger_id', r.id, 'legacy_source', r.source, 'points', r.amount)
    FROM public.p_lots p WHERE p.legacy_ic_ledger_id = r.id;
    v_n := v_n + 1;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'migrated_lots', v_n, 'micro_p_per_p', v_mpp);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.internal_backfill_ic_to_p_lots() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_backfill_ic_to_p_lots() TO service_role;

-- Ejecuta la conciliación una vez al final de la migración (guard por si ic_ledger no existe)
DO $$
BEGIN
  IF to_regclass('public.ic_ledger') IS NOT NULL THEN
    PERFORM public.internal_backfill_ic_to_p_lots();
  END IF;
END $$;

-- ------------------------------------------------------------
-- 4) RPC DE CONSULTA: get_p_wallet_summary (authenticated)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_p_wallet_summary()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  v_agio numeric(12,6); v_disc numeric(5,2); v_aktiven numeric(12,6); v_price numeric(12,6);
  v_unmatured bigint := 0; v_stage_a bigint := 0; v_parked bigint := 0; v_stage_b bigint := 0;
  v_next_mat timestamptz; v_next_exp timestamptz;
  v_tax_year numeric(12,4) := 0; v_tax_limit numeric(12,4);
  v_pool_micro bigint := 0; v_wegx_eur numeric(12,4) := 0;
  v_parked_eur numeric(12,6) := 0; v_persp bigint := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT COALESCE(SUM(micro_p_remaining), 0) INTO v_unmatured FROM public.p_lots WHERE user_id = v_uid AND state = 'UNMATURED';
  SELECT COALESCE(SUM(micro_p_remaining), 0) INTO v_stage_a FROM public.p_lots WHERE user_id = v_uid AND state = 'MATURED_STAGE_A';
  SELECT COALESCE(SUM(micro_p_remaining), 0) INTO v_parked FROM public.p_lots WHERE user_id = v_uid AND state = 'PARKED_WEG_B';
  SELECT COALESCE(SUM(micro_p_remaining), 0) INTO v_stage_b FROM public.p_lots WHERE user_id = v_uid AND state = 'MATURED_STAGE_B';
  SELECT MIN(matures_at) INTO v_next_mat FROM public.p_lots WHERE user_id = v_uid AND state = 'UNMATURED' AND micro_p_remaining > 0;
  SELECT MIN(stage_a_expires_at) INTO v_next_exp FROM public.p_lots WHERE user_id = v_uid AND state IN ('MATURED_STAGE_A','PARKED_WEG_B') AND micro_p_remaining > 0;
  SELECT COALESCE(SUM(eur_tax_value), 0) INTO v_tax_year FROM public.p_ledger_events
   WHERE user_id = v_uid AND created_at >= date_trunc('year', NOW())::timestamptz;
  v_tax_limit := COALESCE(public.get_rule_num('fgo_tax_info_limit_eur'), 256);
  SELECT COALESCE(SUM(delta_micro_p), 0) INTO v_pool_micro FROM public.community_pool_ledger;
  SELECT COALESCE(SUM(delta_eur), 0) INTO v_wegx_eur FROM public.welcome_sponsorship_pool;
  SELECT agio_per_share_eur, aktiven_agio_discount_pct INTO v_agio, v_disc
    FROM public.agio_config_history WHERE valid_from <= NOW() ORDER BY valid_from DESC LIMIT 1;
  v_agio := COALESCE(v_agio, 0); v_disc := COALESCE(v_disc, 10);
  v_aktiven := v_agio * (1 - v_disc / 100);           -- Aktiven-Agio (descuento sobre el Agio)
  v_price := 0.01 + v_aktiven;                          -- precio efectivo por participación
  v_parked_eur := v_parked::numeric / (v_mpp * 100);
  IF v_price > 0 THEN v_persp := FLOOR(v_parked_eur / v_price)::bigint; ELSE v_persp := 0; END IF;
  RETURN jsonb_build_object(
    'ok', true, 'user_id', v_uid, 'micro_p_per_p', v_mpp,
    'unmatured_micro_p', v_unmatured, 'unmatured_p', v_unmatured::numeric / v_mpp,
    'matured_stage_a_micro_p', v_stage_a, 'matured_stage_a_p', v_stage_a::numeric / v_mpp,
    'parked_weg_b_micro_p', v_parked, 'parked_weg_b_p', v_parked::numeric / v_mpp,
    'matured_stage_b_micro_p', v_stage_b, 'matured_stage_b_p', v_stage_b::numeric / v_mpp,
    'total_micro_p', v_unmatured + v_stage_a + v_parked + v_stage_b,
    'eur_equivalent', public.internal_micro_p_to_eur(v_unmatured + v_stage_a + v_parked + v_stage_b),
    'perspektivische_anteile', v_persp,
    'aktiven_agio_eur', v_aktiven, 'share_price_eur', v_price,
    'next_lot_matures_at', v_next_mat,
    'days_to_maturity', CASE WHEN v_next_mat IS NULL THEN NULL
       ELSE GREATEST(0, CEIL(EXTRACT(EPOCH FROM (v_next_mat - NOW())) / 86400))::int END,
    'next_stage_a_expires_at', v_next_exp,
    'days_to_stage_b', CASE WHEN v_next_exp IS NULL THEN NULL
       ELSE GREATEST(0, CEIL(EXTRACT(EPOCH FROM (v_next_exp - NOW())) / 86400))::int END,
    'tax_info_22_nr_3_estg', jsonb_build_object(
       'year_eur', v_tax_year, 'limit_eur', v_tax_limit,
       'remaining_eur', GREATEST(0, v_tax_limit - v_tax_year)),
    'community_pool_micro_p', v_pool_micro,
    'welcome_sponsorship_pool_eur', v_wegx_eur,
    'points_emitted', 0
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.get_p_wallet_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_p_wallet_summary() TO authenticated, service_role;

-- ------------------------------------------------------------
-- 5) RPCs INTERNOS service_role: emisión, maduración, gasto
-- ------------------------------------------------------------

-- 5.1) Emite un lote UNMATURED (sin multiplicadores XP sobre P)
CREATE OR REPLACE FUNCTION public.internal_issue_p_lot(
  p_user_id uuid, p_micro_p bigint, p_source_type text, p_source_ref uuid, p_mission_verified boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_unm int := COALESCE(public.get_rule_num('fgo_unmatured_days'), 30)::int;
  v_lot uuid;
BEGIN
  IF p_user_id IS NULL OR p_micro_p IS NULL OR p_micro_p <= 0 THEN RAISE EXCEPTION 'MICRO_P_POSITIVE_REQUIRED'; END IF;
  INSERT INTO public.p_lots (user_id, micro_p_initial, micro_p_remaining, state, mission_verified,
                             matures_at, source_type, source_ref)
  VALUES (p_user_id, p_micro_p, p_micro_p, 'UNMATURED', COALESCE(p_mission_verified, false),
          NOW() + (v_unm || ' days')::interval, COALESCE(p_source_type, 'INTERNAL'), p_source_ref)
  RETURNING id INTO v_lot;
  INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, metadata)
  VALUES (p_user_id, v_lot, p_micro_p, NULL, 'UNMATURED', 'ISSUE',
          jsonb_build_object('source_type', COALESCE(p_source_type, 'INTERNAL'), 'source_ref', p_source_ref,
                             'mission_verified', COALESCE(p_mission_verified, false)));
  RETURN jsonb_build_object('ok', true, 'lot_id', v_lot, 'micro_p', p_micro_p, 'state', 'UNMATURED');
END $fn$;
REVOKE EXECUTE ON FUNCTION public.internal_issue_p_lot(uuid, bigint, text, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_issue_p_lot(uuid, bigint, text, uuid, boolean) TO service_role;

-- 5.2) Cron: ciclo de vida de los 4 estados
CREATE OR REPLACE FUNCTION public.internal_process_p_maturations()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_unm int := COALESCE(public.get_rule_num('fgo_unmatured_days'), 30)::int;
  v_sa int := COALESCE(public.get_rule_num('fgo_stage_a_months'), 12)::int;
  v_notice int := COALESCE(public.get_rule_num('fgo_stage_b_notice_days'), 30)::int;
  r record; v_matured int := 0; v_notified int := 0; v_expired int := 0;
BEGIN
  -- UNMATURED → MATURED_STAGE_A
  FOR r IN SELECT id, user_id, micro_p_remaining, matures_at FROM public.p_lots
           WHERE state = 'UNMATURED' AND matures_at <= NOW() FOR UPDATE LOOP
    UPDATE public.p_lots SET state = 'MATURED_STAGE_A',
           stage_a_expires_at = r.matures_at + (v_sa || ' months')::interval
    WHERE id = r.id;
    IF r.micro_p_remaining > 0 THEN
      INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, metadata)
      VALUES (r.user_id, r.id, r.micro_p_remaining, 'UNMATURED', 'MATURED_STAGE_A', 'MATURATION',
              jsonb_build_object('matures_at', r.matures_at));
    END IF;
    v_matured := v_matured + 1;
  END LOOP;
  -- Aviso § 307 BGB: a <= fgo_stage_b_notice_days de vencer (también PARKED_WEG_B, cuyo stage_a_expires_at sigue corriendo)
  FOR r IN SELECT id, user_id, state, micro_p_remaining FROM public.p_lots
           WHERE state IN ('MATURED_STAGE_A','PARKED_WEG_B')
             AND stage_a_expires_at IS NOT NULL
             AND stage_a_expires_at <= NOW() + (v_notice || ' days')::interval
             AND stage_b_notified_at IS NULL FOR UPDATE LOOP
    UPDATE public.p_lots SET stage_b_notified_at = NOW() WHERE id = r.id;
    IF r.micro_p_remaining > 0 THEN
      INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, metadata)
      VALUES (r.user_id, r.id, r.micro_p_remaining, r.state, r.state, 'STAGE_B_NOTICE',
              jsonb_build_object('stage_a_expires_at', (SELECT stage_a_expires_at FROM public.p_lots WHERE id = r.id), 'notice_days', v_notice));
    END IF;
    v_notified := v_notified + 1;
  END LOOP;
  -- MATURED_STAGE_A vencido → MATURED_STAGE_B (nunca caduca; PARKED_WEG_B mantiene su estado aparcado)
  FOR r IN SELECT id, user_id, micro_p_remaining FROM public.p_lots
           WHERE state = 'MATURED_STAGE_A' AND stage_a_expires_at IS NOT NULL AND stage_a_expires_at <= NOW()
           FOR UPDATE LOOP
    UPDATE public.p_lots SET state = 'MATURED_STAGE_B' WHERE id = r.id;
    IF r.micro_p_remaining > 0 THEN
      INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, metadata)
      VALUES (r.user_id, r.id, r.micro_p_remaining, 'MATURED_STAGE_A', 'MATURED_STAGE_B', 'STAGE_A_EXPIRED_TO_STAGE_B', '{}'::jsonb);
    END IF;
    v_expired := v_expired + 1;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'matured_to_stage_a', v_matured, 'stage_b_notified', v_notified,
                            'expired_to_stage_b', v_expired, 'unmatured_days', v_unm, 'stage_a_months', v_sa);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.internal_process_p_maturations() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_process_p_maturations() TO service_role;

-- 5.3) Gasto con prioridad estricta: 1) UNMATURED LIFO, 2) STAGE_B FIFO, 3) STAGE_A FIFO
CREATE OR REPLACE FUNCTION public.internal_spend_p_priority(
  p_user_id uuid, p_micro_p bigint, p_context text, p_ref_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_needed bigint := p_micro_p; v_taken bigint; v_total bigint := 0; r record;
BEGIN
  IF p_user_id IS NULL OR p_micro_p IS NULL OR p_micro_p <= 0 THEN RAISE EXCEPTION 'MICRO_P_POSITIVE_REQUIRED'; END IF;
  FOR r IN SELECT id, micro_p_remaining FROM public.p_lots
           WHERE user_id = p_user_id AND state = 'UNMATURED' AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
           ORDER BY earned_at DESC FOR UPDATE LOOP
    EXIT WHEN v_needed <= 0;
    v_taken := LEAST(r.micro_p_remaining, v_needed);
    UPDATE public.p_lots SET micro_p_remaining = micro_p_remaining - v_taken WHERE id = r.id;
    INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, metadata)
    VALUES (p_user_id, r.id, -v_taken, 'UNMATURED', 'UNMATURED', 'SPEND',
            jsonb_build_object('context', COALESCE(p_context, ''), 'ref_id', p_ref_id, 'priority', 1));
    v_needed := v_needed - v_taken; v_total := v_total + v_taken;
  END LOOP;
  FOR r IN SELECT id, micro_p_remaining FROM public.p_lots
           WHERE user_id = p_user_id AND state = 'MATURED_STAGE_B' AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
           ORDER BY earned_at ASC FOR UPDATE LOOP
    EXIT WHEN v_needed <= 0;
    v_taken := LEAST(r.micro_p_remaining, v_needed);
    UPDATE public.p_lots SET micro_p_remaining = micro_p_remaining - v_taken WHERE id = r.id;
    INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, metadata)
    VALUES (p_user_id, r.id, -v_taken, 'MATURED_STAGE_B', 'MATURED_STAGE_B', 'SPEND',
            jsonb_build_object('context', COALESCE(p_context, ''), 'ref_id', p_ref_id, 'priority', 2));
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
            jsonb_build_object('context', COALESCE(p_context, ''), 'ref_id', p_ref_id, 'priority', 3));
    v_needed := v_needed - v_taken; v_total := v_total + v_taken;
  END LOOP;
  IF v_needed > 0 THEN RAISE EXCEPTION 'P_INSUFFICIENT: faltan % micro-P', v_needed; END IF;
  RETURN jsonb_build_object('ok', true, 'user_id', p_user_id, 'spent_micro_p', v_total,
                            'spent_eur', public.internal_micro_p_to_eur(v_total), 'context', COALESCE(p_context, ''));
END $fn$;
REVOKE EXECUTE ON FUNCTION public.internal_spend_p_priority(uuid, bigint, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_spend_p_priority(uuid, bigint, text, uuid) TO service_role;

-- ------------------------------------------------------------
-- 6) RPCs DE SOCIO: Weg B (park/unpark), conversión, Weg A,
--    Weg X anónimo, retiro Stage A
-- ------------------------------------------------------------

-- 6.1) Aparca P (MATURED_STAGE_A FIFO → PARKED_WEG_B, sin reiniciar stage_a_expires_at)
CREATE OR REPLACE FUNCTION public.park_p_weg_b(p_micro_p bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_needed bigint := p_micro_p; v_taken bigint; v_total bigint := 0; r record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  IF p_micro_p IS NULL OR p_micro_p <= 0 THEN RAISE EXCEPTION 'MICRO_P_POSITIVE_REQUIRED'; END IF;
  -- Mueve LOTES COMPLETOS (FIFO por matures_at); stage_a_expires_at NO se reinicia
  FOR r IN SELECT id, micro_p_remaining FROM public.p_lots
           WHERE user_id = v_uid AND state = 'MATURED_STAGE_A' AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
           ORDER BY matures_at ASC FOR UPDATE LOOP
    EXIT WHEN v_total >= p_micro_p;
    v_taken := r.micro_p_remaining;
    UPDATE public.p_lots SET state = 'PARKED_WEG_B', parked_at = NOW() WHERE id = r.id;
    INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, metadata)
    VALUES (v_uid, r.id, v_taken, 'MATURED_STAGE_A', 'PARKED_WEG_B', 'PARK_WEG_B',
            jsonb_build_object('parked_micro_p', v_taken, 'stage_a_expires_at_kept', true));
    v_total := v_total + v_taken;
  END LOOP;
  IF v_total < p_micro_p THEN RAISE EXCEPTION 'STAGE_A_INSUFFICIENT: %/% micro-P aparcables', v_total, p_micro_p; END IF;
  RETURN jsonb_build_object('ok', true, 'parked_micro_p', v_total, 'state', 'PARKED_WEG_B');
END $fn$;
REVOKE EXECUTE ON FUNCTION public.park_p_weg_b(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.park_p_weg_b(bigint) TO authenticated, service_role;

-- 6.2) Desaparca P (PARKED_WEG_B FIFO → STAGE_A; si stage_a_expires_at ya venció, cae directo a STAGE_B)
CREATE OR REPLACE FUNCTION public.unpark_p_weg_b(p_micro_p bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_needed bigint := p_micro_p; v_taken bigint; v_total bigint := 0; r record; v_to text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  IF p_micro_p IS NULL OR p_micro_p <= 0 THEN RAISE EXCEPTION 'MICRO_P_POSITIVE_REQUIRED'; END IF;
  -- Mueve LOTES COMPLETOS (FIFO por matures_at); si stage_a_expires_at ya venció, cae directo a STAGE_B
  FOR r IN SELECT id, micro_p_remaining, stage_a_expires_at FROM public.p_lots
           WHERE user_id = v_uid AND state = 'PARKED_WEG_B' AND micro_p_remaining > 0
           ORDER BY matures_at ASC FOR UPDATE LOOP
    EXIT WHEN v_total >= p_micro_p;
    v_taken := r.micro_p_remaining;
    v_to := CASE WHEN r.stage_a_expires_at IS NOT NULL AND r.stage_a_expires_at <= NOW()
                 THEN 'MATURED_STAGE_B' ELSE 'MATURED_STAGE_A' END;
    UPDATE public.p_lots SET state = v_to, parked_at = NULL WHERE id = r.id;
    INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, metadata)
    VALUES (v_uid, r.id, v_taken, 'PARKED_WEG_B', v_to, 'UNPARK_WEG_B',
            jsonb_build_object('unparked_micro_p', v_taken, 'stage_a_expired', v_to = 'MATURED_STAGE_B'));
    v_total := v_total + v_taken;
  END LOOP;
  IF v_total < p_micro_p THEN RAISE EXCEPTION 'PARKED_INSUFFICIENT: %/% micro-P desaparcables', v_total, p_micro_p; END IF;
  RETURN jsonb_build_object('ok', true, 'unparked_micro_p', v_total);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.unpark_p_weg_b(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unpark_p_weg_b(bigint) TO authenticated, service_role;

-- 6.3) Conversión Weg B → participaciones con descuento Aktiven-Agio sobre el Agio.
--      Ventana: 30 días tras quedar la última cuota PAID_IN_FULL (sin tramo abierto).
CREATE OR REPLACE FUNCTION public.convert_weg_b_to_shares(p_declaration_accepted boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_stage text; v_last_paid timestamptz;
  v_agio numeric(12,6); v_disc numeric(5,2); v_aktiven numeric(12,6); v_price numeric(12,6);
  v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  r record; v_eur numeric(12,6); v_shares int; v_cost_micro bigint; v_cost_eur numeric(12,6);
  v_total_shares int := 0; v_total_nom numeric(12,4) := 0; v_total_agio numeric(12,6) := 0; v_total_cost_eur numeric(12,6) := 0;
  v_doc uuid; v_hash text; v_payload jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  IF p_declaration_accepted IS NOT TRUE THEN RAISE EXCEPTION 'DECLARATION_15B_REQUIRED: confirma la declaracion § 15b GenG'; END IF;
  SELECT membership_stage INTO v_stage FROM public.profiles WHERE id = v_uid;
  IF v_stage <> 'VERIFIED_MEMBER_15GENG' THEN RAISE EXCEPTION 'LEGAL_VERIFICATION_15_GENG_REQUIRED'; END IF;
  IF EXISTS (SELECT 1 FROM public.participation_tranches WHERE user_id = v_uid AND status <> 'PAID_IN_FULL') THEN
    RAISE EXCEPTION 'TRANCHE_OPEN_EXISTS_15B_ABS_2_GENG: cierra el tramo abierto antes de convertir Weg B';
  END IF;
  SELECT MAX(completed_at) INTO v_last_paid FROM public.participation_tranches
   WHERE user_id = v_uid AND status = 'PAID_IN_FULL';
  IF v_last_paid IS NULL THEN RAISE EXCEPTION 'NO_PAID_IN_FULL_TRANCHE'; END IF;
  IF v_last_paid < NOW() - interval '30 days' THEN RAISE EXCEPTION 'WEG_B_WINDOW_CLOSED: ventana de 30 días tras PAID_IN_FULL'; END IF;
  SELECT agio_per_share_eur, aktiven_agio_discount_pct INTO v_agio, v_disc
    FROM public.agio_config_history WHERE valid_from <= NOW() ORDER BY valid_from DESC LIMIT 1;
  v_agio := COALESCE(v_agio, 0); v_disc := COALESCE(v_disc, 10);
  v_aktiven := v_agio * (1 - v_disc / 100);   -- Aktiven-Agio: descuento sobre el Agio
  v_price := 0.01 + v_aktiven;
  FOR r IN SELECT id, micro_p_remaining FROM public.p_lots
           WHERE user_id = v_uid AND state = 'PARKED_WEG_B' AND micro_p_remaining > 0
           ORDER BY matures_at ASC FOR UPDATE LOOP
    v_eur := r.micro_p_remaining::numeric / (v_mpp * 100);
    v_shares := CASE WHEN v_price > 0 THEN FLOOR(v_eur / v_price)::int ELSE 0 END;
    IF v_shares >= 1 THEN
      v_cost_eur := v_shares * v_price;
      v_cost_micro := ROUND(v_cost_eur * v_mpp * 100)::bigint;
      v_cost_micro := LEAST(v_cost_micro, r.micro_p_remaining);
      UPDATE public.p_lots SET micro_p_remaining = micro_p_remaining - v_cost_micro WHERE id = r.id;
      INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, eur_tax_value, metadata)
      VALUES (v_uid, r.id, -v_cost_micro, 'PARKED_WEG_B', 'PARKED_WEG_B', 'WEG_B_CONVERSION', v_cost_eur,
              jsonb_build_object('shares', v_shares, 'aktiven_agio_eur', v_aktiven, 'price_eur', v_price));
      v_total_shares := v_total_shares + v_shares;
      v_total_nom := v_total_nom + v_shares * 0.01;
      v_total_agio := v_total_agio + v_shares * v_aktiven;
      v_total_cost_eur := v_total_cost_eur + v_cost_eur;
    END IF;
  END LOOP;
  IF v_total_shares <= 0 THEN RAISE EXCEPTION 'WEG_B_NOTHING_TO_CONVERT: aparcado insuficiente para 1 participación'; END IF;
  v_payload := jsonb_build_object(
    'doc', 'WEG_B_CONVERSION', 'user_id', v_uid, 'shares', v_total_shares,
    'nominal_eur', v_total_nom, 'agio_eur', v_total_agio, 'aktiven_agio_eur', v_aktiven,
    'aktiven_agio_discount_pct', v_disc, 'cost_eur', v_total_cost_eur, 'vat_eur', 0,
    'declaration_accepted', true, 'points_emitted', 0, 'converted_at', NOW());
  v_hash := encode(digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');
  INSERT INTO public.gobd_documents (doc_type, user_id, sha256_hash, payload_json)
  VALUES ('WEG_B_CONVERSION', v_uid, v_hash, v_payload) RETURNING id INTO v_doc;
  INSERT INTO public.member_share_register (user_id, shares_delta, nominal_eur, agio_eur, payment_source, gobd_document_id)
  VALUES (v_uid, v_total_shares, v_total_nom, v_total_agio, 'WEG_B_CONVERSION', v_doc);
  -- Disolución de provisión § 249 HGB + contador fiscal 256 € (§ 22 Nr. 3 EStG)
  INSERT INTO public.finanz_event_log (event_kind, user_id, nominal_eur, agio_kap_ruecklage_eur, provision_249hgb_eur, vat_eur, related_gobd_document_id, metadata)
  VALUES ('WEG_B_CONVERSION', v_uid, v_total_nom, v_total_agio, -v_total_cost_eur, 0, v_doc,
          jsonb_build_object('shares', v_total_shares, 'aktiven_agio_eur', v_aktiven, 'tax_info_256_eur', v_total_cost_eur, 'points_emitted', 0));
  RETURN jsonb_build_object('ok', true, 'shares_converted', v_total_shares, 'nominal_eur', v_total_nom,
    'agio_eur', v_total_agio, 'aktiven_agio_eur', v_aktiven, 'cost_eur', v_total_cost_eur,
    'gobd_document_id', v_doc, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.convert_weg_b_to_shares(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.convert_weg_b_to_shares(boolean) TO authenticated, service_role;

-- 6.4) Weg A: amortización anticipada de cuotas desde el final del calendario
--      (cuotas mensuales fijas; se acorta el plazo). P de STAGE_B (FIFO) y
--      luego STAGE_A (FIFO), 1:1 (1.000 Micro-P = 1 céntimo).
CREATE OR REPLACE FUNCTION public.amortize_tranche_weg_a(p_tranche_id uuid, p_micro_p bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_t record; v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  v_avail_cents int := 0; v_pay_cents int := 0; v_needed bigint; v_taken bigint; v_used bigint := 0;
  r record; i record; v_paid_ids uuid[] := '{}'; v_nom_c int := 0; v_agio_c int := 0; v_cnt int := 0;
  v_doc uuid; v_hash text; v_payload jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  IF p_micro_p IS NULL OR p_micro_p <= 0 THEN RAISE EXCEPTION 'MICRO_P_POSITIVE_REQUIRED'; END IF;
  SELECT * INTO v_t FROM public.participation_tranches WHERE id = p_tranche_id AND user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TRANCHE_NOT_FOUND'; END IF;
  IF v_t.status NOT IN ('ACTIVE','PAUSED','IN_DEFAULT','SUBSCRIBED_PENDING_PAYMENT') THEN
    RAISE EXCEPTION 'TRANCHE_NOT_AMORTIZABLE: %', v_t.status;
  END IF;
  -- Capacidad en céntimos: 1.000 Micro-P = 1 céntimo (1 P = 0,01 EUR)
  SELECT COALESCE(SUM(micro_p_remaining), 0) INTO v_avail_cents FROM (
    SELECT micro_p_remaining FROM public.p_lots WHERE user_id = v_uid AND state = 'MATURED_STAGE_B' AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
    UNION ALL
    SELECT micro_p_remaining FROM public.p_lots WHERE user_id = v_uid AND state = 'MATURED_STAGE_A' AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
  ) s;
  v_avail_cents := (v_avail_cents / v_mpp)::int;
  IF (p_micro_p / v_mpp)::int > v_avail_cents THEN
    RAISE EXCEPTION 'P_INSUFFICIENT_WEG_A: % céntimos solicitados > % disponibles (STAGE_B+STAGE_A)', (p_micro_p / v_mpp)::int, v_avail_cents;
  END IF;
  -- Cuotas pendientes desde el FINAL del calendario (installment_no DESC), completas (cuotas fijas)
  FOR i IN SELECT id, installment_no, amount_total_cents, nominal_cents, agio_cents FROM public.tranche_installments
           WHERE tranche_id = p_tranche_id AND status IN ('PENDING','SCHEDULED','FAILED')
           ORDER BY installment_no DESC FOR UPDATE LOOP
    EXIT WHEN (p_micro_p / v_mpp)::int - v_pay_cents < i.amount_total_cents;
    v_pay_cents := v_pay_cents + i.amount_total_cents;
    v_paid_ids := v_paid_ids || i.id;
    v_nom_c := v_nom_c + i.nominal_cents; v_agio_c := v_agio_c + i.agio_cents; v_cnt := v_cnt + 1;
  END LOOP;
  IF v_cnt = 0 THEN RAISE EXCEPTION 'WEG_A_NOTHING_TO_AMORTIZE'; END IF;
  v_needed := v_pay_cents * v_mpp;
  -- Consume P: 1) STAGE_B FIFO, 2) STAGE_A FIFO
  FOR r IN SELECT id, micro_p_remaining FROM public.p_lots
           WHERE user_id = v_uid AND state = 'MATURED_STAGE_B' AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
           ORDER BY earned_at ASC FOR UPDATE LOOP
    EXIT WHEN v_needed <= 0;
    v_taken := LEAST(r.micro_p_remaining, v_needed);
    UPDATE public.p_lots SET micro_p_remaining = micro_p_remaining - v_taken WHERE id = r.id;
    INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, eur_tax_value, metadata)
    VALUES (v_uid, r.id, -v_taken, 'MATURED_STAGE_B', 'MATURED_STAGE_B', 'WEG_A_AMORTIZATION',
            public.internal_micro_p_to_eur(v_taken),
            jsonb_build_object('tranche_id', p_tranche_id, 'priority', 1));
    v_needed := v_needed - v_taken; v_used := v_used + v_taken;
  END LOOP;
  FOR r IN SELECT id, micro_p_remaining FROM public.p_lots
           WHERE user_id = v_uid AND state = 'MATURED_STAGE_A' AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
           ORDER BY matures_at ASC FOR UPDATE LOOP
    EXIT WHEN v_needed <= 0;
    v_taken := LEAST(r.micro_p_remaining, v_needed);
    UPDATE public.p_lots SET micro_p_remaining = micro_p_remaining - v_taken WHERE id = r.id;
    INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, eur_tax_value, metadata)
    VALUES (v_uid, r.id, -v_taken, 'MATURED_STAGE_A', 'MATURED_STAGE_A', 'WEG_A_AMORTIZATION',
            public.internal_micro_p_to_eur(v_taken),
            jsonb_build_object('tranche_id', p_tranche_id, 'priority', 2));
    v_needed := v_needed - v_taken; v_used := v_used + v_taken;
  END LOOP;
  IF v_needed > 0 THEN RAISE EXCEPTION 'P_INSUFFICIENT_WEG_A: faltan % micro-P', v_needed; END IF;
  -- Liquida las cuotas amortizadas (desde el final)
  UPDATE public.tranche_installments SET status = 'PAID', paid_at = NOW()
  WHERE id = ANY(v_paid_ids);
  SELECT COUNT(*) INTO v_cnt FROM public.tranche_installments WHERE tranche_id = p_tranche_id;
  IF (SELECT COUNT(*) FROM public.tranche_installments WHERE tranche_id = p_tranche_id AND status = 'PAID') >= v_cnt THEN
    UPDATE public.participation_tranches SET status = 'PAID_IN_FULL', completed_at = NOW(), early_payoff_at = NOW(), updated_at = NOW()
    WHERE id = p_tranche_id;
  END IF;
  v_payload := jsonb_build_object(
    'doc', 'WEG_A_AMORTIZATION', 'user_id', v_uid, 'tranche_id', p_tranche_id,
    'installments_paid', v_cnt, 'nominal_cents', v_nom_c, 'agio_cents', v_agio_c,
    'micro_p_spent', v_used, 'eur_amortized', public.internal_micro_p_to_eur(v_used),
    'vat_eur', 0, 'interest_pct', 0, 'points_emitted', 0, 'amortized_at', NOW());
  v_hash := encode(digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');
  INSERT INTO public.gobd_documents (doc_type, user_id, sha256_hash, payload_json)
  VALUES ('WEG_A_AMORTIZATION', v_uid, v_hash, v_payload) RETURNING id INTO v_doc;
  INSERT INTO public.member_share_register (user_id, shares_delta, nominal_eur, agio_eur, payment_source, gobd_document_id)
  VALUES (v_uid, v_nom_c, v_nom_c / 100.0, v_agio_c / 100.0, 'WEG_A_AMORTIZATION', v_doc);
  INSERT INTO public.finanz_event_log (event_kind, user_id, tranche_id, nominal_eur, agio_kap_ruecklage_eur, vat_eur, related_gobd_document_id, metadata)
  VALUES ('WEG_A_AMORTIZATION', v_uid, p_tranche_id, v_nom_c / 100.0, v_agio_c / 100.0, 0, v_doc,
          jsonb_build_object('installments_paid', v_cnt, 'micro_p_spent', v_used, 'tax_info_256_eur', public.internal_micro_p_to_eur(v_used), 'points_emitted', 0));
  RETURN jsonb_build_object('ok', true, 'tranche_id', p_tranche_id, 'installments_amortized', v_cnt,
    'micro_p_spent', v_used, 'eur_amortized', public.internal_micro_p_to_eur(v_used),
    'gobd_document_id', v_doc, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.amortize_tranche_weg_a(uuid, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.amortize_tranche_weg_a(uuid, bigint) TO authenticated, service_role;

-- 6.5) Weg A automático por tramo (flag)
CREATE OR REPLACE FUNCTION public.toggle_auto_weg_a(p_tranche_id uuid, p_enabled boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  UPDATE public.participation_tranches SET auto_weg_a_amortization = COALESCE(p_enabled, false), updated_at = NOW()
  WHERE id = p_tranche_id AND user_id = v_uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'TRANCHE_NOT_FOUND'; END IF;
  RETURN jsonb_build_object('ok', true, 'tranche_id', p_tranche_id, 'auto_weg_a_amortization', COALESCE(p_enabled, false));
END $fn$;
REVOKE EXECUTE ON FUNCTION public.toggle_auto_weg_a(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.toggle_auto_weg_a(uuid, boolean) TO authenticated, service_role;

-- 6.6) Weg X: aporte anónimo a la caja colectiva (SIN destinatario).
--      Consume 1) UNMATURED verificados (LIFO, evento EARLY_MATURATION),
--      2) MATURED_STAGE_A (FIFO); rechaza STAGE_B. Abona EUR en
--      welcome_sponsorship_pool (WEG_X_INFLOW), suma al contador fiscal
--      256 € y otorga SOLO XP (0 P) al donante. Cero P2P (ZAG).
CREATE OR REPLACE FUNCTION public.contribute_p_weg_x(p_micro_p bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  v_avail bigint; v_needed bigint := p_micro_p; v_taken bigint; v_total bigint := 0; r record;
  v_eur numeric(12,6);
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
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

-- 6.7) Retiro bancario desde MATURED_STAGE_A (FIFO), mínimo fgo_min_cashout_eur (25 €),
--      socio verificado § 15 GenG; bloquea los P para liquidación manual del Consejo
CREATE OR REPLACE FUNCTION public.request_stage_a_cashout(p_micro_p bigint, p_iban_last4 text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_stage text; v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  v_min_eur numeric(12,4) := COALESCE(public.get_rule_num('fgo_min_cashout_eur'), 25);
  v_eur numeric(12,6); v_needed bigint := p_micro_p; v_taken bigint; v_total bigint := 0; r record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT membership_stage INTO v_stage FROM public.profiles WHERE id = v_uid;
  IF v_stage <> 'VERIFIED_MEMBER_15GENG' THEN RAISE EXCEPTION 'LEGAL_VERIFICATION_15_GENG_REQUIRED: socio verificado § 15 GenG';
  END IF;
  IF p_micro_p IS NULL OR p_micro_p <= 0 THEN RAISE EXCEPTION 'MICRO_P_POSITIVE_REQUIRED'; END IF;
  IF p_iban_last4 IS NULL OR p_iban_last4 !~ '^[A-Za-z0-9]{4}$' THEN RAISE EXCEPTION 'IBAN_LAST4_INVALID'; END IF;
  v_eur := public.internal_micro_p_to_eur(p_micro_p);
  IF v_eur < v_min_eur THEN RAISE EXCEPTION 'MIN_CASHOUT_EUR: % EUR < % EUR (fgo_min_cashout_eur)', v_eur, v_min_eur; END IF;
  -- Bloquea los P (cashout_locked_at): el saldo queda en el lote pero fuera de cualquier consumo
  FOR r IN SELECT id, micro_p_remaining FROM public.p_lots
           WHERE user_id = v_uid AND state = 'MATURED_STAGE_A' AND micro_p_remaining > 0 AND cashout_locked_at IS NULL
           ORDER BY matures_at ASC FOR UPDATE LOOP
    EXIT WHEN v_needed <= 0;
    v_taken := LEAST(r.micro_p_remaining, v_needed);
    UPDATE public.p_lots SET cashout_locked_at = NOW() WHERE id = r.id;
    INSERT INTO public.p_ledger_events (user_id, lot_id, delta_micro_p, from_state, to_state, event_type, eur_tax_value, metadata)
    VALUES (v_uid, r.id, v_taken, 'MATURED_STAGE_A', 'MATURED_STAGE_A', 'CASHOUT_LOCK',
            public.internal_micro_p_to_eur(v_taken),
            jsonb_build_object('iban_last4', p_iban_last4, 'blocked_micro_p', v_taken, 'blocked_for', 'CONSEJO_MANUAL_LIQUIDATION'));
    v_needed := v_needed - v_taken; v_total := v_total + v_taken;
  END LOOP;
  IF v_needed > 0 THEN RAISE EXCEPTION 'STAGE_A_INSUFFICIENT_CASHOUT: faltan % micro-P', v_needed; END IF;
  INSERT INTO public.finanz_event_log (event_kind, user_id, nominal_eur, vat_eur, metadata)
  VALUES ('STAGE_A_CASHOUT_REQUESTED', v_uid, v_eur, 0,
          jsonb_build_object('micro_p', v_total, 'iban_last4', p_iban_last4, 'min_eur', v_min_eur,
                             'liquidation', 'manual_consejo_trimestral_max_30d', 'tax_info_256_eur', v_eur, 'points_emitted', 0));
  RETURN jsonb_build_object('ok', true, 'locked_micro_p', v_total, 'eur', v_eur, 'iban_last4', p_iban_last4,
                            'state', 'MATURED_STAGE_A', 'cashout_locked', true);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.request_stage_a_cashout(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_stage_a_cashout(bigint, text) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 7) FLAG DE UI: ledger de 4 estados activo
-- ------------------------------------------------------------
UPDATE public.system_rules_config
SET json_value = COALESCE(json_value, '{}'::jsonb) || '{"fgo_4state_ledger_enabled": true}'::jsonb,
    updated_at = NOW()
WHERE rule_key = 'ui_feature_flags';
