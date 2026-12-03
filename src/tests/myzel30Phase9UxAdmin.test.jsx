/**
 * FASE 9 — Tests de contrato: purga Startnext/terra utopia, separación
 * GoldenHour (visual) vs /genesis-quest (preguntas), unificación Trueque,
 * fix i18n (0 claves rotas / 0 nodos objeto), control admin y migración.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runI18nAudit } from '../../tools/audit-i18n.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const readJson = (rel) => JSON.parse(read(rel));

const LANGS = ['de', 'es', 'en', 'fr'];

describe('Fase 9 — Auditoría i18n total (0 claves rotas, 0 "returned an object")', () => {
  const { issues } = runI18nAudit(ROOT);

  it('runI18nAudit devuelve 0 issues fatales', () => {
    expect(issues).toEqual([]);
  });

  it('la clave rota phase6.trueque.kind ya no se pasa como nodo objeto', () => {
    const src = read('src/components/sections/TruequeSection.jsx');
    expect(src).not.toContain("t('phase6.trueque.kind',");
    expect(src).toContain("t('phase6.trueque.kind_label'");
  });

  it('las 4 locales definen kind_label como string', () => {
    for (const lang of LANGS) {
      const j = readJson(`src/locales/${lang}.json`);
      expect(typeof j.phase6.trueque.kind_label).toBe('string');
    }
  });
});

describe('Fase 9 — Purga Startnext y aislamiento terra utopia', () => {
  it('ninguna página ni componente admin menciona startnext (visible/funcional)', () => {
    // La normalización de roles legacy en contexts/SupabaseAuthContext y el
    // shim de QuestsSection comparan valores de BD (no se muestran al usuario);
    // aquí se audita la superficie visible: pages/ y components/.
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
    const offenders = files.filter((f) => /startnext/i.test(fs.readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('terra utopia solo aparece en páginas informativas (pageDe) fuera de locales', () => {
    const offenders = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.jsx?$/.test(e.name) && !p.includes(`${path.sep}tests${path.sep}`)) {
          const src = fs.readFileSync(p, 'utf8');
          if (/terra utopia/i.test(src) && !/pages[\\/]Page(Dollar|Peter|Underscore)\.jsx$/.test(p) && !/InfoSections\.jsx$/.test(p)) offenders.push(path.relative(ROOT, p));
        }
      }
    };
    walk(path.join(ROOT, 'src'));
    expect(offenders).toEqual([]);
  });

  it('GoldenHour ya no tiene formulario de reclamo de pionero (Paso 3)', () => {
    const src = read('src/pages/GoldenHour.jsx');
    expect(src).not.toContain('pioneer_toggle');
    expect(src).not.toContain('submitPioneerLegacyClaim');
    expect(src).not.toContain('terra_utopia');
  });

  it('los componentes admin legacy (MLM/Vesting/Startnext) fueron eliminados', () => {
    for (const f of ['MlmManagement.jsx', 'VestingManagement.jsx', 'ImpactCreditsManagement.jsx', 'TierManagement.jsx']) {
      expect(fs.existsSync(path.join(ROOT, 'src/components/admin', f))).toBe(false);
    }
  });
});

describe('Fase 9 — Separación GoldenHour (visual) vs /genesis-quest (preguntas)', () => {
  const gh = read('src/pages/GoldenHour.jsx');

  it('GoldenHour tiene CERO formularios, inputs, textareas, checkboxes ni quiz', () => {
    expect(gh).not.toMatch(/<form[\s>]/);
    expect(gh).not.toMatch(/<input[\s>]/);
    expect(gh).not.toMatch(/<textarea[\s>]/);
    expect(gh).not.toMatch(/<select[\s>]/);
    expect(gh).not.toContain('Checkbox');
    expect(gh).not.toContain('GENESIS_PAIRWISE');
    expect(gh).not.toContain('MissionStep');
  });

  it('el CTA principal de GoldenHour navega a /genesis-quest', () => {
    expect(gh).toContain("navigate('/genesis-quest')");
    expect(gh).toMatch(/const goQuest = \(\) => navigate\('\/genesis-quest'\)/);
  });

  it('GoldenHour explica Land-Dollar, escala 1P=1cm²→100P=1dm²→10.000P=1m² y Myzel (claves explain*)', () => {
    for (const lang of LANGS) {
      const j = readJson(`src/locales/${lang}.json`);
      for (const k of ['explain1_title', 'explain1_body', 'explain2_title', 'explain2_body', 'explain3_title', 'explain3_body', 'explain4_title', 'explain4_body', 'cta_quest']) {
        expect(typeof j.goldenHour[k]).toBe('string');
      }
    }
  });

  it('GenesisQuest conserva su flujo y acredita vía submit_genesis_quest (S2: reward_p + xp_awarded reales)', () => {
    const src = read('src/components/GenesisQuest.jsx');
    expect(src).toContain("rpc('submit_genesis_quest'");
    expect(src).toContain('genesisResult?.reward_p');
    expect(src).toContain('genesisResult?.xp_awarded');
  });
});

describe('Fase 9 — Unificación Canje/Trueque en Mercado Comunitario', () => {
  it('el Sidebar ya no tiene ítem exchange duplicado', () => {
    const src = read('src/components/Sidebar.jsx');
    expect(src).not.toContain("id: 'exchange'");
    expect(src).not.toContain('navigation.exchange');
    expect(src).toContain("id: 'trueque'");
  });

  it('Dashboard redirige /dashboard/exchange → /dashboard/trueque y ExchangeSection fue eliminado', () => {
    const src = read('src/components/Dashboard.jsx');
    expect(src).not.toContain('ExchangeSection');
    expect(src).toMatch(/path="exchange" element=\{<Navigate to="\/dashboard\/trueque" replace \/>\}/);
    expect(fs.existsSync(path.join(ROOT, 'src/components/sections/ExchangeSection.jsx'))).toBe(false);
  });

  it('navigation.trueque = Mercado Comunitario en los 4 idiomas', () => {
    const expectVals = { es: 'Mercado Comunitario', en: 'Community Market', fr: 'Marché communautaire', de: 'Gemeinschaftsmarkt' };
    for (const lang of LANGS) {
      expect(readJson(`src/locales/${lang}.json`).navigation.trueque).toBe(expectVals[lang]);
    }
  });

  it('TruequeSection renderiza image_url con fallback botánico y conecta purchase_trueque_item', () => {
    const src = read('src/components/sections/TruequeSection.jsx');
    expect(src).toContain('p.image_url');
    expect(src).toContain('BOTANICAL_FALLBACK');
    expect(src).toContain('purchaseTruequeItem');
    expect(src).toContain('SectionIntro');
  });
});

describe('Fase 9 — Banner intro colapsable en todas las secciones de usuario', () => {
  const SECTIONS = {
    'DashboardSection.jsx': 'dashboard',
    'WalletSection.jsx': 'wallet',
    'ReferralSection.jsx': 'myzel',
    'QuestsSection.jsx': 'quests',
    'SkillTreeSection.jsx': 'skilltree',
    'FieldPioneerSection.jsx': 'field_pioneer',
    'TruequeSection.jsx': 'trueque',
    'TranchesSection.jsx': 'tranches',
    'GovernanceSection.jsx': 'governance',
    'SerendipitySection.jsx': 'serendipity',
  };

  it('cada sección importa y renderiza <SectionIntro id=…>', () => {
    for (const [file, id] of Object.entries(SECTIONS)) {
      const src = read(`src/components/sections/${file}`);
      expect(src).toContain("import SectionIntro from '@/components/sections/SectionIntro'");
      expect(src).toContain(`<SectionIntro id="${id}"`);
    }
  });

  it('sectionIntro existe en los 4 idiomas para las 10 secciones + how', () => {
    for (const lang of LANGS) {
      const si = readJson(`src/locales/${lang}.json`).sectionIntro;
      expect(typeof si.how).toBe('string');
      for (const id of Object.values(SECTIONS)) {
        expect(typeof si[id]?.title).toBe('string');
        expect(typeof si[id]?.body).toBe('string');
      }
    }
  });
});

describe('Fase 9 — Control total Admin y migración 20261124090000', () => {
  const mig = read('supabase/migrations/20261124090000_phase9_admin_control_and_trueque_media.sql');

  it('la migración existe, es idempotente y no tiene DROP TABLE (sin contar comentarios)', () => {
    expect(mig).toContain('ADD COLUMN IF NOT EXISTS image_url');
    const sinComentarios = mig.replace(/--[^\n]*/g, '');
    expect(sinComentarios).not.toMatch(/DROP\s+TABLE/i);
  });

  it('define los RPCs admin de Fase 9 con require_admin + SECURITY DEFINER', () => {
    for (const fn of ['admin_upsert_trueque_product', 'admin_toggle_trueque_product', 'admin_upsert_mission', 'admin_toggle_mission', 'admin_upsert_proposal', 'admin_close_proposal', 'admin_resolve_verification']) {
      expect(mig).toContain(`CREATE OR REPLACE FUNCTION public.${fn}(`);
    }
    const bodies = mig.split('CREATE OR REPLACE FUNCTION').slice(1);
    for (const b of bodies) expect(b).toContain('SECURITY DEFINER');
    expect(mig).toContain('PERFORM public.require_admin();');
  });

  it('submit_genesis_quest acredita +15 Puntos aparcados (misma firma)', () => {
    expect(mig).toContain('v_parked constant integer := 15');
    expect(mig).toContain("'genesis_quest_parked'");
    expect(mig).toContain("'parked_points',v_parked");
    expect(mig).toMatch(/CREATE OR REPLACE FUNCTION public\.submit_genesis_quest\(\s*p_user_id uuid,\s*p_profile_result text,\s*p_session_id text,\s*p_idempotency_key text DEFAULT NULL,\s*p_answers jsonb DEFAULT NULL\s*\)/);
  });

  it('semillas de imágenes botánicas por producto', () => {
    for (const img of ['/images/trueque/land-dollar.png', '/images/trueque/diseno-wax.png', '/images/trueque/selva.webp', '/images/trueque/arbol.webp', '/images/trueque/merch.svg', '/images/trueque/cortafuegos.png']) {
      expect(mig).toContain(img);
      expect(fs.existsSync(path.join(ROOT, 'public', img))).toBe(true);
    }
  });

  it('AdminDashboard tiene los nuevos módulos y no los legacy', () => {
    const src = read('src/components/admin/AdminDashboard.jsx');
    expect(src).toContain('Phase9Governance');
    expect(src).toContain('Phase9Trueque');
    expect(src).toContain("id: 'coop_governance'");
    expect(src).toContain("id: 'coop_trueque'");
    for (const legacy of ["id: 'vesting'", "id: 'myzel'", "id: 'tiers'", 'TierManagement', 'VestingManagement', 'MlmManagement', 'AnalyticsDashboard', 'GamificationManagement']) {
      expect(src).not.toContain(legacy);
    }
  });

  it('los paneles admin nuevos llaman a los RPCs admin_*', () => {
    expect(read('src/components/admin/phase9/Phase9Trueque.jsx')).toContain("rpc('admin_upsert_trueque_product'");
    expect(read('src/components/admin/phase9/Phase9Trueque.jsx')).toContain("rpc('admin_toggle_trueque_product'");
    expect(read('src/components/admin/phase9/Phase9Governance.jsx')).toContain("rpc('admin_upsert_proposal'");
    expect(read('src/components/admin/phase9/Phase9Governance.jsx')).toContain("rpc('admin_close_proposal'");
    expect(read('src/components/admin/phase7/Phase7Missions.jsx')).toContain("rpc('admin_upsert_mission'");
    expect(read('src/components/admin/phase7/Phase7Missions.jsx')).toContain("rpc('admin_toggle_mission'");
  });

  it('Phase7Missions incluye constructor de los 4 bloques', () => {
    const src = read('src/components/admin/phase7/Phase7Missions.jsx');
    for (const bt of ['multiple_choice', 'percent_regulator', 'star_barometer', 'free_text']) {
      expect(src).toContain(`'${bt}'`);
    }
  });
});
