import { supabase } from '@/lib/customSupabaseClient';

/**
 * Myzel 3.0 — Capa de acceso a datos sobre contratos vivos únicamente.
 * Prohibido usar tablas legacy (referrals, Beneficios/Startnext,
 * reforestal_credits_ledger, reforestal_user_balances, quest_completions):
 * aisladas y marcadas DEPRECATED en Fase 3.
 */
export const api = {
  myzel: {
    /** Red omnidireccional de 4 grados (BFS simétrico). */
    network: async (userId, maxDepth = 4) => {
      const { data, error } = await supabase.rpc('myzel_network', {
        p_user_id: userId,
        p_max_depth: maxDepth,
      });
      return { data, error };
    },
    /** Vecinos de Grado 1 únicamente. */
    grade1: async (userId) => {
      const { data, error } = await supabase.rpc('myzel_network', {
        p_user_id: userId,
        p_max_depth: 1,
      });
      return { data: (data || []).filter(n => Number(n.degree) === 1), error };
    },
  },
  wallet: {
    /** Historial del ledger atómico (append-only). */
    ledger: async (userId, limit = 50) => {
      const { data, error } = await supabase
        .from('ic_ledger')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(limit);
      return { data, error };
    },
    /** Lotes inmaduros (<90 días) disponibles para gasto LIFO. */
    lifoLots: async (userId) => {
      const { data, error } = await supabase.rpc('wallet_lifo_lots', { p_user_id: userId });
      return { data, error };
    },
    /** Gasto estricto LIFO sobre puntos inmaduros. */
    spendLifo: async (userId, amount, source, metadata = {}) => {
      const { data, error } = await supabase.rpc('wallet_lifo_deduct', {
        p_user_id: userId,
        p_amount: amount,
        p_source: source,
        p_metadata: metadata,
      });
      return { data, error };
    },
  },
  landDollar: {
    /** Token Land-Dollar propio (PK short_code). */
    get: async (userId) => {
      const { data, error } = await supabase
        .from('land_dollar_tokens')
        .select('*')
        .eq('first_claimed_by_user_id', userId)
        .maybeSingle();
      return { data, error };
    },
  },
  sponsorPool: {
    /** Stock FIFO del Paten-Pool (solo lectura; la escritura es server-side). */
    queue: async () => {
      const { data, error } = await supabase
        .from('sponsor_pool_queue')
        .select('*')
        .gt('shares_remaining', 0)
        .order('created_at', { ascending: true });
      return { data, error };
    },
  },
};

export default api;
