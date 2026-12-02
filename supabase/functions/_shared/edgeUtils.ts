// Fase 8 — utilidades compartidas de las Edge Functions (Deno).
// Solo imports vía jsr: (runtime estándar de Supabase Edge Functions).
import { createClient, type SupabaseClient, type User } from 'jsr:@supabase/supabase-js';

export const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, stripe-signature',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

export const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
export const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
export const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

/** Cliente service_role (solo servidor, nunca expuesto al cliente). */
export const serviceClient = (): SupabaseClient =>
  createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

/**
 * Verifica el JWT de usuario del header Authorization y devuelve el User.
 * Lanza Response 401 si falta o no es válido.
 */
export const requireUser = async (req: Request): Promise<User> => {
  const authHeader = req.headers.get('Authorization') ?? '';
  const token = authHeader.replace(/^Bearer\s+/i, '');
  if (!token) throw json({ error: 'AUTH_REQUIRED' }, 401);
  const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.getUser(token);
  if (error || !data?.user) throw json({ error: 'INVALID_JWT' }, 401);
  return data.user;
};

/** Comprueba que el perfil está verificado legalmente (§§ 15, 15b GenG). */
export const requireVerifiedMember = async (userId: string): Promise<void> => {
  const svc = serviceClient();
  const { data, error } = await svc
    .from('profiles')
    .select('membership_stage')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw json({ error: 'PROFILE_LOOKUP_FAILED', detail: error.message }, 500);
  if (data?.membership_stage !== 'VERIFIED_MEMBER_15GENG') {
    throw json({ error: 'LEGAL_VERIFICATION_15_15B_GENG_REQUIRED', stage: data?.membership_stage ?? null }, 403);
  }
};

// --- Stripe (REST, sin SDK para minimizar dependencias) --------------------

export const STRIPE_SECRET_KEY = Deno.env.get('STRIPE_SECRET_KEY') ?? '';
export const STRIPE_WEBHOOK_SECRET = Deno.env.get('STRIPE_WEBHOOK_SECRET') ?? '';

/**misma matemática que src/utils/phase8StripeWallet.js (80 % neto, IVA 19 % incluido, fee 1,5 % + 0,25 €). */
export const stripeSettlement = (brutoEur: number) => {
  const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
  const bruto = round2(brutoEur);
  const iva = round2((bruto * 0.19) / 1.19);
  const stripeFee = round2(bruto * 0.015 + 0.25);
  const net = round2(bruto - iva - stripeFee);
  return { bruto, iva, stripeFee, net, neto80: round2(net * 0.8) };
};

export const stripePost = async (path: string, params: Record<string, string>): Promise<Record<string, unknown>> => {
  const body = new URLSearchParams(params).toString();
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    const err = (data.error as { message?: string })?.message ?? `stripe_${res.status}`;
    throw json({ error: 'STRIPE_ERROR', detail: err }, 502);
  }
  return data;
};

export const stripeGet = async (path: string): Promise<Record<string, unknown>> => {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${STRIPE_SECRET_KEY}` },
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    const err = (data.error as { message?: string })?.message ?? `stripe_${res.status}`;
    throw json({ error: 'STRIPE_ERROR', detail: err }, 502);
  }
  return data;
};
