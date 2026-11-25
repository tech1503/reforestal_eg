/**
 * Fase 8 — Cliente de las Edge Functions de Supabase (Staging zbpdmynzossclbkoisgx):
 *
 *  - create-stripe-checkout  (POST, JWT de usuario) → sesión Stripe Checkout
 *  - generate-wallet-pass    (POST, JWT de usuario, Nivel C ≥ 2) → .pkpass / URL Google Wallet
 *
 * Las funciones devuelven 200 con `{ configured: false, ... }` cuando las claves
 * aún no están en el entorno; la UI muestra entonces la guía de configuración
 * (o la descarga PNG del pase) sin romper ni permitir suscripciones falsas.
 */
import { supabase } from '@/lib/customSupabaseClient';

const invoke = async (fn, body) => {
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error) {
    // FunctionsHttpError: intentar leer el body estructurado del error
    let detail = error.message;
    try {
      const ctx = error.context;
      if (ctx && typeof ctx.json === 'function') {
        const j = await ctx.json();
        if (j && (j.error || j.message)) detail = j.error || j.message;
      }
    } catch { /* body no legible */ }
    const err = new Error(detail || error.message);
    err.cause = error;
    throw err;
  }
  return data;
};

/**
 * Crea una sesión de Stripe Checkout.
 * @param {object} payload - ver buildCheckoutPayload (src/utils/phase8StripeWallet.js)
 * @returns {Promise<{configured:boolean, checkoutAvailable:boolean, url?:string, sessionId?:string, guide?:string[]}>}
 */
export const createStripeCheckout = (payload) => invoke('create-stripe-checkout', payload);

/**
 * Genera el pase nativo de wallet (Apple .pkpass / Google Wallet save URL).
 * Requiere sesión + Nivel Community ≥ 2 (40 XP C) — verificado en el servidor.
 * @returns {Promise<{configured:boolean, apple?:object, google?:object, manifest?:object}>}
 */
export const generateWalletPass = () => invoke('generate-wallet-pass', {});
