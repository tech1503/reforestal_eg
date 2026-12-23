/**
 * EA13 — Ajuste quirúrgico dual-safe (feat/fgo-restructure):
 *  - SectionIntro dual: body_ea en early_access (fallback a body) / body en production.
 *  - MyzelGiftPanel oculto por completo en EA (`if (isEarlyAccess) return null;`).
 *  - Migración 20261223120000_ea13_admin_hard_delete_user.sql (GoBD-safe).
 *  - Colocación: PillarXpBars en la tarjeta del Dashboard (no en Sidebar),
 *    XpProgressionPanel SOLO en /dashboard/skilltree, visual 2.5D en /dashboard/myzel.
 *  - Botones admin «Eliminar usuario» con modal de confirmación explícita.
 *  - Textos EA sin «producción/pagos/cobros/SEPA/euros/€» (BRAND_SEO).
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const stripComments = (src) => src
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\/\/[^\n]*/g, '');
const readJson = (rel) => JSON.parse(read(rel));

const LANGS = ['es', 'de', 'en', 'fr'];
const SECTION_IDS = ['dashboard', 'wallet', 'myzel', 'quests', 'skilltree', 'field_pioneer', 'trueque', 'subscription', 'governance', 'serendipity', 'tranches'];
// Palabras que NO pueden aparecer en textos visibles durante early_access
const EA_BANNED = /pasar a producción|modo producción|producción|produk|pagos|cobros|SEPA|euros|€/i;

describe('EA13 — SectionIntro dual (body_ea vs body) en componente y locales', () => {
  it('SectionIntro lee isEarlyAccess y elige body_ea (fallback body) en EA y body en production', () => {
    const src = read('src/components/sections/SectionIntro.jsx');
    expect(src).toContain("import { useSystemConfig } from '@/contexts/SystemConfigContext';");
    expect(src).toContain('const { isEarlyAccess } = useSystemConfig();');
    expect(src).toContain('sectionIntro.${id}.body_ea');
    expect(src).toContain('isEarlyAccess');
    expect(src).toMatch(/isEarlyAccess\s*\?\s*t\(`sectionIntro\.\$\{id\}\.body_ea`/);
  });

  it('los 4 idiomas tienen body (production) y body_ea (EA) para las 11 secciones; body_ea sin palabras prohibidas', () => {
    for (const lang of LANGS) {
      const si = readJson(`src/locales/${lang}.json`).sectionIntro;
      for (const id of SECTION_IDS) {
        expect(typeof si[id]?.title, `${lang}:${id}.title`).toBe('string');
        expect(typeof si[id]?.body, `${lang}:${id}.body`).toBe('string');
        expect(typeof si[id]?.body_ea, `${lang}:${id}.body_ea`).toBe('string');
        expect(si[id].body.length, `${lang}:${id}.body < 320`).toBeLessThan(320);
        expect(EA_BANNED.test(si[id].body_ea), `${lang}:${id}.body_ea limpio`).toBe(false);
        expect(/early[ -]access/i.test(si[id].body_ea), `${lang}:${id}.body_ea menciona Early Access`).toBe(true);
      }
      // myzel body (production) conserva los anclajes del test EA12
      const myzelBody = si.myzel.body;
      expect(myzelBody).toMatch(/(4\s*(grados|degrees|degrés)|Grad\s*4)/i);
      expect(myzelBody).toContain('50/50');
      expect(myzelBody).toMatch(/patrocinio|Patenschaft|sponsorship|parrainage/i);
      expect(myzelBody).toMatch(/produc|produk/i);
    }
  });

  it('claves EA visibles (ea2.*, comingSoon.*) sin palabras prohibidas ni € en los 4 idiomas', () => {
    const flat = (o, pfx = '', out = {}) => {
      for (const [k, v] of Object.entries(o)) {
        const p = pfx ? `${pfx}.${k}` : k;
        if (v && typeof v === 'object') flat(v, p, out); else out[p] = v;
      }
      return out;
    };
    for (const lang of LANGS) {
      const m = flat(readJson(`src/locales/${lang}.json`));
      for (const [k, v] of Object.entries(m)) {
        if (typeof v !== 'string') continue;
        if (k.startsWith('ea2.') || k.startsWith('comingSoon.')) {
          expect(EA_BANNED.test(v), `${lang}:${k}`).toBe(false);
        }
      }
      expect(typeof m['ea2.lock.ea_note']).toBe('string');
      expect(EA_BANNED.test(m['ea2.lock.ea_note'])).toBe(false);
    }
  });
});

describe('EA13 — Colocación dual-safe de componentes (sin borrar código de production)', () => {
  it('Sidebar sin PillarXpBars activo (comentado); Dashboard con PillarXpBars en la tarjeta skill-tree y sin XpProgressionPanel', () => {
    const sbRaw = read('src/components/Sidebar.jsx');
    expect(stripComments(sbRaw)).not.toContain('<PillarXpBars />');
    expect(sbRaw).toMatch(/<PillarXpBars \/>/); // no destructivo: sigue comentado
    const dash = read('src/components/sections/DashboardSection.jsx');
    expect(dash).toContain("import PillarXpBars from '@/components/ui/PillarXpBars';");
    expect(dash).toContain('<PillarXpBars');
    expect(stripComments(dash)).not.toContain('<XpProgressionPanel');
  });

  it('XpProgressionPanel SOLO en /dashboard/skilltree y con gates {!isEarlyAccess && ...}', () => {
    const tree = read('src/components/sections/SkillTreeSection.jsx');
    expect(tree).toContain("import XpProgressionPanel from '@/components/sections/XpProgressionPanel';");
    expect(tree).toContain('<XpProgressionPanel');
    for (const f of ['src/components/sections/DashboardSection.jsx', 'src/components/sections/QuestsSection.jsx', 'src/components/sections/ReferralSection.jsx']) {
      expect(stripComments(read(f)), f).not.toContain('<XpProgressionPanel');
    }
    const panel = read('src/components/sections/XpProgressionPanel.jsx');
    expect(panel).toContain('useSystemConfig()');
    expect(panel).toContain('isEarlyAccess');
    expect(panel).toContain('{!isEarlyAccess &&');
  });

  it('Visual 2.5D trasladado de WalletSection a ReferralSection (/dashboard/myzel); billetera cooperativa intacta', () => {
    const wRaw = read('src/components/sections/WalletSection.jsx');
    expect(stripComments(wRaw)).not.toContain('<MyzelNetwork3DVisualizer />');
    expect(wRaw).toMatch(/<MyzelNetwork3DVisualizer \/>/); // comentado, no borrado
    // resguardo: bloques production de la futura eG intactos en la Billetera
    expect(wRaw).toContain("rpc('request_stage_a_cashout'");
    expect(wRaw).toContain("rpc('amortize_tranche_weg_a'");
    expect(wRaw).toContain("rpc('convert_weg_b_to_shares'");
    expect(wRaw).toContain('monetaryLocked');
    const r = read('src/components/sections/ReferralSection.jsx');
    expect(r).toContain("import MyzelNetwork3DVisualizer from '@/components/sections/MyzelNetwork3DVisualizer'");
    expect(r).toContain('<MyzelNetwork3DVisualizer />');
  });

  it('MyzelGiftPanel: return null en early_access tras los hooks; bloque production intacto', () => {
    const g = read('src/components/sections/MyzelGiftPanel.jsx');
    expect(g).toContain('if (isEarlyAccess) return null;');
    // el return null va tras los hooks (después del último useState)
    expect(g.indexOf('if (isEarlyAccess) return null;')).toBeGreaterThan(g.lastIndexOf('useState('));
    expect(g).toContain('{!isEarlyAccess ? (');
    expect(g).toContain("rpc('contribute_p_to_welcome_pool'");
  });
});

describe('EA13 — Migración admin_hard_delete_user (GoBD-safe)', () => {
  const MIG = 'supabase/migrations/20261223120000_ea13_admin_hard_delete_user.sql';
  const mig = read(MIG);
  const noC = mig.replace(/--[^\n]*/g, '');

  it('existe, es aditiva (sin DROP) y define la función con la firma pedida', () => {
    expect(noC).toContain('CREATE OR REPLACE FUNCTION public.admin_hard_delete_user(');
    expect(noC).toContain('p_target_user_id uuid');
    expect(noC).toContain("p_reason text DEFAULT 'admin_reset'");
    expect(noC).toContain('RETURNS jsonb');
    expect(noC).toContain('SECURITY DEFINER');
    expect(noC).toContain("SET search_path TO 'public', 'auth', 'storage'");
    expect(noC).not.toMatch(/DROP\s+/i);
  });

  it('exige is_admin() y prohíbe auto-borrado; GRANT solo a authenticated/service_role', () => {
    expect(noC).toContain('public.is_admin()');
    expect(noC).toContain('auth.uid()');
    expect(noC).toContain('SELF_DELETE_BLOCKED');
    expect(noC).toContain('GRANT EXECUTE ON FUNCTION public.admin_hard_delete_user(uuid, text) TO authenticated');
    expect(noC).toContain('REVOKE EXECUTE ON FUNCTION public.admin_hard_delete_user(uuid, text) FROM PUBLIC, anon');
  });

  it('blindaje legal GoBD/eG: aborta con tramos, participaciones (libro de socios) o actas GoBD', () => {
    expect(noC).toContain('LEGAL_PROTECTION');
    expect(noC).toContain('public.participation_tranches');
    expect(noC).toContain('public.member_share_register');
    expect(noC).toContain('public.gobd_documents');
    expect(noC).toMatch(/baja legal\/anonimización/);
  });

  it('flag transaccional local + limpieza ordenada + auditoría JSON + borrado profiles/auth.users', () => {
    expect(noC).toContain("set_config('app.admin_hard_delete', 'on', true)");
    for (const tbl of ['p_ledger_events', 'p_lots', 'xp_award_log', 'user_xp', 'mycelium_edges',
                       'pool_counter_financing_ledger', 'cofounder_waitlist', 'genesis_quest_attempts',
                       'user_quest_responses', 'mission_unlock_log', 'user_unlock_slots',
                       'user_completed_unlocks', 'user_active_xp_boosts', 'user_purchases',
                       'land_dollar_tokens', 'users_roles']) {
      expect(noC).toContain(`DELETE FROM public.${tbl}`);
    }
    expect(noC).toContain('SET referrer_id = NULL');
    expect(noC).toContain('DELETE FROM storage.objects WHERE owner = v_target');
    expect(noC).toContain('INSERT INTO public.admin_audit_logs');
    expect(noC).toContain('DELETE FROM public.profiles WHERE id = v_target');
    expect(noC).toContain('DELETE FROM auth.users WHERE id = v_target');
    expect(noC).toContain("'ok', true");
  });
});

describe('EA13 — Botones admin «Eliminar usuario» con confirmación explícita', () => {
  it('UserManagement: botón + modal propio que llama a admin_hard_delete_user y refresca el listado', () => {
    const um = read('src/components/admin/UserManagement.jsx');
    expect(um).toContain("rpc('admin_hard_delete_user'");
    expect(um).toContain('p_target_user_id');
    expect(um).toContain('p_reason');
    expect(um).toContain('admin.hard_delete.confirm');
    expect(um).toContain('admin.hard_delete.gobd_note');
    expect(um).toContain('await fetchAllData()');
  });

  it('Phase10UserSuperAdmin: acción con confirmación inline y refresco del listado', () => {
    const ph = read('src/components/admin/phase10/Phase10UserSuperAdmin.jsx');
    expect(ph).toContain("'admin_hard_delete_user'");
    expect(ph).toContain('hardDeleteConfirm');
    expect(ph).toContain('admin.hard_delete.confirm');
    expect(ph).toContain('admin.hard_delete.gobd_note');
  });

  it('claves admin.hard_delete.* con paridad en los 4 idiomas', () => {
    const keys = ['btn', 'title', 'desc', 'gobd_note', 'reason_ph', 'confirm', 'cancel', 'ok', 'err', 'cannot_undo'];
    for (const lang of LANGS) {
      const hd = readJson(`src/locales/${lang}.json`).admin.hard_delete;
      for (const k of keys) expect(typeof hd?.[k], `${lang}:admin.hard_delete.${k}`).toBe('string');
    }
  });
});

describe('EA14 — fix admin_hard_delete_user: resiliente a tablas legacy eliminadas (42P01)', () => {
  const MIG14 = 'supabase/migrations/20261223140000_ea14_fix_admin_hard_delete_user.sql';
  const mig = read(MIG14);
  const noC = mig.replace(/--[^\n]*/g, '');

  it('ea14 existe, redefine la MISMA firma y permisos (ea13 ya aplicada en Staging queda intacta)', () => {
    expect(noC).toContain('CREATE OR REPLACE FUNCTION public.admin_hard_delete_user(');
    expect(noC).toContain('p_target_user_id uuid');
    expect(noC).toContain("p_reason text DEFAULT 'admin_reset'");
    expect(noC).toContain('RETURNS jsonb');
    expect(noC).toContain('SECURITY DEFINER');
    expect(noC).not.toMatch(/DROP\s+/i);
    expect(noC).toContain('GRANT EXECUTE ON FUNCTION public.admin_hard_delete_user(uuid, text) TO authenticated, service_role');
    expect(noC).toContain('REVOKE EXECUTE ON FUNCTION public.admin_hard_delete_user(uuid, text) FROM PUBLIC, anon');
    // ea13 NO se toca (ya aplicada en Staging)
    expect(read('supabase/migrations/20261223120000_ea13_admin_hard_delete_user.sql'))
      .toContain('DELETE FROM public.startnext_contributions');
  });

  it('cero SQL estático sobre tablas opcionales/legacy: to_regclass + information_schema.columns + EXECUTE format(...)', () => {
    expect(noC).toContain('to_regclass(format(');
    expect(noC).toContain('information_schema.columns');
    expect(noC).toMatch(/EXECUTE\s+format\s*\(/i);
    // sin DELETE estático sobre la tabla legacy eliminada
    expect(noC).not.toContain('DELETE FROM public.startnext_contributions');
    // ningún DELETE/UPDATE/SELECT estático sobre public.* salvo profiles (core)
    const staticOps = noC.match(/(?:DELETE\s+FROM|UPDATE|SELECT[\s\S]*?FROM)\s+public\.\w+/gi) || [];
    for (const op of staticOps) expect(op.toLowerCase(), op).toContain('public.profiles');
  });

  it('blindaje legal GoBD dinámico (omite tabla/columna inexistente sin 42P01/42703)', () => {
    expect(noC).toContain('LEGAL_PROTECTION');
    for (const t of ['participation_tranches', 'member_share_register', 'gobd_documents']) {
      expect(noC).toContain(`'${t}'`);
    }
    expect(noC).toMatch(/SELECT EXISTS \(SELECT 1 FROM public\.%I WHERE %I = \$1\)/);
  });

  it('barrido dinámico anti-FK (pg_constraint contype=f, confdeltype a/r): NULL en autoría, DELETE en datos propios', () => {
    expect(noC).toContain('pg_constraint');
    expect(noC).toContain("con.contype = 'f'");
    expect(noC).toMatch(/confdeltype\s+IN\s*\('a',\s*'r'\)/i);
    for (const col of ['referrer_id', 'invited_by', 'reviewed_by', 'approved_by', 'created_by',
                       'updated_by', 'resolved_by', 'admin_id', 'actor_id', 'processed_by']) {
      expect(noC).toContain(`'${col}'`);
    }
    expect(noC).toContain('UPDATE public.%I SET %I = NULL WHERE %I = $1');
    expect(noC).toContain('DELETE FROM public.%I WHERE %I = $1');
    expect(noC).toContain("set_config('app.admin_hard_delete', 'on', true)");
  });

  it('storage.objects protegido: allow_delete_query + EXCEPTION WHEN OTHERS + owner (uuid) / owner_id (text)', () => {
    expect(noC).toContain("set_config('storage.allow_delete_query', 'true', true)");
    expect(noC).toMatch(/EXCEPTION\s+WHEN\s+OTHERS\s+THEN/i);
    expect(noC).toContain("column_name = 'owner' AND data_type = 'uuid'");
    expect(noC).toContain("column_name = 'owner_id' AND data_type = 'text'");
    expect(noC).not.toMatch(/DELETE\s+FROM\s+storage\.objects\s+WHERE\s+owner\s*=/i);
  });

  it('mantiene auditoría JSON y borrado final profiles/auth.users', () => {
    expect(noC).toContain('INSERT INTO public.admin_audit_logs');
    expect(noC).toContain('DELETE FROM public.profiles WHERE id = v_target');
    expect(noC).toContain('DELETE FROM auth.users WHERE id = v_target');
    expect(noC).toContain("'ok', true");
  });

  it('i18n: línea «cannot be undone» traducida en ambos modales admin (sin literal hardcodeado)', () => {
    for (const f of ['src/components/admin/UserManagement.jsx', 'src/components/admin/phase10/Phase10UserSuperAdmin.jsx']) {
      const src = read(f);
      expect(src, f).toContain('admin.hard_delete.cannot_undo');
      expect(src, f).not.toContain('This cannot be undone.');
    }
    for (const lang of LANGS) {
      const v = readJson(`src/locales/${lang}.json`).admin.hard_delete.cannot_undo;
      expect(typeof v, `${lang}:admin.hard_delete.cannot_undo`).toBe('string');
    }
    expect(readJson('src/locales/es.json').admin.hard_delete.cannot_undo).toBe('Esta acción no se puede deshacer.');
  });
});
