/**
 * Fase 5 — Motor de Misiones 4 bloques + Olas 2–4 + Skill-Tree + D2D.
 *
 * Lógica pura (espejo testeable de las reglas del servidor en
 * supabase/migrations/20261124050000_phase5_missions_skilltree_d2d.sql).
 * El servidor (Supabase Staging) es siempre la fuente de verdad.
 */
import { XP_LEVEL_THRESHOLDS, xpLevelFromXp, PILLAR_DB, PILLAR_FROM_DB } from '@/utils/phase4Phygital';
import { xpThresholdsCfg } from '@/utils/phase95SystemConfig';

export { XP_LEVEL_THRESHOLDS, xpLevelFromXp, PILLAR_DB, PILLAR_FROM_DB };

// ---------------------------------------------------------------
// Skill-Tree: 10 niveles (0 .. 3.300 XP) y bono único por nivel
// (espejo de xp_level_thresholds.level_up_bonus_points; fallback para tests)
// ---------------------------------------------------------------
export const LEVEL_BONUS_POINTS = {
  1: 0, 2: 15, 3: 20, 4: 25, 5: 35, 6: 45, 7: 55, 8: 65, 9: 80, 10: 100,
};

export const PILLARS = {
  A: { code: 'A', db: 'environment', labelKey: 'phase5.pillars.A', icon: 'leaf' },
  D: { code: 'D', db: 'data', labelKey: 'phase5.pillars.D', icon: 'database' },
  C: { code: 'C', db: 'community', labelKey: 'phase5.pillars.C', icon: 'network' },
};

/** Estado de un nodo del skill-tree para un pilar con xp acumulada. */
export const skillNodeState = (xp, cfg = null) => {
  const thresholds = cfg ? xpThresholdsCfg(cfg) : XP_LEVEL_THRESHOLDS.map((t) => ({ level: t.level, xp: t.xp, bonus: LEVEL_BONUS_POINTS[t.level] || 0 }));
  const level = cfg ? thresholds.reduce((lvl, t) => (Number(xp) >= t.xp ? t.level : lvl), 1) : xpLevelFromXp(xp);
  const cur = thresholds.find((t) => t.level === level);
  const next = thresholds.find((t) => t.level === level + 1);
  const span = next ? next.xp - cur.xp : 0;
  const into = next ? xp - cur.xp : 0;
  return {
    level,
    xp,
    nextXp: next ? next.xp : null,
    progress: next && span > 0 ? Math.min(1, into / span) : 1,
    levelUpBonus: (cur?.bonus ?? LEVEL_BONUS_POINTS[level]) || 0,
    nextLevelUpBonus: next ? (next.bonus ?? LEVEL_BONUS_POINTS[next.level] ?? 0) : null,
    maxed: !next,
  };
};

/** Capacidades reales desbloqueadas por nivel (Skill-Tree). */
export const levelCapability = (pillar, level) => {
  if (pillar === 'A' && level >= 3) return 'phase5.capabilities.map_pastaza';
  if (pillar === 'C' && level >= 4) return 'phase5.capabilities.anastomosis';
  if (pillar === 'D' && level >= 3) return 'phase5.capabilities.transparency';
  if (level >= 3) return 'phase5.capabilities.field_pioneer';
  return null;
};

// ---------------------------------------------------------------
// Reproductor de misiones de 4 bloques
// ---------------------------------------------------------------
export const BLOCK_TYPES = ['impulse_choice', 'regulator_100', 'star_barometer', 'co_creation'];

export const isRegulatorUi = (uiType) => uiType === 'percent_regulator' || uiType === 'circular_slider';
export const isStarUi = (uiType) => uiType === 'star_barometer' || uiType === 'scale_5';

/** Suma de reguladores (lineales o circulares SVG) debe ser exactamente 100%. */
export const regulatorSum = (values = {}) =>
  Object.values(values || {}).reduce((a, b) => a + (Number(b) || 0), 0);

export const isRegulatorValid = (values = {}) => regulatorSum(values) === 100;

/** Caja de Co-Creación: mínimo 15 caracteres (ambas fases o el texto libre). */
export const MIN_COCREATION_CHARS = 15;

export const textLengthOk = (text, min = MIN_COCREATION_CHARS) =>
  String(text || '').trim().length >= min;

export const isTwoPhaseValid = (value, min = MIN_COCREATION_CHARS) => {
  const v = value && typeof value === 'object' ? value : { phase1: '', phase2: '' };
  return textLengthOk(v.phase1, min) || textLengthOk(v.phase2, min);
};

/**
 * Archivo Vivo: calcula qué pasos cambiaron entre la respuesta previa y la
 * nueva. NUNCA se vuelve a acreditar puntos ni XP (el servidor también lo
 * garantiza: update_mission_opinion no otorga recompensas).
 */
export const diffOpinionShifts = (oldResponses = {}, newResponses = {}) => {
  const shifts = [];
  const keys = new Set([...Object.keys(newResponses || {}), ...Object.keys(oldResponses || {})]);
  for (const k of keys) {
    const o = JSON.stringify(oldResponses?.[k] ?? null);
    const n = JSON.stringify(newResponses?.[k] ?? null);
    if (o !== n) shifts.push({ step_index: Number(k), old_value: oldResponses?.[k] ?? null, new_value: newResponses?.[k] ?? null });
  }
  return { shifts, points_awarded: 0, xp_awarded: 0 };
};

// ---------------------------------------------------------------
// Olas / Niveles — catálogo de 30 días
// ---------------------------------------------------------------
export const WAVE_ROLL_SIZE = 2; // Nivel 2: "siempre 2 abiertas"

/**
 * Rodillo Nivel 2: exactamente 2 misiones de Ola 2 abiertas a la vez,
 * sin candados, hasta terminar las 4 (2.1–2.4).
 */
export const waveTwoOpenMissions = (wave2Missions = [], completedIds = new Set()) => {
  const open = (wave2Missions || [])
    .filter((m) => m.mission_code !== '2.5' && !completedIds.has(m.id))
    .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  if (open.length <= WAVE_ROLL_SIZE) return { active: open, waiting: [] };
  return { active: open.slice(0, WAVE_ROLL_SIZE), waiting: open.slice(WAVE_ROLL_SIZE) };
};

/** Hito 100 Puntos (Misión 2.5): se despliega al completar 2.1–2.4 o superar 100 P. */
export const HITO_MISSION_CODE = '2.5';
export const HITO_POINTS = 100;

export const hitoUnlocked = (wave2Missions = [], completedIds = new Set(), points = 0) => {
  const core = (wave2Missions || []).filter((m) => m.mission_code !== HITO_MISSION_CODE);
  const allCoreDone = core.length > 0 && core.every((m) => completedIds.has(m.id));
  return allCoreDone || Number(points) >= HITO_POINTS;
};

/** Los 3 caminos del Hito 100 Puntos (sin presión). */
export const HITO_PATHS = [
  { id: 'harvest', icon: 'sprout', labelKey: 'phase5.hito.path_harvest' },
  { id: 'gift', icon: 'gift', labelKey: 'phase5.hito.path_gift' },
  { id: 'save', icon: 'lock', labelKey: 'phase5.hito.path_save' },
];

// ---------------------------------------------------------------
// Buy-In LIFO (Nivel 3 / Nivel 4)
// ---------------------------------------------------------------
/**
 * Precio del buy-in: 50% de la recompensa bruta (campo buy_in_points sembrado;
 * si es 0, ceil(reward / 2)).
 *  - Nivel 3: paga 16 P brutos, buy-in 8 P → +8 P netos + 30 XP.
 *  - Nivel 4: paga 25 P brutos, buy-in 5–10 P → +15 a +20 P netos + 50 XP.
 */
export const buyInQuote = (mission) => {
  const gross = Math.max(0, Math.floor(Number(mission?.impact_credit_reward) || 0));
  const cost = mission?.buy_in_points > 0
    ? Number(mission.buy_in_points)
    : Math.ceil(gross * 0.5);
  return {
    gross,
    cost,
    net: gross - cost,
    xp: xpSum(mission?.xp_rewards),
    wave: mission?.wave_number ?? null,
  };
};

export const xpSum = (xpRewards = {}) =>
  Object.values(xpRewards || {}).reduce((a, b) => a + (Number(b) || 0), 0);

/**
 * Estado de acceso de una misión de ola >= 3.
 * state: 'subscription_free' | 'free' | 'unlocked_buyin' | 'cooldown'
 */
export const missionAccess = (mission, ctx = {}) => {
  const wave = Number(mission?.wave_number) || 0;
  const now = ctx.now ? new Date(ctx.now).getTime() : Date.now();
  if (wave < 3) return { state: 'free', remainingHours: 0 };
  if (ctx.hasSubscription) return { state: 'subscription_free', remainingHours: 0 };
  if (ctx.unlockPaid) return { state: 'unlocked_buyin', remainingHours: 0 };
  const cdHours = Number(mission?.cooldown_hours) || 0;
  if (ctx.lastWaveCompletionAt) {
    const elapsedH = (now - new Date(ctx.lastWaveCompletionAt).getTime()) / 3600000;
    if (cdHours > 0 && elapsedH < cdHours) {
      return { state: 'cooldown', remainingHours: Math.max(0, cdHours - elapsedH) };
    }
  }
  return { state: 'free', remainingHours: 0 };
};

/** Check-in semanal de campo: 1× cada 7 días. */
export const WEEKLY_CHECKIN_DAYS = 7;
export const WEEKLY_CHECKIN_REWARD = { actorPoints: 5, myzelPoints: 5, xpA: 10 };

export const weeklyCheckinState = (lastCheckinAt, now = Date.now()) => {
  if (!lastCheckinAt) return { available: true, nextAt: null };
  const next = new Date(lastCheckinAt).getTime() + WEEKLY_CHECKIN_DAYS * 86400000;
  const remainingMs = next - now;
  return { available: remainingMs <= 0, nextAt: new Date(next), remainingMs: Math.max(0, remainingMs) };
};

// ---------------------------------------------------------------
// D2D — Feld-Pionier / Deutsche Naturwertberatung
// ---------------------------------------------------------------
export const D2D_MIN_LEVEL = 3;            // 120 XP totales
export const D2D_EHRENKODEX_CODE = 'D2D.0';
export const D2D_EHRENKODEX_REWARD = { points: 15, xpC: 30 };
export const D2D_FULL_SCAN_RATE = 0.4;     // tasa de escaneo >= 40%

export const totalLevelFromXp = (xpByPillar = {}) =>
  xpLevelFromXp(['A', 'D', 'C'].reduce((a, p) => a + (Number(xpByPillar?.[p]) || 0), 0));

/**
 * Nivel de privilegio del Sello de Lacre (Wachssiegel-Edition).
 *  - Nivel >= 3 + Ehrenkodex → TRIAL_LVL3
 *  - Nivel >= 4 con tasa de escaneo >= 40%, o Nivel >= 6 → FULL_PRIVILEGE
 */
export const d2dTier = (totalLevel, scanRate = 0) => {
  if (totalLevel >= 6 || (totalLevel >= 4 && scanRate >= D2D_FULL_SCAN_RATE)) return 'FULL_PRIVILEGE';
  return 'TRIAL_LVL3';
};

export const d2dCertifiable = (totalLevel, ehrenkodexCompleted) =>
  totalLevel >= D2D_MIN_LEVEL && !!ehrenkodexCompleted;

/** Guion interactivo de filtro de 30 segundos (2 preguntas Sí/No). */
export const D2D_FILTER_QUESTIONS = [
  { id: 'q1', labelKey: 'phase5.d2d.filter_q1' },
  { id: 'q2', labelKey: 'phase5.d2d.filter_q2' },
];
export const D2D_FILTER_WINDOW_S = 30;

/** Términos prohibidos (uso legal estricto) vs. alternativas aprobadas. */
export const D2D_BANNED_TERMS = ['Preis', 'Gewinn'];
export const D2D_APPROVED_TERMS = ['versiegeltes Boden-Zertifikat', 'Bürger-Kontingent'];
