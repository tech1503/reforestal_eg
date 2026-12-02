/**
 * FASE R4-B — Contrato de frontend: micelio P2P simétrico, Indicator de
 * Permeabilidad, Unlock-Slots 1–4, multiplicador XP aditivo y Tienda Digital,
 * + panel admin de Nodos de Desbloqueo y Catálogo de Tienda.
 *
 * Valida contra la migración R4-A (20261201040000) los nombres de RPC y los
 * parámetros p_* exactos en los componentes tocados, la lectura viva vía
 * useSystemConfig()/ui_feature_flags, la paridad del namespace r4 en
 * de/es/en/fr sin términos prohibidos, y los intocables (rutas QR, APP_URL,
 * Sidebar, DashboardSection, candados «Próximamente»).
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
const BLOCK_RE = /§|\bAbs\.\s|\bGenG\b|\bBGB\b|\bEStG\b|\bKStG\b|\bUWG\b|\bVermAnlG\b|\bSKR\s?04\b|\bGoBD\b|\bUNMATURED\b|\bSTAGE_[AB]\b|\bWeg [ABX]\b|\bLIFO\b|\bFIFO\b|invertir|inversi|investieren|investment|geldanlage|rendite|plantar árboles|plántulas|plantones|bäume pflanzen|renaturalizaci|protecci[oó]n de la naturaleza|protecci[oó]n de la selva|selva virgen|regenerar el bosque|moneda de impacto|donaci[oó]n|expropiaci|banco central|hacer el bien|forestfinance|generation forest|miller forest|wir machen wald|slow finance|árbol a la vez|startnext/i;

// Quita comentarios de línea y de bloque antes de buscar jerga en el código visible
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

describe('R4-B — Mi Red (ReferralSection): micelio P2P simétrico + permeabilidad', () => {
  const src = read('src/components/sections/ReferralSection.jsx');

  it('mantiene los intocables de sección y lee flags en vivo desde useSystemConfig', () => {
    expect(src).toContain("import SectionIntro from '@/components/sections/SectionIntro'");
    expect(src).toContain('<SectionIntro id="myzel"');
    expect(src).toContain('useSystemConfig()');
    expect(src).toContain("ruleJson(config, 'ui_feature_flags'");
    expect(src).toContain('fgo_symmetric_myzel_enabled');
  });

  it('usa los RPCs R4-A con parámetros p_* exactos y lee mycelium_edges', () => {
    expect(src).toContain("rpc('get_myzel_permeability'");
    expect(src).toContain('p_user_id');
    expect(src).toContain("rpc('get_max_degree1_contacts'");
    expect(src).toContain("rpc('request_peer_connection'");
    expect(src).toContain('p_target_user_id');
    expect(src).toContain("rpc('respond_peer_connection'");
    expect(src).toContain('p_edge_id');
    expect(src).toContain('p_accept');
    expect(src).toContain("rpc('refresh_myzel_activity'");
    expect(src).toContain('p_mission_code');
    expect(src).toContain("from('mycelium_edges')");
  });

  it('muestra red horizontal sin etiquetas de jerarquía y contador aliados vs. tope', () => {
    expect(src).toContain('r4.myzel.p2p_title');
    expect(src).toContain('r4.myzel.p2p_sub');
    expect(src).toContain('r4.myzel.stat_allies');
    expect(src).toContain('r4.myzel.stat_limit');
    expect(src).toContain('r4.myzel.stat_perm');
    expect(src).toContain('r4.myzel.perm_refresh');
    // el bloque P2P no usa etiquetas de grados/jerarquía del grafo antiguo
    const p2pBlock = src.slice(src.indexOf('r4-p2p'), src.indexOf('Fase 4'));
    expect(p2pBlock).not.toMatch(/grado|grade/i);
  });
});

describe('R4-B — QuestsSection: multiplicador XP aditivo + Unlock-Slots 1–4', () => {
  const src = read('src/components/sections/QuestsSection.jsx');

  it('lee el multiplicador en vivo con get_effective_xp_multiplier y aclara «solo XP, nunca Puntos»', () => {
    expect(src).toContain('useSystemConfig()');
    expect(src).toContain('fgo_unlock_slots_enabled');
    expect(src).toContain("rpc('get_effective_xp_multiplier'");
    expect(src).toContain('p_user_id');
    expect(src).toContain('r4.xp.formula');
    expect(src).toContain('r4.xp.only_xp');
    expect(src).toContain('r4.xp.paused');
    expect(src).toMatch(/m_stufe/);
    expect(src).toMatch(/b_synergie/);
    expect(src).toMatch(/b_shop/);
    expect(src).toMatch(/f_cap/);
    expect(src).toMatch(/allowed_slots/);
    expect(src).toMatch(/in_default/);
  });

  it('panel de slots con start/abandon/claim y progreso dual (misiones + temporizador)', () => {
    expect(src).toContain("rpc('start_unlock_slot'");
    expect(src).toContain('p_slot_index');
    expect(src).toContain('p_node_id');
    expect(src).toContain("rpc('abandon_unlock_slot'");
    expect(src).toContain("rpc('claim_unlock_slot'");
    expect(src).toContain("from('user_unlock_slots')");
    expect(src).toContain("from('unlock_nodes_catalog')");
    expect(src).toContain("from('user_completed_unlocks')");
    expect(src).toContain('maturing_ends_at');
    expect(src).toContain('tasks_done');
    expect(src).toContain('r4.slots.bestand');
    expect(src).toContain('r4.slots.timer');
    expect(src).toContain('r4.slots.dual');
  });
});

describe('R4-B — WalletSection: Tienda Digital de Puntos', () => {
  const src = read('src/components/sections/WalletSection.jsx');

  it('mantiene intocables de sección y flag de tienda en vivo', () => {
    expect(src).toContain("<SectionIntro id=\"wallet\"");
    expect(src).toContain('useSystemConfig()');
    expect(src).toContain("ruleJson(config, 'ui_feature_flags'");
    expect(src).toContain('fgo_digital_shop_enabled');
  });

  it('catálogo activo de digital_shop_catalog y compra vía purchase_digital_shop_item (p_* exactos)', () => {
    expect(src).toContain("from('digital_shop_catalog')");
    expect(src).toContain("rpc('purchase_digital_shop_item'");
    expect(src).toContain('p_item_id');
    expect(src).toContain('p_target_slot_index');
    expect(src).toContain('p_target_mission_id');
    expect(src).toContain('r4.shop.sub'); // cobro: primero los puntos recientes en maduración
    expect(src).toContain('r4.shop.kind_xp');
    expect(src).toContain('r4.shop.kind_slot');
    expect(src).toContain('r4.shop.kind_mission');
    expect(src).toContain('r4.shop.kind_cosmetic');
    expect(src).toContain('r4.shop.accel_pct');
    expect(src).toContain('r4.shop.accel_hours');
  });
});

describe('R4-B — Admin: editor de Nodos de Desbloqueo y Catálogo de Tienda Digital', () => {
  const dash = read('src/components/admin/AdminDashboard.jsx');
  const panel = read('src/components/admin/R4GamificationAdmin.jsx');

  it('AdminDashboard integra la sección cooperativa coop_r4 con el componente lazy', () => {
    expect(dash).toContain("lazy(() => import('@/components/admin/R4GamificationAdmin'))");
    expect(dash).toContain("id: 'coop_r4'");
    expect(dash).toContain("'coop_r4'");
    expect(dash).toContain("t('r4.admin.tab'");
  });

  it('el panel admin usa admin_upsert_unlock_node y admin_upsert_digital_shop_item con p_* exactos', () => {
    expect(panel).toContain("rpc('admin_upsert_unlock_node'");
    expect(panel).toContain('p_code');
    expect(panel).toContain('p_xp_reward');
    expect(panel).toContain('p_min_level');
    expect(panel).toContain('p_duration_hours');
    expect(panel).toContain('p_is_active');
    expect(panel).toContain("rpc('admin_upsert_digital_shop_item'");
    expect(panel).toContain('p_sku');
    expect(panel).toContain('p_kind');
    expect(panel).toContain('p_price_micro_p');
    expect(panel).toContain('p_boost_add');
    expect(panel).toContain('p_effect_json');
    expect(panel).toContain("from('unlock_nodes_catalog')");
    expect(panel).toContain("from('digital_shop_catalog')");
    // explicaciones de impacto en cada control
    expect(panel).toContain('r4.admin.impact_node');
    expect(panel).toContain('r4.admin.impact_shop');
    expect(panel).toContain('r4.admin.f_xp_hint');
    expect(panel).toContain('r4.admin.f_price_hint');
    expect(panel).toContain('r4.admin.f_boost_hint');
    expect(panel).toContain('r4.admin.f_duration_hint');
    expect(panel).toContain('r4.admin.f_effect_hint');
  });
});

describe('R4-B — Locales: namespace r4 en los 4 idiomas, sin términos prohibidos', () => {
  const r4Keys = {};
  for (const lang of LANGS) {
    const flat = flatten(readJson(`src/locales/${lang}.json`));
    r4Keys[lang] = Object.keys(flat).filter((k) => k.startsWith('r4.'));
    for (const k of r4Keys[lang]) {
      expect(typeof flat[k], `[${lang}] ${k} debe ser string`).toBe('string');
      expect(BLOCK_RE.test(flat[k]), `[${lang}] ${k} contiene término prohibido`).toBe(false);
    }
  }
  it('paridad completa del namespace r4 en de/es/en/fr', () => {
    const base = new Set(r4Keys.es);
    for (const lang of ['de', 'en', 'fr']) {
      expect(new Set(r4Keys[lang])).toEqual(base);
    }
    expect(base.size).toBeGreaterThan(80);
  });
});

// En el código fuente solo cuentan las citas legales y la jerga que podría
// filtrarse a un string visible (los literales de estado de BD no son texto UI)
const SRC_BLOCK_RE = /§|\bAbs\.\s|\bGenG\b|\bBGB\b|\bEStG\b|\bKStG\b|\bUWG\b|\bVermAnlG\b|\bSKR\s?04\b|\bGoBD\b|\bLIFO\b|\bFIFO\b|\bWeg [ABX]\b|startnext/i;

describe('R4-B — Los componentes tocados no usan jerga interna ni citas legales en texto visible', () => {
  it('ReferralSection / QuestsSection / WalletSection / R4GamificationAdmin limpios', () => {
    for (const f of [
      'src/components/sections/ReferralSection.jsx',
      'src/components/sections/QuestsSection.jsx',
      'src/components/sections/WalletSection.jsx',
      'src/components/admin/R4GamificationAdmin.jsx',
    ]) {
      const visible = stripComments(read(f));
      expect(SRC_BLOCK_RE.test(visible), `${f} contiene término prohibido en código visible`).toBe(false);
    }
  });
});

describe('R4-B — Intocables preservados', () => {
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

  it('DashboardSection conserva 3 botones rápidos, Mapa Conceptual 2.5D y candados ComingSoonFeatureGate', () => {
    const d = read('src/components/sections/DashboardSection.jsx');
    expect(d).toContain('dashboard.direct.gift');
    expect(d).toContain('dashboard.direct.market');
    expect(d).toContain('dashboard.direct.quests');
    expect(d).toContain('<ConceptRoadmapWidget />');
    const dash = read('src/components/Dashboard.jsx');
    expect(dash).toContain('ComingSoonFeatureGate');
  });
});
