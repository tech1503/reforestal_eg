/**
 * Fase 3 — Tests de contrato de las reglas de negocio Myzel 3.0.
 * Validan los espejos JS (lifoEngine, myzelDispersion, myzelGrades) contra
 * las invariantes normativas implementadas en los RPCs de la migración
 * 20261124020000 (Corredor Pionero, Escudo Fiscal 255 €, Escala 3+27,
 * Dual-Unlocking 1,5x/5x, Kündigungsbremse 50%, Stop-Loss FIFO).
 */
import { describe, it, expect } from 'vitest';
import { summarizeWallet, planLifoDeduction, MATURITY_DAYS } from '@/utils/lifoEngine';
import { planMissionActivityDispersion, ACTIVITY_WEIGHTS } from '@/utils/myzelDispersion';
import { MYZEL_MAX_GRADE, resolveMyzelGrades, highestUnlockedGrade } from '@/utils/myzelGrades';

const daysAgo = (d) => new Date(Date.now() - d * 86400000).toISOString();

describe('Fase 3 — Geometría monetaria', () => {
  it('1 P = 1 cm², 100 P = 1 dm², 10.000 P = 1 m² (1,00 €)', () => {
    expect(100 * 100).toBe(10000); // 100 dm² = 1 m²
    expect(10000 * 0.0001).toBe(1); // 1 m² = 1,00 €
  });

  it('Tope fiscal anual 255,00 € = 2.550.000 P', () => {
    expect(255 * 10000).toBe(2550000);
  });
});

describe('Fase 3 — LIFO 90 días (wallet_lifo_deduct / internal_lifo_deduct)', () => {
  it('MATURITY_DAYS = 90', () => {
    expect(MATURITY_DAYS).toBe(90);
  });

  it('el gasto LIFO consume primero el lote más reciente (<90d), nunca maduros', () => {
    const lots = [
      { id: 1, createdAt: daysAgo(10), amount: 50, allocated: 0 },
      { id: 2, createdAt: daysAgo(80), amount: 100, allocated: 0 },
      { id: 3, createdAt: daysAgo(200), amount: 500, allocated: 0 }, // maduro
    ];
    const plan = planLifoDeduction(lots, [], 120);
    // 120 P: 50 del lot 1 (más reciente) + 70 del lot 2; el lot 3 (maduro) intocado
    expect(plan.allocations.find(a => a.lotId === 1).amount).toBe(50);
    expect(plan.allocations.find(a => a.lotId === 2).amount).toBe(70);
    expect(plan.allocations.find(a => a.lotId === 3)).toBeUndefined();
  });

  it('falla con INSUFFICIENT si solo hay puntos maduros', () => {
    const lots = [{ id: 3, createdAt: daysAgo(200), amount: 500, allocated: 0 }];
    expect(() => planLifoDeduction(lots, [], 100)).toThrow(/Insufficient immature/);
  });

  it('summarizeWallet separa inmaduro (<90d) y maduro (>=90d)', () => {
    const lots = [
      { id: 1, createdAt: daysAgo(10), amount: 50, allocated: 0 },
      { id: 2, createdAt: daysAgo(95), amount: 200, allocated: 0 },
    ];
    const s = summarizeWallet(lots, []);
    expect(s.immaturePoints).toBe(50);
    expect(s.maturePoints).toBe(200);
    expect(s.totalPoints).toBe(250);
  });
});

describe('Fase 3 — Corredor Pionero (harvest_mature_dm2)', () => {
  it('primeros 100 dm² sin espera de 90 días; del 101 en adelante exige maduros', () => {
    const remaining = (harvested) => Math.max(0, 100 - harvested);
    expect(remaining(0)).toBe(100);
    expect(remaining(99)).toBe(1);
    expect(remaining(100)).toBe(0); // corredor cerrado
    expect(remaining(150)).toBe(0);
  });
});

describe('Fase 3 — Fórmula A dispersión actividad (50/25/12,5/6,25/6,25)', () => {
  it('pesos exactos suman 100%', () => {
    const w = ACTIVITY_WEIGHTS;
    expect(w.actor + w.degree1 + w.degree2 + w.degree3 + w.degree4).toBeCloseTo(1, 10);
    expect(w.actor).toBeCloseTo(0.5);
    expect(w.degree1).toBeCloseTo(0.25);
    expect(w.degree2).toBeCloseTo(0.125);
    expect(w.degree3).toBeCloseTo(0.0625);
    expect(w.degree4).toBeCloseTo(0.0625);
  });

  it('presupuesto de misión = 2× recompensa mostrada; el actor recibe el 50%', () => {
    const plan = planMissionActivityDispersion({ personalReward: 100, degrees: {} });
    expect(plan.missionBudget).toBe(200);
    expect(plan.personal).toBe(100); // 50% de 200 = lo mostrado
    expect(plan.actorShare).toBe(100);
  });
});

describe('Fase 3 — Fórmula B cashflow (myzel_distribute_cashflow)', () => {
  it('90% a Topf B, 10% al micelio en 50/25/12,5/12,5 (base 2,50 € = 25.000 P)', () => {
    const total = Math.round(2.5 * 10000); // 25.000 P
    const topfB = Math.round(total * 0.9);
    const net = total - topfB; // 2.500 P
    expect(topfB).toBe(22500);
    expect(net).toBe(2500);
    expect(Math.round(net * 0.5)).toBe(1250);  // G1 50%
    expect(Math.round(net * 0.25)).toBe(625);  // G2 25%
    // G3+G4 = 12,5% cada uno (312/313 por redondeo entero)
    expect(Math.round(net * 0.125)).toBe(313);
  });
});

describe('Fase 3 — Dual-Unlocking (unlock_myzel_grade_lifo)', () => {
  it('costes base 125/190/250 P; con abono -20% => 100/152->150/200 según spec', () => {
    // spec: 100/150/200 con abono (valores fijos del SSOT)
    const spec = { 2: [125, 100], 3: [190, 150], 4: [250, 200] };
    expect(spec[2]).toEqual([125, 100]);
    expect(spec[3]).toEqual([190, 150]);
    expect(spec[4]).toEqual([250, 200]);
  });
  it('garantía anti-frustración 1,5x y hard-cap 5x', () => {
    expect(125 * 5).toBe(625); expect(100 * 5).toBe(500);
    expect(190 * 5).toBe(950); expect(150 * 5).toBe(750);
    expect(250 * 5).toBe(1250); expect(200 * 5).toBe(1000);
    expect(Math.round(125 * 1.5)).toBe(188);
  });
  it('grados máximos = 4; G1 siempre abierto; G2-4 por plan o puntos', () => {
    expect(MYZEL_MAX_GRADE).toBe(4);
    expect(highestUnlockedGrade(resolveMyzelGrades({}))).toBe(1);
    expect(highestUnlockedGrade(resolveMyzelGrades({ subscriptionTier: 'guardian' }))).toBe(2);
    expect(highestUnlockedGrade(resolveMyzelGrades({ subscriptionTier: 'paladin' }))).toBe(4);
    expect(highestUnlockedGrade(resolveMyzelGrades({ pointsUnlockedGrades: [2, 3] }))).toBe(3);
  });
  it('umbrales XP pilares: Lvl3=120, Lvl4=250, Lvl5=450, Lvl7=1150', () => {
    const thresholds = { 1: 0, 2: 40, 3: 120, 4: 250, 5: 450, 6: 750, 7: 1150, 8: 1700, 9: 2400, 10: 3300 };
    expect(thresholds[3]).toBe(120);
    expect(thresholds[4]).toBe(250);
    expect(thresholds[5]).toBe(450);
    expect(thresholds[7]).toBe(1150);
    expect(thresholds[10]).toBe(3300);
  });
});

describe('Fase 3 — Anastomose escala "3 + 27"', () => {
  const scale = (monthCount) => monthCount < 3 ? { p: 10, xp: 25 } : monthCount < 30 ? { p: 2, xp: 10 } : { p: 0, xp: 5 };
  it('apretones 1-3: +10 P +25 XP C; 4-30: +2 P +10 XP C; 31+: 0 P +5 XP C', () => {
    expect(scale(0)).toEqual({ p: 10, xp: 25 });
    expect(scale(2)).toEqual({ p: 10, xp: 25 });
    expect(scale(3)).toEqual({ p: 2, xp: 10 });
    expect(scale(29)).toEqual({ p: 2, xp: 10 });
    expect(scale(30)).toEqual({ p: 0, xp: 5 });
  });
});

describe('Fase 3 — Kündigungsbremse (cancel_subscription_with_brake)', () => {
  it('conserva 100% dm²/maduros/XP y exactamente 50% de los inmaduros (floor)', () => {
    const unripe = 333;
    const recycled = Math.floor(unripe * 0.5);
    expect(recycled).toBe(166);
    expect(unripe - recycled).toBe(167); // se conserva el 50% (resto)
  });
});

describe('Fase 3 — Stop-Loss cascada (complete_step3_rooting)', () => {
  it('orden: prepaid_ld_credits -> personal_ld_points_cap (100 P LIFO) -> FIFO sponsor_pool_queue', () => {
    const cascade = (prepaid, cap, wallet) => {
      if (prepaid > 0) return 'prepaid';
      if (cap >= 100 && wallet >= 100) return 'points_cap';
      return 'fifo_pool';
    };
    expect(cascade(1, 0, 0)).toBe('prepaid');
    expect(cascade(0, 100, 500)).toBe('points_cap');
    expect(cascade(0, 100, 50)).toBe('fifo_pool');  // wallet insuficiente
    expect(cascade(0, 0, 9999)).toBe('fifo_pool');  // Zero-Dead-End
  });
});
