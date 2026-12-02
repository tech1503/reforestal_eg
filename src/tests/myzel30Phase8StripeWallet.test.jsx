/**
 * Fase 8 — Tests de Stripe (liquidación neto 80 %, idempotencia, payload de
 * checkout), seguridad de activate_subscription (solo webhook/service_role),
 * pases Wallet (Apple .pkpass / Google JWT) y auditoría ESM de imports.
 *
 * Validan el espejo JS (src/utils/phase8StripeWallet.js) contra las reglas de
 * supabase/functions/* y supabase/migrations/20261124080000_phase8_*.
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import {
  STRIPE_FEE_PCT, STRIPE_FEE_FIXED_EUR, IVA_PCT, CONTRAFINANCING_NET_PCT,
  round2, stripeFeeEur, ivaIncludedEur, stripeSettlement,
  planDm2PerMonth, planM2,
  CHECKOUT_MODES, isCheckoutMode, buildCheckoutPayload, isValidIdempotencyKey, parseCheckoutResult,
  WALLET_PASS_TYPE_ID, GOOGLE_WALLET_SAVE_URL,
  resolveWalletDisplayName, buildApplePassJson, buildGoogleWalletObject,
  buildGoogleWalletJwtClaims, googleWalletSaveUrl, walletPassSerial, walletPassObjectId,
} from '@/utils/phase8StripeWallet';
import { kuendigungsbremse, SUBSCRIPTION_PLANS } from '@/utils/phase6WalletTruequeGovernance';
import de from '@/locales/de.json';
import es from '@/locales/es.json';
import en from '@/locales/en.json';
import fr from '@/locales/fr.json';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

// ---------------------------------------------------------------
describe('Fase 8 — Hotfix ESM + auditoría estática de imports', () => {
  it('kuendigungsbremse existe como named export exacto (hotfix pantalla en blanco)', () => {
    expect(typeof kuendigungsbremse).toBe('function');
    expect(kuendigungsbremse(1000)).toEqual({ unripeTotal: 1000, unripeKept: 500, recycledToCommunity: 500 });
  });

  it('R2-B: el módulo de tramos reemplaza a SubscriptionSection y usa solo los modos FGO de create-stripe-checkout', () => {
    // SubscriptionSection.jsx ya no existe (reemplazo limpio en sitio)
    expect(fs.existsSync(path.join(ROOT, 'src/components/sections/SubscriptionSection.jsx'))).toBe(false);
    const src = fs.readFileSync(path.join(ROOT, 'src/components/sections/TranchesSection.jsx'), 'utf8');
    // modos FGO exactos de la Edge Function (los legacy devuelven 410)
    expect(src).toContain("'mandatory_share'");
    expect(src).toContain("'tranche_setup_and_first_rate'");
    expect(src).toContain("'tranche_early_payoff'");
    // RPCs FGO exactos
    for (const rpc of ['get_member_share_summary', 'get_active_agio_config', 'settle_mandatory_first_share', 'create_participation_tranche', 'request_tranche_pause', 'prepare_tranche_early_payoff']) {
      expect(src).toContain(rpc);
    }
    // sin restos de suscripción de pago
    expect(src).not.toMatch(/cancelSubscriptionWithBrake|fetchActiveSubscription|SUBSCRIPTION_PLANS/);
  });

  it('auditoría ESM completa de src/ sin discrepancias (exit 0)', () => {
    const out = execFileSync(process.execPath, [path.join(ROOT, 'tools/audit-esm-imports.mjs')], { encoding: 'utf8' });
    expect(out).toContain('✅ OK');
  });
});

// ---------------------------------------------------------------
describe('Fase 8 — Stripe: liquidación neto real y regla 80 %', () => {
  it('constantes de fee e IVA', () => {
    expect(STRIPE_FEE_PCT).toBe(0.015);
    expect(STRIPE_FEE_FIXED_EUR).toBe(0.25);
    expect(IVA_PCT).toBe(0.19);
    expect(CONTRAFINANCING_NET_PCT).toBe(0.80);
  });

  it('fee Stripe = 1,5 % + 0,25 €', () => {
    expect(stripeFeeEur(100)).toBe(1.75);
    expect(stripeFeeEur(4.99)).toBe(round2(4.99 * 0.015 + 0.25));
  });

  it('IVA incluido en el bruto (19 % sobre 119)', () => {
    expect(ivaIncludedEur(119)).toBe(19);
    expect(ivaIncludedEur(100)).toBe(round2((100 * 0.19) / 1.19));
  });

  it('neto = bruto − IVA − fee Stripe; neto80 = 80 % del neto', () => {
    const s = stripeSettlement(14.99);
    expect(s.bruto).toBe(14.99);
    expect(s.iva).toBe(round2((14.99 * 0.19) / 1.19));
    expect(s.stripeFee).toBe(round2(14.99 * 0.015 + 0.25));
    expect(s.net).toBe(round2(s.bruto - s.iva - s.stripeFee));
    expect(s.neto80).toBe(round2(s.net * 0.8));
    expect(s.net).toBeLessThan(s.bruto);
    expect(s.neto80).toBeLessThan(s.net);
  });

  it('settlement nunca negativo y redondeo a 2 decimales', () => {
    const s = stripeSettlement(0.5);
    expect(s.net).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(s.net * 100)).toBe(true);
  });
});

// ---------------------------------------------------------------
describe('Fase 8 — Stripe: planes, m² directos y payload de checkout', () => {
  it('mapeo plan → m² directos: 1 / 4 / 15 / 30 m²', () => {
    expect(planM2('Explorador/a')).toBe(1);
    expect(planM2('Guardián/a')).toBe(4);
    expect(planM2('Campeón/a')).toBe(15);
    expect(planM2('Paladín/a')).toBe(30);
    expect(planDm2PerMonth('Guardián/a')).toBe(400);
    expect(planM2('Inexistente')).toBeNull();
  });

  it('los m² del plan coinciden con SUBSCRIPTION_PLANS (dm2/100)', () => {
    for (const p of SUBSCRIPTION_PLANS) {
      expect(planDm2PerMonth(p.plan)).toBe(p.dm2PerMonth);
      expect(planM2(p.plan)).toBe(p.dm2PerMonth / 100);
    }
  });

  it('modos de checkout válidos', () => {
    expect(CHECKOUT_MODES).toEqual(['subscription', 'trueque_eur', 'sponsor_pool_eur']);
    expect(isCheckoutMode('subscription')).toBe(true);
    expect(isCheckoutMode('hack')).toBe(false);
  });

  it('buildCheckoutPayload: suscripción válida con clave de idempotencia', () => {
    const p = buildCheckoutPayload({
      mode: 'subscription', plan: 'Guardián/a', amountEur: 14.99,
      successUrl: 'https://rfr.st/dashboard/subscription?checkout=success',
      cancelUrl: 'https://rfr.st/dashboard/subscription?checkout=cancel',
      userId: '11111111-1111-1111-1111-111111111111',
    });
    expect(p.mode).toBe('subscription');
    expect(p.plan).toBe('Guardián/a');
    expect(isValidIdempotencyKey(p.idempotency_key)).toBe(true);
    expect(p.idempotency_key).toContain('stripe:subscription:');
  });

  it('buildCheckoutPayload: trueque_eur exige productId y amountEur > 0', () => {
    expect(() => buildCheckoutPayload({ mode: 'trueque_eur', amountEur: 5, successUrl: 'a', cancelUrl: 'b' }))
      .toThrow('PRODUCT_ID_REQUIRED');
    const p = buildCheckoutPayload({
      mode: 'trueque_eur', productId: '22222222-2222-2222-2222-222222222222', quantity: 2, amountEur: 5.5,
      successUrl: 'a', cancelUrl: 'b', userId: 'u',
    });
    expect(p.amountEur).toBe(5.5);
    expect(p.quantity).toBe(2);
  });

  it('buildCheckoutPayload: sponsor_pool_eur y validaciones', () => {
    const p = buildCheckoutPayload({ mode: 'sponsor_pool_eur', amountEur: 10, successUrl: 'a', cancelUrl: 'b', userId: 'u' });
    expect(p.mode).toBe('sponsor_pool_eur');
    expect(() => buildCheckoutPayload({ mode: 'subscription', plan: 'X', successUrl: 'a', cancelUrl: 'b' })).toThrow('INVALID_PLAN');
    expect(() => buildCheckoutPayload({ mode: 'nope', successUrl: 'a', cancelUrl: 'b' })).toThrow('INVALID_MODE');
    expect(() => buildCheckoutPayload({ mode: 'sponsor_pool_eur', amountEur: 0, successUrl: 'a', cancelUrl: 'b' })).toThrow('AMOUNT_EUR_REQUIRED');
  });

  it('parseCheckoutResult lee ?checkout=success|cancel', () => {
    expect(parseCheckoutResult('?checkout=success')).toBe('success');
    expect(parseCheckoutResult('?foo=1&checkout=cancel')).toBe('cancel');
    expect(parseCheckoutResult('?foo=1')).toBeNull();
    expect(parseCheckoutResult('')).toBeNull();
  });
});

// ---------------------------------------------------------------
describe('Fase 8 — Blindaje SQL: activate_subscription solo service_role', () => {
  const mig = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261124080000_phase8_stripe_and_wallet_passes.sql'), 'utf8');

  it('la migración revoca EXECUTE a authenticated/PUBLIC/anon y lo da solo a service_role', () => {
    expect(mig).toMatch(/REVOKE EXECUTE ON FUNCTION public\.activate_subscription\(text, text\) FROM PUBLIC, anon, authenticated/);
    expect(mig).toMatch(/GRANT EXECUTE ON FUNCTION public\.activate_subscription\(text, text\) TO service_role/);
  });

  it('la migración es idempotente: 0 DROP TABLE, 0 BEGIN/COMMIT, sin BOM', () => {
    const buf = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261124080000_phase8_stripe_and_wallet_passes.sql'));
    expect(buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF).toBe(false);
    expect(/^\s*DROP\s+TABLE/im.test(mig)).toBe(false);
    expect(/^\s*(BEGIN|COMMIT|START\s+TRANSACTION)\s*;/im.test(mig)).toBe(false);
  });

  it('crea stripe_webhook_events con RLS estricto (solo service_role)', () => {
    expect(mig).toMatch(/CREATE TABLE IF NOT EXISTS public\.stripe_webhook_events/);
    expect(mig).toMatch(/ALTER TABLE public\.stripe_webhook_events ENABLE ROW LEVEL SECURITY/);
    expect(mig).toMatch(/REVOKE ALL ON public\.stripe_webhook_events FROM anon, authenticated/);
    expect(mig).toMatch(/FOR ALL TO service_role/);
  });

  it('wrappers stripe_internal_* solo service_role y llaman a los RPCs protegidos', () => {
    for (const fn of ['stripe_internal_mark_event', 'stripe_internal_activate_subscription', 'stripe_internal_trueque', 'stripe_internal_sponsor_pool', 'stripe_internal_cancel']) {
      expect(mig).toContain(`public.${fn}`);
      expect(mig).toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${fn}\\([^)]*\\) TO service_role`));
    }
    expect(mig).toContain('public.myzel_distribute_cashflow');
    expect(mig).toContain('public.purchase_trueque_item');
    expect(mig).toContain('public.donate_to_sponsor_pool');
    expect(mig).toContain('public.cancel_subscription_with_brake');
  });
});

// ---------------------------------------------------------------
describe('Fase 8 — Pases Wallet (Apple .pkpass / Google Wallet)', () => {
  it('nombre visible según modo (NICKNAME / FULL_NAME / ANONYMOUS)', () => {
    const profile = { name: 'Ada Lovelace', nickname: 'ada' };
    expect(resolveWalletDisplayName(profile, 'NICKNAME')).toBe('@ada');
    expect(resolveWalletDisplayName(profile, 'FULL_NAME')).toBe('Ada Lovelace');
    expect(resolveWalletDisplayName(profile, 'ANONYMOUS')).toBe('Miembro del micelio');
    expect(resolveWalletDisplayName({}, 'NICKNAME')).toBe('Reforestal eG');
  });

  it('pass.json de Apple: estructura oficial SIN cifras dinámicas', () => {
    const pass = buildApplePassJson({ serialNumber: 'rfr-ld-x-ada', displayName: '@ada', link: 'rfr.st/ada' });
    expect(pass.formatVersion).toBe(1);
    expect(pass.passTypeIdentifier).toBe(WALLET_PASS_TYPE_ID);
    expect(pass.generic.primaryFields[0].value).toBe('@ada');
    expect(pass.generic.barcode.message).toBe('https://rfr.st/ada');
    // sin campos de saldo/puntos que requieran push updates
    const flat = JSON.stringify(pass).toLowerCase();
    expect(flat).not.toContain('"balance"');
    expect(flat).not.toContain('"points"');
    expect(flat).not.toContain('"amount"');
  });

  it('Google Wallet: classId/objectId estables y URL save correcta', () => {
    const obj = buildGoogleWalletObject({ objectId: walletPassObjectId('u-1'), displayName: '@ada', link: 'rfr.st/ada' });
    expect(obj.classId).toBe('reforestaleg.reforestal.landdollar.v1');
    expect(obj.id).toBe('reforestaleg.reforestal.landdollar.v1.u-1');
    expect(obj.barcode.value).toBe('https://rfr.st/ada');
    const claims = buildGoogleWalletJwtClaims({ issuer: 'svc@reforestal.iam.gserviceaccount.com', objectId: obj.id, displayName: '@ada', link: 'rfr.st/ada' });
    expect(claims.iss).toContain('@');
    expect(claims.aud).toBe('google');
    expect(claims.typ).toBe('savetowallet');
    expect(claims.payload.genericObjects[0].id).toBe(obj.id);
    expect(googleWalletSaveUrl('JWT')).toBe(`${GOOGLE_WALLET_SAVE_URL}JWT`);
  });

  it('serial del pase estable por usuario', () => {
    expect(walletPassSerial('11111111-2222-ada', 'Ada')).toBe('rfr-ld-11111111-ada');
  });
});

// ---------------------------------------------------------------
describe('Fase 8 — Edge Functions presentes y con verificación de firma/auth', () => {
  it('existen las 4 edge functions con sus guards', () => {
    const base = path.join(ROOT, 'supabase/functions');
    const webhook = fs.readFileSync(path.join(base, 'stripe-webhook/index.ts'), 'utf8');
    expect(webhook).toContain('Stripe-Signature');
    expect(webhook).toContain('STRIPE_WEBHOOK_SECRET');
    expect(webhook).toContain('stripe_internal_mark_event'); // idempotencia
    expect(webhook).toContain('crypto.subtle');

    const checkout = fs.readFileSync(path.join(base, 'create-stripe-checkout/index.ts'), 'utf8');
    expect(checkout).toContain('VERIFIED_MEMBER_15GENG'); // compuerta legal antes de pagar
    expect(checkout).toContain('configured: false');
    expect(checkout).toContain('user_id');
    expect(checkout).toContain('idempotency_key');

    const pass = fs.readFileSync(path.join(base, 'generate-wallet-pass/index.ts'), 'utf8');
    expect(pass).toContain('NEED_LEVEL_C_2');
    expect(pass).toContain('wallet_display_name_mode');
    expect(pass).toContain('pay.google.com/gp/v/save/');

    const crons = fs.readFileSync(path.join(base, 'run-maintenance-crons/index.ts'), 'utf8');
    expect(crons).toContain('CRON_SECRET');
    expect(crons).toContain('run_monthly_soft_entropy');
    expect(crons).toContain('run_seedling_90d_rollback');
    expect(crons).toContain('release_matured_pending_echoes');
    expect(crons).toContain('RESEND_API_KEY');
  });
});

// ---------------------------------------------------------------
describe('Fase 8 — Paridad de locales phase8 (de/es/en/fr)', () => {
  const flatten = (obj, prefix = '') =>
    Object.keys(obj).reduce((acc, k) => {
      const pre = prefix ? prefix + '.' : '';
      if (obj[k] && typeof obj[k] === 'object' && !Array.isArray(obj[k])) Object.assign(acc, flatten(obj[k], pre + k));
      else acc[pre + k] = obj[k];
      return acc;
    }, {});

  it('las 4 locales tienen las mismas claves phase8', () => {
    const d = Object.keys(flatten(de.phase8));
    const e = Object.keys(flatten(es.phase8));
    const n = Object.keys(flatten(en.phase8));
    const f = Object.keys(flatten(fr.phase8));
    expect(d.length).toBeGreaterThan(10);
    expect(new Set([...d, ...e, ...n, ...f]).size).toBe(d.length);
  });
});
