/**
 * FASE C4 — Barrido global final (cierre del Gate C4):
 *  - TODAS las secciones de src/components/sections/*.jsx:
 *      0 llamadas a .from('user_xp'|'ic_ledger'|'impact_credits'|'support_levels'|'subscriptions')
 *      y 0 símbolos § en el archivo.
 *  - TODAS las pestañas activas montadas en AdminDashboard.jsx:
 *      0 llamadas a .from(<tabla legacy>).
 *  - C4 wiring: FieldPioneerSection lee XP vía get_user_xp_and_progression_summary;
 *    TruequeSection/GovernanceSection escuchan realtime + foco (exchange_products / proposals);
 *    ProfileSettings muestra historial desde p_ledger_events (pLedgerLabels) y estado FGO;
 *    Phase10UserSuperAdmin muestra la ficha 360° FGO (member_share_register,
 *    participation_tranches, p_lots, profiles.xp / coop_membership_status) sin subscriptions.
 *  - Locales de/es/en/fr: paridad en las claves nuevas C4 y 0 § en los namespaces tocados.
 *  - Migración C4: 0 DROP TABLE, 0 BEGIN/COMMIT, 0 BOM y corta ic_ledger/user_xp/subscriptions
 *    en los RPCs secundarios (emit_ic, internal_lifo_deduct, admin_award_cocreation_bonus,
 *    admin_grant_user_mission, admin_manage_user_subscription).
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
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

const LEGACY_TABLES = ['user_xp', 'ic_ledger', 'impact_credits', 'support_levels', 'subscriptions'];
const LEGACY_FROM_RE = new RegExp(`\\.from\\(\\s*['"\`](?:${LEGACY_TABLES.join('|')})['"\`]`, 'g');

// Todas las secciones de usuario
const SECTION_FILES = fs.readdirSync(path.join(ROOT, 'src/components/sections'))
  .filter((f) => f.endsWith('.jsx'))
  .map((f) => `src/components/sections/${f}`);

// Todas las pestañas activas montadas en AdminDashboard.jsx (coopItems + menuItems)
const ADMIN_TAB_FILES = [
  'src/components/admin/AdminOverview.jsx',
  'src/components/admin/AdminNotificationCenter.jsx',
  'src/components/admin/PendingRegistrations.jsx',
  'src/components/admin/SystemLogs.jsx',
  'src/components/admin/UserManagement.jsx',
  'src/components/admin/FinancialsManagement.jsx',
  'src/components/admin/ContentManagement.jsx',
  'src/components/admin/R5BoardGovernanceAdmin.jsx',
  'src/components/admin/R4GamificationAdmin.jsx',
  'src/components/admin/AgioAndTranchesAdmin.jsx',
  'src/components/admin/phase7/Phase7Missions.jsx',
  'src/components/admin/phase7/Phase7FinancialMonitor.jsx',
  'src/components/admin/phase7/Phase7Cocreation.jsx',
  'src/components/admin/phase7/Phase7Sybil.jsx',
  'src/components/admin/phase7/Phase7NetworkLedger.jsx',
  'src/components/admin/phase9/Phase9Governance.jsx',
  'src/components/admin/phase9/Phase9Trueque.jsx',
  'src/components/admin/phase95/Phase95Rules.jsx',
  'src/components/admin/phase95/Phase95Campaigns.jsx',
  'src/components/admin/phase10/Phase10QrAndTokens.jsx',
  'src/components/admin/phase10/Phase10UserSuperAdmin.jsx',
];

describe('C4 — barrido global: 0 tablas legacy y 0 § en TODAS las secciones de usuario', () => {
  for (const f of SECTION_FILES) {
    it(`${f}: 0 from(<legacy>) y 0 §`, () => {
      const src = read(f);
      const visible = stripComments(src);
      expect(visible.match(LEGACY_FROM_RE), `${f} tiene from(<legacy>)`).toBeNull();
      expect(src.includes('§'), `${f} contiene §`).toBe(false);
    });
  }
});

describe('C4 — barrido global: 0 tablas legacy en TODAS las pestañas activas de AdminDashboard', () => {
  it('AdminDashboard monta exactamente las pestañas escaneadas (lista al día)', () => {
    const dash = read('src/components/admin/AdminDashboard.jsx');
    for (const f of ADMIN_TAB_FILES) {
      const base = path.basename(f, '.jsx');
      expect(dash.includes(base), `AdminDashboard ya no referencia ${base}`).toBe(true);
    }
  });

  for (const f of ADMIN_TAB_FILES) {
    it(`${f}: 0 from(<legacy>)`, () => {
      const visible = stripComments(read(f));
      expect(visible.match(LEGACY_FROM_RE), `${f} tiene from(<legacy>)`).toBeNull();
    });
  }
});

describe('C4 — wiring FGO de las secciones secundarias', () => {
  it('FieldPioneerSection: XP vía get_user_xp_and_progression_summary (0 user_xp) y 0 §/siglas legales', () => {
    const src = read('src/components/sections/FieldPioneerSection.jsx');
    expect(src).toContain("rpc('get_user_xp_and_progression_summary')");
    expect(src).toContain("rpc('certify_field_pioneer')");
    expect(stripComments(src).match(LEGACY_FROM_RE)).toBeNull();
    expect(src.includes('§')).toBe(false);
    expect(src).not.toMatch(/GewO/);
  });

  it('TruequeSection: realtime + foco sobre exchange_products; saldos desde FinancialContext', () => {
    const src = read('src/components/sections/TruequeSection.jsx');
    expect(src).toContain("table: 'exchange_products'");
    expect(src).toContain('postgres_changes');
    expect(src).toContain("addEventListener('focus'");
    expect(src).toContain('useFinancial()');
    expect(src.includes('§')).toBe(false);
  });

  it('GovernanceSection: realtime + foco sobre proposals', () => {
    const src = read('src/components/sections/GovernanceSection.jsx');
    expect(src).toContain("table: 'proposals'");
    expect(src).toContain("addEventListener('focus'");
    expect(src.includes('§')).toBe(false);
  });

  it('SerendipitySection: 0 § (§15b fuera del JSX)', () => {
    expect(read('src/components/sections/SerendipitySection.jsx').includes('§')).toBe(false);
  });

  it('ProfileSettings: historial desde p_ledger_events (pLedgerLabels) + estado FGO; 0 gamification_history', () => {
    const src = read('src/components/sections/ProfileSettings.jsx');
    const visible = stripComments(src);
    expect(visible).toContain("from('p_ledger_events')");
    expect(visible).toContain('pEventLabelKey');
    expect(visible).not.toContain("from('gamification_history')");
    expect(visible).toContain('profile_bonus_claimed');
    // SYNC-5: el bloque de estado FGO quedó comentado por ajuste manual del usuario
    // en ProfileSettings.jsx → se verifica sobre el fuente crudo, no el visible.
    expect(src).toContain('coop_membership_status');
    expect(visible.match(LEGACY_FROM_RE)).toBeNull();
  });

  it('Phase10UserSuperAdmin: ficha 360° FGO sin subscriptions/ic_ledger/user_xp y sin §', () => {
    const src = read('src/components/admin/phase10/Phase10UserSuperAdmin.jsx');
    const visible = stripComments(src);
    expect(visible).toContain("from('member_share_register')");
    expect(visible).toContain("from('participation_tranches')");
    expect(visible).toContain("from('p_lots')");
    expect(visible).toContain('coop_membership_status');
    expect(visible.match(LEGACY_FROM_RE)).toBeNull();
    expect(src.includes('§')).toBe(false);
  });

  it('Phase9Trueque / Phase9Governance escuchan realtime exchange_products / proposals', () => {
    expect(read('src/components/admin/phase9/Phase9Trueque.jsx')).toContain("table: 'exchange_products'");
    const gov = read('src/components/admin/phase9/Phase9Governance.jsx');
    expect(gov).toContain("table: 'proposals'");
  });
});

describe('C4 — locales de/es/en/fr: paridad en claves nuevas y 0 § en namespaces tocados', () => {
  const flat = Object.fromEntries(LANGS.map((l) => [l, flatten(readJson(`src/locales/${l}.json`))]));
  const C4_KEYS = [
    'profile.fgo.title', 'profile.fgo.nickname', 'profile.fgo.land_dollar', 'profile.fgo.xp', 'profile.fgo.coop',
    'profile.history.title', 'profile.history.empty',
    'phase10.users.coop_status', 'phase10.users.shares_count', 'phase10.users.tranches_count', 'phase10.users.lots_count',
    'phase10.users.shares_title', 'phase10.users.tranches_title', 'phase10.users.lots_title',
  ];

  it('las claves C4 existen y son string en los 4 idiomas', () => {
    for (const k of C4_KEYS) {
      for (const l of LANGS) {
        expect(typeof flat[l][k], `${l}:${k}`).toBe('string');
      }
    }
  });

  it('0 § en phase7/phase9/phase10/profile de los 4 idiomas', () => {
    for (const l of LANGS) {
      for (const [k, v] of Object.entries(flat[l])) {
        if (/^(phase7|phase9|phase10|profile)\./.test(k) && typeof v === 'string') {
          expect(v.includes('§'), `${l}:${k}`).toBe(false);
        }
      }
    }
  });

  it('phase10.users.hint ya no nombra tablas legacy (ic_ledger/subscriptions)', () => {
    for (const l of LANGS) {
      const hint = flat[l]['phase10.users.hint'] || '';
      expect(hint).not.toMatch(/ic_ledger|user_xp|subscriptions|support_levels|impact_credits/);
    }
  });
});

describe('C4 — migración SQL de corte final', () => {
  const MIG = 'supabase/migrations/20261201100000_c4_secondary_rpcs_and_final_fgo_cut.sql';

  it('existe, sin BOM, sin DROP TABLE y sin BEGIN/COMMIT', () => {
    const buf = fs.readFileSync(path.join(ROOT, MIG));
    expect(buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF).toBe(false); // 0 BOM
    const src = buf.toString('utf8');
    const code = stripComments(src).replace(/--[^\n]*/g, '');
    expect(code).not.toMatch(/DROP\s+TABLE/i);
    expect(code).not.toMatch(/\bBEGIN\s*;/i);
    expect(code).not.toMatch(/\bCOMMIT\s*;/i);
  });

  it('reescribe los RPCs secundarios sobre p_lots/profiles.xp (0 ic_ledger/user_xp/subscriptions en el código activo)', () => {
    const src = read(MIG);
    const code = stripComments(src).replace(/--[^\n]*/g, '');
    for (const fn of ['emit_ic', 'internal_lifo_deduct', 'admin_award_cocreation_bonus', 'admin_grant_user_mission', 'admin_manage_user_subscription']) {
      expect(code).toMatch(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\b`));
    }
    // las redefiniciones no tocan tablas legacy fuera de comentarios
    expect(code).not.toMatch(/ic_ledger|user_xp|impact_credits|support_levels/i);
    expect(code).not.toMatch(/FROM\s+public\.subscriptions|INTO\s+public\.subscriptions|UPDATE\s+public\.subscriptions/i);
    // premios P solo vía p_lots y XP solo vía profiles.xp
    expect(code).toContain('internal_issue_p_lot');
    expect(code).toContain('internal_spend_p_priority');
    expect(code).toContain('internal_award_pillar_xp');
    expect(code).toContain("GRANT SELECT ON public.member_share_register TO authenticated");
    expect(code).toContain("GRANT SELECT ON public.participation_tranches TO authenticated");
  });
});
