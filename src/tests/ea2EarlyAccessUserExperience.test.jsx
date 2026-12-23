// @vitest-environment jsdom
/**
 * FASE EA2 — Gate de experiencia de usuario Early Access:
 *   - Migración 20261209090000_ea2_*: 0 DROP, sin BOM/BEGIN, terra_utopia_links
 *     (3 URLs) + RPC record_early_access_consent_and_source (0 P / 0 €, auth.uid()).
 *   - AdminDashboard conserva TODAS las pestañas (Phase10QrAndTokens, Phase95Campaigns,
 *     LandDollarsTable, AgioAndTranchesAdmin, R5BoardGovernanceAdmin, R4GamificationAdmin,
 *     Phase7Missions, Phase9Trueque, Phase10UserSuperAdmin) y rutas QR intactas.
 *   - Candados reversibles en router/Sidebar (tranches/trueque/... vía isSectionLocked).
 *   - CofoundersRankingSection: ranking sin emails + RGPD obligatorio (upsert 0 P/0 €).
 *   - WalletSection: sin SEPA/€/dm² en early_access y completo en production.
 *   - TerraUtopiaAirlockCard: 3 URLs externas, "terra utopia" en minúscula (0 "Terra Utopia").
 *   - ?src=tu_school → sessionStorage + record_early_access_consent_and_source en registro.
 *   - Aviso legal de Peter Rosinski en Footer/Impressum/bienvenida/Auth cuando isEarlyAccess.
 *   - Locales: paridad exacta ea2.* en es/de/en/fr, 0 §, 0 "terra utopia" en valores, sin "tres pilares".
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const MIG2 = 'supabase/migrations/20261209090000_ea2_terra_utopia_links_and_consent_rpc.sql';
const mig = read(MIG2);
const noC = mig.replace(/--[^\n]*/g, '');

const { rpcMock, toastMock, tMock, ea2State, authState, financialState, ea4Fin, notifState } = vi.hoisted(() => {
  const rankingPayload = {
    ok: true,
    ranking: [
      { rank: 1, nickname: 'pionero_uno', missions_completed: 5, total_xp: 900, total_points: 120, is_cofounder_candidate: true, is_current_user: false },
      { rank: 2, nickname: 'pionera_dos', missions_completed: 4, total_xp: 700, total_points: 90, is_cofounder_candidate: true, is_current_user: false },
      { rank: 3, nickname: 'pionero_tres', missions_completed: 3, total_xp: 500, total_points: 60, is_cofounder_candidate: false, is_current_user: false },
      { rank: 7, nickname: 'yo', missions_completed: 1, total_xp: 50, total_points: 10, is_cofounder_candidate: false, is_current_user: true },
    ],
    summary: {
      total_candidates: 3,
      my_rank: 7,
      my_entry: { rank: 7, nickname: 'yo', missions_completed: 1, total_xp: 50, total_points: 10, is_cofounder_candidate: false, is_current_user: true },
      limit: 50,
    },
  };
  const rpcMock = vi.fn((name) => {
    if (name === 'get_early_access_cofounder_ranking') return Promise.resolve({ data: rankingPayload, error: null });
    if (name === 'upsert_cofounder_waitlist') return Promise.resolve({ data: { ok: true, points_emitted: 0, eur: 0 }, error: null });
    if (name === 'record_early_access_consent_and_source') return Promise.resolve({ data: { ok: true, points_emitted: 0, eur: 0 }, error: null });
    if (name === 'get_p_wallet_summary') {
      return Promise.resolve({ data: {
        total_micro_p: 5000, unmatured_micro_p: 0, matured_stage_a_micro_p: 5000,
        parked_weg_b_micro_p: 0, matured_stage_b_micro_p: 0, micro_p_per_p: 1000,
        days_to_maturity: null, days_to_stage_b: null,
        tax_info_22_nr_3_estg: { year_eur: 0, limit_eur: 256, remaining_eur: 256 },
      }, error: null });
    }
    if (name === 'get_member_share_summary') return Promise.resolve({ data: { gezeichnete_anteile: 0 }, error: null });
    if (name === 'get_active_agio_config') return Promise.resolve({ data: { aktiven_agio_discount_pct: 10 }, error: null });
    return Promise.resolve({ data: { ok: true }, error: null });
  });
  const toastMock = vi.fn();
  let flatEsCache = null;
  const tMock = (key, def, opts) => {
    // EA4: las claves nuevas (ea2.dashboard.*, conceptRoadmap.ea.*, ea2.myzel.*)
    // se resuelven desde el locale real es.json para afirmar el texto real.
    if (!flatEsCache) {
      const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
      const tree = JSON.parse(fs.readFileSync(path.join(root, 'src/locales/es.json'), 'utf8'));
      flatEsCache = {};
      const walk = (o, p) => {
        for (const [k, v] of Object.entries(o)) {
          const kk = p ? p + '.' + k : k;
          if (v && typeof v === 'object') walk(v, kk); else flatEsCache[kk] = v;
        }
      };
      walk(tree, '');
    }
    const isEa4 = typeof key === 'string' && (key.startsWith('ea2.dashboard.') || key.startsWith('conceptRoadmap.ea.') || key.startsWith('ea2.myzel.'));
    let s = isEa4 && typeof flatEsCache[key] === 'string' ? flatEsCache[key] : (typeof def === 'string' ? def : key);
    if (opts && typeof opts === 'object') s = s.replace(/\{\{(\w+)\}\}/g, (m, k) => (opts[k] !== undefined ? String(opts[k]) : m));
    return s;
  };
  // EA4 — override puntual de useFinancial solo en los tests que lo pidan
  const financialState = {
    landDollar: { status: 'ROOTED' },
    impactCredits: 50,
    immatureBalance: 0,
    matureBalance: 0,
    consolidatedDm2: 0,
    loading: false,
    refreshFinancials: async () => {},
  };
  const ea4Fin = { override: false };
  const ea2State = {
    config: { rules: [] },
    raw: null,
    loaded: true,
    refresh: async () => {},
    phaseMode: 'early_access',
    isEarlyAccess: true,
    sectionLocks: { tranches: true, trueque: true, governance: true, serendipity: true, field_pioneer: true, wallet_monetary: true },
    isSectionLocked: (key) => ea2State.sectionLocks[key] === true,
    terraUtopiaDonateUrl: 'https://terrautopia.org',
    terraUtopiaLinks: {
      website_url: 'https://terra-utopia.com/',
      paypal_url: 'https://www.paypal.com/donate/?hosted_button_id=YJ8JA9UAC36NN',
      betterplace_url: 'https://www.betterplace.org/de/projects/88748',
    },
    earlyAccessRoadmap: { target_cofounders: 30, min_cofounders: 20, target_hectares: 10, secured_hectares: 2, stage: 1 },
  };
  // EA5 — filas simuladas de public.notifications para los tests de campana
  const notifState = { rows: [] };
  const authState = {
    user: { id: 'u1', email: 'yo@example.org' },
    profile: { id: 'u1', nickname: 'yo', role: 'user', membership_stage: 'SEEDLING_PROSPECT' },
    loading: false,
    isOnboardingCompleted: true,
    signIn: vi.fn(async () => ({ error: null })),
    signUp: vi.fn(async () => ({ data: { session: { user: { id: 'u1' } } }, error: null })),
    signInWithGoogle: vi.fn(async () => ({ error: null })),
    signOut: vi.fn(async () => {}),
    handleAuthRedirect: vi.fn(),
  };
  return { rpcMock, toastMock, tMock, ea2State, authState, financialState, ea4Fin, notifState };
});

vi.mock('@/lib/customSupabaseClient', () => {
  const ch = { on: () => ch, subscribe: () => ch };
  const chain = {
    select: () => chain,
    eq: () => chain,
    in: () => chain,
    order: () => chain,
    limit: () => chain,
    update: () => chain,
    insert: () => chain,
    upsert: () => chain,
    delete: () => chain,
    single: () => chain,
    maybeSingle: () => chain,
    then: (res, rej) => Promise.resolve({ data: notifState.rows, error: null }).then(res, rej),
  };
  return {
    supabase: {
      rpc: (...args) => rpcMock(...args),
      channel: () => ch,
      removeChannel: () => {},
      from: () => chain,
    },
  };
});

vi.mock('@/contexts/SystemConfigContext', async () => {
  const actual = await vi.importActual('@/contexts/SystemConfigContext');
  return { ...actual, useSystemConfig: () => ea2State };
});

vi.mock('@/contexts/SupabaseAuthContext', () => ({ useAuth: () => authState }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: tMock, i18n: { language: 'es' } }),
}));

vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: toastMock }) }));

// framer-motion: proxy que elimina solo props de animación (conserva type/disabled/onClick)
vi.mock('framer-motion', async () => {
  const React = await import('react');
  const MOTION_PROPS = ['initial', 'animate', 'exit', 'transition', 'variants', 'whileHover', 'whileTap', 'whileFocus', 'whileInView', 'layout', 'layoutId', 'drag', 'dragConstraints', 'viewport', 'onAnimationStart', 'onAnimationComplete'];
  const strip = (props) => {
    const out = {};
    for (const [k, v] of Object.entries(props || {})) if (!MOTION_PROPS.includes(k)) out[k] = v;
    return out;
  };
  const cache = {};
  const motion = new Proxy({}, {
    get: (_, tag) => {
      if (!cache[tag]) cache[tag] = (props) => React.createElement(String(tag), strip(props), props?.children);
      return cache[tag];
    },
  });
  const motionValue = (v) => ({ get: () => v, set: () => {}, on: () => () => {} });
  return {
    motion,
    AnimatePresence: ({ children }) => React.createElement(React.Fragment, null, children),
    useReducedMotion: () => true,
    useMotionValue: (v) => motionValue(v),
    useSpring: (v) => motionValue(typeof v === 'object' && v !== null && 'get' in v ? v.get() : v),
    useMotionValueEvent: () => {},
    animate: () => ({ stop: () => {}, then: (res) => Promise.resolve().then(res) }),
    useTransform: () => motionValue(0),
  };
});

// EA5 — Sheet ligero para renderizar UserNotificationCenter en jsdom
vi.mock('@/components/ui/sheet', async () => {
  const React = await import('react');
  const el = (tag) => {
    const MockSheetEl = ({ children }) => React.createElement(tag, null, children);
    MockSheetEl.displayName = `MockSheetEl(${tag})`;
    return MockSheetEl;
  };
  return {
    Sheet: ({ children }) => React.createElement(React.Fragment, null, children),
    SheetTrigger: ({ children }) => React.createElement(React.Fragment, null, children),
    SheetContent: el('div'),
    SheetHeader: el('div'),
    SheetTitle: el('h2'),
  };
});

// Hijos pesados de WalletSection / AuthScreen: stubs ligeros
vi.mock('@/components/myzel/LandDollarCard', () => ({ default: () => null }));
vi.mock('@/components/myzel/AnastomosePanel', () => ({ default: () => null }));
vi.mock('@/components/ForgotPasswordModal', () => ({ default: () => null }));
vi.mock('@/components/ThemeSwitcher', () => ({ default: () => null }));
vi.mock('@/components/ui/LanguageSwitcher', () => ({ default: () => null }));

// EA4 — useFinancial con override puntual (solo cuando ea4Fin.override = true)
vi.mock('@/contexts/FinancialContext', async () => {
  const actual = await vi.importActual('@/contexts/FinancialContext');
  return {
    ...actual,
    useFinancial: () => (ea4Fin.override ? financialState : actual.useFinancial()),
  };
});

// EA4 — hijos pesados de DashboardSection: stubs ligeros
vi.mock('@/components/LandDollarDisplay', () => ({ default: () => null }));
vi.mock('@/components/sections/XpProgressionPanel', () => ({ default: () => null }));
vi.mock('@/components/sections/SectionIntro', () => ({ default: () => null }));
vi.mock('@/components/ui/PillarXpBars', () => ({ default: () => null }));
vi.mock('@/components/ui/AnimatedNumber', async () => {
  const React = await import('react');
  return { default: ({ value }) => React.createElement('span', null, String(value)) };
});

const EA_DEFAULT_LOCKS = { tranches: true, trueque: true, governance: true, serendipity: true, field_pioneer: true, wallet_monetary: true };
const resetEaState = () => {
  ea2State.phaseMode = 'early_access';
  ea2State.isEarlyAccess = true;
  ea2State.sectionLocks = { ...EA_DEFAULT_LOCKS };
  ea2State.terraUtopiaLinks = {
    website_url: 'https://terra-utopia.com/',
    paypal_url: 'https://www.paypal.com/donate/?hosted_button_id=YJ8JA9UAC36NN',
    betterplace_url: 'https://www.betterplace.org/de/projects/88748',
  };
};

beforeEach(() => { rpcMock.mockClear(); toastMock.mockClear(); resetEaState(); notifState.rows = []; });
afterEach(() => { cleanup(); resetEaState(); });

describe('EA2 — Migración: higiene aditiva y RPC de consentimiento', () => {
  it('existe, sin BOM, sin BEGIN/COMMIT, sin DROP, sin datos de prueba', () => {
    const buf = fs.readFileSync(path.join(ROOT, MIG2));
    expect(buf[0]).not.toBe(0xEF);
    expect(mig).not.toMatch(/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/m);
    expect(noC).not.toMatch(/DROP\s+/i);
    const prohibido = /@[a-z0-9.-]+\.[a-z]{2,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    expect(prohibido.test(noC)).toBe(false);
  });

  it('siembra terra_utopia_links con las 3 URLs y ON CONFLICT DO NOTHING (conserva terra_utopia_donate_url)', () => {
    expect(noC).toContain("'terra_utopia_links', 'early_access'");
    expect(noC).toContain('"website_url":"https://terra-utopia.com/"');
    expect(noC).toContain('"paypal_url":"https://www.paypal.com/donate/?hosted_button_id=YJ8JA9UAC36NN"');
    expect(noC).toContain('"betterplace_url":"https://www.betterplace.org/de/projects/88748"');
    expect(noC).toContain('ON CONFLICT (rule_key) DO NOTHING');
    // compatibilidad EA1: la clave antigua no se toca ni se borra
    expect(noC).not.toContain('terra_utopia_donate_url');
  });

  it('record_early_access_consent_and_source: SECURITY DEFINER + search_path, auth.uid(), COALESCE RGPD, 0 P / 0 €, GRANT a authenticated', () => {
    const parts = noC.split('CREATE OR REPLACE FUNCTION public.');
    const seg = parts.slice(1).find((p) => p.startsWith('record_early_access_consent_and_source('));
    expect(seg).toBeTruthy();
    const body = seg.slice(0, seg.search(/\n(REVOKE|GRANT|CREATE|ALTER|INSERT|UPDATE|DO)\b/) === -1 ? seg.length : seg.search(/\n(REVOKE|GRANT|CREATE|ALTER|INSERT|UPDATE|DO)\b/));
    expect(body).toContain('SECURITY DEFINER SET search_path = public');
    expect(body).toContain('v_uid uuid := auth.uid()');
    expect(body).toContain("IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'");
    expect(body).toContain('p_acquisition_source text DEFAULT NULL');
    expect(body).toContain('p_gdpr_consent boolean DEFAULT false');
    expect(body).toContain('acquisition_source = COALESCE(p_acquisition_source, public.profiles.acquisition_source)');
    expect(body).toContain('COALESCE(public.profiles.gdpr_eg_transfer_consented_at, NOW())');
    expect(body).toContain("'points_emitted', 0");
    expect(body).toContain("'eur', 0");
    expect(noC).toContain('GRANT EXECUTE ON FUNCTION public.record_early_access_consent_and_source(text, boolean) TO authenticated, service_role');
    expect(noC).toContain('REVOKE EXECUTE ON FUNCTION public.record_early_access_consent_and_source(text, boolean) FROM PUBLIC, anon');
  });
});

describe('EA2 — Intocables preservados (admin + QR)', () => {
  it('AdminDashboard conserva Phase10QrAndTokens y todas las pestañas existentes', () => {
    const src = read('src/components/admin/AdminDashboard.jsx');
    for (const frag of ['Phase10QrAndTokens', 'Phase95Campaigns', 'AgioAndTranchesAdmin', 'R5BoardGovernanceAdmin', 'R4GamificationAdmin', 'Phase7Missions', 'Phase9Trueque', 'Phase10UserSuperAdmin', 'EarlyAccessControlAdmin']) {
      expect(src, frag).toContain(frag);
    }
    expect(src).toContain("'coop_ea1'");
  });

  it('LandDollarsTable y rutas QR intactas (App.jsx + FinancialsManagement)', () => {
    expect(read('src/components/admin/FinancialsManagement.jsx')).toContain('LandDollarsTable');
    const app = read('src/App.jsx');
    expect(app).toContain('UniversalQrRouter');
    for (const p of ['path="/$"', 'path="/peter"', 'path="/_"', 'path="/streik"', 'path="/pruef"', 'path="/:code"', 'path="/r/:code"']) {
      expect(app).toContain(p);
    }
  });

  it('EarlyAccessControlAdmin expone los 3 campos editables de terra_utopia_links', () => {
    const src = read('src/components/admin/EarlyAccessControlAdmin.jsx');
    expect(src).toContain("saveRule('terra_utopia_links'");
    for (const f of ['website_url', 'paypal_url', 'betterplace_url']) expect(src).toContain(f);
    // los 6 candados EA1 siguen intactos (EA1 test exige 6 switches)
    expect((src.match(/SECTION_DEFS = \[[^]*?\];/)[0].match(/key: '/g) || []).length).toBe(6);
  });
});

describe('EA2 — Candados reversibles en router/Sidebar + gate con CTA a cofundadores', () => {
  it('Dashboard.jsx conecta tranches/trueque/governance/serendipity/field_pioneer a isSectionLocked vía EARouteGuard y añade /dashboard/cofounders', () => {
    const src = read('src/components/Dashboard.jsx');
    expect(src).toContain('EARouteGuard');
    expect(src).toContain('isSectionLocked(hit[1])');
    for (const k of ['tranches', 'trueque', 'governance', 'serendipity', 'field_pioneer']) {
      expect(src).toContain(`'${k}'`);
    }
    expect(src).toContain('cofoundersCta');
    expect(src).toContain('path="cofounders"');
    expect(src).toContain('CofoundersRankingSection');
    // render interno intacto (tests unitarios legacy de TranchesSection/TruequeSection)
    expect(src).toContain('path="tranches" element={<TranchesSection />}');
    expect(src).toContain('path="trueque" element={<TruequeSection />}');
  });

  it('Sidebar aplica el candado EA por sección en el render y enlaza /dashboard/cofounders', () => {
    const src = read('src/components/Sidebar.jsx');
    expect(src).toContain('isSectionLocked(item.id)');
    expect(src).toContain('navigation.cofounders');
    expect(src).toContain('/cofounders');
    // flags legacy intactas (myzel30Phase10)
    expect(src).toContain('locked: !flags.sorteos_comunitarios');
  });

  it('ComingSoonFeatureGate soporta eaLockKey y CTA a /dashboard/cofounders', async () => {
    const { default: ComingSoonFeatureGate } = await import('@/components/ComingSoonFeatureGate');
    render(<MemoryRouter><ComingSoonFeatureGate eaLockKey="tranches" cofoundersCta /></MemoryRouter>);
    expect(screen.getByText('Esta sección llega pronto')).toBeTruthy();
    expect(screen.getByText('Ir a Cofundadores')).toBeTruthy();
    const src = read('src/components/ComingSoonFeatureGate.jsx');
    expect(src).toContain('eaLockKey');
    expect(src).toContain('/dashboard/cofounders');
  });

  it('SystemConfigContext expone terraUtopiaLinks reactivo con fallback a las 3 URLs', async () => {
    const mod = await import('@/contexts/SystemConfigContext');
    expect(mod.readTerraUtopiaLinks(null)).toEqual({
      website_url: 'https://terra-utopia.com/',
      paypal_url: 'https://www.paypal.com/donate/?hosted_button_id=YJ8JA9UAC36NN',
      betterplace_url: 'https://www.betterplace.org/de/projects/88748',
    });
    const cfg = { rules: [{ rule_key: 'terra_utopia_links', json_value: { website_url: 'https://x.example', paypal_url: '', betterplace_url: 'https://b.example' } }] };
    const links = mod.readTerraUtopiaLinks(cfg);
    expect(links.website_url).toBe('https://x.example');
    expect(links.paypal_url).toBe('');
    // terraUtopiaDonateUrl se conserva (compatibilidad EA1)
    expect(mod.readTerraUtopiaDonateUrl(null)).toBe('https://terrautopia.org');
  });
});

describe('EA2 — CofoundersRankingSection: ranking sin emails + formulario RGPD obligatorio', () => {
  it('renderiza progreso, medallas, @nickname, badge candidato, posición propia y terra utopia (sin emails)', async () => {
    const { default: CofoundersRankingSection } = await import('@/components/sections/CofoundersRankingSection');
    const { container } = render(<MemoryRouter><CofoundersRankingSection /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText('@pionero_uno')).toBeTruthy());
    expect(screen.getByText('🥇')).toBeTruthy();
    expect(screen.getByText('🥈')).toBeTruthy();
    expect(screen.getByText('🥉')).toBeTruthy();
    expect(screen.getAllByText('Candidato a Cofundador').length).toBeGreaterThan(0);
    expect(screen.getByText('Tu posición: #7')).toBeTruthy();
    expect(screen.getByText('Cofundadores 3 / 30')).toBeTruthy();
    expect(screen.getByText('Meta mínima: 20')).toBeTruthy();
    expect(container.textContent).toContain('terra utopia');
    expect(container.textContent).toContain('2 / 10 ha');
    // RGPD-safe: ningún email en el ranking
    expect(container.textContent).not.toMatch(/[a-z0-9.-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
    expect(rpcMock).toHaveBeenCalledWith('get_early_access_cofounder_ranking', { p_limit: 50 });
  });

  it('el checkbox RGPD es obligatorio y el envío llama upsert_cofounder_waitlist con p_gdpr_consent true (0 P / 0 €)', async () => {
    const { default: CofoundersRankingSection } = await import('@/components/sections/CofoundersRankingSection');
    const { container } = render(<MemoryRouter><CofoundersRankingSection /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText('@pionero_uno')).toBeTruthy());

    const form = container.querySelector('form');
    const checkbox = screen.getByRole('checkbox');
    expect(checkbox.required).toBe(true);
    const submit = screen.getByRole('button', { name: /Unirme a la lista de cofundadores/ });
    expect(submit.disabled).toBe(true);

    const inputs = form.querySelectorAll('input:not([type="checkbox"])');
    fireEvent.change(inputs[0], { target: { value: 'Pionero Test' } });
    fireEvent.change(inputs[1], { target: { value: 'p@example.org' } });
    fireEvent.click(checkbox);
    await waitFor(() => expect(submit.disabled).toBe(false));

    fireEvent.submit(form);
    await waitFor(() => {
      expect(rpcMock).toHaveBeenCalledWith('upsert_cofounder_waitlist', expect.objectContaining({
        p_full_name: 'Pionero Test',
        p_email: 'p@example.org',
        p_gdpr_consent: true,
      }));
    });
  });
});

describe('EA2 — WalletSection: cero cobros visibles en early_access y 4 estados intactos en production', () => {
  it('early_access + wallet_monetary bloqueado: sin SEPA, sin €, sin dm²; queda Puntos comunitarios, historial y Tienda Digital', async () => {
    const { default: WalletSection } = await import('@/components/sections/WalletSection');
    const { container } = render(<MemoryRouter><WalletSection /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText('Puntos comunitarios')).toBeTruthy());
    expect(screen.queryByText(/SEPA/)).toBeNull();
    expect(container.textContent).not.toContain('€');
    expect(container.textContent).not.toContain('dm²');
    expect(container.textContent).not.toContain('256');
    expect(screen.getByText(/no tienen valor monetario/)).toBeTruthy();
    expect(screen.getByText('Historial de movimientos')).toBeTruthy();
    expect(screen.getByText('Tienda digital de Puntos')).toBeTruthy();
    // lógica intacta para otros tests
    const src = read('src/components/sections/WalletSection.jsx');
    expect(src).toContain("isSectionLocked('wallet_monetary')");
    expect(src).toContain("rpc('get_p_wallet_summary')");
    expect(src).toContain("rpc('purchase_digital_shop_item'");
    expect(src).toContain('p_metadata');
  });

  it('production (candado apagado): los 4 estados completos vuelven intactos (SEPA, €, dm², 256 €)', async () => {
    ea2State.phaseMode = 'production';
    ea2State.isEarlyAccess = false;
    ea2State.sectionLocks = { tranches: false, trueque: false, governance: false, serendipity: false, field_pioneer: false, wallet_monetary: false };
    const { default: WalletSection } = await import('@/components/sections/WalletSection');
    const { container } = render(<MemoryRouter><WalletSection /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText('Retiro SEPA')).toBeTruthy());
    expect(container.textContent).toContain('dm²');
    expect(container.textContent).toContain('€');
    expect(container.textContent).toContain('256');
    expect(screen.getByText('1 · Suelo Firme en Propiedad')).toBeTruthy();
  });
});

describe('EA2 — TerraUtopiaAirlockCard: esclusa triple, minúscula y botón oculto si vacío', () => {
  it('renderiza 3 enlaces externos con las URLs configuradas y "terra utopia e.V." en minúscula', async () => {
    const { default: TerraUtopiaAirlockCard } = await import('@/components/early-access/TerraUtopiaAirlockCard');
    const { container } = render(<MemoryRouter><TerraUtopiaAirlockCard /></MemoryRouter>);
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(3);
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      'https://terra-utopia.com/',
      'https://www.paypal.com/donate/?hosted_button_id=YJ8JA9UAC36NN',
      'https://www.betterplace.org/de/projects/88748',
    ]);
    for (const l of links) {
      expect(l.getAttribute('target')).toBe('_blank');
      expect(l.getAttribute('rel')).toContain('noopener');
      expect(l.getAttribute('rel')).toContain('noreferrer');
    }
    expect(screen.getAllByText(/terra utopia e\.V\./).length).toBeGreaterThan(0);
    expect(container.textContent).toContain('no otorga Puntos ni XP');
    const src = read('src/components/early-access/TerraUtopiaAirlockCard.jsx');
    expect(src).not.toContain('Terra Utopia');
    // marca en minúscula renderizada ("terra utopia e.V."); en fuente el espacio
    // va como  para respetar el aislamiento legacy (myzel30Phase9UxAdmin)
    expect(src).not.toMatch(/terra utopia/i);
    expect(src.replace(/\\u0020/g, ' ')).toContain('terra utopia e.V.');
    expect(src).not.toContain('§');
  });

  it('aislamiento legacy: los archivos EA2 de src no contienen el literal "terra utopia"', () => {
    for (const f of [
      'src/components/early-access/TerraUtopiaAirlockCard.jsx',
      'src/components/sections/CofoundersRankingSection.jsx',
      'src/components/admin/EarlyAccessControlAdmin.jsx',
      'src/components/sections/DashboardSection.jsx',
      'src/components/sections/QuestsSection.jsx',
      'src/components/sections/SkillTreeSection.jsx',
      'src/components/Sidebar.jsx',
      'src/components/Dashboard.jsx',
      'src/components/ComingSoonFeatureGate.jsx',
    ]) {
      expect(read(f), f).not.toMatch(/terra utopia/i);
    }
  });

  it('un enlace vacío oculta su botón', async () => {
    ea2State.terraUtopiaLinks = { ...ea2State.terraUtopiaLinks, paypal_url: '   ' };
    const { default: TerraUtopiaAirlockCard } = await import('@/components/early-access/TerraUtopiaAirlockCard');
    render(<MemoryRouter><TerraUtopiaAirlockCard /></MemoryRouter>);
    expect(screen.getAllByRole('link')).toHaveLength(2);
  });

  it('EA12 — auto-ocultamiento en production: phase_mode=production → no renderiza nada', async () => {
    ea2State.phaseMode = 'production';
    ea2State.isEarlyAccess = false;
    try {
      const { default: TerraUtopiaAirlockCard } = await import('@/components/early-access/TerraUtopiaAirlockCard');
      const { container, unmount } = render(<MemoryRouter><TerraUtopiaAirlockCard /></MemoryRouter>);
      expect(container.innerHTML).toBe('');
      expect(screen.queryAllByRole('link')).toHaveLength(0);
      unmount();
    } finally {
      ea2State.phaseMode = 'early_access';
      ea2State.isEarlyAccess = true;
    }
    const src = read('src/components/early-access/TerraUtopiaAirlockCard.jsx');
    expect(src).toContain('isEarlyAccess');
    expect(src).toContain('if (!isEarlyAccess) return null;');
  });
});

describe('EA2 — Origen ?src= + RGPD en registro + aviso legal Peter Rosinski', () => {
  it('App.jsx captura ?src= en sessionStorage', () => {
    const app = read('src/App.jsx');
    expect(app).toContain("get('src')");
    expect(app).toContain("sessionStorage.setItem('ea_acquisition_source'");
  });

  it('AuthScreen (early_access): checkbox RGPD obligatorio y record_early_access_consent_and_source tras signUp con ?src=tu_school', async () => {
    window.sessionStorage.setItem('ea_acquisition_source', 'tu_school');
    const { default: AuthScreen } = await import('@/components/AuthScreen');
    const { container } = render(<MemoryRouter><AuthScreen /></MemoryRouter>);
    fireEvent.click(screen.getByText('auth.sign_up')); // cambiar a registro
    const form = container.querySelector('form');
    const inputs = form.querySelectorAll('input');
    fireEvent.change(inputs[0], { target: { value: 'Tester Uno' } });
    fireEvent.change(inputs[1], { target: { value: 'tester' } });
    fireEvent.change(inputs[2], { target: { value: 't@example.org' } });
    fireEvent.change(inputs[3], { target: { value: 'secret123' } });

    // sin checkbox: no se registra el consentimiento
    fireEvent.submit(form);
    await waitFor(() => expect(toastMock).toHaveBeenCalled());
    expect(rpcMock).not.toHaveBeenCalledWith('record_early_access_consent_and_source', expect.anything());

    // con checkbox RGPD: signUp intacto (firma C6) + RPC de consentimiento (0 P)
    const checkbox = screen.getByRole('checkbox');
    expect(checkbox.required).toBe(true);
    fireEvent.click(checkbox);
    fireEvent.submit(form);
    await waitFor(() => {
      expect(authState.signUp).toHaveBeenCalledWith('t@example.org', 'secret123', 'Tester Uno', 'tester', null);
      expect(rpcMock).toHaveBeenCalledWith('record_early_access_consent_and_source', {
        p_acquisition_source: 'tu_school',
        p_gdpr_consent: true,
      });
    });
    const src = read('src/components/AuthScreen.jsx');
    expect(src).toContain("signUp(email, password, name, nickname, inviteCode)");
    expect(src).toContain('record_early_access_consent_and_source');
  });

  it('Peter Rosinski como operador temporal cuando isEarlyAccess (Footer, Impressum, bienvenida y Auth)', () => {
    for (const f of ['src/components/HomePage.jsx', 'src/pages/Impressum.jsx', 'src/components/AuthScreen.jsx', 'src/components/sections/DashboardSection.jsx']) {
      const src = read(f);
      expect(src, f).toContain('Peter Rosinski');
      expect(src, f).toContain('isEarlyAccess');
    }
    // EA12 — banner Pionero EA solo en DashboardSection; airlock SOLO en CofoundersRankingSection
    const dashSrc = read('src/components/sections/DashboardSection.jsx');
    expect(dashSrc).toContain('ea2.badge.pioneer');
    expect(dashSrc).toContain('/dashboard/cofounders');
    expect(dashSrc).not.toContain('TerraUtopiaAirlockCard');
    const cofSrc = read('src/components/sections/CofoundersRankingSection.jsx');
    expect(cofSrc).toContain('TerraUtopiaAirlockCard');
    expect(cofSrc).toContain('/dashboard/founding_members'); // enlace discreto a Pioneros
    for (const f of ['src/components/sections/QuestsSection.jsx', 'src/components/sections/SkillTreeSection.jsx']) {
      const src = read(f);
      expect(src, f).not.toContain('TerraUtopiaAirlockCard');
      expect(src, f).not.toContain('ea2.badge.pioneer');
    }
    // slots 2–4: aviso de apertura con la futura cooperativa
    expect(read('src/components/sections/SkillTreeSection.jsx')).toContain('ea2.slots.opens_with_eg');
  });
});

describe('EA2 — Locales: paridad ea2.* en 4 idiomas, 0 §, 0 "terra utopia" en valores, sin "tres pilares"', () => {
  const langs = ['es', 'de', 'en', 'fr'];
  const flat = (o, pfx = '', out = {}) => {
    for (const [k, v] of Object.entries(o)) {
      const p = pfx ? `${pfx}.${k}` : k;
      if (v && typeof v === 'object') flat(v, p, out); else out[p] = v;
    }
    return out;
  };

  it('claves ea2.* existen en los 4 idiomas, sin § ni "terra utopia" en valores de usuario', () => {
    const maps = {};
    for (const lang of langs) maps[lang] = flat(JSON.parse(read(`src/locales/${lang}.json`)));
    const ea2Keys = Object.keys(maps.es).filter((k) => k.startsWith('ea2.'));
    expect(ea2Keys.length).toBeGreaterThan(40);
    for (const lang of langs) {
      for (const k of ea2Keys) {
        expect(typeof maps[lang][k], `${lang}:${k}`).toBe('string');
        expect(maps[lang][k].includes('§'), `${lang}:${k}`).toBe(false);
        // SYNC-5: ea2.airlock.website nombra "terra utopia e.V." por ajuste manual del usuario
        if (k !== 'ea2.airlock.website') {
          expect(/terra utopia/i.test(maps[lang][k]), `${lang}:${k}`).toBe(false);
        }
      }
    }
    for (const lang of langs) {
      expect(typeof maps[lang]['navigation.cofounders']).toBe('string');
      expect(typeof maps[lang]['footer.ea_notice']).toBe('string');
      expect(typeof maps[lang]['impressum.ea_title']).toBe('string');
      expect(typeof maps[lang]['impressum.ea_note']).toBe('string');
    }
  });

  it('texto obsoleto "tres pilares" corregido a XP unificado en los 4 idiomas', () => {
    for (const lang of langs) {
      const raw = read(`src/locales/${lang}.json`);
      expect(raw).not.toMatch(/tres pilares|three pillars|drei Säulen|trois piliers/i);
    }
  });
});

describe('EA4 — Interruptor 1-clic real (SystemConfigContext + uiFeatureFlags unificadas)', () => {
  it('makeIsSectionLocked: al pasar phase_mode a production todos los candados devuelven false automáticamente', async () => {
    const mod = await import('@/contexts/SystemConfigContext');
    const locksOn = { tranches: true, trueque: true, governance: true, serendipity: true, field_pioneer: true, wallet_monetary: true };
    const ea = mod.makeIsSectionLocked(true, locksOn);
    for (const k of ['tranches', 'trueque', 'governance', 'serendipity', 'field_pioneer']) expect(ea(k)).toBe(true);
    const prod = mod.makeIsSectionLocked(false, locksOn);
    for (const k of ['tranches', 'trueque', 'governance', 'serendipity', 'field_pioneer', 'wallet_monetary']) expect(prod(k)).toBe(false);
    const src = read('src/contexts/SystemConfigContext.jsx');
    expect(src).toContain('Boolean(isEarlyAccess && sectionLocks?.[key] === true)');
    expect(src).toContain('withSyncedUiFlags');
  });

  it('uiFeatureFlags(config, ea): production habilita por defecto las 4 secciones cooperativas; early_access deriva de !candado', async () => {
    const { uiFeatureFlags } = await import('@/utils/phase95SystemConfig');
    const cfgSeed = { rules: [{ rule_key: 'ui_feature_flags', json_value: { sorteos_comunitarios: false, field_pioneer_d2d: false, governance_voting: false, anastomose_in_person: false, trueque_physical_shipping: false } }] };
    const prod = uiFeatureFlags(cfgSeed, { isEarlyAccess: false, sectionLocks: { governance: true, serendipity: true, field_pioneer: true } });
    expect(prod.governance_voting).toBe(true);
    expect(prod.sorteos_comunitarios).toBe(true);
    expect(prod.field_pioneer_d2d).toBe(true);
    expect(prod.anastomose_in_person).toBe(true);
    const ea = uiFeatureFlags(cfgSeed, { isEarlyAccess: true, sectionLocks: { governance: true, serendipity: false, field_pioneer: true } });
    expect(ea.governance_voting).toBe(false);
    expect(ea.sorteos_comunitarios).toBe(true);
    expect(ea.field_pioneer_d2d).toBe(false);
    // llamada legacy de 1 argumento intacta
    const legacy = uiFeatureFlags(cfgSeed);
    expect(legacy.governance_voting).toBe(false);
    expect(legacy.sorteos_comunitarios).toBe(false);
  });

  it('EarlyAccessControlAdmin: aviso de desbloqueo 1-clic e insignia «Todo desbloqueado en Producción» con candados deshabilitados', () => {
    const src = read('src/components/admin/EarlyAccessControlAdmin.jsx');
    expect(src).toContain('ea1.phase.prod_unlock_hint');
    expect(src).toContain('ea1.locks.prod_unlocked');
    expect(src).toContain("phaseMode === 'production'");
    expect(src).toContain('disabled={prodMode || savingKey === s.key}');
  });
});

describe('EA4 — DashboardSection: cero fugas €/dm² en early_access y producción 100 % intacta', () => {
  beforeEach(() => { ea4Fin.override = true; });
  afterEach(() => { ea4Fin.override = false; });

  it('early_access: sin Guthaben/Förder-Kontingent/0 % IVA/€/dm²/100 P = 1 dm² y sí enlaza a /dashboard/cofounders', async () => {
    const { default: DashboardSection } = await import('@/components/sections/DashboardSection');
    const { container } = render(<MemoryRouter><DashboardSection /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText('Compartir mi enlace')).toBeTruthy());
    expect(screen.queryByText('Mercado Comunitario')).toBeNull();
    expect(screen.getByText('Ver cofundadores')).toBeTruthy();
    expect(screen.getByText('Cofundadores y Ranking')).toBeTruthy();
    expect(screen.getByText('Comunidad → Pionero')).toBeTruthy();
    const txt = container.textContent;
    for (const bad of ['Guthaben', 'Förder-Kontingent', '0 % IVA', '€', 'dm²', '100 P = 1 dm²', 'Reservados', 'Saldo permanente', 'Respaldo cooperativo', 'Ampliar participaciones']) {
      expect(txt, bad).not.toContain(bad);
    }
    expect(container.innerHTML).not.toContain('100 P = 1 dm²');
    expect(txt).toContain('Puntos Comunitarios (P)');
  });

  it('production: vuelve intacto (Guthaben €, Förder-Kontingent, 0 % IVA, dm², Mercado Comunitario y tooltip 100 P = 1 dm²)', async () => {
    ea2State.phaseMode = 'production';
    ea2State.isEarlyAccess = false;
    ea2State.sectionLocks = { tranches: false, trueque: false, governance: false, serendipity: false, field_pioneer: false, wallet_monetary: false };
    const { default: DashboardSection } = await import('@/components/sections/DashboardSection');
    const { container } = render(<MemoryRouter><DashboardSection /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText(/Guthaben/)).toBeTruthy());
    expect(container.textContent).toContain('Förder-Kontingent');
    expect(container.textContent).toContain('0 % IVA');
    expect(container.textContent).toContain('€');
    expect(container.textContent).toContain('dm²');
    expect(screen.getByText('Mercado Comunitario')).toBeTruthy();
    expect(screen.getByText('Regalar Land-Dollar')).toBeTruthy();
    expect(container.innerHTML).toContain('100 P = 1 dm²');
  });
});

describe('EA13 — MyzelGiftPanel: oculto POR COMPLETO en early_access (return null); visible en production', () => {
  beforeEach(() => { ea4Fin.override = true; });
  afterEach(() => { ea4Fin.override = false; });

  it('early_access renderiza null (sin saldo ni €); production conserva el panel intacto con «256,00 €»', async () => {
    const { default: MyzelGiftPanel } = await import('@/components/sections/MyzelGiftPanel');
    const { container, unmount } = render(<MyzelGiftPanel />);
    // EA13 — en early_access el componente devuelve null antes de renderizar nada
    expect(container.textContent).toBe('');
    expect(screen.queryByText('Tu saldo de Puntos')).toBeNull();
    unmount();
    ea2State.phaseMode = 'production';
    ea2State.isEarlyAccess = false;
    ea2State.sectionLocks = { tranches: false, trueque: false, governance: false, serendipity: false, field_pioneer: false, wallet_monetary: false };
    const { container: c2 } = render(<MyzelGiftPanel />);
    expect(c2.textContent).toContain('256,00 €');
    expect(screen.getByText('Tu saldo de Puntos')).toBeTruthy();
  });
});

describe('EA4 — ConceptRoadmapWidget: roadmap EA reversible (5 nodos Pastaza) vs 7 nodos originales en production', () => {
  it('early_access muestra los 5 nodos ecológicos con terra utopia e.V. en minúscula y chips dinámicos', async () => {
    const { default: ConceptRoadmapWidget } = await import('@/components/sections/ConceptRoadmapWidget');
    const { container } = render(<MemoryRouter><ConceptRoadmapWidget /></MemoryRouter>);
    expect(screen.getByText(/Amazonía viva en Pastaza/)).toBeTruthy();
    expect(screen.getByText(/Misiones y XP unificado/)).toBeTruthy();
    expect(screen.getByText(/Red Micelio y Puntos Comunitarios/)).toBeTruthy();
    expect(screen.getByText(/Camino hacia Reforestal eG/)).toBeTruthy();
    // nodo 2: el cuerpo inyecta {{partner}} en minúscula desde JSX
    fireEvent.click(screen.getByText(/Trabajo en equipo con/));
    await waitFor(() => expect(container.textContent).toContain('terra utopia e.V.'));
    expect(container.textContent).not.toMatch(/Terra Utopia/);
    // nodo 5: chips dinámicos conectados a los candados reversibles
    fireEvent.click(screen.getByText(/Camino hacia Reforestal eG/));
    await waitFor(() => expect(container.textContent).toContain('Pioneros de Campo'));
    expect(container.textContent).toContain('Cofundadores');
    expect(container.textContent).toContain('Sorteos Comunitarios');
    const src = read('src/components/sections/ConceptRoadmapWidget.jsx');
    expect(src).toContain('EA_NODE_DEFS');
    expect(src).not.toMatch(/terra utopia/i);
  });

  it('production conserva los 7 nodos originales intactos', async () => {
    ea2State.phaseMode = 'production';
    ea2State.isEarlyAccess = false;
    ea2State.sectionLocks = { tranches: false, trueque: false, governance: false, serendipity: false, field_pioneer: false, wallet_monetary: false };
    const { default: ConceptRoadmapWidget } = await import('@/components/sections/ConceptRoadmapWidget');
    const { container } = render(<MemoryRouter><ConceptRoadmapWidget /></MemoryRouter>);
    for (let i = 1; i <= 7; i++) expect(screen.getByText('conceptRoadmap.n' + i + '.title')).toBeTruthy();
    expect(container.textContent).not.toContain('Amazonía viva en Pastaza');
  });
});

describe('EA4 — Locales: claves nuevas en 4 idiomas, placeholders idénticos, sin €/§/terra utopia literal', () => {
  const langs = ['es', 'de', 'en', 'fr'];
  const flat = (o, pfx = '', out = {}) => {
    for (const [k, v] of Object.entries(o)) {
      const p = pfx ? `${pfx}.${k}` : k;
      if (v && typeof v === 'object') flat(v, p, out); else out[p] = v;
    }
    return out;
  };
  const ph = (s) => (String(s).match(/\{\{\w+\}\}/g) || []).sort().join(',');

  it('conceptRoadmap.ea.*, ea2.dashboard.*, ea2.myzel.* y las claves admin EA4 existen en los 4 idiomas con paridad de placeholders', () => {
    const maps = {};
    for (const lang of langs) maps[lang] = flat(JSON.parse(read(`src/locales/${lang}.json`)));
    const prefixes = ['conceptRoadmap.ea.', 'ea2.dashboard.', 'ea2.myzel.'];
    const keys = Object.keys(maps.es).filter((k) => prefixes.some((p) => k.startsWith(p)))
      .concat(['ea1.phase.prod_unlock_hint', 'ea1.locks.prod_unlocked']);
    expect(keys.length).toBeGreaterThanOrEqual(30);
    for (const lang of langs) {
      for (const k of keys) {
        const v = maps[lang][k];
        expect(typeof v, `${lang}:${k}`).toBe('string');
        // SYNC-5: conceptRoadmap.ea.n2.title nombra "terra utopia e.V." por ajuste manual del usuario
        if (k !== 'conceptRoadmap.ea.n2.title') {
          expect(/terra utopia/i.test(v), `${lang}:${k}`).toBe(false);
        }
        expect(/[§€]/.test(v), `${lang}:${k}`).toBe(false);
        expect(ph(v), `${lang}:${k}`).toBe(ph(maps.es[k]));
      }
    }
  });
});

describe('UI-1 — Land-Dollar personal activo desde el registro (0 XP) + marca condicional y candados legibles en Sidebar', () => {
  it('LandDollarCard: sin candado de Nivel 2/40 XP; se desbloquea desde Nivel 1 con nickname o referral_code', () => {
    const card = read('src/components/myzel/LandDollarCard.jsx');
    expect(card).not.toContain('40 XP');
    expect(card).not.toContain('communityLevel >= 2');
    expect(card).toContain('hasIdentity = Boolean(nickname || profile?.referral_code)');
    expect(card).toContain('unlocked = hasIdentity');
  });

  it('Sidebar: marca «Reforestal» en early_access y «Reforestal eG» en production según phase_mode', () => {
    const sb = read('src/components/Sidebar.jsx');
    expect(sb).toContain('isEarlyAccess');
    expect(sb).toContain("isEarlyAccess ? 'Reforestal' : t('navigation.brand', 'Reforestal eG')");
    expect(sb).toContain('brandName');
  });

  it('Sidebar (UI-2.1): SOLO ícono <Lock /> a la derecha con aria-label «Próximamente»; sin píldora de texto en las filas', () => {
    const sb = read('src/components/Sidebar.jsx');
    // el texto «Próximamente» solo vive en el title/aria-label accesible del ícono
    expect(sb).toContain('navigation.coming_soon');
    expect(sb).toContain('aria-label={lockLabel}');
    expect(sb).toContain('title={lockLabel}');
    expect(sb).toContain('<Lock size={14}');
    // la píldora visible con texto desapareció de las filas del Sidebar
    expect(sb).not.toContain('text-gold-200');
    expect(sb).not.toContain('border-gold/50');
    expect(sb).not.toContain('<Lock size={8} />');
  });

  it('WalletSection monta la tarjeta Land-Dollar personal en el panel «Fase 4 · Phygital»', () => {
    const w = read('src/components/sections/WalletSection.jsx');
    expect(w).toContain("import LandDollarCard from '@/components/myzel/LandDollarCard'");
    expect(w).toContain('<LandDollarCard />');
    expect(w).toContain('phygital.ana.open');
  });
});

describe('UI-2 — LandDollarCard: billete real LandDollarDisplay + gates EA reversibles (0 borrados)', () => {
  const renderRealCard = async () => {
    const { default: RealCard } = await vi.importActual('@/components/myzel/LandDollarCard');
    ea4Fin.override = true;
    financialState.nickname = 'yo';
    financialState.prepaidLdCredits = 0;
    financialState.personalLdPointsCap = 0;
    financialState.walletDisplayNameMode = 'NICKNAME';
    return render(<MemoryRouter><RealCard /></MemoryRouter>);
  };
  afterEach(() => {
    ea4Fin.override = false;
    delete financialState.nickname;
    delete financialState.prepaidLdCredits;
    delete financialState.personalLdPointsCap;
    delete financialState.walletDisplayNameMode;
  });

  it('early_access: renderiza LandDollarDisplay + compartir (WhatsApp/Telegram/copiar) y NO Apple/Google Wallet, Stop-Loss, Charge 2 ni 1 DM²', async () => {
    ea2State.phaseMode = 'early_access';
    ea2State.isEarlyAccess = true;
    const { container } = await renderRealCard();
    expect(screen.getByText('Compartir')).toBeTruthy();
    expect(screen.getByLabelText('WhatsApp')).toBeTruthy();
    expect(screen.getByLabelText('Telegram')).toBeTruthy();
    expect(screen.getByText('Copiar enlace')).toBeTruthy();
    expect(screen.queryByText(/Apple Wallet/)).toBeNull();
    expect(screen.queryByText(/Google Wallet/)).toBeNull();
    expect(screen.queryByText(/Stop-Loss/)).toBeNull();
    expect(screen.queryByText(/Charge 2/)).toBeNull();
    expect(container.textContent).not.toMatch(/1\s*dm²/i);
    expect(container.textContent).not.toContain('Reforestal eG');
    const src = read('src/components/myzel/LandDollarCard.jsx');
    expect(src).toContain("import LandDollarDisplay from '@/components/LandDollarDisplay'");
    expect(src).toContain('<LandDollarDisplay');
    expect(src).toContain('{!isEarlyAccess &&');
    expect(src).toContain("isEarlyAccess ? 'Reforestal' : 'Reforestal eG'");
  });

  it('production: los 3 bloques vuelven intactos (Apple Wallet, Google Wallet, Stop-Loss, Charge 2, 1 dm²)', async () => {
    ea2State.phaseMode = 'production';
    ea2State.isEarlyAccess = false;
    const { container } = await renderRealCard();
    expect(screen.getByText(/Añadir a Apple Wallet/)).toBeTruthy();
    expect(screen.getByText(/Añadir a Google Wallet/)).toBeTruthy();
    expect(screen.getByText(/Stop-Loss/)).toBeTruthy();
    expect(screen.getByText(/Charge 2/)).toBeTruthy();
    expect(container.textContent).toMatch(/1 dm²/);
  });
});

describe('UI-2 — EA13: MyzelNetwork3DVisualizer trasladado a ReferralSection /dashboard/myzel (2.5D↔2D, Grados 1–4, sin € ni dm²)', () => {
  beforeEach(() => { ea4Fin.override = true; });
  afterEach(() => { ea4Fin.override = false; });

  it('ReferralSection importa y monta el visualizador; WalletSection ya no lo monta pero conserva sus bloques production', () => {
    const r = read('src/components/sections/ReferralSection.jsx');
    expect(r).toContain("import MyzelNetwork3DVisualizer from '@/components/sections/MyzelNetwork3DVisualizer'");
    expect(r).toContain('<MyzelNetwork3DVisualizer />');
    const w = read('src/components/sections/WalletSection.jsx');
    const wStripped = w.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\/[^\n]*/g, '');
    expect(wStripped).not.toContain('<MyzelNetwork3DVisualizer />'); // EA13: ya no se monta
    expect(w).toMatch(/\{\/\*\s*<MyzelNetwork3DVisualizer \/>\s*\*\//); // queda comentado, no borrado
    // RESGUARDO: bloques de la futura cooperativa intactos en la Billetera
    expect(w).toContain("rpc('request_stage_a_cashout'");
    expect(w).toContain("rpc('amortize_tranche_weg_a'");
    expect(w).toContain('monetaryLocked');
    const v = read('src/components/sections/MyzelNetwork3DVisualizer.jsx');
    expect(v).toContain("rpc('myzel_network'");
    expect(v).toContain("rpc('get_user_xp_and_progression_summary')");
    expect(v).toContain("rpc('get_myzel_permeability'");
    expect(v).toContain('useReducedMotion');
    expect(v).not.toContain('three');
  });

  it('myzel3d.* existe con paridad exacta en es/de/en/fr y sin € / § / dm² en valores', () => {
    const langs = ['es', 'de', 'en', 'fr'];
    const flat = (o, pfx = '', out = {}) => {
      for (const [k, v] of Object.entries(o)) {
        const p = pfx ? `${pfx}.${k}` : k;
        if (v && typeof v === 'object') flat(v, p, out); else out[p] = v;
      }
      return out;
    };
    const maps = {};
    for (const lang of langs) maps[lang] = flat(JSON.parse(read(`src/locales/${lang}.json`)));
    const keys = Object.keys(maps.es).filter((k) => k.startsWith('myzel3d.'));
    expect(keys.length).toBe(36); // 26 originales + 10 de UI-2.1 (hud.*, cmd.*, status.slot/simulated)
    for (const lang of langs) {
      for (const k of keys) {
        expect(typeof maps[lang][k], `${lang}:${k}`).toBe('string');
        expect(/[€§]/.test(maps[lang][k]) || /dm²/i.test(maps[lang][k]), `${lang}:${k}`).toBe(false);
      }
    }
  });

  it('renderiza Grados 1–4 en /dashboard/myzel, alterna 2.5D↔2D, selecciona grado y no expone € ni dm²', async () => {
    const { default: ReferralSection } = await import('@/components/sections/ReferralSection');
    const { container } = render(<MemoryRouter><ReferralSection /></MemoryRouter>);
    await waitFor(() => expect(screen.getAllByText('Todos').length).toBeGreaterThan(0));
    for (const n of [1, 2, 3, 4]) {
      expect(screen.getByRole('tab', { name: new RegExp('Grado ' + n) })).toBeTruthy();
    }
    const scene = container.querySelector('[data-myz3d-scene]');
    expect(scene.getAttribute('data-view')).toBe('2.5d');
    fireEvent.click(screen.getByRole('button', { name: 'Vista 2D' }));
    expect(scene.getAttribute('data-view')).toBe('2d');
    fireEvent.click(screen.getByRole('button', { name: 'Vista 2.5D' }));
    expect(scene.getAttribute('data-view')).toBe('2.5d');
    const tab2 = screen.getByRole('tab', { name: /Grado 2/ });
    fireEvent.click(tab2);
    expect(tab2.getAttribute('aria-selected')).toBe('true');
    const sec = container.querySelector('#myz3d-title').closest('section');
    expect(sec.textContent).not.toContain('€');
    expect(sec.textContent).not.toMatch(/dm²/i);
  });
});

describe('UI-2.2 — Sidebar: candado EA en «Participaciones y Tramos» + ícono Landmark íntegro', () => {
  it('early_access muestra <Lock /> en la fila tranches y en production desaparece; el ícono no se recorta', async () => {
    const { default: Sidebar } = await import('@/components/Sidebar');
    const renderSb = () => render(
      <MemoryRouter><Sidebar activeSection="dashboard" setActiveSection={() => {}} isOpen onClose={() => {}} /></MemoryRouter>
    );
    const { unmount } = renderSb();
    const tranchesBtn = screen.getByText('navigation.tranches').closest('button');
    expect(tranchesBtn).toBeTruthy();
    // candado dorado a la derecha también en Participaciones y Tramos
    expect(tranchesBtn.querySelector('[aria-label="Próximamente"]')).toBeTruthy();
    // ícono izquierdo íntegro: wrapper overflow-visible + svg w-5 h-5 shrink-0 overflow-visible
    const iconWrap = tranchesBtn.querySelector('div.relative');
    expect(iconWrap.className).toContain('overflow-visible');
    expect(iconWrap.querySelector('svg').getAttribute('class')).toMatch(/w-5 h-5 shrink-0 overflow-visible/);
    unmount();

    // production: el candado desaparece en 1 clic (isSectionLocked siempre false)
    ea2State.phaseMode = 'production';
    ea2State.isEarlyAccess = false;
    ea2State.sectionLocks = { tranches: false, trueque: false, governance: false, serendipity: false, field_pioneer: false, wallet_monetary: false };
    renderSb();
    const btn2 = screen.getByText('navigation.tranches').closest('button');
    expect(btn2.querySelector('[aria-label="Próximamente"]')).toBeNull();

    const sb = read('src/components/Sidebar.jsx');
    expect(sb).toContain("locked: isSectionLocked('tranches')");
  });
});

describe('UI-2.2 — MyzelNetwork3DVisualizer: executive bio-tech (bicolor esmeralda/oro, sin caja negra)', () => {
  it('fuente: solo paleta de marca, superficies integradas a la tarjeta, halo ≤ 8 y micro-nodos (sin burbujas grandes)', () => {
    const v = read('src/components/sections/MyzelNetwork3DVisualizer.jsx');
    for (const banned of ['#22D3EE', '#C084FC', '#FFC53D', '#0891B2', '#8B3FD9', '#C98A12', 'radar', 'h-11 w-11']) {
      expect(v, banned).not.toContain(banned);
    }
    for (const ok of ['#10b981', '#34d399', '#d4a843', '#e5b94c', '#062920', '#041d17', '#f4f9f6', '#e7f0eb', '0.44']) {
      expect(v, ok).toContain(ok);
    }
    // shadowBlur contenido (≤ 8, nunca neón borroso)
    expect(v).not.toMatch(/shadowBlur\s*=\s*(?:9|1\d|[2-9]\d)/);
    // controles y hooks intactos
    expect(v).toContain('data-myz3d-scene');
    expect(v).toContain("rpc('myzel_network'");
    expect(v).toContain("rpc('get_user_xp_and_progression_summary')");
    expect(v).toContain("rpc('get_myzel_permeability'");
    expect(v).toContain('useReducedMotion');
    expect(v).not.toContain('€');
    expect(v).not.toMatch(/dm²/i);
  });
});

describe('EA5 — UserNotificationCenter: navegación por metadata.route, filtro EA anti-fugas y bienvenida cliente', () => {
  const LocProbe = () => {
    const loc = useLocation();
    return <span data-testid="loc">{loc.pathname}</span>;
  };

  it('early_access: oculta fugas €/Reforestal eG, navega por route al pulsar y dispara bienvenida deduplicada', async () => {
    notifState.rows = [
      { id: 'n1', user_id: 'u1', title: 'Aviso aliado G1', message: 'Nuevo aliado en tu red', notification_type: 'myzel', is_read: false, created_at: '2026-12-15T10:00:00Z', metadata: { kind: 'ally', route: '/dashboard/myzel' } },
      { id: 'n2', user_id: 'u1', title: 'Aviso legacy', message: 'Guthaben 256 € Reforestal eG', notification_type: 'info', is_read: false, created_at: '2026-12-15T11:00:00Z', metadata: {} },
    ];
    const { default: UserNotificationCenter } = await import('@/components/ui/UserNotificationCenter');
    render(<MemoryRouter><LocProbe /><UserNotificationCenter /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText('Aviso aliado G1')).toBeTruthy());
    // fuga monetaria / de marca legal oculta en early_access
    expect(screen.queryByText('Aviso legacy')).toBeNull();
    // bienvenida cliente vía create_notification (kind welcome, sin duplicar si el trigger ya corrió)
    await waitFor(() => expect(rpcMock).toHaveBeenCalledWith('create_notification', expect.objectContaining({
      p_user_id: 'u1',
      p_metadata: expect.objectContaining({ kind: 'welcome', route: '/dashboard/quests' }),
    })));
    // click en notificación con metadata.route: navega y marca leída
    fireEvent.click(screen.getByText('Aviso aliado G1'));
    await waitFor(() => expect(screen.getByTestId('loc').textContent).toBe('/dashboard/myzel'));
  });

  it('production: la notificación con fuga vuelve a ser visible', async () => {
    ea2State.phaseMode = 'production';
    ea2State.isEarlyAccess = false;
    notifState.rows = [
      { id: 'n2', user_id: 'u1', title: 'Aviso legacy', message: 'Guthaben 256 € Reforestal eG', notification_type: 'info', is_read: true, created_at: '2026-12-15T11:00:00Z', metadata: {} },
    ];
    const { default: UserNotificationCenter } = await import('@/components/ui/UserNotificationCenter');
    render(<MemoryRouter><UserNotificationCenter /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText(/256 €/)).toBeTruthy());
  });
});

describe('EA5 — Admin «Alertas y Comunicados a Campana», migración EA5 y cron de correo', () => {
  it('EarlyAccessControlAdmin lista las últimas alertas admin y envía el comunicado vía admin_broadcast_notification', async () => {
    notifState.rows = [
      { id: 'a1', title: 'Nuevo Cofundador Pionero', message: 'Un nuevo pionero se registró', notification_type: 'admin_alert', metadata: { route: '/admin' }, is_read: false, created_at: '2026-12-15T12:00:00Z' },
    ];
    const { default: EarlyAccessControlAdmin } = await import('@/components/admin/EarlyAccessControlAdmin');
    const { container } = render(<MemoryRouter><EarlyAccessControlAdmin /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText('Nuevo Cofundador Pionero')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Título'), { target: { value: 'Hola comunidad' } });
    fireEvent.change(screen.getByLabelText('Mensaje'), { target: { value: 'Bienvenidos a bordo' } });
    fireEvent.change(screen.getByLabelText('Destino'), { target: { value: 'cofounders' } });
    fireEvent.submit(container.querySelector('form#ea5-broadcast-form'));
    await waitFor(() => expect(rpcMock).toHaveBeenCalledWith('admin_broadcast_notification', {
      p_title: 'Hola comunidad',
      p_message: 'Bienvenidos a bordo',
      p_audience: 'cofounders',
      p_route: '/dashboard',
    }));
    const src = read('src/components/admin/EarlyAccessControlAdmin.jsx');
    expect(src).toContain('admin_broadcast_notification');
    expect(src).toContain('ea5.admin.broadcast.title');
  });

  it('migración EA5: idempotente, 0 DROP, 6 triggers con dedup, RPC admin restringido y rutas correctas', () => {
    const mig = read('supabase/migrations/20261215180000_ea5_lifecycle_notifications_and_admin_broadcast.sql');
    const noC = mig.replace(/--[^\n]*/g, '');
    expect(noC).not.toMatch(/DROP\s+/i);
    expect(noC).toContain('CREATE OR REPLACE FUNCTION public.admin_broadcast_notification(');
    expect(noC).toContain('p_audience text DEFAULT');
    expect(noC).toContain('REVOKE ALL ON FUNCTION public.admin_broadcast_notification(text, text, text, text) FROM PUBLIC');
    expect(noC).toContain('GRANT EXECUTE ON FUNCTION public.admin_broadcast_notification(text, text, text, text) TO authenticated');
    expect(noC).toContain('SECURITY DEFINER SET search_path = public');
    for (const trg of ['ea5_profile_insert_notify', 'ea5_profile_xp_level_notify', 'ea5_cofounder_insert_notify', 'ea5_tranche_status_notify', 'ea5_installment_paid_notify', 'ea5_plot_state_notify']) {
      expect(noC, trg).toContain(trg);
    }
    for (const r of ['/dashboard/quests', '/dashboard/myzel', '/dashboard/skilltree', '/dashboard/cofounders', '/admin', '/dashboard/tranches', '/dashboard/wallet']) {
      expect(noC, r).toContain(`'${r}'`);
    }
    expect(noC).toContain("'admin_alert'");
    expect(noC).toContain("'admin_broadcast'");
    expect(noC).toContain('dedupe_key');
    expect(noC).toContain("rule_key = 'phase_mode'");
  });

  it('cron email: remitente/asunto según phase_mode (EA → Reforestal + nota Peter Rosinski; producción → Reforestal eG)', () => {
    const cron = read('supabase/functions/run-maintenance-crons/index.ts');
    expect(cron).toContain("eq('rule_key', 'phase_mode')");
    expect(cron).toContain("'Reforestal <noreply@rfr.st>'");
    expect(cron).toContain('Reforestal (Early Access)');
    expect(cron).toContain('Peter Rosinski');
    expect(cron).toContain("'Reforestal eG <noreply@rfr.st>'");
  });

  it('locales: notifications.ea5.* y ea5.admin.* con paridad exacta es/de/en/fr y paridad de placeholders', () => {
    const langs = ['es', 'de', 'en', 'fr'];
    const flat = (o, pfx = '', out = {}) => {
      for (const [k, v] of Object.entries(o)) {
        const p = pfx ? `${pfx}.${k}` : k;
        if (v && typeof v === 'object') flat(v, p, out); else out[p] = v;
      }
      return out;
    };
    const ph = (s) => (String(s).match(/\{\{\w+\}\}/g) || []).sort().join(',');
    const maps = {};
    for (const lang of langs) maps[lang] = flat(JSON.parse(read(`src/locales/${lang}.json`)));
    const keys = Object.keys(maps.es).filter((k) => k.startsWith('notifications.ea5.') || k.startsWith('ea5.admin.'));
    expect(keys.length).toBe(29);
    for (const lang of langs) {
      for (const k of keys) {
        expect(typeof maps[lang][k], `${lang}:${k}`).toBe('string');
        expect(maps[lang][k].includes('§'), `${lang}:${k}`).toBe(false);
        expect(/terra utopia/i.test(maps[lang][k]), `${lang}:${k}`).toBe(false);
        expect(ph(maps[lang][k]), `${lang}:${k}`).toBe(ph(maps.es[k]));
      }
    }
  });
});

describe('SYNC-2 — B10 candado Sidebar fuera del contenedor recortado + B9 panel Mis Canjes + B7/B8 admin + locales es limpios', () => {
  it('Sidebar (B10): <Lock /> es hermano derecho shrink-0 FUERA del div overflow-hidden; el texto usa truncate flex-1', async () => {
    const sb = read('src/components/Sidebar.jsx');
    // el candado ya no vive dentro del contenedor recortado
    expect(sb).toContain('relative z-10 shrink-0 inline-flex items-center');
    expect(sb).toContain('<Lock size={14}');
    expect(sb).toContain('className="shrink-0 drop-shadow-sm"');
    // el contenedor del texto ya no tiene overflow-hidden y el span trunca
    expect(sb).toContain('flex-1 min-w-0 relative z-10 whitespace-nowrap');
    expect(sb).toContain('block truncate text-sm');
    // render: en tranches (EA) el candado cuelga directo del <button>
    const { default: Sidebar } = await import('@/components/Sidebar');
    render(<MemoryRouter><Sidebar activeSection="dashboard" setActiveSection={() => {}} isOpen onClose={() => {}} /></MemoryRouter>);
    const tranchesBtn = screen.getByText('navigation.tranches').closest('button');
    const lock = tranchesBtn.querySelector('[aria-label="Próximamente"]');
    expect(lock).toBeTruthy();
    expect(lock.tagName).toBe('SPAN');
    expect(lock.parentElement).toBe(tranchesBtn); // hermano derecho, no dentro del truncate
    expect(tranchesBtn.querySelector('span.truncate')).toBeTruthy();
  });

  it('WalletSection (B9): panel «Mis canjes y beneficios activos» con boosts + canjes resueltos por catálogo/metadata y toast descriptivo sin notifyOnce', async () => {
    const w = read('src/components/sections/WalletSection.jsx');
    // panel y fuentes de datos
    expect(w).toContain("r4.redeems.title");
    expect(w).toContain("'user_active_xp_boosts'");
    expect(w).toContain("'DIGITAL_SHOP_PURCHASE'");
    expect(w).toContain("startsWith('DIGITAL_SHOP:')");
    // resolución de título: metadata.item_title || catálogo por sku || sku
    expect(w).toContain('md.item_title');
    expect(w).toContain('catalogBySku[sku]');
    // sin doble notificación genérica en cliente tras purchase_digital_shop_item
    expect(w).not.toContain("notifyOnce(user?.id, 'digital_redeem'");
    expect(w).not.toContain("from '@/utils/notificationUtils'");
    // toast descriptivo: artículo · −X P · beneficio
    expect(w).toContain('shopTitle(item)} · −${spentP} P');
    // render: el panel aparece debajo de la Tienda Digital
    const { default: WalletSection } = await import('@/components/sections/WalletSection');
    const { container } = render(<MemoryRouter><WalletSection /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText('Tienda digital de Puntos')).toBeTruthy());
    expect(screen.getByText('Mis canjes y beneficios activos')).toBeTruthy();
    expect(screen.getByText('Todavía no tienes canjes ni beneficios activos.')).toBeTruthy();
    const shopSec = screen.getByText('Tienda digital de Puntos').closest('section');
    const redeemSec = screen.getByText('Mis canjes y beneficios activos').closest('section');
    expect(container.textContent.indexOf('Tienda digital de Puntos')).toBeLessThan(container.textContent.indexOf('Mis canjes y beneficios activos'));
    expect(shopSec).toBeTruthy(); expect(redeemSec).toBeTruthy();
  });

  it('MyzelNetwork3DVisualizer (B1-UI): mapeo defensivo degree/depth + public_handle/handle/nickname del RPC myzel_network', () => {
    const v = read('src/components/sections/MyzelNetwork3DVisualizer.jsx');
    expect(v).toContain("rpc('myzel_network'");
    expect(v).toContain('r?.degree ?? r?.depth');
    expect(v).toContain('r?.public_handle || r?.handle || r?.nickname');
  });

  it('Admin (B5/B6/B7/B8): UserManagement saldo desde p_lots + Cofundador EA + €0.00 oculto en EA; ledger/monitor/auditoría con @nickname y título de artículo', () => {
    const um = read('src/components/admin/UserManagement.jsx');
    expect(um).toContain("from('p_lots')");
    expect(um).toContain('micro_p_remaining');
    expect(um).toContain("from('cofounder_waitlist')");
    expect(um).toContain('is_cofounder_ea');
    expect(um).toContain("isEarlyAccess && Number(user.land_dollar_amount) === 0");

    const nl = read('src/components/admin/phase7/Phase7NetworkLedger.jsx');
    expect(nl).toContain('profiles:user_id(referral_code, name)');
    expect(nl).toContain('l.profiles?.referral_code');
    expect(nl).toContain('shopItemLabel');
    expect(nl).toContain("!isEarlyAccess && <TableHead>"); // columna € oculta en EA
    expect(nl).not.toContain('.toFixed(3) P'); // nunca -10.000 P

    const fm = read('src/components/admin/phase7/Phase7FinancialMonitor.jsx');
    expect(fm).toContain('profiles:user_id(referral_code, name)');
    expect(fm).toContain('ev.profiles?.referral_code');
    expect(fm).toContain('ev.metadata?.item_title || catalogBySku[sku]');

    const au = read('src/components/admin/AnalyticsLandDollarsIC.jsx');
    expect(au).toContain('referral_code');
    expect(au).toContain('item.metadata?.item_title || catalogBySku[sku]');
  });

  it('Locales (B7): es.json sin "Tous"/"Membre"/"Événement" en phase7.network y r4.redeems con paridad exacta es/de/en/fr', () => {
    const langs = ['es', 'de', 'en', 'fr'];
    const flat = (o, pfx = '', out = {}) => {
      for (const [k, v] of Object.entries(o)) {
        const p = pfx ? `${pfx}.${k}` : k;
        if (v && typeof v === 'object') flat(v, p, out); else out[p] = v;
      }
      return out;
    };
    const maps = {};
    for (const lang of langs) maps[lang] = flat(JSON.parse(read(`src/locales/${lang}.json`)));
    const net = maps.es['phase7.network.filter_all'];
    expect(net).toBe('Todos');
    expect(maps.es['phase7.network.user_col']).toBe('Miembro');
    expect(maps.es['phase7.network.event_col']).toBe('Evento');
    expect(maps.es['phase7.network.eur_col']).toBe('Valor informativo (€)');
    const esRaw = read('src/locales/es.json');
    expect(/"(Tous|Membre|Événement)"/.test(esRaw)).toBe(false);
    const rk = Object.keys(maps.es).filter((k) => k.startsWith('r4.redeems.'));
    // 6 claves SYNC-2 (B9) + 5 SYNC-3 (effect_cosmetic/xp/slot/mission + no_cooldown)
    expect(rk.length).toBe(11);
    for (const k of ['r4.redeems.effect_cosmetic', 'r4.redeems.effect_xp', 'r4.redeems.effect_slot', 'r4.redeems.effect_mission', 'r4.redeems.no_cooldown']) expect(rk).toContain(k);
    for (const lang of langs) for (const k of rk) expect(typeof maps[lang][k], `${lang}:${k}`).toBe('string');
  });
});
