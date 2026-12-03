/**
 * FASE C2 — Saneamiento de Tramos, Cartera y paneles financieros:
 *
 *  - /dashboard/subscriptions y /dashboard/subscription redirigen a
 *    /dashboard/tranches (sin montar vistas duplicadas) y ningún navigate()
 *    de src apunta ya a los alias viejos.
 *  - 0 símbolos § y 0 jerga interna cruda (UNMATURED, STAGE_A/B, LIFO, FIFO,
 *    Weg A/B/X, citas legales) en TranchesSection.jsx, WalletSection.jsx y
 *    Phase7FinancialMonitor.jsx.
 *  - LandDollarsTable consolidado: una única implementación
 *    (admin/financials/) y la copia raíz es un re-export limpio.
 *  - Paridad de las claves nuevas en de/es/en/fr sin textos prohibidos.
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

// Mismas reglas que tools/audit-i18n.mjs (BRAND_SEO_I18N_RULES §1)
const JARGON_RE = /§|\bAbs\.\s|\bGenG\b|\bBGB\b|\bEStG\b|\bKStG\b|\bUWG\b|\bVermAnlG\b|\bUNMATURED\b|\bSTAGE_[AB]\b|\bLIFO\b|\bFIFO\b|\bWeg [ABX]\b/i;

const SCANNED = [
  'src/components/sections/TranchesSection.jsx',
  'src/components/sections/WalletSection.jsx',
  'src/components/admin/phase7/Phase7FinancialMonitor.jsx',
];

describe('C2 — Alias legacy /subscriptions y /subscription redirigen a /tranches', () => {
  const dash = read('src/components/Dashboard.jsx');

  it('Dashboard monta TranchesSection solo en /tranches y redirige los alias', () => {
    expect(dash).toContain('path="tranches" element={<TranchesSection />}'); // única ruta que monta el módulo
    expect(dash).toContain('path="subscriptions" element={<Navigate to="/dashboard/tranches" replace />}');
    expect(dash).toContain('path="subscription" element={<Navigate to="/dashboard/tranches" replace />}');
    expect(dash).not.toContain('path="subscriptions" element={<TranchesSection');
    expect(dash).not.toContain('path="subscription" element={<TranchesSection');
  });

  it('ningún navigate/enlace de componentes apunta a los alias viejos', () => {
    const compFiles = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== 'tests' && e.name !== 'locales') walk(p); }
        else if (/\.(jsx?|mjs)$/.test(e.name)) compFiles.push(p);
      }
    };
    walk(path.join(ROOT, 'src'));
    const offenders = compFiles.filter((f) => /['"`]\/dashboard\/subscriptions?['"`]/.test(read(path.relative(ROOT, f))));
    expect(offenders).toEqual([]);
    expect(read('src/components/myzel/MyzelGraph.jsx')).toContain("navigate('/dashboard/tranches')");
  });
});

describe('C2 — 0 § y 0 jerga interna cruda en los 3 componentes saneados', () => {
  for (const f of SCANNED) {
    it(`${f} sin § ni jerga interna`, () => {
      const src = read(f);
      expect(src).not.toContain('§');
      expect(JARGON_RE.test(src), `${f} contiene jerga: ${JSON.stringify(src.match(new RegExp(JARGON_RE.source, 'gi')))}`).toBe(false);
    });
  }

  it('TranchesSection sigue cableado 100 % a los RPCs FGO', () => {
    const src = read('src/components/sections/TranchesSection.jsx');
    for (const rpc of ['get_member_share_summary', 'get_active_agio_config', 'settle_mandatory_first_share', 'create_participation_tranche', 'request_tranche_pause', 'prepare_tranche_early_payoff']) {
      expect(src).toContain(`rpc('${rpc}'`);
    }
    expect(src).toContain('useSystemConfig()');
  });

  it('WalletSection traduce cada evento del ledger a etiqueta legible (sin código crudo)', () => {
    const src = read('src/components/sections/WalletSection.jsx');
    expect(src).toContain('pEventLabelKey');
    expect(src).not.toMatch(/history\.events\.\$\{/);
    expect(src).toContain("rpc('request_stage_a_cashout'");
    expect(src).toContain('fgo_min_cashout_eur'); // umbral leído en vivo
    expect(src).toContain('fgo_tax_info_limit_eur'); // indicador anual leído en vivo
  });

  it('Phase7FinancialMonitor limpio y conectado a las Dos Cajas, retiros y últimos movimientos', () => {
    const src = read('src/components/admin/phase7/Phase7FinancialMonitor.jsx');
    expect(src).toContain("rpc('get_p_wallet_summary')");
    expect(src).toContain('community_pool_micro_p');
    expect(src).toContain('welcome_sponsorship_pool_eur');
    expect(src).toContain("from('p_ledger_events')");
    expect(src).toContain('P_EVENT_CASHOUT_REQUESTED');
    expect(src).toContain('fgo_min_cashout_eur');
    expect(src).toContain('r3.admin.pools.internal.title');
    expect(src).toContain('r3.admin.pools.welcome.title');
    expect(src).toContain('r3.admin.withdrawals.title');
    expect(src).toContain('r3.admin.events.title');
    // restos legacy eliminados
    expect(src).not.toContain('§ 30');
    expect(src).not.toMatch(/\bLIFO\b|\bFIFO\b/);
    expect(src).not.toContain('Topf');
    expect(src).not.toContain('3510');
    expect(src).toContain("<AdminPanelHint text={t('phase10.hints.");
  });
});

describe('C2 — LandDollarsTable consolidado en una única fuente de verdad', () => {
  it('la copia raíz es un re-export limpio de admin/financials/LandDollarsTable', () => {
    const root = read('src/components/admin/LandDollarsTable.jsx');
    expect(root).toMatch(/export\s*\{\s*default\s*\}\s*from\s*'@\/components\/admin\/financials\/LandDollarsTable'/);
    expect(root).not.toContain('const LandDollarsTable =');
  });

  it('existe exactamente una implementación y FinancialsManagement la usa', () => {
    const impls = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== 'tests') walk(p); }
        else if (/\.jsx?$/.test(e.name) && /const LandDollarsTable = \(\) =>/.test(read(path.relative(ROOT, p)))) impls.push(path.relative(ROOT, p).split(path.sep).join('/'));
      }
    };
    walk(path.join(ROOT, 'src'));
    expect(impls).toEqual(['src/components/admin/financials/LandDollarsTable.jsx']);
    expect(read('src/components/admin/FinancialsManagement.jsx')).toContain("@/components/admin/financials/LandDollarsTable");
  });

  it('nadie importa la ruta antigua raíz salvo el propio re-export', () => {
    const files = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== 'tests') walk(p); }
        else if (/\.(jsx?|mjs)$/.test(e.name)) files.push(p);
      }
    };
    walk(path.join(ROOT, 'src'));
    const importers = files.filter((f) => /from\s+'@\/components\/admin\/LandDollarsTable'/.test(read(path.relative(ROOT, f))));
    expect(importers).toEqual([]);
  });
});

describe('C2 — Locales de/es/en/fr: claves nuevas con paridad y sin textos prohibidos', () => {
  const NEW_KEYS = [
    'r3.wallet.history.events.STAGE_A_CASHOUT_REQUESTED',
    'r3.wallet.history.events.DIGITAL_SHOP_PURCHASE',
    'r3.wallet.history.events.OTHER',
    'r3.wallet.toast.min_cashout',
    'r3.wallet.actions.min_cashout',
    'r3.wallet.tax.note',
    'r3.admin.withdrawals.title', 'r3.admin.withdrawals.hint', 'r3.admin.withdrawals.count',
    'r3.admin.withdrawals.total', 'r3.admin.withdrawals.empty', 'r3.admin.withdrawals.min',
    'r3.admin.events.title', 'r3.admin.events.empty',
    'r3.admin.queue.withdrawals',
    'admin.financials.sub',
  ];

  it('las claves nuevas existen como string en los 4 idiomas y sin § ni jerga', () => {
    for (const lang of LANGS) {
      const flat = flatten(readJson(`src/locales/${lang}.json`));
      for (const k of NEW_KEYS) {
        expect(typeof flat[k], `[${lang}] ${k}`).toBe('string');
        expect(JARGON_RE.test(flat[k]), `[${lang}] ${k} contiene término prohibido`).toBe(false);
      }
    }
  });

  it('paridad completa del namespace r3 en de/es/en/fr', () => {
    const base = new Set(Object.keys(flatten(readJson('src/locales/es.json'))).filter((k) => k.startsWith('r3.')));
    for (const lang of ['de', 'en', 'fr']) {
      const keys = new Set(Object.keys(flatten(readJson(`src/locales/${lang}.json`))).filter((k) => k.startsWith('r3.')));
      expect(keys).toEqual(base);
    }
  });

  it('los umbrales se renderizan con variables ({{min}} / {{limit}}), no hardcodeados en los valores', () => {
    for (const lang of LANGS) {
      const j = readJson(`src/locales/${lang}.json`);
      expect(j.r3.wallet.actions.min_cashout).toContain('{{min}}');
      expect(j.r3.wallet.tax.note).toContain('{{limit}}');
      expect(j.r3.admin.withdrawals.hint).toContain('{{min}}');
    }
  });
});
