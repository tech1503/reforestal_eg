/**
 * FASE S3 — Tests de contrato: migración
 * 20261201070000_s3_grant_r4_rls_and_xp_levels_admin.sql + frontend.
 *
 * Valida:
 *  - GRANT SELECT + políticas RLS SELECT idempotentes en
 *    user_completed_unlocks, user_unlock_slots y mycelium_edges
 *    (quita los últimos HTTP 403 42501).
 *  - Anti-Sybil en settle_mandatory_first_share con WELCOME_SPONSORSHIP_POOL:
 *    correo confirmado (auth.users.email_confirmed_at), un solo uso del
 *    fondo y community_pool_ledger fuera de la lista blanca.
 *  - Semillas fgo_xp_levels_table (cupo G1 de 5 a 100, 0 P por nivel) y
 *    fgo_daily_refresh_reward_xp con ON CONFLICT DO NOTHING.
 *  - get_user_xp_and_progression_summary ampliado (xp_levels_table,
 *    current_level_min_xp, next_level_min_xp, max/current_degree1_contacts,
 *    missed_micro_p_last_7d) y refresh_myzel_activity sin hardcode.
 *  - RPCs admin: admin_update_fgo_gamification_config (require_admin +
 *    admin_config_audit_log) y admin_get_recent_rewards_log.
 *  - Frontend: XpProgressionPanel en Quests/Referral/Dashboard, aviso
 *    missed_p_last_7d, fix del blur negativo y claves s3 en los 4 locales.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const MIG = 'supabase/migrations/20261201070000_s3_grant_r4_rls_and_xp_levels_admin.sql';

const mig = read(MIG);
const sinComentarios = mig.replace(/--[^\n]*/g, '');
const plano = sinComentarios.replace(/\s+/g, ' ');

const cuerpoFn = (nombre) => {
  const start = sinComentarios.indexOf(`FUNCTION public.${nombre}(`);
  expect(start).toBeGreaterThan(-1);
  const rest = sinComentarios.slice(start);
  const end = rest.search(/\n(REVOKE|GRANT|CREATE|ALTER|INSERT|UPDATE|DO)\b/);
  return end === -1 ? rest : rest.slice(0, end);
};

describe('S3 — Migración 20261201070000 (higiene y alcance estricto)', () => {
  it('existe, sin BOM, sin BEGIN/COMMIT, sin DROP TABLE y sin CREATE TABLE (fuera de comentarios)', () => {
    const buf = fs.readFileSync(path.join(ROOT, MIG));
    expect(buf[0]).not.toBe(0xEF);
    expect(buf[1]).not.toBe(0xBB);
    expect(buf[2]).not.toBe(0xBF);
    expect(mig).not.toMatch(/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/m);
    expect(sinComentarios).not.toMatch(/DROP\s+TABLE/i);
    expect(sinComentarios).not.toMatch(/CREATE\s+TABLE/i);
  });

  it('NO toca intocables: resolve_qr_code, generate-wallet-pass, APP_URL ni rutas QR reforest.al', () => {
    expect(sinComentarios).not.toContain('resolve_qr_code');
    expect(sinComentarios).not.toContain('generate-wallet-pass');
    expect(sinComentarios).not.toContain('APP_URL');
    expect(sinComentarios).not.toMatch(/reforest\.al\/(?!\s*$)/);
  });
});

describe('S3 — GRANT SELECT + RLS en las tablas R4 (quita 403 42501)', () => {
  it('concede GRANT SELECT a authenticated en user_completed_unlocks, user_unlock_slots y mycelium_edges', () => {
    expect(sinComentarios).toContain(
      'GRANT SELECT ON public.user_completed_unlocks, public.user_unlock_slots, public.mycelium_edges TO authenticated'
    );
  });

  it('asegura políticas RLS SELECT idempotentes con los USING correctos', () => {
    expect(plano).toContain(
      'CREATE POLICY "user_completed_unlocks_select_own_or_admin" ON public.user_completed_unlocks FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin())'
    );
    expect(plano).toContain(
      'CREATE POLICY "user_unlock_slots_select_own_or_admin" ON public.user_unlock_slots FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin())'
    );
    expect(plano).toContain(
      'CREATE POLICY "mycelium_edges_select_participant_or_admin" ON public.mycelium_edges FOR SELECT TO authenticated USING (user_low_id = auth.uid() OR user_high_id = auth.uid() OR public.is_admin())'
    );
    for (const t of ['user_completed_unlocks', 'user_unlock_slots', 'mycelium_edges']) {
      expect(plano).toContain(`FROM pg_policies WHERE schemaname = 'public' AND tablename = '${t}'`);
    }
  });
});

describe('S3 — Anti-Sybil en Weg X (settle_mandatory_first_share)', () => {
  it('exige correo confirmado y un solo uso de WELCOME_SPONSORSHIP_POOL, y bloquea community_pool_ledger', () => {
    const body = cuerpoFn('settle_mandatory_first_share');
    expect(body).toContain('extensions.digest(');
    expect(body).toContain('SET search_path = public');
    expect(body).toContain('SELECT email_confirmed_at INTO v_email_confirmed FROM auth.users WHERE id = v_uid');
    expect(body).toContain("'EMAIL_NOT_CONFIRMED_ANTI_SYBIL");
    expect(body).toContain("direction = 'MANDATORY_SHARE_SETTLEMENT_267BGB'");
    expect(body).toContain("'WELCOME_POOL_ALREADY_USED_ANTI_SYBIL");
    expect(body).toContain("v_src NOT IN ('SELF_PAYMENT', 'WELCOME_SPONSORSHIP_POOL')");
    expect(body).toContain('jamas community_pool_ledger');
    expect(body).not.toMatch(/INSERT\s+INTO\s+public\.community_pool_ledger/i);
    expect(sinComentarios).toContain('GRANT EXECUTE ON FUNCTION public.settle_mandatory_first_share(text, jsonb) TO authenticated, service_role');
  });
});

describe('S3 — Configuración FGO en system_rules_config (cero hardcode)', () => {
  it('siembra fgo_xp_levels_table (G1 de 5 a 100, sin P por nivel) y fgo_daily_refresh_reward_xp con ON CONFLICT DO NOTHING', () => {
    expect(sinComentarios).toContain("'fgo_xp_levels_table', 'fgo', NULL");
    expect(sinComentarios).toContain("'fgo_daily_refresh_reward_xp', 'fgo', 5, NULL");
    expect(sinComentarios).toMatch(/ON CONFLICT \(rule_key\) DO NOTHING/);
    // cupo G1 escalando de 5 a 100
    for (const n of [5, 20, 45, 80, 100]) {
      expect(sinComentarios).toContain(`'max_degree1_contacts', ${n}`);
    }
    for (const k of ['level', 'min_xp', 'max_degree1_contacts', 'unlock_summary_es', 'unlock_summary_de']) {
      expect(sinComentarios).toContain(`'${k}'`);
    }
  });

  it('refresh_myzel_activity lee la XP base de fgo_daily_refresh_reward_xp (sin hardcode de 10)', () => {
    const body = cuerpoFn('refresh_myzel_activity');
    expect(body).toContain("public.get_rule_num('fgo_daily_refresh_reward_xp')");
    expect(body).not.toMatch(/ROUND\(10 \* v_f\)/);
    expect(body).toContain('ROUND(v_base * v_f)::int');
  });

  it('get_max_degree1_contacts lee el cupo desde fgo_xp_levels_table', () => {
    const body = cuerpoFn('get_max_degree1_contacts');
    expect(body).toContain("public.get_rule_json('fgo_xp_levels_table')");
    expect(body).toContain("'max_degree1_contacts'");
  });

  it('myzel_distribute_activity registra d_myzel_applied por lote de actividad', () => {
    const body = cuerpoFn('myzel_distribute_activity');
    expect(body).toContain('UPDATE public.p_lots SET d_myzel_applied = v_d');
    expect(sinComentarios).toContain('ADD COLUMN IF NOT EXISTS d_myzel_applied numeric');
  });
});

describe('S3 — get_user_xp_and_progression_summary ampliado', () => {
  it('devuelve xp_levels_table, umbrales, cupo G1 y missed_micro_p_last_7d', () => {
    const body = cuerpoFn('get_user_xp_and_progression_summary');
    expect(body).toContain('SECURITY DEFINER');
    for (const k of ["'xp_levels_table'", "'current_level_min_xp'", "'next_level_min_xp'",
                     "'max_degree1_contacts'", "'current_degree1_contacts'",
                     "'missed_micro_p_last_7d'", "'missed_p_last_7d'"]) {
      expect(body).toContain(k);
    }
    expect(body).toContain("public.get_rule_json('fgo_xp_levels_table')");
    expect(body).toContain('public.get_max_degree1_contacts(v_uid)');
    expect(body).toContain('public.internal_degree1_count(v_uid)');
    expect(body).toContain("l.source_type = 'MYZEL_ACTIVITY'");
    expect(body).toContain("interval '7 days'");
    expect(sinComentarios).toContain('GRANT EXECUTE ON FUNCTION public.get_user_xp_and_progression_summary() TO authenticated, service_role');
  });
});

describe('S3 — RPCs admin FGO', () => {
  it('admin_update_fgo_gamification_config: require_admin + upsert en system_rules_config + auditoría', () => {
    const body = cuerpoFn('admin_update_fgo_gamification_config');
    expect(body).toContain('PERFORM public.require_admin()');
    expect(body).toContain('INSERT INTO public.system_rules_config');
    expect(body).toContain('ON CONFLICT (rule_key) DO UPDATE');
    expect(body).toContain('INSERT INTO public.admin_config_audit_log');
    expect(body).toContain("'fgo_gamification_config'");
    for (const k of ['fgo_genesis_quest_reward_p', 'fgo_genesis_quest_reward_xp', 'fgo_profile_complete_reward_p',
                     'fgo_profile_complete_reward_xp', 'fgo_daily_refresh_reward_xp',
                     'fgo_xp_levels_table', 'fgo_tier_thresholds', 'fgo_myzel_permeability_curve']) {
      expect(body).toContain(`'${k}'`);
    }
    expect(sinComentarios).toContain('GRANT EXECUTE ON FUNCTION public.admin_update_fgo_gamification_config(numeric, numeric, numeric, numeric, numeric, jsonb, jsonb, jsonb) TO authenticated, service_role');
  });

  it('admin_get_recent_rewards_log: require_admin + últimos lotes de p_lots con usuario, origen, P, estado y XP', () => {
    const body = cuerpoFn('admin_get_recent_rewards_log');
    expect(body).toContain('PERFORM public.require_admin()');
    expect(body).toContain('FROM public.p_lots');
    expect(body).toContain('LEFT JOIN public.profiles p ON p.id = l.user_id');
    for (const k of ["'user_id'", "'source_type'", "'points_p'", "'state'", "'xp_actual'"]) {
      expect(body).toContain(k);
    }
    expect(sinComentarios).toContain('GRANT EXECUTE ON FUNCTION public.admin_get_recent_rewards_log(int) TO authenticated, service_role');
  });
});

describe('S3 — Frontend e i18n', () => {
  it('EA13 — XpProgressionPanel se usa SOLO en /dashboard/skilltree (fuera de Dashboard/Quests/Referral)', () => {
    const panel = read('src/components/sections/XpProgressionPanel.jsx');
    expect(panel).toContain("supabase.rpc('get_user_xp_and_progression_summary')");
    expect(panel).toContain("supabase.rpc('refresh_myzel_activity'");
    expect(panel).toContain("s3.missed.notice");
    expect(panel).toContain('xp_levels_table');
    expect(panel).toContain('missed_p_last_7d');
    // EA13 — modo dual dentro del panel: en EA solo niveles XP + desbloqueos
    expect(panel).toContain('useSystemConfig()');
    expect(panel).toContain('isEarlyAccess');
    expect(panel).toContain('{!isEarlyAccess &&');
    const tree = read('src/components/sections/SkillTreeSection.jsx');
    expect(tree).toContain("import XpProgressionPanel from '@/components/sections/XpProgressionPanel'");
    expect(tree).toContain('<XpProgressionPanel');
    for (const f of ['src/components/sections/DashboardSection.jsx',
                     'src/components/sections/QuestsSection.jsx',
                     'src/components/sections/ReferralSection.jsx']) {
      expect(read(f)).not.toContain('<XpProgressionPanel');
    }
  });

  it('ReferralSection muestra el aviso missed junto al botón de actualización al 100 %', () => {
    const src = read('src/components/sections/ReferralSection.jsx');
    expect(src).toContain('missed_p_last_7d');
    expect(src).toContain('s3.missed.notice');
    expect(src).toContain('r4.myzel.perm_refresh');
  });

  it('DashboardSection corrige el blur negativo (filter sin overshoot de spring, mínimo blur(0px))', () => {
    const src = read('src/components/sections/DashboardSection.jsx');
    expect(src).toContain("filter: 'blur(8px)'");
    expect(src).toContain("filter: { duration: 0.45, ease: 'easeOut' }");
    expect(src).not.toMatch(/blur\(-/);
  });

  it('R4GamificationAdmin conecta el configurador global y la auditoría a los RPCs S3', () => {
    const src = read('src/components/admin/R4GamificationAdmin.jsx');
    expect(src).toContain("supabase.rpc('admin_update_fgo_gamification_config'");
    expect(src).toContain("supabase.rpc('admin_get_recent_rewards_log'");
    expect(src).toContain('s3.admin.cfg_title');
    expect(src).toContain('s3.admin.audit_title');
  });

  it('las claves s3 existen en los 4 locales y son strings', () => {
    for (const lang of ['es', 'de', 'en', 'fr']) {
      const tree = JSON.parse(read(`src/locales/${lang}.json`));
      expect(tree.s3).toBeTruthy();
      expect(typeof tree.s3.progression.title).toBe('string');
      expect(typeof tree.s3.missed.notice).toBe('string');
      expect(typeof tree.s3.admin.cfg_title).toBe('string');
      expect(typeof tree.s3.admin.audit_title).toBe('string');
    }
  });
});
