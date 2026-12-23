import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import AdminPanelHint from '@/components/admin/AdminPanelHint';
import {
  Lock, Unlock, Loader2, RefreshCw, Download, Rocket, Sprout, Users, ShieldCheck, Send,
} from 'lucide-react';

// FASE EA1 — Panel admin «Bloqueos y Cofundadores».
// Todo se guarda en system_rules_config vía admin_update_system_rule
// (auditado) y se propaga en vivo vía realtime (SystemConfigContext).
const SECTION_DEFS = [
  { key: 'tranches', labelKey: 'ea1.locks.tranches' },
  { key: 'trueque', labelKey: 'ea1.locks.trueque' },
  { key: 'governance', labelKey: 'ea1.locks.governance' },
  { key: 'serendipity', labelKey: 'ea1.locks.serendipity' },
  { key: 'field_pioneer', labelKey: 'ea1.locks.field_pioneer' },
  { key: 'wallet_monetary', labelKey: 'ea1.locks.wallet_monetary' },
];

const inputCls = 'w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm text-foreground focus:border-gold focus:outline-none';
const labelCls = 'block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1';

const downloadBlob = (content, filename, mime) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type: mime }));
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(a.href);
};

const csvEscape = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const EarlyAccessControlAdmin = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const {
    phaseMode,
    isEarlyAccess,
    sectionLocks,
    terraUtopiaDonateUrl,
    terraUtopiaLinks,
    earlyAccessRoadmap,
  } = useSystemConfig();

  const [candidates, setCandidates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState(null);
  const [savingPhase, setSavingPhase] = useState(false);
  // EA5 — Alertas y Comunicados a Campana
  const [alerts, setAlerts] = useState([]);
  const [bForm, setBForm] = useState({ title: '', message: '', audience: 'all', route: '' });
  const [sendingB, setSendingB] = useState(false);
  const [roadmapDraft, setRoadmapDraft] = useState({
    secured_hectares: '',
    target_hectares: '',
    target_cofounders: '',
    donate_url: '',
    website_url: '',
    paypal_url: '',
    betterplace_url: '',
  });

  const fetchCandidates = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase.rpc('admin_list_cofounder_waitlist');
      if (error) throw error;
      setCandidates(Array.isArray(data?.candidates) ? data.candidates : []);
    } catch (e) {
      toast({ variant: 'destructive', title: t('ea1.common.error', 'Error'), description: e.message });
    } finally {
      setLoading(false);
    }
  }, [toast, t]);

  useEffect(() => {
    fetchCandidates();
    const ch = supabase
      .channel('admin_ea1_cofounder_waitlist')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'cofounder_waitlist' }, fetchCandidates)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [fetchCandidates]);

  // EA5 — últimas 5 alertas administrativas (admin_alert / admin_broadcast)
  const fetchAlerts = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('notifications')
        .select('id,title,message,notification_type,metadata,is_read,created_at')
        .in('notification_type', ['admin_alert', 'admin_broadcast'])
        .order('created_at', { ascending: false })
        .limit(5);
      if (!error && Array.isArray(data)) setAlerts(data);
    } catch (e) { /* el panel sigue usable aunque falle la lectura */ }
  }, []);

  useEffect(() => {
    fetchAlerts();
    const ch = supabase
      .channel('admin_ea5_notifications')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications' }, fetchAlerts)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [fetchAlerts]);

  // EA5 — envío rápido de comunicados a la campana vía admin_broadcast_notification
  const sendBroadcast = async (e) => {
    e.preventDefault();
    if (sendingB || !bForm.title.trim() || !bForm.message.trim()) return;
    setSendingB(true);
    try {
      const { error } = await supabase.rpc('admin_broadcast_notification', {
        p_title: bForm.title.trim(),
        p_message: bForm.message.trim(),
        p_audience: bForm.audience,
        p_route: bForm.route.trim() || '/dashboard',
      });
      if (error) throw error;
      toast({ title: t('ea5.admin.broadcast.sent', 'Comunicado enviado a la campana') });
      setBForm({ title: '', message: '', audience: 'all', route: '' });
      await fetchAlerts();
    } catch (err) {
      toast({ variant: 'destructive', title: t('ea1.common.error', 'Error'), description: err?.message || String(err) });
    } finally {
      setSendingB(false);
    }
  };

  // Sincroniza el borrador del roadmap + esclusa triple con la config viva
  useEffect(() => {
    setRoadmapDraft({
      secured_hectares: String(earlyAccessRoadmap?.secured_hectares ?? ''),
      target_hectares: String(earlyAccessRoadmap?.target_hectares ?? ''),
      target_cofounders: String(earlyAccessRoadmap?.target_cofounders ?? ''),
      donate_url: terraUtopiaDonateUrl || '',
      website_url: terraUtopiaLinks?.website_url ?? '',
      paypal_url: terraUtopiaLinks?.paypal_url ?? '',
      betterplace_url: terraUtopiaLinks?.betterplace_url ?? '',
    });
  }, [earlyAccessRoadmap, terraUtopiaDonateUrl, terraUtopiaLinks]);

  const saveRule = useCallback(async (key, pJson, pNumeric = null) => {
    const { error } = await supabase.rpc('admin_update_system_rule', {
      p_key: key,
      p_numeric: pNumeric,
      p_json: pJson,
    });
    if (error) throw error;
  }, []);

  // Interruptor maestro de fase (con confirmación explícita al pasar a production)
  const switchPhase = async (target) => {
    if (target === 'production' && !window.confirm(t('ea1.phase.confirm_production'))) return;
    setSavingPhase(true);
    try {
      await saveRule('phase_mode', target);
      toast({ title: t('ea1.phase.switched', 'Fase actualizada'), description: target });
    } catch (e) {
      toast({ variant: 'destructive', title: t('ea1.common.error', 'Error'), description: e.message });
    } finally {
      setSavingPhase(false);
    }
  };

  // Candados por sección (en vivo, guardados en section_locks)
  // EA4 — en production el interruptor maestro ya desbloqueó todo: no se tocan
  const prodMode = phaseMode === 'production';
  const toggleSection = async (key) => {
    if (prodMode) return;
    const currentlyLocked = sectionLocks?.[key] !== false;
    const next = { ...sectionLocks, [key]: !currentlyLocked };
    setSavingKey(key);
    try {
      await saveRule('section_locks', next);
      toast({ title: t('ea1.common.saved', 'Guardado correctamente'), description: key });
    } catch (e) {
      toast({ variant: 'destructive', title: t('ea1.common.error', 'Error'), description: e.message });
    } finally {
      setSavingKey(null);
    }
  };

  const saveRoadmap = async () => {
    setSavingKey('roadmap');
    try {
      const num = (v) => (v === '' || v === null ? null : Number(v));
      const nextRoadmap = {
        ...earlyAccessRoadmap,
        secured_hectares: num(roadmapDraft.secured_hectares) ?? earlyAccessRoadmap?.secured_hectares ?? 0,
        target_hectares: num(roadmapDraft.target_hectares) ?? earlyAccessRoadmap?.target_hectares ?? 10,
        target_cofounders: num(roadmapDraft.target_cofounders) ?? earlyAccessRoadmap?.target_cofounders ?? 30,
      };
      await saveRule('early_access_roadmap', nextRoadmap);
      const url = (roadmapDraft.donate_url || '').trim();
      if (url) await saveRule('terra_utopia_donate_url', url);
      // EA2 — esclusa triple externa: campo vacío = botón oculto
      await saveRule('terra_utopia_links', {
        website_url: (roadmapDraft.website_url || '').trim(),
        paypal_url: (roadmapDraft.paypal_url || '').trim(),
        betterplace_url: (roadmapDraft.betterplace_url || '').trim(),
      });
      toast({ title: t('ea1.roadmap.saved', 'Avance guardado') });
    } catch (e) {
      toast({ variant: 'destructive', title: t('ea1.common.error', 'Error'), description: e.message });
    } finally {
      setSavingKey(null);
    }
  };

  const exportCsv = () => {
    const header = ['rank', 'full_name', 'email', 'gdpr_consented_at', 'acquisition_source', 'missions_completed', 'total_xp', 'total_points', 'created_at'];
    const rows = candidates.map((c) => header.map((h) => csvEscape(c[h])).join(','));
    const csv = [header.join(','), ...rows].join('\n');
    downloadBlob(`\uFEFF${csv}`, `cofounder_waitlist_${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv;charset=utf-8');
  };

  const targetCof = Number(earlyAccessRoadmap?.target_cofounders ?? 30);
  const counter = useMemo(
    () => t('ea1.cofounders.counter', { count: candidates.length, target: targetCof }),
    [t, candidates.length, targetCof]
  );

  return (
    <div className="space-y-6">
      <AdminPanelHint text={t('admin.hints.ea1', 'Interruptor 1-clic de fase (early_access/production) y candados por sección. En producción todo se desbloquea solo; cada cambio queda auditado.')} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xl font-bold flex items-center gap-2 text-foreground">
            <ShieldCheck className="text-gold" /> {t('ea1.title', 'Early Access: bloqueos y cofundadores')}
          </h3>
          <p className="text-sm text-muted-foreground">{t('ea1.subtitle', 'Controla la fase de acceso anticipado, los candados por sección y el avance hacia el primer terreno.')}</p>
        </div>
        <Button variant="outline" size="sm" onClick={fetchCandidates} disabled={loading}>
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} {t('ea1.common.refresh', 'Actualizar')}
        </Button>
      </div>

      {/* Interruptor maestro de fase */}
      <div className="rounded-xl border border-border bg-card p-4">
        <p className={labelCls}>{t('ea1.phase.title', 'Fase del sistema')}</p>
        <div className="flex flex-wrap items-center gap-3">
          <Badge className={isEarlyAccess ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 border-emerald-400/30' : 'bg-gold/15 text-gold border-gold/30'}>
            {t('ea1.phase.current', 'Fase actual')}: {isEarlyAccess ? t('ea1.phase.early_access', 'Early Access (Gratuito · Sin cobros)') : t('ea1.phase.production', 'Producción (Cooperativa eG)')}
          </Badge>
          <div className="flex items-center gap-2">
            <Button
              variant={isEarlyAccess ? 'default' : 'outline'}
              size="sm"
              disabled={savingPhase}
              onClick={() => switchPhase('early_access')}
            >
              <Sprout className="w-4 h-4 mr-1.5" /> {t('ea1.phase.early_access', 'Early Access (Gratuito · Sin cobros)')}
            </Button>
            <Button
              variant={!isEarlyAccess ? 'default' : 'outline'}
              size="sm"
              disabled={savingPhase}
              onClick={() => switchPhase('production')}
            >
              {savingPhase ? <Loader2 className="w-4 h-4 animate-spin" /> : <Rocket className="w-4 h-4 mr-1.5" />}
              {t('ea1.phase.production', 'Producción (Cooperativa eG)')}
            </Button>
          </div>
        </div>
        <p className="text-xs text-muted-foreground mt-2">
          {isEarlyAccess ? t('ea1.phase.early_desc', 'Fase actual: todo gratuito, sin cobros. Las funciones de pago están desactivadas en la base de datos.') : t('ea1.phase.prod_desc', 'Al pasar a producción se activan los cobros cooperativos. Esta acción queda auditada.')}
        </p>
        <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-300 mt-1">
          {t('ea1.phase.prod_unlock_hint', 'Al pasar a Producción se desbloquean en 1 solo clic los 6 RPCs de pago y todas las secciones cooperativas: los candados de abajo quedan deshabilitados.')}
        </p>
      </div>

      {/* Candados por sección */}
      <div className="rounded-xl border border-border bg-card p-4">
        <p className={labelCls}>{t('ea1.locks.title', 'Candados por sección')}</p>
        <p className="text-xs text-muted-foreground mb-3">{t('ea1.locks.subtitle', 'Activa o desactiva cada sección en vivo. Los cambios se guardan en la base de datos y se propagan al instante.')}</p>
        <div className={`grid gap-3 md:grid-cols-2 ${prodMode ? 'opacity-60' : ''}`}>
          {SECTION_DEFS.map((s) => {
            // EA4 — en production el interruptor maestro desbloquea todo en 1 clic:
            // los candados EA se muestran deshabilitados con su insignia.
            const locked = prodMode ? false : sectionLocks?.[s.key] !== false;
            return (
              <div key={s.key} className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background/60 px-3 py-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  {locked ? <Lock className="w-4 h-4 text-gold shrink-0" /> : <Unlock className="w-4 h-4 text-emerald-500 shrink-0" />}
                  <span className="text-sm font-medium text-foreground truncate">{t(s.labelKey)}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Badge className={prodMode ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 border-emerald-400/30' : locked ? 'bg-gold/15 text-gold border-gold/30' : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 border-emerald-400/30'}>
                    {prodMode ? t('ea1.locks.prod_unlocked', 'Todo desbloqueado en Producción') : locked ? t('ea1.locks.locked', 'Bloqueada') : t('ea1.locks.unlocked', 'Activa')}
                  </Badge>
                  <Switch
                    checked={locked}
                    disabled={prodMode || savingKey === s.key}
                    onCheckedChange={() => toggleSection(s.key)}
                    aria-label={t(s.labelKey)}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* EA5 — Alertas y Comunicados a Campana */}
      <div className="rounded-xl border border-border bg-card p-4">
        <p className={labelCls}>{t('ea5.admin.broadcast.title', 'Alertas y Comunicados a Campana')}</p>
        <p className="text-xs text-muted-foreground mb-3">{t('ea5.admin.broadcast.subtitle', 'Últimas alertas administrativas y envío rápido de comunicados a la campana de notificaciones.')}</p>
        {alerts.length === 0 ? (
          <p className="text-sm text-muted-foreground mb-3">{t('ea5.admin.broadcast.list_empty', 'Sin alertas recientes.')}</p>
        ) : (
          <ul className="mb-3 space-y-1.5">
            {alerts.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background/60 px-3 py-2">
                <span className="text-sm font-medium text-foreground truncate">{a.title}</span>
                <Badge className="bg-gold/15 text-gold border-gold/30 shrink-0">
                  {a.notification_type === 'admin_broadcast' ? t('ea5.admin.broadcast.type_broadcast', 'Comunicado') : t('ea5.admin.broadcast.type_alert', 'Alerta admin')}
                </Badge>
              </li>
            ))}
          </ul>
        )}
        <form id="ea5-broadcast-form" onSubmit={sendBroadcast} className="grid gap-3 md:grid-cols-2">
          <div>
            <label className={labelCls} htmlFor="ea5-b-title">{t('ea5.admin.broadcast.title_label', 'Título')}</label>
            <input
              id="ea5-b-title"
              className={inputCls}
              value={bForm.title}
              onChange={(e) => setBForm((f) => ({ ...f, title: e.target.value }))}
              aria-label={t('ea5.admin.broadcast.title_label', 'Título')}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="ea5-b-audience">{t('ea5.admin.broadcast.audience_label', 'Destino')}</label>
            <select
              id="ea5-b-audience"
              className={inputCls}
              value={bForm.audience}
              onChange={(e) => setBForm((f) => ({ ...f, audience: e.target.value }))}
              aria-label={t('ea5.admin.broadcast.audience_label', 'Destino')}
            >
              <option value="all">{t('ea5.admin.broadcast.audience_all', 'Toda la comunidad')}</option>
              <option value="cofounders">{t('ea5.admin.broadcast.audience_cofounders', 'Cofundadores Pioneros')}</option>
            </select>
          </div>
          <div className="md:col-span-2">
            <label className={labelCls} htmlFor="ea5-b-msg">{t('ea5.admin.broadcast.message_label', 'Mensaje')}</label>
            <textarea
              id="ea5-b-msg"
              className={inputCls}
              rows={2}
              value={bForm.message}
              onChange={(e) => setBForm((f) => ({ ...f, message: e.target.value }))}
              aria-label={t('ea5.admin.broadcast.message_label', 'Mensaje')}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="ea5-b-route">{t('ea5.admin.broadcast.route_label', 'Ruta opcional (ej. /dashboard)')}</label>
            <input
              id="ea5-b-route"
              className={inputCls}
              placeholder="/dashboard"
              value={bForm.route}
              onChange={(e) => setBForm((f) => ({ ...f, route: e.target.value }))}
              aria-label={t('ea5.admin.broadcast.route_label', 'Ruta opcional (ej. /dashboard)')}
            />
          </div>
          <div className="flex items-end">
            <Button type="submit" size="sm" disabled={sendingB || !bForm.title.trim() || !bForm.message.trim()}>
              {sendingB ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4 mr-1.5" />}
              {sendingB ? t('ea5.admin.broadcast.sending', 'Enviando…') : t('ea5.admin.broadcast.send', 'Enviar comunicado')}
            </Button>
          </div>
        </form>
      </div>

      {/* Avance del terreno y enlace de apoyo */}
      <div className="rounded-xl border border-border bg-card p-4">
        <p className={labelCls}>{t('ea1.roadmap.title', 'Avance del terreno y enlace de apoyo')}</p>
        <p className="text-xs text-muted-foreground mb-3">{t('ea1.roadmap.subtitle', 'Progreso hacia el primer terreno y la constitución de la cooperativa.')}</p>
        <div className="grid gap-3 md:grid-cols-4">
          <div>
            <label className={labelCls}>{t('ea1.roadmap.secured_hectares', 'Hectáreas aseguradas')}</label>
            <input
              className={inputCls}
              type="number"
              min="0"
              step="0.01"
              value={roadmapDraft.secured_hectares}
              onChange={(e) => setRoadmapDraft((d) => ({ ...d, secured_hectares: e.target.value }))}
            />
          </div>
          <div>
            <label className={labelCls}>{t('ea1.roadmap.target_hectares', 'Hectáreas objetivo')}</label>
            <input
              className={inputCls}
              type="number"
              min="0"
              step="0.01"
              value={roadmapDraft.target_hectares}
              onChange={(e) => setRoadmapDraft((d) => ({ ...d, target_hectares: e.target.value }))}
            />
          </div>
          <div>
            <label className={labelCls}>{t('ea1.roadmap.target_cofounders', 'Cofundadores objetivo')}</label>
            <input
              className={inputCls}
              type="number"
              min="1"
              step="1"
              value={roadmapDraft.target_cofounders}
              onChange={(e) => setRoadmapDraft((d) => ({ ...d, target_cofounders: e.target.value }))}
            />
          </div>
          <div>
            <label className={labelCls}>{t('ea1.roadmap.donate_url', 'Enlace de apoyo externo')}</label>
            <input
              className={inputCls}
              type="url"
              value={roadmapDraft.donate_url}
              onChange={(e) => setRoadmapDraft((d) => ({ ...d, donate_url: e.target.value }))}
            />
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground mt-2">{t('ea1.roadmap.donate_hint', 'Enlace informativo sin relación con Puntos o XP.')}</p>

        {/* EA2 — Esclusa triple de enlaces externos (editable en vivo) */}
        <p className={`${labelCls} mt-4`}>{t('ea2.admin.links_title', 'Eclusa triple de enlaces externos (proyecto independiente)')}</p>
        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <label className={labelCls}>{t('ea2.admin.website_url', 'Sitio web (website_url)')}</label>
            <input
              className={inputCls}
              type="url"
              placeholder="https://terra-utopia.com/"
              value={roadmapDraft.website_url}
              onChange={(e) => setRoadmapDraft((d) => ({ ...d, website_url: e.target.value }))}
            />
          </div>
          <div>
            <label className={labelCls}>{t('ea2.admin.paypal_url', 'PayPal (paypal_url)')}</label>
            <input
              className={inputCls}
              type="url"
              placeholder="https://www.paypal.com/donate/..."
              value={roadmapDraft.paypal_url}
              onChange={(e) => setRoadmapDraft((d) => ({ ...d, paypal_url: e.target.value }))}
            />
          </div>
          <div>
            <label className={labelCls}>{t('ea2.admin.betterplace_url', 'betterplace.org (betterplace_url)')}</label>
            <input
              className={inputCls}
              type="url"
              placeholder="https://www.betterplace.org/..."
              value={roadmapDraft.betterplace_url}
              onChange={(e) => setRoadmapDraft((d) => ({ ...d, betterplace_url: e.target.value }))}
            />
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground mt-2">
          {t('ea2.admin.links_hint', 'Enlaces externos independientes: 0 Puntos / 0 XP por aportar. Un campo vacío oculta su botón en la UI.')}
        </p>
        <div className="mt-3">
          <Button size="sm" onClick={saveRoadmap} disabled={savingKey === 'roadmap'}>
            {savingKey === 'roadmap' ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            {t('ea1.roadmap.save', 'Guardar avance')}
          </Button>
        </div>
      </div>

      {/* Lista y ranking de cofundadores */}
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <p className={labelCls}>{t('ea1.cofounders.title', 'Lista de cofundadores')}</p>
            <p className="text-xs text-muted-foreground">{t('ea1.cofounders.subtitle', 'Candidatos con consentimiento RGPD registrado, ordenados por el ranking de pioneros.')}</p>
          </div>
          <div className="flex items-center gap-2">
            <Badge className="bg-gold/15 text-gold border-gold/30 font-bold flex items-center gap-1">
              <Users className="w-3.5 h-3.5" /> {counter}
            </Badge>
            <Button variant="outline" size="sm" onClick={exportCsv} disabled={!candidates.length}>
              <Download className="w-4 h-4 mr-1.5" /> {t('ea1.cofounders.export_csv', 'Exportar CSV')}
            </Button>
          </div>
        </div>
        {candidates.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('ea1.cofounders.empty', 'Aún no hay candidatos registrados.')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground border-b border-border">
                  <th className="py-2 pr-3">{t('ea1.cofounders.rank', 'Posición')}</th>
                  <th className="py-2 pr-3">{t('ea1.cofounders.name', 'Nombre')}</th>
                  <th className="py-2 pr-3">{t('ea1.cofounders.email', 'Email')}</th>
                  <th className="py-2 pr-3">{t('ea1.cofounders.consent_at', 'Consentimiento RGPD')}</th>
                  <th className="py-2 pr-3">{t('ea1.cofounders.source', 'Origen')}</th>
                  <th className="py-2 pr-3">{t('ea1.cofounders.missions', 'Misiones')}</th>
                  <th className="py-2 pr-3">{t('ea1.cofounders.xp', 'XP')}</th>
                  <th className="py-2 pr-3">{t('ea1.cofounders.points', 'Puntos')}</th>
                </tr>
              </thead>
              <tbody>
                {candidates.map((c) => (
                  <tr key={c.user_id} className="border-b border-border/60">
                    <td className="py-2 pr-3 font-mono text-xs">{c.rank ?? '—'}</td>
                    <td className="py-2 pr-3 font-medium">{c.full_name}</td>
                    <td className="py-2 pr-3 text-muted-foreground">{c.email}</td>
                    <td className="py-2 pr-3 text-muted-foreground text-xs">{c.gdpr_consented_at ? new Date(c.gdpr_consented_at).toLocaleString() : '—'}</td>
                    <td className="py-2 pr-3 text-muted-foreground text-xs">{c.acquisition_source || '—'}</td>
                    <td className="py-2 pr-3">{c.missions_completed}</td>
                    <td className="py-2 pr-3">{c.total_xp}</td>
                    <td className="py-2 pr-3">{c.total_points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default EarlyAccessControlAdmin;
