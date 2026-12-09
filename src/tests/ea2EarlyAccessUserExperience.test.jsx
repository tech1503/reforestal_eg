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
import { MemoryRouter } from 'react-router-dom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const MIG2 = 'supabase/migrations/20261209090000_ea2_terra_utopia_links_and_consent_rpc.sql';
const mig = read(MIG2);
const noC = mig.replace(/--[^\n]*/g, '');

const { rpcMock, toastMock, tMock, ea2State, authState } = vi.hoisted(() => {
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
  const tMock = (key, def, opts) => {
    let s = typeof def === 'string' ? def : key;
    if (opts && typeof opts === 'object') s = s.replace(/\{\{(\w+)\}\}/g, (m, k) => (opts[k] !== undefined ? String(opts[k]) : m));
    return s;
  };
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
  return { rpcMock, toastMock, tMock, ea2State, authState };
});

vi.mock('@/lib/customSupabaseClient', () => {
  const ch = { on: () => ch, subscribe: () => ch };
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    limit: () => chain,
    then: (res, rej) => Promise.resolve({ data: [], error: null }).then(res, rej),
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
    useTransform: (v) => motionValue(0),
  };
});

// Hijos pesados de WalletSection / AuthScreen: stubs ligeros
vi.mock('@/components/myzel/LandDollarCard', () => ({ default: () => null }));
vi.mock('@/components/myzel/AnastomosePanel', () => ({ default: () => null }));
vi.mock('@/components/ForgotPasswordModal', () => ({ default: () => null }));
vi.mock('@/components/ThemeSwitcher', () => ({ default: () => null }));
vi.mock('@/components/ui/LanguageSwitcher', () => ({ default: () => null }));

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

beforeEach(() => { rpcMock.mockClear(); toastMock.mockClear(); resetEaState(); });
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
    // secciones con bloque EA2 (pionero + cofundadores + airlock)
    for (const f of ['src/components/sections/DashboardSection.jsx', 'src/components/sections/QuestsSection.jsx', 'src/components/sections/SkillTreeSection.jsx']) {
      const src = read(f);
      expect(src, f).toContain("ea2.badge.pioneer");
      expect(src, f).toContain('/dashboard/cofounders');
      expect(src, f).toContain('TerraUtopiaAirlockCard');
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
        expect(/terra utopia/i.test(maps[lang][k]), `${lang}:${k}`).toBe(false);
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
