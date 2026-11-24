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

    // Resolver el código (nickname / short_code de Land-Dollar) al padrino
    const { data: sponsor, error: sponsorError } = await supabase
      .from('profiles')
      .select('id, referral_code')
      .or(`referral_code.eq.${code},nickname.eq.${code.toLowerCase()}`)
      .maybeSingle();

    if (sponsorError || !sponsor || sponsor.id === newUserId) {
      console.warn('[ReferralService] Código de referido no resoluble o autorreferido:', code);
      return;
    }

    // Fijar vínculo Grado 1 solo si aún no existe (idempotente)
    const { error: updError } = await supabase
      .from('profiles')
      .update({ referrer_id: sponsor.id })
      .eq('id', newUserId)
      .is('referrer_id', null);

    if (updError) {
      console.error('[ReferralService] No se pudo fijar referrer_id:', updError);
      return;
    }

    console.log(`[ReferralService] Vínculo Grado 1 fijado: ${newUserId} -> ${sponsor.id}`);
  } catch (error) {
    console.error('[ReferralService] Error procesando referido:', error);
  }
};
