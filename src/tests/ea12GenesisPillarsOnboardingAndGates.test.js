/**
 * FASE EA12 — Tests de contrato del corte Genesis Quest, peregrinos XP,
 * separación alta gratuita/bono de perfil, gate EA de la Caja Weg X,
 * buckets de Storage y UX concisa anti-duplicación.
 *
 * Valida:
 *  - Migración 20261222120000_ea12_*: AST válido (libpg-query), sin BOM,
 *    sin BEGIN/COMMIT, sin DROP TABLE; xp_award_log como fuente de peregrinos.
 *  - GenesisQuest.jsx: pending_genesis_answers en localStorage (modo anónimo),
 *    p_answers mapeado (no el estado atrasado), guard genesis_quest_completed
 *    al montar y guard status==='duplicate' → /dashboard sin repetir.
 *  - useGenesisSync.js: submit_genesis_quest con p_profile_result normalizado
 *    + pending_genesis_answers, limpia claves pending_genesis_* y marca
 *    onboarding_completed.
 *  - App.jsx: isNewUserWithoutOnboarding corta con genesis_quest_completed /
 *    pending_genesis_profile. AuthScreen navega a /dashboard en esos casos.
 *  - ProfileSettings.jsx → claim_profile_completion; SupabaseAuthContext
 *    completeOnboarding = alta gratuita (complete_onboarding, 0 P).
 *  - usePillarXp.js / useMyzelNetwork.js: leen xp_award_log (pillar, amount) y
 *    profiles.last_active_at; 0 user_xp / ic_ledger. Sidebar reactiva
 *    <PillarXpBars /> y deja una sola entrada visible de Cofundadores.
 *  - TerraUtopiaAirlockCard auto-oculta en production; vive SOLO en
 *    CofoundersRankingSection (con enlace discreto a /dashboard/founding_members).
 *  - MyzelGiftPanel: formulario Weg X solo en production + aviso EA conciso.
 *  - AdminDashboard: 2 grupos visuales con TODAS las pestañas e ids intactos;
 *    AdminPanelHint en las 8 pestañas; deep-links ?tab= intactos.
 *  - deploy-prod.sh: profiles=0 ANTES de 01_schema.sql y despliegue de todas
 *    las Edge Functions salvo _shared.
 *  - Locales es/de/en/fr: sectionIntro conciso (myzel = red simétrica 4 grados,
 *    50/50, permeabilidad por actividad, Weg X en producción) + claves nuevas.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

const EA12 = 'supabase/migrations/20261222120000_ea12_genesis_pillars_onboarding_buckets.sql';
const ea12 = read(EA12);
const ea12NoC = ea12.replace(/--[^\n]*/g, '');

describe('EA12 — Migración ea12: higiene y AST válido', () => {
  it('existe, sin BOM, sin BEGIN/COMMIT, sin DROP TABLE y parsea con libpg-query', async () => {
    const buf = fs.readFileSync(path.join(ROOT, EA12));
    expect(buf[0]).not.toBe(0xEF);
    expect(buf[1]).not.toBe(0xBB);
    expect(buf[2]).not.toBe(0xBF);
    expect(ea12).not.toMatch(/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/m);
    expect(ea12NoC).not.toMatch(/DROP\s+TABLE/i);
    const { parse } = await import('libpg-query');
    await parse(ea12);
  });

  it('los buckets land-dollars y exchange-products también están en prod_bootstrap/02_cross_schema_hooks.sql', () => {
    const hooks = read('supabase/prod_bootstrap/02_cross_schema_hooks.sql');
    expect(hooks).toContain("'land-dollars', 'land-dollars', true");
    expect(hooks).toContain("'exchange-products', 'exchange-products', true");
    expect(hooks).toContain('land_dollars_owner_insert');
    expect(hooks).toContain('exchange_products_admin_insert');
  });
});

describe('EA12 — Frontend: bucle Genesis cortado de raíz', () => {
  it('GenesisQuest guarda pending_genesis_answers (mapeado a pilares) en modo anónimo y envía p_answers mapeado', () => {
    const gq = read('src/components/GenesisQuest.jsx');
    expect(gq).toContain("localStorage.setItem('pending_genesis_answers'");
    expect(gq).toContain('const genesisAnswersPayload = toPillarAnswers(answersToProcess);');
    expect(gq).toContain('p_answers: genesisAnswersPayload');
    expect(gq).toContain("ambiente: 'environment'");
    expect(gq).toContain("colaboracion: 'community'");
    expect(gq).toContain("datos_solidos: 'data'");
    // guards anti-bucle
    expect(gq).toContain('profile?.genesis_quest_completed === true');
    expect(gq).toContain("genesisResult?.status === 'duplicate'");
    expect(gq).toContain("localStorage.setItem('onboarding_completed', 'true')");
    expect(gq).toContain("navigate('/dashboard', { replace: true })");
  });

  it('useGenesisSync invoca submit_genesis_quest con p_profile_result normalizado + pending_genesis_answers y limpia claves', () => {
    const s = read('src/hooks/useGenesisSync.js');
    expect(s).toContain("rpc('submit_genesis_quest'");
    expect(s).toContain('normalizeProfileResult(pendingProfile)');
    expect(s).toContain('pending_genesis_answers');
    expect(s).toContain("localStorage.removeItem('pending_genesis_profile')");
    expect(s).toContain("localStorage.removeItem('pending_genesis_answers')");
    expect(s).toContain("localStorage.setItem('onboarding_completed', 'true')");
    expect(s).toContain('fetchProfile(user.id)');
    expect(s).not.toContain('executeGamificationAction');
  });

  it('App.jsx corta el bucle en navegadores/dispositivos nuevos (flag BD o pending)', () => {
    const app = read('src/App.jsx');
    expect(app).toContain('!profile?.genesis_quest_completed');
    expect(app).toContain("!window.localStorage?.getItem('pending_genesis_profile')");
  });

  it('AuthScreen navega a /dashboard si hay pending_genesis_profile o genesis_quest_completed', () => {
    const a = read('src/components/AuthScreen.jsx');
    expect(a).toContain("localStorage.getItem('pending_genesis_profile')");
    expect(a).toContain('profile?.genesis_quest_completed === true');
    expect(a).toContain("navigate('/dashboard')");
  });

  it('SupabaseAuthContext: completeOnboarding llama a complete_onboarding (alta gratuita 0 P) en registro nuevo', () => {
    const ctx = read('src/contexts/SupabaseAuthContext.jsx');
    expect(ctx).toContain("rpc('complete_onboarding'");
    expect(ctx).toContain('p_invite_code: inviteCode');
    expect(ctx).toContain('isFreshRegistration(currentSession.user)');
  });

  it('ProfileSettings reclama el bono real vía claim_profile_completion tras guardar', () => {
    const ps = read('src/components/sections/ProfileSettings.jsx');
    expect(ps).toContain("rpc('claim_profile_completion'");
    expect(ps).toContain("claimResult?.status === 'ok'");
    expect(ps).toContain('refreshFinancials');
  });
});

describe('EA12 — XP por pilar desde xp_award_log (sin user_xp / ic_ledger)', () => {
  it('usePillarXp lee xp_award_log (pillar, amount) con realtime sobre esa tabla', () => {
    const h = stripComments(read('src/hooks/usePillarXp.js'));
    expect(h).toContain("from('xp_award_log')");
    expect(h).toContain("select('pillar, amount')");
    expect(h).toContain("table: 'xp_award_log'");
    expect(h).not.toMatch(/from\(\s*['"`]user_xp['"`]/);
  });

  it('useMyzelNetwork usa xp_award_log + profiles.last_active_at (sin ic_ledger ni user_xp)', () => {
    const h = stripComments(read('src/hooks/useMyzelNetwork.js'));
    expect(h).toContain("from('xp_award_log')");
    expect(h).toContain("select('last_active_at')");
    expect(h).toContain("table: 'xp_award_log'");
    expect(h).toContain("table: 'profiles'");
    expect(h).not.toContain('ic_ledger');
    expect(h).not.toMatch(/['"`]user_xp['"`]/);
  });

  it('EA13 — Sidebar vuelve al diseño original (sin <PillarXpBars /> activo) y deja UNA sola entrada visible de Cofundadores (founding_members oculto pero con ruta viva)', () => {
    const sbRaw = read('src/components/Sidebar.jsx');
    const sb = stripComments(sbRaw);
    expect(sb).not.toContain('<PillarXpBars />'); // EA13: ya no está activo en el Sidebar
    expect(sbRaw).toMatch(/<PillarXpBars \/>/); // EA13: sigue en el fuente (comentado, no borrado)
    expect(sb).toContain("id: 'cofounders'");
    expect(sb).toContain("id: 'founding_members'");
    expect(sb).toContain('hidden: true');
    expect(sb).toContain('menuItems.filter((item) => !item.hidden)');
    const dash = read('src/components/Dashboard.jsx');
    expect(dash).toContain('path="cofounders"');
    expect(dash).toContain('path="founding_members"');
  });
});

describe('EA12 — UX concisa anti-duplicación', () => {
  it('TerraUtopiaAirlockCard se auto-oculta en production y vive SOLO en CofoundersRankingSection', () => {
    const card = read('src/components/early-access/TerraUtopiaAirlockCard.jsx');
    expect(card).toContain('const { terraUtopiaLinks, isEarlyAccess } = useSystemConfig();');
    expect(card).toContain('if (!isEarlyAccess) return null;');
    const cof = read('src/components/sections/CofoundersRankingSection.jsx');
    expect(cof).toContain('<TerraUtopiaAirlockCard />');
    expect(cof).toContain('/dashboard/founding_members');
    for (const f of ['src/components/sections/DashboardSection.jsx',
                     'src/components/sections/QuestsSection.jsx',
                     'src/components/sections/SkillTreeSection.jsx']) {
      expect(read(f), f).not.toContain('TerraUtopiaAirlockCard');
    }
    // banner Pionero EA solo en DashboardSection; EA13: PillarXpBars en la tarjeta
    // «Ver árbol de habilidades» del Dashboard y XpProgressionPanel SOLO en SkillTree
    const dash = read('src/components/sections/DashboardSection.jsx');
    expect(dash).toContain('ea2.badge.pioneer');
    expect(dash).toContain('PillarXpBars'); // EA13: barras por pilar vuelven a esta tarjeta
    expect(dash).not.toContain('<XpProgressionPanel'); // EA13: ya no vive en el inicio
    const tree = read('src/components/sections/SkillTreeSection.jsx');
    expect(tree).toContain('<XpProgressionPanel'); // EA13: ONLY en /dashboard/skilltree
    for (const f of ['src/components/sections/QuestsSection.jsx',
                     'src/components/sections/ReferralSection.jsx']) {
      const src = read(f);
      expect(src, f).not.toContain('ea2.badge.pioneer');
      expect(src, f).not.toContain('<XpProgressionPanel');
    }
    expect(read('src/components/sections/DashboardSection.jsx')).not.toContain('<XpProgressionPanel');
  });

  it('MyzelGiftPanel: oculto POR COMPLETO en early_access (return null) y reactivado en production', () => {
    const g = read('src/components/sections/MyzelGiftPanel.jsx');
    expect(g).toContain('if (isEarlyAccess) return null;');
    expect(g).toContain('{!isEarlyAccess ? ('); // bloque production intacto
    expect(g).toContain('ea2.myzel.weg_x_locked');
    expect(g).toContain("rpc('contribute_p_to_welcome_pool'");
  });

  it('AdminDashboard agrupa en 2 grupos visuales conservando TODAS las pestañas, ids y deep-links ?tab=', () => {
    const dash = read('src/components/admin/AdminDashboard.jsx');
    expect(dash).toContain("id: 'group_ea'");
    expect(dash).toContain("id: 'group_prod'");
    expect(dash).toContain("t('admin.group.ea'");
    expect(dash).toContain("t('admin.group.prod'");
    const eaTabs = ['overview', 'coop_ea1', 'coop_missions', 'coop_cocreation', 'coop_network', 'coop_r4',
                    'coop_campaigns', 'coop_qr_tokens', 'coop_superadmin', 'users', 'coop_sybil', 'coop_rules',
                    'notifications', 'logs'];
    const prodTabs = ['coop_financial', 'financials', 'coop_agio_tranches', 'coop_board_r5',
                      'coop_governance', 'coop_trueque', 'content', 'pending'];
    for (const id of [...eaTabs, ...prodTabs]) {
      expect(dash).toContain(`id: '${id}'`);
    }
    // deep-link ?tab= sigue intacto
    expect(dash).toContain("searchParams.get('tab')");
    expect(dash).toContain('menuItems.flatMap((it) => [it, ...(it.children || [])])');
  });

  it('AdminPanelHint presente en las 8 pestañas indicada', () => {
    const tabs = {
      'src/components/admin/AdminOverview.jsx': 'admin.hints.overview',
      'src/components/admin/EarlyAccessControlAdmin.jsx': 'admin.hints.ea1',
      'src/components/admin/AdminNotificationCenter.jsx': 'admin.hints.notifications',
      'src/components/admin/PendingRegistrations.jsx': 'admin.hints.pending',
      'src/components/admin/UserManagement.jsx': 'admin.hints.users',
      'src/components/admin/FinancialsManagement.jsx': 'admin.hints.financials',
      'src/components/admin/ContentManagement.jsx': 'admin.hints.content',
      'src/components/admin/SystemLogs.jsx': 'admin.hints.logs',
    };
    for (const [f, key] of Object.entries(tabs)) {
      const src = read(f);
      expect(src, f).toContain("import AdminPanelHint from '@/components/admin/AdminPanelHint'");
      expect(src, f).toContain('<AdminPanelHint');
      expect(src, f).toContain(key);
    }
  });
});

describe('EA12 — deploy-prod.sh endurecido', () => {
  it('verifica profiles = 0 ANTES de aplicar 01_schema.sql y despliega todas las Edge Functions salvo _shared', () => {
    const sh = read('tools/deploy-prod.sh');
    const iBootstrap = sh.indexOf('step_db_bootstrap()');
    const iGuard = sh.indexOf("to_regclass('public.profiles')", iBootstrap);
    const iSchema = sh.indexOf('vps_psql_file "$PROD_DB_URL" "$SCHEMA_FILE"', iBootstrap);
    const iSeeds = sh.indexOf('vps_psql_file "$PROD_DB_URL" "$SEEDS_FILE"', iBootstrap);
    expect(iGuard).toBeGreaterThan(-1);
    expect(iSchema).toBeGreaterThan(iGuard);
    expect(iSeeds).toBeGreaterThan(iGuard);
    expect(sh).toContain('for d in supabase/functions/*/; do');
    expect(sh).toContain('[ "$fname" = "_shared" ] && continue');
    expect(sh).toContain('npx supabase functions deploy "$fname" --project-ref "$PROD_REF" --use-api');
  });
});

describe('EA12 — Locales (es/de/en/fr)', () => {
  const langs = ['es', 'de', 'en', 'fr'];
  const flat = (o, pfx = '', out = {}) => {
    for (const [k, v] of Object.entries(o)) {
      const p = pfx ? `${pfx}.${k}` : k;
      if (v && typeof v === 'object') flat(v, p, out); else out[p] = v;
    }
    return out;
  };

  it('sectionIntro conciso en los 4 idiomas; myzel describe red simétrica 4 grados + 50/50 + Weg X en producción', () => {
    const maps = {};
    for (const lang of langs) maps[lang] = flat(JSON.parse(read(`src/locales/${lang}.json`)));
    for (const lang of langs) {
      const si = maps[lang];
      for (const id of ['dashboard', 'wallet', 'myzel', 'quests', 'skilltree', 'field_pioneer', 'trueque', 'subscription', 'governance', 'serendipity', 'tranches']) {
        expect(typeof si[`sectionIntro.${id}.title`], `${lang}:${id}`).toBe('string');
        expect(typeof si[`sectionIntro.${id}.body`], `${lang}:${id}`).toBe('string');
        // concisión: 1–2 líneas (menos de 320 caracteres)
        expect(si[`sectionIntro.${id}.body`].length, `${lang}:${id}`).toBeLessThan(320);
      }
      const myzelBody = si['sectionIntro.myzel.body'];
      expect(myzelBody).toMatch(/(4\s*(grados|degrees|degrés)|Grad\s*4)/i);
      expect(myzelBody).toContain('50/50');
      expect(myzelBody).toMatch(/patrocinio|Patenschaft|sponsorship|parrainage/i);
      expect(myzelBody).toMatch(/produc|produk/i);
    }
  });

  it('claves nuevas admin.group.*, admin.hints.* y ea2.myzel.weg_x_locked con paridad en 4 idiomas (sin § ni € en ea2.*)', () => {
    const maps = {};
    for (const lang of langs) maps[lang] = flat(JSON.parse(read(`src/locales/${lang}.json`)));
    const esKeys = Object.keys(maps.es).filter((k) => k.startsWith('admin.group.') || k.startsWith('admin.hints.') || k === 'ea2.myzel.weg_x_locked' || k === 'ea2.cofounders.pioneers_link');
    expect(esKeys.length).toBeGreaterThanOrEqual(11);
    for (const lang of langs) {
      for (const k of esKeys) {
        expect(typeof maps[lang][k], `${lang}:${k}`).toBe('string');
      }
      expect(maps[lang]['ea2.myzel.weg_x_locked']).not.toMatch(/[§€]/);
    }
  });
});
