import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { supabase } from '@/lib/customSupabaseClient';

export const PILLAR_IDS = ['environment', 'community', 'data'];

/**
 * XP por pilar leído de `xp_award_log` (SELECT pillar, amount sumado por pilar)
 * con niveles canónicos de `xp_level_thresholds`.
 * Solo lectura; el servidor es la fuente de verdad (profiles.xp = total).
 */
export function usePillarXp() {
  const { user } = useAuth();
  const [xpByPillar, setXpByPillar] = useState({ environment: 0, community: 0, data: 0 });
  const [thresholds, setThresholds] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;

    const fetchThresholds = async () => {
      const { data, error } = await supabase
        .from('xp_level_thresholds')
        .select('level, xp_required')
        .order('level', { ascending: true });
      if (!error && mounted) setThresholds(data || []);
    };

    fetchThresholds();

    if (!user?.id) {
      setXpByPillar({ environment: 0, community: 0, data: 0 });
      setLoading(false);
      return undefined;
    }

    const fetchXp = async () => {
      try {
        // EA12 — XP por pilar desde xp_award_log (tabla viva del motor FGO)
        const { data, error } = await supabase
          .from('xp_award_log')
          .select('pillar, amount')
          .eq('user_id', user.id);

        if (error) {
          console.warn('[PillarXp] xp_award_log no disponible:', error.message);
          return;
        }

        const next = { environment: 0, community: 0, data: 0 };
        for (const row of data || []) {
          if (PILLAR_IDS.includes(row.pillar)) {
            next[row.pillar] += Number(row.amount) || 0;
          }
        }
        if (mounted) setXpByPillar(next);
      } catch (err) {
        console.error('[PillarXp] Error cargando xp_award_log:', err);
      } finally {
        if (mounted) setLoading(false);
      }
    };

    fetchXp();

    const channel = supabase
      .channel(`pillar_xp_${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'xp_award_log', filter: `user_id=eq.${user.id}` }, fetchXp)
      .subscribe();

    return () => {
      mounted = false;
      supabase.removeChannel(channel);
    };
  }, [user?.id]);

  const pillars = useMemo(() => {
    const sorted = [...thresholds].sort((a, b) => a.xp_required - b.xp_required);
    const levelFor = (xp) => {
      let lvl = 1;
      for (const t of sorted) {
        if (xp >= t.xp_required) lvl = t.level;
        else break;
      }
      return lvl;
    };
    const nextThresholdFor = (xp, lvl) => {
      const idx = sorted.findIndex((t) => t.level === lvl);
      const next = sorted[idx + 1];
      return next ? next.xp_required : sorted[sorted.length - 1]?.xp_required || xp;
    };
    return PILLAR_IDS.map((id) => {
      const xp = xpByPillar[id] || 0;
      const level = levelFor(xp);
      const cur = sorted.find((t) => t.level === level)?.xp_required || 0;
      const nxt = nextThresholdFor(xp, level);
      const intoLevel = Math.max(0, xp - cur);
      const span = Math.max(1, nxt - cur);
      const progress = Math.min(100, (intoLevel / span) * 100);
      return { id, xp, level, intoLevel, progress, target: span, nextXp: nxt };
    });
  }, [xpByPillar, thresholds]);

  return { pillars, loading, rawXp: xpByPillar, thresholds };
}

export default usePillarXp;
