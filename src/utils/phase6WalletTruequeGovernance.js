/**
 * Fase 6 — Lógica pura (espejo testeable de las reglas implementadas en
 * supabase/migrations/20261124060000_phase6_wallet_trueque_governance_helpers.sql
 * y en las RPCs de Fases 3–5 de Staging zbpdmynzossclbkoisgx).
 *
 * El servidor (Supabase Staging) es siempre la fuente de verdad; este módulo
 * solo calcula la misma matemática en el cliente para UI, gating y tests:
 *  - Cartera de 3 cestas + Cosecha §15b GenG (Corredor Pionero, tope 255 €)
 *  - Compuerta legal §§ 15/15b/30 Abs. 2 GenG (60 s, etapa 1 → etapa 2)
 *  - Grafo Myzel 2D + Dual-Unlocking (precios -20% suscriptor, 1,5× / 5×)
 *  - Planes cooperativos (m²/€) + Kündigungsbremse (50% inmaduros)
 *  - Trueque (prepaid_ld_credits, Wachssiegel) + Fondo de Padrinos
 *  - Gobernanza (Nivel D ≥ 4 votar / ≥ 5 proponer) + Serendipity (Boden-First)
 */

// ---------------------------------------------------------------
// Cartera de 3 cestas — constantes económicas (REQ-02/REQ-03)
// ---------------------------------------------------------------
export const DM2_PER_M2 = 100;            // 100 dm² = 1 m²
export const POINTS_PER_DM2 = 100;        // 100 P = 1 dm²
export const EUR_PER_DM2 = 0.01;          // 0,01 €/dm² (valor nominal)
export const POINTS_PER_EUR = 10000;      // 1 € = 10.000 P
export const MATURITY_DAYS = 90;          // maduración LIFO < 90 días
export const SKR04_RESERVED_ACCOUNT = '3510'; // RESERVED_QUARTERLY → 2900

export const dm2ToM2 = (dm2) => Number(dm2 || 0) / DM2_PER_M2;
export const eurValueOfDm2 = (dm2) => Number(dm2 || 0) * EUR_PER_DM2;

// ---------------------------------------------------------------
// Topes de transparencia
// ---------------------------------------------------------------
export const MONTHLY_EFFORT_CAP = 300;    // P/mes (etapas 2/3)
export const YEARLY_NETWORK_BOUNTY_CAP_EUR = 255.0; // § 22 Nr. 3 EStG / año

export const effortUsagePct = (used, cap = MONTHLY_EFFORT_CAP) =>
  Math.max(0, Math.min(100, ((Number(used) || 0) / cap) * 100));

/** Escudo fiscal: ¿cabe esta cosecha dentro del tope anual de 255,00 €? */
export const taxShieldAllows = (yearlyEurUsed, dm2Amount, capEur = YEARLY_NETWORK_BOUNTY_CAP_EUR) =>
  (Number(yearlyEurUsed) || 0) + Number(dm2Amount || 0) * EUR_PER_DM2 <= capEur + 1e-9;

// ---------------------------------------------------------------
// Cosecha §15b GenG + Corredor Pionero + Compuerta legal §§15/15b/30
// ---------------------------------------------------------------
export const PIONEER_CORRIDOR_DM2 = 100;  // primeros 100 dm² sin espera de 90 días
export const VERIFIED_STAGE = 'VERIFIED_MEMBER_15GENG';
export const SEEDLING_STAGE = 'SEEDLING_PROSPECT';

export const isPioneerCorridor = (pioneerHarvestedDm2) =>
  (Number(pioneerHarvestedDm2) || 0) < PIONEER_CORRIDOR_DM2;

export const isVerifiedMember = (membershipStage) => membershipStage === VERIFIED_STAGE;

/**
 * Compuerta legal: si el socio aún es SEEDLING_PROSPECT, toda cosecha y toda
 * suscripción de pago abre primero el Modal Legal de 60 segundos
 * (§§ 15, 15b, 30 Abs. 2 GenG) → register_member_verification_15geng.
 */
export const needsLegalGate = (membershipStage) => !isVerifiedMember(membershipStage);

/**
 * Estado de la acción "🌱 Cosechar dm²".
 * @returns {{needsLegal:boolean, pioneer:boolean, canHarvest:boolean, reason:string|null, dm2Max:int}}
 */
export const harvestGate = ({ membershipStage, pioneerHarvestedDm2 = 0, maturePoints = 0, totalPoints = 0, amountDm2 = 1, yearlyEurUsed = 0 }) => {
  const pioneer = isPioneerCorridor(pioneerHarvestedDm2);
  const amount = Math.max(1, Math.floor(Number(amountDm2) || 1));
  const costP = amount * POINTS_PER_DM2;
  // En el Corredor Pionero cualquier punto sirve (LIFO general); fuera de él,
  // solo puntos maduros (>= 90 días)
  const available = pioneer ? (Number(totalPoints) || 0) : (Number(maturePoints) || 0);
  const reasons = [];
  if (needsLegalGate(membershipStage)) reasons.push('LEGAL_GATE_15_15B_30GENG');
  if (!taxShieldAllows(yearlyEurUsed, amount)) reasons.push('TAX_SHIELD_255EUR_YEAR_CAP_REACHED');
  if (available < costP) reasons.push('INSUFFICIENT_POINTS');
  return {
    needsLegal: needsLegalGate(membershipStage),
    pioneer,
    canHarvest: reasons.length === 0,
    reason: reasons[0] || null,
    costP,
    dm2Max: Math.max(0, Math.floor(available / POINTS_PER_DM2)),
  };
};

/** Modal legal de 60 segundos: etapa 1 (lectura) → etapa 2 (formulario). */
export const LEGAL_MODAL_SECONDS = 60;
export const legalModalStage = (elapsedSeconds) => (Number(elapsedSeconds) || 0) < LEGAL_MODAL_SECONDS ? 1 : 2;

export const isValidBirthDate = (iso) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return false;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  const now = new Date();
  return d < now && d > new Date(now.getFullYear() - 120, 0, 1);
};

/** Validación del formulario §§ 15/15b GenG (register_member_verification_15geng). */
export const validateLegalForm = (f = {}) => {
  const errors = {};
  if (!String(f.firstName || '').trim()) errors.firstName = 'required';
  if (!String(f.lastName || '').trim()) errors.lastName = 'required';
  if (!String(f.street || '').trim()) errors.street = 'required';
  if (!/^\d{4,6}$/.test(String(f.zip || '').trim())) errors.zip = 'required';
  if (!String(f.city || '').trim()) errors.city = 'required';
  if (!String(f.country || '').trim()) errors.country = 'required';
  if (!isValidBirthDate(f.birthDate)) errors.birthDate = 'required';
  if (f.declarationAccepted !== true) errors.declarationAccepted = 'DECLARATION_15_15B_REQUIRED';
  return { valid: Object.keys(errors).length === 0, errors };
};

// ---------------------------------------------------------------
// Dual-Unlocking de Grados 2–4 (unlock_myzel_grade_lifo)
// ---------------------------------------------------------------
export const GRADE_UNLOCK = {
  2: { base: 125, withSubscription: 100, levelCRequired: 3, cascade: null },
  3: { base: 190, withSubscription: 150, levelCRequired: 5, cascade: 2 },
  4: { base: 250, withSubscription: 200, levelCRequired: 7, cascade: 3 },
};
export const UNLOCK_DISCOUNT_PCT = 20;     // -20% con suscripción activa
export const UNLOCK_DAYS = 30;             // pase temporal 30 días
export const GUARANTEE_MULTIPLIER = 1.5;  // Garantía Anti-Frustración 1,5×
export const HARD_CAP_MULTIPLIER = 5;     // Tope de volumen 5×

export const unlockPrice = (grade, hasActiveSubscription) => {
  const g = GRADE_UNLOCK[grade];
  if (!g) return null;
  return hasActiveSubscription ? g.withSubscription : g.base;
};
export const guaranteeTarget = (pointsSpent) => Math.round(pointsSpent * GUARANTEE_MULTIPLIER);
export const hardCapTarget = (pointsSpent) => pointsSpent * HARD_CAP_MULTIPLIER;
export const guaranteeProgressPct = (pointsReceived, minGuaranteeTarget) =>
  minGuaranteeTarget > 0 ? Math.max(0, Math.min(100, Math.round((pointsReceived / minGuaranteeTarget) * 100))) : null;

/** ¿Se puede desbloquear el grado respetando la cascada G2 → G3 → G4? */
export const canUnlockGrade = ({ grade, levelC, openGrades, hasActiveSubscription }) => {
  const g = GRADE_UNLOCK[grade];
  if (!g) return { ok: false, reason: 'GRADE_MUST_BE_2_3_4' };
  if (Number(levelC) < g.levelCRequired) return { ok: false, reason: 'LEVEL_REQUIREMENT_NOT_MET', needLevel: g.levelCRequired };
  if (g.cascade && Number(openGrades) < g.cascade) return { ok: false, reason: 'CASCADE_REQUIRES_GRADE_' + g.cascade, needGrade: g.cascade };
  return { ok: true, price: unlockPrice(grade, hasActiveSubscription) };
};

// ---------------------------------------------------------------
// Suscripciones cooperativas oficiales + calculadora m²/€ + freno 50%
// ---------------------------------------------------------------
export const SUBSCRIPTION_PLANS = [
  { id: 'explorador', plan: 'Explorador/a', priceMonthly: 4.99, dm2PerMonth: 100, grades: 1, ldPerPeriod: 3, ldPeriod: 'inicial' },
  { id: 'guardian', plan: 'Guardián/a', priceMonthly: 14.99, dm2PerMonth: 400, grades: 2, ldPerPeriod: 3, ldPeriod: 'trimestre' },
  { id: 'campeon', plan: 'Campeón/a', priceMonthly: 49.99, dm2PerMonth: 1500, grades: 3, ldPerPeriod: 3, ldPeriod: 'mes' },
  { id: 'paladin', plan: 'Paladín/a', priceMonthly: 97.99, dm2PerMonth: 3000, grades: 4, ldPerPeriod: 5, ldPeriod: 'mes' },
];

/** Eficiencia m²/€ de cada plan (calculadora interactiva). */
export const planEfficiency = (plan) => {
  const m2 = dm2ToM2(plan.dm2PerMonth);
  return {
    m2PerMonth: m2,
    m2PerEur: plan.priceMonthly > 0 ? m2 / plan.priceMonthly : 0,
  };
};

/**
 * Kündigungsbremse: al cancelar, del saldo inmaduro (< 90 d) se conserva el
 * 50% y el otro 50% retorna al fondo comunitario (Topf B).
 * 100% de dm²/m², 100% de puntos maduros y 100% de XP se conservan siempre.
 */
export const kuendigungsbremse = (unripePoints) => {
  const unripe = Math.max(0, Math.floor(Number(unripePoints) || 0));
  const recycled = Math.floor(unripe * 0.5);
  return { unripeTotal: unripe, unripeKept: unripe - recycled, recycledToCommunity: recycled };
};

// ---------------------------------------------------------------
// Trueque (purchase_trueque_item) + Fondo de Padrinos (donate_to_sponsor_pool)
// ---------------------------------------------------------------
export const TRUEQUE_KINDS = {
  AMAZON: { physical: false, verifiedRequired: false },
  LD_PHYSICAL: { physical: true, verifiedRequired: true },
  LD_WAX: { physical: true, verifiedRequired: true },
  PHYSICAL: { physical: true, verifiedRequired: true },
};
export const WAX_SEAL_TIERS = ['TRIAL_LVL3', 'FULL_PRIVILEGE'];

export const ldPointsPerBill = 100; // 100 P LIFO por billete físico

export const canBuyTrueque = ({ product, membershipStage, waxSealTier }) => {
  const kind = TRUEQUE_KINDS[product?.kind] || TRUEQUE_KINDS.AMAZON;
  if (kind.verifiedRequired && !isVerifiedMember(membershipStage)) {
    return { ok: false, reason: 'PHYSICAL_REQUIRES_VERIFIED_MEMBER_15GENG' };
  }
  if (product?.wax_seal && !WAX_SEAL_TIERS.includes(waxSealTier || 'NONE')) {
    return { ok: false, reason: 'WAX_SEAL_PRIVILEGE_REQUIRED' };
  }
  return { ok: true };
};

export const truequeCost = (product, quantity = 1) => ({
  points: (Number(product?.price_points) || 0) * Math.max(1, quantity),
  eurFee: (Number(product?.eur_fee) || 0) * Math.max(1, quantity),
  ldBills: ['LD_PHYSICAL', 'LD_WAX'].includes(product?.kind)
    ? Math.max(1, quantity) * (Number(product?.ld_bills_per_unit) || 1)
    : 0,
});

// Donación al Fondo Comunitario de Padrinos: 50/50 EUR o 100 P LIFO (Nivel C ≥ 2)
export const DONATION_POINTS_MIN = 100;   // múltiplos de 100 P
export const DONATION_LEVEL_C_REQUIRED = 2;
export const donationRequiresLevel = (levelC) => Number(levelC) >= DONATION_LEVEL_C_REQUIRED;
export const donationPointsValid = (p) => Number(p) >= DONATION_POINTS_MIN && Number(p) % DONATION_POINTS_MIN === 0;

// ---------------------------------------------------------------
// Gobernanza (submit_governance_vote) — pilar D
// ---------------------------------------------------------------
export const VOTE_LEVEL_REQUIRED = 4;   // 250 XP D
export const PROPOSE_LEVEL_REQUIRED = 5; // 450 XP D
export const VOTE_REWARDS = { points: 10, xpD: 20, xpC: 10 };

export const canVote = (levelD) => Number(levelD) >= VOTE_LEVEL_REQUIRED;
export const canPropose = (levelD) => Number(levelD) >= PROPOSE_LEVEL_REQUIRED;

// ---------------------------------------------------------------
// Lotería Serendipity (buy_serendipity_ticket) — regla Boden-First
// ---------------------------------------------------------------
export const SERENDIPITY_TICKET_PRICE_P = 50;
export const SERENDIPITY_BODEN_FIRST_DM2 = 2;   // fixed_dm2 >= 2
export const SERENDIPITY_PIONEER_CAP_PER_MONTH = 2; // máx. 2 boletos/mes en Corredor Pionero

export const serendipityGate = ({ membershipStage, fixedDm2 = 0, pioneerHarvestedDm2 = 0, ticketsThisMonth = 0 }) => {
  if (!isVerifiedMember(membershipStage)) return { ok: false, reason: 'VERIFIED_MEMBER_15GENG_REQUIRED' };
  if ((Number(fixedDm2) || 0) < SERENDIPITY_BODEN_FIRST_DM2) return { ok: false, reason: 'BODEN_FIRST: need >= 2 dm2 consolidated' };
  if (isPioneerCorridor(pioneerHarvestedDm2) && (Number(ticketsThisMonth) || 0) >= SERENDIPITY_PIONEER_CAP_PER_MONTH) {
    return { ok: false, reason: 'MAX_2_TICKETS_PER_MONTH_IN_PIONEER_CORRIDOR' };
  }
  return { ok: true, remainingThisMonth: isPioneerCorridor(pioneerHarvestedDm2)
    ? SERENDIPITY_PIONEER_CAP_PER_MONTH - (Number(ticketsThisMonth) || 0) : null };
};

// ---------------------------------------------------------------
// Utilidades de formato para la UI
// ---------------------------------------------------------------
export const formatEur = (v) => `${(Number(v) || 0).toFixed(2).replace('.', ',')} €`;
