/**
 * FASE C7 — Test de alineación M0-audit (solo lectura de fuentes):
 *  - Unlock-Slots 1–4 y multiplicador base indexados por PARTICIPACIONES
 *    COMPUTABLES (pagadas + reservadas), no por XP.
 *  - purchase_digital_shop_item escribe mission_unlock_log (Cat. 1,
 *    mission_id vía p_metadata) tras cobrar con internal_spend_p_priority.
 *  - purchase_trueque_item: solo puntos maduros (nunca UNMATURED) + bono
 *    configurable COALESCE(product.bonus_pct, fgo_product_bonus_pct).
 *  - Ola 1 sin bloqueo de 100 P, códigos limpios, paridad es/de/en/fr.
 *  - 0 hardcode de usuarios de prueba, 0 § en locales, sin DROP TABLE /
 *    BEGIN / BOM en la migración.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const MIG = 'supabase/migrations/20261201120000_c7_fgo_slots_shop_missions_and_product_bonus.sql';
const mig = read(MIG);
const noC = mig.replace(/--[^\n]*/g, '');

/** Devuelve el cuerpo de la definición de public.<nombre> que contiene <marker> (hasta la siguiente sentencia). */
const cuerpoFn = (nombre, marker = '') => {
  const parts = noC.split('CREATE OR REPLACE FUNCTION public.');
  const seg = parts.slice(1).find((p) => p.startsWith(nombre + '(') && (!marker || p.includes(marker)));
  expect(seg, `FUNCTION public.${nombre} con ${marker}`).toBeTruthy();
  const end = seg.search(/\n(REVOKE|GRANT|CREATE|ALTER|INSERT|UPDATE|DO|WITH)\b/);
  return end === -1 ? seg : seg.slice(0, end);
};

describe('C7 — Migración: higiene y alcance estricto', () => {
  it('existe, sin BOM, sin BEGIN/COMMIT, sin DROP TABLE, sin usuarios de prueba ni sbp_', () => {
    const buf = fs.readFileSync(path.join(ROOT, MIG));
    expect(buf[0]).not.toBe(0xEF);
    expect(mig).not.toMatch(/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/m);
    expect(noC).not.toMatch(/DROP\s+TABLE/i);
    expect(mig).not.toMatch(/@/);                       // 0 emails / usuarios de prueba
    expect(mig).not.toContain('sbp_');
    expect(noC).not.toMatch(/\bINSERT\s+INTO\s+public\.(profiles|auth\.users)\b/i);
    // líneas rojas FGO
    expect(noC).not.toContain('ic_ledger');
    expect(noC).not.toMatch(/\buser_xp\b/);
    expect(noC).not.toMatch(/\bsubscriptions\b/);
  });

  it('toda SECURITY DEFINER usa SET search_path = public', () => {
    const defs = noC.match(/SECURITY DEFINER/g) || [];
    const sp = noC.match(/SET search_path = public/g) || [];
    expect(defs.length).toBeGreaterThan(0);
    expect(sp.length).toBeGreaterThanOrEqual(defs.length);
  });
});

describe('C7 — Slots 1–4 indexados por participaciones computables (no XP)', () => {
  it('get_effective_xp_multiplier calcula v_computable_shares = pagadas + reservadas y evalúa fgo_tier_thresholds contra ella', () => {
    const c = cuerpoFn('get_effective_xp_multiplier', 'p_user_id uuid');
    expect(c).toContain('v_computable_shares := v_voll + v_persp');
    expect(c).toContain("COALESCE((t ->> 'shares')::numeric, (t ->> 'xp')::numeric, 0) <= v_computable_shares");
    // la selección de etapa ya NO compara contra v_xp
    expect(c).not.toMatch(/\(t ->> '(shares|xp)'\)::numeric <= v_xp/);
    expect(c).toContain("'tier_basis', 'computable_shares'");
    expect(c).toContain("'allowed_slots', LEAST(4, GREATEST(1, v_slots))");
    expect(c).toContain("state = 'PARKED_WEG_B'");
    expect(c).toContain('rechnerisch_voll_eingezahlte_anteile');
    expect(c).toContain('perspektivische_anteile');
    // nivel XP solo para level / min_level / grados (no para la etapa)
    expect(c).toContain('v_level := public.myzel_total_level(p_user_id)');
    expect(c).toContain("'level', v_level, 'total_xp', v_xp");
  });

  it('B_Synergie según FGO §6(4): tramo ACTIVO + puntos reservados; solo sobre XP (mora → 0)', () => {
    const c = cuerpoFn('get_effective_xp_multiplier', 'p_user_id uuid');
    expect(c).toContain("status = 'ACTIVE'");
    expect(c).toContain('v_has_active_tranche AND v_parked > 0');
    expect(c).toContain('v_mult := 1.0; v_syn := 0.0');
    expect(c).toContain('v_f := LEAST(v_cap, v_mult + v_syn + v_bshop)');
    expect(c).toContain("'points_emitted', 0");
  });

  it('get_user_xp_and_progression_summary replica el cálculo y expone allowed_slots + computable_shares', () => {
    const c = cuerpoFn('get_user_xp_and_progression_summary', '');
    expect(c).toContain('v_mult := public.get_effective_xp_multiplier(v_uid)');
    expect(c).toContain("'allowed_slots', COALESCE((v_mult ->> 'allowed_slots')::int, 1)");
    expect(c).toContain("'computable_shares', COALESCE((v_mult ->> 'computable_shares')::numeric, 0)");
    expect(c).toContain("'tier_basis', COALESCE(v_mult ->> 'tier_basis', 'computable_shares')");
  });
});

describe('C7 — Tienda digital Cat. 1 → mission_unlock_log', () => {
  it('purchase_digital_shop_item (4 args con p_metadata) valida mission_id, rechaza doble cobro, cobra y escribe mission_unlock_log', () => {
    const c = cuerpoFn('purchase_digital_shop_item', 'p_metadata jsonb DEFAULT NULL');
    expect(c).toContain("p_metadata ->> 'mission_id'");
    expect(c).toContain('TARGET_MISSION_REQUIRED');
    expect(c).toContain('MISSION_ALREADY_UNLOCKED');
    expect(c).toContain('public.internal_spend_p_priority(v_uid, v_item.price_micro_p');
    expect(c).toContain('INSERT INTO public.mission_unlock_log');
    expect(c).toContain('ON CONFLICT (user_id, mission_id, method) DO NOTHING');
    expect(c).toContain("'mission_cooldown_remove'");
  });

  it('la firma legacy (uuid, int, uuid) queda como wrapper compatible', () => {
    const c = cuerpoFn('purchase_digital_shop_item', 'RETURN public.purchase_digital_shop_item(p_item_id, p_target_slot_index, p_target_mission_id, NULL)');
    expect(c).toContain('RETURN public.purchase_digital_shop_item(p_item_id, p_target_slot_index, p_target_mission_id, NULL)');
  });
});

describe('C7 — Trueque: solo puntos maduros + bono configurable', () => {
  it('internal_spend_matured_p: MATURED_STAGE_B FIFO → MATURED_STAGE_A FIFO, nunca UNMATURED ni PARKED_WEG_B', () => {
    const c = cuerpoFn('internal_spend_matured_p', 'MATURED_P_INSUFFICIENT');
    expect(c).toContain("state = 'MATURED_STAGE_B'");
    expect(c).toContain("state = 'MATURED_STAGE_A'");
    expect(c).not.toContain("state = 'UNMATURED'");
    expect(c).not.toContain("PARKED_WEG_B' AND micro_p_remaining");
    expect(c).toContain('MATURED_P_INSUFFICIENT');
    expect(c).toContain("'matured_only', true");
  });

  it('purchase_trueque_item aplica COALESCE(bonus_pct producto, fgo_product_bonus_pct) y gasta solo maduros con desglose en p_ledger_events', () => {
    const c = cuerpoFn('purchase_trueque_item', 'p_product_id uuid, p_quantity int DEFAULT 1');
    expect(c).toContain("COALESCE(v_prod.bonus_pct, public.get_rule_num('fgo_product_bonus_pct'), 0)");
    expect(c).toContain('public.internal_spend_matured_p(');
    expect(c).not.toMatch(/internal_lifo_deduct|internal_spend_p_priority/);
    expect(c).toContain("'bonus_pct', v_bonus_pct");
    expect(c).toContain("'discount_micro_p', v_disc_micro");
    expect(c).toContain("'matured_only', true");
  });

  it('regla fgo_product_bonus_pct sembrada (ON CONFLICT DO NOTHING) y columna exchange_products.bonus_pct con CHECK 0–50', () => {
    expect(noC).toContain("'fgo_product_bonus_pct', 'fgo', 10, NULL");
    expect(noC).toContain('ON CONFLICT (rule_key) DO NOTHING');
    expect(noC).toContain('ADD COLUMN IF NOT EXISTS bonus_pct numeric(5,2)');
    expect(noC).toContain('bonus_pct >= 0 AND bonus_pct <= 50');
  });

  it('admin_update_trueque_product_bonus usa require_admin + auditoría y valida 0–50', () => {
    const c = cuerpoFn('admin_update_trueque_product_bonus', 'p_product_id uuid, p_bonus_pct numeric');
    expect(c).toContain('PERFORM public.require_admin()');
    expect(c).toContain('BONUS_PCT_INVALID');
    expect(c).toContain('INSERT INTO public.admin_config_audit_log');
  });
});

describe('C7 — Catálogo Ola 1 y traducciones (idempotente, sin UUIDs de prueba)', () => {
  it('misiones Día-1 activas: wave_number NULL → 1, points_cost → 0, códigos limpios 1.x', () => {
    expect(noC).toContain('SET wave_number = 1, points_cost = 0');
    expect(noC).toContain('WHERE status = \'active\' AND wave_number IS NULL');
    expect(noC).toContain("SET mission_code = '1.' || r.rn::text");
    expect(noC).toContain('COALESCE(wave_number, 1) = 1 AND COALESCE(points_cost, 0) > 0');
  });

  it('typo de xp_rewards de la misión 2.5: valor anómalo (> 50 XP) → 30 coherente con el catálogo', () => {
    expect(noC).toContain("WHERE mission_code = '2.5'");
    expect(noC).toContain('THEN to_jsonb(30::numeric)');
  });

  it('dedup de traducciones + índice único + paridad es/de/en/fr en activas + en faltantes', () => {
    expect(noC).toContain('CREATE UNIQUE INDEX IF NOT EXISTS uq_gmt_mission_lang ON public.genesis_mission_translations (genesis_mission_id, language_code)');
    expect(noC).toContain("CROSS JOIN (VALUES ('es'), ('de'), ('en'), ('fr'))");
    expect(noC).toContain("m.status = 'active'");
    expect(noC).toContain("language_code = 'en'");
    expect(noC).toContain("ON CONFLICT (genesis_mission_id, language_code) DO NOTHING");
  });

  it('Aktiven-Agio: create_participation_tranche y convert_weg_b_to_shares NO se redefinen aquí (el descuento vive solo en la conversión de puntos reservados)', () => {
    expect(noC).not.toContain('FUNCTION public.create_participation_tranche');
    expect(noC).not.toContain('FUNCTION public.convert_weg_b_to_shares');
    // la migración documenta el alcance exacto en comentarios
    expect(mig).toContain('convert_weg_b_to_shares');
    expect(mig).toContain('create_participation_tranche');
  });
});

describe('C7 — Frontend: sincronización en vivo', () => {
  it('QuestsSection deriva el rango de olas dinámicamente (sin «Olas 2–4» hardcodeado) y texto de slots por participaciones', () => {
    const src = read('src/components/sections/QuestsSection.jsx');
    expect(src).toContain('waveNumbers');
    expect(src).toContain('waveNumbers.map((w)');
    expect(src).toMatch(/phase5\.subtitle.*waves/s);
    expect(src).not.toContain('Olas 2–4 ·');
    expect(src).toContain('r4.xp.shares');
    expect(src).toContain('participaciones (pagadas + reservadas)');
    expect(src).not.toContain('sinapsis');
  });

  it('SkillTreeSection: texto de slot bloqueado por etapa de participaciones y desglose computable', () => {
    const src = read('src/components/sections/SkillTreeSection.jsx');
    expect(src).toContain('computable_shares');
    expect(src).toContain('participaciones (pagadas + reservadas)');
  });

  it('WalletSection pasa mission_id en p_metadata al comprar mission_unlock_early', () => {
    const src = read('src/components/sections/WalletSection.jsx');
    expect(src).toContain('p_metadata');
    expect(src).toMatch(/p_metadata:\s*item\.kind === 'MISSION_UNLOCK' && shopMissionPick \? \{ mission_id: shopMissionPick \} : null/);
  });

  it('TruequeSection muestra bono en vivo (bonus_pct / fgo_product_bonus_pct), precio tachado y saldo maduro', () => {
    const src = read('src/components/sections/TruequeSection.jsx');
    expect(src).toContain("ruleNum(config, 'fgo_product_bonus_pct'");
    expect(src).toContain('p.bonus_pct != null ? Number(p.bonus_pct) : globalBonusPct');
    expect(src).toContain('line-through');
    expect(src).toContain('insufficientMatured');
    expect(src).toContain('get_p_wallet_summary');
    expect(src).toContain("table: 'system_rules_config'");
  });

  it('Phase9Trueque (admin) edita bono global y por producto con propagación realtime', () => {
    const src = read('src/components/admin/phase9/Phase9Trueque.jsx');
    expect(src).toContain("admin_update_system_rule");
    expect(src).toContain("'fgo_product_bonus_pct'");
    expect(src).toContain('admin_update_trueque_product_bonus');
    expect(src).toContain('bonus_pct');
    expect(src).toContain("table: 'system_rules_config'");
  });

  it('TranchesSection refleja el Agio vigente y el alcance del descuento leído en vivo', () => {
    const src = read('src/components/sections/TranchesSection.jsx');
    expect(src).toContain('tranches.config.aktiven_note');
    expect(src).toContain('aktiven_agio_discount_pct');
    expect(src).toContain("rpc('get_active_agio_config'");
  });
});

describe('C7 — Locales: paridad y 0 § / jerga en claves de usuario', () => {
  const langs = ['es', 'de', 'en', 'fr'];
  const BLOCK = /§|\bAbs\.\s|\bGenG\b|\bBGB\b|\bEStG\b|\bKStG\b|\bUWG\b|\bVermAnlG\b|\bSKR\s?04\b|\bGoBD\b|\bUNMATURED\b|\bSTAGE_[AB]\b|\bWeg [ABX]\b|\bLIFO\b|\bFIFO\b|invertir|inversi|investieren|investment|geldanlage|rendite/i;

  it('las claves C7 existen en los 4 idiomas y no contienen § ni jerga prohibida', () => {
    const need = ['phase5.subtitle', 'phase5.wave.title', 'r4.xp.formula', 'r4.xp.shares', 'r4.slots.locked_slot',
      'c3.tree.subtitle', 'c3.tree.locked_slot', 'phase6.trueque.bonus_badge', 'phase6.trueque.matured_note',
      'phase6.trueque.insufficient_matured', 'phase9.trueque.bonus_pct', 'phase9.trueque.bonus_global', 'tranches.config.aktiven_note'];
    for (const lang of langs) {
      const j = JSON.parse(read(`src/locales/${lang}.json`));
      const get = (p) => p.split('.').reduce((o, k) => (o ? o[k] : undefined), j);
      for (const k of need) {
        const v = get(k);
        expect(typeof v, `${lang}:${k}`).toBe('string');
        expect(v.includes('§'), `${lang}:${k}`).toBe(false);
      }
      expect(get('r4.xp.formula').toLowerCase()).not.toContain('sinapsis');
      expect(get('r4.xp.formula').toLowerCase()).toMatch(/sinergia|synergie|synergy|synergie/);
    }
  });

  it('ninguna clave de usuario de los 4 locales contiene § ni jerga interna', () => {
    const walk = (o, pfx, out) => {
      for (const k of Object.keys(o)) {
        const p = pfx ? `${pfx}.${k}` : k;
        if (o[k] && typeof o[k] === 'object') walk(o[k], p, out);
        else out.push([p, o[k]]);
      }
      return out;
    };
    for (const lang of langs) {
      const j = JSON.parse(read(`src/locales/${lang}.json`));
      for (const [k, v] of walk(j, '', [])) {
        const top = k.split('.')[0];
        if (top === 'admin' || top === 'phase7' || top === 'phase9') continue;
        if (typeof v === 'string') expect(BLOCK.test(v), `${lang}:${k} -> ${v}`).toBe(false);
      }
    }
  });
});
