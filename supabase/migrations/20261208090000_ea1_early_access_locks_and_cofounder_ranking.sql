-- ============================================================
-- 20261208090000_ea1_early_access_locks_and_cofounder_ranking.sql
-- FASE EA1 (sobre feat/fgo-restructure) — Early Access, ADITIVA:
--   1) Claves configurables en system_rules_config:
--      phase_mode, section_locks, terra_utopia_donate_url,
--      early_access_roadmap (ON CONFLICT DO NOTHING).
--   2) Guardia real anti-cobros internal_assert_production_payments()
--      inyectada al PRINCIPIO de los 6 RPCs monetarios (el resto del
--      cuerpo queda 100 % intacto): create_participation_tranche,
--      settle_mandatory_first_share, request_stage_a_cashout,
--      convert_weg_b_to_shares, amortize_tranche_weg_a,
--      purchase_trueque_item. Ninguna tabla/RPC de Tramos, Agio,
--      Cartera o Trueque se toca ni se borra.
--   3) cofounder_waitlist (RGPD) + columnas acquisition_source y
--      gdpr_eg_transfer_consented_at en profiles.
--   4) RPCs: upsert_cofounder_waitlist (consentimiento obligatorio,
--      0 P / 0 EUR), get_early_access_cofounder_ranking (solo nickname,
--      nunca email ni nombre legal) y admin_list_cofounder_waitlist
--      (solo is_admin(), exportación CSV).
--
-- Reglas: idempotente (IF NOT EXISTS / OR REPLACE / guards DO $$ /
-- ON CONFLICT DO NOTHING), sin BOM, sin BEGIN/COMMIT (el runner de
-- Supabase envuelve la migración), CERO DROP TABLE y CERO DROP COLUMN.
-- Toda SECURITY DEFINER usa SET search_path = public y valida
-- auth.uid() o is_admin()/require_admin().
-- ============================================================

-- ------------------------------------------------------------
-- 1) system_rules_config: nueva categoría permitida 'early_access'
--    (mismo patrón no destructivo de phase10/r1: DROP CONSTRAINT
--    IF EXISTS + ADD CONSTRAINT; nunca DROP TABLE/COLUMN)
-- ------------------------------------------------------------
ALTER TABLE public.system_rules_config DROP CONSTRAINT IF EXISTS system_rules_config_category_check;
ALTER TABLE public.system_rules_config ADD CONSTRAINT system_rules_config_category_check
  CHECK (category IN ('economy','day1','myzel','anastomose','lifo_legal','sybil_entropy','ui_visibility','fgo','early_access'));

-- ------------------------------------------------------------
-- 2) CLAVES EA1 en system_rules_config (ON CONFLICT DO NOTHING:
--    respeta ediciones futuras del Admin; editables vía
--    admin_update_system_rule desde /admin)
-- ------------------------------------------------------------
INSERT INTO public.system_rules_config (rule_key, category, numeric_value, json_value, label_es, label_de, description_es, description_de) VALUES
  ('phase_mode', 'early_access', NULL, '"early_access"'::jsonb,
   'Modo de fase (early_access / production)', 'Phasenmodus (early_access / production)',
   'En early_access todos los cobros están desactivados en la base de datos (guardia real en los RPCs monetarios). En production se habilita la operativa de la cooperativa eG.',
   'Im Modus early_access sind alle Zahlungen in der Datenbank deaktiviert (echte Sperre in den Zahlungs-RPCs). In production wird der Genossenschaftsbetrieb freigeschaltet.'),
  ('section_locks', 'early_access', NULL,
   '{"tranches": true, "trueque": true, "governance": true, "serendipity": true, "field_pioneer": true, "wallet_monetary": true}'::jsonb,
   'Candados dinámicos por sección', 'Dynamische Sperren pro Sektion',
   'true = sección bloqueada (candado visible). Editable en vivo desde /admin; sin relación con datos existentes.',
   'true = Sektion gesperrt (Schloss sichtbar). Live editierbar unter /admin; ohne Bezug zu bestehenden Daten.'),
  ('terra_utopia_donate_url', 'early_access', NULL, '"https://terrautopia.org"'::jsonb,
   'Enlace de apoyo externo terra utopia', 'Externer Unterstützungslink terra utopia',
   'Enlace informativo editable desde /admin. Sin relación alguna con Puntos o XP.',
   'Informationslink, editierbar unter /admin. Keinerlei Bezug zu Punkten oder XP.'),
  ('early_access_roadmap', 'early_access', NULL,
   '{"target_cofounders": 30, "min_cofounders": 20, "target_hectares": 10, "secured_hectares": 0, "stage": 1}'::jsonb,
   'Roadmap Early Access (primer terreno + eG)', 'Early-Access-Roadmap (erstes Grundstück + eG)',
   'Avance hacia el primer terreno y la constitución de la eG: cofundadores objetivo/mínimo y hectáreas aseguradas/objetivo.',
   'Fortschritt zum ersten Grundstück und zur eG-Gründung: Ziel-/Mindest-Mitbegründer und gesicherte/Ziel-Hektar.')
ON CONFLICT (rule_key) DO NOTHING;

-- ------------------------------------------------------------
-- 3) GUARDIA REAL ANTI-COBROS — internal_assert_production_payments()
--    Lee phase_mode desde system_rules_config y lanza
--    EARLY_ACCESS_PAYMENTS_DISABLED si la fase es 'early_access'.
--    Server-only (service_role); las funciones SECURITY DEFINER
--    la ejecutan como owner.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.internal_assert_production_payments()
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_mode text;
BEGIN
  SELECT COALESCE(public.get_rule_json('phase_mode') #>> '{}', 'early_access') INTO v_mode;
  IF v_mode = 'early_access' THEN
    RAISE EXCEPTION 'EARLY_ACCESS_PAYMENTS_DISABLED';
  END IF;
END $fn$;
REVOKE EXECUTE ON FUNCTION public.internal_assert_production_payments() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_assert_production_payments() TO service_role;

-- ------------------------------------------------------------
-- 4) profiles: columnas RGPD / origen (ADD COLUMN IF NOT EXISTS)
-- ------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS acquisition_source text,
  ADD COLUMN IF NOT EXISTS gdpr_eg_transfer_consented_at timestamptz;

-- ------------------------------------------------------------
-- 5) cofounder_waitlist — lista de espera de cofundadores (RGPD).
--    Sin campos de pago ni compromisos vinculantes. El usuario
--    autenticado solo lee/inserta/actualiza su propia fila;
--    is_admin() lee todas. Consentimiento de transferencia a la
--    eG obligatorio (CHECK = true).
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cofounder_waitlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid UNIQUE NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  full_name text NOT NULL,
  email text NOT NULL,
  notes text,
  gdpr_transfer_consent boolean NOT NULL CHECK (gdpr_transfer_consent = true),
  gdpr_consented_at timestamptz NOT NULL DEFAULT now(),
  acquisition_source text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cofounder_waitlist_user ON public.cofounder_waitlist (user_id);

ALTER TABLE public.cofounder_waitlist ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cofounder_waitlist FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.cofounder_waitlist TO authenticated;
GRANT ALL ON public.cofounder_waitlist TO service_role;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='cofounder_waitlist' AND policyname='cofounder_waitlist_select_own_or_admin') THEN
    EXECUTE 'CREATE POLICY "cofounder_waitlist_select_own_or_admin" ON public.cofounder_waitlist FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin())';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='cofounder_waitlist' AND policyname='cofounder_waitlist_insert_own') THEN
    EXECUTE 'CREATE POLICY "cofounder_waitlist_insert_own" ON public.cofounder_waitlist FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid())';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='cofounder_waitlist' AND policyname='cofounder_waitlist_update_own') THEN
    EXECUTE 'CREATE POLICY "cofounder_waitlist_update_own" ON public.cofounder_waitlist FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid())';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='cofounder_waitlist' AND policyname='cofounder_waitlist_admin_all') THEN
    EXECUTE 'CREATE POLICY "cofounder_waitlist_admin_all" ON public.cofounder_waitlist FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin())';
  END IF;
END $$;

-- Realtime para la tabla en vivo del panel admin (guarded)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables pt
    WHERE pt.pubname = 'supabase_realtime' AND pt.schemaname = 'public' AND pt.tablename = 'cofounder_waitlist'
  ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.cofounder_waitlist';
  END IF;
END $$;

-- ------------------------------------------------------------
-- 6) Helpers internos de ranking pionero (solo tablas FGO activas:
--    profiles.xp, user_quest_responses, p_lots no expirados,
--    cofounder_waitlist). NUNCA exponen email ni nombre legal.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.internal_pioneer_ranking_rows()
RETURNS TABLE (
  user_id uuid,
  nickname text,
  missions_completed int,
  total_xp int,
  total_p_micro bigint,
  is_cofounder_candidate boolean,
  created_at timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
  RETURN QUERY
  SELECT
    p.id,
    COALESCE(NULLIF(btrim(COALESCE(p.nickname, '')), ''), 'Pionero') AS nickname,
    (SELECT COUNT(DISTINCT r.mission_id)
       FROM public.user_quest_responses r
      WHERE r.user_id = p.id AND r.review_status IN ('auto_approved', 'approved'))::int AS missions_completed,
    COALESCE(p.xp, 0)::int AS total_xp,
    (SELECT COALESCE(SUM(l.micro_p_remaining), 0)
       FROM public.p_lots l
      WHERE l.user_id = p.id
        AND (l.stage_a_expires_at IS NULL OR l.stage_a_expires_at > NOW()))::bigint AS total_p_micro,
    EXISTS (SELECT 1 FROM public.cofounder_waitlist c WHERE c.user_id = p.id) AS is_cofounder_candidate,
    p.created_at
  FROM public.profiles p;
END $fn$;
REVOKE EXECUTE ON FUNCTION public.internal_pioneer_ranking_rows() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_pioneer_ranking_rows() TO service_role;

CREATE OR REPLACE FUNCTION public.internal_pioneer_ranked()
RETURNS TABLE (
  pioneer_rank bigint,
  user_id uuid,
  nickname text,
  missions_completed int,
  total_xp int,
  total_p_micro bigint,
  is_cofounder_candidate boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
  RETURN QUERY
  SELECT
    row_number() OVER (
      ORDER BY b.missions_completed DESC, b.total_xp DESC, b.total_p_micro DESC, b.created_at ASC
    )::bigint AS pioneer_rank,
    b.user_id,
    b.nickname,
    b.missions_completed,
    b.total_xp,
    b.total_p_micro,
    b.is_cofounder_candidate
  FROM public.internal_pioneer_ranking_rows() b;
END $fn$;
REVOKE EXECUTE ON FUNCTION public.internal_pioneer_ranked() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_pioneer_ranked() TO service_role;

-- ------------------------------------------------------------
-- 7) upsert_cofounder_waitlist — exige auth.uid() y consentement
--    RGPD de transferencia a la eG (p_gdpr_consent = true).
--    Emite 0 P y 0 EUR (registro sin pagos ni compromisos).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.upsert_cofounder_waitlist(
  p_full_name text,
  p_email text,
  p_notes text DEFAULT NULL,
  p_gdpr_consent boolean DEFAULT false,
  p_acquisition_source text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  IF p_gdpr_consent IS NOT TRUE THEN
    RAISE EXCEPTION 'GDPR_TRANSFER_CONSENT_REQUIRED';
  END IF;
  IF NULLIF(btrim(COALESCE(p_full_name, '')), '') IS NULL THEN
    RAISE EXCEPTION 'FULL_NAME_REQUIRED';
  END IF;
  IF p_email IS NULL OR btrim(p_email) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'EMAIL_INVALID';
  END IF;

  INSERT INTO public.cofounder_waitlist
    (user_id, full_name, email, notes, gdpr_transfer_consent, gdpr_consented_at, acquisition_source, created_at, updated_at)
  VALUES
    (v_uid, btrim(p_full_name), lower(btrim(p_email)), p_notes, true, NOW(), p_acquisition_source, NOW(), NOW())
  ON CONFLICT (user_id) DO UPDATE SET
    full_name = EXCLUDED.full_name,
    email = EXCLUDED.email,
    notes = EXCLUDED.notes,
    gdpr_transfer_consent = true,
    gdpr_consented_at = NOW(),
    acquisition_source = COALESCE(EXCLUDED.acquisition_source, public.cofounder_waitlist.acquisition_source),
    updated_at = NOW();

  UPDATE public.profiles
  SET gdpr_eg_transfer_consented_at = NOW(),
      acquisition_source = COALESCE(p_acquisition_source, public.profiles.acquisition_source),
      updated_at = NOW()
  WHERE id = v_uid;

  RETURN jsonb_build_object(
    'ok', true,
    'user_id', v_uid,
    'gdpr_transfer_consent', true,
    'points_emitted', 0,
    'eur', 0
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.upsert_cofounder_waitlist(text, text, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_cofounder_waitlist(text, text, text, boolean, text) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 8) get_early_access_cofounder_ranking — ranking público para
--    usuarios autenticados. PRIVACIDAD ESTRICTA: solo rank,
--    nickname (nunca email ni nombre legal), métricas y flags.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_early_access_cofounder_ranking(p_limit int DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  v_limit int := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  v_rows jsonb;
  v_total_candidates int := 0;
  v_my_rank bigint;
  v_my_entry jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'rank', x.pioneer_rank,
           'nickname', x.nickname,
           'missions_completed', x.missions_completed,
           'total_xp', x.total_xp,
           'total_points', (x.total_p_micro / v_mpp),
           'is_cofounder_candidate', x.is_cofounder_candidate,
           'is_current_user', (x.user_id = v_uid)
         ) ORDER BY x.pioneer_rank), '[]'::jsonb)
  INTO v_rows
  FROM (SELECT * FROM public.internal_pioneer_ranked() ORDER BY pioneer_rank LIMIT v_limit) x;

  SELECT COUNT(*) INTO v_total_candidates FROM public.cofounder_waitlist;

  SELECT x.pioneer_rank INTO v_my_rank
  FROM public.internal_pioneer_ranked() x
  WHERE x.user_id = v_uid;

  SELECT jsonb_build_object(
           'rank', x.pioneer_rank,
           'nickname', x.nickname,
           'missions_completed', x.missions_completed,
           'total_xp', x.total_xp,
           'total_points', (x.total_p_micro / v_mpp),
           'is_cofounder_candidate', x.is_cofounder_candidate,
           'is_current_user', true
         ) INTO v_my_entry
  FROM public.internal_pioneer_ranked() x
  WHERE x.user_id = v_uid;

  RETURN jsonb_build_object(
    'ok', true,
    'ranking', COALESCE(v_rows, '[]'::jsonb),
    'summary', jsonb_build_object(
      'total_candidates', v_total_candidates,
      'my_rank', v_my_rank,
      'my_entry', v_my_entry,
      'limit', v_limit
    )
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.get_early_access_cofounder_ranking(int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_early_access_cofounder_ranking(int) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 9) admin_list_cofounder_waitlist — solo is_admin(); lista
--    completa con nombre, email, fecha de consentimiento RGPD,
--    origen, misiones, XP, Puntos y posición en el ranking
--    (para exportación CSV desde /admin).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_list_cofounder_waitlist()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  v_rows jsonb;
BEGIN
  PERFORM public.require_admin();

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'user_id', c.user_id,
           'full_name', c.full_name,
           'email', c.email,
           'notes', c.notes,
           'gdpr_consented_at', c.gdpr_consented_at,
           'acquisition_source', COALESCE(c.acquisition_source, p.acquisition_source),
           'created_at', c.created_at,
           'missions_completed', COALESCE(x.missions_completed, 0),
           'total_xp', COALESCE(x.total_xp, 0),
           'total_points', COALESCE(x.total_p_micro, 0) / v_mpp,
           'rank', x.pioneer_rank
         ) ORDER BY x.pioneer_rank ASC NULLS LAST), '[]'::jsonb)
  INTO v_rows
  FROM public.cofounder_waitlist c
  JOIN public.profiles p ON p.id = c.user_id
  LEFT JOIN public.internal_pioneer_ranked() x ON x.user_id = c.user_id;

  RETURN jsonb_build_object(
    'ok', true,
    'count', COALESCE(jsonb_array_length(v_rows), 0),
    'candidates', COALESCE(v_rows, '[]'::jsonb)
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_list_cofounder_waitlist() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_cofounder_waitlist() TO authenticated, service_role;

-- ============================================================
-- 10) GUARDA ANTI-COBROS INYECTADA — redefinición de los 6 RPCs
--     monetarios con la MISMA firma y el cuerpo 100 % intacto,
--     más `PERFORM public.internal_assert_production_payments();`
--     como primera sentencia del BEGIN. En early_access todos
--     lanzan EARLY_ACCESS_PAYMENTS_DISABLED antes de tocar nada.
--     Permanecen activos en Early Access: registro, mycelium_edges,
--     misiones, check-in, XP, unlock-slots y purchase_digital_shop_item.
-- ============================================================

-- 10.1) settle_mandatory_first_share (cuerpo intacto desde S1)
CREATE OR REPLACE FUNCTION public.settle_mandatory_first_share(p_payment_source text, p_gobd_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_stage text; v_src text; v_cfg record;
  v_entry numeric(12,6) := 0; v_pool numeric(12,4) := 0;
  v_doc uuid; v_hash text; v_payload jsonb;
BEGIN
  PERFORM public.internal_assert_production_payments();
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

-- 10.2) create_participation_tranche (cuerpo intacto desde S1)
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
  PERFORM public.internal_assert_production_payments();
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
  v_hash := encode(extensions.digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');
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

-- 10.3) request_stage_a_cashout (cuerpo intacto desde R3)
CREATE OR REPLACE FUNCTION public.request_stage_a_cashout(p_micro_p bigint, p_iban_last4 text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_stage text; v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  v_min_eur numeric(12,4) := COALESCE(public.get_rule_num('fgo_min_cashout_eur'), 25);
  v_eur numeric(12,6); v_needed bigint := p_micro_p; v_taken bigint; v_total bigint := 0; r record;
BEGIN
  PERFORM public.internal_assert_production_payments();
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

-- 10.4) convert_weg_b_to_shares (cuerpo intacto desde S1)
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
  PERFORM public.internal_assert_production_payments();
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
  v_hash := encode(extensions.digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');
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

-- 10.5) amortize_tranche_weg_a (cuerpo intacto desde S1)
CREATE OR REPLACE FUNCTION public.amortize_tranche_weg_a(p_tranche_id uuid, p_micro_p bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_t record; v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
  v_avail_cents int := 0; v_pay_cents int := 0; v_needed bigint; v_taken bigint; v_used bigint := 0;
  r record; i record; v_paid_ids uuid[] := '{}'; v_nom_c int := 0; v_agio_c int := 0; v_cnt int := 0;
  v_doc uuid; v_hash text; v_payload jsonb;
BEGIN
  PERFORM public.internal_assert_production_payments();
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
  v_hash := encode(extensions.digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');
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

-- 10.6) purchase_trueque_item (cuerpo intacto desde C7)
CREATE OR REPLACE FUNCTION public.purchase_trueque_item(p_product_id uuid, p_quantity int DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_prod record; v_stage text; v_wax text;
  v_qty int; v_base_points int; v_bonus_pct numeric := 0; v_points int;
  v_base_micro bigint; v_disc_micro bigint; v_bills int; v_key text;
  v_mpp bigint := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
BEGIN
  PERFORM public.internal_assert_production_payments();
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
