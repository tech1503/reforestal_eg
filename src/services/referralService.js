import { supabase } from '@/lib/customSupabaseClient';

/**
 * Myzel 3.0 — Vinculación de padrino (arista Grado 1) en el primer registro.
 *
 * El bono de puntos del padrino ya NO se paga por RPC vertical legacy
 * (eliminado en Myzel 3.0): el eco del Día 1 se acredita
 * server-side en `complete_step3_rooting` (Fase 3). Aquí solo se fija
 * el vínculo horizontal `profiles.referrer_id`, de forma idempotente.
 */
export const processReferralOnSignup = async (newUserId, manualRefCode = null) => {
  const refCode = sessionStorage.getItem('pending_referral_code') || manualRefCode;

  if (!newUserId || !refCode) {
    return;
  }

  sessionStorage.removeItem('pending_referral_code');
  localStorage.removeItem('reforestal_ref');

  try {
    const code = String(refCode).trim();
    if (!code) return;

    // Delegar en el RPC server-side (Fase 3): fija referrer_id inmutable,
    // ejecuta la cascada Stop-Loss del padrino y acredita el eco del Día 1.
    const { data, error } = await supabase.rpc('complete_step3_rooting', {
      p_sponsor_code: code,
      p_idempotency_key: `signup:${newUserId}`,
    });

    if (error) {
      console.error('[ReferralService] complete_step3_rooting falló:', error.message);
      return;
    }
    if (data?.ok) {
      console.log(`[ReferralService] Enraizamiento Paso 3 OK: padrino=${data.sponsor_id} modo=${data.stop_loss_mode}`);
    }
  } catch (error) {
    console.error('[ReferralService] Error procesando referido:', error);
  }
};
