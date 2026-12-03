/**
 * FASE R3-B — Contrato de frontend de la cartera de 4 estados, las dos cajas
 * admin y el aporte comunitario de bienvenida.
 *
 * Valida: WalletSection conectado a get_p_wallet_summary + get_member_share_summary
 * con los parámetros p_* exactos de la migración R3-A; historial p_ledger_events;
 * indicador anual 256,00 €; MyzelGiftPanel → contribute_p_weg_x sin destinatario;
 * monitor admin de las dos cajas; paridad del namespace r3 en de/es/en/fr sin
 * términos prohibidos; intocables (rutas QR, APP_URL, Sidebar, SectionIntro).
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
const BLOCK_RE = /§|\bAbs\.\s|\bGenG\b|\bBGB\b|\bEStG\b|\bKStG\b|\bUWG\b|\bVermAnlG\b|\bSKR\s?04\b|\bGoBD\b|\bUNMATURED\b|\bSTAGE_[AB]\b|\bWeg [ABX]\b|\bLIFO\b|\bFIFO\b|invertir|inversi|investieren|investment|geldanlage|rendite|plantar árboles|plántulas|plantones|bäume pflanzen|renaturalizaci|protecci[oó]n de la naturaleza|protecci[oó]n de la selva|selva virgen|regenerar el bosque|moneda de impacto|donaci[oó]n|expropiaci|banco central|hacer el bien|forestfinance|generation forest|miller forest|wir machen wald|slow finance|árbol a la vez/i;

describe('R3-B — WalletSection: cartera de 4 estados conectada al backend R3-A', () => {
  const src = read('src/components/sections/WalletSection.jsx');

  it('mantiene los intocables de sección (SectionIntro id=wallet y useSystemConfig)', () => {
    expect(src).toContain("import SectionIntro from '@/components/sections/SectionIntro'");
    expect(src).toContain('<SectionIntro id="wallet"');
    expect(src).toContain('useSystemConfig()');
  });

  it('lee en vivo get_p_wallet_summary y get_member_share_summary', () => {
    expect(src).toContain("rpc('get_p_wallet_summary')");
    expect(src).toContain("rpc('get_member_share_summary')");
  });

  it('historial desde p_ledger_events y estados del resumen (4 tarjetas)', () => {
    expect(src).toContain("from('p_ledger_events')");
    expect(src).toContain('unmatured_micro_p');
    expect(src).toContain('matured_stage_a_micro_p');
    expect(src).toContain('parked_weg_b_micro_p');
    expect(src).toContain('matured_stage_b_micro_p');
    for (const k of ['r3.wallet.soil.title', 'r3.wallet.maturing.title', 'r3.wallet.mature.title', 'r3.wallet.permanent.title']) {
      expect(src).toContain(k);
    }
  });

  it('indicador informativo anual de beneficios (256,00 €)', () => {
    expect(src).toContain('tax_info_22_nr_3_estg');
    expect(src).toContain('r3.wallet.tax.title');
    expect(src).toContain('256,00 €');
  });

  it('acciones con los parámetros p_* exactos de la migración R3-A', () => {
    expect(src).toContain("rpc('park_p_weg_b'");
    expect(src).toContain('p_micro_p');
    expect(src).toContain("rpc('unpark_p_weg_b'");
    expect(src).toContain("rpc('convert_weg_b_to_shares'");
    expect(src).toContain('p_declaration_accepted: true');
    expect(src).toContain("rpc('amortize_tranche_weg_a'");
    expect(src).toContain('p_tranche_id');
    expect(src).toContain("rpc('toggle_auto_weg_a'");
    expect(src).toContain('p_enabled');
    expect(src).toContain("rpc('request_stage_a_cashout'");
    expect(src).toContain('p_iban_last4');
    expect(src).toContain('25,00 €'); // mínimo de retiro SEPA
  });

  it('no usa jerga interna ni citas legales en textos visibles del componente', () => {
    const sinComentarios = src.replace(/\/\/[^\n]*/g, '');
    expect(sinComentarios).not.toMatch(/§|\bGenG\b|\bLIFO\b|\bFIFO\b|\bWeg [ABX]\b/);
  });
});

describe('R3-B/C3 — MyzelGiftPanel: aporte comunitario de bienvenida (sin destinatario)', () => {
  const src = read('src/components/sections/MyzelGiftPanel.jsx');

  it('conecta SOLO contribute_p_to_welcome_pool con p_micro_p (C3: sin destinatario, 0 P, solo XP)', () => {
    expect(src).toContain("rpc('contribute_p_to_welcome_pool'");
    expect(src).not.toContain("rpc('contribute_p_weg_x'");
    expect(src).not.toContain('generate_points_gift_link');
    expect(src).toContain('p_micro_p');
    expect(src).not.toMatch(/p_recipient|p_destinatario|p_to_user/);
    expect(src).toContain('c3.gift.welcome_title');
    expect(src).toContain('256,00');
  });
});

describe('R3-B — Admin: monitor de las Dos Cajas separadas', () => {
  const src = read('src/components/admin/phase7/Phase7FinancialMonitor.jsx');

  it('muestra Caja Interna Comunitaria y Caja de Bienvenida Comunitaria con guías de impacto', () => {
    expect(src).toContain("rpc('get_p_wallet_summary')");
    expect(src).toContain('community_pool_micro_p'); // community_pool_ledger (en Micro-P)
    expect(src).toContain('welcome_sponsorship_pool_eur'); // welcome_sponsorship_pool (en EUR)
    expect(src).toContain('r3.admin.pools.internal.title');
    expect(src).toContain('r3.admin.pools.welcome.title');
    expect(src).toContain('r3.admin.pools.internal.guide');
    expect(src).toContain('r3.admin.pools.welcome.guide');
    expect(src).toContain('25,00 €');
    // candado contra el 1.er aporte en la caja interna
    expect(src).toContain('r3.admin.pools.internal.hint');
  });

  it('conserva AdminPanelHint (contrato Fase 10)', () => {
    expect(src).toContain("<AdminPanelHint text={t('phase10.hints.");
  });
});

describe('R3-B — Locales: namespace r3 en los 4 idiomas, sin términos prohibidos', () => {
  const r3Keys = {};
  for (const lang of LANGS) {
    const flat = flatten(readJson(`src/locales/${lang}.json`));
    r3Keys[lang] = Object.keys(flat).filter((k) => k.startsWith('r3.'));
    for (const k of r3Keys[lang]) {
      expect(typeof flat[k]).toBe('string');
      expect(BLOCK_RE.test(flat[k]), `[${lang}] ${k} contiene término prohibido`).toBe(false);
    }
  }
  it('paridad completa del namespace r3 en de/es/en/fr', () => {
    const base = new Set(r3Keys.es);
    for (const lang of ['de', 'en', 'fr']) {
      expect(new Set(r3Keys[lang])).toEqual(base);
    }
    expect(base.size).toBeGreaterThan(30);
  });

  it('el subárbol legacy phase6.wallet ya no existe en ningún idioma', () => {
    for (const lang of LANGS) {
      const flat = flatten(readJson(`src/locales/${lang}.json`));
      expect(Object.keys(flat).some((k) => k.startsWith('phase6.wallet.'))).toBe(false);
    }
  });
});

describe('R3-B — Intocables preservados', () => {
  it('rutas QR y APP_URL intactas', () => {
    const app = read('src/App.jsx');
    for (const p of ['path="/$"', 'path="/peter"', 'path="/_"', 'path="/streik"', 'path="/pruef"', 'path="/:code"']) {
      expect(app).toContain(p);
    }
    expect(read('src/utils/phase4Phygital.js')).toContain("'https://www.reforest.al'");
  });

  it('Sidebar con entradas independientes Mi Cartera y Mi Red', () => {
    const sb = read('src/components/Sidebar.jsx');
    expect(sb).toContain("id: 'wallet'");
    expect(sb).toContain("id: 'myzel'");
    expect(sb).toContain('/wallet');
    expect(sb).toContain('/myzel');
  });

  it('DashboardSection conserva 3 botones rápidos y el Mapa Conceptual 2.5D', () => {
    const d = read('src/components/sections/DashboardSection.jsx');
    expect(d).toContain('dashboard.direct.gift');
    expect(d).toContain('dashboard.direct.market');
    expect(d).toContain('dashboard.direct.quests');
    expect(d).toContain('<ConceptRoadmapWidget />');
  });

  it('docs/BRAND_SEO_I18N_RULES.md existe y el pipeline lo referencia', () => {
    const doc = read('docs/BRAND_SEO_I18N_RULES.md');
    expect(doc).toContain('BRAND_SEO_I18N_RULES');
    expect(doc).toContain('terra utopia');
    expect(doc).toContain('Punkte');
    expect(read('scripts/auto-translate.js')).toContain('BRAND_SEO_I18N_RULES.md');
    expect(read('scripts/auto-translate.js')).toContain('.i18n-hashes.json');
    expect(read('tools/audit-i18n.mjs')).toContain('BRAND_SEO_I18N_RULES');
  });
});
