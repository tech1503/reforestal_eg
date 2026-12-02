// Fase R2-A — Edge Function `stripe-webhook` (público, verificación criptográfica).
//
// Valida la firma `Stripe-Signature` (HMAC-SHA256 con STRIPE_WEBHOOK_SECRET sobre
// `${t}.${payload}`) y procesa los eventos de forma IDEMPOTENTE vía la tabla
// `stripe_webhook_events` (clave primaria = event.id de Stripe).
//
// Flujos FGO (SEPA Skatbank, SIN auto-renovación, 0 P por dinero):
//   setup_intent.succeeded (mode=tranche_setup_and_first_rate):
//     → guarda mandate en participation_tranches y crea el PRIMER
//       PaymentIntent sepa_debit off_session de la cuota 1.
//   payment_intent.succeeded:
//     mode=mandatory_share      → internal_settle_mandatory_first_share (0,01 € + entry_agio, 0 % IVA, 0 P)
//     mode=tranche_installment  → internal_settle_tranche_installment (nominal vs agio § 39a, vat 0, 0 P)
//     mode=tranche_early_payoff → liquida TODAS las cuotas restantes + early_payoff_at
//   payment_intent.payment_failed:
//     → cuota FAILED (+ fee de devolución si Stripe lo informa) ; la mora > 14 d la marca el cron
//   charge.dispute.created:
//     → trazabilidad en finanz_event_log (STRIPE_DISPUTE_CREATED)
//   Modos legacy (subscription / trueque_eur / sponsor_pool_eur):
//     → stubs auditados de la migración R2-A: { ok, deprecated_fgo, points_emitted: 0 }
//   customer.subscription.deleted → stripe_internal_cancel (Kündigungsbremse, sin cambios FGO)
import { corsHeaders, json, serviceClient, STRIPE_WEBHOOK_SECRET, stripePost } from '../_shared/edgeUtils.ts';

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

  // Idempotencia: una sola fila por event.id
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
  let result: unknown = { processed: false };

  try {
    if (event.type === 'setup_intent.succeeded') {
      // Mandato SEPA guardado: registra el SetupIntent/PaymentMethod en el tramo
      // y cobra la PRIMERA cuota off_session (sepa_debit, sin auto-renovación).
      const trancheId = meta.tranche_id;
      if (!userId || !trancheId || meta.mode !== 'tranche_setup_and_first_rate') {
        result = { processed: false, reason: 'SETUP_INTENT_WITHOUT_FGO_META' };
      } else {
        await svc.from('participation_tranches')
          .update({
            stripe_setup_intent_id: String(obj.id ?? ''),
            stripe_payment_method_id: (obj.payment_method as string) ?? null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', trancheId)
          .eq('user_id', userId);
        const { data: firstRate } = await svc
          .from('tranche_installments')
          .select('installment_no, amount_total_cents')
          .eq('tranche_id', trancheId)
          .eq('status', 'PENDING')
          .order('installment_no', { ascending: true })
          .limit(1)
          .maybeSingle();
        if (!firstRate) throw new Error('NO_PENDING_INSTALLMENT_FOR_SETUP');
        const pi = await stripePost('payment_intents', {
          amount: String((firstRate as { amount_total_cents: number }).amount_total_cents),
          currency: 'eur',
          customer: String(obj.customer ?? ''),
          payment_method: String(obj.payment_method ?? ''),
          off_session: 'true',
          confirm: 'true',
          'metadata[user_id]': userId,
          'metadata[mode]': 'tranche_installment',
          'metadata[tranche_id]': trancheId,
          'metadata[installment_no]': String((firstRate as { installment_no: number }).installment_no),
          'metadata[idempotency_key]': meta.idempotency_key ?? `setup:${obj.id}`,
        });
        result = { processed: true, mode: 'tranche_setup_and_first_rate', setup_intent: obj.id, first_payment_intent: pi.id, points_emitted: 0 };
      }
    } else if (event.type === 'payment_intent.succeeded') {
      const amountCents = Number(obj.amount ?? 0);
      if (meta.mode === 'mandatory_share') {
        const { data, error } = await svc.rpc('internal_settle_mandatory_first_share', {
          p_user_id: userId,
          p_payment_source: 'SELF_PAYMENT',
          p_gobd_payload: { stripe_payment_intent_id: obj.id, amount_cents: amountCents, vat_eur: 0 },
          p_stripe_payment_intent_id: obj.id,
        });
        if (error) throw new Error(error.message);
        result = { processed: true, mode: meta.mode, data, points_emitted: 0 };
      } else if (meta.mode === 'tranche_installment') {
        const { data, error } = await svc.rpc('internal_settle_tranche_installment', {
          p_tranche_id: meta.tranche_id,
          p_installment_no: Number(meta.installment_no),
          p_payment_intent_id: obj.id,
          p_amount_cents: amountCents,
          p_idempotency_key: meta.idempotency_key ?? `pi:${obj.id}`,
        });
        if (error) throw new Error(error.message);
        result = { processed: true, mode: meta.mode, data, points_emitted: 0 };
      } else if (meta.mode === 'tranche_early_payoff') {
        const { data: unpaid } = await svc
          .from('tranche_installments')
          .select('installment_no')
          .eq('tranche_id', meta.tranche_id)
          .in('status', ['PENDING', 'SCHEDULED', 'FAILED'])
          .order('installment_no', { ascending: true });
        let settled = 0;
        for (const row of unpaid ?? []) {
          const { error } = await svc.rpc('internal_settle_tranche_installment', {
            p_tranche_id: meta.tranche_id,
            p_installment_no: (row as { installment_no: number }).installment_no,
            p_payment_intent_id: obj.id,
            p_amount_cents: amountCents,
            p_idempotency_key: `payoff:${obj.id}:${(row as { installment_no: number }).installment_no}`,
          });
          if (error) throw new Error(error.message);
          settled++;
        }
        await svc.from('participation_tranches')
          .update({ early_payoff_at: new Date().toISOString(), updated_at: new Date().toISOString() })
          .eq('id', meta.tranche_id);
        result = { processed: true, mode: meta.mode, installments_settled: settled, points_emitted: 0 };
      } else if (meta.mode === 'subscription') {
        // Legacy: stub auditado (corte FGO, 0 P)
        const { data, error } = await svc.rpc('stripe_internal_activate_subscription', {
          p_user_id: userId, p_plan: meta.plan ?? null, p_idempotency_key: meta.idempotency_key ?? null,
          p_amount_eur_net: amountCents / 100, p_stripe_session_id: (obj.id as string) ?? null, p_stripe_subscription_id: null,
        });
        if (error) throw new Error(error.message);
        result = { processed: true, mode, data };
      } else {
        result = { processed: false, reason: 'SETTLED_ELSEWHERE_OR_UNKNOWN_MODE', mode: meta.mode ?? null };
      }
    } else if (event.type === 'payment_intent.payment_failed') {
      if (meta.mode === 'tranche_installment' && meta.tranche_id) {
        await svc.from('tranche_installments')
          .update({ status: 'FAILED' })
          .eq('tranche_id', meta.tranche_id)
          .eq('installment_no', Number(meta.installment_no));
        await svc.from('finanz_event_log').insert({
          event_kind: 'TRANCHE_INSTALLMENT_FAILED',
          user_id: userId ?? null,
          tranche_id: meta.tranche_id,
          vat_eur: 0,
          metadata: { stripe_payment_intent_id: obj.id, idempotency_key: meta.idempotency_key ?? null, points_emitted: 0 },
        });
        result = { processed: true, mode: meta.mode, status: 'FAILED', points_emitted: 0 };
      } else {
        result = { processed: false, reason: 'PAYMENT_FAILED_NON_FGO', mode: meta.mode ?? null };
      }
    } else if (event.type === 'charge.dispute.created') {
      await svc.from('finanz_event_log').insert({
        event_kind: 'STRIPE_DISPUTE_CREATED',
        user_id: userId ?? null,
        vat_eur: 0,
        metadata: {
          stripe_charge_id: obj.id, amount_cents: Number(obj.amount ?? 0),
          reason: (obj as { dispute_reason?: string }).dispute_reason ?? (obj as { reason?: string }).reason ?? null,
          mode: meta.mode ?? null, points_emitted: 0,
        },
      });
      result = { processed: true, mode: 'dispute', dispute: obj.id, points_emitted: 0 };
    } else if (event.type === 'checkout.session.completed' || event.type === 'invoice.paid') {
      // Los pagos FGO se liquidan vía payment_intent.succeeded; aquí solo legacy (stubs auditados)
      if (meta.mode === 'trueque_eur') {
        const { data, error } = await svc.rpc('stripe_internal_trueque', {
          p_user_id: userId, p_product_id: meta.product_id ?? null, p_quantity: Number(meta.quantity ?? 1),
          p_amount_eur_net: Number(obj.amount_total ?? 0) / 100, p_stripe_session_id: (obj.id as string) ?? null,
        });
        if (error) throw new Error(error.message);
        result = { processed: true, mode: meta.mode, data };
      } else if (meta.mode === 'sponsor_pool_eur' || meta.mode === 'subscription') {
        result = { processed: true, mode: meta.mode, deprecated_fgo: true, points_emitted: 0, note: 'liquidación vía stub R2-A' };
      } else {
        result = { processed: false, reason: 'FGO_SETTLED_VIA_PAYMENT_INTENT', mode: meta.mode ?? null };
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
