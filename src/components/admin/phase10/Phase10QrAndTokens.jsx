import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import { QrCode, Loader2, RefreshCw, Plus, KeyRound, Power, PowerOff, UserPlus, Layers } from 'lucide-react';
import AdminPanelHint from '@/components/admin/AdminPanelHint';
import { PUBLIC_APP_URL } from '@/utils/phase4Phygital'; // prelaunch-hotfix: nunca localhost en URLs públicas

const inputCls = 'w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm text-foreground focus:border-gold focus:outline-none';
const labelCls = 'block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1';

/**
 * FASE 10 — Gestor de Land-Dollars, Campañas QR (www.reforest.al/[slug]) y
 * tokens cortos (www.reforest.al/[token-short]).
 *
 *  - Campañas: activar/desactivar en vivo vía admin_toggle_campaign_event.
 *  - Tokens: crear individual, crear lote Base62, asignar a padrino (email),
 *    activar/desactivar vía admin_manage_short_token. Todo auditado.
 */
const Phase10QrAndTokens = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [campaigns, setCampaigns] = useState([]);
  const [tokens, setTokens] = useState([]);
  const [qrStats, setQrStats] = useState({}); // ea11: admin_get_qr_analytics por raw_code
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(null);

  // formulario de token
  const [newCode, setNewCode] = useState('');
  const [sponsorEmail, setSponsorEmail] = useState('');
  const [batchCount, setBatchCount] = useState(10);
  const [lastBatch, setLastBatch] = useState(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [camps, toks, qr] = await Promise.all([
        supabase.from('campaigns_and_events')
          .select('campaign_slug, custom_headline, is_active, show_manual_sponsor_input, updated_at')
          .order('campaign_slug'),
        supabase.from('land_dollar_tokens')
          .select('short_code, status, is_active, assigned_sponsor_id, first_claimed_by_user_id, created_at')
          .order('created_at', { ascending: false })
          .limit(200),
        // ea11 + prelaunch-hotfix: PostgrestBuilder es thenable SIN .catch → Promise.resolve
        Promise.resolve(supabase.rpc('admin_get_qr_analytics')).catch(() => ({ data: null, error: null })),
      ]);
      if (camps.error) throw camps.error;
      if (toks.error) throw toks.error;
      setCampaigns(camps.data || []);
      setTokens(toks.data || []);
      const map = {};
      for (const row of qr?.data || []) map[String(row.raw_code || '').toLowerCase()] = row;
      setQrStats(map);
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setLoading(false);
    }
  }, [toast, t]);

  useEffect(() => {
    fetchData();
    const ch = supabase.channel('admin_phase10_qr')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'campaigns_and_events' }, fetchData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'land_dollar_tokens' }, fetchData)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [fetchData]);

  const toggleCampaign = async (slug, isActive) => {
    setBusy(`camp:${slug}`);
    try {
      const { error } = await supabase.rpc('admin_toggle_campaign_event', { p_slug: slug, p_is_active: !isActive });
      if (error) throw error;
      toast({
        title: !isActive ? t('phase10.qr.activated', 'Campaña activada') : t('phase10.qr.deactivated', 'Campaña desactivada'),
        description: `${PUBLIC_APP_URL}/${slug}`,
      });
      await fetchData();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setBusy(null);
    }
  };

  // ea11: métricas QR por código (raw_code en minúsculas)
  const statsFor = (code) => qrStats[String(code || '').toLowerCase()] || null;
  const fmtLastScan = (s) => {
    if (!s) return t('phase10.qr.never', 'nunca');
    try { return new Date(s).toLocaleString(); } catch { return String(s); }
  };
  const qrCells = (code) => {
    const s = statsFor(code);
    return (
      <>
        <td className="px-4 py-2.5 text-center font-bold">{s ? s.total_scans : 0}</td>
        <td className="px-4 py-2.5 text-center text-muted-foreground">{s ? s.unique_visitors : 0}</td>
        <td className="px-4 py-2.5 text-center text-emerald-600 dark:text-emerald-300 font-bold">{s ? s.registrations_count : 0}</td>
        <td className="px-4 py-2.5 text-[11px] text-muted-foreground whitespace-nowrap">{fmtLastScan(s?.last_scanned_at)}</td>
      </>
    );
  };

  const runTokenAction = async (action, code) => {
    setBusy(`tok:${action}:${code || 'batch'}`);
    try {
      const { data, error } = await supabase.rpc('admin_manage_short_token', {
        p_action: action,
        p_short_code: code || null,
        p_sponsor_email: sponsorEmail.trim() || null,
        p_is_active: true,
        p_batch_count: action === 'create_batch' ? Number(batchCount) || 1 : 1,
      });
      if (error) throw error;
      if (action === 'create' || action === 'create_batch') setLastBatch(data);
      toast({ title: t('phase10.qr.token_ok', 'Token actualizado'), description: `${data?.count ?? 1} · ${action}` });
      await fetchData();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-xl font-bold flex items-center gap-2 text-foreground">
          <QrCode className="text-gold" /> {t('phase10.qr.title', 'Land-Dollars, Campañas QR y Tokens Cortos')}
        </h3>
        <p className="text-sm text-muted-foreground">
          {t('phase10.qr.sub', 'Campañas: {{app}}/[slug] · Tokens seriados Base62: {{app}}/[token-short]. Todo auditado en admin_config_audit_log.', { app: PUBLIC_APP_URL })}
        </p>
      </div>

      <AdminPanelHint text={t('phase10.qr.hint', 'Activar/desactivar una campaña cambia solo su flag is_active (la página www.reforest.al/[slug] y sus datos se conservan). Crear un token genera un código Base62 en estado POOL; al asignarlo a un padrino (email) queda vinculado; al desactivarlo, el QR deja de resolver sin borrarse.', { app: PUBLIC_APP_URL })} />

      {/* Campañas QR */}
      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <p className="font-black text-sm text-foreground">{t('phase10.qr.campaigns', 'Campañas QR (www.reforest.al/[slug])')}</p>
          <Button variant="outline" size="sm" onClick={fetchData} disabled={loading}
            title={t('phase10.qr.refresh_hint', 'Relee campañas y tokens desde la base de datos.')}>
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          </Button>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
              <th className="px-4 py-3">Slug</th>
              <th className="px-4 py-3">URL</th>
              <th className="px-4 py-3">Titular</th>
              <th className="px-4 py-3 text-center">{t('phase10.qr.scans', 'Escaneos')}</th>
              <th className="px-4 py-3 text-center">{t('phase10.qr.unique_visitors', 'Únicos')}</th>
              <th className="px-4 py-3 text-center">{t('phase10.qr.registrations', 'Registros')}</th>
              <th className="px-4 py-3">{t('phase10.qr.last_scan', 'Último escaneo')}</th>
              <th className="px-4 py-3 text-right">{t('phase10.qr.state', 'Estado')}</th>
            </tr>
          </thead>
          <tbody>
            {campaigns.map((c) => (
              <tr key={c.campaign_slug} className="border-b border-border/60 last:border-0">
                <td className="px-4 py-2.5 font-mono text-xs font-bold">{c.campaign_slug}</td>
                <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground">{PUBLIC_APP_URL}/{c.campaign_slug}</td>
                <td className="px-4 py-2.5 max-w-[260px] truncate">{c.custom_headline || '—'}</td>
                {qrCells(c.campaign_slug)}
                <td className="px-4 py-2.5 text-right">
                  <Switch
                    checked={!!c.is_active}
                    disabled={busy === `camp:${c.campaign_slug}`}
                    onCheckedChange={() => toggleCampaign(c.campaign_slug, c.is_active)}
                    aria-label={`${PUBLIC_APP_URL}/${c.campaign_slug}`}
                  />
                </td>
              </tr>
            ))}
            {campaigns.length === 0 && (
              <tr><td colSpan={8} className="px-4 py-6 text-center text-muted-foreground text-sm">{t('phase9.common.empty', 'Sin entradas')}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Crear tokens */}
      <div className="rounded-xl border border-gold/40 bg-card p-4 space-y-3">
        <p className="font-black text-sm text-foreground flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-gold" /> {t('phase10.qr.new_tokens', 'Crear tokens cortos (www.reforest.al/[token-short])')}
        </p>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
          <div>
            <label className={labelCls}>{t('phase10.qr.code_label', 'Código individual (Base62 4-5, vacío = lote)')}</label>
            <input className={inputCls} value={newCode} placeholder="a7X1K" maxLength={5}
              onChange={(e) => setNewCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} />
          </div>
          <div>
            <label className={labelCls}>{t('phase10.qr.sponsor_label', 'Padrino (email, opcional)')}</label>
            <input type="email" className={inputCls} value={sponsorEmail} placeholder="padrino@email.de"
              onChange={(e) => setSponsorEmail(e.target.value)} />
          </div>
          <div>
            <label className={labelCls}>{t('phase10.qr.batch_label', 'Lote (cantidad 1-500)')}</label>
            <input type="number" min={1} max={500} className={inputCls} value={batchCount}
              onChange={(e) => setBatchCount(e.target.value)} />
          </div>
          <div className="flex items-end gap-2">
            <Button size="sm" onClick={() => runTokenAction(newCode.trim() ? 'create' : 'create_batch', newCode.trim() || null)}
              disabled={!!busy}
              title={t('phase10.qr.create_hint', 'Crea el token indicado (o un lote Base62 si el campo código está vacío) en estado POOL, opcionalmente asignado al padrino indicado.')}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4 mr-1" />}
              {t('phase10.qr.create', 'Crear token/lote')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => runTokenAction('assign', newCode.trim() || null)}
              disabled={!!busy || !newCode.trim() || !sponsorEmail.trim()}
              title={t('phase10.qr.assign_hint', 'Asigna el token existente al padrino indicado por email (queda registrado como padrino asignado del billete).')}>
              <UserPlus className="w-4 h-4 mr-1" /> {t('phase10.qr.assign', 'Asignar')}
            </Button>
          </div>
        </div>
        {lastBatch?.codes?.length > 0 && (
          <div className="rounded-lg border border-border bg-background/60 p-2">
            <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground mb-1 flex items-center gap-1">
              <Layers className="w-3 h-3" /> {t('phase10.qr.last_batch', 'Últimos códigos creados ({{n}})', { n: lastBatch.count })} — {PUBLIC_APP_URL}/[token]
            </p>
            <p className="font-mono text-xs text-foreground break-words">{lastBatch.codes.join(', ')}</p>
          </div>
        )}
      </div>

      {/* Tabla de tokens */}
      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <p className="px-4 py-3 border-b border-border font-black text-sm text-foreground">{t('phase10.qr.tokens', 'Tokens cortos existentes')}</p>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
              <th className="px-4 py-3">Token</th>
              <th className="px-4 py-3">URL</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">{t('phase10.qr.claimed_by', 'Reclamado por')}</th>
              <th className="px-4 py-3 text-center">{t('phase10.qr.scans', 'Escaneos')}</th>
              <th className="px-4 py-3 text-center">{t('phase10.qr.unique_visitors', 'Únicos')}</th>
              <th className="px-4 py-3 text-center">{t('phase10.qr.registrations', 'Registros')}</th>
              <th className="px-4 py-3">{t('phase10.qr.last_scan', 'Último escaneo')}</th>
              <th className="px-4 py-3 text-right">{t('phase9.cfg.actions', 'Acciones')}</th>
            </tr>
          </thead>
          <tbody>
            {tokens.map((tok) => (
              <tr key={tok.short_code} className="border-b border-border/60 last:border-0">
                <td className="px-4 py-2.5 font-mono text-xs font-black">{tok.short_code}</td>
                <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground">{PUBLIC_APP_URL}/{tok.short_code}</td>
                <td className="px-4 py-2.5">
                  <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${tok.is_active ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300' : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'}`}>
                    {tok.status}{tok.is_active ? '' : ' · off'}
                  </span>
                </td>
                <td className="px-4 py-2.5 font-mono text-[10px] text-muted-foreground">{tok.first_claimed_by_user_id ? String(tok.first_claimed_by_user_id).slice(0, 8) + '…' : '—'}</td>
                {qrCells(tok.short_code)}
                <td className="px-4 py-2.5 text-right">
                  <div className="inline-flex gap-1.5">
                    <Button size="sm" variant="outline"
                      title={t('phase10.qr.activate_hint', 'Reactiva el token: www.reforest.al/[token] vuelve a resolver en el router universal.')}
                      disabled={!!busy || tok.is_active}
                      onClick={() => runTokenAction('activate', tok.short_code)}>
                      <Power className="w-3.5 h-3.5" />
                    </Button>
                    <Button size="sm" variant="outline"
                      title={t('phase10.qr.deactivate_hint', 'Desactiva el token en vivo: el QR deja de resolver, pero el registro no se borra (queda auditado).')}
                      disabled={!!busy || !tok.is_active}
                      onClick={() => runTokenAction('deactivate', tok.short_code)}>
                      <PowerOff className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
            {tokens.length === 0 && (
              <tr><td colSpan={9} className="px-4 py-6 text-center text-muted-foreground text-sm">{t('phase10.qr.no_tokens', 'Aún no hay tokens seriados. Crea el primer lote arriba.')}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default Phase10QrAndTokens;
