// @refresh reset
import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useTierLogic } from '@/hooks/useTierLogic';
import { useRealtimeProfileUpdate } from '@/hooks/useRealtimeProfileUpdate';
import { getFinancialContext, fetchPillarXp } from '@/services/phygitalService';
import { xpLevelFromXp } from '@/utils/phase4Phygital';

const FinancialContext = createContext(undefined);

export const FinancialProvider = ({ children }) => {
  const { user, loading: authLoading } = useAuth();
  const {
    userTier,
    tierBenefits,
    loading: tierLoading,
    fetchUserTier
  } = useTierLogic();

  useRealtimeProfileUpdate();

  const [balance, setBalance] = useState(0);        // Total de puntos (P) — get_p_wallet_summary
  const [immatureBalance, setImmatureBalance] = useState(0); // en maduración (calculado en servidor)
  const [matureBalance, setMatureBalance] = useState(0);      // listos para cosechar
  const [lifetimeScore, setLifetimeScore] = useState(0);
  const [landDollar, setLandDollar] = useState(null);
  const [consolidatedDm2, setConsolidatedDm2] = useState(0);
  const [contributions, setContributions] = useState(null);
  const [pointBalance, setPointBalance] = useState(0); // saldo total de puntos (P)
  const [loading, setLoading] = useState(true);

  // Contexto extendido desde el RPC get_financial_context (pilares, topes, stage)
  const [financialContext, setFinancialContext] = useState(null);
  const [pillarXp, setPillarXp] = useState({ environment: 0, data: 0, community: 0 });
  const [pillarLevels, setPillarLevels] = useState({ A: 1, D: 1, C: 1 });

  const fetchFinancialData = useCallback(async () => {
    if (!user?.id) {
      setBalance(0);
      setImmatureBalance(0);
      setMatureBalance(0);
      setLifetimeScore(0);
      setLandDollar(null);
      setConsolidatedDm2(0);
      setContributions(null);
      setFinancialContext(null);
      setPillarXp({ environment: 0, data: 0, community: 0 });
      setPillarLevels({ A: 1, D: 1, C: 1 });
      setLoading(false);
      return;
    }

    try {
      // R5-B — MOTOR FGO ÚNICO: get_p_wallet_summary (p_lots + p_ledger_events, Micro-P)
      const { data: w, error: wErr } = await supabase.rpc('get_p_wallet_summary');
      if (wErr) throw wErr;
      if (w?.ok) {
        const unripe = Number(w.unmatured_p) || 0;
        const mature = (Number(w.matured_stage_a_p) || 0) + (Number(w.parked_weg_b_p) || 0) + (Number(w.matured_stage_b_p) || 0);
        setBalance(unripe + mature);
        setImmatureBalance(unripe);
        setMatureBalance(mature);
        setPointBalance(unripe + mature);
      }

      // Contexto extendido (pilares XP, topes, stage de membresía)
      let rpcCtx = null;
      try {
        rpcCtx = await getFinancialContext(user.id);
        setFinancialContext(rpcCtx || null);
        if (rpcCtx) setConsolidatedDm2(Number(rpcCtx.fixed_dm2) || 0);
      } catch (rpcErr) {
        console.warn('[FinancialContext] get_financial_context no disponible:', rpcErr?.message || rpcErr);
      }

      const xp = await fetchPillarXp(user.id);
      setPillarXp(xp);
      setPillarLevels({
        A: xpLevelFromXp(xp.environment || 0),
        D: xpLevelFromXp(xp.data || 0),
        C: xpLevelFromXp(xp.community || 0),
      });

      const { data: ld } = await supabase.from('land_dollar_tokens').select('*').eq('first_claimed_by_user_id', user.id).maybeSingle();
      setLandDollar(ld);

      const { data: contrib } = await supabase.from('contributions')
        .select('*')
        .eq('user_id', user.id)
        .order('contribution_date', { ascending: false })
        .limit(1)
        .maybeSingle();
      setContributions(contrib);

      const { data: sc } = await supabase
        .from('share_conversions')
        .select('shares_converted')
        .eq('user_id', user.id);
      const consolidated = (sc || []).reduce((s, r) => s + (Number(r.shares_converted) || 0), 0);
      if (!rpcCtx) setConsolidatedDm2(consolidated);

      await fetchUserTier();

    } catch (err) {
      console.error("Error fetching financial data:", err);
    } finally {
      setLoading(false);
    }
  }, [user?.id, fetchUserTier]);

  useEffect(() => {
    if (user?.id && !authLoading) {
      fetchFinancialData();

      const channel = supabase
        .channel('financial_updates_global')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'p_ledger_events', filter: `user_id=eq.${user.id}` }, () => fetchFinancialData())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'p_lots', filter: `user_id=eq.${user.id}` }, () => fetchFinancialData())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'founding_pioneer_metrics', filter: `user_id=eq.${user.id}` }, () => fetchFinancialData())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'user_purchases', filter: `user_id=eq.${user.id}` }, () => fetchFinancialData())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'land_dollar_tokens', filter: `first_claimed_by_user_id=eq.${user.id}` }, () => fetchFinancialData())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'contributions', filter: `user_id=eq.${user.id}` }, () => fetchFinancialData())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'share_conversions', filter: `user_id=eq.${user.id}` }, () => fetchFinancialData())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles', filter: `id=eq.${user.id}` }, () => fetchFinancialData())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'user_xp', filter: `user_id=eq.${user.id}` }, () => fetchFinancialData())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'node_brightness', filter: `node_id=eq.${user.id}` }, () => fetchFinancialData())
        .subscribe();

      return () => { supabase.removeChannel(channel); };
    } else if (!authLoading) {
      setLoading(false);
    }
  }, [user?.id, authLoading, fetchFinancialData]);

  const value = useMemo(() => ({
    balance,
    immatureBalance,
    matureBalance,
    impactCredits: balance,
    lifetimeScore,
    landDollar,
    consolidatedDm2,
    contributions,
    pointBalance,
    userTier,
    tierBenefits,
    loading: loading || tierLoading,
    refreshFinancials: fetchFinancialData,
    // get_financial_context (RPC) + pilares XP
    financialContext,
    pillarXp,
    pillarLevels,
    fixedDm2: financialContext?.fixed_dm2 ?? consolidatedDm2,
    unripePointsLifo: financialContext?.unripe_points_lifo ?? immatureBalance,
    maturePoints: financialContext?.mature_points ?? matureBalance,
    pioneerHarvestedDm2: financialContext?.pioneer_harvested_dm2 ?? 0,
    pioneerCorridorRemainingDm2: financialContext?.pioneer_corridor_remaining_dm2 ?? 100,
    monthlyEffortPointsUsed: financialContext?.monthly_effort_points_used ?? 0,
    monthlyEffortCap: financialContext?.monthly_effort_cap ?? 300,
    yearlyNetworkBountyEurUsed: financialContext?.yearly_conversion_eur_used ?? 0,
    yearlyNetworkBountyCapEur: financialContext?.yearly_conversion_cap_eur ?? 255,
    brightnessPct: financialContext?.brightness_pct ?? 100,
    membershipStage: financialContext?.membership_stage ?? null,
    prepaidLdCredits: financialContext?.prepaid_ld_credits ?? 0,
    personalLdPointsCap: financialContext?.personal_ld_points_cap ?? 0,
    walletDisplayNameMode: financialContext?.wallet_display_name_mode ?? 'NICKNAME',
    nickname: financialContext?.nickname ?? null,
  }), [balance, immatureBalance, matureBalance, lifetimeScore, landDollar, consolidatedDm2, contributions, pointBalance, userTier, tierBenefits, loading, tierLoading, fetchFinancialData, financialContext, pillarXp, pillarLevels]);

  return <FinancialContext.Provider value={value}>{children}</FinancialContext.Provider>;
};

export const useFinancial = () => {
  const context = useContext(FinancialContext);
  if (context === undefined) {
    throw new Error('useFinancial must be used within a FinancialProvider');
  }
  return context;
};

export default FinancialProvider;
