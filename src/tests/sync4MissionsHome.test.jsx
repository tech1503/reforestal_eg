// @vitest-environment jsdom
/**
 * SYNC-4 — Gate: reparación end-to-end de misiones + HomePage 4 idiomas.
 *  - MissionPlayer renderiza controles en pasos sembrados SIN campo type
 *    (ej. { ui_type: 'star_barometer', scale: 5, question }) y permite enviar.
 *  - Phase7Missions emite type: 'question' y preserva ui_type real (star_barometer…)
 *    y pasa p_cooldown_hours al guardar.
 *  - QuestsSection filtra cooldown SOLO con misiones wave_number >= 3.
 *  - HomePage: nuevos titulares en es/de/en/fr, FAQs visibles, 0 Startnext /
 *    "10 Founding Pioneers" / "Radically Transparent", Footer con Peter Rosinski.
 *  - Migración ea7 idempotente presente (admin_feedback + RLS admin + upsert).
 *  - Locales: paridad home.* / info.* en 4 idiomas (strings), Terra Utopia solo
 *    en info.symbol_section.*.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const langState = vi.hoisted(() => ({ lang: 'es' }));

const { tables, rpcMock, toastMock } = vi.hoisted(() => {
  const tables = {
    genesis_missions: [
      {
        id: 'm1', title: 'Misión Alfa', subtitle: 'Sub', description: 'Desc',
        mission_code: '3.1', wave_number: 3, category: 'A', status: 'active', is_active: true,
        impact_credit_reward: 15, buy_in_points: 8, cooldown_hours: 72, sort_order: 1,
        xp_rewards: { community: 30 }, target_role: 'all', start_date: null, end_date: null,
        // SYNC-4: paso sembrado SIN campo type
        steps: [{ ui_type: 'star_barometer', scale: 5, question: '¿Cómo valoras el proyecto?', title: '¿Cómo valoras el proyecto?' }],
      },
    ],
    genesis_mission_translations: [],
    user_quest_responses: [],
  };
  const rpcMock = vi.fn((name) => {
    if (name === 'submit_mission_response') {
      return Promise.resolve({ data: { status: 'ok', personal_credits: 15, network_budget: 15, penalties: 0, xp_awarded: 30 }, error: null });
    }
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
      functions: { invoke: () => Promise.resolve({ data: null, error: null }) },
    },
  };
});

const flatCache = {};
const tMock = (key, def, opts) => {
  if (typeof key !== 'string') return String(key);
  const lang = langState.lang || 'es';
  if (!flatCache[lang]) {
    const tree = JSON.parse(read(`src/locales/${lang}.json`));
    const flat = {};
    const walk = (o, p) => { for (const [k, v] of Object.entries(o)) { const kk = p ? p + '.' + k : k; if (v && typeof v === 'object') walk(v, kk); else flat[kk] = v; } };
    walk(tree, '');
    flatCache[lang] = flat;
  }
  let s = typeof flatCache[lang][key] === 'string' ? flatCache[lang][key] : (typeof def === 'string' ? def : key);
  if (opts && typeof opts === 'object' && !opts.returnObjects) s = s.replace(/\{\{(\w+)\}\}/g, (m, k) => (opts[k] !== undefined ? String(opts[k]) : m));
  return s;
};

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: tMock, i18n: { language: langState.lang } }) }));
vi.mock('@/contexts/SupabaseAuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', email: 'yo@example.org' }, profile: { id: 'u1', nickname: 'yo', role: 'user', genesis_profile: true }, loading: false }),
}));
vi.mock('@/contexts/FinancialContext', () => ({
  useFinancial: () => ({ refreshFinancials: async () => {}, financialLoading: false }),
}));
vi.mock('@/contexts/SystemConfigContext', () => ({
  useSystemConfig: () => ({ config: { rules: [] }, raw: null, isEarlyAccess: true, isSectionLocked: () => false, phaseMode: 'early_access' }),
}));
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: toastMock }) }));
vi.mock('@/utils/gamificationEngine', () => ({ executeGamificationAction: vi.fn(async () => ({ success: true })) }));
vi.mock('react-confetti', () => ({ default: () => null }));
vi.mock('@/components/mission/RewardSplit', () => ({ default: () => null }));
vi.mock('@/components/mission/CircularRegulator', () => ({ default: () => null }));
vi.mock('@/components/ui/LanguageSwitcher', () => ({ default: () => null }));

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

beforeEach(() => { rpcMock.mockClear(); toastMock.mockClear(); langState.lang = 'es'; window.scrollTo = () => {}; });
afterEach(() => { cleanup(); });

describe('SYNC-4 — MissionPlayer: paso sembrado sin type renderiza input y envía', () => {
  it('star_barometer sin campo type muestra las 5 estrellas y envía la respuesta vía submit_mission_response', async () => {
    const src = read('src/components/MissionPlayer.jsx');
    // contrato SYNC-4 en fuente
    expect(src).toContain('isQuestionStep');
    expect(src).toContain("step?.type === 'question' || (step?.type !== 'content' && Boolean(step?.ui_type || step?.question))");
    expect(src).toContain("normalizeUiType");
    expect(src).toContain("'star_barometer' || u === 'barometer' || u === 'scale_5'");
    expect(src).toContain("'sliders' || u === 'slider_100' || u === 'allocation_sliders'");
    expect(src).toContain('stepMatches');
    expect(src).toContain('choiceValue');

    const { default: MissionPlayer } = await import('@/components/MissionPlayer');
    render(
      <MemoryRouter initialEntries={['/mission/m1']}>
        <Routes><Route path="/mission/:id" element={<MissionPlayer />} /></Routes>
      </MemoryRouter>
    );

    // intro → start
    const startLabel = tMock('mission.start_btn');
    await waitFor(() => expect(screen.getByText(startLabel)).toBeTruthy());
    fireEvent.click(screen.getByText(startLabel));

    // paso sembrado { ui_type: 'star_barometer', scale: 5, question } SIN type → 5 estrellas
    await waitFor(() => expect(screen.getByLabelText('5 / 5')).toBeTruthy());
    expect(screen.getByLabelText('1 / 5')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('5 / 5'));

    // último paso → botón completar → RPC
    const completeLabel = tMock('mission.complete_btn');
    await waitFor(() => expect(screen.getByText(completeLabel)).toBeTruthy());
    fireEvent.click(screen.getByText(completeLabel));

    await waitFor(() => {
      expect(rpcMock).toHaveBeenCalledWith('submit_mission_response', expect.objectContaining({ p_mission_id: 'm1' }));
    });
    const call = rpcMock.mock.calls.find((c) => c[0] === 'submit_mission_response');
    expect(call[1].p_responses).toEqual({ 0: 5 });
  }, 20000);
});

describe('SYNC-4 — Admin Phase7Missions + QuestsSection (fuente)', () => {
  it('buildSteps emite type question, openEdit preserva ui_type/scale/correct_answer y save pasa p_cooldown_hours', () => {
    const src = read('src/components/admin/phase7/Phase7Missions.jsx');
    expect(src).toContain("{ type: 'question', ui_type: b.ui_type, question: b.question, is_required: !!b.is_required }");
    expect(src).toContain("ui_type: s.ui_type || 'free_text'");
    expect(src).toContain('correct_answer: s.correct_answer');
    expect(src).toContain('scale: s.scale ?? undefined');
    expect(src).toContain('p_cooldown_hours');
  });

  it('QuestsSection: cooldown solo de misiones wave_number >= 3', () => {
    const src = read('src/components/sections/QuestsSection.jsx');
    expect(src).toContain('wave3Ids');
    expect(src).toContain('(m.wave_number || 0) >= 3');
    expect(src).toContain('wave3Ids.has(h.mission_id)');
  });
});

describe('SYNC-4 — Migración ea7 (fuente SQL)', () => {
  it('idempotente: admin_feedback + RLS admin + upsert con p_cooldown_hours + tolerancia índice/texto + bypass admin', () => {
    const sql = read('supabase/migrations/20261217120000_ea7_fix_missions_cocreation_and_upsert.sql');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS admin_feedback text');
    expect(sql).toContain('uqr_select_admin');
    expect(sql).toContain('uqr_update_admin');
    expect(sql).toContain('public.is_admin()');
    expect(sql).toContain('p_cooldown_hours integer DEFAULT NULL');
    expect(sql).toContain('DROP FUNCTION IF EXISTS public.admin_upsert_mission(uuid, text, text, text, text, integer, text, numeric, jsonb, integer, jsonb, boolean, integer, jsonb)');
    expect(sql).toContain("s || jsonb_build_object('type', 'question')");
    expect(sql).toContain('mission_code = COALESCE(p_mission_code, mission_code)');
    expect(sql).toContain('ea7_choice_match');
    expect(sql).toContain('ea7_choice_text');
    expect(sql).toContain("'ADMIN_GRANT'");
    expect(sql).toContain('internal_mission_access(p_target_user_id, p_mission_id)');
  });
});

describe('SYNC-4 — HomePage 4 idiomas + limpieza de secciones retiradas', () => {
  const HEADLINES = {
    es: 'Crea ecosistemas. Haz que cada m² cuente.',
    de: 'Ökosysteme schaffen. Lass jeden m² zählen.',
    en: 'Create Ecosystems. Make Every m² Count.',
    fr: 'Créez des écosystèmes. Faites compter chaque m².',
  };
  const SYMBOL_TITLES = {
    es: 'Un nuevo símbolo de valor.',
    de: 'Ein neues Symbol für Wert.',
    en: 'A New Symbol of Value.',
    fr: 'Un nouveau symbole de valeur.',
  };

  it('renderiza titulares nuevos en es/de/en/fr, FAQs, CTA a /auth; sin Startnext, 10 Founding Pioneers ni Radically Transparent; con Footer', async () => {
    const { default: HomePage } = await import('@/components/HomePage');
    for (const lang of ['es', 'de', 'en', 'fr']) {
      langState.lang = lang;
      const { container, unmount } = render(<MemoryRouter><HomePage /></MemoryRouter>);
      await waitFor(() => expect(container.textContent).toContain(HEADLINES[lang]));
      expect(container.textContent).toContain(SYMBOL_TITLES[lang]); // sección Land-Dollar (InfoSections)
      expect(container.textContent).toContain(tMock('faq_pioneers.faq_title')); // FAQs intactas
      expect(container.textContent).toContain(tMock('home.cta_primary'));
      expect(container.textContent).toContain(tMock('home.steps.s1_title'));
      expect(container.textContent).toContain(tMock('home.account.item2'));
      // secciones retiradas
      expect(container.textContent).not.toMatch(/startnext/i);
      expect(container.textContent).not.toMatch(/radically transparent/i);
      expect(container.textContent).not.toContain(tMock('faq_pioneers.pioneers_title'));
      // footer intacto con operador temporal
      expect(container.textContent).toContain('Peter Rosinski');
      unmount();
    }
    // fuente: HomePage sin bloque "Radically Transparent" ni genesis-section; InfoSections sin pioneers-section
    const home = read('src/components/HomePage.jsx');
    const info = read('src/pages/InfoSections.jsx');
    expect(home).toContain("navigate('/auth')");
    expect(home).not.toContain('genesis-section');
    expect(home).not.toContain('cta_final_points');
    expect(info).not.toContain('pioneers-section');
    expect(info).toContain('info.symbol_section.title');
    expect(info).toContain('land-dollar');
  }, 30000);
});

describe('SYNC-4 — Locales: paridad home.* / info.* en 4 idiomas', () => {
  it('claves nuevas son string en es/de/en/fr; Terra Utopia solo en info.symbol_section.*; sin startnext/§ en las nuevas', () => {
    const flat = (o, p = '', out = {}) => { for (const [k, v] of Object.entries(o)) { const kk = p ? p + '.' + k : k; if (v && typeof v === 'object') flat(v, kk, out); else out[kk] = v; } return out; };
    const maps = {};
    for (const l of ['es', 'de', 'en', 'fr']) maps[l] = flat(JSON.parse(read(`src/locales/${l}.json`)));
    const prefixes = ['home.steps.', 'home.account.', 'info.symbol_section.'];
    const fixed = ['home.hero_badge', 'home.main_title', 'home.subtitle', 'home.cta_primary', 'home.cta_secondary',
      'home.m2_section.label', 'home.m2_section.title', 'home.m2_section.body', 'home.m2_section.caption',
      'home.cta_final_title', 'home.cta_final_subtitle', 'home.cta_final_button'];
    const keys = [...fixed];
    for (const l of ['es', 'de', 'en', 'fr']) {
      for (const k of Object.keys(maps[l])) if (prefixes.some((p) => k.startsWith(p))) keys.push(k);
    }
    const uniq = [...new Set(keys)];
    expect(uniq.length).toBeGreaterThanOrEqual(30);
    for (const l of ['es', 'de', 'en', 'fr']) {
      for (const k of uniq) {
        expect(typeof maps[l][k], `${l}:${k}`).toBe('string');
        expect(/startnext/i.test(maps[l][k]), `${l}:${k}`).toBe(false);
        expect(maps[l][k].includes('§'), `${l}:${k}`).toBe(false);
      }
    }
    // Terra Utopia solo en info.symbol_section.body1 (permitido por audit-i18n TERRA_ALLOW)
    for (const l of ['es', 'de', 'en', 'fr']) {
      expect(/terra utopia/i.test(maps[l]['info.symbol_section.body1'])).toBe(true);
      for (const k of uniq) {
        if (k.startsWith('info.symbol_section.')) continue;
        expect(/terra utopia/i.test(maps[l][k]), `${l}:${k}`).toBe(false);
      }
    }
  });
});
