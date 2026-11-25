/**
 * Fase 7 — Espejo JS de las reglas implementadas en
 * supabase/migrations/20261124070000_phase7_crons_admin_and_security_audit.sql
 *
 * Entropía suave (-10%/mes, piso 20%), autoconversión por abandono (>180 d),
 * roll-back 90+14 días de prospectos, aprobación trimestral § 30 GenG
 * (3510 -> 2900), bono de co-creación (50-100 P + 50 P micelio + 50 XP C),
 * whitelist de eventos 12 h y guard de acceso admin (SQLSTATE 42501).
 */

export const ENTROPY_FLOOR_PCT = 20;
export const ENTROPY_STEP_PCT_PER_MONTH = 10;
export const ENTROPY_INACTIVITY_DAYS = 30;
export const AUTOCONVERT_INACTIVITY_DAYS = 180;
export const POINTS_PER_DM2 = 100;
export const EUR_PER_DM2 = 0.01;
export const POINTS_PER_EUR = 10000;
export const NET_QUOTA_RULE_PCT = 80; // regla del 80% neto de cuotas
export const TAX_SHIELD_255EUR_YEAR_CAP = 255;

export const ROLLBACK_NOTICE_DAYS = 90;
export const ROLLBACK_GRACE_DAYS = 14;
export const SEEDLING_RESERVE_DM2 = 1;

export const QUARTER_CLOSE_DATES = ['31.03', '30.06', '30.09', '31.12'];
export const QUARTER_LABEL_TO_Q = { '31.03': 'Q1', '30.06': 'Q2', '30.09': 'Q3', '31.12': 'Q4' };

export const COCREATION_BONUS_MIN = 50;
export const COCREATION_BONUS_MAX = 100;
export const COCREATION_MYZEL_PULSE = 50;
export const COCREATION_XP_C = 50;

export const WHITELIST_DEFAULT_HOURS = 12;
export const WHITELIST_MIN_HOURS = 1;
export const WHITELIST_MAX_HOURS = 72;

export const SKR04_RESERVED = '3510';
export const SKR04_CAPITAL_SOCIAL = '2900';

export const ADMIN_ERROR_SQLSTATE = '42501';

const DAY_MS = 24 * 60 * 60 * 1000;

/** meses completos de inactividad (cada 30 días) */
export const inactiveMonths = (lastActiveAt, now = Date.now()) => {
  const days = Math.floor((now - new Date(lastActiveAt).getTime()) / DAY_MS);
  return { days, months: Math.floor(days / ENTROPY_INACTIVITY_DAYS) };
};

/**
 * Entropía suave: -10% por mes de inactividad sobre base 100, piso estricto 20%.
 * Nunca sube el brillo (idempotente por ejecución) y nunca reduce el mérito propio.
 */
export const softEntropyTargetPct = (currentPct, lastActiveAt, now = Date.now()) => {
  const { months } = inactiveMonths(lastActiveAt, now);
  const target = Math.max(ENTROPY_FLOOR_PCT, 100 - ENTROPY_STEP_PCT_PER_MONTH * months);
  return Math.max(ENTROPY_FLOOR_PCT, Math.min(currentPct ?? 100, target));
};

/** ¿Aplica entropía? Solo sin suscripción activa e inactividad > 30 días */
export const entropyApplies = ({ hasActiveSubscription, lastActiveAt, rollbackCompletedAt = null }, now = Date.now()) =>
  !hasActiveSubscription && !rollbackCompletedAt &&
  (now - new Date(lastActiveAt).getTime()) > ENTROPY_INACTIVITY_DAYS * DAY_MS;

/** Autoconversión por abandono prolongado: múltiplos completos de 100 P -> dm² (asiento 3510) */
export const autoConvertDm2 = ({ membershipStage, hasActiveSubscription, lastActiveAt, balancePoints, rollbackCompletedAt = null, yearlyEurUsed = 0 }, now = Date.now()) => {
  if (membershipStage !== 'VERIFIED_MEMBER_15GENG') return { converts: false, dm2: 0, reason: 'NOT_VERIFIED_MEMBER' };
  if (hasActiveSubscription) return { converts: false, dm2: 0, reason: 'ACTIVE_SUBSCRIPTION' };
  if (rollbackCompletedAt) return { converts: false, dm2: 0, reason: 'ROLLBACK_COMPLETED' };
  if ((now - new Date(lastActiveAt).getTime()) <= AUTOCONVERT_INACTIVITY_DAYS * DAY_MS) {
    return { converts: false, dm2: 0, reason: 'UNDER_180D' };
  }
  const dm2 = Math.floor((balancePoints ?? 0) / POINTS_PER_DM2);
  if (dm2 < 1) return { converts: false, dm2: 0, reason: 'BALANCE_UNDER_100P' };
  if (yearlyEurUsed + dm2 * EUR_PER_DM2 > TAX_SHIELD_255EUR_YEAR_CAP) {
    return { converts: false, dm2: 0, reason: 'TAX_SHIELD_255EUR_YEAR_CAP_REACHED' };
  }
  return { converts: true, dm2, pointsSpent: dm2 * POINTS_PER_DM2, skr04Account: SKR04_RESERVED, status: 'RESERVED_QUARTERLY' };
};

/**
 * Roll-back de prospectos SEEDLING_PROSPECT:
 * > 90 días sin login/verificación -> aviso (rollback_notified_at, 14 días de gracia);
 * >= 14 días desde el aviso sin reacción -> roll-back completo (devolver 1 dm² al padrino,
 * reciclar puntos de onboarding a TOPF_B, rollback_completed_at).
 */
export const seedlingRollbackStage = ({ lastActiveAt, rollbackNotifiedAt = null, now = Date.now() }) => {
  const sinceActive = now - new Date(lastActiveAt).getTime();
  if (sinceActive <= ROLLBACK_NOTICE_DAYS * DAY_MS) return { stage: 'ACTIVE_WITHIN_90D', notify: false, rollback: false };
  if (!rollbackNotifiedAt) return { stage: 'NOTIFY_90D', notify: true, rollback: false, graceDays: ROLLBACK_GRACE_DAYS };
  const sinceNotice = now - new Date(rollbackNotifiedAt).getTime();
  if (sinceNotice >= ROLLBACK_GRACE_DAYS * DAY_MS) {
    return {
      stage: 'ROLLBACK_90PLUS14D', notify: false, rollback: true,
      dm2ReturnedToSponsor: SEEDLING_RESERVE_DM2, recycleToTopfB: POINTS_PER_DM2,
    };
  }
  return { stage: 'GRACE_PERIOD', notify: false, rollback: false, remainingDays: Math.ceil((ROLLBACK_GRACE_DAYS * DAY_MS - sinceNotice) / DAY_MS) };
};

/** Etiqueta de trimestre: acepta 'YYYY-Qn' o fecha de cierre '31.03'|'30.06'|'30.09'|'31.12' */
export const normalizeQuarterLabel = (label, year = new Date().getFullYear()) => {
  if (typeof label !== 'string') return null;
  const l = label.trim();
  if (/^\d{4}-Q[1-4]$/.test(l)) return l;
  if (QUARTER_LABEL_TO_Q[l]) return `${year}-${QUARTER_LABEL_TO_Q[l]}`;
  return null;
};

/** Asiento SKR 04 del cierre trimestral § 30 GenG */
export const quarterlyApprovalMove = (claim) => ({
  ...claim,
  fromAccount: SKR04_RESERVED,
  toAccount: SKR04_CAPITAL_SOCIAL,
  status: 'APPROVED_30GENG',
  skr04Move: `${SKR04_RESERVED}->${SKR04_CAPITAL_SOCIAL}`,
});

/** Bono de co-creación: 50-100 P + pulso micelial 50 P + 50 XP pilar Community */
export const cocreationBonusValid = (points) =>
  Number.isInteger(points) && points >= COCREATION_BONUS_MIN && points <= COCREATION_BONUS_MAX;
export const cocreationBonusAward = (points) =>
  ({ points, myzelPulse: COCREATION_MYZEL_PULSE, xpCommunity: COCREATION_XP_C });

/** Whitelist de eventos: 12 h por defecto, clamp 1-72 h */
export const whitelistHours = (hours) =>
  Math.min(WHITELIST_MAX_HOURS, Math.max(WHITELIST_MIN_HOURS, Number.isInteger(hours) ? hours : WHITELIST_DEFAULT_HOURS));

/**
 * Semáforo de solvencia (regla del 80% neto de cuotas):
 * déficit = max(0, obligaciones(€) - (TOPF_A + TOPF_B)/10.000 * 0,8)
 * GREEN si déficit 0 €; AMBER si TOPF_B cubre el déficit; RED si no.
 */
export const solvencySemaphore = ({ topfAPoints = 0, topfBPoints = 0, reservedDm2 = 0 }) => {
  const obligationsEur = reservedDm2 * EUR_PER_DM2;
  const availableEur = (topfAPoints / POINTS_PER_EUR) * (NET_QUOTA_RULE_PCT / 100); // regla 80% neta sobre Topf A
  const deficit = Math.max(0, obligationsEur - availableEur);
  const coverageEur = topfBPoints / POINTS_PER_EUR; // Topf B = respaldo (ámbar)
  const semaphore = deficit <= 0 ? 'GREEN' : (coverageEur >= deficit ? 'AMBER' : 'RED');
  return {
    obligationsEur: Math.round(obligationsEur * 100) / 100,
    available80pctEur: Math.round(availableEur * 100) / 100,
    deficitEur: Math.round(deficit * 100) / 100,
    semaphore,
  };
};

/** Guard de acceso admin (espejo de require_admin(): SQLSTATE 42501) */
export const adminGuard = ({ role, isAdmin }) => {
  if (role === 'service_role' || isAdmin === true) return { ok: true };
  return { ok: false, sqlstate: ADMIN_ERROR_SQLSTATE, error: 'INSUFFICIENT_PRIVILEGE: admin role required' };
};
