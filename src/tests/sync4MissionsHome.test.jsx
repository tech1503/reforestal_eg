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
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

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

describe('SYNC-5 — MissionPlayer: enunciado real + insignia de tipo de bloque', () => {
  it('fuente: encabezado question||title||prompt, insignia mission.block_type.*, sin "Step N" fabricado', () => {
    const src = read('src/components/MissionPlayer.jsx');
    expect(src).toContain('currentStep.question || currentStep.title || currentStep.prompt || `Step ${currentStepIndex + 1}`');
    expect(src).toContain('t(`mission.block_type.${blockTypeLabelKey(currentStep)}`, stepUi)');
    expect(src).toContain("merged.title = transStep.title || step.title || '';");
    expect(src).toContain('blockTypeLabelKey');
  });

  it('render: muestra el enunciado como h2 y la insignia localizada del bloque star_barometer', async () => {
    const { default: MissionPlayer } = await import('@/components/MissionPlayer');
    render(
      <MemoryRouter initialEntries={['/mission/m1']}>
        <Routes><Route path="/mission/:id" element={<MissionPlayer />} /></Routes>
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByText(tMock('mission.start_btn')));
    // enunciado real como encabezado principal (no "Step 1")
    const h2 = await screen.findByRole('heading', { level: 2 });
    expect(h2.textContent).toContain('¿Cómo valoras el proyecto?');
    // insignia localizada del tipo de bloque
    expect(await screen.findByText(tMock('mission.block_type.star_barometer'))).toBeTruthy();
  }, 20000);
});

describe('SYNC-5 — Admin Phase7Missions: cabecera #N · tipo + pestañas ES|DE|EN|FR con traducción real', () => {
  it('fuente: cabecera "#N · tipo localizado" con alias y normalización optionsText/polesText tras traducir', () => {
    const src = read('src/components/admin/phase7/Phase7Missions.jsx');
    expect(src).toContain('`#${i + 1} · ${t(blockLabelKey(b.ui_type), b.ui_type)}`');
    expect(src).toContain("u === 'single_choice' ? 'mission.block_type.single_choice'");
    expect(src).toContain("u === 'percent_regulator' || u === 'sliders' || u === 'slider_100' || u === 'allocation_sliders'");
    expect(src).toContain('toEditorSteps');
    expect(src).toContain('optionsText: Array.isArray(s.options)');
    expect(src).toContain('polesText: Array.isArray(s.poles)');
  });

  it('render: tras ✨ traducir (fallback online mockeado), la pestaña DE muestra el enunciado traducido', async () => {
    const fetchMock = vi.fn(async (url) => {
      const u = String(url);
      if (u.includes('mymemory')) {
        const q = new URL(u).searchParams.get('q') || '';
        return { ok: true, json: async () => ({ responseData: { translatedText: `T:${q}` } }) };
      }
      throw new Error('network');
    });
    const oldFetch = globalThis.fetch;
    globalThis.fetch = fetchMock;
    try {
      const { default: Phase7Missions } = await import('@/components/admin/phase7/Phase7Missions');
      render(<MemoryRouter><Phase7Missions /></MemoryRouter>);
      // abrir el editor de la misión sembrada
      const editBtn = await screen.findByText('✎');
      fireEvent.click(editBtn);
      // pulsar ✨ Traducir misión a los 4 idiomas (invoke devuelve error → fallback fetch)
      const trBtn = await screen.findByText(/Traducir misión a los 4 idiomas/);
      fireEvent.click(trBtn);
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      // cambiar a la pestaña DE: el input de pregunta muestra el texto traducido
      fireEvent.click(await screen.findByRole('tab', { name: /^de/ }));
      await waitFor(() => expect(screen.getByDisplayValue('T:¿Cómo valoras el proyecto?')).toBeTruthy());
      // y la cabecera del bloque muestra #1 · tipo localizado (editor + pestaña)
      expect(screen.getAllByText(/#1 ·/).length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText(/#1 ·/).some((el) => el.textContent.includes(tMock('mission.block_type.star_barometer')))).toBe(true);
    } finally {
      globalThis.fetch = oldFetch;
    }
  }, 30000);
});

describe('SYNC-5 — missionAutoTranslator: fallback online resiliente', () => {
  it('fuente: timeout 3000 en edge, trozos <=380, MYMEMORY WARNING, respaldo googleapis, glosario ampliado', () => {
    const src = read('src/services/missionAutoTranslator.js');
    expect(src).toContain('3000');
    expect(src).toContain('MAX_CHUNK = 380');
    expect(src).toContain('MYMEMORY WARNING');
    expect(src).toContain('translate.googleapis.com/translate_a/single');
    expect(src).toContain("'Minga'");
    expect(src).toContain("'Sumak Kawsay'");
    expect(src).toContain("'Randi Randi'");
  });

  it('funcional: ante error de la edge usa MyMemory y ante fallo de MyMemory usa Google gtx', async () => {
    const { autoTranslateMission, chunkText } = await import('@/services/missionAutoTranslator');
    // chunkText: trozos <= 380
    const long = 'palabra '.repeat(200); // > 380
    for (const c of chunkText(long)) expect(c.length).toBeLessThanOrEqual(380);

    const edgeDown = { functions: { invoke: () => Promise.resolve({ data: null, error: { message: '404' } }) } };
    const oldFetch = globalThis.fetch;
    try {
      // 1) MyMemory OK → provider mymemory, glosario protegido
      globalThis.fetch = vi.fn(async (url) => {
        const q = new URL(String(url)).searchParams.get('q') || '';
        return { ok: true, json: async () => ({ responseData: { translatedText: `DE(${q})` } }) };
      });
      const r1 = await autoTranslateMission({
        supabaseClient: edgeDown, sourceLang: 'es',
        title: 'Hola Myzel', subtitle: 'sub', description: 'desc',
        steps: [{ ui_type: 'free_text', question: '¿Qué propones?' }],
      });
      expect(r1.provider).toBe('mymemory');
      expect(r1.translations.de.title).toBe('DE(Hola Myzel)'); // glosario protegido y restaurado
      expect(r1.translations.de.steps_translation[0].question).toBe('DE(¿Qué propones?)');
      expect(r1.translations.es.title).toBe('Hola Myzel');

      // 2) MyMemory caído → respaldo Google gtx
      globalThis.fetch = vi.fn(async (url) => {
        const u = String(url);
        if (u.includes('mymemory')) return { ok: false, status: 429 };
        const q = new URL(u).searchParams.get('q') || '';
        return { ok: true, json: async () => [[[`GTX(${q})`, 'src', null, null]]] };
      });
      const r2 = await autoTranslateMission({
        supabaseClient: edgeDown, sourceLang: 'es',
        title: 'Hola', subtitle: '', description: '',
        steps: [],
      });
      expect(r2.provider).toBe('mymemory');
      expect(r2.translations.fr.title).toBe('GTX(Hola)');
    } finally {
      globalThis.fetch = oldFetch;
    }
  }, 30000);
});

describe('SYNC-5 — Migración ea8 + paridad de mission.block_type.*', () => {
  it('ea8: DELETE con WHERE en temporales de myzel_distribute_activity + GRANT/RLS user_active_xp_boosts', () => {
    const sql = read('supabase/migrations/20261217180000_ea8_fix_safeupdate_and_table_grants.sql');
    expect(sql).toContain('DELETE FROM _c3_myzel_reach WHERE true;');
    expect(sql).toContain('DELETE FROM _myzel_reach WHERE true;');
    expect(sql).toContain('GRANT SELECT ON public.user_active_xp_boosts TO authenticated;');
    expect(sql).toContain('GRANT ALL ON public.user_active_xp_boosts TO service_role;');
    expect(sql).toContain('ALTER TABLE public.user_active_xp_boosts ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('uaxb_select_own');
    expect(sql).toContain('uaxb_select_admin');
    expect(sql).toContain('auth.uid() = user_id');
    expect(sql).toContain('public.is_admin()');
    // no queda ningún DELETE/UPDATE sin WHERE en el archivo
    const clean = sql.replace(/'(?:[^']|'')*'/g, "''").replace(/--[^\n]*/g, '');
    for (const stmt of clean.split(';')) {
      const t = stmt.trim().replace(/\s+/g, ' ');
      if (/^(DELETE\s+FROM|UPDATE)\b/i.test(t)) expect(t).toMatch(/\bWHERE\b/i);
    }
  });

  it('locales: mission.block_type.* son string en es/de/en/fr (5 claves)', () => {
    const flat = (o, p = '', out = {}) => { for (const [k, v] of Object.entries(o)) { const kk = p ? p + '.' + k : k; if (v && typeof v === 'object') flat(v, kk, out); else out[kk] = v; } return out; };
    const keys = ['mission.block_type.multiple_choice', 'mission.block_type.single_choice', 'mission.block_type.percent_regulator', 'mission.block_type.star_barometer', 'mission.block_type.free_text'];
    for (const l of ['es', 'de', 'en', 'fr']) {
      const m = flat(JSON.parse(read(`src/locales/${l}.json`)));
      for (const k of keys) expect(typeof m[k], `${l}:${k}`).toBe('string');
    }
  });
});

describe('SYNC-5.1 — EA9: 55000 record "r" sin asignar — contrato de la cadena de envío de misiones', () => {
  it('ea9 re-crea ambas sobrecargas de myzel_distribute_activity sin ninguna variable RECORD ni alias colliding', () => {
    const sql = read('supabase/migrations/20261217200000_ea9_fix_mission_submit_unassigned_record.sql');
    const code = sql.replace(/--[^\n]*/g, ''); // sin comentarios
    // firmas exactas conservadas
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.myzel_distribute_activity(\n  p_actor_id uuid, p_mission_id uuid, p_budget_micro_p bigint');
    expect(sql).toContain('p_user_id UUID,\n    p_budget INTEGER,\n    p_source TEXT DEFAULT');
    expect(sql).toContain('SECURITY DEFINER');
    expect(sql).toContain('SET search_path = public');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.myzel_distribute_activity(uuid, uuid, bigint) TO service_role;');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.myzel_distribute_activity(uuid, integer, text, jsonb, text) TO service_role;');
    // 0 variables RECORD en el código reparado (ni `r record`, ni `v_peer RECORD`)
    expect(code).not.toMatch(/\brecord\b/i);
    expect(code).not.toMatch(/\bFOR\s+r\s+IN\b/i);
    expect(code).not.toMatch(/\b(?:r|v_peer)\s*\.\s*[a-z_]/i); // 0 lecturas r.<campo> / v_peer.<campo>
    // alias del CTE recursivo renombrado (r → rc) y bucles sobre escalar explícito v_peer uuid
    expect(code).toContain('FROM reach rc JOIN edges e ON e.a = rc.peer_id');
    expect(code).toContain('FROM reach rc');
    expect(code).toContain('d int; v_peer uuid;');
    expect(code).toContain('v_peer UUID;');
    expect(code).toContain('FOR v_peer IN SELECT peer_id FROM _c3_myzel_reach WHERE depth = d LOOP');
    expect(code).toContain('FOR v_peer IN SELECT peer_id FROM _myzel_reach WHERE depth = v_deg ORDER BY peer_id ASC LOOP');
    // cada FOR ... IN SELECT usa un escalar declarado (uuid), nunca un RECORD sin asignar
    const fors = [...code.matchAll(/\bFOR\s+([a-z_][a-z0-9_]*)\s+IN\s+SELECT\b/gi)].map((m) => m[1].toLowerCase());
    expect(fors.length).toBeGreaterThanOrEqual(2);
    for (const v of new Set(fors)) {
      expect(v).toBe('v_peer');
      expect(new RegExp(`\\b${v}\\s+uuid\\s*;`, 'i').test(code)).toBe(true);
    }
    // escenarios A/B/C: estrato vacío → CONTINUE sin leer RECORD; remanente exacto al pool
    expect(code).toContain('IF v_n = 0 THEN CONTINUE; END IF;');
    expect(code).toContain('IF v_count = 0 THEN');
    expect(code).toContain('v_pool := v_b - v_actor - v_sum;');
    expect(code).toContain('INSERT INTO public.community_pool_ledger (delta_micro_p, reason, ref_id)');
    // pg_safeupdate (ea8) se conserva
    expect(code).toContain('DELETE FROM _c3_myzel_reach WHERE true;');
    expect(code).toContain('DELETE FROM _myzel_reach WHERE true;');
  });
});
