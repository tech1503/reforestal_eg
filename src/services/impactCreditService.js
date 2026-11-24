
import { supabase } from '@/lib/customSupabaseClient';

/**
 * Impact Credits Service
 * Centralized service for all Impact Credits operations
 * Single source of truth for IC transactions
 */

/**
 * Client-side emission is intentionally disabled.
 * Impact Credits must be issued by server-side RPCs (complete_onboarding,
 * submit_mission_response, etc.) using a SECURITY DEFINER function and a
 * mandatory idempotency key.
 * @returns {Promise<{success: boolean, error: string}>}
 */
export const emitImpactCredits = async () => {
  console.warn('[ImpactCredits] Client-side emission disabled. Rewards must be issued by a server-side RPC.');
  return {
    success: false,
    error: 'CLIENT_EMISSION_DISABLED'
  };
};

/**
 * Fetches a user's Impact Credits history with pagination and filtering
 * @param {Object} params - Query parameters
 * @param {string} params.user_id - User ID
 * @param {number} [params.limit=50] - Results per page
 * @param {number} [params.offset=0] - Offset for pagination
 * @param {string} [params.source_filter] - Optional source filter
 * @returns {Promise<{success: boolean, data?: Array, total?: number, error?: string}>}
 */
export const getImpactCreditsHistory = async ({ 
  user_id, 
  limit = 50, 
  offset = 0,
  source_filter = null 
}) => {
  try {
    if (!user_id) {
      return { 
        success: false, 
        error: 'user_id is required' 
      };
    }

    // Build query
    let query = supabase
      .from('impact_credits')
      .select('*', { count: 'exact' })
      .eq('user_id', user_id)
      .order('issued_date', { ascending: false })
      .range(offset, offset + limit - 1);

    // Apply source filter if provided
    if (source_filter) {
      query = query.eq('source', source_filter);
    }

    const { data, error, count } = await query;

    if (error) {
      console.error('History fetch error:', error);
      return { 
        success: false, 
        error: error.message 
      };
    }

    return { 
      success: true, 
      data: data || [], 
      total: count || 0 
    };

  } catch (err) {
    console.error('Unexpected error in getImpactCreditsHistory:', err);
    return { 
      success: false, 
      error: err.message 
    };
  }
};

/**
 * Gets Impact Credits summary for a user
 * @param {string} user_id - User ID
 * @returns {Promise<{success: boolean, summary?: object, error?: string}>}
 */
export const getImpactCreditsSummary = async (user_id) => {
  try {
    if (!user_id) {
      return { 
        success: false, 
        error: 'user_id is required' 
      };
    }

    // Fetch all IC transactions
    const { data: credits, error: creditsError } = await supabase
      .from('impact_credits')
      .select('amount, source')
      .eq('user_id', user_id);

    if (creditsError) {
      console.error('Summary fetch error:', creditsError);
      return { 
        success: false, 
        error: creditsError.message 
      };
    }

    // Fetch all purchases (spent IC)
    const { data: purchases, error: purchasesError } = await supabase
      .from('user_purchases')
      .select('credits_spent')
      .eq('user_id', user_id);

    if (purchasesError) {
      console.error('Purchases fetch error:', purchasesError);
      return { 
        success: false, 
        error: purchasesError.message 
      };
    }

    // Calculate totals
    const totalEarned = credits?.reduce((sum, c) => sum + parseFloat(c.amount || 0), 0) || 0;
    const totalSpent = purchases?.reduce((sum, p) => sum + parseFloat(p.credits_spent || 0), 0) || 0;
    const balance = totalEarned - totalSpent;

    // Group by source
    const bySource = credits?.reduce((acc, c) => {
      const source = c.source || 'unknown';
      acc[source] = (acc[source] || 0) + parseFloat(c.amount || 0);
      return acc;
    }, {}) || {};

    return { 
      success: true, 
      summary: {
        totalEarned,
        totalSpent,
        balance,
        bySource,
        transactionCount: credits?.length || 0
      }
    };

  } catch (err) {
    console.error('Unexpected error in getImpactCreditsSummary:', err);
    return { 
      success: false, 
      error: err.message 
    };
  }
};

/**
 * Spends Impact Credits (for purchases)
 * @param {Object} params - Spend parameters
 * @param {string} params.user_id - User ID
 * @param {number} params.amount - Amount to spend
 * @param {string} params.product_id - Product being purchased
 * @param {number} params.quantity - Quantity
 * @returns {Promise<{success: boolean, data?: object, error?: string}>}
 */
export const spendImpactCredits = async ({ user_id, amount, product_id, quantity }) => {
  try {
    if (!user_id || !amount || !product_id || !quantity) {
      return { 
        success: false, 
        error: 'Missing required parameters' 
      };
    }

    // Check balance first
    const summaryResult = await getImpactCreditsSummary(user_id);
    if (!summaryResult.success) {
      return summaryResult;
    }

    if (summaryResult.summary.balance < amount) {
      return { 
        success: false, 
        error: 'Insufficient Impact Credits balance' 
      };
    }

    // Myzel 3.0 — gasto estricto LIFO sobre puntos inmaduros (< 90 días)
    const { data, error } = await supabase.rpc('wallet_lifo_deduct', {
      p_user_id: user_id,
      p_amount: amount,
      p_source: 'trueque_purchase',
      p_metadata: { product_id, quantity, reason: `Purchase: ${product_id} x${quantity}` }
    });

    if (error) {
      console.error('Impact Credits spend error:', error);
      return { 
        success: false, 
        error: error.message || 'Failed to spend Impact Credits' 
      };
    }

    return { 
      success: true, 
      data: data || { user_id, product_id, credits_spent: amount, quantity, status: 'completed' }
    };

  } catch (err) {
    console.error('Unexpected error in spendImpactCredits:', err);
    return { 
      success: false, 
      error: err.message || 'Unexpected error spending Impact Credits' 
    };
  }
};

export default {
  emitImpactCredits,
  getImpactCreditsHistory,
  getImpactCreditsSummary,
  spendImpactCredits
};
