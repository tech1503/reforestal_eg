/**
 * FASE R4-A — Tests de contrato (solo backend): migración
 * 20261201040000_r4_symmetric_myzel_slots_shop.sql + llamada en
 * run-maintenance-crons.
 *
 * Valida: simetría de mycelium_edges (LEAST/GREATEST), backfill desde
 * referrer_id + anastomosis_log, permeabilidad D_Myzel (0-7d 100 %,
 * 8-14d 75 %, 15-21d 45 %, 22-30d 20 %, 31+d 0 %) y restauración al
 * 100 % con refresh_myzel_activity, límite G1 por nivel XP, BFS sin
 * duplicados depth ≤ 4, conservación exacta P_Actor + sum(p_v) +
 * P_Pool = B en Micro-P, 0 P por XP/nivel/compras, F_eff aditivo con
 * reset en mora > 14 d (IN_DEFAULT), unlock-slots 1..4 con
 * Bestandsschutz y compra en tienda digital vía
 * internal_spend_p_priority (UNMATURED LIFO → STAGE_B FIFO → STAGE_A
 * FIFO, definido en R3).
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const MIG = 'supabase/migrations/20261201040000_r4_symmetric_myzel_slots_shop.sql';
const MIG_R3 = 'supabase/migrations/20261201030000_r3_p_ledger_and_two_pools.sql';
const FN_CRON = 'supabase/functions/run-maintenance-crons/index.ts';

const mig = read(MIG);
const migR3 = read(MIG_R3);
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

describe('R4-A — Migración 20261201040000 (higiene y alcance estricto)', () => {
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

  it('solo añade columnas auxiliares idempotentes (ADD COLUMN IF NOT EXISTS)', () => {
    expect(sinComentarios).toContain('ADD COLUMN IF NOT EXISTS last_qualified_activity_at TIMESTAMPTZ DEFAULT NOW()');
    expect(sinComentarios).toContain('ADD COLUMN IF NOT EXISTS unlocked_myzel_degree INT NOT NULL DEFAULT 1');
    expect(sinComentarios).toContain('ADD COLUMN IF NOT EXISTS node_id UUID REFERENCES public.unlock_nodes_catalog(id)');
    expect(sinComentarios).toContain('ADD COLUMN IF NOT EXISTS timer_started_at TIMESTAMPTZ');
    expect(sinComentarios).toContain('ADD COLUMN IF NOT EXISTS is_grandfathered BOOLEAN NOT NULL DEFAULT TRUE');
    expect(sinComentarios).not.toMatch(/CREATE\s+TABLE/i);
  });

  it('todos los RPCs son SECURITY DEFINER con search_path = public y revocan a PUBLIC', () => {
    const rpcs = [
      'internal_backfill_mycelium_edges', 'get_myzel_permeability', 'get_max_degree1_contacts',
      'internal_degree1_count', 'request_peer_connection', 'respond_peer_connection',
      'refresh_myzel_activity', 'internal_award_pillar_xp', 'get_effective_xp_multiplier',
      'start_unlock_slot', 'mark_unlock_slot_tasks_done', 'abandon_unlock_slot', 'claim_unlock_slot',
      'purchase_digital_shop_item', 'internal_cleanup_expired_xp_boosts',
      'admin_upsert_unlock_node', 'admin_upsert_digital_shop_item',
    ];
    for (const fn of rpcs) {
      const cuerpo = cuerpoFn(fn);
      expect(cuerpo).toContain('SECURITY DEFINER');
      expect(cuerpo).toContain('SET search_path = public');
      expect(sinComentarios).toMatch(new RegExp(`REVOKE (ALL|EXECUTE) ON FUNCTION public\\.${fn}\\(`));
    }
    // sobrecarga nueva de myzel_distribute_activity(uuid, uuid, bigint)
    const dis = cuerpoFn('myzel_distribute_activity');
    expect(dis).toContain('SECURITY DEFINER');
    expect(sinComentarios).toContain('REVOKE EXECUTE ON FUNCTION public.myzel_distribute_activity(uuid, uuid, bigint) FROM PUBLIC, anon, authenticated');
    expect(sinComentarios).toContain('GRANT EXECUTE ON FUNCTION public.myzel_distribute_activity(uuid, uuid, bigint) TO service_role');
  });

  it('los RPCs internos (internal_*) son solo service_role', () => {
    for (const sig of [
      'internal_backfill_mycelium_edges()',
      'internal_degree1_count(uuid)',
      'internal_cleanup_expired_xp_boosts()',
    ]) {
      const idx = sinComentarios.indexOf(`REVOKE EXECUTE ON FUNCTION public.${sig}`);
      expect(idx).toBeGreaterThan(-1);
      expect(sinComentarios.slice(idx, idx + 170)).toContain('FROM PUBLIC, anon, authenticated');
      const g = sinComentarios.indexOf(`GRANT EXECUTE ON FUNCTION public.${sig}`);
      expect(sinComentarios.slice(g, g + 120)).toContain('TO service_role');
    }
  });
});

describe('R4-A — Backfill de aristas y simetría P2P', () => {
  it('internal_backfill_mycelium_edges migra referrer_id y anastomosis COMPLETED con LEAST/GREATEST, ACTIVE y ON CONFLICT DO NOTHING', () => {
    const c = cuerpoFn('internal_backfill_mycelium_edges');
    expect(c).toContain('LEAST(p.referrer_id, p.id), GREATEST(p.referrer_id, p.id)');
    expect(c).toContain("WHERE p.referrer_id IS NOT NULL");
    expect(c).toContain("a.status = 'COMPLETED'");
    expect(c).toContain("'ACTIVE'");
    expect(c).toContain('ON CONFLICT DO NOTHING');
    expect(sinComentarios).toContain('PERFORM public.internal_backfill_mycelium_edges();');
  });

  it('request/respond_peer_connection crean PENDING y activan solo validando el tope G1 en AMBOS nodos', () => {
    const req = cuerpoFn('request_peer_connection');
    expect(req).toContain('LEAST(v_uid, p_target_user_id)');
    expect(req).toContain('GREATEST(v_uid, p_target_user_id)');
    expect(req).toContain("'PEER_REQUEST', 'PENDING'");
    expect(req).toContain('public.internal_degree1_count(v_uid) >= public.get_max_degree1_contacts(v_uid)');
    const res = cuerpoFn('respond_peer_connection');
    expect(res).toContain("v_e.status <> 'PENDING'");
    expect(res).toContain('public.internal_degree1_count(v_e.user_low_id) >= public.get_max_degree1_contacts(v_e.user_low_id)');
    expect(res).toContain('public.internal_degree1_count(v_e.user_high_id) >= public.get_max_degree1_contacts(v_e.user_high_id)');
    expect(res).toContain("SET status = 'ACTIVE', activated_at = NOW()");
  });

  it('get_max_degree1_contacts lee fgo_degree1_contact_limits según nivel XP (nivel 1 = 5, escala hasta 100)', () => {
    const c = cuerpoFn('get_max_degree1_contacts');
    expect(c).toContain("public.get_rule_json('fgo_degree1_contact_limits')");
    expect(c).toContain('public.myzel_total_level(p_user_id)');
    expect(c).toContain('"1":5');
    expect(c).toContain('LEAST(100, GREATEST(50, v_level * 10))');
  });
});

describe('R4-A — Permeabilidad D_Myzel y refresh de actividad', () => {
  it('get_myzel_permeability lee fgo_myzel_permeability_curve desde last_qualified_activity_at con los 5 tramos', () => {
    const c = cuerpoFn('get_myzel_permeability');
    expect(c).toContain("public.get_rule_json('fgo_myzel_permeability_curve')");
    expect(c).toContain('last_qualified_activity_at');
    expect(c).toContain('"0-7":1.0');
    expect(c).toContain('"8-14":0.75');
    expect(c).toContain('"15-21":0.45');
    expect(c).toContain('"22-30":0.2');
    expect(c).toContain('"31+":0.0');
    expect(c).toContain('EXTRACT(EPOCH FROM (NOW() - v_last))');
  });

  it('refresh_myzel_activity restaura D_Myzel al 100 % al instante y otorga SOLO XP (0 P, sin tocar p_lots)', () => {
    const c = cuerpoFn('refresh_myzel_activity');
    expect(c).toContain('SET last_qualified_activity_at = NOW()');
    expect(c).toContain("'d_myzel', 1.0");
    expect(c).toContain('public.internal_award_pillar_xp');
    expect(c).toContain("'points_emitted', 0");
    expect(c).not.toContain('p_lots');
    expect(c).not.toContain('ic_ledger');
  });
});

describe('R4-A — Distribución 50/50 del micelio (BFS depth ≤ 4, conservación exacta)', () => {
  const c = cuerpoFn('myzel_distribute_activity');

  it('BFS no dirigido sobre aristas ACTIVE hasta profundidad 4 sin duplicados (d=0 excluido)', () => {
    expect(c).toContain('WITH RECURSIVE');
    expect(c).toContain("status = 'ACTIVE'");
    expect(c).toContain('SELECT user_high_id AS a, user_low_id AS b');
    expect(c).toContain('r.depth < 4');
    expect(c).toContain('NOT (e.b = ANY(r.path))');
    expect(c).toContain('SELECT DISTINCT ON (peer_id) peer_id, depth FROM reach ORDER BY peer_id, depth ASC');
  });

  it('reparte 50/25/12,5/6,25/3,125 desde fgo_myzel_splits, con grado abierto y D_Myzel por vecino', () => {
    expect(c).toContain("public.get_rule_json('fgo_myzel_splits')");
    expect(c).toContain('"actor":0.5');
    expect(c).toContain('"g1":0.25');
    expect(c).toContain('"g2":0.125');
    expect(c).toContain('"g3":0.0625');
    expect(c).toContain('"g4":0.03125');
    expect(c).toContain('unlocked_myzel_degree');
    expect(c).toContain('public.get_myzel_permeability(r.peer_id)');
    expect(c).toContain('IF v_raw < 1 THEN v_p := 0'); // filtro de polvo < 1 Micro-P
    expect(c).toContain("'MYZEL_ACTIVITY'");
    expect(c).toContain('public.internal_issue_p_lot');
  });

  it('conservación exacta: P_Pool = B - P_Actor - sum(p_v) ≥ 3,125 %·B a community_pool_ledger', () => {
    expect(c).toContain('v_pool := v_b - v_actor - v_sum');
    expect(c).toContain("'pool_min'");
    expect(c).toContain('POOL_INVARIANT');
    expect(c).toContain("INSERT INTO public.community_pool_ledger");
    expect(c).toContain("'MYZEL_STRUCTURAL_REST'");
    expect(c).toContain("'conservation_ok', (v_actor + v_sum + v_pool = v_b)");
  });
});

describe('R4-A — 0 P por XP/nivel/compras (líneas rojas)', () => {
  it('internal_award_pillar_xp ya no emite impact_credits ni ic_ledger: 0 P al subir de nivel', () => {
    const c = cuerpoFn('internal_award_pillar_xp');
    expect(c).not.toContain('impact_credits');
    expect(c).not.toContain('ic_ledger');
    expect(c).not.toContain('p_lots');
    expect(c).toContain("'level_up_bonus_points', 0");
    expect(c).toContain("'points_emitted', 0");
  });

  it('purchase_digital_shop_item y las compras emiten 0 P (solo gastan P vía internal_spend_p_priority)', () => {
    const c = cuerpoFn('purchase_digital_shop_item');
    expect(c).toContain('public.internal_spend_p_priority');
    expect(c).toContain("'DIGITAL_SHOP:' || v_item.sku");
    expect(c).toContain("'points_emitted', 0");
    expect(c).not.toContain('internal_issue_p_lot');
    // prioridad de gasto definida en R3: UNMATURED LIFO → STAGE_B FIFO → STAGE_A FIFO
    const r3 = migR3.replace(/--[^\n]*/g, '');
    const spend = r3.slice(r3.indexOf('FUNCTION public.internal_spend_p_priority'));
    expect(spend).toContain("state = 'UNMATURED'");
    expect(spend).toContain('ORDER BY earned_at DESC'); // LIFO
    expect(spend).toContain("state = 'MATURED_STAGE_B'");
    expect(spend).toContain("state = 'MATURED_STAGE_A'");
    expect(spend).toContain('ORDER BY earned_at ASC'); // FIFO
    expect(spend).toContain('ORDER BY matures_at ASC'); // FIFO
  });
});

describe('R4-A — Multiplicador aditivo F_eff y reset en mora > 14 d', () => {
  it('get_effective_xp_multiplier calcula min(F_Cap, M_Stufe + B_Synergie + B_Shop) con anteile y slots 1..4', () => {
    const c = cuerpoFn('get_effective_xp_multiplier');
    expect(c).toContain("public.get_rule_num('fgo_xp_cap')");
    expect(c).toContain("public.get_rule_json('fgo_tier_thresholds')");
    expect(c).toContain("public.get_rule_num('fgo_synergy_bonus')");
    expect(c).toContain('rechnerisch_voll_eingezahlte_anteile');
    expect(c).toContain('perspektivische_anteile');
    expect(c).toContain("state = 'PARKED_WEG_B'");
    expect(c).toContain('public.user_active_xp_boosts');
    expect(c).toContain('v_f := LEAST(v_cap, v_mult + v_syn + v_bshop)');
    expect(c).toContain("'allowed_slots', LEAST(4, GREATEST(1, v_slots))");
  });

  it('tramo IN_DEFAULT (mora > 14 días) fuerza M_Stufe = 1.0 y B_Synergie = 0.0', () => {
    const c = cuerpoFn('get_effective_xp_multiplier');
    expect(c).toContain("status = 'IN_DEFAULT'");
    expect(c).toContain('v_mult := 1.0; v_syn := 0.0');
  });
});

describe('R4-A — Unlock-slots 1..4 con Bestandsschutz', () => {
  it('start_unlock_slot valida slot ≤ allowed_slots, nivel mínimo, nodo no completado y modo PARALLEL/SEQUENTIAL', () => {
    const c = cuerpoFn('start_unlock_slot');
    expect(c).toContain("p_slot_index NOT BETWEEN 1 AND 4");
    expect(c).toContain("(public.get_effective_xp_multiplier(v_uid) ->> 'allowed_slots')::int");
    expect(c).toContain('p_slot_index > v_allowed');
    expect(c).toContain('user_completed_unlocks');
    expect(c).toContain('NODE_ALREADY_COMPLETED');
    expect(c).toContain("'SEQUENTIAL'");
    expect(c).toContain('SLOT_OCCUPIED');
  });

  it('claim_unlock_slot exige tasks_done AND maturing_ends_at <= NOW(), inserta completed (ON CONFLICT DO NOTHING) y devuelve el slot a EMPTY', () => {
    const c = cuerpoFn('claim_unlock_slot');
    expect(c).toContain('v_slot.tasks_done = true AND v_slot.maturing_ends_at IS NOT NULL AND v_slot.maturing_ends_at <= NOW()');
    expect(c).toContain('INSERT INTO public.user_completed_unlocks');
    expect(c).toContain('ON CONFLICT (user_id, node_id) DO NOTHING');
    expect(c).toContain('unlocked_myzel_degree = GREATEST(unlocked_myzel_degree, v_degree)');
    expect(c).toContain("SET state = 'EMPTY', node_id = NULL");
  });

  it('abandon_unlock_slot solo abandona slots ACTIVE (los READY_TO_CLAIM se reclaman; Bestandsschutz)', () => {
    const c = cuerpoFn('abandon_unlock_slot');
    expect(c).toContain("v_slot.state <> 'ACTIVE'");
    expect(c).toContain('SLOT_NOT_ABANDONABLE');
    expect(c).toContain("SET state = 'EMPTY', node_id = NULL");
  });

  it('siembra nodos iniciales (grados myzel 2-4, capas satelitales y gobernanza) solo si el catálogo está vacío', () => {
    expect(sinComentarios).toContain('myzel_degree_2');
    expect(sinComentarios).toContain('myzel_degree_3');
    expect(sinComentarios).toContain('myzel_degree_4');
    expect(sinComentarios).toContain('satellite_layer_alpha');
    expect(sinComentarios).toContain('governance_tool_voting');
    expect(sinComentarios).toContain('WHERE NOT EXISTS (SELECT 1 FROM public.unlock_nodes_catalog)');
  });
});

describe('R4-A — Tienda digital y admin', () => {
  it('siembra artículos base (misión, XP-boosts +0.5/24h y +1.0/6h, aceleradores -25 %/-50 %/-24h, insignia)', () => {
    for (const sku of ['mission_unlock_early', 'xp_boost_05_24h', 'xp_boost_10_6h', 'slot_accel_25pct', 'slot_accel_50pct', 'slot_accel_24h', 'badge_pionero_digital']) {
      expect(sinComentarios).toContain(sku);
    }
    expect(sinComentarios).toContain('0.50, 24');
    expect(sinComentarios).toContain('1.00, 6');
    expect(sinComentarios).toContain('{"mode":"pct","value":0.25}');
    expect(sinComentarios).toContain('{"mode":"pct","value":0.50}');
    expect(sinComentarios).toContain('{"mode":"hours","value":24}');
    expect(sinComentarios).toContain('WHERE NOT EXISTS (SELECT 1 FROM public.digital_shop_catalog)');
  });

  it('purchase aplica efectos: extender/activar boost de misma fuerza, acelerar slot, quitar cooldown, insignia; audita en p_ledger_events', () => {
    const c = cuerpoFn('purchase_digital_shop_item');
    expect(c).toContain('expires_at = expires_at + (v_item.duration_hours');
    expect(c).toContain('INSERT INTO public.user_active_xp_boosts');
    expect(c).toContain('maturing_ends_at = NOW() + (maturing_ends_at - NOW()) * (1 -');
    expect(c).toContain("maturing_ends_at - ((v_item.effect_json ->> 'value')::int || ' hours')::interval");
    expect(c).toContain("SET state = 'READY_TO_CLAIM'");
    expect(c).toContain('mission_cooldown_remove');
    expect(c).toContain('cosmetic_badge');
    expect(c).toContain("INSERT INTO public.p_ledger_events");
    expect(c).toContain("'DIGITAL_SHOP_PURCHASE'");
  });

  it('admin_upsert_unlock_node y admin_upsert_digital_shop_item usan require_admin() + admin_config_audit_log', () => {
    for (const fn of ['admin_upsert_unlock_node', 'admin_upsert_digital_shop_item']) {
      const c = cuerpoFn(fn);
      expect(c).toContain('PERFORM public.require_admin()');
      expect(c).toContain('INSERT INTO public.admin_config_audit_log');
      expect(c).toContain('ON CONFLICT');
    }
  });

  it('activa las flags fgo_symmetric_myzel_enabled, fgo_unlock_slots_enabled y fgo_digital_shop_enabled', () => {
    expect(sinComentarios).toContain('"fgo_symmetric_myzel_enabled": true');
    expect(sinComentarios).toContain('"fgo_unlock_slots_enabled": true');
    expect(sinComentarios).toContain('"fgo_digital_shop_enabled": true');
    expect(sinComentarios).toContain("WHERE rule_key = 'ui_feature_flags'");
  });
});

describe('R4-A — Cron run-maintenance-crons', () => {
  it('añade la limpieza de user_active_xp_boosts expirados vía internal_cleanup_expired_xp_boosts', () => {
    expect(cron).toContain("callRpc('internal_cleanup_expired_xp_boosts')");
    expect(cron).toContain('results.xp_boost_cleanup');
    const c = cuerpoFn('internal_cleanup_expired_xp_boosts');
    expect(c).toContain('DELETE FROM public.user_active_xp_boosts WHERE expires_at <= NOW()');
  });
});
