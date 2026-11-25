// Fase 8 — Edge Function `stripe-webhook` (público, verificación criptográfica).
//
// Valida la firma `Stripe-Signature` (HMAC-SHA256 con STRIPE_WEBHOOK_SECRET sobre
// `${t}.${payload}`) y procesa los eventos de forma IDEMPOTENTE vía la tabla
// `stripe_webhook_events` (clave primaria = event.id de Stripe) + los wrappers
// service_role `stripe_internal_*` de la migración 20261124080000:
//
//   checkout.session.completed / invoice.paid (subscription):
//     → stripe_internal_activate_subscription (activa el plan vía webhook verificado,
//       dispersa los m² directos 1/4/15/30 del plan y dispara myzel_distribute_cashflow
//       con el importe NETO real = bruto − IVA − fee Stripe)
//   checkout.session.completed (trueque_eur):
//     → stripe_internal_trueque (purchase_trueque_item: puntos LIFO + pago EUR +
//       prepaid_ld_credits si es paquete Land-Dollars + myzel_distribute_cashflow)
//   checkout.session.completed (sponsor_pool_eur):
//     → stripe_internal_sponsor_pool (donate_to_sponsor_pool: 50 % en puntos al donante
//       +30 XP C/dm² y 50 % como cuotas en sponsor_pool_queue)
//   customer.subscription.deleted:
//     → stripe_internal_cancel (cancel_subscription_with_brake: Kündigungsbremse 50 %)
import { corsHeaders, json, serviceClient, STRIPE_WEBHOOK_SECRET, stripeSettlement } from '../_shared/edgeUtils.ts';

const encoder = new TextEncoder();

/** Verificación criptográfica de la firma Stripe (tolerancia 300 s). */
const verifyStripeSignature = async (payload: string, header: string | null, secret: string): Promise<boolean> => {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  const t = parts.t;
  const v1 = parts.v1;
  if (!t || !v1) return false;
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(`${t}.${payload}`));
  const expected = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
  // comparación en tiempo constante
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ (v1.charCodeAt(i) ?? 0);
  return diff === 0 && expected.length === (v1.length || 0);
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, 405);

  const payload = await req.text();
  if (!STRIPE_WEBHOOK_SECRET) return json({ error: 'WEBHOOK_NOT_CONFIGURED' }, 400);
  const ok = await verifyStripeSignature(payload, req.headers.get('Stripe-Signature'), STRIPE_WEBHOOK_SECRET);
  if (!ok) return json({ error: 'INVALID_SIGNATURE' }, 401);

  const event = JSON.parse(payload) as {
    id: string; type: string;
    data: { object: Record<string, unknown> & { metadata?: Record<string, string> } };
  };
  const svc = serviceClient();

  // Idempotencia: una sola fila por event.id (la inserta solo el primer ropa)
  const { data: marked, error: markErr } = await svc.rpc('stripe_internal_mark_event', {
    p_event_id: event.id,
    p_type: event.type,
    p_payload: event,
  });
  if (markErr) {
    console.error('[stripe-webhook] mark_event failed', markErr);
    return json({ error: 'IDEMPOTENCY_CHECK_FAILED', detail: markErr.message }, 500);
  }
  if (marked && (marked as { inserted?: boolean }).inserted === false) {
    return json({ received: true, duplicate: true, id: event.id });
  }

  const obj = event.data.object;
  const meta = (obj.metadata ?? {}) as Record<string, string>;
  const userId = meta.user_id;
  const mode = meta.mode;
  let result: unknown = { processed: false };

  try {
    if (event.type === 'checkout.session.completed' || event.type === 'invoice.paid') {
      const brutoEur = Number((obj.amount_total ?? obj.total_details?.amount ?? 0)) / 100;
      const { net } = stripeSettlement(brutoEur > 0 ? brutoEur : Number(meta.amount_eur ?? 0));

      if (mode === 'subscription') {
        const { data, error } = await svc.rpc('stripe_internal_activate_subscription', {
          p_user_id: userId,
          p_plan: meta.plan,
          p_idempotency_key: meta.idempotency_key ?? null,
          p_amount_eur_net: net,
          p_stripe_session_id: obj.id ?? null,
          p_stripe_subscription_id: (obj.subscription as string) ?? null,
        });
        if (error) throw new Error(error.message);
        result = { processed: true, mode, net, data };
      } else if (mode === 'trueque_eur') {
        const { data, error } = await svc.rpc('stripe_internal_trueque', {
          p_user_id: userId,
          p_product_id: meta.product_id,
          p_quantity: Number(meta.quantity ?? 1),
          p_amount_eur_net: net,
          p_stripe_session_id: obj.id ?? null,
        });
        if (error) throw new Error(error.message);
        result = { processed: true, mode, net, data };
      } else if (mode === 'sponsor_pool_eur') {
        const { data, error } = await svc.rpc('stripe_internal_sponsor_pool', {
          p_user_id: userId,
          p_eur_amount: net,
          p_idempotency_key: meta.idempotency_key ?? null,
          p_stripe_session_id: obj.id ?? null,
        });
        if (error) throw new Error(error.message);
        result = { processed: true, mode, net, data };
      } else {
        result = { processed: false, reason: 'UNKNOWN_MODE', mode };
      }
    } else if (event.type === 'customer.subscription.deleted') {
      const stripeSubId = (obj.id as string) ?? null;
      const { data, error } = await svc.rpc('stripe_internal_cancel', {
        p_user_id: userId ?? meta.user_id ?? null,
        p_subscription_id: null,
        p_stripe_subscription_id: stripeSubId,
      });
      if (error) throw new Error(error.message);
      result = { processed: true, mode: 'cancel', data };
    } else {
      result = { processed: false, reason: 'EVENT_IGNORED', type: event.type };
    }
  } catch (err) {
    console.error(`[stripe-webhook] ${event.type} ${event.id}`, err);
    return json({ error: 'PROCESSING_FAILED', detail: String(err), id: event.id }, 500);
  }

  return json({ received: true, id: event.id, type: event.type, result });
});
