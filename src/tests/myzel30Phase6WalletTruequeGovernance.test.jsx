/**
 * Fase 6 — Tests de Wallet 3 cestas & Cosecha §15b GenG, Grafo Myzel 2D +
 * Dual-Unlocking, Suscripciones + Kündigungsbremse 50%, Trueque,
 * Gobernanza y Lotería Serendipity.
 *
 * Validan el espejo JS (src/utils/phase6WalletTruequeGovernance.js) contra las
 * reglas implementadas en supabase/migrations/20261124060000_phase6_* y en las
 * RPCs de Staging (zbpdmynzossclbkoisgx), y la paridad de claves `phase6` en
 * los 4 locales (de/es/en/fr) sin textos prohibidos visibles.
 */
import { describe, it, expect } from 'vitest';
import {
  DM2_PER_M2, POINTS_PER_DM2, EUR_PER_DM2, POINTS_PER_EUR,
  MONTHLY_EFFORT_CAP, YEARLY_NETWORK_BOUNTY_CAP_EUR,
  PIONEER_CORRIDOR_DM2, dm2ToM2, eurValueOfDm2, effortUsagePct, taxShieldAllows,
  harvestGate, isPioneerCorridor, needsLegalGate, isVerifiedMember,
  LEGAL_MODAL_SECONDS, legalModalStage, validateLegalForm, isValidBirthDate,
  GRADE_UNLOCK, UNLOCK_DISCOUNT_PCT, UNLOCK_DAYS, GUARANTEE_MULTIPLIER, HARD_CAP_MULTIPLIER,
  unlockPrice, guaranteeTarget, hardCapTarget, guaranteeProgressPct, canUnlockGrade,
  SUBSCRIPTION_PLANS, planEfficiency, kuendigungsbremse,
  TRUEQUE_KINDS, WAX_SEAL_TIERS, ldPointsPerBill, canBuyTrueque, truequeCost,
  DONATION_POINTS_MIN, DONATION_LEVEL_C_REQUIRED, donationRequiresLevel, donationPointsValid,
  VOTE_LEVEL_REQUIRED, PROPOSE_LEVEL_REQUIRED, VOTE_REWARDS, canVote, canPropose,
  SERENDIPITY_TICKET_PRICE_P, SERENDIPITY_BODEN_FIRST_DM2, SERENDIPITY_PIONEER_CAP_PER_MONTH,
  serendipityGate,
} from '@/utils/phase6WalletTruequeGovernance';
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

// ---------------------------------------------------------------
describe('Fase 6 — Cartera de 3 cestas: constantes económicas', () => {
  it('100 dm² = 1 m² · 100 P = 1 dm² · 0,01 €/dm² · 1 € = 10.000 P', () => {
    expect(DM2_PER_M2).toBe(100);
    expect(POINTS_PER_DM2).toBe(100);
    expect(EUR_PER_DM2).toBe(0.01);
    expect(POINTS_PER_EUR).toBe(10000);
    expect(dm2ToM2(100)).toBe(1);
    expect(eurValueOfDm2(100)).toBeCloseTo(1, 6);
    expect(eurValueOfDm2(1)).toBeCloseTo(0.01, 6);
  });

  it('topes: esfuerzo mensual 300 P · escudo fiscal 255,00 €/año', () => {
    expect(MONTHLY_EFFORT_CAP).toBe(300);
    expect(YEARLY_NETWORK_BOUNTY_CAP_EUR).toBe(255);
    expect(effortUsagePct(150, 300)).toBe(50);
    expect(effortUsagePct(999, 300)).toBe(100);
    // 255 € = 25.500 dm² = 2.550.000 P
    expect(taxShieldAllows(0, 25500)).toBe(true);
    expect(taxShieldAllows(0, 25501)).toBe(false);
    expect(taxShieldAllows(254.99, 1)).toBe(true);
    expect(taxShieldAllows(255, 1)).toBe(false);
  });
});

// ---------------------------------------------------------------
describe('Fase 6 — Compuerta legal §§ 15/15b/30 Abs. 2 GenG + Cosecha §15b', () => {
  it('SEEDLING_PROSPECT → modal legal obligatorio antes de cosechar; VERIFIED_MEMBER_15GENG → directo', () => {
    expect(needsLegalGate('SEEDLING_PROSPECT')).toBe(true);
    expect(needsLegalGate('VERIFIED_MEMBER_15GENG')).toBe(false);
    expect(isVerifiedMember('VERIFIED_MEMBER_15GENG')).toBe(true);
  });

  it('modal legal de 60 s: etapa 1 (lectura) hasta 60 s, etapa 2 (formulario) después', () => {
    expect(LEGAL_MODAL_SECONDS).toBe(60);
    expect(legalModalStage(0)).toBe(1);
    expect(legalModalStage(59)).toBe(1);
    expect(legalModalStage(60)).toBe(2);
    expect(legalModalStage(120)).toBe(2);
  });

  it('formulario §§15/15b: todos los campos + casilla obligatoria de adhesión', () => {
    expect(validateLegalForm({}).valid).toBe(false);
    const ok = validateLegalForm({
      firstName: 'Ana', lastName: 'García', street: 'Calle Mayor 1', zip: '28001',
      city: 'Madrid', country: 'ES', birthDate: '1990-05-05', declarationAccepted: true,
    });
    expect(ok.valid).toBe(true);
    const noDecl = validateLegalForm({
      firstName: 'Ana', lastName: 'García', street: 'Calle Mayor 1', zip: '28001',
      city: 'Madrid', country: 'ES', birthDate: '1990-05-05', declarationAccepted: false,
    });
    expect(noDecl.valid).toBe(false);
    expect(noDecl.errors.declarationAccepted).toBe('DECLARATION_15_15B_REQUIRED');
    expect(isValidBirthDate('2999-01-01')).toBe(false);
    expect(isValidBirthDate('abc')).toBe(false);
    expect(isValidBirthDate('1990-05-05')).toBe(true);
  });

  it('Corredor Pionero (< 100 dm² cosechados): 0 días de espera — cualquier punto sirve', () => {
    expect(PIONEER_CORRIDOR_DM2).toBe(100);
    expect(isPioneerCorridor(0)).toBe(true);
    expect(isPioneerCorridor(99)).toBe(true);
    expect(isPioneerCorridor(100)).toBe(false);
    const g = harvestGate({
      membershipStage: 'VERIFIED_MEMBER_15GENG', pioneerHarvestedDm2: 10,
      maturePoints: 0, totalPoints: 500, amountDm2: 2,
    });
    expect(g.pioneer).toBe(true);
    expect(g.canHarvest).toBe(true); // 500 P totales cubren 200 P aun sin maduros
    expect(g.dm2Max).toBe(5);
  });

  it('fuera del corredor: solo puntos maduros (≥ 90 d) y tope fiscal 255,00 €', () => {
    const g = harvestGate({
      membershipStage: 'VERIFIED_MEMBER_15GENG', pioneerHarvestedDm2: 100,
      maturePoints: 150, totalPoints: 5000, amountDm2: 2,
    });
    expect(g.pioneer).toBe(false);
    expect(g.canHarvest).toBe(false); // solo 150 P maduros < 200 P
    expect(g.reason).toBe('INSUFFICIENT_POINTS');
    expect(g.dm2Max).toBe(1);
    const gTax = harvestGate({
      membershipStage: 'VERIFIED_MEMBER_15GENG', pioneerHarvestedDm2: 0,
      maturePoints: 100000, totalPoints: 100000, amountDm2: 1, yearlyEurUsed: 254.99,
    });
    expect(gTax.canHarvest).toBe(true);
    const gTax2 = harvestGate({
      membershipStage: 'VERIFIED_MEMBER_15GENG', pioneerHarvestedDm2: 0,
      maturePoints: 100000, totalPoints: 100000, amountDm2: 1, yearlyEurUsed: 255,
    });
    expect(gTax2.canHarvest).toBe(false);
    expect(gTax2.reason).toBe('TAX_SHIELD_255EUR_YEAR_CAP_REACHED');
  });

  it('sin verificación legal, la cosecha queda bloqueada por la compuerta (aunque tenga puntos)', () => {
    const g = harvestGate({
      membershipStage: 'SEEDLING_PROSPECT', pioneerHarvestedDm2: 0,
      maturePoints: 10000, totalPoints: 10000, amountDm2: 1,
    });
    expect(g.needsLegal).toBe(true);
    expect(g.canHarvest).toBe(false);
    expect(g.reason).toBe('LEGAL_GATE_15_15B_30GENG');
  });
});

// ---------------------------------------------------------------
describe('Fase 6 — Grafo Myzel 2D + Dual-Unlocking (G2 → G3 → G4)', () => {
  it('precios base 125/190/250 P y con suscripción -20% → 100/150/200 P', () => {
    expect(UNLOCK_DISCOUNT_PCT).toBe(20);
    expect(UNLOCK_DAYS).toBe(30);
    expect(unlockPrice(2, false)).toBe(125);
    expect(unlockPrice(2, true)).toBe(100);
    expect(unlockPrice(3, false)).toBe(190);
    expect(unlockPrice(3, true)).toBe(150);
    expect(unlockPrice(4, false)).toBe(250);
    expect(unlockPrice(4, true)).toBe(200);
    // descuento -20% (valores oficiales 100/150/200; G2 y G4 son -20% exacto, G3 redondeado a 150)
    for (const g of [2, 3, 4]) {
      const disc = (GRADE_UNLOCK[g].base - GRADE_UNLOCK[g].withSubscription) / GRADE_UNLOCK[g].base;
      expect(disc).toBeGreaterThanOrEqual(0.18);
      expect(disc).toBeLessThanOrEqual(0.22);
    }
  });

  it('garantía anti-frustración 1,5× y tope de volumen 5×', () => {
    expect(GUARANTEE_MULTIPLIER).toBe(1.5);
    expect(HARD_CAP_MULTIPLIER).toBe(5);
    expect(guaranteeTarget(100)).toBe(150);
    expect(hardCapTarget(100)).toBe(500);
    expect(guaranteeProgressPct(75, 150)).toBe(50);
    expect(guaranteeProgressPct(150, 150)).toBe(100);
    expect(guaranteeProgressPct(999, 150)).toBe(100);
  });

  it('cascada G2 → G3 → G4 + requisitos Nivel Community 3/5/7', () => {
    expect(GRADE_UNLOCK[2].levelCRequired).toBe(3);
    expect(GRADE_UNLOCK[3].levelCRequired).toBe(5);
    expect(GRADE_UNLOCK[4].levelCRequired).toBe(7);
    // G2 sin requisito de cascada
    expect(canUnlockGrade({ grade: 2, levelC: 3, openGrades: 1, hasActiveSubscription: false }).ok).toBe(true);
    // G3 exige nivel 5 y G2 abierto
    expect(canUnlockGrade({ grade: 3, levelC: 5, openGrades: 1, hasActiveSubscription: false }).ok).toBe(false);
    expect(canUnlockGrade({ grade: 3, levelC: 5, openGrades: 1, hasActiveSubscription: false }).reason).toContain('CASCADE');
    expect(canUnlockGrade({ grade: 3, levelC: 5, openGrades: 2, hasActiveSubscription: false }).ok).toBe(true);
    // G4 exige nivel 7 y G3 abierto
    expect(canUnlockGrade({ grade: 4, levelC: 7, openGrades: 3, hasActiveSubscription: false }).ok).toBe(true);
    expect(canUnlockGrade({ grade: 4, levelC: 6, openGrades: 3, hasActiveSubscription: false }).ok).toBe(false);
    expect(canUnlockGrade({ grade: 1, levelC: 7, openGrades: 1, hasActiveSubscription: false }).ok).toBe(false);
  });
});

// ---------------------------------------------------------------
describe('Fase 6 — Suscripciones: planes m²/€ + Kündigungsbremse 50%', () => {
  it('los 4 planes oficiales con dm² y eficiencia m²/€ exacta', () => {
    expect(SUBSCRIPTION_PLANS.map((p) => p.plan)).toEqual(['Explorador/a', 'Guardián/a', 'Campeón/a', 'Paladín/a']);
    expect(SUBSCRIPTION_PLANS.map((p) => p.priceMonthly)).toEqual([4.99, 14.99, 49.99, 97.99]);
    expect(SUBSCRIPTION_PLANS.map((p) => p.dm2PerMonth)).toEqual([100, 400, 1500, 3000]);
    expect(SUBSCRIPTION_PLANS.map((p) => p.grades)).toEqual([1, 2, 3, 4]);
    const eff = SUBSCRIPTION_PLANS.map(planEfficiency);
    expect(eff[0].m2PerMonth).toBe(1);
    expect(eff[0].m2PerEur).toBeCloseTo(0.2, 3);   // 0,200 m²/€
    expect(eff[1].m2PerEur).toBeCloseTo(0.267, 3); // 0,267 m²/€
    expect(eff[2].m2PerEur).toBeCloseTo(0.3, 3);   // 0,300 m²/€
    expect(eff[3].m2PerEur).toBeCloseTo(0.306, 3); // 0,306 m²/€
    // el plan más eficiente es Paladín/a
    const best = SUBSCRIPTION_PLANS.reduce((a, b) => (planEfficiency(b).m2PerEur > planEfficiency(a).m2PerEur ? b : a));
    expect(best.id).toBe('paladin');
  });

  it('Kündigungsbremse: conservación exacta del 50% de inmaduros (resto a Topf B)', () => {
    expect(kuendigungsbremse(1000)).toEqual({ unripeTotal: 1000, unripeKept: 500, recycledToCommunity: 500 });
    // floor al 50% reciclado (igual que en SQL: v_half := FLOOR(unripe * 0.5))
    expect(kuendigungsbremse(101)).toEqual({ unripeTotal: 101, unripeKept: 51, recycledToCommunity: 50 });
    expect(kuendigungsbremse(99)).toEqual({ unripeTotal: 99, unripeKept: 50, recycledToCommunity: 49 });
    expect(kuendigungsbremse(0)).toEqual({ unripeTotal: 0, unripeKept: 0, recycledToCommunity: 0 });
  });
});

// ---------------------------------------------------------------
describe('Fase 6 — Trueque + Fondo de Padrinos', () => {
  const ldProduct = { kind: 'LD_PHYSICAL', price_points: 500, eur_fee: 2.5, ld_bills_per_unit: 5, wax_seal: false };
  const waxProduct = { kind: 'LD_WAX', price_points: 500, eur_fee: 7.5, ld_bills_per_unit: 5, wax_seal: true };
  const physicalProduct = { kind: 'PHYSICAL', price_points: 1500, wax_seal: false };
  const amazonProduct = { kind: 'AMAZON', price_points: 400, eur_fee: 6, wax_seal: false };

  it('artículos físicos exigen VERIFIED_MEMBER_15GENG', () => {
    expect(TRUEQUE_KINDS.PHYSICAL.verifiedRequired).toBe(true);
    expect(canBuyTrueque({ product: physicalProduct, membershipStage: 'SEEDLING_PROSPECT', waxSealTier: 'NONE' }).ok).toBe(false);
    expect(canBuyTrueque({ product: physicalProduct, membershipStage: 'SEEDLING_PROSPECT', waxSealTier: 'NONE' }).reason).toBe('PHYSICAL_REQUIRES_VERIFIED_MEMBER_15GENG');
    expect(canBuyTrueque({ product: physicalProduct, membershipStage: 'VERIFIED_MEMBER_15GENG', waxSealTier: 'NONE' }).ok).toBe(true);
    expect(canBuyTrueque({ product: ldProduct, membershipStage: 'SEEDLING_PROSPECT', waxSealTier: 'NONE' }).ok).toBe(false);
  });

  it('Wachssiegel exige tier TRIAL_LVL3 o FULL_PRIVILEGE', () => {
    expect(WAX_SEAL_TIERS).toEqual(['TRIAL_LVL3', 'FULL_PRIVILEGE']);
    const v = 'VERIFIED_MEMBER_15GENG';
    expect(canBuyTrueque({ product: waxProduct, membershipStage: v, waxSealTier: 'NONE' }).reason).toBe('WAX_SEAL_PRIVILEGE_REQUIRED');
    expect(canBuyTrueque({ product: waxProduct, membershipStage: v, waxSealTier: 'TRIAL_LVL3' }).ok).toBe(true);
    expect(canBuyTrueque({ product: waxProduct, membershipStage: v, waxSealTier: 'FULL_PRIVILEGE' }).ok).toBe(true);
  });

  it('pull de Land-Dollars: 100 P LIFO por billete + tasa EUR; paquete 5 → +5 créditos prepagados', () => {
    expect(ldPointsPerBill).toBe(100);
    const c = truequeCost(ldProduct, 1);
    expect(c.points).toBe(500);   // 5 billetes × 100 P
    expect(c.eurFee).toBe(2.5);
    expect(c.ldBills).toBe(5);    // ld_bills_per_unit = 5
    const cAmazon = truequeCost(amazonProduct, 2);
    expect(cAmazon.points).toBe(800);
    expect(cAmazon.eurFee).toBe(12);
    expect(cAmazon.ldBills).toBe(0);
  });

  it('donación al fondo: 100 P LIFO (múltiplos de 100) exige Nivel C ≥ 2; EUR 50/50 libre', () => {
    expect(DONATION_POINTS_MIN).toBe(100);
    expect(DONATION_LEVEL_C_REQUIRED).toBe(2);
    expect(donationRequiresLevel(1)).toBe(false);
    expect(donationRequiresLevel(2)).toBe(true);
    expect(donationPointsValid(50)).toBe(false);
    expect(donationPointsValid(100)).toBe(true);
    expect(donationPointsValid(250)).toBe(false);
    expect(donationPointsValid(300)).toBe(true);
  });
});

// ---------------------------------------------------------------
describe('Fase 6 — Gobernanza (Nivel D) y Lotería Serendipity (Boden-First)', () => {
  it('votar exige Nivel D ≥ 4 (250 XP), proponer Nivel D ≥ 5 (450 XP); recompensas +10 P / +20 XP D / +10 XP C', () => {
    expect(VOTE_LEVEL_REQUIRED).toBe(4);
    expect(PROPOSE_LEVEL_REQUIRED).toBe(5);
    expect(canVote(3)).toBe(false);
    expect(canVote(4)).toBe(true);
    expect(canPropose(4)).toBe(false);
    expect(canPropose(5)).toBe(true);
    expect(VOTE_REWARDS).toEqual({ points: 10, xpD: 20, xpC: 10 });
  });

  it('Serendipity: 50 P, regla Boden-First ≥ 2 dm² + verificado, cap 2/mes en Corredor Pionero', () => {
    expect(SERENDIPITY_TICKET_PRICE_P).toBe(50);
    expect(SERENDIPITY_BODEN_FIRST_DM2).toBe(2);
    expect(SERENDIPITY_PIONEER_CAP_PER_MONTH).toBe(2);
    const v = 'VERIFIED_MEMBER_15GENG';
    expect(serendipityGate({ membershipStage: 'SEEDLING_PROSPECT', fixedDm2: 10, pioneerHarvestedDm2: 0, ticketsThisMonth: 0 }).reason).toBe('VERIFIED_MEMBER_15GENG_REQUIRED');
    expect(serendipityGate({ membershipStage: v, fixedDm2: 1, pioneerHarvestedDm2: 0, ticketsThisMonth: 0 }).reason).toMatch(/^BODEN_FIRST/);
    const ok = serendipityGate({ membershipStage: v, fixedDm2: 2, pioneerHarvestedDm2: 50, ticketsThisMonth: 1 });
    expect(ok.ok).toBe(true);
    expect(ok.remainingThisMonth).toBe(1);
    const capped = serendipityGate({ membershipStage: v, fixedDm2: 5, pioneerHarvestedDm2: 50, ticketsThisMonth: 2 });
    expect(capped.ok).toBe(false);
    expect(capped.reason).toMatch(/^MAX_2/);
    // fuera del corredor no hay cap mensual
    const out = serendipityGate({ membershipStage: v, fixedDm2: 200, pioneerHarvestedDm2: 100, ticketsThisMonth: 9 });
    expect(out.ok).toBe(true);
    expect(out.remainingThisMonth).toBeNull();
  });
});

// ---------------------------------------------------------------
describe('Fase 6 — Locales de/es/en/fr: paridad de claves phase6 y sin textos prohibidos', () => {
  const locales = { de, es, en, fr };
  const flat = Object.fromEntries(Object.entries(locales).map(([k, v]) => [k, flattenKeys(v)]));

  it('los 4 locales tienen exactamente las mismas claves phase6 y navigation nuevas', () => {
    const phase6Keys = Object.keys(flattenKeys(de.phase6));
    expect(phase6Keys.length).toBeGreaterThan(100);
    for (const l of ['es', 'en', 'fr']) {
      expect(Object.keys(flattenKeys(locales[l].phase6)).sort()).toEqual([...phase6Keys].sort());
    }
    for (const l of ['de', 'es', 'en', 'fr']) {
      expect(locales[l].navigation.trueque).toBeTruthy();
      expect(locales[l].navigation.governance).toBeTruthy();
      expect(locales[l].navigation.serendipity).toBeTruthy();
      expect(locales[l].common.yes).toBeTruthy();
      expect(locales[l].common.no).toBeTruthy();
    }
  });

  it('ningún texto visible al usuario menciona jamás «Paten-Pool»', () => {
    for (const [l, f] of Object.entries(flat)) {
      for (const [k, v] of Object.entries(f)) {
        expect(String(v).toLowerCase(), `${l}:${k}`).not.toContain('paten-pool');
      }
    }
  });

  it('los 4 JSON son válidos y no tienen valores vacíos en phase6', () => {
    for (const l of ['de', 'es', 'en', 'fr']) {
      for (const [k, v] of Object.entries(flattenKeys(locales[l].phase6))) {
        expect(String(v).trim().length, `${l}:${k}`).toBeGreaterThan(0);
      }
    }
  });
});
