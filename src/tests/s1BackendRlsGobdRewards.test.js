/**
 * FASE S1 — Tests de contrato (solo backend): migración
 * 20261201060000_s1_fix_rls_gobd_and_quest_rewards.sql
 *
 * Valida:
 *  - GRANT SELECT + políticas RLS SELECT en p_ledger_events, p_lots,
 *    digital_shop_catalog y unlock_nodes_catalog (quita 403 42501).
 *  - pgcrypto en schema extensions y extensions.digest(...) en TODAS las
 *    funciones R2/R3/R5 que usaban digest(...) (quita 404 42883).
 *  - Genesis Quest y Perfil reconectados al motor FGO: P solo vía
 *    internal_issue_p_lot('GENESIS_QUEST'/'PROFILE_COMPLETION') en el ledger
 *    de 4 estados (UNMATURED, 1 P = 1.000 Micro-P, sin multiplicador sobre P),
 *    XP vía ROUND(base_xp * F_eff) sobre profiles.xp + last_qualified_activity_at,
 *    0 tablas legacy de recompensa, idempotente 1 entrega por usuario, todo
 *    leído de system_rules_config (fgo_genesis_quest_reward_p/xp,
 *    fgo_profile_complete_reward_p/xp con ON CONFLICT DO NOTHING).
 *  - get_user_xp_and_progression_summary() SECURITY DEFINER con el desglose
 *    completo (m_stufe, b_synergie, b_shop, f_cap, D_Myzel, flags).
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const MIG = 'supabase/migrations/20261201060000_s1_fix_rls_gobd_and_quest_rewards.sql';

const mig = read(MIG);
const sinComentarios = mig.replace(/--[^\n]*/g, '');
const plano = sinComentarios.replace(/\s+/g, ' ');

/** Extrae el bloque de una función SQL de la migración (hasta el siguiente CREATE/REVOKE/GRANT/ALTER/INSERT/UPDATE/DO a columna 0). */
const cuerpoFn = (nombre) => {
  const start = sinComentarios.indexOf(`FUNCTION public.${nombre}(`);
  expect(start).toBeGreaterThan(-1);
  const rest = sinComentarios.slice(start);
  const end = rest.search(/\n(REVOKE|GRANT|CREATE|ALTER|INSERT|UPDATE|DO)\b/);
  return end === -1 ? rest : rest.slice(0, end);
};

const FNS_DIGEST = [
  'settle_mandatory_first_share', 'create_participation_tranche', 'internal_settle_tranche_installment',
  'convert_weg_b_to_shares', 'amortize_tranche_weg_a',
  'get_gobd_documents_archive', 'verify_gobd_document_hash',
  'admin_transfer_share_credit', 'admin_register_member_termination',
  'admin_settle_member_termination', 'admin_publish_fgo_notice',
];

describe('S1 — Migración 20261201060000 (higiene y alcance estricto)', () => {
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

describe('S1 — Permisos SELECT + RLS (quita 403 42501)', () => {
  it('concede GRANT SELECT a authenticated en las 4 tablas FGO', () => {
    expect(sinComentarios).toContain(
      'GRANT SELECT ON public.p_ledger_events, public.digital_shop_catalog, public.unlock_nodes_catalog, public.p_lots TO authenticated'
    );
  });

  it('asegura políticas RLS SELECT idempotentes (guardia pg_policies) con los USING correctos', () => {
    expect(plano).toContain(
      'CREATE POLICY "p_ledger_events_select_own_or_admin" ON public.p_ledger_events FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin())'
    );
    expect(plano).toContain(
      'CREATE POLICY "p_lots_select_own_or_admin" ON public.p_lots FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin())'
    );
    expect(plano).toContain(
      'CREATE POLICY "digital_shop_catalog_select_active_or_admin" ON public.digital_shop_catalog FOR SELECT TO authenticated USING (is_active = true OR public.is_admin())'
    );
    expect(plano).toContain(
      'CREATE POLICY "unlock_nodes_catalog_select_active_or_admin" ON public.unlock_nodes_catalog FOR SELECT TO authenticated USING (is_active = true OR public.is_admin())'
    );
    for (const t of ['p_ledger_events', 'p_lots', 'digital_shop_catalog', 'unlock_nodes_catalog']) {
      expect(plano).toContain(`FROM pg_policies WHERE schemaname = 'public' AND tablename = '${t}'`);
    }
  });
});

describe('S1 — pgcrypto / extensions.digest en GoBD y R2/R3/R5 (quita 404 42883)', () => {
  it('asegura la extensión pgcrypto en el schema extensions', () => {
    expect(sinComentarios).toContain('CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions');
  });

  it('las 11 funciones que usaban digest(...) quedan redefinidas solo con extensions.digest(...)', () => {
    for (const fn of FNS_DIGEST) {
      const body = cuerpoFn(fn);
      expect(body).toContain('extensions.digest(');
      const sinPrefijo = body.replace(/extensions\.digest\(/g, '');
      expect(sinPrefijo).not.toMatch(/digest\(/);
      // sigue fijada a search_path = public: el prefijo extensions. es lo que la salva
      expect(body).toContain('SET search_path = public');
    }
  });

  it('GoBD usa exactamente extensions.digest(convert_to(payload_json::text, \'UTF8\'), \'sha256\')', () => {
    const archive = cuerpoFn('get_gobd_documents_archive');
    expect(archive).toContain("extensions.digest(convert_to(g.payload_json::text, 'UTF8'), 'sha256')");
    const verify = cuerpoFn('verify_gobd_document_hash');
    expect(verify).toContain("extensions.digest(convert_to(v_doc.payload_json::text, 'UTF8'), 'sha256')");
  });
});

describe('S1 — Recompensas Genesis/Perfil reconectadas al motor FGO (0 tablas legacy)', () => {
  it('siembra las 4 claves de recompensa en system_rules_config con ON CONFLICT DO NOTHING', () => {
    for (const k of ['fgo_genesis_quest_reward_p', 'fgo_genesis_quest_reward_xp',
                     'fgo_profile_complete_reward_p', 'fgo_profile_complete_reward_xp']) {
      expect(sinComentarios).toContain(`'${k}', 'fgo'`);
    }
    expect(sinComentarios).toMatch(/ON CONFLICT \(rule_key\) DO NOTHING/);
  });

  it('añade xp y flags de recompensa a profiles (idempotente)', () => {
    expect(sinComentarios).toContain('ADD COLUMN IF NOT EXISTS xp integer NOT NULL DEFAULT 0');
    expect(sinComentarios).toContain('ADD COLUMN IF NOT EXISTS genesis_quest_completed boolean NOT NULL DEFAULT false');
    expect(sinComentarios).toContain('ADD COLUMN IF NOT EXISTS profile_bonus_claimed boolean NOT NULL DEFAULT false');
  });

  it('submit_genesis_quest emite P solo vía internal_issue_p_lot(...\'GENESIS_QUEST\'...) y XP con ROUND(base*F_eff)', () => {
    const body = cuerpoFn('submit_genesis_quest');
    expect(body).toContain("public.get_rule_num('fgo_genesis_quest_reward_p')");
    expect(body).toContain("public.get_rule_num('fgo_genesis_quest_reward_xp')");
    expect(body).toContain("public.get_rule_num('fgo_micro_p_per_p')");
    expect(body).toMatch(/internal_issue_p_lot\(p_user_id, v_micro_p, 'GENESIS_QUEST', NULL, true\)/);
    expect(body).toContain("public.get_effective_xp_multiplier(p_user_id) ->> 'f_eff'");
    expect(body).toContain('ROUND(v_reward_xp * v_f)::int');
    expect(body.replace(/\s+/g, ' ')).toMatch(/UPDATE public\.profiles SET xp = COALESCE\(xp, 0\) \+ v_xp/);
    expect(body).toContain('last_qualified_activity_at = NOW()');
    // idempotencia: 1 sola entrega por usuario, anclada al ledger de 4 estados
    expect(body).toContain("source_type = 'GENESIS_QUEST'");
    expect(body).toMatch(/'status', 'duplicate'/);
    // 0 tablas legacy de recompensa
    expect(body).not.toContain('ic_ledger');
    expect(body).not.toContain('ic_emission_idempotency');
    expect(body).not.toMatch(/INTO\s+public\.impact_credits/);
    expect(body).not.toContain('pool_counter_financing_ledger');
    // misma firma que el frontend
    expect(sinComentarios).toContain('FUNCTION public.submit_genesis_quest(');
    expect(sinComentarios).toContain('GRANT EXECUTE ON FUNCTION public.submit_genesis_quest(uuid,text,text,text,jsonb) TO authenticated, service_role');
  });

  it('complete_onboarding emite P solo vía internal_issue_p_lot(...\'PROFILE_COMPLETION\'...) y XP con F_eff, idempotente', () => {
    const body = cuerpoFn('complete_onboarding');
    expect(body).toContain("public.get_rule_num('fgo_profile_complete_reward_p')");
    expect(body).toContain("public.get_rule_num('fgo_profile_complete_reward_xp')");
    expect(body).toMatch(/internal_issue_p_lot\(v_uid, v_micro_p, 'PROFILE_COMPLETION', NULL, true\)/);
    expect(body).toContain('ROUND(v_reward_xp * v_f)::int');
    expect(body.replace(/\s+/g, ' ')).toMatch(/UPDATE public\.profiles SET xp = COALESCE\(xp, 0\) \+ v_xp/);
    expect(body).toContain('profile_bonus_claimed = true');
    expect(body).toContain('last_qualified_activity_at = NOW()');
    expect(body).toContain("source_type = 'PROFILE_COMPLETION'");
    expect(body).toMatch(/'status', 'duplicate'/);
    expect(body).not.toContain('ic_ledger');
    expect(body).not.toContain('ic_emission_idempotency');
    expect(body).not.toMatch(/INTO\s+public\.impact_credits/);
    expect(sinComentarios).toContain('GRANT EXECUTE ON FUNCTION public.complete_onboarding(text) TO authenticated, service_role');
  });

  it('get_user_xp_and_progression_summary() SECURITY DEFINER devuelve el desglose completo en una llamada', () => {
    const body = cuerpoFn('get_user_xp_and_progression_summary');
    expect(body).toContain('SECURITY DEFINER');
    for (const k of ["'xp'", "'xp_level'", "'xp_next_level_threshold'", "'effective_multiplier'",
                     "'d_myzel_permeability'", "'genesis_quest_completed'", "'profile_bonus_claimed'"]) {
      expect(body).toContain(k);
    }
    for (const k of ["'m_stufe'", "'b_synergie'", "'b_shop'", "'f_cap'", "'f_eff'"]) {
      expect(body).toContain(k);
    }
    expect(body).toContain('public.get_effective_xp_multiplier(v_uid)');
    expect(body).toContain('public.get_myzel_permeability(v_uid)');
    expect(body).toContain('public.xp_level_thresholds');
    expect(sinComentarios).toContain('GRANT EXECUTE ON FUNCTION public.get_user_xp_and_progression_summary() TO authenticated, service_role');
  });
});
