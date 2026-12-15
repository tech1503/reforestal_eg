// Fase R2-A — Edge Function `run-maintenance-crons`
//
// Protegida por CRON_SECRET (Authorization: Bearer <CRON_SECRET>) o por la
// service_role key. Ejecuta en secuencia, vía service_role:
//   1) run_monthly_soft_entropy()
//   2) run_seedling_90d_rollback()  (+ aviso por correo a los 90 días vía
//      RESEND_API_KEY si está configurada, registrado en cron_email_log)
//   3) release_matured_pending_echoes()
//   4) FGO SEPA: pre-notificación de cuotas (internal_sepa_prenotify_due_installments)
//   5) FGO SEPA: cobro off_session de cuotas VENCIDAS de tramos ACTIVE
//      (PaymentIntent sepa_debit off_session por Stripe; la liquidación
//      la hace el webhook vía internal_settle_tranche_installment, 0 P)
//   6) FGO mora: internal_mark_overdue_tranche_defaults (IN_DEFAULT tras
//      > 14 días de mora; reanuda pausas cuya ventana ya pasó)
//   7) FGO R3-A: maduración del ledger P de 4 estados
//      (internal_process_p_maturations: UNMATURED→STAGE_A, aviso § 307 BGB
//      a 30 días, STAGE_A vencido→STAGE_B)
//   8) FGO R4-A: limpieza de XP-boosts de la tienda digital expirados
//      (internal_cleanup_expired_xp_boosts)
//
// Programación: HTTP cada 24 h (ver docs/audits/PRODUCTION_READINESS_REPORT.md)
//   curl -X POST https://<project-ref>.functions.supabase.co/run-maintenance-crons \
//        -H "Authorization: Bearer $CRON_SECRET" -H "Content-Type: application/json"
import { corsHeaders, json, serviceClient, SUPABASE_SERVICE_ROLE_KEY, STRIPE_SECRET_KEY, stripeGet, stripePost } from '../_shared/edgeUtils.ts';

const CRON_SECRET = Deno.env.get('CRON_SECRET') ?? '';
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, 405);

  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const allowed = (CRON_SECRET && token === CRON_SECRET) || (SUPABASE_SERVICE_ROLE_KEY && token === SUPABASE_SERVICE_ROLE_KEY);
  if (!allowed) return json({ error: 'CRON_AUTH_REQUIRED' }, 401);

  const svc = serviceClient();
  const startedAt = new Date().toISOString();
  const results: Record<string, unknown> = { started_at: startedAt };

  const callRpc = async (name: string, params: Record<string, unknown> = {}) => {
    const { data, error } = await svc.rpc(name, params);
    if (error) throw new Error(`${name}: ${error.message}`);
    return data;
  };

  try {
    results.run_monthly_soft_entropy = await callRpc('run_monthly_soft_entropy');
  } catch (e) { results.run_monthly_soft_entropy = { error: String(e) }; }

  try {
    results.run_seedling_90d_rollback = await callRpc('run_seedling_90d_rollback');
  } catch (e) { results.run_seedling_90d_rollback = { error: String(e) }; }

  try {
    results.release_matured_pending_echoes = await callRpc('release_matured_pending_echoes');
  } catch (e) { results.release_matured_pending_echoes = { error: String(e) }; }

  // --- 4) FGO: pre-notificación SEPA de cuotas que vencen en <= 5 días ---
  try {
    results.sepa_prenotify = await callRpc('internal_sepa_prenotify_due_installments', { p_days: 5 });
  } catch (e) { results.sepa_prenotify = { error: String(e) }; }

  // --- 5) FGO: cobro off_session de cuotas vencidas de tramos ACTIVE ---
  try {
    if (!STRIPE_SECRET_KEY) {
      results.sepa_offsession_charges = { skipped: 'STRIPE_SECRET_KEY no configurada' };
    } else {
      const today = new Date().toISOString().slice(0, 10);
      const { data: overdue } = await svc
        .from('tranche_installments')
        .select('tranche_id, installment_no, amount_total_cents, due_date, participation_tranches!inner(user_id, status, stripe_payment_method_id)')
        .eq('status', 'PENDING')
        .lt('due_date', today)
        .eq('participation_tranches.status', 'ACTIVE')
        .not('participation_tranches.stripe_payment_method_id', 'is', null)
        .limit(100);
      const charged: Array<Record<string, unknown>> = [];
      const failed: Array<Record<string, unknown>> = [];
      for (const row of overdue ?? []) {
        const t = (row as { participation_tranches: { user_id: string; stripe_payment_method_id: string } }).participation_tranches;
        try {
          const pm = await stripeGet(`payment_methods/${t.stripe_payment_method_id}`);
          const customer = String(pm.customer ?? '');
          if (!customer) throw new Error('PM sin customer');
          const pi = await stripePost('payment_intents', {
            amount: String((row as { amount_total_cents: number }).amount_total_cents),
            currency: 'eur',
            customer,
            payment_method: t.stripe_payment_method_id,
            off_session: 'true',
            confirm: 'true',
            'metadata[user_id]': t.user_id,
            'metadata[mode]': 'tranche_installment',
            'metadata[tranche_id]': String((row as { tranche_id: string }).tranche_id),
            'metadata[installment_no]': String((row as { installment_no: number }).installment_no),
            'metadata[idempotency_key]': `cron:${(row as { tranche_id: string }).tranche_id}:${(row as { installment_no: number }).installment_no}:${(row as { due_date: string }).due_date}`,
          });
          await svc.from('tranche_installments')
            .update({ status: 'SCHEDULED', stripe_payment_intent_id: String(pi.id) })
            .eq('tranche_id', (row as { tranche_id: string }).tranche_id)
            .eq('installment_no', (row as { installment_no: number }).installment_no);
          charged.push({ tranche_id: row.tranche_id, installment_no: row.installment_no, payment_intent: pi.id });
        } catch (e) {
          failed.push({ tranche_id: row.tranche_id, installment_no: row.installment_no, error: String(e) });
        }
      }
      results.sepa_offsession_charges = { charged, failed, points_emitted: 0 };
    }
  } catch (e) { results.sepa_offsession_charges = { error: String(e) }; }

  // --- 6) FGO: mora > 14 días → IN_DEFAULT (+ reanudación de pausas vencidas) ---
  try {
    results.mark_overdue_defaults = await callRpc('internal_mark_overdue_tranche_defaults', { p_grace_days: 14 });
  } catch (e) { results.mark_overdue_defaults = { error: String(e) }; }

  // --- 7) FGO R3-A: ciclo de vida del ledger P de 4 estados (cron) ---
  try {
    results.p_ledger_maturations = await callRpc('internal_process_p_maturations');
  } catch (e) { results.p_ledger_maturations = { error: String(e) }; }

  // --- 8) FGO R4-A: limpieza de XP-boosts expirados de la tienda digital ---
  try {
    results.xp_boost_cleanup = await callRpc('internal_cleanup_expired_xp_boosts');
  } catch (e) { results.xp_boost_cleanup = { error: String(e) }; }

  // --- Aviso por correo a prospectos a los 90 días (una vez, sin duplicar) ---
  const emails: Array<{ user_id: string; to: string; provider_id?: string }> = [];
  try {
    const { data: notified } = await svc
      .from('profiles')
      .select('id, rollback_notified_at')
      .eq('membership_stage', 'SEEDLING_PROSPECT')
      .is('rollback_completed_at', null)
      .gte('rollback_notified_at', startedAt.slice(0, 10) + 'T00:00:00') // notificados en esta corrida/día
      .limit(200);
    for (const p of notified ?? []) {
      // dedup: ¿ya se envió aviso en los últimos 14 días?
      const { data: already } = await svc
        .from('cron_email_log')
        .select('id')
        .eq('user_id', p.id)
        .eq('kind', 'seedling_90d_notice')
        .gte('sent_at', new Date(Date.now() - 14 * 86400000).toISOString())
        .maybeSingle();
      if (already) continue;
      const { data: authUser } = await svc.auth.admin.getUserById(p.id);
      const to = authUser?.user?.email;
      if (!to) continue;
      // EA5 — marca legal según phase_mode (system_rules_config, en vivo)
      const { data: phaseRow } = await svc
        .from('system_rules_config')
        .select('json_value')
        .eq('rule_key', 'phase_mode')
        .maybeSingle();
      const phaseMode = String(phaseRow?.json_value ?? 'early_access').replace(/^"|"$/g, '');
      const isEaMail = phaseMode === 'early_access';
      const fromAddr = isEaMail
        ? 'Reforestal <noreply@rfr.st>'
        : (Deno.env.get('RESEND_FROM') ?? 'Reforestal eG <noreply@rfr.st>');
      const mailSubject = isEaMail
        ? 'Reforestal (Early Access) — aviso de 90 días (roll-back del prospecto)'
        : 'Reforestal eG — aviso de 90 días (roll-back del prospecto)';
      const legalNote = isEaMail
        ? '<p><small>Durante la fase Early Access el proyecto es operado temporalmente por Peter Rosinski.</small></p>'
        : '';
      if (RESEND_API_KEY) {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: fromAddr,
            to: [to],
            subject: mailSubject,
            html: `<p>Han pasado 90 días desde tu última actividad. Tienes 14 días de gracia antes del roll-back automático de tu plaza provisional (Módulo V Cap. 2.1).</p><p>Entra en tu panel para conservarla: https://rfr.st/dashboard</p>${legalNote}`,
          }),
        });
        const jr = (await res.json().catch(() => ({}))) as { id?: string };
        await svc.from('cron_email_log').insert({
          user_id: p.id, kind: 'seedling_90d_notice', provider_id: jr.id ?? null,
          details: { to, status: res.status },
        });
        emails.push({ user_id: p.id, to, provider_id: jr.id });
      } else {
        // Sin RESEND_API_KEY: registrar igualmente para no duplicar cuando se active
        await svc.from('cron_email_log').insert({
          user_id: p.id, kind: 'seedling_90d_notice', provider_id: null,
          details: { to, status: 'skipped_no_resend_key' },
        });
        emails.push({ user_id: p.id, to });
      }
    }
  } catch (e) {
    results.seedling_90d_emails = { error: String(e) };
  }
  results.seedling_90d_emails_sent = emails.length;
  results.finished_at = new Date().toISOString();
  return json({ ok: true, results });
});
