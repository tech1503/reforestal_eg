import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import { Lock, Loader2, RefreshCw, AlertTriangle, ShieldCheck, Ticket, Shield, Vote, HeartHandshake, Package } from 'lucide-react';
import AdminPanelHint from '@/components/admin/AdminPanelHint';

// Fase 10 — banderas de ui_feature_flags con su análisis de impacto (claves literales → 4 idiomas)
const FLAG_DEFS = [
  {
    key: 'sorteos_comunitarios', icon: Ticket,
    nameKey: 'phase10.flags.sorteos_comunitarios.name',
    descKey: 'phase10.flags.sorteos_comunitarios.desc',
    impactKey: 'phase10.flags.sorteos_comunitarios.impact',
  },
  {
    key: 'field_pioneer_d2d', icon: Shield,
    nameKey: 'phase10.flags.field_pioneer_d2d.name',
    descKey: 'phase10.flags.field_pioneer_d2d.desc',
    impactKey: 'phase10.flags.field_pioneer_d2d.impact',
  },
  {
    key: 'governance_voting', icon: Vote,
    nameKey: 'phase10.flags.governance_voting.name',
    descKey: 'phase10.flags.governance_voting.desc',
    impactKey: 'phase10.flags.governance_voting.impact',
  },
  {
    key: 'anastomose_in_person', icon: HeartHandshake,
    nameKey: 'phase10.flags.anastomose_in_person.name',
    descKey: 'phase10.flags.anastomose_in_person.desc',
    impactKey: 'phase10.flags.anastomose_in_person.impact',
  },
  {
    key: 'trueque_physical_shipping', icon: Package,
    nameKey: 'phase10.flags.trueque_physical_shipping.name',
    descKey: 'phase10.flags.trueque_physical_shipping.desc',
    impactKey: 'phase10.flags.trueque_physical_shipping.impact',
  },
];

const DEFAULT_FLAGS = {
  sorteos_comunitarios: false,
  field_pioneer_d2d: false,
  governance_voting: false,
  anastomose_in_person: false,
  trueque_physical_shipping: false,
};

/**
 * FASE 10 — Panel de Control de Secciones y Módulos (ui_feature_flags).
 * Interruptores en vivo por sección futura + tarjeta de análisis de impacto:
 * qué cumple la sección y qué deja de funcionar al desactivarla, sin romper
 * la base de datos ni el núcleo de puntos/misiones (candado «Próximamente»).
 * Escritura vía admin_update_system_rule (require_admin + auditoría).
 */
const Phase10ModuleVisibility = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [flags, setFlags] = useState(DEFAULT_FLAGS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(null);
  const [confirmOff, setConfirmOff] = useState(null); // flag pendiente de confirmar apagado

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('system_rules_config')
        .select('rule_key, json_value')
        .eq('rule_key', 'ui_feature_flags')
        .maybeSingle();
      if (error) throw error;
      const j = data?.json_value || {};
      const merged = { ...DEFAULT_FLAGS };
      for (const k of Object.keys(DEFAULT_FLAGS)) if (j[k] !== undefined && j[k] !== null) merged[k] = j[k] === true || j[k] === 'true';
      setFlags(merged);
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setLoading(false);
    }
  }, [toast, t]);

  useEffect(() => {
    fetchData();
    const ch = supabase.channel('admin_ui_flags')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'system_rules_config', filter: 'rule_key=eq.ui_feature_flags' }, fetchData)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [fetchData]);

  const toggle = async (flagKey, value) => {
    // Al apagar pedimos confirmación expresa (el impacto se muestra en la tarjeta)
    if (!value && confirmOff !== flagKey) {
      setConfirmOff(flagKey);
      return;
    }
    setConfirmOff(null);
    setSaving(flagKey);
    try {
      const next = { ...flags, [flagKey]: value };
      const { error } = await supabase.rpc('admin_update_system_rule', {
        p_key: 'ui_feature_flags',
        p_numeric: null,
        p_json: next,
      });
      if (error) throw error;
      setFlags(next);
      toast({
        title: value ? t('phase10.visibility.on_toast', 'Sección activada') : t('phase10.visibility.off_toast', 'Sección bloqueada con candado «Próximamente»'),
        description: `${flagKey} → ${value}`,
      });
      await fetchData();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setSaving(null);
    }
  };

  const rows = useMemo(() => FLAG_DEFS.map((d) => ({ ...d, value: flags[d.key] === true })), [flags]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xl font-bold flex items-center gap-2 text-foreground">
            <Lock className="text-gold" /> {t('phase10.visibility.title', 'Secciones y módulos — candados «Próximamente»')}
          </h3>
          <p className="text-sm text-muted-foreground">
            {t('phase10.visibility.sub', 'Interruptores en vivo de ui_feature_flags (system_rules_config). Al desactivar, la sección muestra candado «Próximamente» sin borrar nada.')}
          </p>
        </div>
        <button
          type="button"
          onClick={fetchData}
          disabled={loading}
          title={t('phase10.visibility.refresh_hint', 'Relee ui_feature_flags desde la base de datos (los cambios de otros admins llegan en tiempo real).')}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-bold text-muted-foreground hover:text-foreground disabled:opacity-50"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} {t('phase9.common.refresh', 'Actualizar')}
        </button>
      </div>

      <AdminPanelHint text={t('phase10.visibility.hint', 'Cada interruptor guarda el estado completo de ui_feature_flags vía admin_update_system_rule (solo admin, auditado). Nada se borra: la sección queda con candado «Próximamente» y se reactiva cuando quieras.')} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {rows.map((f) => {
          const Icon = f.icon;
          return (
            <div key={f.key} className={`rounded-2xl border bg-card p-4 transition-colors ${f.value ? 'border-emerald-500/40' : 'border-amber-500/40'}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className={`p-2 rounded-xl border ${f.value ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-600 dark:text-emerald-300' : 'bg-amber-500/15 border-amber-500/30 text-amber-600 dark:text-amber-300'}`}>
                    {f.value ? <Icon className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
                  </div>
                  <div>
                    <p className="font-black text-sm text-foreground">{t(f.nameKey)}</p>
                    <p className="text-[10px] font-mono text-muted-foreground">{f.key}</p>
                  </div>
                </div>
                <Switch
                  checked={f.value}
                  disabled={saving === f.key}
                  onCheckedChange={(v) => toggle(f.key, v)}
                  aria-label={t(f.nameKey)}
                />
              </div>

              {/* Tarjeta de análisis de impacto */}
              <div className="mt-3 rounded-xl border border-border bg-background/60 p-3 space-y-2">
                <p className="text-xs text-muted-foreground leading-relaxed">
                  <ShieldCheck className="inline w-3.5 h-3.5 mr-1 text-[#2E4F3E] dark:text-[#A3C9A8]" />
                  <strong>{t('phase10.visibility.what', 'Qué hace')}:</strong> {t(f.descKey)}
                </p>
                <p className="text-xs text-amber-700 dark:text-amber-300/90 leading-relaxed">
                  <AlertTriangle className="inline w-3.5 h-3.5 mr-1" />
                  <strong>⚠️ {t('phase10.visibility.impact', 'Si se desactiva')}:</strong> {t(f.impactKey)}
                </p>
                {!f.value && confirmOff === f.key && (
                  <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2">
                    <p className="flex-1 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                      {t('phase10.visibility.confirm_off', 'Confirma: la sección quedará con candado «Próximamente» (sin borrar nada).')}
                    </p>
                    <button
                      type="button"
                      onClick={() => toggle(f.key, false)}
                      className="rounded-md bg-amber-500 px-2.5 py-1 text-[10px] font-black text-white hover:bg-amber-600"
                    >
                      {t('phase10.visibility.confirm_yes', 'Confirmar apagado')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmOff(null)}
                      className="rounded-md border border-border px-2.5 py-1 text-[10px] font-black text-muted-foreground"
                    >
                      {t('phase9.common.cancel', 'Cancelar')}
                    </button>
                  </div>
                )}
                <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300/80">
                  {t('phase10.visibility.safe', 'No rompe la base de datos ni puntos/misiones: queda lista para reactivarse en cualquier momento.')}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default Phase10ModuleVisibility;
