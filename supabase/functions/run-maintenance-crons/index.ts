// Fase 8 — Edge Function `run-maintenance-crons`
//
// Protegida por CRON_SECRET (Authorization: Bearer <CRON_SECRET>) o por la
// service_role key. Ejecuta en secuencia, vía service_role:
//   1) run_monthly_soft_entropy()
//   2) run_seedling_90d_rollback()  (+ aviso por correo a los 90 días vía
//      RESEND_API_KEY si está configurada, registrado en cron_email_log para
//      no duplicar emails)
//   3) release_matured_pending_echoes()
//
// Programación (ver docs/audits/PRODUCTION_READINESS_REPORT.md § Fase 8):
//   - HTTP cada 24 h:  curl -X POST https://<project-ref>.functions.supabase.co/run-maintenance-crons \
//                       -H "Authorization: Bearer $CRON_SECRET" -H "Content-Type: application/json"
//   - o pg_cron (si la extensión está habilitada):
//       select cron.schedule('phase8-maintenance-crons', '0 5 * * *',
//         $$ select net.http_post(url := 'https://<project-ref>.functions.supabase.co/run-maintenance-crons',
//            headers := jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>')) $$);
import { corsHeaders, json, serviceClient, SUPABASE_SERVICE_ROLE_KEY } from '../_shared/edgeUtils.ts';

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
      if (RESEND_API_KEY) {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: Deno.env.get('RESEND_FROM') ?? 'Reforestal eG <noreply@rfr.st>',
            to: [to],
            subject: 'Reforestal eG — aviso de 90 días (roll-back del prospecto)',
            html: `<p>Han pasado 90 días desde tu última actividad. Tienes 14 días de gracia antes del roll-back automático de tu plaza provisional (Módulo V Cap. 2.1).</p><p>Entra en tu panel para conservarla: https://rfr.st/dashboard</p>`,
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
