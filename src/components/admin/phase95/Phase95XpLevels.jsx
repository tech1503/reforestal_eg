import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import { Trophy, Loader2, RefreshCw, Save } from 'lucide-react';
import AdminPanelHint from '@/components/admin/AdminPanelHint';

const inputCls = 'w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm text-foreground focus:border-gold focus:outline-none';
const labelCls = 'block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1';

/**
 * FASE 9.5 — Editor de niveles XP (xp_level_thresholds): XP acumulada
 * requerida por nivel + bono de puntos al subir. Edición vía
 * admin_upsert_xp_threshold (require_admin + auditoría).
 */
const Phase95XpLevels = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState({}); // level -> {xp_required, bonus}
  const [saving, setSaving] = useState(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('xp_level_thresholds')
        .select('level, xp_required, level_up_bonus_points')
        .order('level');
      if (error) throw error;
      setRows(data || []);
      const d = {};
      (data || []).forEach((r) => { d[r.level] = { xp_required: r.xp_required, bonus: r.level_up_bonus_points }; });
      setDraft(d);
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setLoading(false);
    }
  }, [toast, t]);

  useEffect(() => {
    fetchData();
    const ch = supabase.channel('admin_xp_cfg')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'xp_level_thresholds' }, fetchData)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [fetchData]);

  const save = async (level) => {
    setSaving(level);
    try {
      const xp = Number(draft[level]?.xp_required);
      const bonus = Number(draft[level]?.bonus);
      if (Number.isNaN(xp) || xp < 0 || Number.isNaN(bonus) || bonus < 0) throw new Error('INVALID_VALUES');
      const { error } = await supabase.rpc('admin_upsert_xp_threshold', {
        p_level: level, p_xp_required: xp, p_bonus_points: bonus,
      });
      if (error) throw error;
      toast({ title: t('phase9.common.saved', 'Guardado correctamente'), description: `${t('phase9.cfg.level', 'Nivel')} ${level}` });
      await fetchData();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="space-y-4">
      <AdminPanelHint text={t('phase10.hints.xplevels')} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xl font-bold flex items-center gap-2 text-foreground">
            <Trophy className="text-gold" /> {t('phase9.cfg.xp_title', 'Niveles XP y bonos de subida (1–10)')}
          </h3>
          <p className="text-sm text-muted-foreground">{t('phase9.cfg.xp_sub', 'Umbrales de xp_level_thresholds: editables aquí y propagados en tiempo real al Skill-Tree de toda la app.')}</p>
        </div>
        <Button variant="outline" size="sm" onClick={fetchData} disabled={loading}>
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} {t('phase9.common.refresh', 'Actualizar')}
        </Button>
      </div>

      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
              <th className="px-4 py-3">{t('phase9.cfg.level', 'Nivel')}</th>
              <th className="px-4 py-3">{t('phase9.cfg.xp_required', 'XP acumulada requerida')}</th>
              <th className="px-4 py-3">{t('phase9.cfg.bonus', 'Bono de puntos al subir')}</th>
              <th className="px-4 py-3 text-right">{t('phase9.cfg.actions', 'Acciones')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.level} className="border-b border-border/60 last:border-0">
                <td className="px-4 py-2.5 font-black">{r.level}</td>
                <td className="px-4 py-2.5">
                  <input type="number" min="0" className={inputCls + ' max-w-[140px]'} value={draft[r.level]?.xp_required ?? ''}
                    onChange={(e) => setDraft((d) => ({ ...d, [r.level]: { ...d[r.level], xp_required: e.target.value } }))} />
                </td>
                <td className="px-4 py-2.5">
                  <input type="number" min="0" className={inputCls + ' max-w-[140px]'} value={draft[r.level]?.bonus ?? ''}
                    onChange={(e) => setDraft((d) => ({ ...d, [r.level]: { ...d[r.level], bonus: e.target.value } }))} />
                </td>
                <td className="px-4 py-2.5 text-right">
                  <Button size="sm" onClick={() => save(r.level)} disabled={saving === r.level}>
                    {saving === r.level ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5 mr-1" />}
                    {t('phase9.common.save', 'Guardar')}
                  </Button>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={4} className="px-4 py-6 text-center text-muted-foreground text-sm">{t('phase9.common.loading', 'Cargando…')}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default Phase95XpLevels;
