import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Gauge, Layers, Loader2, RefreshCw, Sparkles, TrendingUp, Users } from 'lucide-react';
import { supabase } from '@/lib/customSupabaseClient';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { useToast } from '@/components/ui/use-toast';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { cn, formatNumber } from '@/lib/utils';

/**
 * S3 — Tabla de Progresión de Niveles XP (leída de
 * get_user_xp_and_progression_summary: xp_levels_table configurable,
 * umbrales actual/siguiente, cupo de aliados directos Grado 1 y
 * missed_p_last_7d por permeabilidad del micelio < 100 %).
 * Props opcionales: `summary` (evita otra llamada si el padre ya la tiene)
 * y `onRefreshed` (avisa al padre tras actualizar al 100 %).
 */
const XpProgressionPanel = ({ summary: summaryProp, onRefreshed }) => {
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  // EA13 — modo dual: en early_access el panel explica SOLO niveles de XP y
  // desbloqueos gratuitos; en production se muestra la tabla FGO completa
  // (cupo de aliados Grado 1, aviso de Puntos no captados, participaciones).
  const { isEarlyAccess } = useSystemConfig();
  const lang = (i18n.language || 'es').split('-')[0];

  const [summary, setSummary] = useState(summaryProp || null);
  const [loading, setLoading] = useState(!summaryProp);
  const [busy, setBusy] = useState(false);

  const fetchSummary = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase.rpc('get_user_xp_and_progression_summary');
      if (error) throw error;
      if (data?.ok) setSummary(data);
    } catch (err) {
      console.warn('[S3 progression]', err?.message || err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (summaryProp) { setSummary(summaryProp); setLoading(false); }
    else fetchSummary();
  }, [summaryProp, fetchSummary]);

  const handleRefreshTo100 = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc('refresh_myzel_activity', { p_mission_code: 'daily_refresh' });
      if (error) throw error;
      toast({
        title: t('s3.missed.done_title', 'Micelio al 100 % de nuevo'),
        description: t('s3.missed.done_desc', '+{{xp}} XP con tu multiplicador activo. Solo XP, nunca Puntos.', { xp: data?.xp_awarded ?? 0 }),
        className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
      });
      await fetchSummary();
      onRefreshed?.();
    } catch (err) {
      toast({ variant: 'destructive', title: t('r4.myzel.err', 'No se pudo completar la acción'), description: err?.message || String(err) });
    } finally {
      setBusy(false);
    }
  };

  const xp = Number(summary?.xp) || 0;
  const level = Number(summary?.xp_level) || 1;
  const curMin = Number(summary?.current_level_min_xp ?? 0);
  const nextMin = Number(summary?.next_level_min_xp ?? summary?.xp_next_level_threshold ?? 0);
  const totalSpan = Math.max(1, nextMin - curMin);
  const doneSpan = Math.max(0, Math.min(totalSpan, xp - curMin));
  const progressPct = Math.max(0, Math.min(100, Math.round((doneSpan / totalSpan) * 100)));
  const levelsTable = Array.isArray(summary?.xp_levels_table) ? summary.xp_levels_table : [];
  const maxG1 = Number(summary?.max_degree1_contacts) || 0;
  const curG1 = Number(summary?.current_degree1_contacts) || 0;
  const missedP = Number(summary?.missed_p_last_7d) || 0;

  const unlockSummary = (row) => {
    if (!row) return '';
    if (lang === 'de') return row.unlock_summary_de || row.unlock_summary_es || '';
    return row.unlock_summary_es || row.unlock_summary_de || '';
  };

  return (
    <section aria-labelledby="s3-xp-progression" className="rounded-2xl border border-border bg-card p-5 md:p-6 shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p id="s3-xp-progression" className="text-[10px] font-black uppercase tracking-[0.22em] text-[#5b8370] dark:text-[#A3C9A8] inline-flex items-center gap-1.5">
            <Gauge size={12} /> {t('s3.progression.overline', 'Progresión de niveles XP')}
          </p>
          <h3 className="text-lg font-extrabold text-foreground">{t('s3.progression.title', 'Tu nivel, tu red y tus desbloqueos')}</h3>
        </div>
        {summary && (
          <Badge className="bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-400 border-0 font-black">
            {t('s3.progression.current', 'Nivel {{level}} · {{xp}} XP acumulados', { level, xp: formatNumber(xp) })}
          </Badge>
        )}
      </div>

      {loading && !summary ? (
        <div className="flex items-center gap-2 text-xs text-muted-foreground py-4">
          <Loader2 size={14} className="animate-spin" /> {t('s3.progression.loading', 'Cargando tu progresión…')}
        </div>
      ) : summary ? (
        <>
          {/* Progreso hacia el siguiente nivel */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-muted-foreground mb-1.5">
              <span className="inline-flex items-center gap-1.5"><TrendingUp size={12} /> {t('s3.progression.progress_label', '{{done}} / {{total}} XP', { done: formatNumber(doneSpan), total: formatNumber(totalSpan) })}</span>
              <span>{nextMin > 0 ? t('s3.progression.next', 'Siguiente nivel: {{xp}} XP', { xp: formatNumber(nextMin) }) : '—'}</span>
            </div>
            <Progress value={progressPct} className="h-2" indicatorClassName="bg-gradient-to-r from-[#2E4F3E] to-[#A3C9A8]" />
            {isEarlyAccess ? (
              <p className="text-[11px] text-muted-foreground mt-1.5 inline-flex items-center gap-1.5">
                <Sparkles size={12} /> {t('s3.progression.ea_note', 'Plataforma Early Access (gratuita): aquí ves tus niveles de XP y desbloqueos gratuitos (solo XP, nunca Puntos).')}
              </p>
            ) : (
            <p className="text-[11px] text-muted-foreground mt-1.5 inline-flex items-center gap-1.5">
              <Users size={12} /> {t('s3.progression.g1', 'Aliados directos (Grado 1): {{current}} / {{max}}', { current: curG1, max: maxG1 })}
            </p>
            )}
          </div>

          {/* Aviso transparente D_Myzel < 100 % + actualización al 100 % (solo production: habla de Puntos/aportes) */}
          {!isEarlyAccess && missedP > 0 && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 flex flex-wrap items-center gap-3">
              <p className="text-[11px] font-bold text-amber-800 dark:text-amber-300 flex-1 min-w-[200px]">
                {t('s3.missed.notice', 'Con 1 breve actualización habrías recibido {{p}} P adicionales en los últimos 7 días.', { p: formatNumber(missedP) })}
              </p>
              <Button type="button" size="sm" onClick={handleRefreshTo100} disabled={busy} className="h-8 bg-gradient-gold-brand text-[#063127] font-black text-[11px] hover:brightness-110">
                {busy ? <Loader2 size={12} className="mr-1.5 animate-spin" /> : <RefreshCw size={12} className="mr-1.5" />}
                {t('s3.missed.cta', 'Actualizar ahora al 100 %')}
              </Button>
            </div>
          )}

          {/* Tabla de niveles XP configurable */}
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground mb-2 inline-flex items-center gap-1.5">
              <Layers size={12} /> {t('s3.progression.table_title', 'Tabla de niveles XP')}
            </p>
            {levelsTable.length === 0 ? (
              <p className="text-xs text-muted-foreground border border-dashed border-border rounded-xl p-3">{t('s3.progression.empty', 'La tabla de niveles aún no está configurada.')}</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-muted/50 text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                      <th className="px-3 py-2 font-black">{t('s3.progression.th_level', 'Nivel')}</th>
                      <th className="px-3 py-2 font-black">{t('s3.progression.th_min_xp', 'XP mínimos')}</th>
                      {!isEarlyAccess && <th className="px-3 py-2 font-black">{t('s3.progression.th_g1', 'Aliados directos máx.')}</th>}
                      <th className="px-3 py-2 font-black">{t('s3.progression.th_unlock', 'Desbloqueos del nivel')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {levelsTable.map((row) => {
                      const rowLevel = Number(row?.level) || 0;
                      const isCurrent = rowLevel === level;
                      return (
                        <tr key={rowLevel} className={cn('border-t border-border/60', isCurrent && 'bg-[#A3C9A8]/10')}>
                          <td className="px-3 py-2 font-black tabular-nums">
                            {rowLevel}
                            {isCurrent && <Badge className="ml-2 bg-[#2E4F3E] text-[#F4F1EA] border-0 text-[9px]">{t('dashboard.xp_card.level', 'Nivel')} {level}</Badge>}
                          </td>
                          <td className="px-3 py-2 tabular-nums">{formatNumber(Number(row?.min_xp) || 0)}</td>
                          {!isEarlyAccess && <td className="px-3 py-2 tabular-nums">{formatNumber(Number(row?.max_degree1_contacts) || 0)}</td>}
                          <td className="px-3 py-2 text-muted-foreground">{unlockSummary(row)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-[10px] text-muted-foreground mt-2">{t('s3.progression.no_p', 'Subir de nivel otorga 0 Puntos: solo XP, cupo de aliados directos y desbloqueos mediante slots.')}</p>
          </div>
        </>
      ) : null}
    </section>
  );
};

export default XpProgressionPanel;
