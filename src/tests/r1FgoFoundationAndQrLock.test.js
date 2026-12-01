/**
 * FASE R1 — Tests de contrato: migración aditiva 20261201010000_r1_fgo_foundation
 * (esqueleto FGO: socios/agio, ledger P 4 estados + 2 cajas, micelio simétrico,
 * unlock-slots, tienda digital, GoBD) + blindaje de rutas QR www.reforest.al
 * (redirect /premium-dashboard antes de /:code, copy www en AuthScreen,
 * resolve_qr_code intocado).
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_URL, appUrlFor } from '@/utils/phase4Phygital';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const MIG = 'supabase/migrations/20261201010000_r1_fgo_foundation.sql';
const MIG_QR_FIX = 'supabase/migrations/20261124121000_phase10_fix_resolve_qr_code_escapes.sql';

const FGO_TABLES = [
  'member_share_register', 'agio_config_history', 'participation_tranches', 'tranche_installments',
  'p_lots', 'p_ledger_events', 'community_pool_ledger', 'welcome_sponsorship_pool',
  'mycelium_edges', 'unlock_nodes_catalog', 'user_unlock_slots', 'user_completed_unlocks',
  'digital_shop_catalog', 'user_active_xp_boosts', 'gobd_documents', 'finanz_event_log',
];

describe('R1 — Migración 20261201010000 (idempotente, aditiva, 0 DROP TABLE)', () => {
  const mig = read(MIG);

  it('existe, sin BOM, sin BEGIN/COMMIT y sin DROP TABLE (fuera de comentarios)', () => {
    const buf = fs.readFileSync(path.join(ROOT, MIG));
    expect(buf[0]).not.toBe(0xEF);
    expect(mig).not.toMatch(/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/m);
    const sinComentarios = mig.replace(/--[^\n]*/g, '');
    expect(sinComentarios).not.toMatch(/DROP\s+TABLE/i);
  });

  it('NO redefine resolve_qr_code ni toca APP_URL/generate-wallet-pass (fuera de comentarios)', () => {
    const sinComentarios = mig.replace(/--[^\n]*/g, '');
    expect(sinComentarios).not.toContain('resolve_qr_code');
    expect(sinComentarios).not.toContain('generate-wallet-pass');
    expect(sinComentarios).not.toContain('APP_URL');
  });

  it('crea las 16 tablas FGO con CREATE TABLE IF NOT EXISTS', () => {
    for (const t of FGO_TABLES) {
      expect(mig).toContain(`CREATE TABLE IF NOT EXISTS public.${t} (`);
    }
  });

  it('higiene: RLS + revoke en backups _migration_04/06_function_backup (si existen)', () => {
    expect(mig).toContain("'_migration_04_function_backup'");
    expect(mig).toContain("'_migration_06_function_backup'");
    expect(mig).toContain('ENABLE ROW LEVEL SECURITY');
    expect(mig).toMatch(/REVOKE ALL ON public\._migration_0[46]_function_backup FROM PUBLIC, anon, authenticated/);
  });

  it('member_share_register: historial de participaciones con COMMUNITY_POOL excluido (§ 22 Abs. 5 GenG)', () => {
    const bloque = mig.slice(mig.indexOf('CREATE TABLE IF NOT EXISTS public.member_share_register'));
    expect(bloque).toContain("payment_source text NOT NULL CHECK (payment_source IN ('SELF_PAYMENT','WELCOME_SPONSORSHIP_POOL','WEG_B_CONVERSION','TRANSFER_SEC6'))");
    const check = bloque.slice(0, bloque.indexOf(');'));
    expect(check).not.toContain('COMMUNITY_POOL');
    expect(bloque).toContain('gobd_document_id uuid');
    expect(bloque).toContain('shares_delta int NOT NULL CHECK (shares_delta <> 0)');
  });

  it('agio_config_history: 4-6 decimales, entry_agio separado, descuento Aktiven-Agio 5-10 %, valid_from', () => {
    expect(mig).toContain('agio_per_share_eur numeric(12,6) NOT NULL');
    expect(mig).toContain('entry_agio_eur numeric(12,6) NOT NULL DEFAULT 0');
    expect(mig).toContain('aktiven_agio_discount_pct numeric(5,2) NOT NULL DEFAULT 10 CHECK (aktiven_agio_discount_pct BETWEEN 5 AND 10)');
    expect(mig).toContain("open_tranche_months int[] NOT NULL DEFAULT '{1,3,6}'");
    expect(mig).toContain('valid_from timestamptz NOT NULL');
  });

  it('participation_tranches: tramos 1/3/6/12/24/30, estados incl. PAUSED/IN_DEFAULT, índice único parcial 1 tramo abierto', () => {
    expect(mig).toContain("CHECK (duration_months IN (1,3,6,12,24,30))");
    expect(mig).toContain("'DRAFT','SUBSCRIBED_PENDING_PAYMENT','ACTIVE','PAUSED','IN_DEFAULT','PAID_IN_FULL'");
    expect(mig).toContain('locked_agio_per_share numeric(12,6)');
    expect(mig).toContain('pauses_used int NOT NULL DEFAULT 0');
    expect(mig).toContain('consecutive_pauses int NOT NULL DEFAULT 0');
    expect(mig).toContain('regular_paid_since_pause int NOT NULL DEFAULT 0');
    expect(mig).toContain('stripe_setup_intent_id text');
    expect(mig).toContain('stripe_payment_method_id text');
    expect(mig).toContain('CREATE UNIQUE INDEX IF NOT EXISTS idx_one_open_tranche_per_user');
    expect(mig).toMatch(/ON public\.participation_tranches \(user_id\)\s+WHERE status <> 'PAID_IN_FULL'/);
  });

  it('tranche_installments: cuotas con nominal y agio en céntimos separados + PaymentIntent', () => {
    expect(mig).toContain('amount_total_cents int NOT NULL');
    expect(mig).toContain('nominal_cents int NOT NULL');
    expect(mig).toContain('agio_cents int NOT NULL');
    expect(mig).toContain('stripe_payment_intent_id text');
    expect(mig).toContain('UNIQUE (tranche_id, installment_no)');
  });

  it('p_lots: 4 estados + Micro-P BIGINT + transición Parked con stage_a_expires_at', () => {
    expect(mig).toContain('micro_p_initial bigint NOT NULL CHECK (micro_p_initial > 0)');
    expect(mig).toContain('micro_p_remaining bigint NOT NULL');
    expect(mig).toContain("'UNMATURED','MATURED_STAGE_A','PARKED_WEG_B','MATURED_STAGE_B'");
    expect(mig).toContain('mission_verified boolean NOT NULL DEFAULT false');
    expect(mig).toContain('matures_at timestamptz');
    expect(mig).toContain('stage_a_expires_at timestamptz');
    expect(mig).toContain('stage_b_notified_at timestamptz');
    expect(mig).toMatch(/idx_p_lots_stage_a_exp[^;]*WHERE state IN \('MATURED_STAGE_A','PARKED_WEG_B'\)/);
  });

  it('p_ledger_events append-only + dos cajas separadas con reasons/directions correctos', () => {
    expect(mig).toContain('delta_micro_p bigint NOT NULL CHECK (delta_micro_p <> 0)');
    expect(mig).toContain('eur_tax_value numeric(12,4) NOT NULL DEFAULT 0');
    expect(mig).toContain("'MYZEL_STRUCTURAL_REST','EMPTY_OR_LOCKED_DEGREE','PERMEABILITY_REDUCTION','ROUNDING_DUST','START_P_GRANT','COMMUNITY_BONUS_EVENT'");
    expect(mig).toContain("'WEG_X_INFLOW','MANDATORY_SHARE_SETTLEMENT_267BGB'");
    const caja2 = mig.slice(mig.indexOf('CREATE TABLE IF NOT EXISTS public.welcome_sponsorship_pool'));
    expect(caja2.slice(0, caja2.indexOf(');'))).not.toMatch(/recipient|destinatario|elegido/i);
  });

  it('mycelium_edges: simétrico con CHECK (user_low_id < user_high_id) + UNIQUE + INVITE/PEER_REQUEST', () => {
    expect(mig).toContain('CHECK (user_low_id < user_high_id)');
    expect(mig).toContain('UNIQUE (user_low_id, user_high_id)');
    expect(mig).toContain("origin text NOT NULL CHECK (origin IN ('INVITE','PEER_REQUEST'))");
    expect(mig).toContain("'PENDING','ACTIVE'");
  });

  it('unlock-slots: 1-4, estados EMPTY→ACTIVE→READY_TO_CLAIM→COMPLETED, modos, Bestandsschutz', () => {
    expect(mig).toContain('slot_index int NOT NULL CHECK (slot_index BETWEEN 1 AND 4)');
    expect(mig).toContain("'EMPTY','ACTIVE','READY_TO_CLAIM','COMPLETED'");
    expect(mig).toContain("'PARALLEL','SEQUENTIAL'");
    expect(mig).toContain('tasks_done boolean NOT NULL DEFAULT false');
    expect(mig).toContain('maturing_ends_at timestamptz');
    expect(mig).toContain('UNIQUE (user_id, slot_index)');
    expect(mig).toContain('UNIQUE (user_id, node_id)'); // user_completed_unlocks
  });

  it('tienda digital: catálogo por kind + boosts activos con expiración', () => {
    expect(mig).toContain("'MISSION_UNLOCK','XP_BOOST','SLOT_ACCELERATOR','COSMETIC'");
    expect(mig).toContain('price_micro_p bigint NOT NULL CHECK (price_micro_p > 0)');
    expect(mig).toContain('boost_add numeric(4,2) NOT NULL CHECK (boost_add > 0)');
    expect(mig).toContain('expires_at timestamptz NOT NULL');
    expect(mig).toContain('CHECK (expires_at > starts_at)');
  });

  it('GoBD: gobd_documents inmutable vía trigger que bloquea UPDATE/DELETE + finanz_event_log separado nominal/Agio', () => {
    expect(mig).toContain('sha256_hash text NOT NULL');
    expect(mig).toContain('pdf_storage_path text');
    expect(mig).toContain('CREATE OR REPLACE FUNCTION public.gobd_documents_block_mutation()');
    expect(mig).toContain("RAISE EXCEPTION 'GOBD_IMMUTABLE");
    expect(mig).toContain('BEFORE UPDATE OR DELETE ON public.gobd_documents');
    expect(mig).toContain('DROP TRIGGER IF EXISTS trg_gobd_documents_immutable ON public.gobd_documents');
    expect(mig).toContain('nominal_eur numeric(12,4) NOT NULL DEFAULT 0');
    expect(mig).toContain('agio_kap_ruecklage_eur numeric(12,4) NOT NULL DEFAULT 0');
    expect(mig).toContain('provision_249hgb_eur numeric(12,4) NOT NULL DEFAULT 0');
    expect(mig).toContain('weg_x_liability_eur numeric(12,4) NOT NULL DEFAULT 0');
    expect(mig).toContain('vat_eur numeric(12,4) NOT NULL DEFAULT 0');
  });

  it('RLS estricto en las 16 tablas nuevas: RLS ON + revoke PUBLIC/anon/authenticated + solo service_role', () => {
    for (const t of FGO_TABLES) {
      expect(mig).toContain(`'${t}'`);
    }
    expect(mig).toContain("EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t)");
    expect(mig).toContain("EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t)");
    expect(mig).toContain("EXECUTE format('GRANT ALL ON public.%I TO service_role', t)");
    expect(mig).toContain('FOR ALL TO service_role USING (true) WITH CHECK (true)');
  });

  it('siembra reglas FGO en system_rules_config (categoría fgo, ON CONFLICT DO NOTHING)', () => {
    expect(mig).toContain("'fgo')");
    for (const k of ['fgo_micro_p_per_p', 'fgo_unmatured_days', 'fgo_stage_a_months', 'fgo_stage_b_notice_days',
      'fgo_min_cashout_eur', 'fgo_tax_info_limit_eur', 'fgo_xp_cap', 'fgo_synergy_bonus',
      'fgo_tier_thresholds', 'fgo_myzel_permeability_curve', 'fgo_degree1_contact_limits', 'fgo_myzel_splits']) {
      expect(mig).toContain(`'${k}'`);
    }
    expect(mig).toContain("'fgo_micro_p_per_p', 'fgo', 1000");
    expect(mig).toContain("'fgo_tax_info_limit_eur', 'fgo', 256");
    expect(mig).toContain('"0-7":1.0,"8-14":0.75,"15-21":0.45,"22-30":0.2,"31+":0.0');
    expect(mig).toContain('"actor":0.5,"g1":0.25,"g2":0.125,"g3":0.0625,"g4":0.03125,"pool_min":0.03125');
    expect(mig).toContain('ON CONFLICT (rule_key) DO NOTHING');
  });

  it('ui_feature_flags: 5 flags FGO en false vía merge idempotente (||), sin pisar las de Fase 10', () => {
    for (const f of ['fgo_tranches_enabled', 'fgo_4state_ledger_enabled', 'fgo_symmetric_myzel_enabled', 'fgo_unlock_slots_enabled', 'fgo_digital_shop_enabled']) {
      expect(mig).toContain(`"${f}": false`);
    }
    expect(mig).toContain('"sorteos_comunitarios": false');
    expect(mig).toMatch(/json_value = COALESCE\(json_value, '\{\}'::jsonb\) \|\|/);
    expect(mig).toContain("NOT (COALESCE(json_value, '{}'::jsonb) ? 'fgo_tranches_enabled')");
  });
});

describe('R1 — Blindaje QR www.reforest.al (rutas + contrato resolve_qr_code intocado)', () => {
  const app = read('src/App.jsx');

  it('APP_URL fallback oficial https://www.reforest.al y appUrlFor canónico', () => {
    const src = read('src/utils/phase4Phygital.js');
    expect(src).toContain("'https://www.reforest.al'");
    expect(APP_URL).toMatch(/^https?:\/\//);
    expect(appUrlFor('$')).toBe(`${APP_URL}/$`);
    expect(appUrlFor('_')).toBe(`${APP_URL}/_`);
  });

  it('rutas QR raíz intactas: /$, /peter, /_, /streik, /striek→/streik, /pruef, /r/:code, /:code', () => {
    expect(app).toContain('path="/$" element={<PageDollar />}');
    expect(app).toContain('path="/peter" element={<PagePeter />}');
    expect(app).toContain('path="/_" element={<PageUnderscore />}');
    expect(app).toContain('path="/streik" element={<PageStreik />}');
    expect(app).toContain('path="/striek" element={<Navigate to="/streik" replace />} />');
    expect(app).toContain('path="/pruef" element={<PagePruef />}');
    expect(app).toContain('path="/r/:code" element={<UniversalQrRouter />}');
    expect(app).toContain('path="/:code" element={<UniversalQrRouter />}');
  });

  it('/premium-dashboard redirige a /dashboard ANTES de la ruta dinámica /:code', () => {
    const iPremium = app.indexOf('path="/premium-dashboard"');
    const iCode = app.indexOf('path="/:code"');
    expect(iPremium).toBeGreaterThan(-1);
    expect(app).toContain('path="/premium-dashboard" element={<Navigate to="/dashboard" replace />} />');
    expect(iPremium).toBeLessThan(iCode);
  });

  it('AuthScreen muestra www.reforest.al/{nickname} (sin dominio desnudo)', () => {
    const auth = read('src/components/AuthScreen.jsx');
    expect(auth).toContain('www.reforest.al/{nickname}');
    expect(auth).toContain('www.reforest.al/{googleNickname}');
    expect(auth).not.toMatch(/(?<!www\.)reforest\.al\//);
  });

  it('contrato resolve_qr_code (migración 20261124121000) intacto: igualdad exacta, sin LIKE en slugs, escapes simples', () => {
    const qr = read(MIG_QR_FIX);
    expect(qr).toContain('CREATE OR REPLACE FUNCTION public.resolve_qr_code(p_code text)');
    expect(qr).toContain("regexp_replace(v_code, '^(reforest\\.al|rfr\\.st)/', '')");
    expect(qr).toContain('lower(btrim(p.nickname)) = v_code OR lower(btrim(p.referral_code)) = v_code');
    expect(qr).toContain('lower(btrim(c.campaign_slug)) = lower(btrim(v_code))');
    expect(qr).toContain("lower(t.short_code) = v_code");
    expect(qr).toContain("v_code LIKE 'an\\_%' ESCAPE '\\'");
    const body = qr.slice(qr.indexOf('CREATE OR REPLACE FUNCTION'), qr.indexOf('GRANT EXECUTE'));
    expect(body).not.toMatch(/campaign_slug\s+(ILIKE|LIKE)/i);
    expect(qr).not.toContain('\\\\.');
    expect(qr).toContain('GRANT EXECUTE ON FUNCTION public.resolve_qr_code(text) TO anon, authenticated, service_role');
  });

  it('generate-wallet-pass sigue con dominio oficial www.reforest.al', () => {
    const fn = read('supabase/functions/generate-wallet-pass/index.ts');
    expect(fn).toContain("'https://www.reforest.al'");
    expect(fn).toContain('const link = `${APP_URL}/${nickname}`;');
  });
});
