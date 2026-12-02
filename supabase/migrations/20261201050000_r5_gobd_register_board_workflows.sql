-- ============================================================
-- 20261201050000_r5_gobd_register_board_workflows.sql
-- FASE R5-A — SOLO BACKEND: Libro Oficial de Socios (§ 16 Abs. 2h
--   GenG), archivo GoBD inmutable con verificación SHA-256 en vivo,
--   exportación contable / fotografía de provisiones (§ 249 HGB,
--   § 39a) y flujos MANUALES exclusivos del Consejo (cesión § 6,
--   baja/liquidación § 37 Abs. 4a/5, preaviso FGO § 10 Abs. 3).
--
-- Reglas: idempotente (IF NOT EXISTS / OR REPLACE / ON CONFLICT DO
--   NOTHING), sin BOM, sin BEGIN/COMMIT (el runner envuelve la
--   migración), CERO DROP TABLE. Solo reutiliza tablas de R1-R4:
--   profiles, member_share_register, participation_tranches,
--   tranche_installments, p_lots, community_pool_ledger,
--   welcome_sponsorship_pool, gobd_documents, finanz_event_log,
--   admin_config_audit_log, system_rules_config.
--   Intocables: resolve_qr_code, generate-wallet-pass, rutas QR
--   https://www.reforest.al.
--
-- LÍNEAS ROJAS:
--   · Cero mercado secundario: TRANSFER_SEC6 es SOLO registro manual
--     del Consejo tras acuerdo privado; jamás hay matching ni precios.
--   · Candado § 37 Abs. 4a Satzung: liquidación bloqueada si el
--     capital pagado cae bajo el fgo_min_capital_retention_pct (80 %)
--     del pico histórico.
--   · Preaviso § 10 Abs. 3 FGO: cambios FGO exigen effective_at
--     >= NOW() + 28 días.
-- ============================================================

-- ------------------------------------------------------------
-- 1) COLUMNAS AUXILIARES IDEMPOTENTES EN profiles + regla 80 %
-- ------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS coop_membership_status text NOT NULL DEFAULT 'PROSPECT'
    CHECK (coop_membership_status IN ('PROSPECT','ACTIVE_MEMBER','NOTICE_GIVEN','TERMINATED')),
  ADD COLUMN IF NOT EXISTS coop_admitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS coop_notice_date date,
  ADD COLUMN IF NOT EXISTS coop_termination_effective_date date,
  ADD COLUMN IF NOT EXISTS coop_member_number text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_coop_member_number
  ON public.profiles (coop_member_number) WHERE coop_member_number IS NOT NULL;

-- Candado de capital mínimo § 37 Abs. 4a Satzung (editable vía Admin)
INSERT INTO public.system_rules_config (rule_key, category, numeric_value, json_value, label_es, label_de, description_es, description_de)
VALUES (
  'fgo_min_capital_retention_pct', 'fgo', 80, NULL,
  'Retención mínima de capital (%)', 'Mindestkapitalbindung (%)',
  '§ 37 Abs. 4a Satzung: la liquidación por baja queda bloqueada si el capital social pagado cae bajo este % del máximo histórico.',
  '§ 37 Abs. 4a Satzung: Auszahlung bei Austritt gesperrt, wenn das eingezahlte Geschäftsguthaben unter diesen % des historischen Höchststands fällt.'
) ON CONFLICT (rule_key) DO NOTHING;

-- Fuente de asiento nueva para la liquidación por baja (patrón aditivo
-- de R3: DROP CONSTRAINT IF EXISTS + ADD, jamás DROP TABLE)
ALTER TABLE public.member_share_register DROP CONSTRAINT IF EXISTS member_share_register_payment_source_check;
ALTER TABLE public.member_share_register ADD CONSTRAINT member_share_register_payment_source_check
  CHECK (payment_source IN ('SELF_PAYMENT','WELCOME_SPONSORSHIP_POOL','WEG_B_CONVERSION','TRANSFER_SEC6','WEG_A_AMORTIZATION','TERMINATION_SETTLEMENT'));

-- ------------------------------------------------------------
-- 2) LIBRO OFICIAL DE SOCIOS (§ 16 Abs. 2h GenG) — solo Consejo
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_official_member_register(p_status text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_per_share numeric := COALESCE(public.get_rule_num('fgo_foerder_kontingent_per_share_eur'), 0.05);
  v_rows jsonb;
BEGIN
  PERFORM public.require_admin();
  SELECT COALESCE(jsonb_agg(to_jsonb(m) ORDER BY m.coop_member_number NULLS LAST, m.user_id), '[]'::jsonb)
    INTO v_rows
    FROM (
      SELECT
        p.id AS user_id,
        p.coop_member_number,
        p.nickname,
        p.referral_code,
        p.membership_stage,
        p.pioneer_verification_status,
        p.coop_membership_status,
        p.coop_admitted_at,
        p.coop_notice_date,
        p.coop_termination_effective_date,
        COALESCE(s.gezeichnete_anteile, 0) AS gezeichnete_anteile,
        COALESCE(s.eingezahltes_geschaeftsguthaben_eur, 0) AS eingezahltes_geschaeftsguthaben_eur,
        COALESCE(s.rechnerisch_voll_eingezahlte_anteile, 0) AS rechnerisch_voll_eingezahlte_anteile,
        COALESCE(s.rechnerisch_voll_eingezahlte_anteile, 0) * v_per_share AS foerder_bezugskontingent_eur,
        t.tranche_status,
        t.tranche_shares_count,
        t.tranche_duration_months,
        COALESCE(t.tranche_unpaid_installments, 0) AS tranche_unpaid_installments
      FROM public.profiles p
      LEFT JOIN LATERAL (
        SELECT
          SUM(sr.shares_delta)::int AS gezeichnete_anteile,
          -- solo nominal pagado: 0,01 EUR por acción (Geschäftsguthaben)
          SUM(sr.nominal_eur) AS eingezahltes_geschaeftsguthaben_eur,
          GREATEST(0, COALESCE(SUM(sr.shares_delta), 0))::int AS rechnerisch_voll_eingezahlte_anteile
        FROM public.member_share_register sr
        WHERE sr.user_id = p.id
      ) s ON true
      LEFT JOIN LATERAL (
        SELECT pt.status AS tranche_status,
               pt.shares_count AS tranche_shares_count,
               pt.duration_months AS tranche_duration_months,
               (SELECT COUNT(*)::int FROM public.tranche_installments ti
                WHERE ti.tranche_id = pt.id AND ti.status IN ('PENDING','SCHEDULED','FAILED')) AS tranche_unpaid_installments
        FROM public.participation_tranches pt
        WHERE pt.user_id = p.id AND pt.status <> 'PAID_IN_FULL'
        ORDER BY pt.created_at DESC
        LIMIT 1
      ) t ON true
      WHERE (p_status IS NOT NULL AND p.coop_membership_status = p_status)
         OR (p_status IS NULL AND p.coop_membership_status <> 'PROSPECT')
    ) m;
  RETURN jsonb_build_object(
    'ok', true,
    'legal_ref', '§ 16 Abs. 2h GenG',
    'status_filter', p_status,
    'nominal_per_share_eur', 0.01,
    'members', v_rows,
    'generated_at', NOW()
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.get_official_member_register(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_official_member_register(text) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 3) ARCHIVO GoBD INMUTABLE + verificación SHA-256 en vivo
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_gobd_documents_archive(
  p_doc_type text DEFAULT NULL, p_user_id uuid DEFAULT NULL, p_limit int DEFAULT 100
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_rows jsonb;
BEGIN
  PERFORM public.require_admin();
  SELECT COALESCE(jsonb_agg(to_jsonb(d) ORDER BY d.created_at DESC), '[]'::jsonb)
    INTO v_rows
    FROM (
      SELECT g.id, g.doc_type, g.user_id, g.sha256_hash, g.payload_json, g.pdf_storage_path, g.created_at,
             encode(digest(g.payload_json::text, 'sha256'), 'hex') = g.sha256_hash AS hash_verified
      FROM public.gobd_documents g
      WHERE (p_doc_type IS NULL OR g.doc_type = p_doc_type)
        AND (p_user_id IS NULL OR g.user_id = p_user_id)
      ORDER BY g.created_at DESC
      LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 1000)
    ) d;
  RETURN jsonb_build_object('ok', true, 'doc_type_filter', p_doc_type, 'user_id_filter', p_user_id,
                            'count', COALESCE(jsonb_array_length(v_rows), 0), 'documents', v_rows, 'generated_at', NOW());
END $fn$;
REVOKE EXECUTE ON FUNCTION public.get_gobd_documents_archive(text, uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_gobd_documents_archive(text, uuid, int) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.verify_gobd_document_hash(p_doc_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_doc record;
  v_recomputed text;
BEGIN
  PERFORM public.require_admin();
  SELECT * INTO v_doc FROM public.gobd_documents WHERE id = p_doc_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'GOBD_DOCUMENT_NOT_FOUND: %', p_doc_id; END IF;
  -- recálculo en vivo del hash: encode(digest(payload_json::text, 'sha256'), 'hex')
  v_recomputed := encode(digest(v_doc.payload_json::text, 'sha256'), 'hex');
  RETURN jsonb_build_object(
    'ok', true, 'doc_id', v_doc.id, 'doc_type', v_doc.doc_type, 'user_id', v_doc.user_id,
    'sha256_hash', v_doc.sha256_hash, 'recomputed_sha256', v_recomputed,
    'integrity_ok', v_recomputed = v_doc.sha256_hash,
    'verified_at', NOW()
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.verify_gobd_document_hash(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_gobd_document_hash(uuid) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 4) EXPORTACIÓN CONTABLE / FOTOGRAFÍA DE PROVISIONES (§ 249 HGB,
--    § 39a; 0 % IVA en participaciones y agio)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_accounting_export_snapshot(
  p_from timestamptz DEFAULT NULL, p_to timestamptz DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  v_tax_limit numeric := COALESCE(public.get_rule_num('fgo_tax_info_limit_eur'), 256);
  v_nom numeric(14,2) := 0; v_agio numeric(14,2) := 0;
  v_pend_nom_c bigint := 0; v_pend_agio_c bigint := 0;
  v_unm bigint := 0; v_pool bigint := 0; v_sa bigint := 0;
  v_park_lt bigint := 0; v_park_gt bigint := 0; v_sb bigint := 0;
  v_wegx numeric(14,4) := 0;
  v_mov_nom numeric(14,4) := 0; v_mov_agio numeric(14,4) := 0; v_mov_prov numeric(14,4) := 0; v_mov_wegx numeric(14,4) := 0; v_mov_vat numeric(14,4) := 0;
  v_tax_rows jsonb;
BEGIN
  PERFORM public.require_admin();
  -- Fondos propios (stock): nominal Geschäftsguthaben vs Agio/Kapitalrücklage § 39a
  SELECT COALESCE(SUM(nominal_eur), 0), COALESCE(SUM(agio_eur), 0) INTO v_nom, v_agio
    FROM public.member_share_register;
  -- Créditos por tramos abiertos: nominal + Agio pendiente en cuotas no pagadas
  SELECT COALESCE(SUM(ti.nominal_cents), 0), COALESCE(SUM(ti.agio_cents), 0)
    INTO v_pend_nom_c, v_pend_agio_c
    FROM public.tranche_installments ti
    JOIN public.participation_tranches pt ON pt.id = ti.tranche_id
    WHERE pt.status <> 'PAID_IN_FULL' AND ti.status IN ('PENDING','SCHEDULED','FAILED');
  -- Provisiones § 249 HGB por estado de puntos (stock en Micro-P)
  SELECT COALESCE(SUM(micro_p_remaining), 0) INTO v_unm  FROM public.p_lots WHERE state = 'UNMATURED';
  SELECT COALESCE(SUM(delta_micro_p), 0)        INTO v_pool FROM public.community_pool_ledger;
  SELECT COALESCE(SUM(micro_p_remaining), 0) INTO v_sa   FROM public.p_lots WHERE state = 'MATURED_STAGE_A';
  SELECT COALESCE(SUM(micro_p_remaining), 0) INTO v_park_lt FROM public.p_lots
    WHERE state = 'PARKED_WEG_B' AND stage_a_expires_at IS NOT NULL AND stage_a_expires_at <= NOW() + interval '12 months';
  SELECT COALESCE(SUM(micro_p_remaining), 0) INTO v_park_gt FROM public.p_lots
    WHERE state = 'PARKED_WEG_B' AND (stage_a_expires_at IS NULL OR stage_a_expires_at > NOW() + interval '12 months');
  SELECT COALESCE(SUM(micro_p_remaining), 0) INTO v_sb   FROM public.p_lots WHERE state = 'MATURED_STAGE_B';
  SELECT COALESCE(SUM(delta_eur), 0) INTO v_wegx FROM public.welcome_sponsorship_pool;
  -- Movimientos del período (flujo en finanz_event_log)
  SELECT COALESCE(SUM(nominal_eur), 0), COALESCE(SUM(agio_kap_ruecklage_eur), 0),
         COALESCE(SUM(provision_249hgb_eur), 0), COALESCE(SUM(weg_x_liability_eur), 0), COALESCE(SUM(vat_eur), 0)
    INTO v_mov_nom, v_mov_agio, v_mov_prov, v_mov_wegx, v_mov_vat
    FROM public.finanz_event_log
    WHERE (p_from IS NULL OR created_at >= p_from) AND (p_to IS NULL OR created_at <= p_to);
  -- Resumen fiscal anual (256 €, § 22 Nr. 3 EStG): dispositions acumuladas del año en curso
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'user_id', e.user_id, 'coop_member_number', p.coop_member_number,
           'disposiciones_eur_year', e.eur_year, 'limit_eur', v_tax_limit,
           'remaining_eur', GREATEST(0, v_tax_limit - e.eur_year)) ORDER BY e.eur_year DESC), '[]'::jsonb)
    INTO v_tax_rows
    FROM (
      SELECT user_id, SUM(eur_tax_value) AS eur_year
      FROM public.p_ledger_events
      WHERE created_at >= date_trunc('year', NOW())::timestamptz
      GROUP BY user_id
    ) e
    LEFT JOIN public.profiles p ON p.id = e.user_id;
  RETURN jsonb_build_object(
    'ok', true, 'generated_at', NOW(), 'period', jsonb_build_object('from', p_from, 'to', p_to),
    'vat_pct', 0,
    'micro_p_per_p', v_mpp,
    'fondos_propios', jsonb_build_object(
      'geschaeftsguthaben_nominal_eur', v_nom,
      'kapitalruecklage_agio_eur_39a', v_agio,
      'total_fondos_propios_eur', v_nom + v_agio,
      'vat_eur', 0),
    'creditos_tramos_abiertos', jsonb_build_object(
      'nominal_pendiente_eur', v_pend_nom_c / 100.0,
      'agio_pendiente_eur', v_pend_agio_c / 100.0,
      'total_credito_eur', (v_pend_nom_c + v_pend_agio_c) / 100.0),
    'provisiones_249hgb', jsonb_build_object(
      'UNMATURED', jsonb_build_object('micro_p', v_unm, 'eur_equivalent', v_unm::numeric / (v_mpp * 100),
                                      'provision_eur', 0, 'note', 'sin pasivo: aún no maduran'),
      'community_pool_ledger', jsonb_build_object('micro_p', v_pool, 'provision_eur', 0, 'note', 'sin pasivo EUR'),
      'MATURED_STAGE_A', jsonb_build_object('micro_p', v_sa, 'eur_equivalent', v_sa::numeric / (v_mpp * 100),
                                            'provision_eur', v_sa::numeric / (v_mpp * 100), 'provision_pct', 100,
                                            'note', 'provisión de caja 100 %'),
      'PARKED_WEG_B', jsonb_build_object(
        'micro_p_total', v_park_lt + v_park_gt,
        'menor_12_meses', jsonb_build_object('micro_p', v_park_lt, 'eur_equivalent', v_park_lt::numeric / (v_mpp * 100),
                                             'provision_eur', v_park_lt::numeric / (v_mpp * 100)),
        'mayor_12_meses', jsonb_build_object('micro_p', v_park_gt, 'eur_equivalent', v_park_gt::numeric / (v_mpp * 100),
                                             'provision_eur', v_park_gt::numeric / (v_mpp * 100)),
        'criterio', 'stage_a_expires_at <= NOW() + 12 meses'),
      'MATURED_STAGE_B', jsonb_build_object('micro_p', v_sb, 'eur_equivalent', v_sb::numeric / (v_mpp * 100),
                                            'provision_eur', 0, 'note', 'provisión interna de ecosistema, 0 EUR salida de caja'),
      'welcome_sponsorship_pool', jsonb_build_object('pasivo_eur_267bgb', v_wegx, 'provision_eur', v_wegx,
                                                      'provision_pct', 100, 'note', 'pasivo afectado a terceros § 267 BGB')),
    'movimientos_periodo', jsonb_build_object(
      'nominal_eur', v_mov_nom, 'agio_kap_ruecklage_eur', v_mov_agio,
      'provision_249hgb_eur', v_mov_prov, 'weg_x_liability_eur', v_mov_wegx, 'vat_eur', v_mov_vat),
    'resumen_fiscal_anual_256_eur', jsonb_build_object(
      'year', EXTRACT(YEAR FROM NOW())::int, 'limit_eur', v_tax_limit, 'members', v_tax_rows)
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.get_accounting_export_snapshot(timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_accounting_export_snapshot(timestamptz, timestamptz) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 5) FLUJOS MANUALES EXCLUSIVOS DEL CONSEJO (require_admin + GoBD
--    + finanz_event_log + admin_config_audit_log)
-- ------------------------------------------------------------

-- 5.1) Cesión de participaciones § 6 — SOLO registro manual del
--      Consejo tras acuerdo privado. CERO mercado secundario: sin
--      matching, sin precio de compraventa en plataforma.
CREATE OR REPLACE FUNCTION public.admin_transfer_share_credit(
  p_from_user_id uuid, p_to_user_id uuid, p_shares_count int, p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_from record; v_to record;
  v_voll int := 0; v_from_after int := 0; v_to_after int := 0;
  v_doc uuid; v_hash text; v_payload jsonb;
BEGIN
  PERFORM public.require_admin();
  IF p_from_user_id IS NULL OR p_to_user_id IS NULL OR p_from_user_id = p_to_user_id THEN
    RAISE EXCEPTION 'TRANSFER_SEC6_PARTIES_INVALID';
  END IF;
  IF p_shares_count IS NULL OR p_shares_count <= 0 THEN
    RAISE EXCEPTION 'SHARES_COUNT_POSITIVE_REQUIRED';
  END IF;
  SELECT * INTO v_from FROM public.profiles WHERE id = p_from_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TRANSFEROR_NOT_FOUND'; END IF;
  SELECT * INTO v_to FROM public.profiles WHERE id = p_to_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TRANSFEREE_NOT_FOUND'; END IF;
  IF v_from.membership_stage <> 'VERIFIED_MEMBER_15GENG' OR v_from.coop_membership_status <> 'ACTIVE_MEMBER' THEN
    RAISE EXCEPTION 'TRANSFEROR_NOT_VERIFIED_ACTIVE_MEMBER_SEC6';
  END IF;
  IF v_to.membership_stage <> 'VERIFIED_MEMBER_15GENG' OR v_to.coop_membership_status <> 'ACTIVE_MEMBER' THEN
    RAISE EXCEPTION 'TRANSFEREE_NOT_VERIFIED_ACTIVE_MEMBER_SEC6';
  END IF;
  -- cedente con >= p_shares_count participaciones ya pagadas
  SELECT GREATEST(0, COALESCE(SUM(shares_delta), 0))::int INTO v_voll
    FROM public.member_share_register WHERE user_id = p_from_user_id;
  IF v_voll < p_shares_count THEN
    RAISE EXCEPTION 'TRANSFER_SEC6_INSUFFICIENT_PAID_SHARES: % < %', v_voll, p_shares_count;
  END IF;
  -- comprobante GoBD inmutable (sin precio: cero mercado secundario)
  v_payload := jsonb_build_object(
    'doc', 'SHARE_TRANSFER_SEC6', 'from_user_id', p_from_user_id, 'to_user_id', p_to_user_id,
    'shares_count', p_shares_count, 'nominal_eur', 0, 'agio_eur', 0, 'price_eur', NULL,
    'secondary_market', false, 'note', COALESCE(p_note, ''), 'registered_by', auth.uid(), 'registered_at', NOW());
  v_hash := encode(digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');
  INSERT INTO public.gobd_documents (doc_type, user_id, sha256_hash, payload_json)
  VALUES ('SHARE_TRANSFER_SEC6', p_from_user_id, v_hash, v_payload) RETURNING id INTO v_doc;
  -- asientos simétricos (las cuotas pendientes del tramo activo del
  -- cedente quedan INTACTAS § 37 Abs. 5 Satzung: no se toca
  -- tranche_installments aquí)
  INSERT INTO public.member_share_register (user_id, shares_delta, nominal_eur, agio_eur, payment_source, gobd_document_id)
  VALUES (p_from_user_id, -p_shares_count, 0, 0, 'TRANSFER_SEC6', v_doc);
  INSERT INTO public.member_share_register (user_id, shares_delta, nominal_eur, agio_eur, payment_source, gobd_document_id)
  VALUES (p_to_user_id, p_shares_count, 0, 0, 'TRANSFER_SEC6', v_doc);
  INSERT INTO public.finanz_event_log (event_kind, user_id, nominal_eur, agio_kap_ruecklage_eur, vat_eur, related_gobd_document_id, metadata)
  VALUES ('SHARE_TRANSFER_SEC6', p_from_user_id, 0, 0, 0, v_doc,
          jsonb_build_object('to_user_id', p_to_user_id, 'shares_count', p_shares_count,
                             'note', COALESCE(p_note, ''), 'secondary_market', false, 'points_emitted', 0));
  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'share_transfer_sec6', p_from_user_id::text || '->' || p_to_user_id::text, NULL,
          jsonb_build_object('shares_count', p_shares_count, 'note', COALESCE(p_note, ''), 'gobd_document_id', v_doc));
  SELECT GREATEST(0, COALESCE(SUM(shares_delta), 0))::int INTO v_from_after FROM public.member_share_register WHERE user_id = p_from_user_id;
  SELECT GREATEST(0, COALESCE(SUM(shares_delta), 0))::int INTO v_to_after   FROM public.member_share_register WHERE user_id = p_to_user_id;
  RETURN jsonb_build_object(
    'ok', true, 'payment_source', 'TRANSFER_SEC6', 'from_user_id', p_from_user_id, 'to_user_id', p_to_user_id,
    'shares_count', p_shares_count, 'price_eur', NULL, 'secondary_market', false,
    'from_voll_after', v_from_after, 'to_voll_after', v_to_after,
    'gobd_document_id', v_doc, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_transfer_share_credit(uuid, uuid, int, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_transfer_share_credit(uuid, uuid, int, text) TO authenticated, service_role;

-- 5.2) Aviso de baja (§ 37 Abs. 5 Satzung): NOTICE_GIVEN. Si hay
--      tramos activos impagos, el vencimiento debe ser al cierre del
--      ejercicio (>= 1 año).
CREATE OR REPLACE FUNCTION public.admin_register_member_termination(
  p_user_id uuid, p_notice_date date, p_effective_date date, p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_p record; v_has_unpaid boolean := false;
  v_min_effective date; v_doc uuid; v_hash text; v_payload jsonb;
BEGIN
  PERFORM public.require_admin();
  IF p_user_id IS NULL OR p_notice_date IS NULL OR p_effective_date IS NULL THEN
    RAISE EXCEPTION 'USER_NOTICE_EFFECTIVE_REQUIRED';
  END IF;
  IF p_effective_date < p_notice_date THEN
    RAISE EXCEPTION 'EFFECTIVE_BEFORE_NOTICE_DATE';
  END IF;
  SELECT * INTO v_p FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MEMBER_NOT_FOUND'; END IF;
  IF v_p.coop_membership_status NOT IN ('ACTIVE_MEMBER','NOTICE_GIVEN') THEN
    RAISE EXCEPTION 'MEMBERSHIP_STATUS_INVALID_FOR_NOTICE: %', v_p.coop_membership_status;
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM public.participation_tranches pt
    JOIN public.tranche_installments ti ON ti.tranche_id = pt.id
    WHERE pt.user_id = p_user_id AND pt.status <> 'PAID_IN_FULL'
      AND ti.status IN ('PENDING','SCHEDULED','FAILED')
  ) INTO v_has_unpaid;
  IF v_has_unpaid THEN
    -- vencimiento al cierre del ejercicio: >= 1 año desde el aviso
    v_min_effective := GREATEST((p_notice_date + interval '1 year')::date,
                                (date_trunc('year', p_notice_date) + interval '2 years')::date);
    IF p_effective_date < v_min_effective THEN
      RAISE EXCEPTION 'TERMINATION_EFFECTIVE_TOO_EARLY_37_ABS_5: tramos impagos → vencimiento al cierre del ejercicio (mínimo %)', v_min_effective;
    END IF;
  END IF;
  UPDATE public.profiles
  SET coop_membership_status = 'NOTICE_GIVEN',
      coop_notice_date = p_notice_date,
      coop_termination_effective_date = p_effective_date
  WHERE id = p_user_id;
  v_payload := jsonb_build_object(
    'doc', 'MEMBER_TERMINATION_NOTICE_37_ABS_5', 'user_id', p_user_id,
    'notice_date', p_notice_date, 'effective_date', p_effective_date,
    'has_unpaid_open_tranche', v_has_unpaid, 'note', COALESCE(p_note, ''),
    'registered_by', auth.uid(), 'registered_at', NOW());
  v_hash := encode(digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');
  INSERT INTO public.gobd_documents (doc_type, user_id, sha256_hash, payload_json)
  VALUES ('MEMBER_TERMINATION_NOTICE_37_ABS_5', p_user_id, v_hash, v_payload) RETURNING id INTO v_doc;
  INSERT INTO public.finanz_event_log (event_kind, user_id, vat_eur, related_gobd_document_id, metadata)
  VALUES ('MEMBER_TERMINATION_NOTICE_REGISTERED', p_user_id, 0, v_doc,
          jsonb_build_object('notice_date', p_notice_date, 'effective_date', p_effective_date,
                             'has_unpaid_open_tranche', v_has_unpaid, 'points_emitted', 0));
  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'member_termination_notice', p_user_id::text,
          jsonb_build_object('coop_membership_status', v_p.coop_membership_status),
          jsonb_build_object('coop_membership_status', 'NOTICE_GIVEN', 'notice_date', p_notice_date,
                             'effective_date', p_effective_date, 'gobd_document_id', v_doc));
  RETURN jsonb_build_object(
    'ok', true, 'user_id', p_user_id, 'coop_membership_status', 'NOTICE_GIVEN',
    'notice_date', p_notice_date, 'effective_date', p_effective_date,
    'has_unpaid_open_tranche', v_has_unpaid, 'gobd_document_id', v_doc, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_register_member_termination(uuid, date, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_register_member_termination(uuid, date, date, text) TO authenticated, service_role;

-- 5.3) Liquidación por baja con candado del 80 % (§ 37 Abs. 4a
--      Satzung): bloquea si (total_paid - socio) < pico * pct/100.
CREATE OR REPLACE FUNCTION public.admin_settle_member_termination(
  p_user_id uuid, p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_p record;
  v_member_shares int := 0; v_member_nominal numeric(14,2) := 0;
  v_total numeric(14,2) := 0; v_peak numeric(14,2) := 0; v_peak_log numeric(14,2) := 0;
  v_pct numeric := COALESCE(public.get_rule_num('fgo_min_capital_retention_pct'), 80);
  v_doc uuid; v_hash text; v_payload jsonb;
BEGIN
  PERFORM public.require_admin();
  SELECT * INTO v_p FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MEMBER_NOT_FOUND'; END IF;
  IF v_p.coop_membership_status <> 'NOTICE_GIVEN' THEN
    RAISE EXCEPTION 'NOTICE_NOT_GIVEN: ejecute antes admin_register_member_termination';
  END IF;
  -- si quedan cuotas impagas, solo se liquida cuando el vencimiento ya es efectivo
  IF EXISTS (
    SELECT 1 FROM public.participation_tranches pt
    JOIN public.tranche_installments ti ON ti.tranche_id = pt.id
    WHERE pt.user_id = p_user_id AND pt.status <> 'PAID_IN_FULL'
      AND ti.status IN ('PENDING','SCHEDULED','FAILED')
  ) AND (v_p.coop_termination_effective_date IS NULL OR v_p.coop_termination_effective_date > CURRENT_DATE) THEN
    RAISE EXCEPTION 'TERMINATION_NOT_EFFECTIVE_YET_37_ABS_5: quedan cuotas impagas y el vencimiento aun no es efectivo';
  END IF;
  SELECT GREATEST(0, COALESCE(SUM(shares_delta), 0))::int INTO v_member_shares
    FROM public.member_share_register WHERE user_id = p_user_id;
  IF v_member_shares <= 0 THEN RAISE EXCEPTION 'NOTHING_TO_SETTLE'; END IF;
  v_member_nominal := v_member_shares * 0.01;
  -- capital social pagado total actual (nominal 0,01 €/acción, neto de cesiones/bajas)
  SELECT COALESCE(SUM(shares_delta), 0) * 0.01 INTO v_total FROM public.member_share_register;
  -- máximo histórico alcanzado (cumulativo del libro finanz, jamás decreciente)
  SELECT COALESCE(MAX(cum), 0) INTO v_peak_log
    FROM (
      SELECT SUM(nominal_eur) OVER (ORDER BY created_at, id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS cum
      FROM public.finanz_event_log
      WHERE nominal_eur <> 0
    ) w;
  v_peak := GREATEST(v_total, v_peak_log);
  -- CANDADO § 37 Abs. 4a Satzung
  IF (v_total - v_member_nominal) < v_peak * (v_pct / 100.0) THEN
    RAISE EXCEPTION 'MIN_CAPITAL_RETENTION_LOCK_37_ABS_4A: (total % - socio %) < % %% del pico histórico %',
      v_total, v_member_nominal, v_pct, v_peak;
  END IF;
  v_payload := jsonb_build_object(
    'doc', 'MEMBER_TERMINATION_SETTLEMENT_37_ABS_4A', 'user_id', p_user_id,
    'shares_settled', v_member_shares, 'nominal_eur_liquidated', v_member_nominal,
    'total_paid_before_eur', v_total, 'peak_paid_eur', v_peak, 'retention_pct', v_pct,
    'total_paid_after_eur', v_total - v_member_nominal,
    'note', COALESCE(p_note, ''), 'settled_by', auth.uid(), 'settled_at', NOW());
  v_hash := encode(digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');
  INSERT INTO public.gobd_documents (doc_type, user_id, sha256_hash, payload_json)
  VALUES ('MEMBER_TERMINATION_SETTLEMENT_37_ABS_4A', p_user_id, v_hash, v_payload) RETURNING id INTO v_doc;
  -- asiento de liquidación: baja total de las participaciones del socio
  INSERT INTO public.member_share_register (user_id, shares_delta, nominal_eur, agio_eur, payment_source, gobd_document_id)
  VALUES (p_user_id, -v_member_shares, 0, 0, 'TERMINATION_SETTLEMENT', v_doc);
  UPDATE public.profiles
  SET coop_membership_status = 'TERMINATED',
      coop_termination_effective_date = COALESCE(v_p.coop_termination_effective_date, CURRENT_DATE)
  WHERE id = p_user_id;
  INSERT INTO public.finanz_event_log (event_kind, user_id, nominal_eur, agio_kap_ruecklage_eur, vat_eur, related_gobd_document_id, metadata)
  VALUES ('MEMBER_TERMINATION_SETTLED', p_user_id, -v_member_nominal, 0, 0, v_doc,
          jsonb_build_object('shares_settled', v_member_shares, 'peak_paid_eur', v_peak,
                             'retention_pct', v_pct, 'points_emitted', 0));
  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'member_termination_settlement', p_user_id::text,
          jsonb_build_object('coop_membership_status', 'NOTICE_GIVEN'),
          jsonb_build_object('coop_membership_status', 'TERMINATED', 'shares_settled', v_member_shares,
                             'nominal_eur_liquidated', v_member_nominal, 'gobd_document_id', v_doc));
  RETURN jsonb_build_object(
    'ok', true, 'user_id', p_user_id, 'coop_membership_status', 'TERMINATED',
    'shares_settled', v_member_shares, 'nominal_eur_liquidated', v_member_nominal,
    'total_paid_before_eur', v_total, 'peak_paid_eur', v_peak, 'retention_pct', v_pct,
    'total_paid_after_eur', v_total - v_member_nominal, 'gobd_document_id', v_doc, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_settle_member_termination(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_settle_member_termination(uuid, text) TO authenticated, service_role;

-- 5.4) Publicación de cambios FGO con preaviso >= 28 días (§ 10 Abs. 3 FGO)
CREATE OR REPLACE FUNCTION public.admin_publish_fgo_notice(
  p_title text, p_summary text, p_effective_at timestamptz, p_rule_updates jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_doc uuid; v_hash text; v_payload jsonb;
BEGIN
  PERFORM public.require_admin();
  IF p_title IS NULL OR btrim(p_title) = '' THEN RAISE EXCEPTION 'TITLE_REQUIRED'; END IF;
  -- § 10 Abs. 3 FGO: preaviso de 4 semanas antes de la entrada en vigor
  IF p_effective_at IS NULL OR p_effective_at < NOW() + INTERVAL '28 days' THEN
    RAISE EXCEPTION 'FGO_NOTICE_MIN_28_DAYS_10_ABS_3_FGO: p_effective_at debe ser >= NOW() + INTERVAL ''28 days''';
  END IF;
  v_payload := jsonb_build_object(
    'doc', 'FGO_CHANGE_NOTICE', 'title', btrim(p_title), 'summary', COALESCE(p_summary, ''),
    'effective_at', p_effective_at, 'rule_updates', COALESCE(p_rule_updates, '{}'::jsonb),
    'published_by', auth.uid(), 'published_at', NOW());
  v_hash := encode(digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');
  INSERT INTO public.gobd_documents (doc_type, user_id, sha256_hash, payload_json)
  VALUES ('FGO_CHANGE_NOTICE', auth.uid(), v_hash, v_payload) RETURNING id INTO v_doc;
  INSERT INTO public.finanz_event_log (event_kind, user_id, vat_eur, related_gobd_document_id, metadata)
  VALUES ('FGO_CHANGE_NOTICE_PUBLISHED', auth.uid(), 0, v_doc,
          jsonb_build_object('title', btrim(p_title), 'effective_at', p_effective_at,
                             'rule_updates', COALESCE(p_rule_updates, '{}'::jsonb), 'points_emitted', 0));
  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'fgo_change_notice', v_doc::text, NULL,
          jsonb_build_object('title', btrim(p_title), 'summary', COALESCE(p_summary, ''),
                             'effective_at', p_effective_at, 'rule_updates', COALESCE(p_rule_updates, '{}'::jsonb)));
  RETURN jsonb_build_object(
    'ok', true, 'doc_type', 'FGO_CHANGE_NOTICE', 'gobd_document_id', v_doc,
    'title', btrim(p_title), 'effective_at', p_effective_at,
    'days_until_effective', GREATEST(0, CEIL(EXTRACT(EPOCH FROM (p_effective_at - NOW())) / 86400))::int,
    'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_publish_fgo_notice(text, text, timestamptz, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_publish_fgo_notice(text, text, timestamptz, jsonb) TO authenticated, service_role;
