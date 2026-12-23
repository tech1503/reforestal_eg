/**
 * FASE S2 — Gate de frontend: vinculación 100 % backend↔frontend.
 *
 * Valida (estático, sin red):
 *  1) dataIntegrityCheck eliminado (archivo + import/llamada en App.jsx).
 *  2) prop `dismiss` desestructurada en toast.jsx antes del <li> de Radix.
 *  3) DashboardSection: Land-Dollar Activo por nickname, tarjetas separadas
 *     Puntos (P) vs XP vía get_p_wallet_summary / get_user_xp_and_progression_summary.
 *  4) Genesis Quest → submit_genesis_quest + refreshFinancials; Perfil →
 *     complete_onboarding; claves s2.* presentes en de/es/en/fr.
 *  5) WalletSection (4 estados + p_ledger_events) y ReferralSection (mycelium_edges,
 *     get_myzel_permeability, get_max_degree1_contacts, refresh_myzel_activity).
 *  6) Admin sin 403/404: R5 (get_gobd_documents_archive / verify_gobd_document_hash),
 *     R4 (digital_shop_catalog / unlock_nodes_catalog), Phase7 (p_ledger_events).
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const readJson = (rel) => JSON.parse(read(rel));
const LANGS = ['de', 'es', 'en', 'fr'];

describe('S2 — consola limpia (0 warnings)', () => {
  it('dataIntegrityCheck eliminado: no existe el archivo ni su import en App.jsx/main.jsx', () => {
    expect(fs.existsSync(path.join(ROOT, 'src/utils/dataIntegrityCheck.js'))).toBe(false);
    expect(read('src/App.jsx')).not.toContain('dataIntegrityCheck');
    expect(read('src/main.jsx')).not.toContain('dataIntegrityCheck');
  });

  it('toast.jsx filtra la prop `dismiss` antes de pasar props al elemento raíz', () => {
    const toast = read('src/components/ui/toast.jsx');
    expect(toast).toContain('dismiss: _dismiss, ...props');
    const rootBlock = toast.slice(toast.indexOf('<ToastPrimitives.Root'));
    expect(rootBlock).not.toContain('dismiss');
  });
});

describe('S2 — DashboardSection: Land-Dollar Activo + P vs XP separados', () => {
  const dash = read('src/components/sections/DashboardSection.jsx');

  it('detecta Land-Dollar Activo por nickname asignado y muestra estado Activo', () => {
    expect(dash).toContain('profile?.nickname || profile?.referral_code');
    expect(dash).toContain("t('dashboard.status.active', 'Activo')");
    expect(dash).toContain("t('dashboard.land_dollar.active_state'");
    expect(dash).toContain('/dashboard/tranches');
    // el estado pendiente solo puede ser el fallback (sin nickname), nunca texto del Land-Dollar activo
    expect(dash).not.toContain('Land-Dollar pendiente');
  });

  it('conecta en vivo get_p_wallet_summary y get_user_xp_and_progression_summary', () => {
    expect(dash).toContain("rpc('get_p_wallet_summary')");
    expect(dash).toContain("rpc('get_user_xp_and_progression_summary')");
    expect(dash).toContain("rpc('get_member_share_summary')");
  });

  it('separa tarjetas Puntos (P) y XP con los 4 estados y el multiplicador solo-XP', () => {
    for (const k of ['unmatured_p', 'matured_stage_a_p', 'parked_weg_b_p', 'matured_stage_b_p']) {
      expect(dash).toContain(k);
    }
    expect(dash).toContain("t('dashboard.points_card.title'");
    expect(dash).toContain("t('dashboard.xp_card.title'");
    expect(dash).toContain('effective_multiplier?.f_eff');
    expect(dash).toContain('d_myzel_permeability');
    expect(dash).toContain("t('dashboard.points_card.no_multiplier'");
  });
});

describe('S2 — Genesis Quest / Perfil vinculados a los RPCs de recompensa S1', () => {
  it('GenesisQuest invoca submit_genesis_quest con la firma S1 y recarga FinancialContext + XP', () => {
    const gq = read('src/components/GenesisQuest.jsx');
    expect(gq).toContain("rpc('submit_genesis_quest'");
    expect(gq).toContain('p_profile_result');
    expect(gq).toContain('p_idempotency_key');
    expect(gq).toContain('genesisResult?.reward_p');
    expect(gq).toContain('genesisResult?.xp_awarded');
    expect(gq).toContain('refreshFinancials');
    expect(gq).toContain("rpc('get_user_xp_and_progression_summary')");
  });

  it('ProfileSettings invoca claim_profile_completion (EA12: la alta gratuita ya corre sola vía complete_onboarding) y recarga wallet + XP', () => {
    const ps = read('src/components/sections/ProfileSettings.jsx');
    expect(ps).toContain("rpc('claim_profile_completion'");
    expect(ps).toContain('claimResult?.reward_p');
    expect(ps).toContain('claimResult?.xp_awarded');
    expect(ps).toContain('refreshFinancials');
    expect(ps).not.toContain('executeGamificationAction');
  });
});

describe('S2 — Cartera 4 estados, Myzel P2P y Admin sin 403/404', () => {
  it('WalletSection lee get_p_wallet_summary + p_ledger_events con los 4 estados', () => {
    const w = read('src/components/sections/WalletSection.jsx');
    expect(w).toContain("rpc('get_p_wallet_summary')");
    expect(w).toContain("from('p_ledger_events')");
    expect(w).toContain("from('p_lots')");
  });

  it('ReferralSection 100 % mycelium_edges + permeabilidad + límite grado 1', () => {
    const r = read('src/components/sections/ReferralSection.jsx');
    expect(r).toContain("from('mycelium_edges')");
    expect(r).toContain("rpc('get_myzel_permeability'");
    expect(r).toContain("rpc('get_max_degree1_contacts'");
    expect(r).toContain("rpc('refresh_myzel_activity'");
  });

  it('Admin: R5 GoBD, R4 catálogos y Phase7 ledger usan los RPCs/tablas S1', () => {
    const r5 = read('src/components/admin/R5BoardGovernanceAdmin.jsx');
    expect(r5).toContain("rpc('get_gobd_documents_archive'");
    expect(r5).toContain("rpc('verify_gobd_document_hash'");
    const r4 = read('src/components/admin/R4GamificationAdmin.jsx');
    expect(r4).toContain("from('digital_shop_catalog')");
    expect(r4).toContain("from('unlock_nodes_catalog')");
    const p7 = read('src/components/admin/phase7/Phase7FinancialMonitor.jsx');
    expect(p7).toContain("rpc('get_p_wallet_summary')");
  });
});

describe('S2 — claves i18n Land-Dollar Activo y P vs XP en los 4 idiomas', () => {
  const need = [
    'dashboard.land_dollar.active_state',
    'dashboard.land_dollar.cta_tranches',
    'dashboard.points_card.title',
    'dashboard.points_card.maturing',
    'dashboard.points_card.free_choice',
    'dashboard.points_card.reserved',
    'dashboard.points_card.permanent',
    'dashboard.points_card.no_multiplier',
    'dashboard.xp_card.title',
    'dashboard.xp_card.multiplier',
    'dashboard.xp_card.permeability',
    'dashboard.myzel.permeability',
    's2.reward_p',
    's2.reward_xp',
  ];
  const flatten = (obj, prefix = '') =>
    Object.keys(obj).reduce((acc, k) => {
      const pre = prefix ? `${prefix}.` : '';
      if (obj[k] && typeof obj[k] === 'object') Object.assign(acc, flatten(obj[k], pre + k));
      else acc[pre + k] = obj[k];
      return acc;
    }, {});

  for (const lang of LANGS) {
    it(`${lang}: todas las claves S2 existen y son string`, () => {
      const flat = flatten(readJson(`src/locales/${lang}.json`));
      for (const k of need) {
        expect(flat[k], `${lang} falta ${k}`).toBeDefined();
        expect(typeof flat[k]).toBe('string');
      }
      expect(flat['dashboard.status.active']).toBeDefined();
    });
  }
});
