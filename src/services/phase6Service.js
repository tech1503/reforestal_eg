/**
 * Fase 6 — Cliente de los RPCs de Staging (zbpdmynzossclbkoisgx):
 * migraciones 20261124000000–20261124060000.
 *
 * Firmas exactas:
 *  - purchase_trueque_item(p_product_id uuid, p_quantity int DEFAULT 1)
 *  - get_myzel_2d_graph()
 *  - activate_subscription(p_plan text, p_idempotency_key text DEFAULT NULL)
 *  - register_member_verification_15geng(first,last,street,zip,city,country,birth_date,declaration)
 *  - harvest_mature_dm2(p_shares_count int, p_accept_15b_geng boolean DEFAULT true)
 *  - unlock_myzel_grade_lifo(p_grade int, p_idempotency_key text DEFAULT NULL)
 *  - cancel_subscription_with_brake(p_subscription_id uuid DEFAULT NULL)
 *  - donate_to_sponsor_pool(p_eur_amount numeric, p_points_amount integer, p_idempotency_key text)
 *  - submit_governance_vote(p_proposal_id uuid, p_vote text, p_comment text)
 *  - buy_serendipity_ticket(p_idempotency_key text DEFAULT NULL)
 */
import { supabase } from '@/lib/customSupabaseClient';

const rpc = async (name, params) => {
  const { data, error } = await supabase.rpc(name, params);
  if (error) throw error;
  return data;
};

// --- Fase 6: Trueque / Grafo 2D / Suscripciones ---------------------------
export const purchaseTruequeItem = (productId, quantity = 1) =>
  rpc('purchase_trueque_item', { p_product_id: productId, p_quantity: quantity });

export const getMyzel2dGraph = () => rpc('get_myzel_2d_graph', {});

export const activateSubscription = (plan, idempotencyKey = null) =>
  rpc('activate_subscription', { p_plan: plan, p_idempotency_key: idempotencyKey || `sub:${plan}:${Date.now()}` });

// --- Compuerta legal §§ 15/15b/30 Abs. 2 GenG + Cosecha §15b ---------------
export const registerMemberVerification15geng = (form) =>
  rpc('register_member_verification_15geng', {
    p_first_name: form.firstName,
    p_last_name: form.lastName,
    p_street: form.street,
    p_zip: form.zip,
    p_city: form.city,
    p_country: form.country,
    p_birth_date: form.birthDate,
    p_declaration_accepted: form.declarationAccepted === true,
  });

export const harvestMatureDm2 = (sharesCount, accept15b = true) =>
  rpc('harvest_mature_dm2', { p_shares_count: sharesCount, p_accept_15b_geng: accept15b });

// --- Dual-Unlocking + Kündigungsbremse --------------------------------------
export const unlockMyzelGradeLifo = (grade, idempotencyKey = null) =>
  rpc('unlock_myzel_grade_lifo', { p_grade: grade, p_idempotency_key: idempotencyKey || `unlock-g${grade}:${Date.now()}` });

export const cancelSubscriptionWithBrake = (subscriptionId = null) =>
  rpc('cancel_subscription_with_brake', { p_subscription_id: subscriptionId });

// --- Fondo Comunitario de Padrinos ------------------------------------------
export const donateToSponsorPool = ({ eurAmount = null, pointsAmount = null }) =>
  rpc('donate_to_sponsor_pool', {
    p_eur_amount: eurAmount,
    p_points_amount: pointsAmount,
    p_idempotency_key: `donate:${Date.now()}`,
  });

// --- Gobernanza + Serendipity ------------------------------------------------
export const submitGovernanceVote = (proposalId, vote, comment = null) =>
  rpc('submit_governance_vote', { p_proposal_id: proposalId, p_vote: vote, p_comment: comment });

export const buySerendipityTicket = () =>
  rpc('buy_serendipity_ticket', { p_idempotency_key: `serendipity:${Date.now()}` });

// --- Lecturas directas (RLS own) ---------------------------------------------
export const fetchActiveSubscription = async (userId) => {
  const { data, error } = await supabase
    .from('subscriptions')
    .select('id, plan_type, status, start_date, end_date')
    .eq('user_id', userId)
    .eq('status', 'active')
    .order('start_date', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
};

export const fetchQuarterlyReservedDm2 = async (userId) => {
  const { data, error } = await supabase
    .from('quarterly_share_claims')
    .select('dm2_claimed, skr04_account, status, quarter')
    .eq('user_id', userId)
    .eq('status', 'RESERVED_QUARTERLY');
  if (error) throw error;
  return (data || []).reduce((s, r) => s + (Number(r.dm2_claimed) || 0), 0);
};

export const fetchTruequeProducts = async () => {
  const { data, error } = await supabase
    .from('exchange_products')
    .select('id, name, description, category, price, price_points, eur_fee, kind, requires_verified, wax_seal, ld_bills_per_unit, is_active, stock, image_url, bonus_pct')
    .eq('is_active', true)
    .not('price_points', 'is', null)
    .order('price_points', { ascending: true });
  if (error) throw error;
  return data || [];
};

export const fetchMyPurchases = async (userId) => {
  const { data, error } = await supabase
    .from('user_purchases')
    .select('id, product_id, credits_spent, quantity, status, purchased_at')
    .eq('user_id', userId)
    .order('purchased_at', { ascending: false })
    .limit(20);
  if (error) throw error;
  return data || [];
};

export const fetchProposals = async () => {
  const { data, error } = await supabase
    .from('proposals')
    .select('id, title, description, status, options, vote_type, start_date, end_date, created_at, created_by')
    .neq('status', 'draft')
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw error;
  return data || [];
};

export const fetchMyVotes = async (userId) => {
  const { data, error } = await supabase
    .from('votes')
    .select('proposal_id, vote, comment, created_at')
    .eq('user_id', userId);
  if (error) throw error;
  return data || [];
};

export const fetchVoteCounts = async (proposalId) => {
  const { data, error } = await supabase
    .from('votes')
    .select('vote')
    .eq('proposal_id', proposalId);
  if (error) throw error;
  const counts = {};
  (data || []).forEach((v) => { counts[v.vote] = (counts[v.vote] || 0) + 1; });
  return counts;
};

export const createProposal = async (userId, { title, description, options }) => {
  const { data, error } = await supabase
    .from('proposals')
    .insert({
      title,
      description,
      created_by: userId,
      status: 'open',
      options: Array.isArray(options) && options.length >= 2 ? options : ['A favor', 'En contra'],
      vote_type: 'classic',
      start_date: new Date().toISOString(),
    })
    .select('id, title, status, created_at')
    .single();
  if (error) throw error;
  return data;
};

export const fetchSerendipityTicketsMonth = async (userId) => {
  const month = new Date().toISOString().slice(0, 7);
  const { data, error } = await supabase
    .from('serendipity_tickets')
    .select('id, month, points_spent, created_at')
    .eq('user_id', userId)
    .eq('month', month);
  if (error) throw error;
  return data || [];
};
