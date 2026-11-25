// Fase 8 — Edge Function `create-stripe-checkout`
//
// POST autenticado (JWT de Supabase) con body:
//   { mode: 'subscription' | 'trueque_eur' | 'sponsor_pool_eur', plan?, productId?,
//     quantity?, amountEur?, successUrl, cancelUrl, idempotency_key }
//
// Reglas innegociables:
//   1) membership_stage = 'VERIFIED_MEMBER_15GENG' (compuerta legal §§ 15, 15b GenG)
//      antes de CUALQUIER pago real.
//   2) Si STRIPE_SECRET_KEY no está configurada → 200 { configured:false,
//      checkoutAvailable:false, guide:[...] } (la UI muestra la guía; jamás una
//      suscripción falsa).
//   3) Metadatos siempre: user_id, mode, plan, product_id, quantity, idempotency_key.
import { corsHeaders, json, requireUser, requireVerifiedMember, serviceClient, STRIPE_SECRET_KEY, stripePost } from '../_shared/edgeUtils.ts';

const CHECKOUT_MODES = ['subscription', 'trueque_eur', 'sponsor_pool_eur'];

// Precios mensuales oficiales (sincronizados con SUBSCRIPTION_PLANS del frontend)
const PLAN_PRICE_EUR: Record<string, number> = {
  'Explorador/a': 4.99,
  'Guardián/a': 14.99,
  'Campeón/a': 49.99,
  'Paladín/a': 97.99,
};

const CONFIG_GUIDE = [
  '1. En el Dashboard de Supabase (proyecto staging) → Edge Functions → Secrets añade STRIPE_SECRET_KEY (clave secreta sk_test_…/sk_live_…).',
  '2. Añade STRIPE_WEBHOOK_SECRET (whsec_…) y registra el endpoint https://<project-ref>.functions.supabase.co/stripe-webhook con los eventos checkout.session.completed, invoice.paid y customer.subscription.deleted.',
  '3. Crea los 4 productos de suscripción con precio mensual recurrente en EUR (Explorador/a 4,99 € · Guardián/a 14,99 € · Campeón/a 49,99 € · Paladín/a 97,99 €) o usa price_data inline (este flujo).',
  '4. Vuelve a pulsar el botón de pago: la UI redirigirá a Stripe Checkout automáticamente.',
];

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, 405);

  try {
    const user = await requireUser(req);
    const body = await req.json().catch(() => ({}));
    const { mode, plan, productId, quantity, amountEur, successUrl, cancelUrl, idempotency_key } = body ?? {};

    if (!CHECKOUT_MODES.includes(mode)) return json({ error: 'INVALID_MODE', modes: CHECKOUT_MODES }, 400);
    if (mode === 'subscription' && !PLAN_PRICE_EUR[plan]) return json({ error: 'INVALID_PLAN' }, 400);
    if (mode !== 'subscription' && !(Number(amountEur) > 0)) return json({ error: 'AMOUNT_EUR_REQUIRED' }, 400);
    if (mode === 'trueque_eur' && !productId) return json({ error: 'PRODUCT_ID_REQUIRED' }, 400);
    if (!successUrl || !cancelUrl) return json({ error: 'SUCCESS_CANCEL_URLS_REQUIRED' }, 400);

    // Compuerta legal §§ 15/15b GenG antes de cualquier pago real
    await requireVerifiedMember(user.id);

    // Sin clave Stripe configurada: respuesta estructurada, sin romper la UI
    if (!STRIPE_SECRET_KEY) {
      return json({ configured: false, checkoutAvailable: false, mode, guide: CONFIG_GUIDE });
    }

    const metadata: Record<string, string> = {
      user_id: user.id,
      mode,
      idempotency_key: String(idempotency_key ?? `stripe:${mode}:${user.id}:${Date.now()}`),
    };
    if (plan) metadata.plan = String(plan);
    if (productId) metadata.product_id = String(productId);
    if (quantity) metadata.quantity = String(quantity);

    let sessionParams: Record<string, string>;
    if (mode === 'subscription') {
      const priceEur = PLAN_PRICE_EUR[plan];
      sessionParams = {
        mode: 'subscription',
        success_url: String(successUrl),
        cancel_url: String(cancelUrl),
        customer_email: user.email ?? '',
        'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': 'eur',
        'line_items[0][price_data][unit_amount]': String(Math.round(priceEur * 100)),
        'line_items[0][price_data][product_data][name]': `Reforestal eG — Suscripción ${plan}`,
        'line_items[0][price_data][recurring][interval]': 'month',
      };
    } else {
      const amountCents = Math.max(50, Math.round(Number(amountEur) * 100)); // Stripe mínimo 0,50 €
      const label =
        mode === 'trueque_eur'
          ? 'Reforestal eG — Trueque (tasa EUR del pedido físico)'
          : 'Reforestal eG — Aporte al Fondo Comunitario de Padrinos (50/50)';
      sessionParams = {
        mode: 'payment',
        success_url: String(successUrl),
        cancel_url: String(cancelUrl),
        customer_email: user.email ?? '',
        'line_items[0][quantity]': String(Math.max(1, Number(quantity) || 1)),
        'line_items[0][price_data][currency]': 'eur',
        'line_items[0][price_data][unit_amount]': String(amountCents),
        'line_items[0][price_data][product_data][name]': label,
      };
    }
    for (const [k, v] of Object.entries(metadata)) sessionParams[`metadata[${k}]`] = v;

    const session = await stripePost('checkout/sessions', sessionParams);

    // Traza de la sesión creada (auditoría; el webhook es quien confirma el pago)
    try {
      const svc = serviceClient();
      await svc.from('stripe_webhook_events').insert({
        id: `cs_${String(session.id)}`,
        type: 'checkout.session.created',
        payload: { session_id: session.id, mode, user_id: user.id, idempotency_key: metadata.idempotency_key },
      });
    } catch { /* la tabla puede no existir aún: el webhook la crea en la migración 9 */ }

    return json({ configured: true, checkoutAvailable: true, url: session.url, sessionId: session.id, mode });
  } catch (res) {
    if (res instanceof Response) return res;
    console.error('[create-stripe-checkout]', res);
    return json({ error: 'INTERNAL_ERROR', detail: String(res) }, 500);
  }
});
