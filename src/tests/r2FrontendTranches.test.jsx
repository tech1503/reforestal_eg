/**
 * FASE R2-B — Contrato de frontend del reemplazo en sitio de suscripciones
 * por el módulo de Participaciones y Tramos (0 % IVA) + panel admin Agio.
 *
 * Valida: ruta canónica /dashboard/tranches con alias legacy /subscriptions y
 * /subscription redirigiendo (C2),
 * purga de isPremium, contrato exacto de RPCs/modos FGO, paridad de locales
 * (de/es/en/fr) en los namespaces nuevos y ausencia de archivos legacy.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const readJson = (rel) => JSON.parse(read(rel));
const LANGS = ['de', 'es', 'en', 'fr'];

const flatten = (obj, prefix = '') =>
  Object.keys(obj).reduce((acc, k) => {
    const pre = prefix ? `${prefix}.` : '';
    if (obj[k] && typeof obj[k] === 'object' && !Array.isArray(obj[k])) Object.assign(acc, flatten(obj[k], pre + k));
    else acc[pre + k] = obj[k];
    return acc;
  }, {});

describe('R2-B — Rutas del dashboard de usuario', () => {
  const dash = read('src/components/Dashboard.jsx');

  it('ruta canónica /dashboard/tranches y alias legacy /subscriptions y /subscription redirigen sin montar vistas duplicadas (C2)', () => {
    expect(dash).toContain('import TranchesSection from');
    expect(dash).toContain('path="tranches" element={<TranchesSection />}'); // única ruta que monta el módulo
    expect(dash).toContain('path="subscriptions" element={<Navigate to="/dashboard/tranches" replace />}'); // alias legacy → redirect
    expect(dash).toContain('path="subscription" element={<Navigate to="/dashboard/tranches" replace />}'); // alias legacy → redirect
    expect(dash).not.toContain('path="subscriptions" element={<TranchesSection />}'); // sin vistas duplicadas
    expect(dash).not.toContain('path="subscription" element={<TranchesSection />}'); // sin vistas duplicadas
    // un solo archivo de módulo: no quedan archivos duplicados
    expect(fs.existsSync(path.join(ROOT, 'src/components/sections/SubscriptionSection.jsx'))).toBe(false);
    expect(fs.existsSync(path.join(ROOT, 'src/components/sections/TranchesSection.jsx'))).toBe(true);
  });

  it('purga isPremium y PremiumDashboard del enrutado', () => {
    expect(dash).not.toContain('isPremium');
    expect(dash).not.toContain('PremiumDashboard');
    expect(fs.existsSync(path.join(ROOT, 'src/components/PremiumDashboard.jsx'))).toBe(false);
    // /premium-dashboard sigue redirigiendo a /dashboard (intocable R1)
    expect(read('src/App.jsx')).toMatch(/path="\/premium-dashboard" element=\{<Navigate to="\/dashboard" replace \/>\}/);
  });

  it('Sidebar apunta a /dashboard/tranches y no usa isPremium', () => {
    const sb = read('src/components/Sidebar.jsx');
    expect(sb).not.toContain('isPremium');
    expect(sb).toContain("id: 'tranches'");
    expect(sb).toContain('navigation.tranches');
    expect(sb).toContain('/tranches');
    // enlaces separados Mi Cartera y Mi Red intactos
    expect(sb).toContain('/wallet');
    expect(sb).toContain('/myzel');
  });
});

describe('R2-B — Contrato exacto de RPCs y modos FGO en el módulo de tramos', () => {
  const src = read('src/components/sections/TranchesSection.jsx');

  it('lee en vivo get_member_share_summary, get_active_agio_config y useSystemConfig', () => {
    expect(src).toContain("rpc('get_member_share_summary')");
    expect(src).toContain("rpc('get_active_agio_config'");
    expect(src).toContain('useSystemConfig()');
  });

  it('escrituras FGO exactas (params p_* como en la migración R2-A)', () => {
    expect(src).toContain("rpc('settle_mandatory_first_share'");
    expect(src).toContain('p_payment_source');
    expect(src).toContain('WELCOME_SPONSORSHIP_POOL');
    expect(src).toContain("rpc('create_participation_tranche'");
    expect(src).toContain('p_shares_count');
    expect(src).toContain('p_duration_months');
    expect(src).toContain('p_declaration_accepted');
    expect(src).toContain("rpc('request_tranche_pause'");
    expect(src).toContain('p_tranche_id');
    expect(src).toContain('p_months');
    expect(src).toContain("rpc('prepare_tranche_early_payoff'");
  });

  it('pagos solo vía create-stripe-checkout con los 3 modos FGO (SEPA, sin auto-renovación)', () => {
    expect(src).toContain('createStripeCheckout');
    expect(src).toContain("mode: 'mandatory_share'");
    expect(src).toContain("mode: 'tranche_setup_and_first_rate'");
    expect(src).toContain("mode: 'tranche_early_payoff'");
    expect(src).toContain('trancheId');
    // modos legacy prohibidos en el módulo nuevo
    expect(src).not.toContain("mode: 'subscription'");
    expect(src).not.toContain("'trueque_eur'");
    expect(src).not.toContain("'sponsor_pool_eur'");
  });

  it('plazos del configurador: 1/3/6/12/24/30 y casilla de declaración sin citas legales (C2)', () => {
    expect(src).toContain('[1, 3, 6, 12, 24, 30]');
    expect(src).toContain('open_tranche_months');
    expect(src).toContain('tranches.config.declaration');
    expect(src).not.toMatch(/§|\bGenG\b|\bBGB\b|\bUNMATURED\b|\bSTAGE_[AB]\b|\bLIFO\b|\bFIFO\b|\bWeg [ABX]\b/i);
  });
});

describe('R2-B — DashboardSection: 3 botones rápidos + mapa 2.5D + tarjeta resumen', () => {
  const d = read('src/components/sections/DashboardSection.jsx');

  it('conserva los 3 botones rápidos y el Mapa Conceptual 2.5D', () => {
    expect(d).toContain('dashboard.direct.gift');
    expect(d).toContain('dashboard.direct.market');
    expect(d).toContain('dashboard.direct.quests');
    expect(d).toContain('<ConceptRoadmapWidget />');
  });

  it('tarjeta resumen conectada a get_member_share_summary con acceso a /dashboard/tranches', () => {
    expect(d).toContain("rpc('get_member_share_summary')");
    expect(d).toContain("navigate('/dashboard/tranches')");
    expect(d).toContain('gezeichnete_anteile');
    expect(d).toContain('rechnerisch_voll_eingezahlte_anteile');
    expect(d).toContain('foerder_bezugskontingent_eur');
  });

  it('el mapa 2.5D incluye el nodo de aportes «Participaciones Cooperativas y Tramos 0 % IVA» (n7)', () => {
    const w = read('src/components/sections/ConceptRoadmapWidget.jsx');
    expect(w).toContain("conceptRoadmap.n7.title");
    for (const lang of LANGS) {
      const j = readJson(`src/locales/${lang}.json`);
      expect(j.conceptRoadmap.n7.title).toMatch(/0\s?%/i);
    }
  });
});

describe('R2-B — Admin: AgioAndTranchesAdmin sustituye a Phase95Plans', () => {
  it('AdminDashboard registra coop_agio_tranches y ya no referencia Phase95Plans', () => {
    const dash = read('src/components/admin/AdminDashboard.jsx');
    expect(dash).toContain("id: 'coop_agio_tranches'");
    expect(dash).toContain('AgioAndTranchesAdmin');
    expect(dash).not.toContain('Phase95Plans');
    expect(fs.existsSync(path.join(ROOT, 'src/components/admin/phase95/Phase95Plans.jsx'))).toBe(false);
  });

  it('el panel llama a los RPCs admin exactos y explica el impacto de cada control', () => {
    const p = read('src/components/admin/AgioAndTranchesAdmin.jsx');
    expect(p).toContain("rpc('admin_insert_agio_config'");
    expect(p).toContain('p_agio_per_share_eur');
    expect(p).toContain('p_entry_agio_eur');
    expect(p).toContain('p_aktiven_agio_discount_pct');
    expect(p).toContain('p_open_tranche_months');
    expect(p).toContain("rpc('admin_grant_hardship_pause'");
    expect(p).toContain("rpc('admin_set_tranche_kulanz'");
    expect(p).toContain('impact_');
    expect(p).toContain("t('phase10.hints.agio_tranches'");
  });
});

describe('R2-B — Purga total de isPremium / planes de pago en src', () => {
  it('ningún componente de usuario referencia isPremium ni bloquea por user_premium', () => {
    const files = [
      'src/components/Dashboard.jsx',
      'src/components/Sidebar.jsx',
      'src/components/sections/QuestsSection.jsx',
      'src/components/admin/UserManagement.jsx',
    ];
    for (const f of files) {
      const src = read(f);
      expect(src).not.toContain('isPremium');
      expect(src).not.toContain('user_premium');
    }
    // SupabaseAuthContext: el rol legacy user_premium solo se normaliza a user_basic (sin ruta propia)
    const auth = read('src/contexts/SupabaseAuthContext.jsx');
    expect(auth).not.toContain('isPremium');
    expect(auth).not.toContain("navigate('/premium-dashboard')");
    expect(auth).toContain("normalized === 'user_premium') return 'user_basic'");
  });
});

describe('R2-B — Paridad exacta de locales en los namespaces nuevos (de/es/en/fr)', () => {
  const NAMESPACES = ['tranches', 'phase9.agio'];
  const KEYS = [
    'navigation.tranches',
    'sectionIntro.tranches.title', 'sectionIntro.tranches.body',
    'conceptRoadmap.n7.title', 'conceptRoadmap.n7.body',
    'dashboard.shares.title', 'dashboard.shares.cta',
    'phase9.tabs.agio_tranches',
    'phase10.hints.agio_tranches',
    'phase6.legal.context.tranches.title', 'phase6.legal.context.tranches.desc',
  ];

  it('claves literales existen como string en los 4 idiomas', () => {
    for (const lang of LANGS) {
      const flat = flatten(readJson(`src/locales/${lang}.json`));
      for (const k of KEYS) expect(typeof flat[k]).toBe('string');
    }
  });

  it('los namespaces tranches.* y phase9.agio.* tienen paridad exacta entre los 4 idiomas', () => {
    const base = Object.keys(flatten(readJson('src/locales/de.json').tranches));
    const baseAgio = Object.keys(flatten(readJson('src/locales/de.json').phase9.agio));
    expect(base.length).toBeGreaterThan(15);
    for (const lang of LANGS) {
      const j = readJson(`src/locales/${lang}.json`);
      expect(Object.keys(flatten(j.tranches)).sort()).toEqual([...base].sort());
      expect(Object.keys(flatten(j.phase9.agio)).sort()).toEqual([...baseAgio].sort());
    }
  });

  it('tranches.status cubre los 5 estados del tramo en los 4 idiomas', () => {
    for (const lang of LANGS) {
      const st = readJson(`src/locales/${lang}.json`).tranches.status;
      for (const s of ['SUBSCRIBED_PENDING_PAYMENT', 'ACTIVE', 'PAUSED', 'IN_DEFAULT', 'PAID_IN_FULL']) {
        expect(typeof st[s]).toBe('string');
      }
    }
  });
});
