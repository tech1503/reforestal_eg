-- ============================================================
-- 20261201020000_r2_tranches_agio_sepa.sql
-- FASE R2-A — SOLO BACKEND: corte de P por dinero (§ 16 Abs. 2 UWG,
--   § 2 VermAnlG, § 1 KWG, § 22 Abs. 5 GenG), deprecación de
--   suscripciones, tramos de participación con Agio dinámico y
--   facturación SEPA (Skatbank) sin auto-renovación.
--
-- Reglas: idempotente (IF NOT EXISTS / OR REPLACE / guards),
--   sin BOM, sin BEGIN/COMMIT (el runner envuelve la migración),
--   CERO DROP TABLE. Solo toca las tablas creadas en R1.
--   Intocables: resolve_qr_code, generate-wallet-pass, rutas QR
--   https://www.reforest.al.
--   LÍNEA ROJA: 0 P por alta pagada, participaciones, cuotas,
--   suscripciones o Agio; 0 auto-renovación; 0 wallet/anticipos EUR.
-- ============================================================

-- ------------------------------------------------------------
-- 1) CORTE DE P POR DINERO Y DEPRECACIÓN DE SUSCRIPCIONES
-- ------------------------------------------------------------

-- 1.1) Revoca EXECUTE a usuarios: las suscripciones y donaciones
--      de pago ya no son llamables por clientes (solo service_role).
REVOKE EXECUTE ON FUNCTION public.activate_subscription(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_subscription(text, text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.cancel_subscription_with_brake(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_subscription_with_brake(uuid) TO service_role;
REVOKE EXECUTE ON FUNCTION public.donate_to_sponsor_pool(numeric, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.donate_to_sponsor_pool(numeric, integer, text) TO service_role;

-- 1.2) Stubs auditados: reemplazan la emisión de P por dinero.
--      Misma firma, mismos permisos de service_role, respuesta
--      {ok, deprecated_fgo, points_emitted: 0} + traza en
--      finanz_event_log (0 % IVA). NUNCA tocan p_lots/p_ledger.
CREATE OR REPLACE FUNCTION public.myzel_distribute_cashflow(
  p_payer_id uuid, p_amount_eur_net numeric, p_source text DEFAULT 'subscription', p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
  INSERT INTO public.finanz_event_log (event_kind, user_id, nominal_eur, vat_eur, metadata)
  VALUES ('FGO_DEPRECATED_CASHFLOW', p_payer_id, COALESCE(p_amount_eur_net, 0), 0,
          jsonb_build_object('source', COALESCE(p_source, ''), 'deprecated_fgo', true, 'points_emitted', 0) || COALESCE(p_metadata, '{}'::jsonb));
  RETURN jsonb_build_object('ok', true, 'deprecated_fgo', true, 'points_emitted', 0, 'amount_eur_net', COALESCE(p_amount_eur_net, 0));
END $fn$;
REVOKE EXECUTE ON FUNCTION public.myzel_distribute_cashflow(uuid, numeric, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.myzel_distribute_cashflow(uuid, numeric, text, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.stripe_internal_activate_subscription(
  p_user_id uuid, p_plan text, p_idempotency_key text DEFAULT NULL,
  p_amount_eur_net numeric DEFAULT 0, p_stripe_session_id text DEFAULT NULL,
  p_stripe_subscription_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
  INSERT INTO public.finanz_event_log (event_kind, user_id, nominal_eur, vat_eur, metadata)
  VALUES ('FGO_DEPRECATED_SUBSCRIPTION', p_user_id, COALESCE(p_amount_eur_net, 0), 0,
          jsonb_build_object('plan', p_plan, 'stripe_session', p_stripe_session_id, 'stripe_subscription', p_stripe_subscription_id,
                             'deprecated_fgo', true, 'points_emitted', 0, 'auto_renewal', false));
  RETURN jsonb_build_object('ok', true, 'deprecated_fgo', true, 'points_emitted', 0, 'plan', p_plan);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.stripe_internal_activate_subscription(uuid, text, text, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stripe_internal_activate_subscription(uuid, text, text, numeric, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.stripe_internal_trueque(
  p_user_id uuid, p_product_id uuid, p_quantity int DEFAULT 1,
  p_amount_eur_net numeric DEFAULT 0, p_stripe_session_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
  INSERT INTO public.finanz_event_log (event_kind, user_id, nominal_eur, vat_eur, metadata)
  VALUES ('FGO_DEPRECATED_TRUEQUE_EUR', p_user_id, COALESCE(p_amount_eur_net, 0), 0,
          jsonb_build_object('product_id', p_product_id, 'quantity', p_quantity, 'stripe_session', p_stripe_session_id,
                             'deprecated_fgo', true, 'points_emitted', 0));
  RETURN jsonb_build_object('ok', true, 'deprecated_fgo', true, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.stripe_internal_trueque(uuid, uuid, int, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stripe_internal_trueque(uuid, uuid, int, numeric, text) TO service_role;

-- ------------------------------------------------------------
-- 2) COLUMNAS AUXILIARES EN R1 (ADD COLUMN IF NOT EXISTS)
-- ------------------------------------------------------------
ALTER TABLE public.participation_tranches
  ADD COLUMN IF NOT EXISTS had_default boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS kulanz_override boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS early_payoff_at timestamptz,
  ADD COLUMN IF NOT EXISTS gobd_document_id uuid;

ALTER TABLE public.tranche_installments
  ADD COLUMN IF NOT EXISTS paid_at timestamptz,
  ADD COLUMN IF NOT EXISTS return_debit_fee_cents int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pre_notified_at timestamptz;

-- ------------------------------------------------------------
-- 3) SEMILLA DE AGIO (solo si agio_config_history está vacía)
-- ------------------------------------------------------------
INSERT INTO public.agio_config_history (agio_per_share_eur, entry_agio_eur, aktiven_agio_discount_pct, open_tranche_months, valid_from)
SELECT 0.002500, 0.000000, 10.00, '{1,3,6}', NOW()
WHERE NOT EXISTS (SELECT 1 FROM public.agio_config_history);

-- 3.1) Contingente de fomento por acción en system_rules_config
INSERT INTO public.system_rules_config (rule_key, category, numeric_value, json_value, label_es, label_de, description_es, description_de)
VALUES (
  'fgo_foerder_kontingent_per_share_eur', 'fgo', 0.05, NULL,
  'Contingente de fomento por acción (€)', 'Förderkontingent pro Anteil (€)',
  'Bezugskontingent Fördermittel: 0,05 € por acción totalmente pagada (solo informativo, sin P).',
  'Förderkontingent: 0,05 € je voll eingezahltem Anteil (nur informativ, keine P).'
) ON CONFLICT (rule_key) DO NOTHING;

-- ------------------------------------------------------------
-- 4) RPCs DE CONSULTA (SECURITY DEFINER, search_path = public)
-- ------------------------------------------------------------

-- 4.1) Resumen de participaciones del socio (solo nominal pagado;
--      0 P involved — el ledger P no se toca jamas desde dinero)
CREATE OR REPLACE FUNCTION public.get_member_share_summary()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_gezeichnet int := 0;
  v_eingezahlt numeric(12,2) := 0;
  v_voll int := 0;
  v_kontingent numeric(12,4) := 0;
  v_per_share numeric;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT COALESCE(SUM(shares_delta), 0) INTO v_gezeichnet
    FROM public.member_share_register WHERE user_id = v_uid;
  -- eingezahltes Geschäftsguthaben: SOLO nominal pagado (filas liquidadas)
  SELECT COALESCE(SUM(nominal_eur), 0) INTO v_eingezahlt
    FROM public.member_share_register WHERE user_id = v_uid;
  v_voll := FLOOR(v_eingezahlt / 0.01)::int;
  v_per_share := COALESCE(public.get_rule_num('fgo_foerder_kontingent_per_share_eur'), 0.05);
  v_kontingent := v_voll * v_per_share;
  RETURN jsonb_build_object(
    'ok', true, 'user_id', v_uid,
    'gezeichnete_anteile', v_gezeichnet,
    'eingezahltes_geschaeftsguthaben_eur', v_eingezahlt,
    'rechnerisch_voll_eingezahlte_anteile', v_voll,
    'foerder_bezugskontingent_eur', v_kontingent,
    'points_emitted', 0
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.get_member_share_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_member_share_summary() TO authenticated, service_role;

-- 4.2) Configuración de Agio vigente en un instante
CREATE OR REPLACE FUNCTION public.get_active_agio_config(p_at timestamptz DEFAULT NOW())
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_cfg record;
BEGIN
  SELECT * INTO v_cfg FROM public.agio_config_history
  WHERE valid_from <= COALESCE(p_at, NOW())
  ORDER BY valid_from DESC LIMIT 1;
  IF v_cfg.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'NO_AGIO_CONFIG');
  END IF;
  RETURN jsonb_build_object(
    'ok', true,
    'id', v_cfg.id,
    'agio_per_share_eur', v_cfg.agio_per_share_eur,
    'entry_agio_eur', v_cfg.entry_agio_eur,
    'aktiven_agio_discount_pct', v_cfg.aktiven_agio_discount_pct,
    'open_tranche_months', v_cfg.open_tranche_months,
    'valid_from', v_cfg.valid_from
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.get_active_agio_config(timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_active_agio_config(timestamptz) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 5) RPCs DE SOCIO (escritura FGO, 0 P, 0 % IVA)
-- ------------------------------------------------------------

-- 5.1) Liquidación del 1.er aporte obligatorio (0,01 € + entry_agio).
--      § 15 GenG: socio verificado. § 22 Abs. 5 GenG: jamas
--      community_pool_ledger; Weg X solo vía welcome_sponsorship_pool
--      § 267 BGB con lock atómico de saldo >= 0.01 + entry_agio_eur.
CREATE OR REPLACE FUNCTION public.settle_mandatory_first_share(p_payment_source text, p_gobd_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_stage text; v_src text; v_cfg record;
  v_entry numeric(12,6) := 0; v_pool numeric(12,4) := 0;
  v_doc uuid; v_hash text; v_payload jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT membership_stage INTO v_stage FROM public.profiles WHERE id = v_uid;
  IF v_stage <> 'VERIFIED_MEMBER_15GENG' THEN
    RAISE EXCEPTION 'LEGAL_VERIFICATION_15_GENG_REQUIRED: socio verificado § 15 GenG antes del 1.er aporte';
  END IF;
  v_src := upper(btrim(COALESCE(p_payment_source, '')));
  IF v_src NOT IN ('SELF_PAYMENT', 'WELCOME_SPONSORSHIP_POOL') THEN
    RAISE EXCEPTION 'PAYMENT_SOURCE_NOT_ALLOWED: solo SELF_PAYMENT o WELCOME_SPONSORSHIP_POOL (§ 22 Abs. 5 GenG: jamas community_pool_ledger)';
  END IF;
  IF EXISTS (SELECT 1 FROM public.member_share_register WHERE user_id = v_uid AND shares_delta > 0) THEN
    RAISE EXCEPTION 'FIRST_SHARE_ALREADY_SETTLED';
  END IF;
  SELECT * INTO v_cfg FROM public.agio_config_history WHERE valid_from <= NOW() ORDER BY valid_from DESC LIMIT 1;
  v_entry := COALESCE(v_cfg.entry_agio_eur, 0);
  IF v_src = 'WELCOME_SPONSORSHIP_POOL' THEN
    -- Lock atómico del saldo Weg X § 267 BGB (la caja comunitaria queda excluida)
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
  v_hash := encode(digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');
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

-- 5.2) Wrapper service_role para el webhook de Stripe (mismo patrón
--      que los stripe_internal_* existentes: setea jwt claims y llama al RPC de socio)
CREATE OR REPLACE FUNCTION public.internal_settle_mandatory_first_share(
  p_user_id uuid, p_payment_source text, p_gobd_payload jsonb, p_stripe_payment_intent_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_res jsonb;
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'USER_REQUIRED'; END IF;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_user_id::text, 'role', 'authenticated')::text, true);
  v_res := public.settle_mandatory_first_share(
    p_payment_source,
    COALESCE(p_gobd_payload, '{}'::jsonb) || jsonb_build_object('stripe_payment_intent_id', p_stripe_payment_intent_id)
  );
  RETURN v_res || jsonb_build_object('stripe_payment_intent_id', p_stripe_payment_intent_id);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.internal_settle_mandatory_first_share(uuid, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_settle_mandatory_first_share(uuid, text, jsonb, text) TO service_role;

-- 5.3) Crear tramo de participación.
--      § 15b Abs. 2 GenG: socio verificado, 1.er aporte pagado y
--      0 tramos abiertos. Escalera individual 1m/3m -> 6m -> 12m ->
--      24m -> 30m (sin mora o con kulanz_override de admin).
--      Agio fijado al timestamp del servidor. Cuotas redondeadas a
--      céntimos, diferencia reconciliada en la ULTIMA cuota,
--      0 % interes (§ 506 BGB). Declaración § 15b + admisión
--      § 37 Abs. 3 archivada en gobd_documents.
CREATE OR REPLACE FUNCTION public.create_participation_tranche(
  p_shares_count int, p_duration_months int, p_declaration_accepted boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_stage text; v_cfg record; v_open_months int[];
  v_prev_max int := 0; v_allowed int[];
  v_had_default boolean := false; v_kulanz boolean := false;
  v_agio numeric(12,6);
  v_nom_total int; v_agio_total int; v_nom_base int; v_agio_base int;
  v_tranche uuid; v_doc uuid; v_hash text; v_payload jsonb;
  i int; v_due date; v_nom_c int; v_agio_c int;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT membership_stage INTO v_stage FROM public.profiles WHERE id = v_uid;
  IF v_stage <> 'VERIFIED_MEMBER_15GENG' THEN
    RAISE EXCEPTION 'LEGAL_VERIFICATION_15_15B_GENG_REQUIRED';
  END IF;
  IF p_shares_count IS NULL OR p_shares_count <= 0 THEN RAISE EXCEPTION 'SHARES_COUNT_REQUIRED'; END IF;
  IF p_duration_months IS NULL OR p_duration_months NOT IN (1, 3, 6, 12, 24, 30) THEN
    RAISE EXCEPTION 'INVALID_DURATION_MONTHS: 1/3/6/12/24/30';
  END IF;
  IF p_declaration_accepted IS NOT TRUE THEN
    RAISE EXCEPTION 'DECLARATION_15B_REQUIRED: confirma la declaracion § 15b GenG';
  END IF;
  -- 1.er aporte pagado
  IF NOT EXISTS (SELECT 1 FROM public.member_share_register WHERE user_id = v_uid AND shares_delta > 0) THEN
    RAISE EXCEPTION 'MANDATORY_FIRST_SHARE_REQUIRED: liquida antes el 1.er aporte';
  END IF;
  -- § 15b Abs. 2 GenG: 0 tramos abiertos (el índice parcial lo refuerza)
  IF EXISTS (SELECT 1 FROM public.participation_tranches WHERE user_id = v_uid AND status <> 'PAID_IN_FULL') THEN
    RAISE EXCEPTION 'TRANCHE_OPEN_EXISTS_15B_ABS_2_GENG: max. 1 tramo abierto por socio';
  END IF;
  -- Agio vigente
  SELECT * INTO v_cfg FROM public.agio_config_history WHERE valid_from <= NOW() ORDER BY valid_from DESC LIMIT 1;
  IF v_cfg.id IS NULL THEN RAISE EXCEPTION 'NO_AGIO_CONFIG'; END IF;
  v_open_months := v_cfg.open_tranche_months;
  IF NOT (p_duration_months = ANY(v_open_months)) THEN
    RAISE EXCEPTION 'DURATION_NOT_OPEN: % no esta en open_tranche_months %', p_duration_months, v_open_months;
  END IF;
  -- Mora previa: bloquea salvo kulanz_override de admin
  SELECT COALESCE(BOOL_OR(had_default), false), COALESCE(BOOL_OR(kulanz_override), false)
    INTO v_had_default, v_kulanz
    FROM public.participation_tranches WHERE user_id = v_uid;
  IF v_had_default AND NOT v_kulanz THEN
    RAISE EXCEPTION 'DEFAULT_BLOCK_NO_KULANZ: mora previa sin kulanz_override de admin';
  END IF;
  -- Escalera individual
  SELECT COALESCE(MAX(duration_months), 0) INTO v_prev_max
    FROM public.participation_tranches WHERE user_id = v_uid;
  IF v_prev_max = 0 THEN v_allowed := ARRAY[1, 3];
  ELSIF v_prev_max < 6 THEN v_allowed := ARRAY[6];
  ELSIF v_prev_max < 12 THEN v_allowed := ARRAY[12];
  ELSIF v_prev_max < 24 THEN v_allowed := ARRAY[24];
  ELSIF v_prev_max < 30 THEN v_allowed := ARRAY[30];
  ELSE v_allowed := ARRAY[]::int[]; END IF;
  IF NOT (p_duration_months = ANY(v_allowed)) THEN
    RAISE EXCEPTION 'LADDER_VIOLATION: tras tramo de % meses solo se admite %', v_prev_max, v_allowed;
  END IF;
  -- Fija el Agio al timestamp del servidor
  v_agio := v_cfg.agio_per_share_eur;
  -- Importes en céntimos: nominal 0,01 €/acción = 1 céntimo; 0 % interes § 506 BGB
  v_nom_total := p_shares_count * 1;
  v_agio_total := ROUND(p_shares_count * v_agio * 100)::int;
  v_nom_base := v_nom_total / p_duration_months;   -- división entera (trunca)
  v_agio_base := v_agio_total / p_duration_months;
  -- Archivo GoBD: declaración § 15b + admisión § 37 Abs. 3
  v_payload := jsonb_build_object(
    'doc', 'TRANCHE_DECLARATION_15B_ADMISSION_37_ABS_3', 'user_id', v_uid,
    'shares_count', p_shares_count, 'duration_months', p_duration_months,
    'locked_agio_per_share', v_agio, 'declaration_accepted', true,
    'interest_pct', 0, 'points_emitted', 0, 'created_at', NOW());
  v_hash := encode(digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');
  INSERT INTO public.gobd_documents (doc_type, user_id, sha256_hash, payload_json)
  VALUES ('TRANCHE_DECLARATION_15B_ADMISSION_37_ABS_3', v_uid, v_hash, v_payload) RETURNING id INTO v_doc;

  INSERT INTO public.participation_tranches (user_id, status, duration_months, shares_count, locked_agio_per_share, gobd_document_id)
  VALUES (v_uid, 'SUBSCRIBED_PENDING_PAYMENT', p_duration_months, p_shares_count, v_agio, v_doc)
  RETURNING id INTO v_tranche;

  -- Plan de cuotas: redondeo a céntimos, diferencia en la ÚLTIMA cuota
  FOR i IN 1..p_duration_months LOOP
    v_due := (CURRENT_DATE + (i * interval '1 month'))::date;
    IF i < p_duration_months THEN
      v_nom_c := v_nom_base;
      v_agio_c := v_agio_base;
    ELSE
      v_nom_c := v_nom_total - v_nom_base * (p_duration_months - 1);
      v_agio_c := v_agio_total - v_agio_base * (p_duration_months - 1);
    END IF;
    INSERT INTO public.tranche_installments (tranche_id, installment_no, due_date, amount_total_cents, nominal_cents, agio_cents, status)
    VALUES (v_tranche, i, v_due, v_nom_c + v_agio_c, v_nom_c, v_agio_c, 'PENDING');
  END LOOP;

  INSERT INTO public.finanz_event_log (event_kind, user_id, tranche_id, nominal_eur, agio_kap_ruecklage_eur, vat_eur, related_gobd_document_id, metadata)
  VALUES ('TRANCHE_CREATED', v_uid, v_tranche, v_nom_total / 100.0, v_agio_total / 100.0, 0, v_doc,
          jsonb_build_object('duration_months', p_duration_months, 'interest_pct', 0, 'points_emitted', 0));

  RETURN jsonb_build_object(
    'ok', true, 'tranche_id', v_tranche, 'shares_count', p_shares_count,
    'duration_months', p_duration_months, 'locked_agio_per_share', v_agio,
    'nominal_total_cents', v_nom_total, 'agio_total_cents', v_agio_total,
    'installments', p_duration_months, 'gobd_document_id', v_doc, 'points_emitted', 0
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.create_participation_tranche(int, int, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_participation_tranche(int, int, boolean) TO authenticated, service_role;

-- 5.4) Pausa de tramo (§ 7 Nr. 1 GenG: >= 10 % del nominal pagado;
--      topes 3m:0, 6m:1, 12m:2, 24m:4, 30m:6; máx. total 36 meses;
--      máx. 2 pausas consecutivas; cooldown >= 3 cuotas regulares pagadas)
CREATE OR REPLACE FUNCTION public.request_tranche_pause(p_tranche_id uuid, p_months int DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_t record; v_paid_cents int; v_nom_total int; v_max_pauses int; v_paused_months int;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT * INTO v_t FROM public.participation_tranches WHERE id = p_tranche_id AND user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TRANCHE_NOT_FOUND'; END IF;
  IF v_t.status <> 'ACTIVE' THEN RAISE EXCEPTION 'TRANCHE_NOT_ACTIVE: %', v_t.status; END IF;
  IF p_months IS NULL OR p_months < 1 THEN RAISE EXCEPTION 'MONTHS_REQUIRED'; END IF;
  v_nom_total := v_t.shares_count * 1; -- céntimos de nominal total
  SELECT COALESCE(SUM(nominal_cents), 0) INTO v_paid_cents
    FROM public.tranche_installments WHERE tranche_id = v_t.id AND status = 'PAID';
  IF v_paid_cents * 10 < v_nom_total THEN
    RAISE EXCEPTION 'PAUSE_NEEDS_10PCT_PAID: pagado %/% céntimos (§ 7 Nr. 1 GenG)', v_paid_cents, v_nom_total;
  END IF;
  v_max_pauses := CASE v_t.duration_months
    WHEN 6 THEN 1 WHEN 12 THEN 2 WHEN 24 THEN 4 WHEN 30 THEN 6 ELSE 0 END;
  IF v_t.pauses_used + 1 > v_max_pauses THEN
    RAISE EXCEPTION 'PAUSE_LIMIT_EXCEEDED: max % pausas en tramo de % meses', v_max_pauses, v_t.duration_months;
  END IF;
  SELECT COUNT(*) INTO v_paused_months
    FROM public.tranche_installments WHERE tranche_id = v_t.id AND status = 'SKIPPED_PAUSE';
  IF v_paused_months + p_months > 36 THEN RAISE EXCEPTION 'PAUSE_TOTAL_MAX_36_MONTHS'; END IF;
  IF v_t.consecutive_pauses >= 2 THEN RAISE EXCEPTION 'MAX_2_CONSECUTIVE_PAUSES'; END IF;
  IF v_t.regular_paid_since_pause < 3 THEN RAISE EXCEPTION 'COOLDOWN_REQUIRED: >= 3 cuotas regulares pagadas desde la ultima pausa'; END IF;
  UPDATE public.tranche_installments SET status = 'SKIPPED_PAUSE'
  WHERE id IN (
    SELECT id FROM public.tranche_installments
    WHERE tranche_id = v_t.id AND status = 'PENDING'
    ORDER BY installment_no ASC LIMIT p_months
  );
  UPDATE public.participation_tranches
  SET status = 'PAUSED', pauses_used = pauses_used + 1, consecutive_pauses = consecutive_pauses + 1,
      regular_paid_since_pause = 0, updated_at = NOW()
  WHERE id = v_t.id;
  INSERT INTO public.finanz_event_log (event_kind, user_id, tranche_id, vat_eur, metadata)
  VALUES ('TRANCHE_PAUSED', v_uid, v_t.id, 0,
          jsonb_build_object('paused_months', p_months, 'pauses_used', v_t.pauses_used + 1, 'points_emitted', 0));
  RETURN jsonb_build_object('ok', true, 'tranche_id', v_t.id, 'paused_months', p_months,
    'pauses_used', v_t.pauses_used + 1, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.request_tranche_pause(uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_tranche_pause(uuid, int) TO authenticated, service_role;

-- 5.5) Preparar pago anticipado: Rest-Nennwert + Rest-Agio exacto
CREATE OR REPLACE FUNCTION public.prepare_tranche_early_payoff(p_tranche_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_t record; v_rest_nom int := 0; v_rest_agio int := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT * INTO v_t FROM public.participation_tranches WHERE id = p_tranche_id AND user_id = v_uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'TRANCHE_NOT_FOUND'; END IF;
  IF v_t.status NOT IN ('ACTIVE', 'PAUSED', 'IN_DEFAULT', 'SUBSCRIBED_PENDING_PAYMENT') THEN
    RAISE EXCEPTION 'TRANCHE_NOT_PAYABLE: %', v_t.status;
  END IF;
  SELECT COALESCE(SUM(nominal_cents), 0), COALESCE(SUM(agio_cents), 0)
    INTO v_rest_nom, v_rest_agio
    FROM public.tranche_installments
    WHERE tranche_id = v_t.id AND status IN ('PENDING', 'SCHEDULED', 'FAILED');
  RETURN jsonb_build_object(
    'ok', true, 'tranche_id', v_t.id,
    'rest_nominal_cents', v_rest_nom, 'rest_agio_cents', v_rest_agio,
    'rest_total_cents', v_rest_nom + v_rest_agio,
    'rest_total_eur', (v_rest_nom + v_rest_agio) / 100.0,
    'vat_eur', 0, 'interest_pct', 0, 'points_emitted', 0
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.prepare_tranche_early_payoff(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prepare_tranche_early_payoff(uuid) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 6) RPCs INTERNOS service_role (webhook + crons)
-- ------------------------------------------------------------

-- 6.1) Liquida una cuota: acredita member_share_register separando
--      Nominal (0,01 €/acción) de Agio (§ 39a), vat_eur = 0 en
--      finanz_event_log. 0 P. Idempotente por estado PAID.
CREATE OR REPLACE FUNCTION public.internal_settle_tranche_installment(
  p_tranche_id uuid, p_installment_no int, p_payment_intent_id text DEFAULT NULL,
  p_amount_cents int DEFAULT NULL, p_idempotency_key text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_i record; v_t record;
  v_doc uuid; v_hash text; v_payload jsonb;
  v_shares int; v_paid_count int; v_total int;
BEGIN
  SELECT * INTO v_i FROM public.tranche_installments
  WHERE tranche_id = p_tranche_id AND installment_no = p_installment_no FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'INSTALLMENT_NOT_FOUND'; END IF;
  IF v_i.status = 'PAID' THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true, 'tranche_id', p_tranche_id,
      'installment_no', p_installment_no, 'points_emitted', 0);
  END IF;
  IF v_i.status IN ('SKIPPED_PAUSE', 'CANCELLED') THEN RAISE EXCEPTION 'INSTALLMENT_NOT_PAYABLE: %', v_i.status; END IF;
  SELECT * INTO v_t FROM public.participation_tranches WHERE id = p_tranche_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TRANCHE_NOT_FOUND'; END IF;

  UPDATE public.tranche_installments
  SET status = 'PAID', paid_at = NOW(), stripe_payment_intent_id = COALESCE(p_payment_intent_id, stripe_payment_intent_id)
  WHERE id = v_i.id;

  -- Acredita participaciones: 1 céntimo nominal = 1 acción de 0,01 €
  v_shares := v_i.nominal_cents;
  v_payload := jsonb_build_object(
    'doc', 'TRANCHE_INSTALLMENT_SETTLEMENT', 'user_id', v_t.user_id, 'tranche_id', p_tranche_id,
    'installment_no', p_installment_no, 'nominal_cents', v_i.nominal_cents, 'agio_cents', v_i.agio_cents,
    'stripe_payment_intent_id', p_payment_intent_id, 'idempotency_key', p_idempotency_key,
    'vat_eur', 0, 'interest_pct', 0, 'points_emitted', 0, 'settled_at', NOW());
  v_hash := encode(digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');
  INSERT INTO public.gobd_documents (doc_type, user_id, sha256_hash, payload_json)
  VALUES ('TRANCHE_INSTALLMENT_SETTLEMENT', v_t.user_id, v_hash, v_payload) RETURNING id INTO v_doc;

  INSERT INTO public.member_share_register (user_id, shares_delta, nominal_eur, agio_eur, payment_source, gobd_document_id)
  VALUES (v_t.user_id, v_shares, v_i.nominal_cents / 100.0, v_i.agio_cents / 100.0, 'SELF_PAYMENT', v_doc);

  -- Nominal vs Agio § 39a separados, 0 % IVA
  INSERT INTO public.finanz_event_log (event_kind, user_id, tranche_id, nominal_eur, agio_kap_ruecklage_eur, vat_eur, related_gobd_document_id, metadata)
  VALUES ('TRANCHE_INSTALLMENT_PAID', v_t.user_id, p_tranche_id, v_i.nominal_cents / 100.0, v_i.agio_cents / 100.0, 0, v_doc,
          jsonb_build_object('installment_no', p_installment_no, 'stripe_payment_intent_id', p_payment_intent_id,
                             'idempotency_key', p_idempotency_key, 'points_emitted', 0, 'interest_pct', 0));

  UPDATE public.participation_tranches
  SET regular_paid_since_pause = regular_paid_since_pause + 1,
      consecutive_pauses = 0,
      status = CASE WHEN status = 'SUBSCRIBED_PENDING_PAYMENT' THEN 'ACTIVE' ELSE status END,
      updated_at = NOW()
  WHERE id = p_tranche_id;

  SELECT COUNT(*) INTO v_total FROM public.tranche_installments WHERE tranche_id = p_tranche_id;
  SELECT COUNT(*) INTO v_paid_count FROM public.tranche_installments WHERE tranche_id = p_tranche_id AND status = 'PAID';
  IF v_paid_count >= v_total THEN
    UPDATE public.participation_tranches SET status = 'PAID_IN_FULL', completed_at = NOW(), updated_at = NOW()
    WHERE id = p_tranche_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'tranche_id', p_tranche_id, 'installment_no', p_installment_no,
    'nominal_eur', v_i.nominal_cents / 100.0, 'agio_eur', v_i.agio_cents / 100.0, 'vat_eur', 0,
    'shares_credited', v_shares, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.internal_settle_tranche_installment(uuid, int, text, int, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_settle_tranche_installment(uuid, int, text, int, text) TO service_role;

-- 6.2) Mora > 14 días: marca IN_DEFAULT, had_default = true,
--      multiplicador XP a 1.0 y sinergia a 0.0 (metadatos auditados).
CREATE OR REPLACE FUNCTION public.internal_flag_tranche_default(p_tranche_id uuid, p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_t record; v_mora_days int;
BEGIN
  SELECT * INTO v_t FROM public.participation_tranches WHERE id = p_tranche_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TRANCHE_NOT_FOUND'; END IF;
  IF v_t.status = 'PAID_IN_FULL' THEN
    RETURN jsonb_build_object('ok', true, 'already_completed', true, 'points_emitted', 0);
  END IF;
  SELECT COALESCE(MAX((CURRENT_DATE - i.due_date)), 0) INTO v_mora_days
    FROM public.tranche_installments i
    WHERE i.tranche_id = p_tranche_id AND i.status IN ('PENDING', 'SCHEDULED', 'FAILED');
  UPDATE public.participation_tranches
  SET status = 'IN_DEFAULT', had_default = true, updated_at = NOW()
  WHERE id = p_tranche_id;
  INSERT INTO public.finanz_event_log (event_kind, user_id, tranche_id, vat_eur, metadata)
  VALUES ('TRANCHE_IN_DEFAULT', v_t.user_id, p_tranche_id, 0,
          jsonb_build_object('reason', COALESCE(p_reason, 'mora > 14 dias'), 'mora_days', v_mora_days,
                             'had_default', true, 'xp_multiplier', 1.0, 'synergy', 0.0, 'points_emitted', 0));
  RETURN jsonb_build_object('ok', true, 'tranche_id', p_tranche_id, 'status', 'IN_DEFAULT',
    'had_default', true, 'mora_days', v_mora_days, 'xp_multiplier', 1.0, 'synergy', 0.0, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.internal_flag_tranche_default(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_flag_tranche_default(uuid, text) TO service_role;

-- 6.3) Pre-notificación SEPA: marca cuotas pendientes que vencen en
--      <= p_days días (tramos ACTIVE) y devuelve el listado para aviso.
CREATE OR REPLACE FUNCTION public.internal_sepa_prenotify_due_installments(p_days int DEFAULT 5)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_rows jsonb;
BEGIN
  WITH due AS (
    SELECT i.id, i.tranche_id, i.installment_no, i.due_date, i.amount_total_cents, t.user_id
    FROM public.tranche_installments i
    JOIN public.participation_tranches t ON t.id = i.tranche_id
    WHERE t.status = 'ACTIVE' AND i.status = 'PENDING'
      AND i.pre_notified_at IS NULL
      AND i.due_date <= CURRENT_DATE + COALESCE(p_days, 5)
  )
  UPDATE public.tranche_installments i
  SET pre_notified_at = NOW()
  FROM due
  WHERE i.id = due.id;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'tranche_id', d.tranche_id, 'installment_no', d.installment_no,
           'user_id', d.user_id, 'amount_total_cents', d.amount_total_cents, 'due_date', d.due_date
         ) ORDER BY d.due_date, d.installment_no), '[]'::jsonb)
    INTO v_rows
    FROM (
      SELECT i.tranche_id, i.installment_no, i.due_date, i.amount_total_cents, t.user_id
      FROM public.tranche_installments i
      JOIN public.participation_tranches t ON t.id = i.tranche_id
      WHERE t.status = 'ACTIVE' AND i.status = 'PENDING'
        AND i.pre_notified_at IS NOT NULL
        AND i.due_date <= CURRENT_DATE + COALESCE(p_days, 5)
    ) d;
  RETURN jsonb_build_object('ok', true, 'pre_notified', COALESCE(jsonb_array_length(v_rows), 0), 'installments', v_rows, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.internal_sepa_prenotify_due_installments(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_sepa_prenotify_due_installments(int) TO service_role;

-- 6.4) Cron de mora: marca IN_DEFAULT los tramos con cuotas vencidas
--      hace > p_grace_days (14) días y reanuda los PAUSED cuya ventana
--      de pausa ya pasó (todas las cuotas SKIPPED_PAUSE ya vencidas).
CREATE OR REPLACE FUNCTION public.internal_mark_overdue_tranche_defaults(p_grace_days int DEFAULT 14)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_flagged int := 0; v_resumed int := 0; r record;
BEGIN
  FOR r IN
    SELECT DISTINCT t.id
    FROM public.participation_tranches t
    JOIN public.tranche_installments i ON i.tranche_id = t.id
    WHERE t.status IN ('ACTIVE', 'PAUSED', 'SUBSCRIBED_PENDING_PAYMENT')
      AND i.status IN ('PENDING', 'SCHEDULED', 'FAILED')
      AND i.due_date < CURRENT_DATE - COALESCE(p_grace_days, 14)
  LOOP
    PERFORM public.internal_flag_tranche_default(r.id, 'cron_mora_' || COALESCE(p_grace_days, 14) || 'd');
    v_flagged := v_flagged + 1;
  END LOOP;
  UPDATE public.participation_tranches
  SET status = 'ACTIVE', updated_at = NOW()
  WHERE status = 'PAUSED'
    AND NOT EXISTS (
      SELECT 1 FROM public.tranche_installments i
      WHERE i.tranche_id = public.participation_tranches.id
        AND i.status = 'SKIPPED_PAUSE' AND i.due_date > CURRENT_DATE
    );
  GET DIAGNOSTICS v_resumed = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'flagged_in_default', v_flagged, 'resumed_from_pause', v_resumed,
    'grace_days', COALESCE(p_grace_days, 14), 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.internal_mark_overdue_tranche_defaults(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_mark_overdue_tranche_defaults(int) TO service_role;

-- ------------------------------------------------------------
-- 7) RPCs DE ADMIN (require_admin() + admin_config_audit_log)
-- ------------------------------------------------------------

-- 7.1) Nueva configuración de Agio (histórico, valid_from)
CREATE OR REPLACE FUNCTION public.admin_insert_agio_config(
  p_agio_per_share_eur numeric, p_entry_agio_eur numeric DEFAULT 0,
  p_aktiven_agio_discount_pct numeric DEFAULT 10,
  p_open_tranche_months int[] DEFAULT '{1,3,6}', p_valid_from timestamptz DEFAULT NOW()
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_id uuid;
BEGIN
  PERFORM public.require_admin();
  IF p_agio_per_share_eur IS NULL OR p_agio_per_share_eur < 0 THEN RAISE EXCEPTION 'AGIO_INVALID'; END IF;
  IF p_entry_agio_eur IS NULL OR p_entry_agio_eur < 0 THEN RAISE EXCEPTION 'ENTRY_AGIO_INVALID'; END IF;
  IF p_aktiven_agio_discount_pct IS NULL OR p_aktiven_agio_discount_pct NOT BETWEEN 5 AND 10 THEN
    RAISE EXCEPTION 'DISCOUNT_PCT_INVALID: 5-10';
  END IF;
  IF p_open_tranche_months IS NULL OR array_length(p_open_tranche_months, 1) IS NULL THEN
    RAISE EXCEPTION 'OPEN_MONTHS_REQUIRED';
  END IF;
  INSERT INTO public.agio_config_history (agio_per_share_eur, entry_agio_eur, aktiven_agio_discount_pct, open_tranche_months, valid_from, created_by)
  VALUES (p_agio_per_share_eur, p_entry_agio_eur, p_aktiven_agio_discount_pct, p_open_tranche_months, COALESCE(p_valid_from, NOW()), auth.uid())
  RETURNING id INTO v_id;
  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'agio_config', v_id::text, NULL,
          jsonb_build_object('agio_per_share_eur', p_agio_per_share_eur, 'entry_agio_eur', p_entry_agio_eur,
                             'aktiven_agio_discount_pct', p_aktiven_agio_discount_pct,
                             'open_tranche_months', p_open_tranche_months, 'valid_from', COALESCE(p_valid_from, NOW())));
  RETURN jsonb_build_object('ok', true, 'agio_config_id', v_id, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_insert_agio_config(numeric, numeric, numeric, int[], timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_insert_agio_config(numeric, numeric, numeric, int[], timestamptz) TO authenticated, service_role;

-- 7.2) Pausa por dificultades (kulanz) de admin: ignora topes/cooldown
CREATE OR REPLACE FUNCTION public.admin_grant_hardship_pause(p_tranche_id uuid, p_months int DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_t record; v_old text;
BEGIN
  PERFORM public.require_admin();
  SELECT * INTO v_t FROM public.participation_tranches WHERE id = p_tranche_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TRANCHE_NOT_FOUND'; END IF;
  v_old := v_t.status;
  IF p_months IS NULL OR p_months < 1 THEN RAISE EXCEPTION 'MONTHS_REQUIRED'; END IF;
  UPDATE public.tranche_installments SET status = 'SKIPPED_PAUSE'
  WHERE id IN (
    SELECT id FROM public.tranche_installments
    WHERE tranche_id = p_tranche_id AND status = 'PENDING'
    ORDER BY installment_no ASC LIMIT p_months
  );
  UPDATE public.participation_tranches
  SET status = 'PAUSED', pauses_used = pauses_used + 1, updated_at = NOW()
  WHERE id = p_tranche_id;
  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'tranche_hardship_pause', p_tranche_id::text,
          jsonb_build_object('status', v_old),
          jsonb_build_object('status', 'PAUSED', 'months', p_months, 'points_emitted', 0));
  RETURN jsonb_build_object('ok', true, 'tranche_id', p_tranche_id, 'paused_months', p_months, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_grant_hardship_pause(uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_grant_hardship_pause(uuid, int) TO authenticated, service_role;

-- 7.3) Kulanz sobre un tramo (desbloquea la escalera tras mora)
CREATE OR REPLACE FUNCTION public.admin_set_tranche_kulanz(p_tranche_id uuid, p_kulanz boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_t record; v_old boolean;
BEGIN
  PERFORM public.require_admin();
  SELECT * INTO v_t FROM public.participation_tranches WHERE id = p_tranche_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TRANCHE_NOT_FOUND'; END IF;
  v_old := v_t.kulanz_override;
  UPDATE public.participation_tranches SET kulanz_override = COALESCE(p_kulanz, true), updated_at = NOW() WHERE id = p_tranche_id;
  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'tranche_kulanz', p_tranche_id::text,
          jsonb_build_object('kulanz_override', v_old),
          jsonb_build_object('kulanz_override', COALESCE(p_kulanz, true), 'points_emitted', 0));
  RETURN jsonb_build_object('ok', true, 'tranche_id', p_tranche_id, 'kulanz_override', COALESCE(p_kulanz, true), 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_set_tranche_kulanz(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_tranche_kulanz(uuid, boolean) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 8) FLAG DE UI: tramos FGO activos
-- ------------------------------------------------------------
UPDATE public.system_rules_config
SET json_value = COALESCE(json_value, '{}'::jsonb) || '{"fgo_tranches_enabled": true}'::jsonb,
    updated_at = NOW()
WHERE rule_key = 'ui_feature_flags';
