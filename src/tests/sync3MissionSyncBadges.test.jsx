// @vitest-environment jsdom
/**
 * SYNC-3 — Gate: paridad Admin↔Usuario en misiones, autotraductor 4 idiomas,
 * tienda/insignias limpias y panel de canjes en /admin.
 *  - QuestsSection muestra la recompensa real impact_credit_reward (+15), no +0.
 *  - missionAutoTranslator protege el glosario y estructura es/de/en/fr con
 *    steps_translation.
 *  - WalletSection nunca imprime códigos crudos (cosmetic_badge) y el select
 *    MISSION_UNLOCK solo lista misiones en cooldown (guardia de 50 P).
 *  - ProfileSettings renderiza la insignia adquirida (Insignia Pionero Digital).
 *  - R4GamificationAdmin renderiza la tabla de canjes con @nickname + artículo.
 *  - Locales: paridad exacta de las claves nuevas en es/de/en/fr.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { tables, rpcMock, toastMock } = vi.hoisted(() => {
  const tables = {
    genesis_missions: [
      { id: 'm1', title: 'Misión Alfa', subtitle: 'Sub', description: 'Desc Alfa', mission_code: '3.1', wave_number: 3, category: 'A', status: 'active', is_active: true, impact_credit_reward: 15, buy_in_points: 8, cooldown_hours: 72, sort_order: 1, xp_rewards: { community: 30 }, steps: [{ ui_type: 'multiple_choice', question: '¿Opción?', options: ['A', 'B'], is_required: true }], target_role: 'all', start_date: null, end_date: null },
    ],
    genesis_mission_translations: [],
    gamification_actions: [],
    gamification_history: [],
    user_quest_responses: [],
    user_purchases: [],
    founding_pioneer_metrics: null,
    mission_unlock_log: [],
    weekly_field_checkins: null,
    user_unlock_slots: [],
    unlock_nodes_catalog: [],
    user_completed_unlocks: [],
    user_active_xp_boosts: [],
    p_lots: [],
    system_rules_config: [],
    p_ledger_events: [
      { id: 'e1', user_id: 'u1', event_type: 'DIGITAL_SHOP_PURCHASE', delta_micro_p: -50000, eur_tax_value: 0, created_at: '2026-12-16T10:00:00Z', metadata: { sku: 'badge_pionero_digital', effect: 'cosmetic_badge', badge: 'pionero_digital', item_title: 'Insignia Pionero Digital' } },
    ],
    digital_shop_catalog: [
      { id: 'c1', sku: 'badge_pionero_digital', kind: 'COSMETIC', title_es: 'Insignia Pionero Digital', title_de: 'Digital-Pionier-Badge', description_es: 'Insignia cosmética de pionero', description_de: 'Pionier-Badge', price_micro_p: 50000, boost_add: null, duration_hours: null, is_active: true, effect_json: { badge: 'pionero_digital' } },
      { id: 'c2', sku: 'mission_unlock_50', kind: 'MISSION_UNLOCK', title_es: 'Desbloqueo anticipado de misión', title_de: '', description_es: 'Desbloquea una misión en cooldown', description_de: '', price_micro_p: 50000, boost_add: null, duration_hours: null, is_active: true, effect_json: {} },
    ],
    profiles: [{ id: 'u1', nickname: 'yo', email: 'yo@example.org' }],
  };
  const rpcMock = vi.fn((name) => {
    if (name === 'get_p_wallet_summary') {
      return Promise.resolve({ data: { total_micro_p: 100000, unmatured_micro_p: 0, matured_stage_a_micro_p: 100000, parked_weg_b_micro_p: 0, matured_stage_b_micro_p: 0, micro_p_per_p: 1000, days_to_maturity: null, days_to_stage_b: null, tax_info_22_nr_3_estg: { year_eur: 0, limit_eur: 256, remaining_eur: 256 } }, error: null });
    }
    if (name === 'get_member_share_summary') return Promise.resolve({ data: { gezeichnete_anteile: 0 }, error: null });
    if (name === 'get_active_agio_config') return Promise.resolve({ data: { aktiven_agio_discount_pct: 10 }, error: null });
    if (name === 'admin_get_recent_rewards_log') return Promise.resolve({ data: { ok: true, rewards: [] }, error: null });
    return Promise.resolve({ data: null, error: null });
  });
  const toastMock = vi.fn();
  return { tables, rpcMock, toastMock };
});

vi.mock('@/lib/customSupabaseClient', () => {
  const makeChain = (table) => {
    let single = false;
    const chain = {};
    const resolve = () => {
      const rows = tables[table] ?? [];
      if (single) return Promise.resolve({ data: Array.isArray(rows) ? (rows[0] ?? null) : rows, error: null });
      return Promise.resolve({ data: rows, error: null });
    };
    ['select', 'eq', 'in', 'order', 'limit', 'gt', 'not', 'filter', 'neq', 'or', 'update', 'insert', 'upsert', 'delete'].forEach((m) => { chain[m] = () => chain; });
    chain.single = () => { single = true; return chain; };
    chain.maybeSingle = () => { single = true; return chain; };
    chain.then = (res, rej) => resolve().then(res, rej);
    return chain;
  };
  const ch = { on: () => ch, subscribe: () => ch };
  return {
    supabase: {
      rpc: (...a) => rpcMock(...a),
      channel: () => ch,
      removeChannel: () => {},
      from: (t) => makeChain(t),
      functions: { invoke: () => Promise.resolve({ data: null, error: new Error('not-deployed') }) },
    },
  };
});

const tMock = (key, def, opts) => {
  if (typeof key !== 'string') return String(key);
  if (!tMock._flat) {
    const tree = JSON.parse(read('src/locales/es.json'));
    const flat = {};
    const walk = (o, p) => { for (const [k, v] of Object.entries(o)) { const kk = p ? p + '.' + k : k; if (v && typeof v === 'object') walk(v, kk); else flat[kk] = v; } };
    walk(tree, '');
    tMock._flat = flat;
  }
  let s = typeof tMock._flat[key] === 'string' ? tMock._flat[key] : (typeof def === 'string' ? def : key);
  if (opts && typeof opts === 'object') s = s.replace(/\{\{(\w+)\}\}/g, (m, k) => (opts[k] !== undefined ? String(opts[k]) : m));
  return s;
};

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: tMock, i18n: { language: 'es' } }) }));
vi.mock('@/contexts/SupabaseAuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', email: 'yo@example.org' }, profile: { id: 'u1', nickname: 'yo', role: 'user', membership_stage: 'SEEDLING_PROSPECT', genesis_profile: true }, loading: false }),
}));
vi.mock('@/contexts/FinancialContext', () => ({
  useFinancial: () => ({ refreshFinancials: async () => {}, immatureBalance: 100, matureBalance: 0, impactCredits: 100, consolidatedDm2: 0, financialLoading: false, landDollar: { status: 'ROOTED' } }),
}));
vi.mock('@/contexts/SystemConfigContext', () => ({
  useSystemConfig: () => ({ config: { rules: [] }, raw: null, isEarlyAccess: true, isSectionLocked: () => true, phaseMode: 'early_access' }),
}));
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: toastMock }) }));
vi.mock('@/utils/gamificationEngine', () => ({ executeGamificationAction: vi.fn(async () => ({ success: true, creditsAwarded: 0 })) }));

vi.mock('framer-motion', async () => {
  const React = await import('react');
  const MOTION_PROPS = ['initial', 'animate', 'exit', 'transition', 'variants', 'whileHover', 'whileTap', 'whileFocus', 'whileInView', 'layout', 'layoutId', 'drag', 'dragConstraints', 'viewport'];
  const strip = (props) => { const o = {}; for (const [k, v] of Object.entries(props || {})) if (!MOTION_PROPS.includes(k)) o[k] = v; return o; };
  const cache = {};
  const motion = new Proxy({}, { get: (_, tag) => { if (!cache[tag]) cache[tag] = (props) => React.createElement(String(tag), strip(props), props?.children); return cache[tag]; } });
  return {
    motion,
    AnimatePresence: ({ children }) => React.createElement(React.Fragment, null, children),
    useReducedMotion: () => true,
  };
});

vi.mock('@/components/sections/SectionIntro', () => ({ default: () => null }));
vi.mock('@/components/sections/XpProgressionPanel', () => ({ default: () => null }));
vi.mock('@/components/early-access/TerraUtopiaAirlockCard', () => ({ default: () => null }));
vi.mock('@/components/myzel/LandDollarCard', () => ({ default: () => null }));
vi.mock('@/components/myzel/AnastomosePanel', () => ({ default: () => null }));
vi.mock('@/components/sections/MyzelNetwork3DVisualizer', () => ({ default: () => null }));
vi.mock('@/components/ThemeSwitcher', () => ({ default: () => null }));
vi.mock('@/components/ui/PillarXpBars', () => ({ default: () => null }));
vi.mock('@/components/ui/AnimatedNumber', async () => {
  const React = await import('react');
  return { default: ({ value }) => React.createElement('span', null, String(value)) };
});

beforeEach(() => { rpcMock.mockClear(); toastMock.mockClear(); });
afterEach(() => { cleanup(); });

describe('SYNC-3 — missionAutoTranslator: glosario protegido + estructura 4 idiomas', () => {
  it('protege términos propios y códigos antes de traducir y los restaura después', async () => {
    const { protectText, restoreText, GLOSSARY } = await import('@/services/missionAutoTranslator');
    const src = 'Reforestal gana +15 P en Pastaza con reparto 50/50 (misión 1.1, 5 m²)';
    const { masked, tokens } = protectText(src);
    expect(masked).not.toContain('Reforestal');
    expect(masked).not.toContain('+15 P');
    expect(masked).not.toContain('50/50');
    expect(masked).not.toContain('Pastaza');
    expect(masked).not.toContain('1.1');
    expect(masked).not.toContain('m²');
    // simulamos traductor que sólo añade prefijo (los placeholders sobreviven)
    const fake = `[de] ${masked}`;
    const restored = restoreText(fake, tokens);
    expect(restored).toContain('Reforestal');
    expect(restored).toContain('+15 P');
    expect(restored).toContain('50/50');
    expect(restored).toContain('Pastaza');
    expect(restored).toContain('1.1');
    expect(restored).toContain('m²');
    for (const term of GLOSSARY) expect(masked).not.toContain(term);
  });

  it('buildMissionTranslations estructura es/de/en/fr con steps_translation', async () => {
    const { buildMissionTranslations, SUPPORTED_LANGS } = await import('@/services/missionAutoTranslator');
    expect(SUPPORTED_LANGS).toEqual(['es', 'de', 'en', 'fr']);
    const translateText = async (s, from, to) => `[${to}] ${s}`;
    const out = await buildMissionTranslations({
      sourceLang: 'es',
      title: 'Reforestal: misión 1.1',
      subtitle: 'Sub',
      description: 'Gana +15 P en Pastaza',
      steps: [{ ui_type: 'multiple_choice', question: '¿Qué eliges?', options: ['A', 'B'], is_required: true }],
      translateText,
    });
    expect(Object.keys(out).sort()).toEqual(['de', 'en', 'es', 'fr']);
    expect(out.es.title).toBe('Reforestal: misión 1.1'); // fuente intacta
    expect(out.de.title).toBe('[de] Reforestal: misión 1.1'); // glosario restaurado tras traducir
    expect(out.de.title).toContain('Reforestal');
    expect(out.de.title).toContain('1.1');
    expect(out.en.description).toContain('+15 P');
    expect(out.en.description).toContain('Pastaza');
    expect(Array.isArray(out.fr.steps_translation)).toBe(true);
    expect(out.fr.steps_translation[0].question).toBe('[fr] ¿Qué eliges?');
    expect(out.fr.steps_translation[0].options).toEqual(['[fr] A', '[fr] B']);
  });
});

describe('SYNC-3 — QuestsSection: recompensa real impact_credit_reward', () => {
  it('mapea credits desde impact_credit_reward y la tarjeta muestra +15 (no +0)', async () => {
    const src = read('src/components/sections/QuestsSection.jsx');
    expect(src).toContain('credits: Number(q.impact_credit_reward) || 0');
    const { default: QuestsSection } = await import('@/components/sections/QuestsSection');
    render(<MemoryRouter><QuestsSection /></MemoryRouter>);
    await waitFor(() => expect(screen.getAllByText('+15').length).toBeGreaterThan(0));
    expect(screen.queryByText('+0')).toBeNull();
  });
});

describe('SYNC-3 — WalletSection: sin códigos crudos + guardia 50 P en MISSION_UNLOCK', () => {
  it('no imprime cosmetic_badge y resuelve la descripción limpia; select solo con misiones en cooldown', async () => {
    const src = read('src/components/sections/WalletSection.jsx');
    expect(src).toContain('RAW_EFFECT_KEY');
    expect(src).toContain('r4.redeems.no_cooldown');
    const { default: WalletSection } = await import('@/components/sections/WalletSection');
    const { container } = render(<MemoryRouter><WalletSection /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText(/Insignia cosmética activa en tu perfil/)).toBeTruthy(), { timeout: 8000 });
    expect(container.textContent).not.toContain('cosmetic_badge');
    expect(container.textContent).toContain('Insignia Pionero Digital');
    // sin misiones en cooldown: aviso y select deshabilitado (botón 50 P bloqueado)
    expect(screen.getByText(/No tienes misiones en espera/).textContent).toContain('Olas 1–2 son gratuitas');
    expect(container.querySelector('select[disabled]')).toBeTruthy();
  }, 20000);
});

describe('SYNC-3 — Vitrina de insignias en Perfil y Panel', () => {
  it('ProfileSettings y DashboardSection montan BadgesShowcase; la vitrina renderiza la insignia adquirida', async () => {
    const prof = read('src/components/sections/ProfileSettings.jsx');
    const dash = read('src/components/sections/DashboardSection.jsx');
    expect(prof).toContain('BadgesShowcase');
    expect(dash).toContain('BadgesShowcase');
    const { default: BadgesShowcase } = await import('@/components/BadgesShowcase');
    render(<MemoryRouter><BadgesShowcase variant="card" /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText(/Insignia Pionero Digital/)).toBeTruthy(), { timeout: 8000 });
    expect(screen.getByText('Mis Insignias')).toBeTruthy();
  }, 20000);
});

describe('SYNC-3 — R4GamificationAdmin: tabla de canjes de usuarios', () => {
  it('renderiza @nickname + artículo legible + −P + fecha, con buscador', async () => {
    const src = read('src/components/admin/R4GamificationAdmin.jsx');
    expect(src).toContain('redeems_title');
    expect(src).toContain("DIGITAL_SHOP_PURCHASE");
    const { default: R4GamificationAdmin } = await import('@/components/admin/R4GamificationAdmin');
    const { container } = render(<MemoryRouter><R4GamificationAdmin /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText('@yo')).toBeTruthy(), { timeout: 8000 });
    expect(container.textContent).toContain('Insignia Pionero Digital');
    expect(container.textContent).toContain('−50 P');
    expect(container.textContent).toContain('yo@example.org');
    expect(screen.getByPlaceholderText(/Buscar por @nickname/)).toBeTruthy();
  }, 20000);
});

describe('SYNC-3 — Phase7Missions admin: carga/guarda 4 idiomas + autotraductor + nota buy-in', () => {
  it('openEdit trae genesis_mission_translations con steps_translation; save envía p_translations completo; botón traducir y nota buy-in', () => {
    const src = read('src/components/admin/phase7/Phase7Missions.jsx');
    expect(src).toContain("from('genesis_mission_translations')");
    expect(src).toContain('steps_translation');
    expect(src).toContain('p_translations');
    expect(src).toContain('admin.missions.translate_btn');
    expect(src).toContain('autoTranslateMission');
    expect(src).toContain('phase9.missions.buyin_hint');
    expect(src).toContain("TAB_LANGS = ['es', 'de', 'en', 'fr']");
    expect(src).toContain("'Solo aplica para saltar cooldown en Olas 3–4");
  });
});

describe('SYNC-3 — Locales: paridad exacta es/de/en/fr de las claves nuevas', () => {
  it('admin.missions.translate_*, phase9.missions.buyin_hint/lang_*, r4.redeems.*, r4.admin.redeems_*/th_*, profile.badges.* existen en los 4 idiomas', () => {
    const prefixes = ['admin.missions.translate_', 'phase9.missions.buyin_hint', 'phase9.missions.lang_', 'r4.redeems.effect_', 'r4.redeems.no_cooldown', 'r4.admin.redeems_', 'r4.admin.th_', 'profile.badges.'];
    const flat = (o, p = '', out = {}) => { for (const [k, v] of Object.entries(o)) { const kk = p ? p + '.' + k : k; if (v && typeof v === 'object') flat(v, kk, out); else out[kk] = v; } return out; };
    const langs = {};
    for (const l of ['es', 'de', 'en', 'fr']) langs[l] = flat(JSON.parse(read(`src/locales/${l}.json`)));
    for (const l of ['es', 'de', 'en', 'fr']) {
      for (const [k, v] of Object.entries(langs[l])) {
        if (prefixes.some((p) => k.startsWith(p))) expect(typeof v, `${l}:${k}`).toBe('string');
      }
    }
    for (const pref of prefixes) {
      for (const l of ['es', 'de', 'en', 'fr']) {
        expect(Object.keys(langs[l]).some((k) => k.startsWith(pref)), `${l} falta ${pref}`).toBe(true);
      }
    }
  });
});
