import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import { SlidersHorizontal, Loader2, RefreshCw, Pencil, Save, X, ScrollText } from 'lucide-react';
import AdminPanelHint from '@/components/admin/AdminPanelHint';

const CATEGORY_ORDER = ['economy', 'day1', 'myzel', 'anastomose', 'lifo_legal', 'sybil_entropy'];

const inputCls = 'w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm text-foreground focus:border-gold focus:outline-none';
const labelCls = 'block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1';

/**
 * FASE 9.5 — Editor de reglas del sistema (system_rules_config).
 * Toda la tokenomics/legal/red vive en BD y se edita aquí vía
 * admin_update_system_rule (SECURITY DEFINER + require_admin + auditoría
 * en admin_config_audit_log). Cambios propagan en tiempo real vía Realtime.
 */
const Phase95Rules = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [rules, setRules] = useState([]);
  const [audit, setAudit] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null); // rule_key en edición
  const [draft, setDraft] = useState({ numeric: '', json: '' });
  const [saving, setSaving] = useState(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('system_rules_config')
        .select('rule_key, category, numeric_value, json_value, label_es, label_de, updated_at, updated_by')
        .order('category').order('rule_key');
      if (error) throw error;
      setRules(data || []);
      const { data: auditRows, error: auditErr } = await supabase
        .from('admin_config_audit_log')
        .select('id, admin_user_id, entity_type, entity_key, old_value, new_value, created_at')
        .order('created_at', { ascending: false })
        .limit(30);
      if (!auditErr) setAudit(auditRows || []);
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setLoading(false);
    }
  }, [toast, t]);

  useEffect(() => {
    fetchData();
    const ch = supabase.channel('admin_rules_cfg')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'system_rules_config' }, fetchData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'admin_config_audit_log' }, fetchData)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [fetchData]);

  const grouped = useMemo(() => {
    const byCat = {};
    for (const r of rules) (byCat[r.category] = byCat[r.category] || []).push(r);
    return CATEGORY_ORDER.map((c) => ({ category: c, items: byCat[c] || [] }));
  }, [rules]);

  const startEdit = (r) => {
    setEditing(r.rule_key);
    setDraft({
      numeric: r.numeric_value !== null && r.numeric_value !== undefined ? String(r.numeric_value) : '',
      json: r.json_value ? JSON.stringify(r.json_value) : '',
    });
  };

  const save = async (r) => {
    setSaving(r.rule_key);
    try {
      let pJson = null;
      if (draft.json.trim()) {
        pJson = JSON.parse(draft.json); // throws si no es JSON válido
      }
      const pNumeric = draft.numeric.trim() === '' ? null : Number(draft.numeric);
      if (draft.numeric.trim() !== '' && Number.isNaN(pNumeric)) throw new Error('INVALID_NUMBER');
      const { error } = await supabase.rpc('admin_update_system_rule', {
        p_key: r.rule_key,
        p_numeric: pNumeric,
        p_json: pJson,
      });
      if (error) throw error;
      toast({ title: t('phase9.common.saved', 'Guardado correctamente'), description: r.rule_key });
      setEditing(null);
      await fetchData();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="space-y-4">
      <AdminPanelHint text={t('phase10.hints.rules')} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xl font-bold flex items-center gap-2 text-foreground">
            <SlidersHorizontal className="text-gold" /> {t('phase9.cfg.rules_title', 'Reglas del sistema (tokenomics · legal · red)')}
          </h3>
          <p className="text-sm text-muted-foreground">{t('phase9.cfg.rules_sub', 'Single Source of Truth en Supabase: cada cambio se audita y se propaga en tiempo real a toda la app.')}</p>
        </div>
        <Button variant="outline" size="sm" onClick={fetchData} disabled={loading}>
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} {t('phase9.common.refresh', 'Actualizar')}
        </Button>
      </div>

      {grouped.map(({ category, items }) => (
        <div key={category} className="rounded-xl border border-border bg-card p-4">
          <p className="text-[11px] font-black uppercase tracking-[0.2em] text-muted-foreground mb-3">
            {t(`phase9.cfg.cat_${category}`, category)}
          </p>
          {items.length === 0 && <p className="text-xs text-muted-foreground">{t('phase9.common.empty', 'Sin entradas')}</p>}
          <div className="space-y-2">
            {items.map((r) => {
              const isEditing = editing === r.rule_key;
              return (
                <div key={r.rule_key} className="rounded-lg border border-border bg-background/60 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono text-xs font-bold text-foreground truncate">{r.rule_key}</p>
                      <p className="text-[11px] text-muted-foreground truncate">
                        {r.label_es || r.label_de || ''}
                        {r.updated_at && <span className="ml-2 opacity-70">{new Date(r.updated_at).toLocaleString()}</span>}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {r.numeric_value !== null && r.numeric_value !== undefined && (
                        <Badge className="bg-gold/15 text-gold border-gold/30 font-mono">{String(r.numeric_value)}</Badge>
                      )}
                      {r.json_value && (
                        <Badge className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 border-emerald-400/30 font-mono">JSON</Badge>
                      )}
                      {!isEditing ? (
                        <Button variant="outline" size="sm" onClick={() => startEdit(r)}>
                          <Pencil className="w-3.5 h-3.5 mr-1" /> {t('phase9.common.edit', 'Editar')}
                        </Button>
                      ) : (
                        <>
                          <Button size="sm" onClick={() => save(r)} disabled={saving === r.rule_key}>
                            {saving === r.rule_key ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5 mr-1" />}
                            {t('phase9.common.save', 'Guardar')}
                          </Button>
                          <Button variant="outline" size="sm" onClick={() => setEditing(null)}>
                            <X className="w-3.5 h-3.5" /> {t('phase9.common.cancel', 'Cancelar')}
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                  {r.json_value && !isEditing && (
                    <p className="mt-1.5 font-mono text-[10px] text-muted-foreground break-all">{JSON.stringify(r.json_value)}</p>
                  )}
                  {isEditing && (
                    <div className="mt-2 grid grid-cols-1 md:grid-cols-2 gap-2">
                      <div>
                        <label className={labelCls}>{t('phase9.cfg.numeric_value', 'Valor numérico')}</label>
                        <input className={inputCls} value={draft.numeric} placeholder="100"
                          onChange={(e) => setDraft((d) => ({ ...d, numeric: e.target.value }))} />
                      </div>
                      <div>
                        <label className={labelCls}>{t('phase9.cfg.json_value', 'Valor JSON (opcional)')}</label>
                        <input className={inputCls} value={draft.json} placeholder='{"g1": 0.5}'
                          onChange={(e) => setDraft((d) => ({ ...d, json: e.target.value }))} />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}

      <div className="rounded-xl border border-border bg-card p-4">
        <p className="text-[11px] font-black uppercase tracking-[0.2em] text-muted-foreground mb-3 flex items-center gap-1.5">
          <ScrollText className="w-3.5 h-3.5" /> {t('phase9.cfg.audit_title', 'Auditoría de cambios de administración')}
        </p>
        {audit.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('phase9.cfg.audit_empty', 'Aún no hay cambios registrados.')}</p>
        ) : (
          <div className="space-y-1.5 max-h-64 overflow-y-auto custom-scrollbar">
            {audit.map((a) => (
              <div key={a.id} className="rounded-lg border border-border bg-background/60 px-3 py-2 text-[11px]">
                <span className="font-bold">{a.entity_type}</span>
                <span className="font-mono ml-1.5">{a.entity_key}</span>
                <span className="text-muted-foreground ml-2">{new Date(a.created_at).toLocaleString()}</span>
                <p className="font-mono text-[10px] text-muted-foreground mt-0.5 break-all">
                  {JSON.stringify(a.old_value)} → {JSON.stringify(a.new_value)}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default Phase95Rules;
