/**
 * FASE 9.5 — Tests de contrato: 100% database-driven, control total desde
 * /admin, calibración exacta del Día 1 y propagación en tiempo real de
 * useSystemConfig().
 *
 *  - Migración 20261124110000: idempotente (sin BOM/BEGIN/DROP TABLE), siembra
 *    todas las reglas del manual, define tablas + helpers + RPCs admin con
 *    require_admin, y submit_genesis_quest ya no tiene +100 P hardcodeado.
 *  - Calibración Día 1 (pura): 1 dm² + 15 + 10 + 15 + 10 = 1 dm² + 50 P,
 *    +25 P al padrino, 250 P libres del tope 300 P; y refleja cambios de config.
 *  - Frontend: SystemConfigContext llama a get_public_system_config + Realtime;
 *    toda la UI clave lee useSystemConfig(); /admin tiene los 4 paneles.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FALLBACK_CONFIG, normalizeSystemConfig, ruleNum, ruleJson,
  pointsPerDm2, dm2PerM2, pointsPerM2, getPlans, day1Summary,
  gradeUnlockTable, anastomosisRules, anastomosisScaleCfg, serendipityRules,
  xpThresholdsCfg, kuendigungsbremseCfg,
} from '@/utils/phase95SystemConfig';
import { kuendigungsbremse, unlockPrice, canUnlockGrade, serendipityGate, harvestGate } from '@/utils/phase6WalletTruequeGovernance';
import { skillNodeState } from '@/utils/phase5MissionsSkillTree';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const MIG = 'supabase/migrations/20261124110000_phase95_db_driven_rules_and_day1_fix.sql';

describe('Fase 9.5 — Migración maestra (idempotencia y contenido)', () => {
  const mig = read(MIG);

  it('existe, sin BOM, sin BEGIN/COMMIT y sin DROP TABLE (fuera de comentarios)', () => {
    const buf = fs.readFileSync(path.join(ROOT, MIG));
    expect(buf[0]).not.toBe(0xEF); // sin BOM
    expect(mig).not.toMatch(/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/m);
    const sinComentarios = mig.replace(/--[^\n]*/g, '');
    expect(sinComentarios).not.toMatch(/DROP\s+TABLE/i);
  });

  it('crea las 4 tablas maestras + auditoría con RLS', () => {
    for (const t of ['system_rules_config', 'subscription_plans', 'admin_config_audit_log']) {
      expect(mig).toContain(`CREATE TABLE IF NOT EXISTS public.${t}`);
    }
    expect(mig).toContain('ALTER TABLE public.system_rules_config ENABLE ROW LEVEL SECURITY');
    expect(mig).toContain('ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY');
    expect(mig).toContain('ALTER TABLE public.admin_config_audit_log ENABLE ROW LEVEL SECURITY');
    expect(mig).toContain('ALTER TABLE public.xp_level_thresholds ENABLE ROW LEVEL SECURITY');
  });

  it('siembra TODAS las reglas del manual con ON CONFLICT DO NOTHING', () => {
    const keys = [
      'points_per_dm2', 'dm2_per_m2', 'day1_initial_reserved_dm2', 'day1_genesis_quest_points',
      'day1_genesis_base_xp_a', 'day1_genesis_choice_xp', 'day1_step3_rooting_points', 'day1_step3_rooting_xp_c',
      'monthly_effort_points_cap', 'yearly_network_bounty_eur_cap', 'lifo_maturation_days',
      'pioneer_corridor_dm2_limit', 'counter_financing_net_pct', 'subscription_cancel_unripe_keep_pct',
      'myzel_activity_splits', 'myzel_cashflow_pool_pct', 'myzel_cashflow_splits', 'grade_unlock_prices',
      'anastomose_rules', 'sybil_and_entropy_rules',
    ];
    for (const k of keys) expect(mig).toContain(`'${k}'`);
    expect(mig).toContain('ON CONFLICT (rule_key) DO NOTHING');
    // valores exactos del manual
    expect(mig).toContain("('points_per_dm2', 'economy', 100");
    expect(mig).toContain("('monthly_effort_points_cap', 'economy', 300");
    expect(mig).toContain("('yearly_network_bounty_eur_cap', 'lifo_legal', 255");
    expect(mig).toContain("('subscription_cancel_unripe_keep_pct', 'lifo_legal', 50");
    expect(mig).toContain('{"actor": 0.50, "g1": 0.25, "g2": 0.125, "g3": 0.0625, "g4": 0.0625}');
    expect(mig).toContain('{"g2": {"lvl": 3, "base": 125, "sub": 100}');
    expect(mig).toContain('"totp_window_sec": 60');
    expect(mig).toContain('"serendipity_ticket_points": 50');
  });

  it('siembra los 4 planes oficiales en subscription_plans', () => {
    for (const [code, name, price, m2, grades, ld] of [
      ['explorador', 'Explorador/a', '4.99', 1, 1, 3],
      ['guardian', 'Guardián/a', '14.99', 4, 2, 3],
      ['campeon', 'Campeón/a', '49.99', 15, 3, 3],
      ['paladin', 'Paladín/a', '97.99', 30, 4, 5],
    ]) {
      const re = new RegExp(`\\('${code}',\\s*'${name}',\\s*${price},\\s*${m2},\\s*${grades},\\s*${ld}`);
      expect(mig).toMatch(re);
    }
    expect(mig).toContain('ON CONFLICT (plan_code) DO NOTHING');
  });

  it('define helpers + get_public_system_config + 4 RPCs admin con require_admin y auditoría', () => {
    for (const fn of ['get_rule_num', 'get_rule_json', 'get_public_system_config',
      'admin_update_system_rule', 'admin_upsert_subscription_plan', 'admin_upsert_xp_threshold', 'admin_upsert_campaign_event']) {
      expect(mig).toContain(`CREATE OR REPLACE FUNCTION public.${fn}(`);
    }
    expect(mig).toContain("GRANT EXECUTE ON FUNCTION public.get_public_system_config() TO anon, authenticated, service_role");
    const adminRpcs = mig.split('CREATE OR REPLACE FUNCTION').slice(1)
      .filter((b) => b.startsWith(' public.admin_'));
    expect(adminRpcs.length).toBe(4);
    for (const b of adminRpcs) {
      expect(b).toContain('SECURITY DEFINER');
      expect(b).toContain('PERFORM public.require_admin();');
      expect(b).toContain('admin_config_audit_log');
    }
    // Realtime: publicación de las tablas de config
    expect(mig).toContain('ALTER PUBLICATION supabase_realtime ADD TABLE');
  });

  it('submit_genesis_quest: elimina el +100 P gastable y lee todo de system_rules_config', () => {
    const idx = mig.indexOf('CREATE OR REPLACE FUNCTION public.submit_genesis_quest(');
    expect(idx).toBeGreaterThan(-1);
    const body = mig.slice(idx, mig.indexOf('GRANT EXECUTE ON FUNCTION public.submit_genesis_quest'));
    expect(body).not.toContain('v_reward constant integer := 100');
    expect(body).not.toMatch(/v_reward\s*\+\s*v_parked/);
    expect(body).toContain("get_rule_num('day1_genesis_quest_points')");
    expect(body).toContain("get_rule_num('day1_genesis_base_xp_a')");
    expect(body).toContain("get_rule_num('day1_genesis_choice_xp')");
    expect(body).toContain("get_rule_num('day1_initial_reserved_dm2')");
    expect(body).toContain("'amount',0");
    expect(body).toContain("'parked_points',v_parked");
  });

  it('complete_onboarding reserva el dm² inicial en vez de +100 P', () => {
    const idx = mig.indexOf('CREATE OR REPLACE FUNCTION public.complete_onboarding(');
    const body = mig.slice(idx, mig.indexOf('GRANT EXECUTE ON FUNCTION public.complete_onboarding'));
    expect(body).not.toContain('v_amount constant integer := 100');
    expect(body).toContain("get_rule_num('day1_initial_reserved_dm2')");
    expect(body).toContain("'seedling_reserve_'");
    expect(body).toContain("'SEEDLING_PROSPECT'");
  });

  it('todos los RPCs del enunciado leen umbrales de get_rule_num/get_rule_json o subscription_plans', () => {
    for (const fn of ['complete_step3_rooting', 'myzel_distribute_activity', 'myzel_distribute_cashflow',
      'unlock_myzel_grade_lifo', 'initiate_anastomosis', 'confirm_anastomosis', 'harvest_mature_dm2',
      'cancel_subscription_with_brake', 'buy_serendipity_ticket', 'run_monthly_soft_entropy',
      'run_seedling_90d_rollback', 'get_financial_context', 'emit_ic']) {
      const idx = mig.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
      expect(idx).toBeGreaterThan(-1);
      const next = mig.indexOf('CREATE OR REPLACE FUNCTION', idx + 10);
      const body = mig.slice(idx, next === -1 ? undefined : next);
      expect(body).toMatch(/get_rule_num\(|get_rule_json\(|subscription_plans/);
    }
  });
});

describe('Fase 9.5 — Calibración exacta del DÍA 1 (lógica pura)', () => {
  it('1 dm² reservado + 15 P + 10 P + 15 P + 10 P = 1 dm² + 50 P gastables; +25 P al padrino; 250 P libres de 300', () => {
    const s = day1Summary(FALLBACK_CONFIG);
    expect(s.reservedDm2).toBe(1);
    expect(s.genesisPoints).toBe(15);
    expect(s.step3Points).toBe(10);
    expect(s.mission1bPoints).toBe(15);
    expect(s.mission1cPoints).toBe(10);
    expect(s.totalSpendable).toBe(50);          // 15 + 10 + 15 + 10
    expect(s.sponsorEchoPoints).toBe(25);
    expect(s.monthlyCap).toBe(300);
    expect(s.remainingCap).toBe(250);           // 300 - 50
    expect(s.baseXpA).toBe(20);
    expect(s.choiceXp).toBe(5);
    expect(s.step3XpC).toBe(20);
  });

  it('refleja cambios dinámicos de la config (admin puede recalibrar sin tocar código)', () => {
    const editada = normalizeSystemConfig({
      rules: [
        { rule_key: 'day1_genesis_quest_points', numeric_value: 20 },
        { rule_key: 'monthly_effort_points_cap', numeric_value: 400 },
        { rule_key: 'day1_initial_reserved_dm2', numeric_value: 2 },
      ],
      plans: [], xp_thresholds: [], campaigns: [],
    });
    const s = day1Summary(editada);
    expect(s.genesisPoints).toBe(20);
    expect(s.totalSpendable).toBe(55);         // 20 + 10 + 15 + 10
    expect(s.monthlyCap).toBe(400);
    expect(s.remainingCap).toBe(345);
    expect(s.reservedDm2).toBe(2);
    // fallback para claves no tocadas
    expect(s.step3Points).toBe(10);
  });

  it('equivalencias físicas vivas: 100 P = 1 dm², 10.000 P = 1 m²', () => {
    expect(pointsPerDm2(FALLBACK_CONFIG)).toBe(100);
    expect(dm2PerM2(FALLBACK_CONFIG)).toBe(100);
    expect(pointsPerM2(FALLBACK_CONFIG)).toBe(10000);
    expect(ruleNum(FALLBACK_CONFIG, 'yearly_network_bounty_eur_cap')).toBe(255);
    expect(ruleJson(FALLBACK_CONFIG, 'myzel_activity_splits')).toEqual({ actor: 0.5, g1: 0.25, g2: 0.125, g3: 0.0625, g4: 0.0625 });
  });
});

describe('Fase 9.5 — Planes, grados, anastomose, serendipity y freno (desde config)', () => {
  it('getPlans devuelve los 4 planes con m²/€ correctos', () => {
    const plans = getPlans(FALLBACK_CONFIG);
    expect(plans.map((p) => p.id)).toEqual(['explorador', 'guardian', 'campeon', 'paladin']);
    expect(plans[0]).toMatchObject({ plan: 'Explorador/a', priceMonthly: 4.99, m2PerMonth: 1, dm2PerMonth: 100, grades: 1, ldPerPeriod: 3, ldPeriod: 'inicial' });
    expect(plans[3]).toMatchObject({ plan: 'Paladín/a', priceMonthly: 97.99, m2PerMonth: 30, dm2PerMonth: 3000, grades: 4, ldPerPeriod: 5 });
    const eff = plans[0].m2PerMonth / plans[0].priceMonthly;
    expect(eff).toBeCloseTo(1 / 4.99, 5);
  });

  it('Dual-Unlocking desde grade_unlock_prices: precios, días y multiplicadores', () => {
    const t = gradeUnlockTable(FALLBACK_CONFIG);
    expect(t.grades[2]).toMatchObject({ base: 125, withSubscription: 100, levelCRequired: 3, discountPct: 20 });
    expect(t.grades[4]).toMatchObject({ base: 250, withSubscription: 200, levelCRequired: 7 });
    expect(t.days).toBe(30);
    expect(t.minGuaranteeMult).toBe(1.5);
    expect(t.hardCapMult).toBe(5);
    expect(unlockPrice(2, false, FALLBACK_CONFIG)).toBe(125);
    expect(unlockPrice(2, true, FALLBACK_CONFIG)).toBe(100);
    expect(canUnlockGrade({ grade: 3, levelC: 5, openGrades: 1, hasActiveSubscription: false }, FALLBACK_CONFIG).ok).toBe(false);
    expect(canUnlockGrade({ grade: 3, levelC: 5, openGrades: 2, hasActiveSubscription: false }, FALLBACK_CONFIG).ok).toBe(true);
  });

  it('Anastomose: ventana 60 s, cooldown 30 d y escala 3+27 desde anastomose_rules', () => {
    const r = anastomosisRules(FALLBACK_CONFIG);
    expect(r.windowS).toBe(60);
    expect(r.cooldownDays).toBe(30);
    expect(anastomosisScaleCfg(FALLBACK_CONFIG, 0)).toMatchObject({ actorPoints: 10, xpC: 25 });
    expect(anastomosisScaleCfg(FALLBACK_CONFIG, 3)).toMatchObject({ actorPoints: 2, xpC: 10 });
    expect(anastomosisScaleCfg(FALLBACK_CONFIG, 30)).toMatchObject({ actorPoints: 0, xpC: 5 });
  });

  it('Serendipity: boleto 50 P, Boden-First ≥ 2 dm², cap 2/mes en corredor', () => {
    const sr = serendipityRules(FALLBACK_CONFIG);
    expect(sr).toEqual({ ticketPriceP: 50, minDm2: 2, pioneerCapPerMonth: 2 });
    expect(serendipityGate({ membershipStage: 'VERIFIED_MEMBER_15GENG', fixedDm2: 1, pioneerHarvestedDm2: 0, ticketsThisMonth: 0 }, FALLBACK_CONFIG).reason).toMatch(/^BODEN_FIRST/);
    expect(serendipityGate({ membershipStage: 'VERIFIED_MEMBER_15GENG', fixedDm2: 5, pioneerHarvestedDm2: 0, ticketsThisMonth: 2 }, FALLBACK_CONFIG).reason).toMatch(/^MAX_2/);
    expect(serendipityGate({ membershipStage: 'VERIFIED_MEMBER_15GENG', fixedDm2: 5, pioneerHarvestedDm2: 0, ticketsThisMonth: 1 }, FALLBACK_CONFIG).ok).toBe(true);
  });

  it('Kündigungsbremse con % vivo: 50% por defecto, ajustable por config', () => {
    expect(kuendigungsbremseCfg(100, FALLBACK_CONFIG)).toMatchObject({ unripeTotal: 100, keepPct: 50, unripeKept: 50, recycledToCommunity: 50 });
    expect(kuendigungsbremse(100)).toEqual({ unripeTotal: 100, unripeKept: 50, recycledToCommunity: 50 }); // fallback sin cfg
    const cfg60 = normalizeSystemConfig({ rules: [{ rule_key: 'subscription_cancel_unripe_keep_pct', numeric_value: 60 }], plans: [], xp_thresholds: [], campaigns: [] });
    expect(kuendigungsbremseCfg(100, cfg60)).toMatchObject({ keepPct: 60, unripeKept: 60, recycledToCommunity: 40 });
    expect(kuendigungsbremse(100, cfg60)).toEqual({ unripeTotal: 100, unripeKept: 60, recycledToCommunity: 40 });
  });

  it('harvestGate usa points_per_dm2 y escudo fiscal de la config', () => {
    const g = harvestGate({ membershipStage: 'VERIFIED_MEMBER_15GENG', pioneerHarvestedDm2: 0, totalPoints: 250, amountDm2: 2, yearlyEurUsed: 0 }, FALLBACK_CONFIG);
    expect(g.costP).toBe(200);
    expect(g.dm2Max).toBe(2);
    expect(harvestGate({ membershipStage: 'VERIFIED_MEMBER_15GENG', pioneerHarvestedDm2: 0, totalPoints: 0, amountDm2: 1, yearlyEurUsed: 255 }, FALLBACK_CONFIG).reason).toBe('TAX_SHIELD_255EUR_YEAR_CAP_REACHED');
  });

  it('Skill-Tree lee xp_level_thresholds de la config (con fallback idéntico)', () => {
    const th = xpThresholdsCfg(FALLBACK_CONFIG);
    expect(th.length).toBe(10);
    expect(th[9]).toEqual({ level: 10, xp: 3300, bonus: 100 });
    expect(skillNodeState(250, FALLBACK_CONFIG).level).toBe(4);
    expect(skillNodeState(250).level).toBe(4); // fallback sin cfg
    expect(skillNodeState(250, FALLBACK_CONFIG).levelUpBonus).toBe(25);
  });
});

describe('Fase 9.5 — Frontend 100% Supabase + control total en /admin', () => {
  it('SystemConfigContext carga get_public_system_config y se suscribe vía Realtime a las 4 tablas', () => {
    const src = read('src/contexts/SystemConfigContext.jsx');
    expect(src).toContain("supabase.rpc('get_public_system_config')");
    for (const t of ['system_rules_config', 'subscription_plans', 'xp_level_thresholds', 'campaigns_and_events']) {
      expect(src).toContain(`'${t}'`);
    }
    expect(src).toContain("postgres_changes");
    expect(src).toContain('export const useSystemConfig');
    expect(read('src/main.jsx')).toContain('SystemConfigProvider');
  });

  it('toda la UI clave lee useSystemConfig() (sin valores hardcodeados)', () => {
    for (const f of [
      'src/pages/GoldenHour.jsx',
      'src/components/GenesisQuest.jsx',
      'src/components/sections/TranchesSection.jsx',
      'src/components/sections/WalletSection.jsx',
      'src/components/sections/ReferralSection.jsx',
      'src/components/myzel/AnastomosePanel.jsx',
      'src/components/sections/SkillTreeSection.jsx',
      'src/components/sections/SerendipitySection.jsx',
    ]) {
      expect(read(f)).toContain('useSystemConfig()');
    }
  });

  it('/genesis-quest conserva su UI (sin cambios de layout) y acredita con los campos S1 devueltos por el RPC', () => {
    const src = read('src/components/GenesisQuest.jsx');
    expect(src).toContain("rpc('submit_genesis_quest'");
    expect(src).toContain('genesisResult?.reward_p');
    expect(src).toContain('genesisResult?.xp_awarded');
    expect(src).toContain('refreshFinancials');
    expect(src).not.toContain('parked_points');
    expect(src).not.toContain('?? 100} P'); // sin fallback +100 P
  });

  it('/admin tiene los paneles de gobierno total y llaman a los RPCs admin_*', () => {
    const dash = read('src/components/admin/AdminDashboard.jsx');
    for (const id of ['coop_rules', 'coop_agio_tranches', 'coop_campaigns']) {
      expect(dash).toContain(`id: '${id}'`);
    }
    // C1: coop_xplevels (tabla legacy de niveles XP) ya no está en el menú
    expect(dash).not.toContain("id: 'coop_xplevels'");
    expect(dash).toContain('Phase95Rules');
    expect(dash).not.toContain('Phase95XpLevels');
    expect(dash).toContain('AgioAndTranchesAdmin');
    expect(dash).toContain('Phase95Campaigns');
    // R2-B: el panel de planes de suscripción fue sustituido por Agio & Tramos
    expect(dash).not.toContain('Phase95Plans');
    expect(read('src/components/admin/phase95/Phase95Rules.jsx')).toContain("rpc('admin_update_system_rule'");
    expect(read('src/components/admin/phase95/Phase95Rules.jsx')).toContain('admin_config_audit_log');
    expect(read('src/components/admin/phase95/Phase95XpLevels.jsx')).toContain("rpc('admin_upsert_xp_threshold'");
    expect(read('src/components/admin/AgioAndTranchesAdmin.jsx')).toContain("rpc('admin_insert_agio_config'");
    expect(read('src/components/admin/AgioAndTranchesAdmin.jsx')).toContain("rpc('admin_grant_hardship_pause'");
    expect(read('src/components/admin/AgioAndTranchesAdmin.jsx')).toContain("rpc('admin_set_tranche_kulanz'");
    expect(read('src/components/admin/phase95/Phase95Campaigns.jsx')).toContain("rpc('admin_upsert_campaign_event'");
  });

  it('las locales definen phase9.cfg y phase9.tabs en los 4 idiomas', () => {
    for (const lang of ['de', 'es', 'en', 'fr']) {
      const j = JSON.parse(read(`src/locales/${lang}.json`));
      expect(typeof j.phase9.cfg.rules_title).toBe('string');
      expect(typeof j.phase9.tabs.rules).toBe('string');
      expect(typeof j.phase9.tabs.campaigns).toBe('string');
      // placeholders parametrizados
      expect(j.goldenHour.explain2_body).toContain('{{pointsPerDm2}}');
      expect(j.phase6.subs.model_desc).toContain('{{keepPct}}');
    }
  });
});
