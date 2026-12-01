-- ============================================================
-- 20261201010000_r1_fgo_foundation.sql
-- FASE R1 — Esqueleto ADITIVO del modelo FGO (especificación nueva):
--   socios/participaciones/agio (§ 16 Abs. 2h GenG), Ledger P de
--   4 estados (1 P = 1.000 Micro-P) + dos cajas separadas,
--   micelio P2P simétrico, unlock-slots, tienda digital y archivo GoBD.
--   Todo con flags en OFF: la UI y el comportamiento actual NO cambian.
--
-- Reglas: idempotente (IF NOT EXISTS / OR REPLACE / guards DO $$),
-- sin BOM, sin BEGIN/COMMIT (el runner de Supabase envuelve la migración),
-- CERO DROP TABLE. Intocables: resolve_qr_code, APP_URL www.reforest.al,
-- generate-wallet-pass y las rutas raíz QR.
-- ============================================================

-- ------------------------------------------------------------
-- 0) HIGIENE DE SEGURIDAD — backups de migración sin RLS
--    (si existen: RLS ON + revoke a PUBLIC/anon/authenticated.
--     service_role conserva acceso; postgres owner bypassa RLS)
-- ------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = '_migration_04_function_backup') THEN
    EXECUTE 'ALTER TABLE public._migration_04_function_backup ENABLE ROW LEVEL SECURITY';
    EXECUTE 'REVOKE ALL ON public._migration_04_function_backup FROM PUBLIC, anon, authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = '_migration_06_function_backup') THEN
    EXECUTE 'ALTER TABLE public._migration_06_function_backup ENABLE ROW LEVEL SECURITY';
    EXECUTE 'REVOKE ALL ON public._migration_06_function_backup FROM PUBLIC, anon, authenticated';
  END IF;
END $$;

-- ------------------------------------------------------------
-- 1) SOCIOS, PARTICIPACIONES Y AGIO (§ 16 Abs. 2h GenG / FGO §§ 2-4)
-- ------------------------------------------------------------

-- 1.1) Libro de participaciones — inmutable por diseño (solo service_role;
--      COMMUNITY_POOL queda EXCLUIDO del CHECK: § 22 Abs. 5 GenG prohíbe
--      pagar el 1.er aporte con la caja comunitaria)
CREATE TABLE IF NOT EXISTS public.member_share_register (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  shares_delta int NOT NULL CHECK (shares_delta <> 0),
  nominal_eur numeric(12,2) NOT NULL DEFAULT 0 CHECK (nominal_eur >= 0),
  agio_eur numeric(12,2) NOT NULL DEFAULT 0 CHECK (agio_eur >= 0),
  payment_source text NOT NULL CHECK (payment_source IN ('SELF_PAYMENT','WELCOME_SPONSORSHIP_POOL','WEG_B_CONVERSION','TRANSFER_SEC6')),
  gobd_document_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 1.2) Historial de Agio (4-6 decimales, valid_from, entry_agio separado,
--      descuento Aktiven-Agio 5-10 % para Weg B)
CREATE TABLE IF NOT EXISTS public.agio_config_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agio_per_share_eur numeric(12,6) NOT NULL CHECK (agio_per_share_eur >= 0),
  entry_agio_eur numeric(12,6) NOT NULL DEFAULT 0 CHECK (entry_agio_eur >= 0),
  aktiven_agio_discount_pct numeric(5,2) NOT NULL DEFAULT 10 CHECK (aktiven_agio_discount_pct BETWEEN 5 AND 10),
  open_tranche_months int[] NOT NULL DEFAULT '{1,3,6}',
  valid_from timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);

-- 1.3) Tramos de participación (1/3/6/12/24/30 meses, 0 % IVA, sin auto-renewal)
--      § 15b Abs. 2 GenG: máx. 1 tramo abierto (no PAID_IN_FULL) por socio
CREATE TABLE IF NOT EXISTS public.participation_tranches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SUBSCRIBED_PENDING_PAYMENT','ACTIVE','PAUSED','IN_DEFAULT','PAID_IN_FULL')),
  duration_months int NOT NULL CHECK (duration_months IN (1,3,6,12,24,30)),
  shares_count int NOT NULL CHECK (shares_count > 0),
  locked_agio_per_share numeric(12,6) NOT NULL DEFAULT 0 CHECK (locked_agio_per_share >= 0),
  pauses_used int NOT NULL DEFAULT 0 CHECK (pauses_used >= 0),
  consecutive_pauses int NOT NULL DEFAULT 0 CHECK (consecutive_pauses >= 0),
  regular_paid_since_pause int NOT NULL DEFAULT 0 CHECK (regular_paid_since_pause >= 0),
  stripe_setup_intent_id text,
  stripe_payment_method_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_open_tranche_per_user
  ON public.participation_tranches (user_id)
  WHERE status <> 'PAID_IN_FULL';

-- 1.4) Plan de cuotas del tramo (nominal 0,01 €/cuota vs Agio separado § 39a)
CREATE TABLE IF NOT EXISTS public.tranche_installments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tranche_id uuid NOT NULL REFERENCES public.participation_tranches(id) ON DELETE CASCADE,
  installment_no int NOT NULL CHECK (installment_no > 0),
  due_date date NOT NULL,
  amount_total_cents int NOT NULL CHECK (amount_total_cents >= 0),
  nominal_cents int NOT NULL CHECK (nominal_cents >= 0),
  agio_cents int NOT NULL CHECK (agio_cents >= 0),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SCHEDULED','PAID','FAILED','SKIPPED_PAUSE','CANCELLED')),
  stripe_payment_intent_id text,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tranche_id, installment_no)
);
CREATE INDEX IF NOT EXISTS idx_tranche_installments_due ON public.tranche_installments (tranche_id, due_date);

-- ------------------------------------------------------------
-- 2) LEDGER P DE 4 ESTADOS (1 P = 1.000 Micro-P, BIGINT) + DOS CAJAS
--    UNMATURED (LIFO 30d) → MATURED_STAGE_A (FIFO 12m, retiro ≥ 25 €)
--    → PARKED_WEG_B (stage_a_expires_at sigue corriendo)
--    → MATURED_STAGE_B (FIFO, sin caducidad, sin retiro ni Weg X)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.p_lots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  micro_p_initial bigint NOT NULL CHECK (micro_p_initial > 0),
  micro_p_remaining bigint NOT NULL CHECK (micro_p_remaining >= 0 AND micro_p_remaining <= micro_p_initial),
  state text NOT NULL DEFAULT 'UNMATURED' CHECK (state IN ('UNMATURED','MATURED_STAGE_A','PARKED_WEG_B','MATURED_STAGE_B')),
  mission_verified boolean NOT NULL DEFAULT false,
  earned_at timestamptz NOT NULL DEFAULT now(),
  matures_at timestamptz NOT NULL DEFAULT now() + interval '30 days',
  stage_a_expires_at timestamptz,
  stage_b_notified_at timestamptz,
  source_type text NOT NULL,
  source_ref uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_p_lots_user ON public.p_lots (user_id);
CREATE INDEX IF NOT EXISTS idx_p_lots_state ON public.p_lots (state);
CREATE INDEX IF NOT EXISTS idx_p_lots_unmatured ON public.p_lots (matures_at) WHERE state = 'UNMATURED';
CREATE INDEX IF NOT EXISTS idx_p_lots_stage_a_exp ON public.p_lots (stage_a_expires_at) WHERE state IN ('MATURED_STAGE_A','PARKED_WEG_B');

-- 2.2) Eventos append-only del ledger P
CREATE TABLE IF NOT EXISTS public.p_ledger_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  lot_id uuid REFERENCES public.p_lots(id) ON DELETE SET NULL,
  delta_micro_p bigint NOT NULL CHECK (delta_micro_p <> 0),
  from_state text CHECK (from_state IS NULL OR from_state IN ('UNMATURED','MATURED_STAGE_A','PARKED_WEG_B','MATURED_STAGE_B')),
  to_state text NOT NULL CHECK (to_state IN ('UNMATURED','MATURED_STAGE_A','PARKED_WEG_B','MATURED_STAGE_B')),
  event_type text NOT NULL,
  eur_tax_value numeric(12,4) NOT NULL DEFAULT 0,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_p_ledger_events_user ON public.p_ledger_events (user_id);
CREATE INDEX IF NOT EXISTS idx_p_ledger_events_lot ON public.p_ledger_events (lot_id);
CREATE INDEX IF NOT EXISTS idx_p_ledger_events_created ON public.p_ledger_events (created_at);

-- 2.3) CAJA 1 — community_pool_ledger (restos 50/50 ≥ 3,125 %; solo
--      Start-P/eventos; bloqueo duro contra el 1.er aporte § 22 Abs. 5 GenG)
CREATE TABLE IF NOT EXISTS public.community_pool_ledger (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  delta_micro_p bigint NOT NULL CHECK (delta_micro_p <> 0),
  reason text NOT NULL CHECK (reason IN ('MYZEL_STRUCTURAL_REST','EMPTY_OR_LOCKED_DEGREE','PERMEABILITY_REDUCTION','ROUNDING_DUST','START_P_GRANT','COMMUNITY_BONUS_EVENT')),
  ref_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2.4) CAJA 2 — welcome_sponsorship_pool (Weg X anónimo § 267 BGB;
--      SIN columna de destinatario elegido: cero P2P / cero ZAG)
CREATE TABLE IF NOT EXISTS public.welcome_sponsorship_pool (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  delta_eur numeric(12,4) NOT NULL CHECK (delta_eur <> 0),
  direction text NOT NULL CHECK (direction IN ('WEG_X_INFLOW','MANDATORY_SHARE_SETTLEMENT_267BGB')),
  donor_or_newcomer_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  gobd_document_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------
-- 3) MICELIO P2P SIMÉTRICO (no dirigido, user_low < user_high,
--    INVITE y PEER_REQUEST equivalentes)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mycelium_edges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_low_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  user_high_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  origin text NOT NULL CHECK (origin IN ('INVITE','PEER_REQUEST')),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACTIVE')),
  created_at timestamptz NOT NULL DEFAULT now(),
  activated_at timestamptz,
  CHECK (user_low_id < user_high_id),
  UNIQUE (user_low_id, user_high_id)
);
CREATE INDEX IF NOT EXISTS idx_mycelium_edges_low ON public.mycelium_edges (user_low_id);
CREATE INDEX IF NOT EXISTS idx_mycelium_edges_high ON public.mycelium_edges (user_high_id);
CREATE INDEX IF NOT EXISTS idx_mycelium_edges_status ON public.mycelium_edges (status) WHERE status = 'ACTIVE';

-- ------------------------------------------------------------
-- 4) UNLOCK-SLOTS (1-4 paralelos, EMPTY→ACTIVE→READY_TO_CLAIM→COMPLETED,
--    Bestandsschutz permanente en user_completed_unlocks)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.unlock_nodes_catalog (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  title_es text,
  title_de text,
  description_es text,
  description_de text,
  xp_reward int NOT NULL DEFAULT 0 CHECK (xp_reward >= 0),
  min_level int NOT NULL DEFAULT 1 CHECK (min_level >= 1),
  duration_hours int CHECK (duration_hours IS NULL OR duration_hours > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.user_unlock_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  slot_index int NOT NULL CHECK (slot_index BETWEEN 1 AND 4),
  node_id uuid REFERENCES public.unlock_nodes_catalog(id) ON DELETE SET NULL,
  state text NOT NULL DEFAULT 'EMPTY' CHECK (state IN ('EMPTY','ACTIVE','READY_TO_CLAIM','COMPLETED')),
  mode text NOT NULL DEFAULT 'PARALLEL' CHECK (mode IN ('PARALLEL','SEQUENTIAL')),
  tasks_done boolean NOT NULL DEFAULT false,
  maturing_ends_at timestamptz,
  started_at timestamptz,
  claimed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, slot_index)
);

CREATE TABLE IF NOT EXISTS public.user_completed_unlocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  node_id uuid NOT NULL REFERENCES public.unlock_nodes_catalog(id) ON DELETE CASCADE,
  completed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, node_id)
);

-- ------------------------------------------------------------
-- 5) TIENDA DIGITAL (desbloqueo misiones, XP-boosts, aceleradores,
--    cosméticos) — F_eff = min(cap, Stufe + Synergie + Shop), solo XP
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.digital_shop_catalog (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('MISSION_UNLOCK','XP_BOOST','SLOT_ACCELERATOR','COSMETIC')),
  title_es text,
  title_de text,
  description_es text,
  description_de text,
  price_micro_p bigint NOT NULL CHECK (price_micro_p > 0),
  boost_add numeric(4,2) CHECK (boost_add IS NULL OR boost_add > 0),
  duration_hours int CHECK (duration_hours IS NULL OR duration_hours > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.user_active_xp_boosts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  shop_item_id uuid NOT NULL REFERENCES public.digital_shop_catalog(id) ON DELETE CASCADE,
  boost_add numeric(4,2) NOT NULL CHECK (boost_add > 0),
  starts_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > starts_at)
);
CREATE INDEX IF NOT EXISTS idx_user_xp_boosts_active ON public.user_active_xp_boosts (user_id, expires_at);

-- ------------------------------------------------------------
-- 6) ARCHIVO GoBD (§ 15b GenG) + Finanz-Event-Log (§ 39a, § 22 Nr. 3 EStG)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.gobd_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_type text NOT NULL,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  sha256_hash text NOT NULL,
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  pdf_storage_path text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Inmutabilidad GoBD: trigger que bloquea UPDATE y DELETE
CREATE OR REPLACE FUNCTION public.gobd_documents_block_mutation()
RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  RAISE EXCEPTION 'GOBD_IMMUTABLE: gobd_documents no admite UPDATE ni DELETE (§ 15b GenG)';
END $fn$;
REVOKE ALL ON FUNCTION public.gobd_documents_block_mutation() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gobd_documents_block_mutation() TO service_role;

DROP TRIGGER IF EXISTS trg_gobd_documents_immutable ON public.gobd_documents;
CREATE TRIGGER trg_gobd_documents_immutable
  BEFORE UPDATE OR DELETE ON public.gobd_documents
  FOR EACH ROW EXECUTE FUNCTION public.gobd_documents_block_mutation();

-- Finanz-Event-Log: nominal 0,01 € vs Agio § 39a separados
CREATE TABLE IF NOT EXISTS public.finanz_event_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_kind text NOT NULL,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  tranche_id uuid REFERENCES public.participation_tranches(id) ON DELETE SET NULL,
  nominal_eur numeric(12,4) NOT NULL DEFAULT 0,
  agio_kap_ruecklage_eur numeric(12,4) NOT NULL DEFAULT 0,
  provision_249hgb_eur numeric(12,4) NOT NULL DEFAULT 0,
  weg_x_liability_eur numeric(12,4) NOT NULL DEFAULT 0,
  vat_eur numeric(12,4) NOT NULL DEFAULT 0,
  related_gobd_document_id uuid,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_finanz_event_log_user ON public.finanz_event_log (user_id);
CREATE INDEX IF NOT EXISTS idx_finanz_event_log_created ON public.finanz_event_log (created_at);

-- ------------------------------------------------------------
-- 7) RLS ESTRICTO EN TODAS LAS TABLAS FGO NUEVAS:
--    RLS ON, revoke a PUBLIC/anon/authenticated (escritura cliente
--    bloqueada), solo service_role (los RPCs futuros serán
--    SECURITY DEFINER). Idempotente vía guard en pg_policies.
-- ------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'member_share_register','agio_config_history','participation_tranches','tranche_installments',
    'p_lots','p_ledger_events','community_pool_ledger','welcome_sponsorship_pool',
    'mycelium_edges','unlock_nodes_catalog','user_unlock_slots','user_completed_unlocks',
    'digital_shop_catalog','user_active_xp_boosts','gobd_documents','finanz_event_log'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = t || '_service_all') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)', t || '_service_all', t);
    END IF;
  END LOOP;
END $$;

-- ------------------------------------------------------------
-- 8) PARÁMETROS FGO EN system_rules_config (categoría nueva 'fgo',
--    ON CONFLICT DO NOTHING — editables desde Admin, cero hardcode)
-- ------------------------------------------------------------
ALTER TABLE public.system_rules_config DROP CONSTRAINT IF EXISTS system_rules_config_category_check;
ALTER TABLE public.system_rules_config ADD CONSTRAINT system_rules_config_category_check
  CHECK (category IN ('economy','day1','myzel','anastomose','lifo_legal','sybil_entropy','ui_visibility','fgo'));

INSERT INTO public.system_rules_config (rule_key, category, numeric_value, json_value, label_es, label_de, description_es, description_de) VALUES
  ('fgo_micro_p_per_p', 'fgo', 1000, NULL,
   'Micro-P por P', 'Micro-P pro P',
   '1 P = 1.000 Micro-P (unidad mínima del ledger BIGINT).', '1 P = 1.000 Micro-P (kleinste Einheit des BIGINT-Ledgers).'),
  ('fgo_unmatured_days', 'fgo', 30, NULL,
   'Días de inmadurez (LIFO)', 'Unreife-Tage (LIFO)',
   'UNMATURED madura a los 30 días (configurable).', 'UNMATURED reift nach 30 Tagen (konfigurierbar).'),
  ('fgo_stage_a_months', 'fgo', 12, NULL,
   'Meses de Stage A (FIFO)', 'Stage-A-Monate (FIFO)',
   'MATURED_STAGE_A caduca a los 12 meses; retiro mínimo fgo_min_cashout_eur.', 'MATURED_STAGE_A läuft nach 12 Monaten ab; Mindest-Auszahlung fgo_min_cashout_eur.'),
  ('fgo_stage_b_notice_days', 'fgo', 30, NULL,
   'Días de aviso Stage B', 'Stage-B-Hinweisfrist (Tage)',
   'Aviso previo a MATURED_STAGE_B (sin caducidad, sin retiro ni Weg X).', 'Vorab-Hinweis vor MATURED_STAGE_B (kein Ablauf, keine Auszahlung, kein Weg X).'),
  ('fgo_min_cashout_eur', 'fgo', 25, NULL,
   'Retiro mínimo en € (Stage A)', 'Mindestauszahlung in € (Stage A)',
   'Retiro mínimo desde MATURED_STAGE_A: 25 €.', 'Mindestauszahlung aus MATURED_STAGE_A: 25 €.'),
  ('fgo_tax_info_limit_eur', 'fgo', 256, NULL,
   'Contador fiscal informativo (€/año)', 'Steuerlicher Info-Zähler (€/Jahr)',
   'Límite informativo anual § 22 Nr. 3 EStG: 256 €/año.', 'Jährliches Info-Limit § 22 Nr. 3 EStG: 256 €/Jahr.'),
  ('fgo_xp_cap', 'fgo', 4.0, NULL,
   'Tope del multiplicador XP (F_eff)', 'XP-Multiplikator-Deckel (F_eff)',
   'F_eff = min(F_Cap, Stufe + Synergie + Shop), solo sobre XP, jamás sobre P.', 'F_eff = min(F_Cap, Stufe + Synergie + Shop), nur auf XP, niemals auf P.'),
  ('fgo_synergy_bonus', 'fgo', 0.1, NULL,
   'Bono de sinergia (B_Synergie)', 'Synergie-Bonus (B_Synergie)',
   'B_Synergie aditivo al multiplicador XP; mora > 14 días lo pone a 0.', 'B_Synergie additiv zum XP-Multiplikator; Verzug > 14 Tage setzt ihn auf 0.'),
  ('fgo_tier_thresholds', 'fgo', NULL,
   '{"1":{"xp":0,"mult":1.0,"slots":1},"2":{"xp":1500,"mult":1.5,"slots":2},"3":{"xp":6000,"mult":2.2,"slots":3},"4":{"xp":18000,"mult":3.0,"slots":4}}'::jsonb,
   'Escalera de niveles XP (mult + slots)', 'XP-Stufenleiter (Mult + Slots)',
   'Niveles 1/1500/6000/18000 XP → mult 1.0/1.5/2.2/3.0 y slots 1/2/3/4.', 'Stufen 1/1500/6000/18000 XP → Mult 1.0/1.5/2.2/3.0 und Slots 1/2/3/4.'),
  ('fgo_myzel_permeability_curve', 'fgo', NULL,
   '{"0-7":1.0,"8-14":0.75,"15-21":0.45,"22-30":0.2,"31+":0.0}'::jsonb,
   'Curva de permeabilidad D_Myzel por días sin actividad', 'D_Myzel-Permeabilitätskurve je inaktiver Tage',
   'D_Myzel cae desde el día 8 (100→75→45→20→0 %); 1 actividad restaura 100 %.', 'D_Myzel fällt ab Tag 8 (100→75→45→20→0 %); 1 Aktivität stellt 100 % wieder her.'),
  ('fgo_degree1_contact_limits', 'fgo', NULL,
   '{"1":5,"2":8,"3":12,"4":16,"5":20}'::jsonb,
   'Límite de contactos G1 por nivel XP', 'G1-Kontaktlimit je XP-Stufe',
   'max_degree1_contacts creciente por nivel (nivel 1 = 5).', 'max_degree1_contacts wachsend je Stufe (Stufe 1 = 5).'),
  ('fgo_myzel_splits', 'fgo', NULL,
   '{"actor":0.5,"g1":0.25,"g2":0.125,"g3":0.0625,"g4":0.03125,"pool_min":0.03125}'::jsonb,
   'Reparto fijo del micelio 50/50', 'Feste Myzel-Aufteilung 50/50',
   '50 % actor / 25 % G1 / 12,5 % G2 / 6,25 % G3 / 3,125 % G4 / ≥ 3,125 % a community_pool_ledger.', '50 % Akteur / 25 % G1 / 12,5 % G2 / 6,25 % G3 / 3,125 % G4 / ≥ 3,125 % in community_pool_ledger.')
ON CONFLICT (rule_key) DO NOTHING;

-- ------------------------------------------------------------
-- 9) ui_feature_flags — flags FGO nuevas en OFF (merge idempotente
--    vía ||, sin pisar las flags existentes de Fase 10)
-- ------------------------------------------------------------
INSERT INTO public.system_rules_config (rule_key, category, json_value, label_es, label_de, description_es, description_de)
VALUES (
  'ui_feature_flags',
  'ui_visibility',
  '{"sorteos_comunitarios": false, "field_pioneer_d2d": false, "governance_voting": false, "anastomose_in_person": false, "trueque_physical_shipping": false, "fgo_tranches_enabled": false, "fgo_4state_ledger_enabled": false, "fgo_symmetric_myzel_enabled": false, "fgo_unlock_slots_enabled": false, "fgo_digital_shop_enabled": false}'::jsonb,
  'Interruptores de secciones (Próximamente + FGO R1-R4)',
  'Sektions-Schalter (Coming Soon + FGO R1-R4)',
  'Banderas de visibilidad. Las flags fgo_* llegan en OFF con R1: la UI actual no cambia hasta R2-R4.',
  'Sichtbarkeits-Flags. Die fgo_*-Flags kommen mit R1 als OFF: die aktuelle UI ändert sich erst ab R2-R4.'
)
ON CONFLICT (rule_key) DO NOTHING;

UPDATE public.system_rules_config
SET json_value = COALESCE(json_value, '{}'::jsonb) || '{"fgo_tranches_enabled": false, "fgo_4state_ledger_enabled": false, "fgo_symmetric_myzel_enabled": false, "fgo_unlock_slots_enabled": false, "fgo_digital_shop_enabled": false}'::jsonb,
    updated_at = NOW()
WHERE rule_key = 'ui_feature_flags'
  AND NOT (COALESCE(json_value, '{}'::jsonb) ? 'fgo_tranches_enabled');
