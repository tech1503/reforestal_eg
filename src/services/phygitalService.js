/**
 * Fase 4 — Capa Phygital: cliente de los RPCs transaccionales de Staging
 * (zbpdmynzossclbkoisgx). Firmas exactas según
 * supabase/migrations/20261124010000/20000/30000/40000.
 */
import { supabase } from '@/lib/customSupabaseClient';
import {
  getVisitorSessionKey, wasScanLogged, markScanLogged, readAttribution,
} from '@/utils/phase4Phygital';

const rpc = async (name, params) => {
  const { data, error } = await supabase.rpc(name, params);
  if (error) throw error;
  return data;
};

// --- Router universal www.reforest.al/[code] (anon + authenticated) -------------
export const resolveQrCode = (code) => rpc('resolve_qr_code', { p_code: code });

// --- PRELAUNCH-FIX ea11 — Analítica dinámica de escaneos QR ----------------------
/**
 * Registra un escaneo QR vía log_qr_scan SIN bloquear el render.
 * Dedup por pestaña (sessionStorage rfr_scan_logged_<code>) + ventana
 * de 10 min en servidor por (raw_code, visitor_session_key).
 */
export const logQrScan = (code, landingPath = null) => {
  try {
    const c = String(code || '').trim();
    if (!c) return Promise.resolve(null);
    if (wasScanLogged(c)) return Promise.resolve(null);
    markScanLogged(c);
    return rpc('log_qr_scan', {
      p_code: c,
      p_session_key: getVisitorSessionKey(),
      p_landing_path: landingPath || (typeof window !== 'undefined' ? window.location.pathname : null),
      p_referrer: typeof document !== 'undefined' && document.referrer ? document.referrer : null,
    }).catch(() => null); // fire-and-forget: nunca rompe la UI
  } catch {
    return Promise.resolve(null);
  }
};

/** Atribución de registro por QR (post-login / genesis-quest). */
export const attachMyQrAttribution = (code) => rpc('attach_my_qr_attribution', { p_code: code });

/** Tras registro/login: si hay atribución en storage, la envía en segundo plano. */
export const attachQrAttributionFromStorage = () => {
  try {
    const code = readAttribution()?.code || null;
    if (!code) return Promise.resolve(null);
    return attachMyQrAttribution(code).catch(() => null);
  } catch {
    return Promise.resolve(null);
  }
};

// --- Autocompletado seguro de Padrino (anon + authenticated) ----------
export const searchSponsorNicknames = (query) => rpc('search_sponsor_nicknames', { p_query: query });

// --- Wallet / contexto financiero (authenticated) ----------------------
export const getFinancialContext = (userId) => rpc('get_financial_context', { p_user_id: userId });

// --- Golden Hour ---------------------------------------------------------
export const submitGenesisQuest = ({ userId, profileResult, sessionId, idempotencyKey, answers }) =>
  rpc('submit_genesis_quest', {
    p_user_id: userId,
    p_profile_result: profileResult,
    p_session_id: sessionId,
    p_idempotency_key: idempotencyKey || `genesis_quest:${userId}`,
    p_answers: answers || null,
  });

export const completeStep3Rooting = ({ sponsorCode = null, email = null, fingerprint = null, idempotencyKey = null, inviteCode = null }) =>
  rpc('complete_step3_rooting', {
    p_sponsor_code: sponsorCode,
    p_email: email,
    p_fingerprint: fingerprint,
    p_idempotency_key: idempotencyKey,
    // C6 — código de invitación dinámico (readAttribution) como parámetro opcional
    p_invite_code: inviteCode,
  });

export const submitMissionResponse = (missionId, responses, idempotencyKey = null) =>
  rpc('submit_mission_response', {
    p_mission_id: missionId,
    p_responses: responses,
    p_idempotency_key: idempotencyKey,
  });

/** Misiones fundacionales Día 1 (Nivel 1b / 1c) activas en BD. */
export const fetchDayOneMissions = async () => {
  const { data, error } = await supabase
    .from('genesis_missions')
    .select('id, title, subtitle, description, steps, impact_credit_reward, referrer_reward, xp_rewards, level, status')
    .eq('status', 'active')
    .eq('level', 1)
    .order('created_at', { ascending: true });
  if (error) throw error;
  const rows = Array.isArray(data) ? data : [];
  return {
    all: rows,
    mission1b: rows.find((m) => /1b|trueque/i.test(m.title || '') || String(m.id).endsWith('1b')) || null,
    mission1c: rows.find((m) => /1c|m2|árboles|arboles/i.test(m.title || '') || String(m.id).endsWith('1c')) || null,
  };
};

// --- Land-Dollar físico (Charge 2) --------------------------------------
export const claimPhysicalLdBundle = (shortCode) => rpc('claim_physical_ld_bundle', { p_short_code: shortCode });

// --- Pionier-Weiche (Pantalla 5) -----------------------------------------
export const submitPioneerLegacyClaim = ({ platform, legacyEmail = null, legacyAmount = null, legacyProof = null, notes = null }) =>
  rpc('submit_pioneer_legacy_claim', {
    p_platform: platform,
    p_legacy_email: legacyEmail,
    p_legacy_amount: legacyAmount,
    p_legacy_proof: legacyProof,
    p_notes: notes,
  });

// --- Anastomose (Digitaler Handschlag) -----------------------------------
export const initiateAnastomosis = (partnerId) => rpc('initiate_anastomosis', { p_partner_id: partnerId });
export const getAnastomosisChallenge = (partnerId) => rpc('get_anastomosis_challenge', { p_partner_id: partnerId });
export const confirmAnastomosis = (partnerId, answer = null) =>
  rpc('confirm_anastomosis', { p_partner_id: partnerId, p_answer: answer });

/** Lotes LIFO de la cartera (authenticated, propio usuario). */
export const walletLifoLots = (userId) => rpc('wallet_lifo_lots', { p_user_id: userId, p_maturity_days: 90 });

// --- Perfil: Stop-Loss + modo de nombre en la tarjeta Wallet -------------
// profiles tiene policy UPDATE own para authenticated (trigger valida el cap >= 0).
export const updatePersonalLdCap = async (userId, cap) => {
  const { data, error } = await supabase
    .from('profiles')
    .update({ personal_ld_points_cap: Math.max(0, Math.round(cap / 100) * 100), updated_at: new Date().toISOString() })
    .eq('id', userId)
    .select('personal_ld_points_cap')
    .maybeSingle();
  if (error) throw error;
  return data;
};

export const updateWalletDisplayNameMode = async (userId, mode) => {
  const { data, error } = await supabase
    .from('profiles')
    .update({ wallet_display_name_mode: mode, updated_at: new Date().toISOString() })
    .eq('id', userId)
    .select('wallet_display_name_mode')
    .maybeSingle();
  if (error) throw error;
  return data;
};

// --- XP global FGO (profiles.xp; 0 user_xp) + umbrales de nivel -----------
export const fetchPillarXp = async (userId) => {
  const { data, error } = await supabase
    .from('profiles')
    .select('xp')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  const xp = Number(data?.xp) || 0;
  // C4: XP global en profiles.xp — el total se distribuye en los 3 pilares
  return { environment: xp, data: xp, community: xp };
};

export const fetchXpThresholds = async () => {
  const { data, error } = await supabase
    .from('xp_level_thresholds')
    .select('level, xp_required')
    .order('level', { ascending: true });
  if (error) throw error;
  return data || [];
};

/** Perfil público mínimo del par (para el reto Anastomose >60 s en UI). */
export const fetchPartnerPublicMeta = async (partnerId) => {
  const { data, error } = await supabase
    .from('profiles')
    .select('id, nickname, name, city, country')
    .eq('id', partnerId)
    .maybeSingle();
  if (error) throw error;
  return data;
};

/** Handshakes del mes + cooldown del par (panel 3+27). */
export const fetchAnastomosisBalance = async (userId) => {
  const { data, error } = await supabase
    .from('anastomosis_log')
    .select('id, user_a_id, user_b_id, status, scan_initiated_at, last_handshake_at, handshake_count_total, initiated_by_user_id')
    .or(`user_a_id.eq.${userId},user_b_id.eq.${userId}`)
    .order('scan_initiated_at', { ascending: false });
  if (error) throw error;
  const rows = Array.isArray(data) ? data : [];
  const now = new Date();
  const monthKey = `${now.getFullYear()}-${now.getMonth()}`;
  const monthCount = rows.filter((r) => {
    if (!r.last_handshake_at) return false;
    const d = new Date(r.last_handshake_at);
    return `${d.getFullYear()}-${d.getMonth()}` === monthKey;
  }).length;
  const pending = rows.filter((r) => r.status === 'PENDING_CONFIRMATION');
  const cooldowns = rows
    .filter((r) => r.last_handshake_at && now - new Date(r.last_handshake_at) < 30 * 86400000)
    .map((r) => (r.user_a_id === userId ? r.user_b_id : r.user_a_id));
  return { rows, monthCount, pending, cooldowns };
};
