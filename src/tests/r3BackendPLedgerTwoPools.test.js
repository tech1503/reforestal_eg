/**
 * FASE R3-A — Tests de contrato (solo backend): migración
 * 20261201030000_r3_p_ledger_and_two_pools.sql + llamada en
 * run-maintenance-crons.
 *
 * Valida: ledger P de 4 estados en Micro-P (1 P = 1.000 Micro-P),
 * consumo LIFO en UNMATURED vs FIFO en STAGE_B/STAGE_A, caducidad al
 * desaparcar PARKED_WEG_B, conversión Weg B con Aktiven-Agio, Weg A,
 * Weg X anónimo (EARLY_MATURATION, 0 P al donante, solo XP), retiro
 * mínimo 25 € solo desde STAGE_A, aislamiento community_pool_ledger vs
 * welcome_sponsorship_pool, contador fiscal 256 € (§ 22 Nr. 3 EStG) y
 * backfill idempotente desde ic_ledger.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const MIG = 'supabase/migrations/20261201030000_r3_p_ledger_and_two_pools.sql';
const FN_CRON = 'supabase/functions/run-maintenance-crons/index.ts';

const mig = read(MIG);
const sinComentarios = mig.replace(/--[^\n]*/g, '');
const cron = read(FN_CRON);

/** Extrae el cuerpo de una función SQL de la migración (hasta el siguiente CREATE/REVOKE/GRANT/ALTER/UPDATE/DO/INSERT). */
const cuerpoFn = (nombre) => {
  const start = sinComentarios.indexOf(`FUNCTION public.${nombre}(`);
  expect(start).toBeGreaterThan(-1);
  const rest = sinComentarios.slice(start);
  const end = rest.search(/\n(REVOKE|GRANT|CREATE|ALTER|INSERT|UPDATE|DO)\b/);
  return end === -1 ? rest : rest.slice(0, end);
};

describe('R3-A — Migración 20261201030000 (higiene y alcance estricto)', () => {
  it('existe, sin BOM, sin BEGIN/COMMIT y sin DROP TABLE (fuera de comentarios)', () => {
    const buf = fs.readFileSync(path.join(ROOT, MIG));
    expect(buf[0]).not.toBe(0xEF);
    expect(mig).not.toMatch(/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/m);
    expect(sinComentarios).not.toMatch(/DROP\s+TABLE/i);
  });

  it('NO toca intocables: resolve_qr_code, generate-wallet-pass, APP_URL ni rutas QR reforest.al', () => {
    expect(sinComentarios).not.toContain('resolve_qr_code');
    expect(sinComentarios).not.toContain('generate-wallet-pass');
    expect(sinComentarios).not.toContain('APP_URL');
    expect(sinComentarios).not.toMatch(/reforest\.al\/(?!\s*$)/);
  });

  it('no crea tablas nuevas (solo columnas auxiliares sobre tablas R1/R2)', () => {
    expect(sinComentarios).not.toMatch(/CREATE\s+TABLE/i);
    expect(sinComentarios).toContain('ADD COLUMN IF NOT EXISTS parked_at timestamptz');
    expect(sinComentarios).toContain('ADD COLUMN IF NOT EXISTS legacy_ic_ledger_id bigint');
    expect(sinComentarios).toContain('ADD COLUMN IF NOT EXISTS auto_weg_a_amortization boolean NOT NULL DEFAULT false');
  });

  it('todos los RPCs son SECURITY DEFINER con search_path = public y revocan a PUBLIC', () => {
    const rpcs = [
      'internal_micro_p_to_eur', 'internal_eur_to_micro_p', 'internal_backfill_ic_to_p_lots',
      'get_p_wallet_summary', 'internal_issue_p_lot', 'internal_process_p_maturations',
      'internal_spend_p_priority', 'park_p_weg_b', 'unpark_p_weg_b', 'convert_weg_b_to_shares',
      'amortize_tranche_weg_a', 'toggle_auto_weg_a', 'contribute_p_weg_x', 'request_stage_a_cashout',
    ];
    for (const fn of rpcs) {
      const cuerpo = cuerpoFn(fn);
      expect(cuerpo).toContain('SECURITY DEFINER');
      expect(cuerpo).toContain('SET search_path = public');
      expect(sinComentarios).toMatch(new RegExp(`REVOKE EXECUTE ON FUNCTION public\\.${fn}\\(`));
    }
  });

  it('los RPCs internos (internal_*) son solo service_role', () => {
    for (const fn of ['internal_backfill_ic_to_p_lots', 'internal_issue_p_lot', 'internal_process_p_maturations', 'internal_spend_p_priority']) {
      const idx = sinComentarios.indexOf(`REVOKE EXECUTE ON FUNCTION public.${fn}`);
      expect(sinComentarios.slice(idx, idx + 160)).toContain('FROM PUBLIC, anon, authenticated');
      const g = sinComentarios.indexOf(`GRANT EXECUTE ON FUNCTION public.${fn}`);
      expect(sinComentarios.slice(g, g + 160)).toContain('TO service_role');
      expect(sinComentarios.slice(g, g + 160)).not.toContain('TO authenticated');
    }
  });
});

describe('R3-A — Backfill ic_ledger → p_lots (conciliación inicial idempotente)', () => {
  it('migra saldos vivos con 1 P = 1.000 Micro-P y antigüedad según fgo_unmatured_days', () => {
    const c = cuerpoFn('internal_backfill_ic_to_p_lots');
    expect(c).toContain("public.get_rule_num('fgo_micro_p_per_p')");
    expect(c).toContain('v_micro := r.amount * v_mpp');
    expect(c).toContain("v_matures := r.created_at + (v_unm || ' days')::interval");
    expect(c).toContain("v_state := 'UNMATURED'");
    expect(c).toContain("v_state := 'MATURED_STAGE_A'");
    expect(c).toContain("v_exp := v_matures + (v_sa || ' months')::interval");
  });

  it('sin duplicar por legacy_ic_ledger_id y se ejecuta una vez al final de la migración', () => {
    const c = cuerpoFn('internal_backfill_ic_to_p_lots');
    expect(c).toContain('NOT EXISTS (SELECT 1 FROM public.p_lots p WHERE p.legacy_ic_ledger_id = l.id)');
    expect(sinComentarios).toContain('CREATE UNIQUE INDEX IF NOT EXISTS idx_p_lots_legacy_ic');
    expect(sinComentarios).toContain('PERFORM public.internal_backfill_ic_to_p_lots();');
    expect(sinComentarios).toContain("to_regclass('public.ic_ledger')");
  });
});

describe('R3-A — get_p_wallet_summary (saldos exactos en Micro-P y P)', () => {
  it('devuelve los 4 estados en Micro-P y P, equivalente EUR y days_to_maturity', () => {
    const c = cuerpoFn('get_p_wallet_summary');
    for (const k of ['unmatured_micro_p', 'matured_stage_a_micro_p', 'parked_weg_b_micro_p', 'matured_stage_b_micro_p']) {
      expect(c).toContain(k);
    }
    expect(c).toContain("state = 'UNMATURED'");
    expect(c).toContain("state = 'MATURED_STAGE_A'");
    expect(c).toContain("state = 'PARKED_WEG_B'");
    expect(c).toContain("state = 'MATURED_STAGE_B'");
    expect(c).toContain('eur_equivalent');
    expect(c).toContain('days_to_maturity');
    expect(c).toContain('days_to_stage_b');
  });

  it('perspektivische_anteile = FLOOR(parked_eur / (0.01 + aktiven_agio)) con Aktiven-Agio', () => {
    const c = cuerpoFn('get_p_wallet_summary');
    expect(c).toContain('v_aktiven := v_agio * (1 - v_disc / 100)');
    expect(c).toContain('v_price := 0.01 + v_aktiven');
    expect(c).toContain('v_persp := FLOOR(v_parked_eur / v_price)::bigint');
    expect(c).toContain('perspektivische_anteile');
  });

  it('contador fiscal anual § 22 Nr. 3 EStG hacia fgo_tax_info_limit_eur = 256 y saldos de ambas cajas', () => {
    const c = cuerpoFn('get_p_wallet_summary');
    expect(c).toContain("date_trunc('year', NOW())");
    expect(c).toContain("public.get_rule_num('fgo_tax_info_limit_eur'), 256");
    expect(c).toContain('tax_info_22_nr_3_estg');
    expect(c).toContain('FROM public.community_pool_ledger');
    expect(c).toContain('FROM public.welcome_sponsorship_pool');
    expect(c).toContain('community_pool_micro_p');
    expect(c).toContain('welcome_sponsorship_pool_eur');
  });
});

describe('R3-A — Ciclo de vida de 4 estados y gasto con prioridad', () => {
  it('internal_issue_p_lot crea lote UNMATURED con matures_at = NOW() + fgo_unmatured_days y evento append-only (sin multiplicadores)', () => {
    const c = cuerpoFn('internal_issue_p_lot');
    expect(c).toContain("VALUES (p_user_id, p_micro_p, p_micro_p, 'UNMATURED'");
    expect(c).toContain("NOW() + (v_unm || ' days')::interval");
    expect(c).toContain("'ISSUE'");
    expect(c).not.toMatch(/xp|mult/i);
  });

  it('internal_process_p_maturations: UNMATURED→STAGE_A, aviso § 307 BGB a 30 días (también PARKED), STAGE_A vencido→STAGE_B', () => {
    const c = cuerpoFn('internal_process_p_maturations');
    expect(c).toContain("WHERE state = 'UNMATURED' AND matures_at <= NOW()");
    expect(c).toContain("stage_a_expires_at = r.matures_at + (v_sa || ' months')::interval");
    expect(c).toContain("'STAGE_B_NOTICE'");
    expect(c).toContain("stage_a_expires_at <= NOW() + (v_notice || ' days')::interval");
    expect(c).toContain("state IN ('MATURED_STAGE_A','PARKED_WEG_B')");
    expect(c).toContain("'STAGE_A_EXPIRED_TO_STAGE_B'");
    // PARKED_WEG_B mantiene su estado aparcado (no se fuerza a STAGE_B)
    expect(c).toContain("WHERE state = 'MATURED_STAGE_A' AND stage_a_expires_at IS NOT NULL AND stage_a_expires_at <= NOW()");
  });

  it('internal_spend_p_priority: 1) UNMATURED LIFO (earned_at DESC) → 2) STAGE_B FIFO (earned_at ASC) → 3) STAGE_A FIFO (matures_at ASC)', () => {
    const c = cuerpoFn('internal_spend_p_priority');
    expect(c).toContain("state = 'UNMATURED'");
    expect(c).toContain('ORDER BY earned_at DESC FOR UPDATE');
    expect(c).toContain("state = 'MATURED_STAGE_B'");
    expect(c).toContain('ORDER BY earned_at ASC FOR UPDATE');
    expect(c).toContain("state = 'MATURED_STAGE_A'");
    expect(c).toContain('ORDER BY matures_at ASC FOR UPDATE');
    expect(c).toContain("'P_INSUFFICIENT: faltan % micro-P'");
    const iUnm = c.indexOf("state = 'UNMATURED'");
    const iB = c.indexOf("state = 'MATURED_STAGE_B'");
    const iA = c.indexOf("state = 'MATURED_STAGE_A'");
    expect(iUnm).toBeLessThan(iB);
    expect(iB).toBeLessThan(iA);
  });
});

describe('R3-A — Weg B (park/unpark + conversión con Aktiven-Agio)', () => {
  it('park_p_weg_b mueve lotes STAGE_A FIFO a PARKED_WEG_B SIN reiniciar stage_a_expires_at', () => {
    const c = cuerpoFn('park_p_weg_b');
    expect(c).toContain("SET state = 'PARKED_WEG_B', parked_at = NOW()");
    expect(c).toContain('ORDER BY matures_at ASC FOR UPDATE');
    expect(c).toContain('stage_a_expires_at_kept');
    expect(c).not.toMatch(/stage_a_expires_at\s*=/);
  });

  it('unpark_p_weg_b: si stage_a_expires_at <= NOW() cae directo a MATURED_STAGE_B', () => {
    const c = cuerpoFn('unpark_p_weg_b');
    expect(c).toContain("v_to := CASE WHEN r.stage_a_expires_at IS NOT NULL AND r.stage_a_expires_at <= NOW()");
    expect(c).toContain("THEN 'MATURED_STAGE_B' ELSE 'MATURED_STAGE_A' END");
    expect(c).toContain("SET state = v_to, parked_at = NULL");
    expect(c).toContain("'UNPARK_WEG_B'");
  });

  it('convert_weg_b_to_shares: ventana 30 días tras PAID_IN_FULL sin tramo abierto, FLOOR con Aktiven-Agio, GoBD + § 249 HGB + contador 256 €', () => {
    const c = cuerpoFn('convert_weg_b_to_shares');
    expect(c).toContain("p_declaration_accepted IS NOT TRUE");
    expect(c).toContain("status <> 'PAID_IN_FULL'");
    expect(c).toContain("v_last_paid < NOW() - interval '30 days'");
    expect(c).toContain('WEG_B_WINDOW_CLOSED');
    expect(c).toContain('v_aktiven := v_agio * (1 - v_disc / 100)');
    expect(c).toContain('v_price := 0.01 + v_aktiven');
    expect(c).toContain('v_shares := CASE WHEN v_price > 0 THEN FLOOR(v_eur / v_price)::int ELSE 0 END');
    expect(c).toContain("state = 'PARKED_WEG_B'");
    expect(c).toContain("'WEG_B_CONVERSION'");
    expect(c).toContain("payment_source");
    expect(c).toContain("'WEG_B_CONVERSION', v_doc");
    expect(c).toContain('provision_249hgb_eur');
    expect(c).toContain('-v_total_cost_eur');
    expect(c).toContain('gobd_documents');
    expect(c).toContain("encode(digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex')");
    expect(c).toContain('tax_info_256_eur');
  });
});

describe('R3-A — Weg A (amortización anticipada) y toggle automático', () => {
  it('amortize_tranche_weg_a: STAGE_B FIFO luego STAGE_A FIFO, 1:1 (1.000 Micro-P = 1 céntimo), cuotas desde el final, GoBD + 256 €', () => {
    const c = cuerpoFn('amortize_tranche_weg_a');
    expect(c).toContain("state = 'MATURED_STAGE_B'");
    expect(c).toContain('ORDER BY earned_at ASC FOR UPDATE');
    expect(c).toContain("state = 'MATURED_STAGE_A'");
    expect(c).toContain('ORDER BY matures_at ASC FOR UPDATE');
    expect(c).toContain('ORDER BY installment_no DESC FOR UPDATE');
    expect(c).toContain('v_needed := v_pay_cents * v_mpp');
    expect(c).toContain("'WEG_A_AMORTIZATION'");
    expect(c).toContain("status = 'PAID', paid_at = NOW()");
    expect(c).toContain("'WEG_A_AMORTIZATION', v_doc");
    expect(c).toContain('tax_info_256_eur');
    expect(c).toContain('PAID_IN_FULL');
  });

  it('toggle_auto_weg_a activa auto_weg_a_amortization en el tramo del socio', () => {
    const c = cuerpoFn('toggle_auto_weg_a');
    expect(c).toContain('auto_weg_a_amortization = COALESCE(p_enabled, false)');
    expect(c).toContain('WHERE id = p_tranche_id AND user_id = v_uid');
  });
});

describe('R3-A — Weg X anónimo (cero P2P / ZAG) y retiro Stage A', () => {
  it('EA12 — gate Early Access en Weg X: la migración ea12 redefine contribute_p_weg_x y contribute_p_to_welcome_pool con internal_assert_production_payments() al inicio', () => {
    const ea12 = read('supabase/migrations/20261222120000_ea12_genesis_pillars_onboarding_buckets.sql').replace(/--[^\n]*/g, '');
    for (const fn of ['contribute_p_weg_x', 'contribute_p_to_welcome_pool']) {
      const start = ea12.indexOf(`FUNCTION public.${fn}(`);
      expect(start, fn).toBeGreaterThan(-1);
      const body = ea12.slice(start, start + 4000);
      expect(body, fn).toContain('PERFORM public.internal_assert_production_payments();');
    }
  });

  it('contribute_p_weg_x SIN parámetro de destinatario: 1) UNMATURED verificados LIFO (EARLY_MATURATION) → 2) STAGE_A FIFO; rechaza STAGE_B', () => {
    const c = cuerpoFn('contribute_p_weg_x');
    expect(sinComentarios).toContain('FUNCTION public.contribute_p_weg_x(p_micro_p bigint)');
    expect(c).toContain("'recipient', NULL");
    expect(c).toContain('mission_verified = true');
    expect(c).toContain('ORDER BY earned_at DESC FOR UPDATE');
    expect(c).toContain("'EARLY_MATURATION'");
    expect(c).toContain('ORDER BY matures_at ASC FOR UPDATE');
    expect(c).toContain('WEG_X_INSUFFICIENT');
    expect(c).toContain('STAGE_B rechazado');
    expect(c).toContain("'WEG_X_CONTRIBUTION'");
  });

  it('abona EUR en welcome_sponsorship_pool (WEG_X_INFLOW), contador 256 € y SOLO XP al donante (0 P)', () => {
    const c = cuerpoFn('contribute_p_weg_x');
    expect(c).toContain("VALUES (v_eur, 'WEG_X_INFLOW', v_uid)");
    expect(c).toContain('welcome_sponsorship_pool');
    expect(c).toContain('internal_award_pillar_xp');
    expect(c).toContain("'WEG_X'");
    expect(c).toContain("'points_granted_to_donor', 0, 'xp_only', true");
    expect(c).toContain('eur_tax_value');
    // jamás toca la caja comunitaria ni emite P
    expect(c).not.toContain('community_pool_ledger');
    expect(c).not.toMatch(/internal_issue_p_lot/);
  });

  it('aislamiento total: community_pool_ledger solo se lee en el summary; ningún Weg lo escribe', () => {
    const usos = sinComentarios.match(/community_pool_ledger/g) || [];
    // solo la lectura agregada del summary (y comentarios ya eliminados)
    expect(usos.length).toBe(1);
    expect(sinComentarios).toContain('FROM public.community_pool_ledger');
    expect(sinComentarios).not.toMatch(/INSERT INTO public\.community_pool_ledger/);
  });

  it('request_stage_a_cashout: socio verificado § 15 GenG, solo STAGE_A FIFO, mínimo 25 €, bloquea P (cashout_locked_at) y registra finanz_event_log', () => {
    const c = cuerpoFn('request_stage_a_cashout');
    expect(c).toContain("v_stage <> 'VERIFIED_MEMBER_15GENG'");
    expect(c).toContain("public.get_rule_num('fgo_min_cashout_eur'), 25");
    expect(c).toContain('MIN_CASHOUT_EUR');
    expect(c).toContain("state = 'MATURED_STAGE_A'");
    expect(c).toContain('ORDER BY matures_at ASC FOR UPDATE');
    expect(c).not.toMatch(/MATURED_STAGE_B|UNMATURED/);
    expect(c).toContain('cashout_locked_at = NOW()');
    expect(c).toContain("'CASHOUT_LOCK'");
    expect(c).toContain("'STAGE_A_CASHOUT_REQUESTED'");
    expect(c).toContain('iban_last4');
    expect(c).toContain('tax_info_256_eur');
  });
});

describe('R3-A — Cron y flag de cierre', () => {
  it('run-maintenance-crons llama a internal_process_p_maturations', () => {
    expect(cron).toContain("callRpc('internal_process_p_maturations')");
    expect(cron).toContain('p_ledger_maturations');
  });

  it('activa "fgo_4state_ledger_enabled": true en ui_feature_flags', () => {
    expect(mig).toContain('\'{"fgo_4state_ledger_enabled": true}\'');
    expect(mig).toContain("WHERE rule_key = 'ui_feature_flags'");
  });
});

describe('R3-A — Matemática de referencia (espejo JS del SQL)', () => {
  const MPP = 1000; // 1 P = 1.000 Micro-P
  const microToEur = (micro) => micro / (MPP * 100); // 100 P = 1,00 EUR

  it('1 P = 1.000 Micro-P y 100 P = 1,00 EUR exactos (BIGINT, sin coma flotante en el ledger)', () => {
    expect(1 * MPP).toBe(1000);
    expect(microToEur(100 * MPP)).toBe(1);
    expect(microToEur(2500 * MPP)).toBe(25);
  });

  it('prioridad de gasto: UNMATURED LIFO → STAGE_B FIFO → STAGE_A FIFO (simulación)', () => {
    const lots = [
      { id: 'u1', state: 'UNMATURED', earned_at: 1, remaining: 500 * MPP },
      { id: 'u2', state: 'UNMATURED', earned_at: 2, remaining: 500 * MPP },
      { id: 'b1', state: 'MATURED_STAGE_B', earned_at: 1, remaining: 1000 * MPP },
      { id: 'a1', state: 'MATURED_STAGE_A', matures_at: 5, remaining: 800 * MPP },
      { id: 'a2', state: 'MATURED_STAGE_A', matures_at: 9, remaining: 200 * MPP },
    ];
    const spend = (need) => {
      const order = [
        ...lots.filter((l) => l.state === 'UNMATURED').sort((x, y) => y.earned_at - x.earned_at),
        ...lots.filter((l) => l.state === 'MATURED_STAGE_B').sort((x, y) => x.earned_at - y.earned_at),
        ...lots.filter((l) => l.state === 'MATURED_STAGE_A').sort((x, y) => x.matures_at - y.matures_at),
      ];
      const used = [];
      for (const l of order) {
        if (need <= 0) break;
        const take = Math.min(l.remaining, need);
        used.push(l.id);
        need -= take;
      }
      if (need > 0) throw new Error('P_INSUFFICIENT');
      return used;
    };
    // 600 P: solo UNMATURED, LIFO (u2 primero)
    expect(spend(600 * MPP)).toEqual(['u2', 'u1']);
    // 2.400 P: u2, u1 (LIFO), b1 (STAGE_B FIFO), a1 (STAGE_A FIFO por matures_at)
    expect(spend(2400 * MPP)).toEqual(['u2', 'u1', 'b1', 'a1']);
    // 2.000 P: para en b1 (STAGE_B) sin tocar STAGE_A
    expect(spend(2000 * MPP)).toEqual(['u2', 'u1', 'b1']);
  });

  it('perspektivische_anteile = FLOOR(parked_eur / (0.01 + agio*(1-disc/100))) con agio 0,0025 y 10 %', () => {
    const agio = 0.0025, disc = 10;
    const aktiven = agio * (1 - disc / 100); // 0,00225
    const price = 0.01 + aktiven; // 0,01225
    const parkedEur = microToEur(10000 * MPP); // 100,00 € aparcados
    expect(parkedEur).toBe(100);
    expect(Math.floor(parkedEur / price)).toBe(8163); // 8163 participaciones perspektívicas
  });

  it('Weg A 1:1 — 1.000 Micro-P = 1 céntimo de cuota', () => {
    expect(Math.floor((25 * MPP) / MPP)).toBe(25); // 25,00 € → 2.500 céntimos
    expect(25 * MPP / MPP * 100).toBe(2500);
  });

  it('contador fiscal 256 €/año: suma eur_tax_value del año en curso', () => {
    const events = [10.5, 100, 145.5, 0]; // el último fuera de... (simulación: todos del año)
    const total = events.reduce((a, b) => a + b, 0);
    expect(total).toBe(256);
    expect(Math.max(0, 256 - total)).toBe(0);
  });
});
