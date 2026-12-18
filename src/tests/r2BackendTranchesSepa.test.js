/**
 * FASE R2-A — Tests de contrato (solo backend): migración
 * 20261201020000_r2_tranches_agio_sepa.sql + edge functions
 * create-stripe-checkout / stripe-webhook / run-maintenance-crons.
 *
 * Valida: corte de P por dinero (stubs auditados, 0 P), deprecación de
 * suscripciones, escalera de tramos 1→30 m, bloqueo § 15b Abs. 2 GenG,
 * pausas (>= 10 % nominal, topes por duración, máx. 2 consecutivas,
 * cooldown 3, máx. 36 m), mora > 14 d → IN_DEFAULT, redondeo a céntimos
 * con diferencia en la última cuota, separación Nominal/Agio con 0 % IVA,
 * SEPA (Skatbank) sin auto-renovación.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

const MIG = 'supabase/migrations/20261201020000_r2_tranches_agio_sepa.sql';
const FN_CHECKOUT = 'supabase/functions/create-stripe-checkout/index.ts';
const FN_WEBHOOK = 'supabase/functions/stripe-webhook/index.ts';
const FN_CRON = 'supabase/functions/run-maintenance-crons/index.ts';

const mig = read(MIG);
const sinComentarios = mig.replace(/--[^\n]*/g, '');
const checkout = read(FN_CHECKOUT);
const webhook = read(FN_WEBHOOK);
const cron = read(FN_CRON);

/** Extrae el cuerpo de una función SQL de la migración (hasta el siguiente CREATE/REVOKE/GRANT). */
const cuerpoFn = (nombre) => {
  const start = sinComentarios.indexOf(`FUNCTION public.${nombre}(`);
  expect(start).toBeGreaterThan(-1);
  const rest = sinComentarios.slice(start);
  const end = rest.search(/\n(REVOKE|GRANT|CREATE|ALTER|INSERT|UPDATE|DO)\b/);
  return end === -1 ? rest : rest.slice(0, end);
};

describe('R2-A — Migración 20261201020000 (higiene y alcance estricto)', () => {
  it('existe, sin BOM, sin BEGIN/COMMIT y sin DROP TABLE (fuera de comentarios)', () => {
    const buf = fs.readFileSync(path.join(ROOT, MIG));
    expect(buf[0]).not.toBe(0xEF);
    expect(mig).not.toMatch(/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/m);
    expect(sinComentarios).not.toMatch(/DROP\s+TABLE/i);
  });

  it('NO toca intocables: resolve_qr_code, generate-wallet-pass, APP_URL ni rutas QR reforest.al', () => {
    expect(sinComentarios).not.toContain('resolve_qr_code');
    expect(sinComentarios).not.toContain('generate-wallet-pass');
    expect(sinComentarios).not.toContain('APP_URL');
    expect(sinComentarios).not.toMatch(/reforest\.al\/(?!\s*$)/);
  });

  it('solo usa tablas R1: participation_tranches, tranche_installments, agio_config_history, member_share_register, gobd_documents, finanz_event_log (+ R1 existentes)', () => {
    for (const t of ['participation_tranches', 'tranche_installments', 'agio_config_history', 'member_share_register', 'gobd_documents', 'finanz_event_log']) {
      expect(mig).toContain(t);
    }
    // no crea tablas nuevas
    expect(sinComentarios).not.toMatch(/CREATE\s+TABLE/i);
  });
});

describe('R2-A — Corte de P por dinero y deprecación de suscripciones', () => {
  it('revoca EXECUTE a PUBLIC/anon/authenticated en activate_subscription, cancel_subscription_with_brake y donate_to_sponsor_pool', () => {
    expect(sinComentarios).toContain('REVOKE EXECUTE ON FUNCTION public.activate_subscription(text, text) FROM PUBLIC, anon, authenticated');
    expect(sinComentarios).toContain('REVOKE EXECUTE ON FUNCTION public.cancel_subscription_with_brake(uuid) FROM PUBLIC, anon, authenticated');
    expect(sinComentarios).toContain('REVOKE EXECUTE ON FUNCTION public.donate_to_sponsor_pool(numeric, integer, text) FROM PUBLIC, anon, authenticated');
  });

  it('stubs auditados devuelven {ok, deprecated_fgo, points_emitted: 0} y escriben finanz_event_log', () => {
    for (const fn of ['myzel_distribute_cashflow', 'stripe_internal_activate_subscription', 'stripe_internal_trueque']) {
      const cuerpo = cuerpoFn(fn);
      expect(cuerpo).toContain("jsonb_build_object('ok', true, 'deprecated_fgo', true, 'points_emitted', 0");
      expect(cuerpo).toContain('finanz_event_log');
      expect(cuerpo).toContain('SECURITY DEFINER');
      expect(cuerpo).toContain('SET search_path = public');
    }
  });

  it('los stubs NUNCA emiten P (sin emit_ic, p_lots, p_ledger_events, internal_lifo_deduct)', () => {
    for (const fn of ['myzel_distribute_cashflow', 'stripe_internal_activate_subscription', 'stripe_internal_trueque']) {
      const cuerpo = cuerpoFn(fn);
      expect(cuerpo).not.toMatch(/emit_ic|p_lots|p_ledger_events|internal_lifo_deduct|user_xp|xp_award_log/i);
    }
  });

  it('todos los RPCs FGO nuevos son SECURITY DEFINER con search_path = public y revocan a PUBLIC/anon', () => {
    const rpcs = [
      'get_member_share_summary', 'get_active_agio_config', 'settle_mandatory_first_share',
      'internal_settle_mandatory_first_share', 'create_participation_tranche', 'request_tranche_pause',
      'prepare_tranche_early_payoff', 'internal_settle_tranche_installment', 'internal_flag_tranche_default',
      'internal_sepa_prenotify_due_installments', 'internal_mark_overdue_tranche_defaults',
      'admin_insert_agio_config', 'admin_grant_hardship_pause', 'admin_set_tranche_kulanz',
    ];
    for (const fn of rpcs) {
      const cuerpo = cuerpoFn(fn);
      expect(cuerpo).toContain('SECURITY DEFINER');
      expect(cuerpo).toContain('SET search_path = public');
      expect(sinComentarios).toMatch(new RegExp(`REVOKE EXECUTE ON FUNCTION public\\.${fn}\\(`));
    }
  });

  it('los RPCs internos (internal_*) son solo service_role', () => {
    for (const fn of ['internal_settle_mandatory_first_share', 'internal_settle_tranche_installment', 'internal_flag_tranche_default', 'internal_sepa_prenotify_due_installments', 'internal_mark_overdue_tranche_defaults']) {
      expect(sinComentarios).toContain(`FROM PUBLIC, anon, authenticated;\nGRANT EXECUTE ON FUNCTION public.${fn}`);
      const idx = sinComentarios.indexOf(`GRANT EXECUTE ON FUNCTION public.${fn}`);
      expect(sinComentarios.slice(idx, idx + 200)).toContain('TO service_role');
      expect(sinComentarios.slice(idx, idx + 200)).not.toContain('TO authenticated');
    }
  });
});

describe('R2-A — Columnas auxiliares R1 + semilla de Agio + reglas', () => {
  it('ADD COLUMN IF NOT EXISTS en participation_tranches', () => {
    for (const c of ['had_default boolean', 'kulanz_override boolean', 'completed_at timestamptz', 'early_payoff_at timestamptz', 'gobd_document_id uuid']) {
      expect(mig).toContain(`ADD COLUMN IF NOT EXISTS ${c}`);
    }
  });

  it('ADD COLUMN IF NOT EXISTS en tranche_installments', () => {
    for (const c of ['paid_at timestamptz', 'return_debit_fee_cents int', 'pre_notified_at timestamptz']) {
      expect(mig).toContain(`ADD COLUMN IF NOT EXISTS ${c}`);
    }
  });

  it('semilla de Agio solo si agio_config_history está vacía (0.002500 / 0.000000 / 10.00 / {1,3,6})', () => {
    expect(mig).toContain('SELECT 0.002500, 0.000000, 10.00, \'{1,3,6}\', NOW()');
    expect(mig).toContain('WHERE NOT EXISTS (SELECT 1 FROM public.agio_config_history)');
  });

  it('fgo_foerder_kontingent_per_share_eur = 0.05 con ON CONFLICT DO NOTHING', () => {
    expect(mig).toContain("'fgo_foerder_kontingent_per_share_eur', 'fgo', 0.05");
    expect(mig).toMatch(/'fgo_foerder_kontingent_per_share_eur'[^;]*ON CONFLICT \(rule_key\) DO NOTHING/s);
  });

  it('activa "fgo_tranches_enabled": true en ui_feature_flags', () => {
    expect(mig).toContain('\'{"fgo_tranches_enabled": true}\'');
    expect(mig).toContain("WHERE rule_key = 'ui_feature_flags'");
  });
});

describe('R2-A — RPCs de socio (lógica legal y contable)', () => {
  it('get_member_share_summary: nominal pagado, FLOOR(/0.01) y foerder_bezugskontingent_eur', () => {
    const c = cuerpoFn('get_member_share_summary');
    expect(c).toContain('eingezahltes_geschaeftsguthaben_eur');
    expect(c).toContain('SUM(nominal_eur)');
    expect(c).toContain('FLOOR(v_eingezahlt / 0.01)');
    expect(c).toContain('rechnerisch_voll_eingezahlte_anteile');
    expect(c).toContain('foerder_bezugskontingent_eur');
    expect(c).toContain("'fgo_foerder_kontingent_per_share_eur'");
  });

  it('get_active_agio_config(p_at DEFAULT NOW()) devuelve la vigente por valid_from', () => {
    const c = cuerpoFn('get_active_agio_config');
    expect(c).toContain('p_at timestamptz DEFAULT NOW()');
    expect(c).toContain('valid_from <= COALESCE(p_at, NOW())');
    expect(c).toContain('ORDER BY valid_from DESC LIMIT 1');
  });

  it('settle_mandatory_first_share: socio § 15 GenG, solo SELF_PAYMENT/WELCOME_SPONSORSHIP_POOL, lock § 267 BGB, GoBD SHA-256, 0 % IVA, 0 P', () => {
    const c = cuerpoFn('settle_mandatory_first_share');
    expect(c).toContain("v_stage <> 'VERIFIED_MEMBER_15GENG'");
    expect(c).toContain("v_src NOT IN ('SELF_PAYMENT', 'WELCOME_SPONSORSHIP_POOL')");
    expect(mig).toMatch(/§ 22 Abs\. 5 GenG: jamas community_pool_ledger/);
    expect(c).toContain('FROM public.welcome_sponsorship_pool FOR UPDATE');
    expect(c).toContain('v_pool < 0.01 + v_entry');
    expect(c).toContain("'MANDATORY_SHARE_SETTLEMENT_267BGB'");
    expect(c).toContain("encode(digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex')");
    expect(c).toContain('gobd_documents');
    expect(c).toContain('finanz_event_log');
    expect(c).toContain("'vat_eur', 0");
    expect(c).toContain("'points_emitted', 0");
    // jamas toca la caja comunitaria (solo se nombra en el mensaje de error)
    expect(c).not.toContain('public.community_pool_ledger');
  });

  it('create_participation_tranche: § 15b (verificado + 1.er aporte + 0 tramos abiertos) y declaración obligatoria', () => {
    const c = cuerpoFn('create_participation_tranche');
    expect(c).toContain("v_stage <> 'VERIFIED_MEMBER_15GENG'");
    expect(c).toContain('MANDATORY_FIRST_SHARE_REQUIRED');
    expect(c).toContain("status <> 'PAID_IN_FULL'");
    expect(c).toContain('TRANCHE_OPEN_EXISTS_15B_ABS_2_GENG');
    expect(c).toContain('DECLARATION_15B_REQUIRED');
    expect(c).toContain('open_tranche_months');
  });

  it('create_participation_tranche: escalera individual 1m/3m → 6m → 12m → 24m → 30m, mora bloquea salvo kulanz', () => {
    const c = cuerpoFn('create_participation_tranche');
    expect(c).toContain('v_allowed := ARRAY[1, 3]');
    expect(c).toContain('v_allowed := ARRAY[6]');
    expect(c).toContain('v_allowed := ARRAY[12]');
    expect(c).toContain('v_allowed := ARRAY[24]');
    expect(c).toContain('v_allowed := ARRAY[30]');
    expect(c).toContain('LADDER_VIOLATION');
    expect(c).toContain('v_had_default AND NOT v_kulanz');
    expect(c).toContain('DEFAULT_BLOCK_NO_KULANZ');
  });

  it('create_participation_tranche: agio fijado en servidor, redondeo a céntimos con diferencia en la ÚLTIMA cuota, 0 % interés § 506 BGB', () => {
    const c = cuerpoFn('create_participation_tranche');
    expect(c).toContain('v_agio := v_cfg.agio_per_share_eur');
    expect(c).toContain('v_nom_total := p_shares_count * 1');
    expect(c).toContain('v_agio_total := ROUND(p_shares_count * v_agio * 100)::int');
    expect(c).toContain('v_nom_c := v_nom_total - v_nom_base * (p_duration_months - 1)');
    expect(c).toContain('v_agio_c := v_agio_total - v_agio_base * (p_duration_months - 1)');
    expect(c).toContain("'interest_pct', 0");
    expect(mig).toContain('§ 39a');
    expect(c).toContain('TRANCHE_DECLARATION_15B_ADMISSION_37_ABS_3');
  });

  it('request_tranche_pause: >= 10 % nominal pagado (§ 7 Nr. 1 GenG), topes 3m:0/6m:1/12m:2/24m:4/30m:6, máx. 36 m, 2 consecutivas, cooldown 3', () => {
    const c = cuerpoFn('request_tranche_pause');
    expect(c).toContain('v_paid_cents * 10 < v_nom_total');
    expect(c).toContain('PAUSE_NEEDS_10PCT_PAID');
    expect(mig).toMatch(/§ 7 Nr\. 1 GenG/);
    expect(c).toContain('WHEN 6 THEN 1 WHEN 12 THEN 2 WHEN 24 THEN 4 WHEN 30 THEN 6 ELSE 0 END');
    expect(c).toContain('v_paused_months + p_months > 36');
    expect(c).toContain('PAUSE_TOTAL_MAX_36_MONTHS');
    expect(c).toContain('v_t.consecutive_pauses >= 2');
    expect(c).toContain('v_t.regular_paid_since_pause < 3');
    expect(c).toContain("status = 'SKIPPED_PAUSE'");
    expect(c).toContain("status = 'PAUSED'");
  });

  it('prepare_tranche_early_payoff: Rest-Nennwert + Rest-Agio exacto en céntimos', () => {
    const c = cuerpoFn('prepare_tranche_early_payoff');
    expect(c).toContain('SUM(nominal_cents)');
    expect(c).toContain('SUM(agio_cents)');
    expect(c).toContain('rest_nominal_cents');
    expect(c).toContain('rest_agio_cents');
    expect(c).toContain('rest_total_cents');
  });

  it('internal_settle_tranche_installment: acredita member_share_register, separa Nominal/Agio § 39a con vat_eur = 0, 0 P, PAID_IN_FULL al completar', () => {
    const c = cuerpoFn('internal_settle_tranche_installment');
    expect(c).toContain('member_share_register');
    expect(c).toContain('v_shares := v_i.nominal_cents');
    expect(c).toContain("v_i.nominal_cents / 100.0, v_i.agio_cents / 100.0, 0, v_doc");
    expect(c).toContain("'vat_eur', 0");
    expect(c).toContain("'points_emitted', 0");
    expect(c).not.toMatch(/emit_ic|p_lots|p_ledger_events/);
    expect(c).toContain("status = 'PAID', paid_at = NOW()");
    expect(c).toContain("status = 'PAID_IN_FULL', completed_at = NOW()");
    expect(c).toContain('duplicate');
  });

  it('internal_flag_tranche_default: mora > 14 d → IN_DEFAULT, had_default, XP × 1.0, sinergia 0.0', () => {
    const c = cuerpoFn('internal_flag_tranche_default');
    expect(c).toContain("status = 'IN_DEFAULT', had_default = true");
    expect(c).toContain("'xp_multiplier', 1.0, 'synergy', 0.0");
    expect(c).toContain("'mora > 14 dias'");
  });

  it('internal_mark_overdue_tranche_defaults: grace 14 días y reanudación de pausas', () => {
    const c = cuerpoFn('internal_mark_overdue_tranche_defaults');
    expect(c).toContain('p_grace_days int DEFAULT 14');
    expect(c).toContain('i.due_date < CURRENT_DATE - COALESCE(p_grace_days, 14)');
    expect(c).toContain("status = 'ACTIVE'");
    expect(c).toContain("status = 'PAUSED'");
  });

  it('RPCs admin: require_admin() + admin_config_audit_log', () => {
    for (const fn of ['admin_insert_agio_config', 'admin_grant_hardship_pause', 'admin_set_tranche_kulanz']) {
      const c = cuerpoFn(fn);
      expect(c).toContain('PERFORM public.require_admin()');
      expect(c).toContain('admin_config_audit_log');
    }
  });
});

describe('R2-A — Edge functions (SEPA Skatbank, sin auto-renovación, 0 P)', () => {
  it('create-stripe-checkout: modos FGO y 410 en modos legacy (corte suscripción)', () => {
    expect(checkout).toContain("const FGO_MODES = ['mandatory_share', 'tranche_setup_and_first_rate', 'tranche_early_payoff']");
    expect(checkout).toContain("const DEPRECATED_MODES = ['subscription', 'trueque_eur', 'sponsor_pool_eur']");
    expect(checkout).toContain("'MODE_DEPRECATED_FGO', deprecated_fgo: true, points_emitted: 0");
    expect(checkout).toContain('410');
  });

  it('create-stripe-checkout: sin modo subscription de Stripe (no auto-renovación) y siempre sepa_debit', () => {
    expect(checkout).not.toContain("mode: 'subscription'");
    expect(checkout).not.toContain('recurring][interval]');
    expect(checkout).toContain("'payment_method_types[0]': 'sepa_debit'");
    expect(checkout).toContain('Skatbank');
    expect(checkout).toContain("setup_future_usage]': 'off_session'");
    expect(checkout).toContain("stripePost('setup_intents'");
    expect(checkout).toContain("usage: 'off_session'");
    expect(checkout).toContain("'prepare_tranche_early_payoff'");
    expect(checkout).toContain('get_active_agio_config');
  });

  it('stripe-webhook: procesa setup_intent.succeeded, payment_intent.succeeded/failed y charge.dispute.created', () => {
    expect(webhook).toContain("event.type === 'setup_intent.succeeded'");
    expect(webhook).toContain("event.type === 'payment_intent.succeeded'");
    expect(webhook).toContain("event.type === 'payment_intent.payment_failed'");
    expect(webhook).toContain("event.type === 'charge.dispute.created'");
    expect(webhook).toContain('internal_settle_mandatory_first_share');
    expect(webhook).toContain('internal_settle_tranche_installment');
    expect(webhook).toContain("off_session: 'true'");
    expect(webhook).toContain('points_emitted: 0');
    expect(webhook).toContain('early_payoff_at');
    expect(webhook).toContain('STRIPE_DISPUTE_CREATED');
  });

  it('run-maintenance-crons: pre-notificación SEPA + cobro off_session de cuotas vencidas + mora > 14 d', () => {
    expect(cron).toContain('internal_sepa_prenotify_due_installments');
    expect(cron).toContain('internal_mark_overdue_tranche_defaults');
    expect(cron).toContain("off_session: 'true'");
    expect(cron).toContain(".lt('due_date', today)");
    expect(cron).toContain("p_grace_days: 14");
    expect(cron).toContain('points_emitted: 0');
  });
});

describe('R2-A — Matemática de cuotas (referencia JS del redondeo SQL)', () => {
  // Espejo del algoritmo SQL: base = trunc(total/n); última cuota = total - base*(n-1)
  const splitCents = (total, n) => {
    const base = Math.trunc(total / n);
    const last = total - base * (n - 1);
    return Array.from({ length: n }, (_, i) => (i < n - 1 ? base : last));
  };

  it('la suma de cuotas siempre reconcilia exactamente el total (nominal y agio)', () => {
    for (const months of [1, 3, 6, 12, 24, 30]) {
      for (const shares of [1, 7, 100, 999, 5000]) {
        const nomTotal = shares * 1; // 0,01 €/acción = 1 céntimo
        const agioTotal = Math.round(shares * 0.0025 * 100); // semilla 0.002500 €/acción
        for (const total of [nomTotal, agioTotal]) {
          const parts = splitCents(total, months);
          expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
          expect(parts[parts.length - 1]).toBeGreaterThanOrEqual(parts[0]);
          expect(parts.every((p) => p >= 0)).toBe(true);
        }
      }
    }
  });

  it('ejemplo concreto: 1000 acciones a 30 meses con agio 0,0025 → 2500 céntimos agio en 30 cuotas exactas', () => {
    const agio = splitCents(2500, 30);
    expect(agio.reduce((a, b) => a + b, 0)).toBe(2500);
    expect(agio[0]).toBe(83); // trunc(2500/30)
    expect(agio[29]).toBe(2500 - 83 * 29); // 67
  });
});
