import { supabase } from '@/lib/customSupabaseClient';
import { readAttribution, clearAttribution } from '@/utils/phase4Phygital';

/**
 * Myzel 3.0 — Vinculación de padrino (arista Grado 1) en el primer registro.
 *
 * El bono de puntos del padrino ya NO se paga por RPC vertical legacy
 * (eliminado en Myzel 3.0): el eco del Día 1 se acredita
 * server-side en `complete_step3_rooting` (Fase 3). Aquí solo se fija
 * el vínculo horizontal `profiles.referrer_id`, de forma idempotente.
 *
 * C6 — Atribución dinámica extremo a extremo: el código persistido por
 * persistAttribution (/:code → Golden Hour → Genesis → alta) se lee aquí
 * vía readAttribution() y se envía al RPC como p_sponsor_code + p_invite_code.
 * El storage SOLO se limpia tras la confirmación exitosa del backend
 * (data.ok) — nunca antes, para permitir reintentos.
 *
 * @returns {Promise<boolean>} true si el backend confirmó la vinculación.
 */
export const processReferralOnSignup = async (newUserId, manualRefCode = null) => {
  const refCode = sessionStorage.getItem('pending_referral_code')
    || manualRefCode
    || readAttribution()?.code
    || null;

  if (!newUserId || !refCode) {
    return false;
  }

  try {
    const code = String(refCode).trim();
    if (!code) return false;

    // Delegar en el RPC server-side (Fase 3 + C6): fija referrer_id inmutable,
    // crea la arista INVITE simétrica en mycelium_edges (0 P), ejecuta la
    // cascada Stop-Loss del padrino y acredita el eco del Día 1.
    const { data, error } = await supabase.rpc('complete_step3_rooting', {
      p_sponsor_code: code,
      p_invite_code: code,
      p_idempotency_key: `signup:${newUserId}`,
    });

    if (error) {
      console.error('[ReferralService] complete_step3_rooting falló:', error.message);
      return false;
    }
    if (data?.ok) {
      // C6: confirmación exitosa del backend → limpiar la atribución persistida
      clearAttribution();
      console.log(`[ReferralService] Enraizamiento Paso 3 OK: padrino=${data.sponsor_id} modo=${data.stop_loss_mode}`);
      return true;
    }
    return false;
  } catch (error) {
    console.error('[ReferralService] Error procesando referido:', error);
    return false;
  }
};
