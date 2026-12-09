/**
 * FASE 9.5 — Configuración 100% database-driven.
 *
 * El servidor (Supabase Staging zbpdmynzossclbkoisgx) es la única fuente de
 * verdad: `get_public_system_config()` devuelve rules / plans /
 * xp_thresholds / campaigns desde `system_rules_config`, `subscription_plans`,
 * `xp_level_thresholds` y `campaigns_and_events`, y `useSystemConfig()` propaga
 * los cambios en tiempo real vía Supabase Realtime.
 *
 * Las constantes FALLBACK_* de este módulo existen ÚNICAMENTE como respaldo
 * aislado para tests unitarios sin red; en producción siempre se usa la
 * configuración viva recibida desde `useSystemConfig()`.
 */

// ---------------------------------------------------------------
// Fallbacks (valores de referencia del manual — solo para tests sin red)
// ---------------------------------------------------------------
export const FALLBACK_RULES = {
  points_per_dm2: { numeric_value: 100 },
  dm2_per_m2: { numeric_value: 100 },
  monthly_effort_points_cap: { numeric_value: 300 },
  counter_financing_net_pct: { numeric_value: 80 },
  day1_initial_reserved_dm2: { numeric_value: 1 },
  day1_genesis_quest_points: { numeric_value: 15 },
  day1_genesis_base_xp_a: { numeric_value: 20 },
  day1_genesis_choice_xp: { numeric_value: 5 },
  day1_step3_rooting_points: { numeric_value: 10 },
  day1_step3_rooting_xp_c: { numeric_value: 20 },
  day1_sponsor_echo_points: { numeric_value: 25 },
  myzel_activity_splits: { json_value: { actor: 0.50, g1: 0.25, g2: 0.125, g3: 0.0625, g4: 0.0625 } },
  myzel_cashflow_pool_pct: { numeric_value: 90 },
  myzel_cashflow_splits: { json_value: { g1: 0.50, g2: 0.25, g3: 0.125, g4: 0.125 } },
  myzel_cashflow_xp_per_pillar: { numeric_value: 50 },
  grade_unlock_prices: { json_value: { g2: { lvl: 3, base: 125, sub: 100 }, g3: { lvl: 5, base: 190, sub: 150 }, g4: { lvl: 7, base: 250, sub: 200 }, days: 30, min_guarantee_mult: 1.5, hard_cap_mult: 5.0 } },
  anastomose_rules: { json_value: { min_lvl_c: 4, totp_window_sec: 60, pair_cooldown_days: 30, tier1_count: 3, tier1_points: 10, tier1_xp_c: 25, tier2_max: 30, tier2_points: 2, tier2_xp_c: 10, tier3_xp_c: 5 } },
  yearly_network_bounty_eur_cap: { numeric_value: 255 },
  lifo_maturation_days: { numeric_value: 90 },
  pioneer_corridor_dm2_limit: { numeric_value: 100 },
  subscription_cancel_unripe_keep_pct: { numeric_value: 50 },
  sybil_and_entropy_rules: { json_value: { max_roots_per_ip_24h: 3, weekly_instant_echo_limit: 2, seedling_rollback_days: 90, seedling_grace_days: 14, entropy_monthly_drop_pct: 10, entropy_floor_pct: 20, verified_autoconvert_days: 180, serendipity_ticket_points: 50, serendipity_min_dm2: 2, serendipity_pioneer_monthly_cap: 2 } },
  ui_feature_flags: { json_value: { sorteos_comunitarios: false, field_pioneer_d2d: false, governance_voting: false, anastomose_in_person: false, trueque_physical_shipping: false } },
};

// ---------------------------------------------------------------
// Fase 10 — ui_feature_flags: bloqueo no destructivo «Próximamente»
// ---------------------------------------------------------------
export const DEFAULT_UI_FLAGS = {
  sorteos_comunitarios: false,
  field_pioneer_d2d: false,
  governance_voting: false,
  anastomose_in_person: false,
  trueque_physical_shipping: false,
};

// EA4 — flujo único de candados: estas 4 secciones cooperativas derivan del
// interruptor maestro de fase + section_locks (no del doble candado legacy).
export const EA_DERIVED_UI_FLAGS = {
  governance_voting: 'governance',
  sorteos_comunitarios: 'serendipity',
  field_pioneer_d2d: 'field_pioneer',
  anastomose_in_person: 'field_pioneer',
};

/**
 * Banderas de visibilidad de secciones (config viva → fallback todas en false).
 * Con `ea = { isEarlyAccess, sectionLocks }` (opcional, p. ej. desde
 * SystemConfigContext) se aplica el flujo único EA4:
 *  - early_access: cada sección deriva de !sectionLocks[lock] (candado reversible).
 *  - production: habilitadas por defecto (desbloqueo en 1 solo clic); un false
 *    explícito del admin se respeta cuando la regla ya no es la semilla completa
 *    en false (fase10/R1 siembra todas en false para el arranque EA).
 * Sin `ea` (llamada legacy de 1 argumento) el comportamiento es el original.
 */
export const uiFeatureFlags = (config, ea = null) => {
  const raw = ruleJson(config, 'ui_feature_flags', null) || {};
  const out = { ...DEFAULT_UI_FLAGS };
  for (const k of Object.keys(DEFAULT_UI_FLAGS)) {
    if (raw[k] !== undefined && raw[k] !== null) out[k] = raw[k] === true || raw[k] === 'true';
  }
  if (ea && typeof ea === 'object') {
    const locks = ea.sectionLocks || {};
    if (ea.isEarlyAccess === true) {
      for (const [flag, lockKey] of Object.entries(EA_DERIVED_UI_FLAGS)) {
        out[flag] = locks[lockKey] !== true;
      }
    } else if (ea.isEarlyAccess === false) {
      const adminTouched = Object.keys(DEFAULT_UI_FLAGS).some((k) => raw[k] === true || raw[k] === 'true');
      for (const flag of Object.keys(EA_DERIVED_UI_FLAGS)) {
        const explicitOff = raw[flag] === false || raw[flag] === 'false';
        out[flag] = adminTouched && explicitOff ? false : true;
      }
    }
  }
  return out;
};

export const FALLBACK_PLANS = [
  { plan_code: 'explorador', display_name: 'Explorador/a', price_eur_monthly: 4.99, direct_m2_monthly: 1, unlocked_myzel_grades: 1, included_physical_ld: 3, ld_delivery_cadence: 'inicial', sort_order: 1, is_active: true },
  { plan_code: 'guardian', display_name: 'Guardián/a', price_eur_monthly: 14.99, direct_m2_monthly: 4, unlocked_myzel_grades: 2, included_physical_ld: 3, ld_delivery_cadence: 'trimestre', sort_order: 2, is_active: true },
  { plan_code: 'campeon', display_name: 'Campeón/a', price_eur_monthly: 49.99, direct_m2_monthly: 15, unlocked_myzel_grades: 3, included_physical_ld: 3, ld_delivery_cadence: 'mes', sort_order: 3, is_active: true },
  { plan_code: 'paladin', display_name: 'Paladín/a', price_eur_monthly: 97.99, direct_m2_monthly: 30, unlocked_myzel_grades: 4, included_physical_ld: 5, ld_delivery_cadence: 'mes', sort_order: 4, is_active: true },
];

export const FALLBACK_XP_THRESHOLDS = [
  { level: 1, xp_required: 0, level_up_bonus_points: 0 },
  { level: 2, xp_required: 40, level_up_bonus_points: 15 },
  { level: 3, xp_required: 120, level_up_bonus_points: 20 },
  { level: 4, xp_required: 250, level_up_bonus_points: 25 },
  { level: 5, xp_required: 450, level_up_bonus_points: 35 },
  { level: 6, xp_required: 750, level_up_bonus_points: 45 },
  { level: 7, xp_required: 1150, level_up_bonus_points: 55 },
  { level: 8, xp_required: 1700, level_up_bonus_points: 65 },
  { level: 9, xp_required: 2400, level_up_bonus_points: 80 },
  { level: 10, xp_required: 3300, level_up_bonus_points: 100 },
];

/** Config de respaldo con la misma forma que get_public_system_config(). */
export const FALLBACK_CONFIG = {
  rules: Object.entries(FALLBACK_RULES).map(([rule_key, v]) => ({
    rule_key, category: 'economy', numeric_value: v.numeric_value ?? null, json_value: v.json_value ?? null,
  })),
  plans: FALLBACK_PLANS,
  xp_thresholds: FALLBACK_XP_THRESHOLDS,
  campaigns: [],
};

// ---------------------------------------------------------------
// Normalización + lecturas
// ---------------------------------------------------------------
export const normalizeSystemConfig = (raw) => {
  if (!raw || typeof raw !== 'object') return null;
  return {
    rules: Array.isArray(raw.rules) ? raw.rules : [],
    plans: Array.isArray(raw.plans) ? raw.plans : [],
    xp_thresholds: Array.isArray(raw.xp_thresholds) ? raw.xp_thresholds : [],
    campaigns: Array.isArray(raw.campaigns) ? raw.campaigns : [],
    fetched_at: raw.fetched_at || null,
  };
};

const rulesMap = (config) => {
  const map = {};
  for (const r of (config?.rules || [])) if (r?.rule_key) map[r.rule_key] = r;
  for (const [k, v] of Object.entries(FALLBACK_RULES)) if (!map[k]) map[k] = { rule_key: k, ...v };
  return map;
};

/** Valor numérico de una regla (config viva → fallback). */
export const ruleNum = (config, key, fallback = null) => {
  const r = rulesMap(config)[key];
  if (r && r.numeric_value !== null && r.numeric_value !== undefined && r.numeric_value !== '') return Number(r.numeric_value);
  if (fallback !== null) return Number(fallback);
  const fb = FALLBACK_RULES[key];
  return fb?.numeric_value !== undefined ? Number(fb.numeric_value) : null;
};

/** Valor JSON de una regla (config viva → fallback). */
export const ruleJson = (config, key, fallback = null) => {
  const r = rulesMap(config)[key];
  if (r && r.json_value !== null && r.json_value !== undefined) return r.json_value;
  if (fallback !== null) return fallback;
  const fb = FALLBACK_RULES[key];
  return fb?.json_value !== undefined ? fb.json_value : null;
};

// ---------------------------------------------------------------
// Derivados económicos comunes
// ---------------------------------------------------------------
export const pointsPerDm2 = (config) => ruleNum(config, 'points_per_dm2', 100);
export const dm2PerM2 = (config) => ruleNum(config, 'dm2_per_m2', 100);
export const pointsPerM2 = (config) => pointsPerDm2(config) * dm2PerM2(config);
export const eurPerDm2 = (config) => 1 / dm2PerM2(config); // 0,01 €/dm² nominal
export const maturityDays = (config) => ruleNum(config, 'lifo_maturation_days', 90);
export const monthlyEffortCap = (config) => ruleNum(config, 'monthly_effort_points_cap', 300);
export const yearlyBountyCapEur = (config) => ruleNum(config, 'yearly_network_bounty_eur_cap', 255);
export const pioneerCorridorLimit = (config) => ruleNum(config, 'pioneer_corridor_dm2_limit', 100);
export const cancelKeepPct = (config) => ruleNum(config, 'subscription_cancel_unripe_keep_pct', 50);
export const dm2ToM2cfg = (dm2, config) => Number(dm2 || 0) / dm2PerM2(config);
export const eurValueOfDm2cfg = (dm2, config) => Number(dm2 || 0) * eurPerDm2(config);

// ---------------------------------------------------------------
// Planes de suscripción (subscription_plans → shape de UI)
// ---------------------------------------------------------------
export const getPlans = (config) => {
  const plans = Array.isArray(config?.plans) && config.plans.length ? config.plans : FALLBACK_PLANS;
  const perM2 = dm2PerM2(config);
  return plans
    .filter((p) => p.is_active !== false)
    .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
    .map((p) => ({
      id: p.plan_code,
      plan: p.display_name,
      priceMonthly: Number(p.price_eur_monthly) || 0,
      m2PerMonth: Number(p.direct_m2_monthly) || 0,
      dm2PerMonth: (Number(p.direct_m2_monthly) || 0) * perM2,
      grades: Number(p.unlocked_myzel_grades) || 1,
      ldPerPeriod: Number(p.included_physical_ld) || 0,
      ldPeriod: p.ld_delivery_cadence || 'mes',
      sortOrder: p.sort_order || 0,
    }));
};

export const findPlan = (config, planNameOrCode) =>
  getPlans(config).find((p) => p.plan === planNameOrCode || p.id === String(planNameOrCode || '').toLowerCase()) || null;

export const planM2cfg = (config, planName) => {
  const p = findPlan(config, planName);
  return p ? p.m2PerMonth : null;
};

// ---------------------------------------------------------------
// Dual-Unlocking (grade_unlock_prices)
// ---------------------------------------------------------------
export const gradeUnlockTable = (config) => {
  const raw = ruleJson(config, 'grade_unlock_prices', {});
  const table = {};
  for (const g of [2, 3, 4]) {
    const def = raw?.[`g${g}`] || {};
    const base = Number(def.base ?? { 2: 125, 3: 190, 4: 250 }[g]);
    const sub = Number(def.sub ?? { 2: 100, 3: 150, 4: 200 }[g]);
    table[g] = {
      base,
      withSubscription: sub,
      levelCRequired: Number(def.lvl ?? { 2: 3, 3: 5, 4: 7 }[g]),
      discountPct: base > 0 ? Math.round((1 - sub / base) * 100) : 20,
    };
  }
  return {
    grades: table,
    days: Number(raw?.days ?? 30),
    minGuaranteeMult: Number(raw?.min_guarantee_mult ?? 1.5),
    hardCapMult: Number(raw?.hard_cap_mult ?? 5.0),
  };
};

export const unlockPriceCfg = (config, grade, hasActiveSubscription) => {
  const g = gradeUnlockTable(config).grades[grade];
  if (!g) return null;
  return hasActiveSubscription ? g.withSubscription : g.base;
};

// ---------------------------------------------------------------
// Anastomose (anastomose_rules) — ventana TOTP, cooldown, escala 3+27
// ---------------------------------------------------------------
export const anastomosisRules = (config) => {
  const r = ruleJson(config, 'anastomose_rules', {});
  return {
    windowS: Number(r.totp_window_sec ?? 60),
    minLvlC: Number(r.min_lvl_c ?? 4),
    cooldownDays: Number(r.pair_cooldown_days ?? 30),
    tier1: { maxCount: Number(r.tier1_count ?? 3), points: Number(r.tier1_points ?? 10), xpC: Number(r.tier1_xp_c ?? 25) },
    tier2: { maxCount: Number(r.tier2_max ?? 30), points: Number(r.tier2_points ?? 2), xpC: Number(r.tier2_xp_c ?? 10) },
    tier3: { xpC: Number(r.tier3_xp_c ?? 5) },
  };
};

/** Escala "3 + 27" leída de anastomose_rules. */
export const anastomosisScaleCfg = (config, monthCount) => {
  const r = anastomosisRules(config);
  const n = Number(monthCount) || 0;
  if (n < r.tier1.maxCount) return { tier: `1-${r.tier1.maxCount}`, actorPoints: r.tier1.points, networkPoints: r.tier1.points, xpC: r.tier1.xpC };
  if (n < r.tier2.maxCount) return { tier: `${r.tier1.maxCount + 1}-${r.tier2.maxCount}`, actorPoints: r.tier2.points, networkPoints: r.tier2.points, xpC: r.tier2.xpC };
  return { tier: `${r.tier2.maxCount + 1}+`, actorPoints: 0, networkPoints: 0, xpC: r.tier3.xpC };
};

// ---------------------------------------------------------------
// Serendipity (sybil_and_entropy_rules)
// ---------------------------------------------------------------
export const serendipityRules = (config) => {
  const r = ruleJson(config, 'sybil_and_entropy_rules', {});
  return {
    ticketPriceP: Number(r.serendipity_ticket_points ?? 50),
    minDm2: Number(r.serendipity_min_dm2 ?? 2),
    pioneerCapPerMonth: Number(r.serendipity_pioneer_monthly_cap ?? 2),
  };
};

// ---------------------------------------------------------------
// Niveles XP (xp_level_thresholds)
// ---------------------------------------------------------------
export const xpThresholdsCfg = (config) => {
  const list = Array.isArray(config?.xp_thresholds) && config.xp_thresholds.length
    ? config.xp_thresholds
    : FALLBACK_XP_THRESHOLDS;
  return [...list]
    .map((t) => ({ level: Number(t.level), xp: Number(t.xp_required), bonus: Number(t.level_up_bonus_points) || 0 }))
    .sort((a, b) => a.level - b.level);
};

export const xpLevelFromXpCfg = (config, xp) => {
  let lvl = 1;
  for (const t of xpThresholdsCfg(config)) if (Number(xp) >= t.xp) lvl = t.level;
  return lvl;
};

// ---------------------------------------------------------------
// Calibración exacta del DÍA 1 (reglas day1_* + misiones 1b/1c)
//   1 dm² reservado + 15 P (genesis) + 10 P (paso 3) + 15 P (1b) + 10 P (1c)
//   = 1 dm² reservado + 50 P gastables · +25 P al padrino · 250 P libres del tope 300 P
// ---------------------------------------------------------------
export const day1Summary = (config, missionRewards = {}) => {
  const reservedDm2 = ruleNum(config, 'day1_initial_reserved_dm2', 1);
  const genesisPoints = ruleNum(config, 'day1_genesis_quest_points', 15);
  const step3Points = ruleNum(config, 'day1_step3_rooting_points', 10);
  const mission1b = Number(missionRewards.m1b ?? 15);
  const mission1c = Number(missionRewards.m1c ?? 10);
  const sponsorEcho = ruleNum(config, 'day1_sponsor_echo_points', 25);
  const cap = monthlyEffortCap(config);
  const totalSpendable = genesisPoints + step3Points + mission1b + mission1c;
  return {
    reservedDm2,
    genesisPoints,
    step3Points,
    mission1bPoints: mission1b,
    mission1cPoints: mission1c,
    totalSpendable,
    sponsorEchoPoints: sponsorEcho,
    monthlyCap: cap,
    remainingCap: cap - totalSpendable,
    baseXpA: ruleNum(config, 'day1_genesis_base_xp_a', 20),
    choiceXp: ruleNum(config, 'day1_genesis_choice_xp', 5),
    step3XpC: ruleNum(config, 'day1_step3_rooting_xp_c', 20),
  };
};

// ---------------------------------------------------------------
// Kündigungsbremse con % vivo desde reglas
// ---------------------------------------------------------------
export const kuendigungsbremseCfg = (unripePoints, config) => {
  const unripe = Math.max(0, Math.floor(Number(unripePoints) || 0));
  const keepPct = cancelKeepPct(config);
  const recycled = Math.floor(unripe * (100 - keepPct) / 100);
  return { unripeTotal: unripe, keepPct, unripeKept: unripe - recycled, recycledToCommunity: recycled };
};
