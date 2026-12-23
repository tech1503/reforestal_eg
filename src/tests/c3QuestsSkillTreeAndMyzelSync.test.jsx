/**
 * FASE C3 — Contrato de corte definitivo del motor legacy de Puntos/XP:
 *  - 0 referencias a user_xp / ic_ledger en los 6 componentes objetivo
 *  - 0 símbolos § en esos componentes
 *  - suscripción realtime (postgres_changes) + foco (window focus)
 *  - SkillTree 100 % FGO: unlock-slots + get_user_xp_and_progression_summary
 *  - Misiones 50/50 vía myzel_distribute_activity (migración C3)
 *  - MyzelGiftPanel usa SOLO contribute_p_to_welcome_pool
 *  - Phase7NetworkLedger usa pLedgerLabels y escucha mycelium_edges
 *  - paridad de claves c3.* en de/es/en/fr
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const readJson = (rel) => JSON.parse(read(rel));
const LANGS = ['de', 'es', 'en', 'fr'];
const flatten = (obj, prefix = '') =>
  Object.keys(obj).reduce((acc, k) => {
    const pre = prefix ? `${prefix}.` : '';
    if (obj[k] && typeof obj[k] === 'object' && !Array.isArray(obj[k])) Object.assign(acc, flatten(obj[k], pre + k));
    else acc[pre + k] = obj[k];
    return acc;
  }, {});
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').replace(/--[^\n]*/g, '');

const TARGETS = [
  'src/components/sections/SkillTreeSection.jsx',
  'src/components/sections/QuestsSection.jsx',
  'src/components/sections/ReferralSection.jsx',
  'src/components/sections/MyzelGiftPanel.jsx',
  'src/components/admin/phase7/Phase7Missions.jsx',
  'src/components/admin/phase7/Phase7NetworkLedger.jsx',
  'src/components/admin/R4GamificationAdmin.jsx',
];

describe('C3 — 0 puentes legacy (tabla user_xp / ic_ledger) y 0 § en los componentes objetivo', () => {
  // Nota: el RPC get_user_xp_and_progression_summary es el punto FGO oficial y SÍ se usa;
  // lo prohibido es leer la TABLA legacy user_xp (from('user_xp')) o ic_ledger.
  for (const f of TARGETS) {
    it(`${f}: sin from('user_xp'), sin ic_ledger y sin §`, () => {
      const src = read(f);
      const visible = stripComments(src);
      expect(visible).not.toMatch(/from\(\s*['"`]user_xp['"`]/);
      expect(visible).not.toMatch(/['"`]user_xp['"`]/);
      expect(visible.includes('ic_ledger')).toBe(false);
      expect(src.includes('§')).toBe(false);
    });
  }
});

describe('C3 — SkillTreeSection 100 % FGO (unlock-slots, sin pilares antiguos)', () => {
  const src = read('src/components/sections/SkillTreeSection.jsx');

  it('lee XP/progresión solo vía get_user_xp_and_progression_summary + get_effective_xp_multiplier', () => {
    expect(src).toContain("rpc('get_user_xp_and_progression_summary')");
    expect(src).toContain("rpc('get_effective_xp_multiplier'");
    expect(src).not.toContain("from('user_xp')");
  });

  it('conecta unlock_nodes_catalog + user_unlock_slots + user_completed_unlocks', () => {
    expect(src).toContain("from('unlock_nodes_catalog')");
    expect(src).toContain("from('user_unlock_slots')");
    expect(src).toContain("from('user_completed_unlocks')");
  });

  it('usa start/claim/abandon_unlock_slot con p_slot_index y p_node_id', () => {
    expect(src).toContain("rpc('start_unlock_slot'");
    expect(src).toContain("rpc('claim_unlock_slot'");
    expect(src).toContain("rpc('abandon_unlock_slot'");
    expect(src).toContain('p_slot_index');
    expect(src).toContain('p_node_id');
  });

  it('suscribe realtime + foco sobre unlock_nodes_catalog y system_rules_config', () => {
    expect(src).toContain('postgres_changes');
    expect(src).toContain("table: 'unlock_nodes_catalog'");
    expect(src).toContain("table: 'system_rules_config'");
    expect(src).toContain("table: 'user_unlock_slots'");
    expect(src).toContain("table: 'user_completed_unlocks'");
    expect(src).toContain("addEventListener('focus'");
  });

  it('muestra los 4 slots, la protección permanente y categorías FGO', () => {
    expect(src).toContain('[1, 2, 3, 4]');
    expect(src).toContain('c3.tree.bestand');
    expect(src).toContain('CAT_ORDER');
    expect(src).toContain("'myzel'");
    expect(src).toContain('maturing_ends_at');
    expect(src).toContain('tasks_done');
  });
});

describe('C3 — QuestsSection: misiones 50/50, realtime + foco sobre genesis_missions', () => {
  const src = read('src/components/sections/QuestsSection.jsx');

  it('sin pilares, sin suscripciones ni «90 días» en el código visible', () => {
    const visible = stripComments(src);
    expect(visible).not.toMatch(/phase5\.buyin\.subscription/);
    expect(visible).not.toMatch(/4,99/);
    expect(visible).not.toMatch(/90 días/);
    expect(visible).not.toContain('PillarIcon');
    expect(visible).not.toMatch(/m\.pillar/);
  });

  it('muestra el reparto real 50/50 + XP × F_eff', () => {
    expect(src).toContain('c3.quests.split');
    expect(src).toContain('c3.quests.buyin_done');
    expect(src).toContain('c3.quests.checkin_desc');
    expect(src).toMatch(/f_eff/);
  });

  it('buy-in y check-in vía RPCs FGO y refresco de saldos al completar', () => {
    expect(src).toContain("rpc('unlock_mission_lifo_buyin'");
    expect(src).toContain("rpc('submit_weekly_field_checkin'");
    expect(src).toContain('refreshFinancials');
  });

  it('realtime + foco sobre genesis_missions', () => {
    expect(src).toContain("table: 'genesis_missions'");
    expect(src).toContain('postgres_changes');
    expect(src).toContain("addEventListener('focus'");
  });
});

describe('C3 — ReferralSection + MyzelGiftPanel: P2P horizontal y caja de bienvenida', () => {
  const ref = read('src/components/sections/ReferralSection.jsx');
  const gift = read('src/components/sections/MyzelGiftPanel.jsx');

  it('ReferralSection sin claves legacy phase6.* y con realtime + foco sobre mycelium_edges', () => {
    expect(ref).not.toContain('phase6.');
    expect(ref).not.toContain('getMyzel2dGraph');
    expect(ref).not.toContain('unlockMyzelGradeLifo');
    expect(ref).toContain("from('mycelium_edges')");
    expect(ref).toContain("table: 'mycelium_edges'");
    expect(ref).toContain("addEventListener('focus'");
    expect(ref).toContain("rpc('request_peer_connection'");
    expect(ref).toContain("rpc('respond_peer_connection'");
  });

  it('MyzelGiftPanel usa SOLO contribute_p_to_welcome_pool (anónimo, solo XP, aviso 256 €)', () => {
    expect(gift).toContain("rpc('contribute_p_to_welcome_pool'");
    expect(gift).not.toContain('contribute_p_weg_x');
    expect(gift).not.toContain('generate_points_gift_link');
    expect(gift).toContain('c3.gift.limit_note');
    expect(gift).toContain('256,00');
    expect(gift).not.toContain('§');
  });

  it('EA12 — gate Early Access en la Caja de Patrocinio Weg X: en EA solo aviso conciso; el formulario vive en producción', () => {
    expect(gift).toContain('{!isEarlyAccess ? (');
    expect(gift).toContain('ea2.myzel.weg_x_locked');
    expect(gift).toContain('isEarlyAccess'); // panel informativo (saldo) sigue visible
  });
});

describe('C3 — Admin: Phase7Missions sin pilares y Phase7NetworkLedger con pLedgerLabels + realtime', () => {
  const pm = read('src/components/admin/phase7/Phase7Missions.jsx');
  const pnl = read('src/components/admin/phase7/Phase7NetworkLedger.jsx');
  const r4a = read('src/components/admin/R4GamificationAdmin.jsx');

  it('Phase7Missions: sin selector de pilares ni XP A/D/C; reparto 50/50 visible', () => {
    expect(pm).not.toContain('Pilar (A/D/C)');
    expect(pm).not.toMatch(/xp_a|xp_d|xp_c/);
    expect(pm).toContain('phase9.missions.hint_c3');
    expect(pm).toContain('phase9.missions.split_cell');
    expect(pm).toContain('phase9.missions.xp_total');
  });

  it('Phase7NetworkLedger usa pLedgerLabels y escucha mycelium_edges en realtime + foco', () => {
    expect(pnl).toContain("from '@/utils/pLedgerLabels'");
    expect(pnl).toContain('pEventLabelKey');
    expect(pnl).toContain("table: 'mycelium_edges'");
    expect(pnl).toContain("table: 'p_ledger_events'");
    expect(pnl).toContain("addEventListener('focus'");
    expect(pnl).toContain("from('mycelium_edges')");
  });

  it('R4GamificationAdmin sincroniza en vivo catálogo de nodos, tienda y reglas', () => {
    expect(r4a).toContain("table: 'unlock_nodes_catalog'");
    expect(r4a).toContain("table: 'digital_shop_catalog'");
    expect(r4a).toContain("table: 'system_rules_config'");
    expect(r4a).toContain("addEventListener('focus'");
  });
});

describe('C3 — Migración 20261201090000: misiones 50/50 vía myzel_distribute_activity y 0 legacy', () => {
  const mig = read('supabase/migrations/20261201090000_c3_missions_5050_fgo_and_cut_user_xp.sql');
  const body = stripComments(mig);

  it('redefine los RPCs de misión/check-in/buy-in sin tocar el ledger ni la tabla legacy de XP', () => {
    for (const fn of ['submit_mission_response', 'submit_weekly_field_checkin', 'unlock_mission_lifo_buyin', 'contribute_p_to_welcome_pool', 'internal_award_pillar_xp', 'myzel_total_xp']) {
      expect(body).toContain(`CREATE OR REPLACE FUNCTION public.${fn}(`);
    }
    expect(body).not.toContain('ic_ledger');
    expect(body).not.toContain('user_xp');
    expect(body).not.toMatch(/DROP\s+TABLE/i);
    expect(body).not.toMatch(/^\s*(BEGIN|COMMIT)\s*;/m); // sin transacciones explícitas (BEGIN; ... COMMIT;)
  });

  it('distribuye el presupuesto B en Micro-P vía myzel_distribute_activity(uuid, uuid, bigint)', () => {
    expect(body).toContain('CREATE OR REPLACE FUNCTION public.myzel_distribute_activity(\n  p_actor_id uuid, p_mission_id uuid, p_budget_micro_p bigint');
    expect(body).toContain('public.myzel_distribute_activity(v_uid, p_mission_id, v_budget_micro)');
    expect(body).toContain('public.myzel_distribute_activity(v_uid, NULL, v_budget)');
    expect(body).toContain('community_pool_ledger');
    expect(body).toContain("internal_spend_p_priority(v_uid, v_cost_micro, 'MISSION_BUYIN', p_mission_id)");
  });

  it('acredita XP en profiles.xp con F_eff y marca last_qualified_activity_at + progreso de slots', () => {
    expect(body).toContain('ROUND(v_base_xp * v_f)::int');
    expect(body).toContain('last_qualified_activity_at = NOW()');
    expect(body).toContain('internal_mark_unlock_slots_progress(v_uid)');
    expect(body).toContain('UPDATE public.profiles SET xp = COALESCE(xp, 0) + p_amount');
  });

  it('asegura GRANT SELECT / RLS sobre genesis_missions, weekly_field_checkins y mission_unlock_log', () => {
    expect(body).toContain('GRANT SELECT ON public.genesis_missions TO authenticated');
    expect(body).toContain('GRANT SELECT ON public.weekly_field_checkins TO authenticated');
    expect(body).toContain('GRANT SELECT ON public.mission_unlock_log TO authenticated');
    expect(body).toContain('gm_select_public');
    expect(body).toContain('wfc_read_own');
    expect(body).toContain('mul_read_own');
  });
});

describe('C3 — Locales: paridad del namespace c3 en de/es/en/fr', () => {
  const sets = {};
  for (const lang of LANGS) sets[lang] = new Set(Object.keys(flatten(readJson(`src/locales/${lang}.json`))).filter((k) => k.startsWith('c3.')));
  it('todas las claves c3.* existen en los 4 idiomas', () => {
    const base = sets.es;
    expect(base.size).toBeGreaterThan(40);
    for (const lang of ['de', 'en', 'fr']) {
      expect(new Set(sets[lang])).toEqual(base);
    }
  });
  it('los valores c3.* no contienen § ni jerga interna', () => {
    const BLOCK = /§|\bLIFO\b|\bFIFO\b|UNMATURED|STAGE_[AB]|Weg [ABX]|ic_ledger|user_xp/i;
    for (const lang of LANGS) {
      const flat = flatten(readJson(`src/locales/${lang}.json`));
      for (const [k, v] of Object.entries(flat)) {
        if (k.startsWith('c3.')) expect(BLOCK.test(String(v)), `[${lang}] ${k}`).toBe(false);
      }
    }
  });
});
