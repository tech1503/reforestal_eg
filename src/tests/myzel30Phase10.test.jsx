/**
 * FASE 10 — Tests de contrato: consolidación P0, dominio www.reforest.al,
 * páginas QR raíz, candados «Próximamente», renombrado Sorteos Comunitarios
 * y control total admin (migración 20261124120000 + 20261124121000).
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_URL, appUrlFor, shortLinkFor } from '@/utils/phase4Phygital';
import { uiFeatureFlags, DEFAULT_UI_FLAGS, FALLBACK_CONFIG } from '@/utils/phase95SystemConfig';
import { asQrUrl } from '@/utils/phase8StripeWallet';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const readJson = (rel) => JSON.parse(read(rel));
const LANGS = ['de', 'es', 'en', 'fr'];

const MIG = 'supabase/migrations/20261124120000_phase10_prod_consolidation_and_full_admin.sql';
const MIG_FIX = 'supabase/migrations/20261124121000_phase10_fix_resolve_qr_code_escapes.sql';

describe('Fase 10 — Migración 20261124120000 (idempotente, no destructiva)', () => {
  const mig = read(MIG);

  it('existe, sin BOM, sin BEGIN/COMMIT y sin DROP TABLE (fuera de comentarios)', () => {
    const buf = fs.readFileSync(path.join(ROOT, MIG));
    expect(buf[0]).not.toBe(0xEF);
    expect(mig).not.toMatch(/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/m);
    const sinComentarios = mig.replace(/--[^\n]*/g, '');
    expect(sinComentarios).not.toMatch(/DROP\s+TABLE/i);
  });

  it('consolida las 6 funciones P0 con CREATE OR REPLACE + SECURITY DEFINER + search_path', () => {
    for (const fn of ['is_admin_safe()', 'is_username_available(', 'set_google_nickname(',
      'myzel_network(', 'create_notification(', 'increment_link_visits(']) {
      expect(mig).toContain(`CREATE OR REPLACE FUNCTION public.${fn}`);
    }
    const bodies = mig.split('CREATE OR REPLACE FUNCTION').slice(1);
    for (const b of bodies) expect(b).toContain('SECURITY DEFINER');
    expect(mig).toContain('SET search_path = public');
  });

  it('endurece ACLs: log_admin_action solo service_role y purchase_trueque_item sin anon', () => {
    expect(mig).toContain('REVOKE ALL ON FUNCTION public.log_admin_action(text, text, text, jsonb) FROM PUBLIC, anon, authenticated');
    expect(mig).toContain('GRANT EXECUTE ON FUNCTION public.log_admin_action(text, text, text, jsonb) TO service_role');
    expect(mig).toContain('REVOKE ALL ON FUNCTION public.purchase_trueque_item(uuid, int) FROM PUBLIC, anon');
    expect(mig).toContain('GRANT EXECUTE ON FUNCTION public.purchase_trueque_item(uuid, int) TO authenticated, service_role');
  });

  it('resolve_qr_code limpia prefijos www.reforest.al / rfr.st y compara por igualdad exacta (sin LIKE en slugs)', () => {
    expect(mig).toContain("regexp_replace(v_code, '^(reforest\\.al|rfr\\.st)/', '')");
    expect(mig).toContain('lower(btrim(c.campaign_slug)) = lower(btrim(v_code))');
    const idx = mig.indexOf('CREATE OR REPLACE FUNCTION public.resolve_qr_code');
    const body = mig.slice(idx, mig.indexOf('GRANT EXECUTE ON FUNCTION public.resolve_qr_code'));
    expect(body).not.toMatch(/campaign_slug\s+(ILIKE|LIKE)/i);
  });

  it('siembra campañas $, _, peter, streik, pruef y la regla ui_feature_flags (ON CONFLICT DO NOTHING)', () => {
    for (const slug of ["'$'", "'_'", "'peter'", "'streik'", "'pruef'"]) {
      expect(mig.includes(`VALUES (${slug}`) || mig.includes(`SELECT ${slug}`)).toBe(true);
    }
    expect(mig).toContain("'ui_feature_flags'");
    expect(mig).toContain('"sorteos_comunitarios": false');
    expect(mig).toContain('"trueque_physical_shipping": false');
    expect(mig).toContain('ON CONFLICT (rule_key) DO NOTHING');
  });

  it('añade profiles.is_suspended protegida en check_profile_escalation y limpia datos basura sin DROP', () => {
    expect(mig).toContain('ADD COLUMN IF NOT EXISTS is_suspended BOOLEAN NOT NULL DEFAULT FALSE');
    expect(mig).toContain('is_suspended is server-only');
    expect(mig).toContain("SET is_active = false\nWHERE name = 'Soon'");
    expect(mig).toContain("SET status = 'inactive'");
    expect(mig).toContain("SET name = 'Edición Embajador · Paquete Certificado Nivel 3'");
  });

  it('define los 6 RPCs admin de Fase 10 con require_admin + admin_config_audit_log', () => {
    for (const fn of ['admin_toggle_campaign_event(', 'admin_manage_short_token(',
      'admin_set_user_status(', 'admin_grant_user_gift(', 'admin_grant_user_mission(', 'admin_manage_user_subscription(']) {
      expect(mig).toContain(`CREATE OR REPLACE FUNCTION public.${fn}`);
    }
    const adminRpcs = mig.split('CREATE OR REPLACE FUNCTION').slice(1)
      .filter((b) => / public\.admin_(toggle_campaign_event|manage_short_token|set_user_status|grant_user_gift|grant_user_mission|manage_user_subscription)\(/.test(b.slice(0, 120)));
    expect(adminRpcs.length).toBe(6);
    for (const b of adminRpcs) {
      expect(b).toContain('SECURITY DEFINER');
      expect(b).toContain('PERFORM public.require_admin();');
      expect(b).toContain('admin_config_audit_log');
    }
    // acciones soportadas
    expect(mig).toContain("'SUSPEND', 'ENABLE', 'SOFT_DELETE'");
    expect(mig).toContain("'POINTS_SELF_REBATE', 'POINTS_NETWORK_BOUNTY', 'LAND_DOLLAR_CREDITS', 'RESERVED_DM2'");
    expect(mig).toContain("'UNLOCK', 'COMPLETE_AND_REWARD'");
    expect(mig).toContain("'ACTIVATE', 'DEACTIVATE'");
    expect(mig).toContain("'explorador', 'guardian', 'campeon', 'paladin'");
  });

  it('la migración de reparación 20261124121000 re-crea resolve_qr_code con escapes simples', () => {
    const fix = read(MIG_FIX);
    expect(fix).toContain('CREATE OR REPLACE FUNCTION public.resolve_qr_code(p_code text)');
    expect(fix).toContain("'^(reforest\\.al|rfr\\.st)/'");
    expect(fix).not.toContain('\\\\.');
  });
});

describe('Fase 10 — Dominio oficial www.reforest.al en el frontend', () => {
  it('APP_URL usa VITE_APP_URL con fallback https://www.reforest.al (fuente del fallback en el código)', () => {
    expect(APP_URL).toMatch(/^https?:\/\//);
    expect(APP_URL.endsWith('/')).toBe(false);
    expect(appUrlFor('$')).toBe(`${APP_URL}/$`);
    expect(shortLinkFor('ada')).toBe(`${APP_URL}/ada`);
    const src = read('src/utils/phase4Phygital.js');
    expect(src).toContain("'https://www.reforest.al'");
    expect(src).toContain('VITE_APP_URL');
  });

  it('los pases de wallet aceptan URL absoluta (www.reforest.al) sin duplicar https://', () => {
    expect(asQrUrl('https://www.reforest.al/ada')).toBe('https://www.reforest.al/ada');
    expect(asQrUrl('rfr.st/ada')).toBe('https://rfr.st/ada'); // compat hacia atrás
  });

  it('ningún componente visible (pages/components, salvo tests) menciona rfr.st', () => {
    const files = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(jsx?|mjs)$/.test(e.name) && !p.includes(`${path.sep}tests${path.sep}`)) files.push(p);
      }
    };
    walk(path.join(ROOT, 'src/pages'));
    walk(path.join(ROOT, 'src/components'));
    walk(path.join(ROOT, 'src/services'));
    walk(path.join(ROOT, 'src/utils'));
    const offenders = files.filter((f) => /rfr\.st/.test(fs.readFileSync(f, 'utf8')))
      .map((f) => path.relative(ROOT, f));
    expect(offenders).toEqual([]);
  });

  it('la Edge Function generate-wallet-pass usa www.reforest.al (APP_URL)', () => {
    const fn = read('supabase/functions/generate-wallet-pass/index.ts');
    expect(fn).toContain("'https://www.reforest.al'");
    expect(fn).toContain('const link = `${APP_URL}/${nickname}`;');
    expect(fn).not.toContain("`rfr.st/${nickname}`");
    expect(fn).toContain('origins: [APP_URL]');
  });

  it('las 4 locales no mencionan rfr.st ni «Serendipity» en valores visibles', () => {
    for (const lang of LANGS) {
      const j = readJson(`src/locales/${lang}.json`);
      const flat = [];
      const walk = (o, p) => {
        for (const [k, v] of Object.entries(o)) {
          const key = p ? `${p}.${k}` : k;
          if (v && typeof v === 'object') walk(v, key); else flat.push([key, v]);
        }
      };
      walk(j, '');
      for (const [k, v] of flat) {
        if (typeof v !== 'string') continue;
        expect(v).not.toMatch(/rfr\.st/);
        expect(v).not.toMatch(/serendipity/i);
      }
    }
  });

  it('navigation.serendipity renombrado en los 4 idiomas (la clave se conserva)', () => {
    const expected = { es: 'Sorteos Comunitarios', de: 'Gemeinschafts-Verlosungen', en: 'Community Raffles', fr: 'Tirages Communautaires' };
    for (const lang of LANGS) {
      expect(readJson(`src/locales/${lang}.json`).navigation.serendipity).toBe(expected[lang]);
      expect(typeof readJson(`src/locales/${lang}.json`).navigation.coming_soon).toBe('string');
    }
  });
});

describe('Fase 10 — Rutas raíz y páginas QR en App.jsx', () => {
  const app = read('src/App.jsx');

  it('registra /$, /peter, /_, /streik, /striek→/streik, /pruef y /:code → UniversalQrRouter', () => {
    expect(app).toContain('path="/$" element={<PageDollar />}');
    expect(app).toContain('path="/peter" element={<PagePeter />}');
    expect(app).toContain('path="/_" element={<PageUnderscore />}');
    expect(app).toContain('path="/streik" element={<PageStreik />}');
    expect(app).toContain('path="/striek" element={<Navigate to="/streik" replace />}');
    expect(app).toContain('path="/pruef" element={<PagePruef />}');
    expect(app).toContain('path="/:code" element={<UniversalQrRouter />}');
    expect(app).toContain('path="/r/:code" element={<UniversalQrRouter />}'); // retrocompatibilidad
  });

  it('existen PageStreik.jsx y PagePruef.jsx conectados a campaigns_and_events vía useQrAttribution', () => {
    for (const p of ['src/pages/PageStreik.jsx', 'src/pages/PagePruef.jsx']) {
      const src = read(p);
      expect(src).toContain('useQrAttribution(');
      expect(src).toContain('LAND_DOLLAR_ASPECT');
      expect(src).toContain('setCanonicalUrl('); // ea11: canonical dinámico prod, sin texto técnico visible
      expect(src).toContain('/golden-hour/');
    }
    expect(read('src/pages/PageStreik.jsx')).toContain("useQrAttribution('streik')");
    expect(read('src/pages/PagePruef.jsx')).toContain("useQrAttribution('pruef')");
    expect(read('src/pages/PageDollar.jsx')).toContain("useQrAttribution('$')");
    expect(read('src/pages/PagePeter.jsx')).toContain("useQrAttribution('peter')");
    expect(read('src/pages/PageUnderscore.jsx')).toContain("useQrAttribution('_')");
  });

  it('/anastomose/:slug queda envuelto en candado según ui_feature_flags', () => {
    expect(app).toContain('GatedRoute flagKey="anastomose_in_person"');
    expect(fs.existsSync(path.join(ROOT, 'src/components/ComingSoonFeatureGate.jsx'))).toBe(true);
  });
});

describe('Fase 10 — Candados «Próximamente» (ui_feature_flags)', () => {
  it('uiFeatureFlags lee la regla con fallback todo en false', () => {
    const flags = uiFeatureFlags(FALLBACK_CONFIG);
    expect(flags).toEqual(DEFAULT_UI_FLAGS);
    expect(flags.sorteos_comunitarios).toBe(false);
    const on = uiFeatureFlags({ rules: [{ rule_key: 'ui_feature_flags', json_value: { sorteos_comunitarios: true } }] });
    expect(on.sorteos_comunitarios).toBe(true);
    expect(on.governance_voting).toBe(false);
  });

  it('Sidebar bloquea serendipity/governance/field_pioneer con las flags y muestra «Próximamente»', () => {
    const sb = read('src/components/Sidebar.jsx');
    expect(sb).toContain('uiFeatureFlags(config)');
    expect(sb).toContain('locked: !flags.sorteos_comunitarios');
    expect(sb).toContain('locked: !flags.governance_voting');
    expect(sb).toContain('locked: !flags.field_pioneer_d2d');
    expect(sb).toContain("navigation.coming_soon");
  });

  it('Dashboard envuelve serendipity/field-pioneer/governance en GatedSection → ComingSoonFeatureGate', () => {
    const dash = read('src/components/Dashboard.jsx');
    expect(dash).toContain('flagKey="sorteos_comunitarios"');
    expect(dash).toContain('flagKey="field_pioneer_d2d"');
    expect(dash).toContain('flagKey="governance_voting"');
    expect(dash).toContain('ComingSoonFeatureGate');
  });

  it('TruequeSection muestra «Próximamente» en artículos físicos si trueque_physical_shipping = false', () => {
    const tq = read('src/components/sections/TruequeSection.jsx');
    expect(tq).toContain('uiFeatureFlags(config)');
    expect(tq).toContain("comingSoonPhysical = !physicalShippingEnabled && (p.kind === 'PHYSICAL')");
    expect(tq).toContain('phase6.trueque.coming_soon');
  });

  it('ComingSoonFeatureGate explica el candado y conserva los componentes subyacentes', () => {
    const gate = read('src/components/ComingSoonFeatureGate.jsx');
    expect(gate).toContain('comingSoon.badge');
    expect(gate).toContain('comingSoon.safe_note');
    for (const f of ['sorteos_comunitarios', 'field_pioneer_d2d', 'governance_voting', 'anastomose_in_person', 'trueque_physical_shipping']) {
      expect(gate).toContain(f);
    }
  });

  it('las claves nuevas existen como string en los 4 idiomas', () => {
    for (const lang of LANGS) {
      const j = readJson(`src/locales/${lang}.json`);
      expect(typeof j.comingSoon.badge).toBe('string');
      expect(typeof j.comingSoon.safe_note).toBe('string');
      expect(typeof j.comingSoon.sorteos_comunitarios.title).toBe('string');
      expect(typeof j.comingSoon.sorteos_comunitarios.desc).toBe('string');
      expect(typeof j.conceptRoadmap.n1.title).toBe('string');
      expect(typeof j.conceptRoadmap.n6.body).toBe('string');
      expect(typeof j.dashboard.direct.gift).toBe('string');
      expect(typeof j.dashboard.gift_modal.title).toBe('string');
      expect(typeof j.pageQr.streik.headline).toBe('string');
      expect(typeof j.pageQr.pruef.headline).toBe('string');
      expect(typeof j.phase6.trueque.coming_soon).toBe('string');
      expect(typeof j.phase10.visibility.title).toBe('string');
      expect(typeof j.phase10.flags.anastomose_in_person.impact).toBe('string');
      expect(typeof j.phase10.qr.title).toBe('string');
      expect(typeof j.phase10.users.gift_hint).toBe('string');
      expect(typeof j.phase10.hints.rules).toBe('string');
      expect(typeof j.phase10.tabs.superadmin).toBe('string');
    }
  });
});

describe('Fase 10 — Dashboard: accesos directos + Mapa Conceptual 2.5D', () => {
  it('DashboardSection tiene los 3 botones de acción directa en la cabecera', () => {
    const d = read('src/components/sections/DashboardSection.jsx');
    expect(d).toContain('dashboard.direct.gift');
    expect(d).toContain('dashboard.direct.market');
    expect(d).toContain('dashboard.direct.quests');
    expect(d).toContain("navigate('/dashboard/trueque')");
    expect(d).toContain("navigate('/dashboard/quests')");
    expect(d).toContain('appUrlFor(');
    expect(d).toContain('<ConceptRoadmapWidget />');
  });

  it('ConceptRoadmapWidget tiene los 6 nodos ampliables con flechas y enlaces al dominio oficial', () => {
    const w = read('src/components/sections/ConceptRoadmapWidget.jsx');
    for (let i = 1; i <= 6; i++) expect(w).toContain(`conceptRoadmap.n${i}.title`);
    expect(w).toContain('appUrlFor(');
    expect(w).toContain('uiFeatureFlags(config)');
    expect(w).toContain('maturityDays(config)');
  });
});

describe('Fase 10 — Admin: visibilidad, QR/tokens y super-admin de usuarios', () => {
  it('AdminDashboard registra los paneles Fase 10 vivos (C1: coop_visibility ya no está en el menú)', () => {
    const dash = read('src/components/admin/AdminDashboard.jsx');
    for (const id of ['coop_qr_tokens', 'coop_superadmin']) {
      expect(dash).toContain(`id: '${id}'`);
    }
    expect(dash).not.toContain("id: 'coop_visibility'");
    expect(dash).not.toContain('Phase10ModuleVisibility');
    expect(dash).toContain('Phase10QrAndTokens');
    expect(dash).toContain('Phase10UserSuperAdmin');
  });

  it('Phase10ModuleVisibility usa admin_update_system_rule con tarjeta de impacto por flag', () => {
    const src = read('src/components/admin/phase10/Phase10ModuleVisibility.jsx');
    expect(src).toContain("rpc('admin_update_system_rule'");
    expect(src).toContain("p_key: 'ui_feature_flags'");
    expect(src).toContain('phase10.flags.');
    expect(src).toContain('phase10.visibility.impact');
    expect(src).toContain('AdminPanelHint');
  });

  it('Phase10QrAndTokens gestiona campañas y tokens vía los RPCs admin de Fase 10 con URL www.reforest.al', () => {
    const src = read('src/components/admin/phase10/Phase10QrAndTokens.jsx');
    expect(src).toContain("rpc('admin_toggle_campaign_event'");
    expect(src).toContain("rpc('admin_manage_short_token'");
    expect(src).toContain('APP_URL');
    expect(src).toContain("'create_batch'");
    expect(src).toContain("'assign'");
  });

  it('Phase10UserSuperAdmin llama a los 4 RPCs de control total de usuario', () => {
    const src = read('src/components/admin/phase10/Phase10UserSuperAdmin.jsx');
    expect(src).toContain("rpc('admin_set_user_status'");
    expect(src).toContain("rpc('admin_grant_user_gift'");
    expect(src).toContain("rpc('admin_grant_user_mission'");
    expect(src).toContain("rpc('admin_manage_user_subscription'");
    for (const a of ['SUSPEND', 'ENABLE', 'SOFT_DELETE', 'UNLOCK', 'COMPLETE_AND_REWARD', 'ACTIVATE', 'DEACTIVATE']) {
      expect(src).toContain(a);
    }
  });

  it('los paneles Phase7/Phase9/Phase95 llevan guía explicativa (AdminPanelHint)', () => {
    const panels = [
      'src/components/admin/phase7/Phase7Cocreation.jsx',
      'src/components/admin/phase7/Phase7FinancialMonitor.jsx',
      'src/components/admin/phase7/Phase7Missions.jsx',
      'src/components/admin/phase7/Phase7NetworkLedger.jsx',
      'src/components/admin/phase7/Phase7Pioneers.jsx',
      'src/components/admin/phase7/Phase7SociosBatch.jsx',
      'src/components/admin/phase7/Phase7Sybil.jsx',
      'src/components/admin/phase9/Phase9Governance.jsx',
      'src/components/admin/phase9/Phase9Trueque.jsx',
      'src/components/admin/phase95/Phase95Rules.jsx',
      'src/components/admin/phase95/Phase95XpLevels.jsx',
      'src/components/admin/AgioAndTranchesAdmin.jsx',
      'src/components/admin/phase95/Phase95Campaigns.jsx',
    ];
    for (const p of panels) {
      expect(read(p)).toContain('<AdminPanelHint text={t(\'phase10.hints.');
    }
  });
});

describe('Fase 10 — Limpieza de jerga interna en fallbacks de componentes', () => {
  it('los fallbacks (2º argumento string de t()) de componentes de usuario no contienen LIFO/SKR 04/3510/Sybil/Paten-Pool', () => {
    const files = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(jsx?|mjs)$/.test(e.name) && !p.includes(`${path.sep}tests${path.sep}`)) files.push(p);
      }
    };
    walk(path.join(ROOT, 'src/pages'));
    walk(path.join(ROOT, 'src/components'));
    const JARGON = /\bLIFO\b|\bFIFO\b|SKR\s?04|\b3510\b|\b2900\b|Sybil|Paten-?Pool|SELF_REBATE|NETWORK_BOUNTY|RESERVED_QUARTERLY/i;
    const offenders = [];
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8');
      // solo los literales fallback (2º argumento string de t(...))
      const re = /\bt\(\s*'[^']+'\s*,\s*'([^']*)'/g;
      let m;
      while ((m = re.exec(src)) !== null) {
        if (JARGON.test(m[1])) offenders.push(`${path.relative(ROOT, f)}: ${m[1].slice(0, 60)}`);
      }
      // admin/phase7 y admin/phase9 pueden tener jerga (consola interna)
      if (/admin[\\/]/.test(path.relative(ROOT, f))) continue;
    }
    const visibles = offenders.filter((o) => !o.includes('admin'));
    expect(visibles).toEqual([]);
  });

  it('LifoMaturityMonitor usa maturityDays(config) en vez de 90 hardcodeado', () => {
    const src = read('src/components/ui/LifoMaturityMonitor.jsx');
    expect(src).toContain('maturityDays(config)');
    expect(src).not.toContain('const MATURITY_DAYS = 90');
  });
});
