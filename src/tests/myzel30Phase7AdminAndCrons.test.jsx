/**
 * Fase 7 (FINAL) — Tests de las automatizaciones CRON (entropía suave y
 * roll-back), los RPCs del Panel de Administración Cooperativo y la auditoría
 * de seguridad (guard admin 42501).
 *
 * Validan el espejo JS (src/utils/phase7AdminAndCrons.js) contra las reglas
 * implementadas en supabase/migrations/20261124070000_phase7_crons_admin_and_security_audit.sql
 * y la paridad de claves `phase7` en los 4 locales (de/es/en/fr) sin textos
 * prohibidos visibles.
 */
import { describe, it, expect } from 'vitest';
import {
  ENTROPY_FLOOR_PCT, ENTROPY_STEP_PCT_PER_MONTH, ENTROPY_INACTIVITY_DAYS,
  AUTOCONVERT_INACTIVITY_DAYS, POINTS_PER_DM2, EUR_PER_DM2, POINTS_PER_EUR,
  NET_QUOTA_RULE_PCT, TAX_SHIELD_255EUR_YEAR_CAP,
  ROLLBACK_NOTICE_DAYS, ROLLBACK_GRACE_DAYS, SEEDLING_RESERVE_DM2,
  QUARTER_CLOSE_DATES, QUARTER_LABEL_TO_Q,
  COCREATION_BONUS_MIN, COCREATION_BONUS_MAX, COCREATION_MYZEL_PULSE, COCREATION_XP_C,
  WHITELIST_DEFAULT_HOURS, WHITELIST_MIN_HOURS, WHITELIST_MAX_HOURS,
  SKR04_RESERVED, SKR04_CAPITAL_SOCIAL, ADMIN_ERROR_SQLSTATE,
  inactiveMonths, softEntropyTargetPct, entropyApplies, autoConvertDm2,
  seedlingRollbackStage, normalizeQuarterLabel, quarterlyApprovalMove,
  cocreationBonusValid, cocreationBonusAward, whitelistHours, solvencySemaphore, adminGuard,
} from '@/utils/phase7AdminAndCrons';
import de from '@/locales/de.json';
import es from '@/locales/es.json';
import en from '@/locales/en.json';
import fr from '@/locales/fr.json';

const flattenKeys = (obj, prefix = '') =>
  Object.keys(obj).reduce((acc, k) => {
    const pre = prefix ? prefix + '.' : '';
    if (obj[k] && typeof obj[k] === 'object' && !Array.isArray(obj[k])) Object.assign(acc, flattenKeys(obj[k], pre + k));
    else acc[pre + k] = obj[k];
    return acc;
  }, {});

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-11-25T12:00:00Z').getTime();
const daysAgo = (d) => new Date(NOW - d * DAY).toISOString();

// ---------------------------------------------------------------
describe('Fase 7 — Entropía Suave mensual (-10%/mes, piso estricto 20%)', () => {
  it('constantes del módulo: -10% por mes, >30 días inactividad, piso 20%, autoconversión >180 días', () => {
    expect(ENTROPY_STEP_PCT_PER_MONTH).toBe(10);
    expect(ENTROPY_FLOOR_PCT).toBe(20);
    expect(ENTROPY_INACTIVITY_DAYS).toBe(30);
    expect(AUTOCONVERT_INACTIVITY_DAYS).toBe(180);
  });

  it('meses de inactividad = días / 30 (completos)', () => {
    expect(inactiveMonths(daysAgo(29), NOW).months).toBe(0);
    expect(inactiveMonths(daysAgo(30), NOW).months).toBe(1);
    expect(inactiveMonths(daysAgo(95), NOW).months).toBe(3);
    expect(inactiveMonths(daysAgo(365), NOW).months).toBe(12);
  });

  it('-10% por mes desde base 100: 1 mes → 90, 3 meses → 70, 8 meses → 20 (piso)', () => {
    expect(softEntropyTargetPct(100, daysAgo(31), NOW)).toBe(90);
    expect(softEntropyTargetPct(100, daysAgo(95), NOW)).toBe(70);
    expect(softEntropyTargetPct(100, daysAgo(240), NOW)).toBe(20);
    // nunca muere el nodo: incluso 10 años → piso 20%
    expect(softEntropyTargetPct(100, daysAgo(3650), NOW)).toBe(ENTROPY_FLOOR_PCT);
  });

  it('idempotente por ejecución y nunca sube el brillo ni reduce mérito propio (piso 20%)', () => {
    const once = softEntropyTargetPct(100, daysAgo(95), NOW);
    const twice = softEntropyTargetPct(once, daysAgo(95), NOW); // segunda corrida: no baja más
    expect(twice).toBe(70);
    expect(softEntropyTargetPct(50, daysAgo(31), NOW)).toBe(50); // no sube por debajo del target
    expect(softEntropyTargetPct(20, daysAgo(400), NOW)).toBe(20); // nunca < 20
  });

  it('solo aplica sin suscripción activa, sin roll-back completado e inactividad > 30 días', () => {
    expect(entropyApplies({ hasActiveSubscription: false, lastActiveAt: daysAgo(31) }, NOW)).toBe(true);
    expect(entropyApplies({ hasActiveSubscription: true, lastActiveAt: daysAgo(31) }, NOW)).toBe(false);
    expect(entropyApplies({ hasActiveSubscription: false, lastActiveAt: daysAgo(31), rollbackCompletedAt: daysAgo(1) }, NOW)).toBe(false);
    expect(entropyApplies({ hasActiveSubscription: false, lastActiveAt: daysAgo(29) }, NOW)).toBe(false);
  });
});

// ---------------------------------------------------------------
describe('Fase 7 — Autoconversión por abandono prolongado (>180 días, múltiplos de 100 P → dm², asiento 3510)', () => {
  const base = { membershipStage: 'VERIFIED_MEMBER_15GENG', hasActiveSubscription: false, lastActiveAt: daysAgo(200) };

  it('convierte múltiplos completos de 100 P en dm² firmes con asiento RESERVED_QUARTERLY (3510)', () => {
    const r = autoConvertDm2({ ...base, balancePoints: 350 }, NOW);
    expect(r.converts).toBe(true);
    expect(r.dm2).toBe(3);
    expect(r.pointsSpent).toBe(300);
    expect(r.skr04Account).toBe(SKR04_RESERVED);
    expect(r.status).toBe('RESERVED_QUARTERLY');
  });

  it('saldo < 100 P no convierte; resto no se redondea hacia arriba', () => {
    expect(autoConvertDm2({ ...base, balancePoints: 99 }, NOW).converts).toBe(false);
    expect(autoConvertDm2({ ...base, balancePoints: 99 }, NOW).reason).toBe('BALANCE_UNDER_100P');
    expect(autoConvertDm2({ ...base, balancePoints: 199 }, NOW).dm2).toBe(1);
  });

  it('gates: solo VERIFIED_MEMBER_15GENG, sin suscripción activa, > 180 días y escudo fiscal 255 €/año', () => {
    expect(autoConvertDm2({ ...base, membershipStage: 'SEEDLING_PROSPECT', balancePoints: 500 }, NOW).reason).toBe('NOT_VERIFIED_MEMBER');
    expect(autoConvertDm2({ ...base, hasActiveSubscription: true, balancePoints: 500 }, NOW).reason).toBe('ACTIVE_SUBSCRIPTION');
    expect(autoConvertDm2({ ...base, lastActiveAt: daysAgo(180), balancePoints: 500 }, NOW).reason).toBe('UNDER_180D');
    expect(autoConvertDm2({ ...base, balancePoints: 500, yearlyEurUsed: 255 }, NOW).reason).toBe('TAX_SHIELD_255EUR_YEAR_CAP_REACHED');
    expect(TAX_SHIELD_255EUR_YEAR_CAP).toBe(255);
    // 25.500 dm² = 255 € = 2.550.000 P
    expect(autoConvertDm2({ ...base, balancePoints: 2550000, yearlyEurUsed: 0 }, NOW).dm2).toBe(25500);
  });
});

// ---------------------------------------------------------------
describe('Fase 7 — Roll-Back de prospectos 90 + 14 días (devolución 1 dm² al padrino + reciclaje a TOPF_B)', () => {
  it('etapas: <90d nada · >90d aviso (rollback_notified_at, 14 días gracia) · ≥14 días desde aviso roll-back completo', () => {
    expect(ROLLBACK_NOTICE_DAYS).toBe(90);
    expect(ROLLBACK_GRACE_DAYS).toBe(14);
    expect(seedlingRollbackStage({ lastActiveAt: daysAgo(89), now: NOW }).stage).toBe('ACTIVE_WITHIN_90D');
    const notice = seedlingRollbackStage({ lastActiveAt: daysAgo(91), rollbackNotifiedAt: null, now: NOW });
    expect(notice.stage).toBe('NOTIFY_90D');
    expect(notice.notify).toBe(true);
    expect(notice.graceDays).toBe(14);
    const grace = seedlingRollbackStage({ lastActiveAt: daysAgo(95), rollbackNotifiedAt: daysAgo(5), now: NOW });
    expect(grace.stage).toBe('GRACE_PERIOD');
    expect(grace.rollback).toBe(false);
    expect(grace.remainingDays).toBe(9);
    const done = seedlingRollbackStage({ lastActiveAt: daysAgo(110), rollbackNotifiedAt: daysAgo(14), now: NOW });
    expect(done.stage).toBe('ROLLBACK_90PLUS14D');
    expect(done.rollback).toBe(true);
    expect(done.dm2ReturnedToSponsor).toBe(SEEDLING_RESERVE_DM2); // 1 dm² al lote del padrino (shares_remaining + 1)
    expect(done.recycleToTopfB).toBe(POINTS_PER_DM2);            // puntos de onboarding a TOPF_B
  });
});

// ---------------------------------------------------------------
describe('Fase 7 — Cierre trimestral § 30 GenG (3510 → 2900) y etiquetas de trimestre', () => {
  it('etiquetas de cierre 31.03 / 30.06 / 30.09 / 31.12 → YYYY-Q1..Q4 y formato YYYY-Qn directo', () => {
    expect(QUARTER_CLOSE_DATES).toEqual(['31.03', '30.06', '30.09', '31.12']);
    expect(QUARTER_LABEL_TO_Q).toEqual({ '31.03': 'Q1', '30.06': 'Q2', '30.09': 'Q3', '31.12': 'Q4' });
    expect(normalizeQuarterLabel('31.03', 2026)).toBe('2026-Q1');
    expect(normalizeQuarterLabel('30.06', 2026)).toBe('2026-Q2');
    expect(normalizeQuarterLabel('30.09', 2026)).toBe('2026-Q3');
    expect(normalizeQuarterLabel('31.12', 2026)).toBe('2026-Q4');
    expect(normalizeQuarterLabel('2027-Q2', 2026)).toBe('2027-Q2');
    expect(normalizeQuarterLabel('13.13', 2026)).toBeNull();
    expect(normalizeQuarterLabel('', 2026)).toBeNull();
  });

  it('asiento SKR 04: RESERVED_QUARTERLY 3510 → APPROVED_30GENG 2900', () => {
    expect(SKR04_RESERVED).toBe('3510');
    expect(SKR04_CAPITAL_SOCIAL).toBe('2900');
    const moved = quarterlyApprovalMove({ id: 'x', status: 'RESERVED_QUARTERLY', skr04_account: '3510', dm2_claimed: 5 });
    expect(moved.status).toBe('APPROVED_30GENG');
    expect(moved.fromAccount).toBe('3510');
    expect(moved.toAccount).toBe('2900');
    expect(moved.skr04Move).toBe('3510->2900');
  });
});

// ---------------------------------------------------------------
describe('Fase 7 — Bono de Co-Creación (50–100 P + 50 P micelio + 50 XP C) y doble pago bloqueado', () => {
  it('rango estricto 50–100 P enteros', () => {
    expect(COCREATION_BONUS_MIN).toBe(50);
    expect(COCREATION_BONUS_MAX).toBe(100);
    expect(cocreationBonusValid(49)).toBe(false);
    expect(cocreationBonusValid(50)).toBe(true);
    expect(cocreationBonusValid(100)).toBe(true);
    expect(cocreationBonusValid(101)).toBe(false);
    expect(cocreationBonusValid(50.5)).toBe(false);
  });

  it('paquete completo: puntos + pulso micelial 50 P + 50 XP pilar Community', () => {
    expect(cocreationBonusAward(75)).toEqual({ points: 75, myzelPulse: COCREATION_MYZEL_PULSE, xpCommunity: COCREATION_XP_C });
    expect(COCREATION_MYZEL_PULSE).toBe(50);
    expect(COCREATION_XP_C).toBe(50);
  });
});

// ---------------------------------------------------------------
describe('Fase 7 — Whitelist de eventos 12 h (clamp 1–72 h)', () => {
  it('12 h por defecto; clamp entre 1 y 72', () => {
    expect(WHITELIST_DEFAULT_HOURS).toBe(12);
    expect(whitelistHours(undefined)).toBe(12);
    expect(whitelistHours(12)).toBe(12);
    expect(whitelistHours(0)).toBe(WHITELIST_MIN_HOURS);
    expect(whitelistHours(500)).toBe(WHITELIST_MAX_HOURS);
    expect(whitelistHours(6)).toBe(6);
  });
});

// ---------------------------------------------------------------
describe('Fase 7 — Semáforo de solvencia (regla del 80% neto de cuotas, 0 € déficit)', () => {
  it('1 € = 10.000 P · 1 dm² = 0,01 € · regla 80% neta', () => {
    expect(POINTS_PER_EUR).toBe(10000);
    expect(EUR_PER_DM2).toBe(0.01);
    expect(NET_QUOTA_RULE_PCT).toBe(80);
  });

  it('GREEN con 0 € déficit; AMBER si Topf B cubre; RED si no', () => {
    // obligaciones 100 dm² = 1 €; Topf A 12.500 P = 1,25 € → 80% = 1 € → déficit 0 → GREEN
    expect(solvencySemaphore({ topfAPoints: 12500, topfBPoints: 0, reservedDm2: 100 }).semaphore).toBe('GREEN');
    expect(solvencySemaphore({ topfAPoints: 12500, topfBPoints: 0, reservedDm2: 100 }).deficitEur).toBe(0);
    // obligaciones 100 dm² = 1 €; Topf A 5.000 P → 80% = 0,4 € → déficit 0,6 €; Topf B 10.000 P = 1 € cubre → AMBER
    const amber = solvencySemaphore({ topfAPoints: 5000, topfBPoints: 10000, reservedDm2: 100 });
    expect(amber.deficitEur).toBeCloseTo(0.6, 2);
    expect(amber.semaphore).toBe('AMBER');
    // sin cobertura (Topf B 1.000 P = 0,1 € < 0,6 €) → RED
    const red = solvencySemaphore({ topfAPoints: 5000, topfBPoints: 1000, reservedDm2: 100 });
    expect(red.semaphore).toBe('RED');
    expect(solvencySemaphore({ topfAPoints: 0, topfBPoints: 0, reservedDm2: 0 }).semaphore).toBe('GREEN');
  });
});

// ---------------------------------------------------------------
describe('Fase 7 — Protección de acceso admin (SQLSTATE 42501)', () => {
  it('solo service_role o admin verificado pasan el guard; el resto recibe 42501', () => {
    expect(ADMIN_ERROR_SQLSTATE).toBe('42501');
    expect(adminGuard({ role: 'service_role', isAdmin: false }).ok).toBe(true);
    expect(adminGuard({ role: 'authenticated', isAdmin: true }).ok).toBe(true);
    const denied = adminGuard({ role: 'authenticated', isAdmin: false });
    expect(denied.ok).toBe(false);
    expect(denied.sqlstate).toBe('42501');
    expect(adminGuard({ role: 'anon', isAdmin: false }).sqlstate).toBe('42501');
  });
});

// ---------------------------------------------------------------
describe('Fase 7 — Locales de/es/en/fr: paridad de claves phase7 y sin textos prohibidos', () => {
  const locales = { de, es, en, fr };
  const flat = Object.fromEntries(Object.entries(locales).map(([k, v]) => [k, flattenKeys(v)]));

  it('los 4 locales tienen exactamente las mismas claves phase7 (7 pestañas + módulos)', () => {
    const phase7Keys = Object.keys(flattenKeys(de.phase7));
    expect(phase7Keys.length).toBeGreaterThan(60);
    for (const l of ['es', 'en', 'fr']) {
      expect(Object.keys(flattenKeys(locales[l].phase7)).sort()).toEqual([...phase7Keys].sort());
    }
    for (const l of ['de', 'es', 'en', 'fr']) {
      for (const tab of ['financial', 'socios', 'cocreation', 'pioneers', 'sybil', 'network', 'missions']) {
        expect(locales[l].phase7.tabs[tab]).toBeTruthy();
      }
    }
  });

  it('ningún texto visible al usuario menciona jamás «Paten-Pool»', () => {
    for (const [l, f] of Object.entries(flat)) {
      for (const [k, v] of Object.entries(f)) {
        expect(String(v).toLowerCase(), `${l}:${k}`).not.toContain('paten-pool');
      }
    }
  });

  it('los 4 JSON son válidos y no tienen valores vacíos en phase7', () => {
    for (const l of ['de', 'es', 'en', 'fr']) {
      for (const [k, v] of Object.entries(flattenKeys(locales[l].phase7))) {
        expect(String(v).trim().length, `${l}:${k}`).toBeGreaterThan(0);
      }
    }
  });
});
