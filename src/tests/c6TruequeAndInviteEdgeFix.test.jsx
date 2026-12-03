/**
 * FASE C6 — Gate: fix crash DOM en TruequeSection, vinculación dinámica de
 * invitación (/:code → Golden Hour → Genesis → alta → mycelium_edges) y KPI
 * reactivo de permeabilidad en Mi Red.
 *
 * Valida contra la migración 20261201110000_c6_dynamic_invite_attribution_handoff.sql:
 *   - 0 usernames/emails/UUIDs de prueba hardcodeados, sin BOM, sin
 *     BEGIN/COMMIT, sin DROP TABLE, 0 tablas legacy.
 *   - Resolución case-insensitive del anfitrión (nickname / referral_code /
 *     short_code activo), arista simétrica LEAST/GREATEST origin 'INVITE',
 *     estado dinámico vía get_max_degree1_contacts, 0 P, sin auto-conexión.
 *   - Backfill genérico nickname = referral_code y aristas desde referrer_id /
 *     raw_user_meta_data.
 * Frontend:
 *   - TruequeSection: keys estables en carga vs. lista y textos dinámicos
 *     envueltos en <span> (anti removeChild).
 *   - signUp / complete_onboarding / complete_step3_rooting leen
 *     readAttribution() y pasan referrer_code / p_invite_code; el storage se
 *     limpia solo tras confirmación del backend (clearAttribution).
 *   - ReferralSection: KPI superior lee el mismo valor dinámico de
 *     get_myzel_permeability que la barra inferior + realtime sobre
 *     system_rules_config.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const MIG = 'supabase/migrations/20261201110000_c6_dynamic_invite_attribution_handoff.sql';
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

describe('C6 — Migración 20261201110000 (higiene, cero hardcode y blindaje)', () => {
  it('existe, sin BOM, sin BEGIN/COMMIT, sin DROP TABLE y 0 tablas legacy', () => {
    const buf = fs.readFileSync(path.join(ROOT, MIG));
    expect(buf[0]).not.toBe(0xEF);
    expect(mig).not.toMatch(/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/m);
    expect(sinComentarios).not.toMatch(/DROP\s+TABLE/i);
    expect(sinComentarios).not.toContain('ic_ledger');
    expect(sinComentarios).not.toContain('user_xp');
    expect(sinComentarios).not.toContain('subscriptions');
  });

  it('0 usernames, emails o UUIDs de cuentas de prueba hardcodeados', () => {
    const prohibido = /cotillon|gmail|hotmail|outlook|reforestal-qa|@[a-z0-9.-]+\.[a-z]{2,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    expect(prohibido.test(sinComentarios), `migración contiene dato de prueba: ${sinComentarios.match(prohibido)?.[0]}`).toBe(false);
  });

  it('resuelve el anfitrión case-insensitive por nickname / referral_code / short_code activo', () => {
    const c = cuerpoFn('internal_resolve_invite_host');
    expect(c).toContain('lower(btrim(p.nickname)) = lower(v_code)');
    expect(c).toContain('lower(btrim(p.referral_code)) = lower(v_code)');
    expect(c).toContain("t.status = 'active'");
    expect(c).toContain('lower(btrim(t.short_code)) = lower(v_code)');
    expect(c).toContain('SECURITY DEFINER');
    expect(c).toContain('SET search_path = public');
    expect(sinComentarios).toMatch(/REVOKE EXECUTE ON FUNCTION public\.internal_resolve_invite_host\(text\) FROM PUBLIC, anon, authenticated/);
  });

  it('complete_onboarding acepta p_invite_code opcional, fija referrer_id sin auto-conexión y asegura la arista INVITE (0 P)', () => {
    const c = cuerpoFn('complete_onboarding');
    expect(c).toContain('p_invite_code text DEFAULT NULL');
    expect(c).toContain('v_uid uuid := auth.uid()');
    expect(c).toContain('IF v_uid IS NULL THEN');
    expect(c).toContain('internal_resolve_invite_host(v_invite)');
    expect(c).toContain('v_host <> v_uid');
    expect(c).toContain('internal_insert_invite_edge(v_uid, v_host)');
    expect(sinComentarios).toContain('DROP FUNCTION IF EXISTS public.complete_onboarding(text)');
    expect(sinComentarios).toContain('GRANT EXECUTE ON FUNCTION public.complete_onboarding(text, text) TO authenticated, service_role');
  });

  it('complete_step3_rooting gana el parámetro opcional p_invite_code (overload) con arista INVITE y delegación', () => {
    const c = cuerpoFn('complete_step3_rooting');
    expect(c).toContain('p_invite_code text DEFAULT NULL');
    expect(c).toContain('v_uid uuid := auth.uid()');
    expect(c).toContain('internal_resolve_invite_host(v_code)');
    expect(c).toContain('v_host <> v_uid');
    expect(c).toContain('internal_insert_invite_edge(v_uid, v_host)');
    expect(c).toContain('public.complete_step3_rooting(');
    expect(sinComentarios).toContain('GRANT EXECUTE ON FUNCTION public.complete_step3_rooting(text, text, text, text, text) TO authenticated, service_role');
  });

  it('handle_new_user resuelve la invitación de la metadata vía el helper (incluye short_code)', () => {
    const c = cuerpoFn('handle_new_user');
    expect(c).toContain('internal_resolve_invite_host(v_invite)');
    expect(c).toContain('IF v_inviter = new.id THEN v_inviter := NULL');
    expect(c).toContain('internal_insert_invite_edge(new.id, v_inviter)');
  });

  it('backfill genérico: nickname = referral_code donde nickname IS NULL y aristas desde referrer_id / raw_user_meta_data', () => {
    expect(sinComentarios).toMatch(/SET nickname = p\.referral_code/);
    expect(sinComentarios).toContain('WHERE p.nickname IS NULL');
    expect(sinComentarios).toContain('p.referrer_id IS NOT NULL');
    expect(sinComentarios).toContain('auth.users');
    expect(sinComentarios).toContain("raw_user_meta_data->>'invite_code'");
    expect(sinComentarios).toContain('LEAST(p.id, p.referrer_id)');
    expect(sinComentarios).toContain('GREATEST(p.id, p.referrer_id)');
    // la arista hereda el contrato C1: estado dinámico según tope G1 y 0 P
    expect(mig).toContain('internal_insert_invite_edge');
    expect(mig).toMatch(/get_max_degree1_contacts/);
  });

  it('RLS estricto reafirmado en mycelium_edges', () => {
    expect(sinComentarios).toContain('ALTER TABLE public.mycelium_edges ENABLE ROW LEVEL SECURITY');
  });
});

describe('C6 — TruequeSection sin errores DOM (removeChild)', () => {
  const src = read('src/components/sections/TruequeSection.jsx');

  it('keys estables y distintos en el contenedor de carga vs. la vista lista', () => {
    expect(src).toContain('key="trueque-loading"');
    expect(src).toContain('key="trueque-catalog"');
  });

  it('textos dinámicos adyacentes a condicionales envueltos en <span> explícitos', () => {
    expect(src).toContain("<span>{t('common.loading', 'Cargando…')}</span>");
    expect(src).toContain('<span>{t(meta.labelKey, c)}</span>');
    expect(src).toContain("<span>{t(CATEGORY_META[p.category].labelKey, p.category)}</span>");
    // CTA de compra: icono + texto condicional dentro de un <span>
    expect(src).toMatch(/<span>\s*\{comingSoonPhysical\s*\?\s*t\('phase6\.trueque\.coming_soon'/);
    expect(src).toMatch(/<span>\s*\{comingSoonPhysical\s*\?\s*t\('phase6\.trueque\.coming_soon'[^]*?phase8\.trueque\.pay_eur_stripe/);
    expect(src).toContain("<span>{t('phase6.trueque.donate_cta', 'Aportar al fondo de padrinos')}</span>");
  });

  it('sigue sincronizado realtime con /admin (exchange_products) y saldos de FinancialContext', () => {
    expect(src).toContain("table: 'exchange_products'");
    expect(src).toContain("table: 'user_purchases'");
    expect(src).toContain('refreshFinancials');
    expect(src).toContain('useFinancial()');
  });
});

describe('C6 — Traspaso dinámico readAttribution() → alta → onboarding → mycelium_edges', () => {
  it('phase4Phygital expone clearAttribution (limpieza solo tras confirmación del backend)', () => {
    const u = read('src/utils/phase4Phygital.js');
    expect(u).toContain('export const clearAttribution');
    expect(u).toContain("sessionStorage.removeItem(ATTRIBUTION_KEY)");
    expect(u).toContain("localStorage.removeItem('reforestal_ref')");
  });

  it('signUp envía el código de invitación en la metadata (referrer_code/invite_code) leyendo readAttribution()', () => {
    const ctx = read('src/contexts/SupabaseAuthContext.jsx');
    expect(ctx).toContain("import { readAttribution, clearAttribution } from '@/utils/phase4Phygital'");
    expect(ctx).toContain('readAttribution()?.code');
    expect(ctx).toContain('supabase.auth.signUp({');
    expect(ctx).toContain('referral_code: cleanNickname');
    expect(ctx).toContain('referrer_code: referrerCode');
    expect(ctx).toContain('invite_code: referrerCode');
  });

  it('complete_onboarding recibe p_invite_code y limpia el storage solo tras éxito', () => {
    const ctx = read('src/contexts/SupabaseAuthContext.jsx');
    expect(ctx).toMatch(/rpc\('complete_onboarding',\s*\{[^]*?p_invite_code: inviteCode/);
    expect(ctx).toMatch(/if \(error\) throw error;\s*if \(data\) clearAttribution\(\);/);
  });

  it('el formulario de alta (AuthScreen) lee readAttribution() y lo entrega a signUp', () => {
    const a = read('src/components/AuthScreen.jsx');
    expect(a).toContain("import { readAttribution } from '@/utils/phase4Phygital'");
    expect(a).toContain('readAttribution()?.code || null');
    expect(a).toContain('signUp(email, password, name, nickname, inviteCode)');
  });

  it('processReferralOnSignup pasa p_sponsor_code + p_invite_code y limpia solo con data.ok', () => {
    const r = read('src/services/referralService.js');
    expect(r).toContain("import { readAttribution, clearAttribution } from '@/utils/phase4Phygital'");
    expect(r).toContain('readAttribution()?.code');
    expect(r).toContain('p_sponsor_code: code');
    expect(r).toContain('p_invite_code: code');
    expect(r).toMatch(/if \(data\?\.ok\) \{[^]*?clearAttribution\(\);/);
    // no limpia antes de la confirmación del backend
    expect(r).not.toMatch(/localStorage\.removeItem\('reforestal_ref'\)/);
  });

  it('completeStep3Rooting (phygitalService) reenvía p_invite_code', () => {
    const p = read('src/services/phygitalService.js');
    expect(p).toContain('inviteCode = null');
    expect(p).toContain('p_invite_code: inviteCode');
  });
});

describe('C6 — KPI reactivo de permeabilidad en ReferralSection', () => {
  const src = read('src/components/sections/ReferralSection.jsx');

  it('la tarjeta KPI superior usa el mismo valor dinámico de get_myzel_permeability que la barra inferior', () => {
    expect(src).toContain("rpc('get_myzel_permeability', { p_user_id: user.id })");
    // una sola derivación compartida: permPct alimenta KPI y Progress
    expect(src).toContain('const permPct = Math.max(0, Math.min(100, Math.round(Number(p2p.perm) * 100)))');
    expect(src).toMatch(/stat_perm[\s\S]*?value: permPct, suffix: ' %'/);
    expect(src).toContain('<Progress value={permPct}');
    expect(src).toContain("{permPct} %");
    // el KPI ya no pasa el string "N %" por formatNumber (eso devolvía '0')
    expect(src).toContain("typeof stat.value === 'number' ? formatNumber(stat.value) : stat.value");
    expect(src).not.toMatch(/value: `\$\{permPct\} %`/);
  });

  it('sin ningún porcentaje hardcodeado en la tarjeta KPI', () => {
    const kpi = src.slice(src.indexOf('stat_allies'), src.indexOf('].map((stat, index)'));
    expect(kpi).not.toMatch(/value:\s*['"`]?(0|100)\s*%?['"`]?/);
  });

  it('refresco por foco y realtime cuando /admin toca system_rules_config', () => {
    expect(src).toContain("window.addEventListener('focus', onFocus)");
    expect(src).toMatch(/table: 'system_rules_config'/, );
    expect(src).toContain("table: 'mycelium_edges'");
  });
});
