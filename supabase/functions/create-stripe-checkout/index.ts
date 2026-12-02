// Fase R2-A — Edge Function `create-stripe-checkout`
//
// POST autenticado (JWT de Supabase) con body:
//   { mode: 'mandatory_share' | 'tranche_setup_and_first_rate' | 'tranche_early_payoff',
//     trancheId?, successUrl, cancelUrl, idempotency_key }
//
// SIN auto-renovación: todos los flujos son SEPA (sepa_debit) hacia la
// cuenta Skatbank de Reforestal eG. Los modos legacy de pago
// ('subscription' | 'trueque_eur' | 'sponsor_pool_eur') quedan
// deprecados (410, 0 P) — corte FGO de P por dinero.
//
// Reglas innegociables:
//   1) membership_stage = 'VERIFIED_MEMBER_15GENG' (compuerta legal §§ 15, 15b GenG)
//      antes de CUALQUIER pago real.
//   2) Si STRIPE_SECRET_KEY no está configurada → 200 { configured:false, ... }
//      (la UI muestra la guía; jamas un pago falso).
//   3) 0 Puntos por ningún pago: los webhooks liquidan vía RPCs FGO con
//      points_emitted = 0.
//   4) Metadatos siempre: user_id, mode, idempotency_key (+ tranche_id / installment_no).
import { corsHeaders, json, requireUser, requireVerifiedMember, serviceClient, STRIPE_SECRET_KEY, stripePost } from '../_shared/edgeUtils.ts';

const FGO_MODES = ['mandatory_share', 'tranche_setup_and_first_rate', 'tranche_early_payoff'];
const DEPRECATED_MODES = ['subscription', 'trueque_eur', 'sponsor_pool_eur'];

const CONFIG_GUIDE = [
  '1. En el Dashboard de Supabase (proyecto staging) → Edge Functions → Secrets añade STRIPE_SECRET_KEY (clave secreta sk_test_…/sk_live_…).',
  '2. Añade STRIPE_WEBHOOK_SECRET (whsec_…) y registra el endpoint https://<project-ref>.functions.supabase.co/stripe-webhook con los eventos setup_intent.succeeded, payment_intent.succeeded, payment_intent.payment_failed y charge.dispute.created.',
  '3. La cuenta de cobro SEPA (Skatbank) es la cuenta receptora de la cuenta Stripe; no se crean productos recurrentes (sin suscripciones, sin auto-renovación).',
  '4. Vuelve a pulsar el botón de pago: la UI redirigirá a Stripe Checkout / confirmará el SetupIntent SEPA automáticamente.',
];

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, 405);

  try {
    const user = await requireUser(req);
    const body = await req.json().catch(() => ({}));
    const { mode, trancheId, successUrl, cancelUrl, idempotency_key } = body ?? {};

    // Corte FGO: modos legacy de suscripción/donación ya no crean checkout (0 P por dinero)
    if (DEPRECATED_MODES.includes(mode)) {
      return json({ error: 'MODE_DEPRECATED_FGO', deprecated_fgo: true, points_emitted: 0, mode }, 410);
    }
    if (!FGO_MODES.includes(mode)) return json({ error: 'INVALID_MODE', modes: FGO_MODES }, 400);
    if (mode !== 'mandatory_share' && !trancheId) return json({ error: 'TRANCHE_ID_REQUIRED' }, 400);
    if (!successUrl || !cancelUrl) return json({ error: 'SUCCESS_CANCEL_URLS_REQUIRED' }, 400);

    // Compuerta legal §§ 15/15b GenG antes de cualquier pago real
    await requireVerifiedMember(user.id);

    // Sin clave Stripe configurada: respuesta estructurada, sin romper la UI
    if (!STRIPE_SECRET_KEY) {
      return json({ configured: false, checkoutAvailable: false, mode, guide: CONFIG_GUIDE });
    }

    const svc = serviceClient();
    const metadata: Record<string, string> = {
      user_id: user.id,
      mode,
      idempotency_key: String(idempotency_key ?? `fgo:${mode}:${user.id}:${Date.now()}`),
    };
    if (trancheId) metadata.tranche_id = String(trancheId);

    // --- mandatory_share: 0,01 € + entry_agio (una vez), SEPA one-off ---
    if (mode === 'mandatory_share') {
      const { data: agio } = await svc.rpc('get_active_agio_config', {});
      const entryAgio = Number((agio as { entry_agio_eur?: number })?.entry_agio_eur ?? 0);
      const amountCents = Math.max(50, Math.round((0.01 + entryAgio) * 100)); // Stripe mínimo 0,50 €
      const sessionParams: Record<string, string> = {
        mode: 'payment',
        success_url: String(successUrl),
        cancel_url: String(cancelUrl),
        customer_email: user.email ?? '',
        'payment_method_types[0]': 'sepa_debit',
        'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': 'eur',
        'line_items[0][price_data][unit_amount]': String(amountCents),
        'line_items[0][price_data][product_data][name]':
          'Reforestal eG — 1.ª participación obligatoria (0,01 €) + Agio de entrada · SEPA-Lastschrift Skatbank',
        'payment_intent_data[setup_future_usage]': 'off_session', // guarda el mandato SEPA para tramos
      };
      for (const [k, v] of Object.entries(metadata)) sessionParams[`metadata[${k}]`] = v;
      const session = await stripePost('checkout/sessions', sessionParams);
      return json({ configured: true, checkoutAvailable: true, url: session.url, sessionId: session.id, mode, amount_cents: amountCents, points_emitted: 0 });
    }

    // --- tranche_setup_and_first_rate: SetupIntent SEPA (mandato off_session) ---
    if (mode === 'tranche_setup_and_first_rate') {
      const { data: tranche, error: tErr } = await svc
        .from('participation_tranches')
        .select('id, user_id, status, shares_count, duration_months')
        .eq('id', String(trancheId))
        .eq('user_id', user.id)
        .maybeSingle();
      if (tErr || !tranche) return json({ error: 'TRANCHE_NOT_FOUND' }, 404);
      if ((tranche as { status: string }).status === 'PAID_IN_FULL') return json({ error: 'TRANCHE_ALREADY_PAID' }, 409);

      const { data: firstRate } = await svc
        .from('tranche_installments')
        .select('installment_no, amount_total_cents, due_date')
        .eq('tranche_id', String(trancheId))
        .eq('status', 'PENDING')
        .order('installment_no', { ascending: true })
        .limit(1)
        .maybeSingle();
      if (!firstRate) return json({ error: 'NO_PENDING_INSTALLMENT' }, 409);
      metadata.installment_no = String((firstRate as { installment_no: number }).installment_no);
      metadata.amount_cents = String((firstRate as { amount_total_cents: number }).amount_total_cents);

      // Customer Stripe (idempotente por email) + SetupIntent SEPA off_session
      const customer = await stripePost('customers', {
        email: user.email ?? '',
        metadata: `user_id=${user.id}`,
      });
      const setupIntent = await stripePost('setup_intents', {
        customer: String(customer.id),
        'payment_method_types[0]': 'sepa_debit',
        usage: 'off_session',
        'metadata[user_id]': user.id,
        'metadata[mode]': mode,
        'metadata[tranche_id]': String(trancheId),
        'metadata[installment_no]': metadata.installment_no,
        'metadata[idempotency_key]': metadata.idempotency_key,
      });
      return json({
        configured: true, checkoutAvailable: true, mode,
        setup_intent_id: setupIntent.id,
        client_secret: setupIntent.client_secret,
        customer_id: customer.id,
        first_installment_no: Number(metadata.installment_no),
        first_amount_cents: Number(metadata.amount_cents),
        points_emitted: 0,
      });
    }

    // --- tranche_early_payoff: pago único SEPA del Rest-Nennwert + Rest-Agio ---
    const { data: payoff, error: pErr } = await svc.rpc('prepare_tranche_early_payoff', { p_tranche_id: trancheId });
    if (pErr) return json({ error: 'PAYOFF_PREPARE_FAILED', detail: pErr.message }, 400);
    const restCents = Number((payoff as { rest_total_cents?: number })?.rest_total_cents ?? 0);
    if (restCents <= 0) return json({ error: 'NOTHING_TO_PAY_OFF' }, 409);
    const sessionParams: Record<string, string> = {
      mode: 'payment',
      success_url: String(successUrl),
      cancel_url: String(cancelUrl),
      customer_email: user.email ?? '',
      'payment_method_types[0]': 'sepa_debit',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'eur',
      'line_items[0][price_data][unit_amount]': String(Math.max(50, restCents)),
      'line_items[0][price_data][product_data][name]':
        'Reforestal eG — Pago anticipado de tramo (Rest-Nennwert + Rest-Agio) · SEPA-Lastschrift Skatbank',
    };
    for (const [k, v] of Object.entries(metadata)) sessionParams[`metadata[${k}]`] = v;
    sessionParams['metadata[amount_cents]'] = String(restCents);
    const session = await stripePost('checkout/sessions', sessionParams);
    return json({ configured: true, checkoutAvailable: true, url: session.url, sessionId: session.id, mode, amount_cents: restCents, points_emitted: 0 });
  } catch (res) {
    if (res instanceof Response) return res;
    console.error('[create-stripe-checkout]', res);
    return json({ error: 'INTERNAL_ERROR', detail: String(res) }, 500);
  }
});
