/**
 * FASE C1 — Gate de alta 100 % FGO + corte legacy en /admin e inicio:
 *  - Migración 20261201080000_c1_clean_new_user_signup_and_invite_edge.sql:
 *    handle_new_user con nickname/referral_code siempre poblados y short_code
 *    de land_dollar_tokens sincronizado; arista mycelium_edges INVITE
 *    simétrica (LEAST/GREATEST, origin 'INVITE', ACTIVE/PENDING según el tope
 *    G1 del invitador vía get_max_degree1_contacts, ON CONFLICT DO NOTHING)
 *    con 0 P por invitación; complete_onboarding re-sincroniza y asegura la
 *    arista; trigger AFTER en profiles cubre complete_step3_rooting.
 *    PROHIBIDO puentear desde ic_ledger o user_xp (0 referencias).
 *  - AdminDashboard.jsx sin las 5 pestañas legacy del menú.
 *  - AdminOverview.jsx y UserManagement.jsx con 0 referencias a
 *    support_levels / support_benefits / user_benefits.
 *  - DashboardSection.jsx: Land-Dollar Activo vía profile?.nickname ||
 *    profile?.referral_code + los 3 RPCs FGO, sin lecturas legacy.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const MIG = 'supabase/migrations/20261201080000_c1_clean_new_user_signup_and_invite_edge.sql';
const mig = read(MIG);
const sinComentarios = mig.replace(/--[^\n]*/g, '');

/** Extrae el cuerpo de una función SQL (hasta la siguiente sentencia top-level). */
const cuerpoFn = (nombre) => {
  const start = sinComentarios.indexOf(`FUNCTION public.${nombre}(`);
  expect(start).toBeGreaterThan(-1);
  const rest = sinComentarios.slice(start);
  const end = rest.search(/\n(REVOKE|GRANT|CREATE|ALTER|INSERT|UPDATE|DO|DROP)\b/);
  return end === -1 ? rest : rest.slice(0, end);
};

describe('C1 — Migración 20261201080000 (higiene y cero puentes legacy)', () => {
  it('existe, sin BOM, sin BEGIN/COMMIT y sin DROP TABLE (fuera de comentarios)', () => {
    const buf = fs.readFileSync(path.join(ROOT, MIG));
    expect(buf[0]).not.toBe(0xEF);
    expect(mig).not.toMatch(/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/m);
    expect(sinComentarios).not.toMatch(/DROP\s+TABLE/i);
  });

  it('NO crea puentes desde ic_ledger ni user_xp (prohibido en C1)', () => {
    expect(sinComentarios).not.toContain('ic_ledger');
    expect(sinComentarios).not.toContain('user_xp');
  });

  it('handle_new_user puebla siempre nickname + referral_code y sincroniza el short_code de land_dollar_tokens', () => {
    const c = cuerpoFn('handle_new_user');
    expect(c).toContain('nickname');
    expect(c).toContain('referral_code');
    expect(c).toContain('internal_sync_land_dollar_short_code');
    expect(sinComentarios).toContain('CREATE TRIGGER on_auth_user_created');
    expect(sinComentarios).toMatch(/AFTER INSERT ON auth\.users/);
  });

  it('complete_onboarding sincroniza nickname/referral_code/short_code y asegura la arista INVITE', () => {
    const c = cuerpoFn('complete_onboarding');
    expect(c).toContain('internal_sync_land_dollar_short_code');
    expect(c).toContain('internal_insert_invite_edge');
    expect(c).toContain('referrer_id');
    expect(c).toContain('nickname');
    expect(sinComentarios).toContain('GRANT EXECUTE ON FUNCTION public.complete_onboarding(text) TO authenticated, service_role');
  });

  it('arista INVITE simétrica: LEAST/GREATEST, origin INVITE, ACTIVE/PENDING según tope G1, ON CONFLICT DO NOTHING y 0 P', () => {
    const c = cuerpoFn('internal_insert_invite_edge');
    expect(c).toContain('LEAST(p_user_id, p_inviter_id)');
    expect(c).toContain('GREATEST(p_user_id, p_inviter_id)');
    expect(c).toContain("'INVITE'");
    expect(c).toContain('CASE WHEN public.internal_degree1_count(p_inviter_id) < public.get_max_degree1_contacts(p_inviter_id)');
    expect(c).toContain("THEN 'ACTIVE' ELSE 'PENDING' END");
    expect(c).toContain('ON CONFLICT DO NOTHING');
    expect(c).toContain("'points_emitted', 0");
    expect(c).not.toContain('internal_issue_p_lot');
    expect(c).not.toContain('p_lots');
  });

  it('trigger AFTER en profiles asegura la arista cuando referrer_id se fija (p. ej. complete_step3_rooting)', () => {
    expect(sinComentarios).toContain('CREATE TRIGGER trg_profiles_mycelium_invite_edge');
    expect(sinComentarios).toMatch(/AFTER INSERT OR UPDATE OF referrer_id ON public\.profiles/);
  });

  it('los helpers son SECURITY DEFINER con search_path = public y revocan a PUBLIC/anon/authenticated', () => {
    for (const fn of ['internal_insert_invite_edge', 'internal_sync_land_dollar_short_code', 'handle_profile_referrer_edge']) {
      const cuerpo = cuerpoFn(fn);
      expect(cuerpo).toContain('SECURITY DEFINER');
      expect(cuerpo).toContain('SET search_path = public');
    }
    expect(sinComentarios).toMatch(/REVOKE EXECUTE ON FUNCTION public\.internal_insert_invite_edge\(uuid, uuid\) FROM PUBLIC, anon, authenticated/);
    expect(sinComentarios).toMatch(/REVOKE EXECUTE ON FUNCTION public\.internal_sync_land_dollar_short_code\(uuid, text\) FROM PUBLIC, anon, authenticated/);
  });

  it('da lectura admin (is_admin) a las Dos Cajas para el overview FGO', () => {
    expect(sinComentarios).toContain('GRANT SELECT ON public.community_pool_ledger, public.welcome_sponsorship_pool TO authenticated');
    expect(sinComentarios).toContain('community_pool_ledger_select_admin');
    expect(sinComentarios).toContain('welcome_sponsorship_pool_select_admin');
  });
});

describe('C1 — Corte de pestañas legacy en AdminDashboard.jsx', () => {
  const dash = read('src/components/admin/AdminDashboard.jsx');

  it('ausentes las 5 pestañas duplicadas/obsoletas del menú lateral', () => {
    for (const id of ['coop_socios', 'coop_xplevels', 'coop_visibility', 'coop_pioneers', 'validation']) {
      expect(dash).not.toContain(`id: '${id}'`);
      expect(dash).not.toContain(`'${id}'`);
    }
    for (const comp of ['Phase7SociosBatch', 'Phase95XpLevels', 'Phase10ModuleVisibility', 'Phase7Pioneers', 'SystemValidationReport']) {
      expect(dash).not.toContain(comp);
    }
  });

  it('se conservan las pestañas vivas FGO y los intocables del panel', () => {
    for (const id of ['overview', 'users', 'logs', 'coop_board_r5', 'coop_r4', 'coop_qr_tokens', 'coop_superadmin']) {
      expect(dash).toContain(`id: '${id}'`);
    }
  });
});

describe('C1 — Corte legacy en AdminOverview.jsx y UserManagement.jsx', () => {
  it('0 referencias a support_levels / support_benefits / user_benefits', () => {
    for (const f of ['src/components/admin/AdminOverview.jsx', 'src/components/admin/UserManagement.jsx']) {
      const src = read(f);
      expect(src).not.toContain('support_levels');
      expect(src).not.toContain('support_benefits');
      expect(src).not.toContain('user_benefits');
    }
  });

  it('AdminOverview mide 100 % FGO en vivo: socios por estado, Land-Dollars activos, Puntos emitidos (p_lots) y las Dos Cajas', () => {
    const ov = read('src/components/admin/AdminOverview.jsx');
    expect(ov).toContain("from('profiles')");
    expect(ov).toContain('coop_membership_status');
    expect(ov).toContain('PROSPECT');
    expect(ov).toContain('ACTIVE_MEMBER');
    expect(ov).toContain("from('land_dollar_tokens')");
    expect(ov).toContain("from('p_lots')");
    expect(ov).toContain('micro_p_initial');
    expect(ov).toContain("from('community_pool_ledger')");
    expect(ov).toContain("from('welcome_sponsorship_pool')");
  });
});

describe('C1 — DashboardSection: Land-Dollar Activo limpio y solo RPCs FGO', () => {
  it('resuelve profile?.nickname || profile?.referral_code con get_member_share_summary / get_p_wallet_summary / get_user_xp_and_progression_summary', () => {
    const dash = read('src/components/sections/DashboardSection.jsx');
    expect(dash).toContain('profile?.nickname || profile?.referral_code');
    expect(dash).toContain("rpc('get_member_share_summary')");
    expect(dash).toContain("rpc('get_p_wallet_summary')");
    expect(dash).toContain("rpc('get_user_xp_and_progression_summary')");
    expect(dash).not.toContain('support_levels');
    expect(dash).not.toContain('user_benefits');
    expect(dash).not.toContain('ic_ledger');
  });
});

describe('C1 — Locales admin.c1 en los 4 idiomas (0 §, paridad de claves)', () => {
  const LANGS = ['de', 'es', 'en', 'fr'];
  const KEYS = ['socios_total', 'socios_prospect', 'socios_active', 'land_dollars_activos', 'puntos_emitidos',
    'caja_comunitaria', 'caja_bienvenida', 'socios_por_estado', 'dos_cajas', 'estado_socio', 'sin_datos'];

  it('las claves admin.c1 existen como string en de/es/en/fr y ninguna contiene §', () => {
    for (const lang of LANGS) {
      const j = JSON.parse(read(`src/locales/${lang}.json`));
      expect(j.admin).toBeTruthy();
      expect(j.admin.c1).toBeTruthy();
      for (const k of KEYS) {
        expect(typeof j.admin.c1[k]).toBe('string');
        expect(j.admin.c1[k]).not.toContain('§');
      }
    }
  });
});
