import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import { QrCode, Loader2, RefreshCw, Plus, Save, Pencil, X } from 'lucide-react';
import { publicUrlFor } from '@/utils/phase4Phygital'; // prelaunch-hotfix: URL pública siempre www.reforest.al (nunca localhost)
import AdminPanelHint from '@/components/admin/AdminPanelHint';

const inputCls = 'w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm text-foreground focus:border-gold focus:outline-none';
const labelCls = 'block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1';

const EMPTY_FORM = { slug: '', headline: '', subline: '', hero_url: '', manual_sponsor: true, default_sponsor_email: '', is_active: true };

/**
 * FASE 9.5/10 — Gestor de campañas QR (campaigns_and_events): slugs cortos
 * www.reforest.al/[slug], titular, subtítulo, imagen hero, patrocinador por
 * defecto (email) y toggle de campo manual de padrino. Edición vía
 * admin_upsert_campaign_event (require_admin + auditoría).
 */
const Phase95Campaigns = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null); // slug o 'new'
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('campaigns_and_events')
        .select('campaign_slug, custom_headline, custom_subline, custom_hero_image_url, show_manual_sponsor_input, default_sponsor_email, is_active, updated_at')
        .order('campaign_slug');
      if (error) throw error;
      setRows(data || []);
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setLoading(false);
    }
  }, [toast, t]);

  useEffect(() => {
    fetchData();
    const ch = supabase.channel('admin_campaigns_cfg')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'campaigns_and_events' }, fetchData)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [fetchData]);

  const openNew = () => { setForm(EMPTY_FORM); setEditing('new'); };
  const openEdit = (r) => {
    setForm({
      slug: r.campaign_slug,
      headline: r.custom_headline || '',
      subline: r.custom_subline || '',
      hero_url: r.custom_hero_image_url || '',
      manual_sponsor: !!r.show_manual_sponsor_input,
      default_sponsor_email: r.default_sponsor_email || '',
      is_active: !!r.is_active,
    });
    setEditing(r.campaign_slug);
  };

  const save = async () => {
    if (!form.slug.trim()) return;
    setSaving(true);
    try {
      const { error } = await supabase.rpc('admin_upsert_campaign_event', {
        p_slug: form.slug.trim(),
        p_headline: form.headline || null,
        p_subline: form.subline || null,
        p_hero_url: form.hero_url?.trim() || null,
        p_manual_sponsor: !!form.manual_sponsor,
        p_default_sponsor_email: form.default_sponsor_email?.trim() || null,
        p_is_active: !!form.is_active,
      });
      if (error) throw error;
      toast({ title: t('phase9.common.saved', 'Guardado correctamente'), description: publicUrlFor(form.slug.trim()) });
      setEditing(null);
      await fetchData();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setSaving(false);
    }
  };

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <div className="space-y-4">
      <AdminPanelHint text={t('phase10.hints.campaigns')} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xl font-bold flex items-center gap-2 text-foreground">
            <QrCode className="text-gold" /> {t('phase9.cfg.campaigns_title', 'Campañas QR (www.reforest.al/[slug])')}
          </h3>
          <p className="text-sm text-muted-foreground">{t('phase9.cfg.campaigns_sub', 'Campañas de campaigns_and_events: titular, subtítulo, hero, patrocinador por defecto y campo manual de padrino.')}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={fetchData} disabled={loading}>
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} {t('phase9.common.refresh', 'Actualizar')}
          </Button>
          <Button size="sm" onClick={openNew}>
            <Plus className="w-4 h-4 mr-1" /> {t('phase9.common.create', 'Crear')}
          </Button>
        </div>
      </div>

      {editing && (
        <div className="rounded-xl border border-gold/40 bg-card p-4 space-y-2.5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <div>
              <label className={labelCls}>{t('phase9.cfg.slug', 'Slug (www.reforest.al/[slug])')}</label>
              <input className={inputCls} value={form.slug} placeholder="start" disabled={editing !== 'new'}
                onChange={(e) => set('slug', e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))} />
            </div>
            <div>
              <label className={labelCls}>{t('phase9.cfg.headline', 'Titular')}</label>
              <input className={inputCls} value={form.headline} onChange={(e) => set('headline', e.target.value)} />
            </div>
            <div>
              <label className={labelCls}>{t('phase9.cfg.subline', 'Subtítulo')}</label>
              <input className={inputCls} value={form.subline} onChange={(e) => set('subline', e.target.value)} />
            </div>
            <div>
              <label className={labelCls}>{t('phase9.cfg.hero_url', 'Imagen hero (URL)')}</label>
              <input className={inputCls} value={form.hero_url} onChange={(e) => set('hero_url', e.target.value)} />
            </div>
            <div>
              <label className={labelCls}>{t('phase9.cfg.sponsor_email', 'Padrino por defecto (email)')}</label>
              <input type="email" className={inputCls} value={form.default_sponsor_email} onChange={(e) => set('default_sponsor_email', e.target.value)} />
            </div>
            <div className="flex items-end gap-4 pb-1">
              <label className="flex items-center gap-2 text-xs font-bold text-muted-foreground">
                {t('phase9.cfg.manual_sponsor', 'Campo manual de padrino')}
                <Switch checked={form.manual_sponsor} onCheckedChange={(v) => set('manual_sponsor', v)} />
              </label>
              <label className="flex items-center gap-2 text-xs font-bold text-muted-foreground">
                {t('phase9.cfg.active', 'Activo')}
                <Switch checked={form.is_active} onCheckedChange={(v) => set('is_active', v)} />
              </label>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setEditing(null)}><X className="w-3.5 h-3.5 mr-1" /> {t('phase9.common.cancel', 'Cancelar')}</Button>
            <Button size="sm" onClick={save} disabled={saving}>
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5 mr-1" />}
              {t('phase9.common.save', 'Guardar')}
            </Button>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
              <th className="px-4 py-3">{t('phase9.cfg.slug', 'Slug')}</th>
              <th className="px-4 py-3">{t('phase9.cfg.headline', 'Titular')}</th>
              <th className="px-4 py-3">{t('phase9.cfg.sponsor_email', 'Padrino por defecto')}</th>
              <th className="px-4 py-3">{t('phase9.cfg.state', 'Estado')}</th>
              <th className="px-4 py-3 text-right">{t('phase9.cfg.actions', 'Acciones')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.campaign_slug} className="border-b border-border/60 last:border-0">
                <td className="px-4 py-2.5 font-mono text-xs font-bold">{publicUrlFor(r.campaign_slug)}</td>
                <td className="px-4 py-2.5 max-w-[280px] truncate">{r.custom_headline || '—'}</td>
                <td className="px-4 py-2.5 text-xs text-muted-foreground">{r.default_sponsor_email || (r.show_manual_sponsor_input ? t('phase9.cfg.manual_sponsor', 'Campo manual') : '—')}</td>
                <td className="px-4 py-2.5">
                  <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${r.is_active ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300' : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'}`}>
                    {r.is_active ? t('phase9.common.active', 'Activo') : t('phase9.common.inactive', 'Pausado')}
                  </span>
                </td>
                <td className="px-4 py-2.5 text-right">
                  <Button variant="outline" size="sm" onClick={() => openEdit(r)}>
                    <Pencil className="w-3.5 h-3.5 mr-1" /> {t('phase9.common.edit', 'Editar')}
                  </Button>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={5} className="px-4 py-6 text-center text-muted-foreground text-sm">{t('phase9.common.empty', 'Sin entradas')}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default Phase95Campaigns;
