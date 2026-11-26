import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import { CreditCard, Loader2, RefreshCw, Save } from 'lucide-react';
import AdminPanelHint from '@/components/admin/AdminPanelHint';

const inputCls = 'w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm text-foreground focus:border-gold focus:outline-none';

const CADENCES = ['inicial', 'trimestre', 'mes'];

/**
 * FASE 9.5 — Catálogo de planes cooperativos (subscription_plans).
 * Precio EUR/mes, m² directos, grados abiertos, Land-Dollars incluidos y
 * estado activo/pausado, todo editado vía admin_upsert_subscription_plan.
 */
const Phase95Plans = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('subscription_plans')
        .select('plan_code, display_name, price_eur_monthly, direct_m2_monthly, unlocked_myzel_grades, included_physical_ld, ld_delivery_cadence, sort_order, is_active')
        .order('sort_order');
      if (error) throw error;
      setPlans(data || []);
      const d = {};
      (data || []).forEach((p) => {
        d[p.plan_code] = {
          display_name: p.display_name, price: p.price_eur_monthly, m2: p.direct_m2_monthly,
          grades: p.unlocked_myzel_grades, ld: p.included_physical_ld, cadence: p.ld_delivery_cadence,
          sort: p.sort_order, active: p.is_active,
        };
      });
      setDraft(d);
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setLoading(false);
    }
  }, [toast, t]);

  useEffect(() => {
    fetchData();
    const ch = supabase.channel('admin_plans_cfg')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'subscription_plans' }, fetchData)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [fetchData]);

  const set = (code, field, value) => setDraft((d) => ({ ...d, [code]: { ...d[code], [field]: value } }));

  const save = async (code) => {
    setSaving(code);
    try {
      const d = draft[code];
      const price = Number(d.price);
      if (!d.display_name?.trim() || Number.isNaN(price) || price < 0) throw new Error('INVALID_PLAN');
      const { error } = await supabase.rpc('admin_upsert_subscription_plan', {
        p_plan_code: code,
        p_display_name: d.display_name.trim(),
        p_price_eur_monthly: price,
        p_direct_m2_monthly: Number(d.m2) || 0,
        p_unlocked_myzel_grades: Number(d.grades) || 1,
        p_included_physical_ld: Number(d.ld) || 0,
        p_ld_delivery_cadence: d.cadence || 'mes',
        p_sort_order: Number(d.sort) || 0,
        p_is_active: !!d.active,
      });
      if (error) throw error;
      toast({ title: t('phase9.common.saved', 'Guardado correctamente'), description: code });
      await fetchData();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="space-y-4">
      <AdminPanelHint text={t('phase10.hints.plans')} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xl font-bold flex items-center gap-2 text-foreground">
            <CreditCard className="text-gold" /> {t('phase9.cfg.plans_title', 'Planes de suscripción kooperativos')}
          </h3>
          <p className="text-sm text-muted-foreground">{t('phase9.cfg.plans_sub', 'Catálogo oficial en subscription_plans: la app renderiza las tarjetas y la calculadora m²/€ desde aquí, en tiempo real.')}</p>
        </div>
        <Button variant="outline" size="sm" onClick={fetchData} disabled={loading}>
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} {t('phase9.common.refresh', 'Actualizar')}
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {plans.map((p) => {
          const d = draft[p.plan_code] || {};
          return (
            <div key={p.plan_code} className="rounded-xl border border-border bg-card p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="font-mono text-xs font-black text-gold">{p.plan_code}</p>
                <label className="flex items-center gap-2 text-[11px] font-bold text-muted-foreground">
                  {t('phase9.cfg.active', 'Activo')}
                  <Switch checked={!!d.active} onCheckedChange={(v) => set(p.plan_code, 'active', v)} />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">{t('phase9.cfg.display_name', 'Nombre')}</label>
                  <input className={inputCls} value={d.display_name || ''} onChange={(e) => set(p.plan_code, 'display_name', e.target.value)} />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">{t('phase9.cfg.price', 'Precio €/mes')}</label>
                  <input type="number" step="0.01" min="0" className={inputCls} value={d.price ?? ''} onChange={(e) => set(p.plan_code, 'price', e.target.value)} />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">{t('phase9.cfg.m2', 'm² directos/mes')}</label>
                  <input type="number" min="0" className={inputCls} value={d.m2 ?? ''} onChange={(e) => set(p.plan_code, 'm2', e.target.value)} />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">{t('phase9.cfg.grades', 'Grados abiertos (1-4)')}</label>
                  <input type="number" min="1" max="4" className={inputCls} value={d.grades ?? ''} onChange={(e) => set(p.plan_code, 'grades', e.target.value)} />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">{t('phase9.cfg.ld', 'Land-Dollars incluidos')}</label>
                  <input type="number" min="0" className={inputCls} value={d.ld ?? ''} onChange={(e) => set(p.plan_code, 'ld', e.target.value)} />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">{t('phase9.cfg.cadence', 'Cadencia LD')}</label>
                  <select className={inputCls} value={d.cadence || 'mes'} onChange={(e) => set(p.plan_code, 'cadence', e.target.value)}>
                    {CADENCES.map((c) => <option key={c} value={c}>{t(`phase9.cfg.cadence_${c}`, c)}</option>)}
                  </select>
                </div>
              </div>
              <div className="flex justify-end">
                <Button size="sm" onClick={() => save(p.plan_code)} disabled={saving === p.plan_code}>
                  {saving === p.plan_code ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5 mr-1" />}
                  {t('phase9.common.save', 'Guardar')}
                </Button>
              </div>
            </div>
          );
        })}
        {plans.length === 0 && <p className="text-sm text-muted-foreground">{t('phase9.common.loading', 'Cargando…')}</p>}
      </div>
    </div>
  );
};

export default Phase95Plans;
