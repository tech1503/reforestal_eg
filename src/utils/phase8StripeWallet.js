/**
 * Fase 8 — Lógica pura (espejo testeable) de:
 *  - Pasarela Stripe (Checkout) con regla de contrafinanciación del 80 % NETO
 *    (Deep-Dive Cap. 2.1): neto real = bruto − IVA (19 % incluido) − fee Stripe
 *    (1,5 % + 0,25 €). Las Edge Functions usan estos mismos cálculos.
 *  - Idempotencia de webhooks (`stripe_webhook_events`, clave = event.id Stripe).
 *  - Pases nativos Apple Wallet (.pkpass) y Google Wallet (JWT firmado).
 *  - Resultado post-checkout (`?checkout=success|cancel`).
 *
 * El servidor (Supabase Staging zbpdmynzossclbkoisgx) es la fuente de verdad;
 * este módulo calcula la misma matemática en el cliente para UI y tests.
 */
import { SUBSCRIPTION_PLANS, dm2ToM2 } from '@/utils/phase6WalletTruequeGovernance';
import { walletDisplayName, shortLinkFor, APP_URL } from '@/utils/phase4Phygital';
import { getPlans, findPlan } from '@/utils/phase95SystemConfig';

// ---------------------------------------------------------------
// Stripe — constantes de liquidación (idénticas en la Edge Function)
// ---------------------------------------------------------------
export const STRIPE_FEE_PCT = 0.015;        // 1,5 % sobre el bruto
export const STRIPE_FEE_FIXED_EUR = 0.25;   // 0,25 € fijo por transacción
export const IVA_PCT = 0.19;                // IVA alemán 19 % (incluido en el precio)
export const CONTRAFINANCING_NET_PCT = 0.80; // regla 80 % neto (Deep-Dive Cap. 2.1)

export const round2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;

/** Fee que se queda Stripe sobre un bruto en EUR. */
export const stripeFeeEur = (brutoEur) => round2(Number(brutoEur) * STRIPE_FEE_PCT + STRIPE_FEE_FIXED_EUR);

/** IVA incluido en un bruto (el precio mostrado ya lleva IVA). */
export const ivaIncludedEur = (brutoEur) => round2((Number(brutoEur) * IVA_PCT) / (1 + IVA_PCT));

/**
 * Liquidación real de un cobro Stripe:
 *   neto = bruto − IVA − fee Stripe
 *   neto80 = 80 % del neto → contrafinanciación (regla 80 % neto)
 */
export const stripeSettlement = (brutoEur) => {
  const bruto = round2(brutoEur);
  const iva = ivaIncludedEur(bruto);
  const stripeFee = stripeFeeEur(bruto);
  const net = round2(bruto - iva - stripeFee);
  return { bruto, iva, stripeFee, net, neto80: round2(net * CONTRAFINANCING_NET_PCT) };
};

// ---------------------------------------------------------------
// Planes — m² directos por plan (desde subscription_plans vía config;
// fallback: SUBSCRIPTION_PLANS solo para tests sin red)
// ---------------------------------------------------------------
/** dm²/mes que dispersa cada plan (subscription_plans.direct_m2_monthly × dm2_per_m2). */
export const planDm2PerMonth = (planName, cfg = null) => {
  if (cfg) {
    const p = findPlan(cfg, planName);
    return p ? p.dm2PerMonth : null;
  }
  const p = SUBSCRIPTION_PLANS.find((x) => x.plan === planName);
  return p ? p.dm2PerMonth : null;
};

/** m² directos del plan (Explorador/a 1 · Guardián/a 4 · Campeón/a 15 · Paladín/a 30). */
export const planM2 = (planName, cfg = null) => {
  const dm2 = planDm2PerMonth(planName, cfg);
  return dm2 == null ? null : dm2ToM2(dm2, cfg);
};

/** Lista viva de planes activos (subscription_plans) para la UI. */
export const plansFromConfig = (cfg) => getPlans(cfg);

// ---------------------------------------------------------------
// create-stripe-checkout — payload y validación
// ---------------------------------------------------------------
export const CHECKOUT_MODES = ['subscription', 'trueque_eur', 'sponsor_pool_eur'];

export const isCheckoutMode = (m) => CHECKOUT_MODES.includes(m);

/**
 * Construye el body validado para la Edge Function `create-stripe-checkout`.
 * El user_id viaja en el JWT; aquí solo viaja la clave de idempotencia.
 */
export const buildCheckoutPayload = ({
  mode, plan = null, productId = null, quantity = null, amountEur = null,
  successUrl, cancelUrl, userId = 'anon', cfg = null,
}) => {
  if (!isCheckoutMode(mode)) throw new Error(`INVALID_MODE: ${mode}`);
  if (!successUrl || !cancelUrl) throw new Error('SUCCESS_CANCEL_URLS_REQUIRED');
  const payload = {
    mode,
    plan: mode === 'subscription' ? plan : null,
    productId: mode === 'trueque_eur' ? productId : null,
    quantity: mode === 'trueque_eur' ? Math.max(1, Number(quantity) || 1) : null,
    amountEur: mode !== 'subscription' ? round2(amountEur) : null,
    successUrl,
    cancelUrl,
    idempotency_key: `stripe:${mode}:${userId}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`,
  };
  if (mode === 'subscription' && !planDm2PerMonth(plan, cfg)) throw new Error('INVALID_PLAN');
  if (mode !== 'subscription' && !(payload.amountEur > 0)) throw new Error('AMOUNT_EUR_REQUIRED');
  if (mode === 'trueque_eur' && !productId) throw new Error('PRODUCT_ID_REQUIRED');
  return payload;
};

/** Formato de la clave de idempotencia generada por el cliente. */
export const isValidIdempotencyKey = (k) =>
  typeof k === 'string' && /^stripe:(subscription|trueque_eur|sponsor_pool_eur):.+:\d+:[a-z0-9]+$/.test(k);

/** Resultado post-checkout en la URL (`?checkout=success|cancel`). */
export const parseCheckoutResult = (search = '') => {
  const q = new URLSearchParams(String(search).replace(/^\?/, ''));
  const v = q.get('checkout');
  return v === 'success' || v === 'cancel' ? v : null;
};

// ---------------------------------------------------------------
// Pases Wallet — Apple (.pkpass) y Google (Save to Google Wallet)
// ---------------------------------------------------------------
export const WALLET_PASS_TYPE_ID = 'pass.com.reforestaleg.landdollar';
export const WALLET_TEAM_ID = 'REFRSTLEG';
export const WALLET_ORG_NAME = 'Reforestal eG';
export const WALLET_PASS_DESCRIPTION = 'Land-Dollar — 1 dm² · Reforestal eG';
export const GOOGLE_WALLET_CLASS_ID = 'reforestal.landdollar.v1';
export const GOOGLE_WALLET_SAVE_URL = 'https://pay.google.com/gp/v/save/';

/** Nombre visible en el pase según el modo elegido por el socio. */
export const resolveWalletDisplayName = (profile = {}, mode = 'NICKNAME') =>
  walletDisplayName({ name: profile?.name, nickname: profile?.nickname }, mode);

/** Normaliza el enlace del QR: si ya es URL absoluta (www.reforest.al/...) se usa tal cual. */
export const asQrUrl = (link) => (/^https?:\/\//i.test(String(link || '')) ? String(link) : `https://${link}`);

/**
 * pass.json oficial de Apple Wallet (tipo generic).
 * Sin cifras dinámicas (sin campos que requieran push updates): solo identidad
 * + QR del enlace canónico https://www.reforest.al/[nickname] + logo circular.
 */
export const buildApplePassJson = ({ serialNumber, displayName, link, passTypeId = WALLET_PASS_TYPE_ID, teamId = WALLET_TEAM_ID }) => ({
  formatVersion: 1,
  passTypeIdentifier: passTypeId,
  teamIdentifier: teamId,
  serialNumber,
  organizationName: WALLET_ORG_NAME,
  description: WALLET_PASS_DESCRIPTION,
  logoText: WALLET_ORG_NAME,
  foregroundColor: 'rgb(244, 241, 234)',
  backgroundColor: 'rgb(26, 22, 18)',
  labelColor: 'rgb(163, 201, 168)',
  generic: {
    headerFields: [{ key: 'org', label: 'Reforestal eG', value: 'Land-Dollar · 1 dm²' }],
    primaryFields: [{ key: 'holder', label: 'Socio/a', value: displayName }],
    secondaryFields: [{ key: 'link', label: 'Enlace', value: link }],
    auxiliaryFields: [{ key: 'motto', label: 'Lema', value: 'IN SOIL WE TRUST' }],
    backFields: [
      { key: 'about', label: 'Acerca de', value: `${WALLET_ORG_NAME} — ${WALLET_PASS_DESCRIPTION}. Enlace canónico: ${asQrUrl(link)}` },
    ],
    barcode: { format: 'PKBarcodeFormatQR', message: asQrUrl(link), messageEncoding: 'iso-8859-1', altText: link },
  },
});

/** Objeto genérico de Google Wallet (classId completo = issuerId.sufijo). */
export const buildGoogleWalletObject = ({ objectId, issuerId = 'reforestaleg', classId = GOOGLE_WALLET_CLASS_ID, displayName, link }) => ({
  id: objectId,
  classId: `${issuerId}.${classId}`,
  state: 'active',
  heroImage: {
    sourceUri: { uri: `${APP_URL}/assets/logo-dorado.png` },
    contentDescription: 'Logo circular Reforestal eG',
  },
  textModulesData: [
    { id: 'holder', header: 'Socio/a', body: displayName },
    { id: 'link', header: 'Enlace canónico', body: asQrUrl(link) },
  ],
  barcode: { type: 'QR_CODE', value: asQrUrl(link), alternateText: link },
  hexBackgroundColor: '#1A1612',
});

/** Claim JWT para Save to Google Wallet (firmado RS256 en la Edge Function). */
export const buildGoogleWalletJwtClaims = ({ issuer, objectId, classId = GOOGLE_WALLET_CLASS_ID, displayName, link }) => ({
  iss: issuer,
  aud: 'google',
  typ: 'savetowallet',
  origins: [APP_URL],
  payload: {
    genericObjects: [buildGoogleWalletObject({ objectId, classId, displayName, link })],
  },
});

export const googleWalletSaveUrl = (jwt) => `${GOOGLE_WALLET_SAVE_URL}${jwt}`;

/** Serial estable del pase por socio (un pase por usuario, sin push updates). */
export const walletPassSerial = (userId, nickname) =>
  `rfr-ld-${(userId || 'anon').slice(0, 8)}-${String(nickname || 'start').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

export const walletPassObjectId = (userId, issuerId = 'reforestaleg', classId = GOOGLE_WALLET_CLASS_ID) =>
  `${issuerId}.${classId}.${userId}`;

export const shortLinkOf = (nicknameOrCode) => shortLinkFor(nicknameOrCode || 'start');
