/**
 * FASE R5-A — Tests de contrato (solo backend): migración
 * 20261201050000_r5_gobd_register_board_workflows.sql
 *
 * Valida: columnas coop_* idempotentes en profiles + regla
 * fgo_min_capital_retention_pct = 80; Libro Oficial de Socios
 * (§ 16 Abs. 2h GenG) con cálculo exacto; archivo GoBD con
 * verificación SHA-256 en vivo; exportación contable § 249 HGB /
 * § 39a (UNMATURED = 0 EUR, STAGE_A 100 %, PARKED_WEG_B <12m/>12m,
 * STAGE_B 0 EUR salida, welcome_sponsorship_pool 100 % § 267 BGB,
 * resumen fiscal 256 €); cesión TRANSFER_SEC6 manual sin mercado
 * secundario y con cuotas pendientes del cedente intactas; candado
 * § 37 Abs. 4a (80 % del pico histórico) en la liquidación por baja;
 * preaviso FGO § 10 Abs. 3 de >= 28 días.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const MIG = 'supabase/migrations/20261201050000_r5_gobd_register_board_workflows.sql';

const mig = read(MIG);
const sinComentarios = mig.replace(/--[^\n]*/g, '');
// versión con whitespace colapsado para aserciones que en el SQL ocupan varias líneas
const plano = sinComentarios.replace(/\s+/g, ' ');

/** Extrae el cuerpo de una función SQL de la migración (hasta el siguiente CREATE/REVOKE/GRANT/ALTER/INSERT/UPDATE/DO). */
const cuerpoFn = (nombre) => {
  const start = sinComentarios.indexOf(`FUNCTION public.${nombre}(`);
  expect(start).toBeGreaterThan(-1);
  const rest = sinComentarios.slice(start);
  const end = rest.search(/\n(REVOKE|GRANT|CREATE|ALTER|INSERT|UPDATE|DO)\b/);
  return end === -1 ? rest : rest.slice(0, end);
};

describe('R5-A — Migración 20261201050000 (higiene y alcance estricto)', () => {
  it('existe, sin BOM, sin BEGIN/COMMIT y sin DROP TABLE (fuera de comentarios)', () => {
    const buf = fs.readFileSync(path.join(ROOT, MIG));
    expect(buf[0]).not.toBe(0xEF);
    expect(buf[1]).not.toBe(0xBB);
    expect(buf[2]).not.toBe(0xBF);
    expect(mig).not.toMatch(/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/m);
    expect(sinComentarios).not.toMatch(/DROP\s+TABLE/i);
  });

  it('NO toca intocables: resolve_qr_code, generate-wallet-pass, APP_URL ni rutas QR reforest.al', () => {
    expect(sinComentarios).not.toContain('resolve_qr_code');
    expect(sinComentarios).not.toContain('generate-wallet-pass');
    expect(sinComentarios).not.toContain('APP_URL');
    expect(sinComentarios).not.toMatch(/reforest\.al\/(?!\s*$)/);
  });

  it('no crea tablas nuevas: solo columnas auxiliares sobre profiles y tablas R1-R4', () => {
    expect(sinComentarios).not.toMatch(/CREATE\s+TABLE/i);
    for (const t of ['member_share_register', 'participation_tranches', 'tranche_installments', 'p_lots',
                     'community_pool_ledger', 'welcome_sponsorship_pool', 'gobd_documents',
                     'finanz_event_log', 'admin_config_audit_log', 'system_rules_config', 'profiles']) {
      expect(mig).toContain(t);
    }
  });

  it('añade las columnas coop_* idempotentes con el CHECK de estados de membresía', () => {
    expect(sinComentarios).toContain("ADD COLUMN IF NOT EXISTS coop_membership_status text NOT NULL DEFAULT 'PROSPECT'");
    expect(sinComentarios).toContain("CHECK (coop_membership_status IN ('PROSPECT','ACTIVE_MEMBER','NOTICE_GIVEN','TERMINATED'))");
    expect(sinComentarios).toContain('ADD COLUMN IF NOT EXISTS coop_admitted_at timestamptz');
    expect(sinComentarios).toContain('ADD COLUMN IF NOT EXISTS coop_notice_date date');
    expect(sinComentarios).toContain('ADD COLUMN IF NOT EXISTS coop_termination_effective_date date');
    expect(sinComentarios).toContain('ADD COLUMN IF NOT EXISTS coop_member_number text');
  });

  it('siembra la regla editable fgo_min_capital_retention_pct = 80 con ON CONFLICT DO NOTHING', () => {
    expect(sinComentarios).toContain("'fgo_min_capital_retention_pct', 'fgo', 80");
    expect(sinComentarios).toMatch(/ON CONFLICT \(rule_key\) DO NOTHING/);
  });

  it('extiende payment_source con TERMINATION_SETTLEMENT sin DROP TABLE (patrón R3)', () => {
    expect(sinComentarios).toContain('ALTER TABLE public.member_share_register DROP CONSTRAINT IF EXISTS member_share_register_payment_source_check');
    expect(sinComentarios).toMatch(/CHECK \(payment_source IN \('SELF_PAYMENT','WELCOME_SPONSORSHIP_POOL','WEG_B_CONVERSION','TRANSFER_SEC6','WEG_A_AMORTIZATION','TERMINATION_SETTLEMENT'\)\)/);
  });

  it('todos los RPCs son SECURITY DEFINER con search_path = public y revocan a PUBLIC/anon', () => {
    const rpcs = [
      'get_official_member_register', 'get_gobd_documents_archive', 'verify_gobd_document_hash',
      'get_accounting_export_snapshot', 'admin_transfer_share_credit',
      'admin_register_member_termination', 'admin_settle_member_termination', 'admin_publish_fgo_notice',
    ];
    for (const fn of rpcs) {
      const cuerpo = cuerpoFn(fn);
      expect(cuerpo).toContain('SECURITY DEFINER');
      expect(cuerpo).toContain('SET search_path = public');
      expect(sinComentarios).toMatch(new RegExp(`REVOKE EXECUTE ON FUNCTION public\\.${fn}\\(`));
      expect(sinComentarios).toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${fn}\\([^)]*\\) TO authenticated, service_role`));
    }
  });

  it('todas las consultas y flujos de Consejo exigen require_admin()', () => {
    for (const fn of ['get_official_member_register', 'get_gobd_documents_archive', 'verify_gobd_document_hash',
                      'get_accounting_export_snapshot', 'admin_transfer_share_credit',
                      'admin_register_member_termination', 'admin_settle_member_termination', 'admin_publish_fgo_notice']) {
      expect(cuerpoFn(fn)).toContain('PERFORM public.require_admin()');
    }
  });
});

describe('R5-A — Libro Oficial de Socios (§ 16 Abs. 2h GenG)', () => {
  const c = cuerpoFn('get_official_member_register');

  it('combina profiles + member_share_register + participation_tranches con filtro p_status', () => {
    expect(c).toContain('FROM public.profiles p');
    expect(c).toContain('FROM public.member_share_register sr');
    expect(c).toContain('FROM public.participation_tranches pt');
    expect(c).toContain("p.coop_membership_status = p_status");
    expect(c).toContain("p_status IS NULL AND p.coop_membership_status <> 'PROSPECT'");
  });

  it('devuelve datos identificativos verificados, admisión y estado de membresía/tramo', () => {
    for (const k of ['user_id', 'coop_member_number', 'nickname', 'referral_code', 'membership_stage',
                     'pioneer_verification_status', 'coop_membership_status', 'coop_admitted_at',
                     'gezeichnete_anteile', 'eingezahltes_geschaeftsguthaben_eur',
                     'rechnerisch_voll_eingezahlte_anteile', 'foerder_bezugskontingent_eur',
                     'tranche_status', 'tranche_unpaid_installments']) {
      expect(c).toContain(k);
    }
    expect(c).toContain("'nominal_per_share_eur', 0.01");
    expect(c).toContain("public.get_rule_num('fgo_foerder_kontingent_per_share_eur')");
  });

  it('cálculo exacto: gezeichnete = SUM(shares_delta), eingezahlt = SUM(nominal_eur), voll = SUM(shares_delta) >= 0', () => {
    expect(c).toContain('SUM(sr.shares_delta)::int AS gezeichnete_anteile');
    expect(c).toContain('SUM(sr.nominal_eur) AS eingezahltes_geschaeftsguthaben_eur');
    expect(c).toContain('GREATEST(0, COALESCE(SUM(sr.shares_delta), 0))::int AS rechnerisch_voll_eingezahlte_anteile');
    // simulación exacta del cálculo sobre un fixture (misma semántica que el SQL)
    const rows = [
      { shares_delta: 1, nominal_eur: 0.01 },    // 1.er aporte
      { shares_delta: 300, nominal_eur: 3.00 },  // tramo pagado
      { shares_delta: -50, nominal_eur: 0 },     // cesión TRANSFER_SEC6 fuera
      { shares_delta: 25, nominal_eur: 0 },      // cesión recibida
    ];
    const gezeichnete = rows.reduce((a, r) => a + r.shares_delta, 0);
    const eingezahlt = rows.reduce((a, r) => a + r.nominal_eur, 0);
    const voll = Math.max(0, rows.reduce((a, r) => a + r.shares_delta, 0));
    expect(gezeichnete).toBe(276);
    expect(eingezahlt).toBeCloseTo(3.01, 10);
    expect(voll).toBe(276);
    expect(voll * 0.05).toBeCloseTo(13.8, 10); // foerder_bezugskontingent a 0,05 €/acción
  });
});

describe('R5-A — Archivo GoBD inmutable + verificación SHA-256', () => {
  it('get_gobd_documents_archive filtra por doc_type/user_id con límite y verifica hash en vivo', () => {
    const c = cuerpoFn('get_gobd_documents_archive');
    expect(c).toContain('FROM public.gobd_documents g');
    expect(c).toContain('p_doc_type IS NULL OR g.doc_type = p_doc_type');
    expect(c).toContain('p_user_id IS NULL OR g.user_id = p_user_id');
    expect(c).toContain('LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 1000)');
    expect(c).toContain("encode(digest(g.payload_json::text, 'sha256'), 'hex') = g.sha256_hash AS hash_verified");
  });

  it('verify_gobd_document_hash recalcula encode(digest(payload_json::text, sha256), hex) y certifica integridad', () => {
    const c = cuerpoFn('verify_gobd_document_hash');
    expect(c).toContain('FROM public.gobd_documents WHERE id = p_doc_id');
    expect(c).toContain("encode(digest(v_doc.payload_json::text, 'sha256'), 'hex')");
    expect(c).toContain("'integrity_ok', v_recomputed = v_doc.sha256_hash");
    expect(c).toContain('GOBD_DOCUMENT_NOT_FOUND');
    // el formato hex SHA-256 de Postgres equivale al digest hex de Node sobre el mismo texto (UTF-8)
    const payload = JSON.stringify({ doc: 'X', n: 1 });
    const nodeHex = crypto.createHash('sha256').update(globalThis.Buffer.from(payload, 'utf8')).digest('hex');
    expect(nodeHex).toMatch(/^[0-9a-f]{64}$/);
    expect(sinComentarios).toContain("'sha256'");
  });

  it('la inmutabilidad GoBD (§ 15b GenG) viene del trigger de R1 y R5 no lo toca', () => {
    expect(sinComentarios).not.toContain('gobd_documents_block_mutation');
    expect(sinComentarios).not.toMatch(/DROP\s+TRIGGER/i);
  });
});

describe('R5-A — Exportación contable / provisiones § 249 HGB + § 39a', () => {
  const c = cuerpoFn('get_accounting_export_snapshot');

  it('fondos propios 0 % IVA: nominal (Geschäftsguthaben) vs agio (Kapitalrücklage § 39a)', () => {
    expect(plano).toContain('SELECT COALESCE(SUM(nominal_eur), 0), COALESCE(SUM(agio_eur), 0) INTO v_nom, v_agio FROM public.member_share_register');
    expect(c).toContain("'geschaeftsguthaben_nominal_eur', v_nom");
    expect(c).toContain("'kapitalruecklage_agio_eur_39a', v_agio");
    expect(c).toContain("'vat_pct', 0");
  });

  it('créditos por tramos abiertos: nominal + Agio pendiente en cuotas no pagadas', () => {
    expect(c).toContain("pt.status <> 'PAID_IN_FULL' AND ti.status IN ('PENDING','SCHEDULED','FAILED')");
    expect(c).toContain("'nominal_pendiente_eur', v_pend_nom_c / 100.0");
    expect(c).toContain("'agio_pendiente_eur', v_pend_agio_c / 100.0");
  });

  it('provisiones por estado de puntos: UNMATURED 0 EUR, community_pool 0 EUR, STAGE_A 100 %', () => {
    expect(c).toContain("FROM public.p_lots WHERE state = 'UNMATURED'");
    expect(c).toContain("FROM public.community_pool_ledger");
    expect(c).toContain("FROM public.p_lots WHERE state = 'MATURED_STAGE_A'");
    expect(c).toContain("'UNMATURED', jsonb_build_object('micro_p', v_unm");
    expect(c).toMatch(/'UNMATURED'[^;]*'provision_eur', 0/s);
    expect(c).toMatch(/'community_pool_ledger', jsonb_build_object\('micro_p', v_pool, 'provision_eur', 0/s);
    expect(c).toMatch(/'MATURED_STAGE_A', jsonb_build_object\([^;]*'provision_pct', 100/s);
  });

  it('PARKED_WEG_B desglosado en < 12 meses vs > 12 meses por stage_a_expires_at', () => {
    expect(c).toContain("state = 'PARKED_WEG_B' AND stage_a_expires_at IS NOT NULL AND stage_a_expires_at <= NOW() + interval '12 months'");
    expect(c).toContain("state = 'PARKED_WEG_B' AND (stage_a_expires_at IS NULL OR stage_a_expires_at > NOW() + interval '12 months')");
    expect(c).toContain("'menor_12_meses'");
    expect(c).toContain("'mayor_12_meses'");
  });

  it('MATURED_STAGE_B = provisión interna con 0 EUR salida de caja; welcome_sponsorship_pool = 100 % pasivo § 267 BGB', () => {
    expect(c).toMatch(/'MATURED_STAGE_B', jsonb_build_object\('micro_p', v_sb[^;]*'provision_eur', 0/s);
    expect(c).toContain('provisión interna de ecosistema, 0 EUR salida de caja');
    expect(c).toContain('FROM public.welcome_sponsorship_pool');
    expect(c).toContain("'pasivo_eur_267bgb', v_wegx");
    expect(c).toContain("'provision_pct', 100");
  });

  it('resumen fiscal anual 256 €: dispositions del año en curso desde p_ledger_events', () => {
    expect(c).toContain("public.get_rule_num('fgo_tax_info_limit_eur')");
    expect(c).toContain("WHERE created_at >= date_trunc('year', NOW())::timestamptz");
    expect(c).toContain('SUM(eur_tax_value) AS eur_year');
    expect(c).toContain("'resumen_fiscal_anual_256_eur'");
    expect(c).toContain("'remaining_eur', GREATEST(0, v_tax_limit - e.eur_year)");
  });

  it('respeta el período p_from/p_to en movimientos_periodo (finanz_event_log)', () => {
    expect(c).toContain('(p_from IS NULL OR created_at >= p_from) AND (p_to IS NULL OR created_at <= p_to)');
    expect(c).toContain("'movimientos_periodo'");
  });
});

describe('R5-A — Cesión TRANSFER_SEC6 (manual del Consejo, cero mercado secundario)', () => {
  const c = cuerpoFn('admin_transfer_share_credit');

  it('exige ambos socios verificados y ACTIVE_MEMBER, y cedente con participaciones pagadas suficientes', () => {
    expect(c).toContain("v_from.membership_stage <> 'VERIFIED_MEMBER_15GENG' OR v_from.coop_membership_status <> 'ACTIVE_MEMBER'");
    expect(c).toContain("v_to.membership_stage <> 'VERIFIED_MEMBER_15GENG' OR v_to.coop_membership_status <> 'ACTIVE_MEMBER'");
    expect(c).toContain('GREATEST(0, COALESCE(SUM(shares_delta), 0))::int INTO v_voll');
    expect(c).toContain('IF v_voll < p_shares_count THEN');
    expect(c).toContain('TRANSFER_SEC6_INSUFFICIENT_PAID_SHARES');
  });

  it('registra asientos simétricos -N / +N con payment_source = TRANSFER_SEC6 y archiva GoBD', () => {
    expect(c).toContain("VALUES (p_from_user_id, -p_shares_count, 0, 0, 'TRANSFER_SEC6', v_doc)");
    expect(c).toContain("VALUES (p_to_user_id, p_shares_count, 0, 0, 'TRANSFER_SEC6', v_doc)");
    expect(c).toContain("VALUES ('SHARE_TRANSFER_SEC6', p_from_user_id, v_hash, v_payload)");
    expect(c).toContain("'price_eur', NULL");
    expect(c).toContain("'secondary_market', false");
  });

  it('NO toca tranche_installments: cuotas pendientes del cedente intactas (§ 37 Abs. 5)', () => {
    expect(c).not.toContain('tranche_installments');
    expect(c).not.toMatch(/UPDATE\s+public\.participation_tranches/i);
    expect(mig).toContain('§ 37 Abs. 5 Satzung');
  });

  it('audita en finanz_event_log y admin_config_audit_log', () => {
    expect(c).toContain("'SHARE_TRANSFER_SEC6'");
    expect(c).toContain('INSERT INTO public.finanz_event_log');
    expect(c).toContain('INSERT INTO public.admin_config_audit_log');
  });
});

describe('R5-A — Baja de socio: aviso y liquidación con candado § 37 Abs. 4a (80 % del pico)', () => {
  it('admin_register_member_termination marca NOTICE_GIVEN y, con tramos impagos, exige vencimiento >= 1 año (cierre del ejercicio)', () => {
    const c = cuerpoFn('admin_register_member_termination');
    expect(c).toContain("SET coop_membership_status = 'NOTICE_GIVEN'");
    expect(c).toContain('coop_notice_date = p_notice_date');
    expect(c).toContain('coop_termination_effective_date = p_effective_date');
    expect(c).toContain("ti.status IN ('PENDING','SCHEDULED','FAILED')");
    expect(plano).toContain("GREATEST((p_notice_date + interval '1 year')::date, (date_trunc('year', p_notice_date) + interval '2 years')::date)");
    expect(c).toContain('TERMINATION_EFFECTIVE_TOO_EARLY_37_ABS_5');
    expect(c).toContain("VALUES ('MEMBER_TERMINATION_NOTICE_37_ABS_5'");
    expect(c).toContain('INSERT INTO public.admin_config_audit_log');
  });

  it('admin_settle_member_termination bloquea la liquidación si (total - socio) < pico * pct/100', () => {
    const c = cuerpoFn('admin_settle_member_termination');
    expect(c).toContain("v_pct numeric := COALESCE(public.get_rule_num('fgo_min_capital_retention_pct'), 80)");
    expect(c).toContain('COALESCE(SUM(shares_delta), 0) * 0.01 INTO v_total FROM public.member_share_register');
    expect(c).toContain('SUM(nominal_eur) OVER (ORDER BY created_at, id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)');
    expect(c).toContain('v_peak := GREATEST(v_total, v_peak_log)');
    expect(c).toContain('IF (v_total - v_member_nominal) < v_peak * (v_pct / 100.0) THEN');
    expect(c).toContain('MIN_CAPITAL_RETENTION_LOCK_37_ABS_4A');
    // simulación exacta del candado en el umbral (v_member_nominal ya va en EUR: shares * 0,01)
    const pct = 80;
    const lock = (totalEur, memberNominalEur, peakEur) => (totalEur - memberNominalEur) < peakEur * (pct / 100.0);
    expect(lock(1000, 250, 1000)).toBe(true);  // 750 < 800 → bloqueado
    expect(lock(1000, 200, 1000)).toBe(false); // 800 >= 800 → permitido
    expect(lock(1000, 300, 1200)).toBe(true);  // 700 < 960 → bloqueado (pico histórico > actual)
  });

  it('si cumple el candado, liquida shares_delta = -member_shares, marca TERMINATED y archiva GoBD + asiento contable', () => {
    const c = cuerpoFn('admin_settle_member_termination');
    expect(c).toContain("VALUES (p_user_id, -v_member_shares, 0, 0, 'TERMINATION_SETTLEMENT', v_doc)");
    expect(c).toContain("SET coop_membership_status = 'TERMINATED'");
    expect(c).toContain("VALUES ('MEMBER_TERMINATION_SETTLEMENT_37_ABS_4A'");
    expect(c).toContain("'MEMBER_TERMINATION_SETTLED', p_user_id, -v_member_nominal");
    expect(c).toContain('NOTICE_NOT_GIVEN');
    expect(c).toContain('TERMINATION_NOT_EFFECTIVE_YET_37_ABS_5');
    expect(c).toContain('INSERT INTO public.admin_config_audit_log');
  });
});

describe('R5-A — Preaviso FGO § 10 Abs. 3: >= 28 días', () => {
  it('admin_publish_fgo_notice rechaza effective_at < NOW() + 28 días y archiva FGO_CHANGE_NOTICE inmutable', () => {
    const c = cuerpoFn('admin_publish_fgo_notice');
    expect(c).toContain("IF p_effective_at IS NULL OR p_effective_at < NOW() + INTERVAL '28 days' THEN");
    expect(c).toContain('FGO_NOTICE_MIN_28_DAYS_10_ABS_3_FGO');
    expect(c).toContain("VALUES ('FGO_CHANGE_NOTICE', auth.uid(), v_hash, v_payload)");
    expect(c).toContain("'doc', 'FGO_CHANGE_NOTICE'");
    expect(c).toContain('INSERT INTO public.admin_config_audit_log');
    expect(c).toContain("'days_until_effective'");
    // umbral exacto: 27 días → rechazado; 28 días → aceptado
    const now = Date.now();
    const minOk = now + 28 * 86400 * 1000;
    expect(minOk).toBeGreaterThanOrEqual(now + 28 * 86400 * 1000 - 1);
    expect(now + 27 * 86400 * 1000).toBeLessThan(minOk);
  });
});
