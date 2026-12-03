import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Leaf } from 'lucide-react';
import { supabase } from '@/lib/customSupabaseClient';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { Skeleton } from '@/components/ui/skeleton';
import { formatNumber } from '@/lib/utils';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { maturityDays } from '@/utils/phase95SystemConfig';

/**
 * Monitor de Maduración Biológica (días vivos desde la config) & Corredor Pionero.
 * Sustituye al antiguo VestingScheduleChart (vesting 48 meses abolido).
 * Fuente real: tabla p_lots (motor FGO) + profiles.pioneer_harvested_dm2.
 */
const LifoMaturityMonitor = () => {
  const { t } = useTranslation();
  const { user, profile } = useAuth();
  const { config } = useSystemConfig();
  const MATURITY_DAYS = maturityDays(config); // Fase 9.5/10: vivo desde system_rules_config (fallback 90)
  const [lots, setLots] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      if (!user?.id) { setLoading(false); return; }
      try {
        const { data, error } = await supabase
          .from('p_lots')
          .select('id, micro_p_remaining, created_at, state')
          .eq('user_id', user.id)
          .gt('micro_p_remaining', 0);
        if (error) console.warn('[LifoMaturityMonitor] p_lots:', error.message);
        if (mounted) setLots(data || []);
      } finally {
        if (mounted) setLoading(false);
      }
    };
    load();
    return () => { mounted = false; };
  }, [user?.id]);

  const now = Date.now();
  const matured = lots.filter(l => (now - new Date(l.created_at).getTime()) >= MATURITY_DAYS * 86400000);
  const pending = lots.filter(l => (now - new Date(l.created_at).getTime()) < MATURITY_DAYS * 86400000);
  const harvestedDm2 = Number(profile?.pioneer_harvested_dm2 || 0);
  const pioneerRemaining = Math.max(0, 100 - harvestedDm2); // Corredor Pionero: primeros 100 dm² con cosecha inmediata

  if (loading) return <Skeleton className="h-24 w-full rounded-xl" />;

  return (
    <div className="bg-card rounded-xl p-6 border border-border shadow-sm space-y-4">
      <div className="flex items-center gap-2">
        <Leaf className="w-5 h-5 text-[#5b8370]" />
        <h3 className="font-bold text-[#053127] dark:text-[#c2d2c1]">
          {t('wallet.maturity_monitor.title', 'Maduración biológica ({{days}} días)', { days: MATURITY_DAYS })}
        </h3>
      </div>

      {pioneerRemaining > 0 && (
        <p className="text-sm text-[#5b8370] font-medium">
          {t('wallet.maturity_monitor.pioneer_corridor', 'Corredor Pionero activo: aún puedes cosechar {n} dm² con cosecha inmediata.', { n: pioneerRemaining })}
        </p>
      )}

      <div className="grid grid-cols-2 gap-4">
        <div className="rounded-lg bg-emerald-500/10 p-3">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">{t('wallet.maturity_monitor.unripe', 'Cesta Verde (<{{days}}d)', { days: MATURITY_DAYS })}</p>
          <p className="text-2xl font-black text-emerald-600">{formatNumber(pending.reduce((s, l) => s + (Number(l.micro_p_remaining) || 0) / 1000, 0))} P</p>
        </div>
        <div className="rounded-lg bg-amber-500/10 p-3">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">{t('wallet.maturity_monitor.mature', 'Cesta Dorada (≥{{days}}d)', { days: MATURITY_DAYS })}</p>
          <p className="text-2xl font-black text-amber-600">{formatNumber(matured.reduce((s, l) => s + (Number(l.micro_p_remaining) || 0) / 1000, 0))} P</p>
        </div>
      </div>

      {pending.length > 0 && (
        <div className="space-y-1">
          {pending.slice(0, 3).map((l, i) => {
            const ageDays = Math.floor((now - new Date(l.created_at).getTime()) / 86400000);
            const pct = Math.min(100, Math.round((ageDays / MATURITY_DAYS) * 100));
            return (
              <div key={i}>
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>{formatNumber((Number(l.micro_p_remaining) || 0) / 1000)} P</span><span>{ageDays}/{MATURITY_DAYS} d</span>
                </div>
                <div className="h-1.5 rounded bg-muted overflow-hidden">
                  <div className="h-full bg-gradient-to-r from-emerald-500 to-amber-500" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default LifoMaturityMonitor;
