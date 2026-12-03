/**
 * FASE R5-B — Gate final de frontend: panel del Consejo (GoBD / Libro de
 * Socios / Contabilidad / trámites) + purga de código legacy + verificación
 * de intocables (rutas QR, APP_URL, Sidebar, DashboardSection, candados).
 *
 * Valida contra la migración R5-A (20261201050000) los nombres exactos de
 * los RPCs y sus parámetros p_* en R5BoardGovernanceAdmin.jsx, 0 referencias
 * residuales a impact_credits / ic_ledger / wallet_lifo_deduct / isPremium
 * (y nombres de planes/90 días legacy) en los componentes activos, paridad
 * del namespace admin.r5 en de/es/en/fr y los archivos huérfanos eliminados.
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

// Quita comentarios antes de buscar referencias legacy en el código
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

const walk = (dir, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(jsx?|mjs)$/.test(e.name) && !p.includes(`${path.sep}tests${path.sep}`)) out.push(p);
  }
  return out;
};

// Componentes activos: todo src/components + src/contexts + App.jsx (sin tests)
const ACTIVE = [
  'src/App.jsx',
  ...walk(path.join(ROOT, 'src/components')),
  ...walk(path.join(ROOT, 'src/contexts')),
].map((p) => path.relative(ROOT, p));

const LEGACY_RE = /impact_credits|ic_ledger|wallet_lifo_deduct|isPremium|Explorador|Guardián|Campeón|Paladín|90 días|90 Tage|90 days|90 jours/;

describe('R5-B — AdminDashboard integra el panel del Consejo R5', () => {
  const dash = read('src/components/admin/AdminDashboard.jsx');

  it('registra la sección coop_board_r5 con el componente lazy', () => {
    expect(dash).toContain("lazy(() => import('@/components/admin/R5BoardGovernanceAdmin'))");
    expect(dash).toContain("id: 'coop_board_r5'");
    expect(dash).toContain('R5BoardGovernanceAdmin');
    expect(dash).toContain("t('admin.r5.tab'");
    expect(dash).toMatch(/'coop_board_r5'/); // también en coopSubItems (auto-expand)
  });
});

describe('R5-B — R5BoardGovernanceAdmin: contrato exacto de RPCs R5-A (p_* como en la migración)', () => {
  const panel = read('src/components/admin/R5BoardGovernanceAdmin.jsx');

  it('Libro Oficial de Socios: get_official_member_register con filtro p_status y Exportar CSV', () => {
    expect(panel).toContain("rpc('get_official_member_register'");
    expect(panel).toContain('p_status');
    for (const s of ['PROSPECT', 'ACTIVE_MEMBER', 'NOTICE_GIVEN', 'TERMINATED']) expect(panel).toContain(s);
    expect(panel).toContain('admin.r5.register.export_csv');
    expect(panel).toContain('toCsv');
  });

  it('Archivo inmutable: get_gobd_documents_archive + verify_gobd_document_hash + descarga JSON', () => {
    expect(panel).toContain("rpc('get_gobd_documents_archive'");
    expect(panel).toContain('p_doc_type');
    expect(panel).toContain('p_user_id');
    expect(panel).toContain('p_limit');
    expect(panel).toContain("rpc('verify_gobd_document_hash'");
    expect(panel).toContain('p_doc_id');
    expect(panel).toContain('integrity_ok');
    expect(panel).toContain('admin.r5.gobd.download_json');
  });

  it('Exportación contable: get_accounting_export_snapshot + paquete JSON/CSV', () => {
    expect(panel).toContain("rpc('get_accounting_export_snapshot'");
    expect(panel).toContain('p_from');
    expect(panel).toContain('p_to');
    expect(panel).toContain('fondos_propios');
    expect(panel).toContain('creditos_tramos_abiertos');
    expect(panel).toContain('provisiones_249hgb');
    expect(panel).toContain('resumen_fiscal_anual_256_eur');
    expect(panel).toContain('admin.r5.accounting.download_json');
    expect(panel).toContain('admin.r5.accounting.download_csv');
  });

  it('Trámites del Consejo con guías de impacto (traspaso, baja, liquidación 80 %, aviso 28 días)', () => {
    // los trámites se ejecutan vía el helper runWf('clave', 'rpc_admin_*', { p_* })
    expect(panel).toContain("'admin_transfer_share_credit'");
    expect(panel).toContain('p_from_user_id');
    expect(panel).toContain('p_to_user_id');
    expect(panel).toContain('p_shares_count');
    expect(panel).toContain('p_note');
    expect(panel).toContain("'admin_register_member_termination'");
    expect(panel).toContain('p_notice_date');
    expect(panel).toContain('p_effective_date');
    expect(panel).toContain("'admin_settle_member_termination'");
    expect(panel).toContain("'admin_publish_fgo_notice'");
    expect(panel).toContain('p_title');
    expect(panel).toContain('p_summary');
    expect(panel).toContain('p_effective_at');
    expect(panel).toContain('p_rule_updates');
    expect(panel).toMatch(/supabase\.rpc\(rpcName, params\)/);
    // guías de impacto visibles
    expect(panel).toContain('<AdminPanelHint');
    expect(panel).toContain('admin.r5.wf.transfer.hint');
    expect(panel).toContain('admin.r5.wf.settle.hint');
    expect(panel).toContain('admin.r5.wf.fgo.hint');
    expect(panel).toMatch(/80\s?%/);   // candado de retención mínima del capital
    expect(panel).toMatch(/28 días/);   // preaviso normativo
    expect(panel).toMatch(/mercado secundario/i); // aclaración de que no existe
  });
});

describe('R5-B — Purga de código legacy: 0 referencias residuales en componentes activos', () => {
  it('los componentes activos no referencian impact_credits/ic_ledger/wallet_lifo_deduct/isPremium ni planes/90 días legacy', () => {
    const offenders = [];
    for (const f of ACTIVE) {
      const visible = stripComments(read(f));
      if (LEGACY_RE.test(visible)) offenders.push(f);
    }
    expect(offenders).toEqual([]);
  });

  it('los archivos huérfanos legacy fueron eliminados', () => {
    for (const f of [
      'src/lib/api.js',
      'src/components/ui/RedeemImpactCreditsModal.jsx',
      'src/components/modals/ImpactCreditsHistoryModal.jsx',
      'src/components/admin/PendingImpactCredits.jsx',
      'src/components/admin/financials/ImpactCreditsTable.jsx',
    ]) {
      expect(fs.existsSync(path.join(ROOT, f)), `${f} debe haber sido eliminado`).toBe(false);
    }
  });

  it('los componentes purgados leen del motor FGO (get_p_wallet_summary / get_member_share_summary / purchase_digital_shop_item)', () => {
    expect(read('src/contexts/FinancialContext.jsx')).toContain("rpc('get_p_wallet_summary')");
    expect(read('src/components/sections/WalletSection.jsx')).toContain("rpc('get_p_wallet_summary')");
    expect(read('src/components/sections/WalletSection.jsx')).toContain("rpc('purchase_digital_shop_item'");
    expect(read('src/components/sections/DashboardSection.jsx')).toContain("rpc('get_member_share_summary')");
  });
});

describe('R5-B — Locales: namespace admin.r5 con paridad en de/es/en/fr', () => {
  it('todas las claves admin.r5.* existen como string en los 4 idiomas y hay paridad exacta', () => {
    const keysByLang = {};
    for (const lang of LANGS) {
      const flat = flatten(readJson(`src/locales/${lang}.json`));
      keysByLang[lang] = Object.keys(flat).filter((k) => k.startsWith('admin.r5.'));
      for (const k of keysByLang[lang]) expect(typeof flat[k], `[${lang}] ${k}`).toBe('string');
    }
    const base = new Set(keysByLang.es);
    expect(base.size).toBeGreaterThan(40);
    for (const lang of ['de', 'en', 'fr']) expect(new Set(keysByLang[lang])).toEqual(base);
  });

  it('dashboard.points_balance existe en los 4 idiomas', () => {
    for (const lang of LANGS) {
      expect(typeof flatten(readJson(`src/locales/${lang}.json`))['dashboard.points_balance']).toBe('string');
    }
  });
});

describe('R5-B — Blindaje de scripts/auto-translate.js', () => {
  it('normaliza content string/array-de-bloques y limpia cercas markdown antes de JSON.parse', () => {
    const s = read('scripts/auto-translate.js');
    expect(s).toContain("typeof rawContent === 'string'");
    expect(s).toContain('Array.isArray(rawContent)');
    expect(s).toContain("replace(/```(?:json)?/gi, '')");
    expect(s).toContain('indexOf(\'{\')');
    expect(s).toContain('JSON.parse(');
  });
});

describe('R5-B — Intocables preservados', () => {
  it('rutas QR y APP_URL intactas', () => {
    const app = read('src/App.jsx');
    for (const p of ['path="/$"', 'path="/peter"', 'path="/_"', 'path="/streik"', 'path="/pruef"', 'path="/:code"']) {
      expect(app).toContain(p);
    }
    expect(read('src/utils/phase4Phygital.js')).toContain("'https://www.reforest.al'");
  });

  it('Sidebar con Mi Cartera (/wallet) y Mi Red (/myzel) independientes', () => {
    const sb = read('src/components/Sidebar.jsx');
    expect(sb).toContain("id: 'wallet'");
    expect(sb).toContain("id: 'myzel'");
    expect(sb).toContain('/wallet');
    expect(sb).toContain('/myzel');
  });

  it('DashboardSection: 3 botones rápidos + Mapa Conceptual 2.5D; Dashboard con candados ComingSoonFeatureGate', () => {
    const d = read('src/components/sections/DashboardSection.jsx');
    expect(d).toContain('dashboard.direct.gift');
    expect(d).toContain('dashboard.direct.market');
    expect(d).toContain('dashboard.direct.quests');
    expect(d).toContain('<ConceptRoadmapWidget />');
    expect(read('src/components/Dashboard.jsx')).toContain('ComingSoonFeatureGate');
  });
});
