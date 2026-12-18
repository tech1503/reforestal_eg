/**
 * Fase 4 — Capa Phygital: lógica pura (espejo testeable de las reglas
 * normativas del Master-Spezifikation Cap. 3.2 / Módulo III y de los RPCs
 * de supabase/migrations/2026112402xxxx/40000.
 *
 * El servidor (Supabase Staging) es siempre la fuente de verdad; este módulo
 * solo calcula la misma matemática en el cliente para routing, UI y tests.
 */

// ---------------------------------------------------------------
// Paleta bio-digital (Master-Spezifikation)
// ---------------------------------------------------------------
export const PHYGITAL_COLORS = {
  humus: '#1A1612',
  forest: '#2E4F3E',
  sprout: '#A3C9A8',
  bone: '#F4F1EA',
};

// Geometría del billete físico Land-Dollar: 15 x 6,4 cm => 2,34 : 1
export const LAND_DOLLAR_ASPECT = 2.34;

// ---------------------------------------------------------------
// Dominio oficial de producción (Fase 10): SIEMPRE www.reforest.al
// ---------------------------------------------------------------
export const PROD_APP_URL = 'https://www.reforest.al';

// ---------------------------------------------------------------
// PRELAUNCH-HOTFIX — fuente única del dominio público:
// VITE_PUBLIC_SITE_URL || VITE_APP_URL, sin barra final y NUNCA
// localhost/127.0.0.1 (si el valor apunta a un host local de dev,
// cae automáticamente al dominio real de producción).
// ---------------------------------------------------------------
const RAW_APP_URL = String(
  (typeof import.meta !== 'undefined' && import.meta.env &&
    (import.meta.env.VITE_PUBLIC_SITE_URL || import.meta.env.VITE_APP_URL)) || 'https://www.reforest.al'
).replace(/\/+$/, '');
const LOCAL_HOST_RE = /localhost|127\.0\.0\.1/i;

export const APP_URL = LOCAL_HOST_RE.test(RAW_APP_URL) ? PROD_APP_URL : RAW_APP_URL;

/** URL canónica absoluta de un código/nickname: https://www.reforest.al/[code] */
export const appUrlFor = (code) => `${APP_URL}/${normalizeQrCode(code)}`;

// URL pública centralizada para mostrar/copiar (admin + enlaces de usuario):
// alias seguro de APP_URL, jamás localhost.
export const PUBLIC_APP_URL = APP_URL;

/** URL pública para mostrar/copiar (nunca localhost): https://www.reforest.al/[code] */
export const publicUrlFor = (code) => `${PUBLIC_APP_URL}/${normalizeQrCode(code)}`;

/**
 * Actualiza dinámicamente <link rel="canonical"> en document.head hacia
 * https://www.reforest.al/[code] (SEO producción; nunca localhost).
 */
export const setCanonicalUrl = (code) => {
  if (typeof document === 'undefined') return;
  try {
    const href = `${PROD_APP_URL}/${normalizeQrCode(code)}`;
    let link = document.head.querySelector('link[rel="canonical"]');
    if (!link) {
      link = document.createElement('link');
      link.setAttribute('rel', 'canonical');
      document.head.appendChild(link);
    }
    link.setAttribute('href', href);
  } catch { /* head no disponible (SSR/tests) */ }
};

// ---------------------------------------------------------------
// PRELAUNCH-FIX ea11 — captura de escaneos QR (log_qr_scan):
// clave de visitante persistente + dedup por pestaña (sessionStorage).
// ---------------------------------------------------------------
export const VISITOR_SESSION_KEY = 'rfr_vsk';
export const SCAN_LOG_PREFIX = 'rfr_scan_logged_';

/** Clave de sesión del visitante (localStorage rfr_vsk, 1 por navegador). */
export const getVisitorSessionKey = () => {
  try {
    let k = localStorage.getItem(VISITOR_SESSION_KEY);
    if (!k) {
      k = (typeof crypto !== 'undefined' && crypto.randomUUID)
        ? crypto.randomUUID()
        : `v-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(VISITOR_SESSION_KEY, k);
    }
    return k;
  } catch {
    return `anon-${Date.now()}`;
  }
};

/** ¿Esta pestaña ya registró el escaneo de este código? */
export const wasScanLogged = (code) => {
  try {
    return sessionStorage.getItem(`${SCAN_LOG_PREFIX}${normalizeQrCode(code)}`) === '1';
  } catch {
    return false;
  }
};

/** Marca el código como escaneado en esta pestaña (dedup por pestaña). */
export const markScanLogged = (code) => {
  try {
    sessionStorage.setItem(`${SCAN_LOG_PREFIX}${normalizeQrCode(code)}`, '1');
  } catch { /* storage no disponible */ }
};

// ---------------------------------------------------------------
// Router universal www.reforest.al/[code]
// ---------------------------------------------------------------
export const LAND_DOLLAR_SHORT_RE = /^[A-Za-z0-9]{4,5}$/;
export const ANASTOMOSIS_TOKEN_PREFIX = 'an_';

export const normalizeQrCode = (code) => {
  if (!code) return '';
  try {
    return decodeURIComponent(String(code)).trim();
  } catch {
    return String(code).trim();
  }
};

export const isLandDollarShortCode = (code) => LAND_DOLLAR_SHORT_RE.test(normalizeQrCode(code));
export const isAnastomosisToken = (code) => normalizeQrCode(code).toLowerCase().startsWith(ANASTOMOSIS_TOKEN_PREFIX);

/**
 * Decide la acción del router universal a partir del resultado de
 * resolve_qr_code y el contexto del visitante.
 *
 * @param {object|null} resolved  fila JSON de resolve_qr_code
 * @param {object} ctx            { isAuthenticated, viewerCommunityXp }
 * @returns {{action:string, code:string, meta:object}}
 *   action: 'golden_hour' | 'claim_ld' | 'anastomose' | 'level_gate'
 */
export const resolveQrRoute = (resolved, ctx = {}) => {
  const code = normalizeQrCode(resolved?.code || ctx.code || '');
  const isAuthenticated = !!ctx.isAuthenticated;
  const viewerCLevel = xpLevelFromXp(Number(ctx.viewerCommunityXp) || 0);

  if (!resolved || resolved.type === 'unknown') {
    return { action: 'golden_hour', code, meta: { unknown: true } };
  }

  if (resolved.type === 'land_dollar') {
    if (isAuthenticated && resolved.token_status === 'POOL') {
      return { action: 'claim_ld', code, meta: { token_status: resolved.token_status } };
    }
    // visitante anónimo o billete ya asignado: atribución + Golden Hour
    return { action: 'golden_hour', code, meta: { land_dollar: resolved.token_status || null } };
  }

  if (resolved.type === 'nickname' || resolved.type === 'anastomosis') {
    if (!isAuthenticated) {
      return { action: 'golden_hour', code, meta: { sponsor_code: code } };
    }
    const targetCan = resolved.type === 'nickname' ? resolved.can_anastomose !== false : true;
    if (viewerCLevel < 4 || !targetCan) {
      return {
        action: 'level_gate',
        code,
        meta: { viewerCommunityLevel: viewerCLevel, viewerCommunityXp: Number(ctx.viewerCommunityXp) || 0, needXp: 250, partnerId: resolved.user_id || null },
      };
    }
    return { action: 'anastomose', code, meta: { partnerId: resolved.user_id || null } };
  }

  if (resolved.type === 'campaign') {
    return { action: 'golden_hour', code, meta: { campaign: resolved } };
  }

  return { action: 'golden_hour', code, meta: { unknown: true } };
};

/** Persiste el contexto de atribución para el onboarding (<500 ms). */
export const ATTRIBUTION_KEY = 'rfr_attribution';
let memoryAttribution = null; // fallback cuando no hay Web Storage (SSR/tests/modo privado)

export const persistAttribution = (code, resolved = null) => {
  const payload = {
    code: normalizeQrCode(code),
    resolved: resolved || null,
    ts: Date.now(),
  };
  memoryAttribution = payload;
  try {
    sessionStorage.setItem(ATTRIBUTION_KEY, JSON.stringify(payload));
    localStorage.setItem('reforestal_ref', payload.code);
  } catch { /* storage no disponible (modo privado) */ }
  return payload;
};

export const readAttribution = () => {
  try {
    const raw = (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(ATTRIBUTION_KEY))
      || (typeof localStorage !== 'undefined' && localStorage.getItem(ATTRIBUTION_KEY));
    if (raw) return JSON.parse(raw);
  } catch { /* storage no disponible */ }
  return memoryAttribution;
};

/**
 * Limpia la atribución persistida. SOLO debe llamarse tras la confirmación
 * exitosa del backend (signUp/onboarding): mientras tanto el código de
 * invitación debe seguir disponible para reintentos (C6).
 */
export const clearAttribution = () => {
  memoryAttribution = null;
  try {
    sessionStorage.removeItem(ATTRIBUTION_KEY);
    sessionStorage.removeItem('pending_referral_code');
    localStorage.removeItem(ATTRIBUTION_KEY);
    localStorage.removeItem('reforestal_ref');
  } catch { /* storage no disponible */ }
};

// ---------------------------------------------------------------
// Niveles XP (espejo de xp_level_thresholds / get_xp_level)
// ---------------------------------------------------------------
export const XP_LEVEL_THRESHOLDS = [
  { level: 1, xp: 0 },
  { level: 2, xp: 40 },
  { level: 3, xp: 120 },
  { level: 4, xp: 250 },
  { level: 5, xp: 450 },
  { level: 6, xp: 750 },
  { level: 7, xp: 1150 },
  { level: 8, xp: 1700 },
  { level: 9, xp: 2400 },
  { level: 10, xp: 3300 },
];

export const xpLevelFromXp = (xp) => {
  let lvl = 1;
  for (const t of XP_LEVEL_THRESHOLDS) {
    if (xp >= t.xp) lvl = t.level;
  }
  return lvl;
};

// Pilares: códigos de UI (A/D/C) <-> columnas user_xp (environment/data/community)
export const PILLAR_DB = { A: 'environment', D: 'data', C: 'community' };
export const PILLAR_FROM_DB = { environment: 'A', data: 'D', community: 'C' };

// ---------------------------------------------------------------
// Golden Hour — matemática exacta (Módulo III Cap. 2.3 + Nivel 1a/1b/1c)
// ---------------------------------------------------------------
export const GOLDEN_HOUR = {
  initialDm2: 1,
  actorPoints: 50,        // +15 genesis aparcados +10 paso 3 +15 misión 1b +10 misión 1c
  sponsorPoints: 25,      // +12,5 paso 3 +7,5 misión 1b +5,0 misión 1c
  genesisParkedPoints: 15,
  step3ActorPoints: 10,
  mission1bActorPoints: 15,
  mission1cActorPoints: 10,
  step3SponsorPoints: 12.5,
  mission1bSponsorPoints: 7.5,
  mission1cSponsorPoints: 5,
  genesisBaseXpA: 20,
  genesisPerChoiceXp: 5,
  step3XpC: 35,          // +20 rooting +15 genesis parked release
  mission1bXp: { C: 25, D: 25 },
  mission1cXp: { A: 25, D: 25 },
  level2MinXp: 45,        // Nivel 2 en las 3 columnas exige >= 45 XP
};

/** Las 3 preguntas exactas de comparación por pares (Módulo III Cap. 2.3). */
export const GENESIS_PAIRWISE = [
  {
    id: 'p1',
    axis: 'A vs D',
    options: [
      { pillar: 'A', xp: 5, main: 'm² medibles & biodiversidad', hint: 'Suelo vivo quantified en dm²/m² y biodiversidad real.' },
      { pillar: 'D', xp: 5, main: 'Transparencia financiera eG', hint: 'Datos abiertos, contratos y libro de socios trazables.' },
    ],
  },
  {
    id: 'p2',
    axis: 'C vs D',
    options: [
      { pillar: 'C', xp: 5, main: 'Pequeños retos & red', hint: 'Misiones, apretones de manos y red micelial viva.' },
      { pillar: 'D', xp: 5, main: 'Revisar datos & contratos', hint: 'Gobernanza, votos y revisión de la documentación.' },
    ],
  },
  {
    id: 'p3',
    axis: 'A vs C',
    options: [
      { pillar: 'A', xp: 5, main: 'Retorno de biodiversidad / biochar', hint: 'A un año: suelo fértil y secuestro de carbono medible.' },
      { pillar: 'C', xp: 5, main: 'Comunidad global micelial', hint: 'A un año: una red viva de personas que se cuidan.' },
    ],
  },
];

/**
 * Calcula el balance exacto de la Golden Hour (Día 1) dado el set de pilares
 * elegidos en las 3 preguntas por pares.
 * Devuelve puntos, XP por pilar y niveles; allLevel2 = true si las 3 columnas
 * alcanzan Nivel 2 (>= 45 XP en A, D y C).
 */
export const goldenHourBalance = (chosenPillars = []) => {
  const g = GOLDEN_HOUR;
  const xp = { A: g.genesisBaseXpA, D: 0, C: g.step3XpC };
  for (const p of chosenPillars) {
    if (xp[p] !== undefined) xp[p] += g.genesisPerChoiceXp;
  }
  xp.C += g.mission1bXp.C;
  xp.D += g.mission1bXp.D + g.mission1cXp.D;
  xp.A += g.mission1cXp.A;

  const levels = { A: xpLevelFromXp(xp.A), D: xpLevelFromXp(xp.D), C: xpLevelFromXp(xp.C) };
  const allLevel2 = ['A', 'D', 'C'].every((p) => xp[p] >= g.level2MinXp && levels[p] >= 2);

  return {
    initialDm2: g.initialDm2,
    actorPoints: g.actorPoints,
    sponsorPoints: g.sponsorPoints,
    xp,
    levels,
    allLevel2,
  };
};

/** p_answers para submit_genesis_quest (pilares DB: environment/data/community). */
export const genesisAnswersPayload = (chosenPillars = []) => {
  const out = {};
  chosenPillars.forEach((p, i) => { out[`q${i + 1}`] = PILLAR_DB[p] || p; });
  return out;
};

// ---------------------------------------------------------------
// Stop-Loss / Regulador (cascada idéntica a complete_step3_rooting)
// ---------------------------------------------------------------
export const STOP_LOSS_STEPS = Array.from({ length: 31 }, (_, i) => i * 100); // 0,100,...,3000
export const STOP_LOSS_PRIORITIES = ['prepaid_ld_credits', 'personal_ld_points_cap', 'community_safety_net_fifo'];

/**
 * Cascada Stop-Loss del padrino (1 dm² = 100 P):
 *  1. prepaid_ld_credits (créditos prepagados)
 *  2. personal_ld_points_cap vía LIFO (si cap >= 100 y wallet >= 100)
 *  3. red de seguridad comunitaria FIFO (sponsor_pool_queue, cero deudas)
 */
export const stopLossCascade = ({ prepaid = 0, cap = 0, wallet = 0 }) => {
  if (prepaid > 0) return 'prepaid';
  if (cap >= 100 && wallet >= 100) return 'points_cap';
  return 'fifo_pool';
};

// ---------------------------------------------------------------
// Anastomose (Digitaler Handschlag) — ventana 60 s + escala "3 + 27"
// ---------------------------------------------------------------
export const ANASTOMOSIS_WINDOW_S = 60;
export const ANASTOMOSIS_LEVEL_REQUIRED = 4;   // Community Nivel >= 4
export const ANASTOMOSIS_LEVEL_XP = 250;
export const PAIR_COOLDOWN_DAYS = 30;          // Stammtisch-Refresh

export const challengeRequired = (elapsedS, windowS = ANASTOMOSIS_WINDOW_S) => Number(elapsedS) > Number(windowS || ANASTOMOSIS_WINDOW_S);

/** Escala 3 + 27: 1-3 apretones/mes, 4-30, 31+. */
export const anastomosisScale = (monthCount) => {
  const n = Number(monthCount) || 0;
  if (n < 3) return { tier: '1-3', actorPoints: 10, networkPoints: 10, xpC: 25 };
  if (n < 30) return { tier: '4-30', actorPoints: 2, networkPoints: 2, xpC: 10 };
  return { tier: '31+', actorPoints: 0, networkPoints: 0, xpC: 5 };
};

// ---------------------------------------------------------------
// Land-Dollar físico: rango Base62 p. ej. a7X1–a7X5
// ---------------------------------------------------------------
export const parseLdRange = (input) => {
  const raw = normalizeQrCode(input).replace(/[–—]/g, '-');
  const parts = raw.split('-').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 1 && LAND_DOLLAR_SHORT_RE.test(parts[0])) return [parts[0]];
  if (parts.length !== 2) return null;
  const m1 = parts[0].match(/^(.*?)(\d+)$/);
  const m2 = parts[1].match(/^(.*?)(\d+)$/);
  if (!m1 || !m2 || m1[1] !== m2[1]) return null;
  const start = parseInt(m1[2], 10);
  const end = parseInt(m2[2], 10);
  if (!(start < end) || end - start > 50) return null;
  const out = [];
  for (let n = start; n <= end; n++) out.push(`${m1[1]}${n}`);
  return out;
};

// ---------------------------------------------------------------
// Tarjeta Wallet — modo de nombre visible
// ---------------------------------------------------------------
export const WALLET_NAME_MODES = ['NICKNAME', 'FULL_NAME', 'ANONYMOUS'];

export const walletDisplayName = (profile = {}, mode = 'NICKNAME') => {
  switch (mode) {
    case 'FULL_NAME':
      return (profile.name || '').trim() || (profile.nickname ? `@${profile.nickname}` : 'Reforestal eG');
    case 'ANONYMOUS':
      return 'Miembro del micelio';
    case 'NICKNAME':
    default:
      return profile.nickname ? `@${profile.nickname}` : 'Reforestal eG';
  }
};

/** Enlace canónico del socio (Fase 10: dominio oficial www.reforest.al). */
export const shortLinkFor = (nicknameOrCode) => appUrlFor(nicknameOrCode);

/** Botones de compartir en 1 clic. */
export const buildShareTargets = (url) => {
  const u = encodeURIComponent(url);
  return {
    whatsapp: `https://wa.me/?text=${u}`,
    telegram: `https://t.me/share/url?url=${u}`,
    copy: url,
  };
};
