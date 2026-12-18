import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import { Landmark, RefreshCw, Loader2, Play, AlertTriangle, Lock, Gift, Banknote, History } from 'lucide-react';
import AdminPanelHint from '@/components/admin/AdminPanelHint';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { ruleNum } from '@/utils/phase95SystemConfig';
import { pEventLabelKey, P_EVENT_CASHOUT_REQUESTED } from '@/utils/pLedgerLabels';
import { formatP, formatDeltaP } from '@/utils/formatPoints';

const CRONS = [
  { id: 'run_monthly_soft_entropy', key: 'cron_entropy' },
  { id: 'run_seedling_90d_rollback', key: 'cron_rollback' },
  { id: 'release_matured_pending_echoes', key: 'cron_echoes' },
  { id: 'all', key: 'cron_all' },
];

const Phase7FinancialMonitor = () => {
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const { config, isEarlyAccess } = useSystemConfig();
  const locale = i18n.language;
  const [overview, setOverview] = useState(null);
  const [pools, setPools] = useState(null); // R3-B — dos cajas comunitarias vía get_p_wallet_summary
  const [cronLog, setCronLog] = useState([]);
  const [withdrawals, setWithdrawals] = useState([]); // C2 — retiros pendientes (evento de solicitud de retiro)
  const [events, setEvents] = useState([]);           // C2 — últimos movimientos del ledger de Puntos
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(null);
  const [catalogBySku, setCatalogBySku] = useState({}); // SYNC-2 (B7) — títulos de catálogo por sku

  // Umbral de retiro leído en vivo desde la config (cero hardcode)
  const minCashoutEur = ruleNum(config, 'fgo_min_cashout_eur', 25);
  const mpp = Number(pools?.micro_p_per_p) || 1000;
  const fmtEur = (v) => new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v) || 0);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase.rpc('admin_get_dashboard_overview');
      if (error) throw error;
      setOverview(data);
      // R3-B — saldos globales de las dos cajas (community_pool_ledger en Micro-P, welcome_sponsorship_pool en EUR)
      try {
        const { data: w, error: wErr } = await supabase.rpc('get_p_wallet_summary');
        if (!wErr) setPools(w);
      } catch { setPools(null); }
      const { data: logs, error: logError } = await supabase
        .from('admin_cron_runs')
        .select('*')
        .order('started_at', { ascending: false })
        .limit(10);
      if (logError) throw logError;
      setCronLog(logs || []);
      // C2 — retiros pendientes (solicitudes de retiro ≥ mínimo vigente, liquidadas manualmente por el Consejo)
      try {
        const { data: wd } = await supabase
          .from('p_ledger_events')
          .select('id,event_type,delta_micro_p,eur_tax_value,created_at,user_id')
          .eq('event_type', P_EVENT_CASHOUT_REQUESTED)
          .order('created_at', { ascending: false })
          .limit(50);
        setWithdrawals(Array.isArray(wd) ? wd : []);
      } catch { setWithdrawals([]); }
      // C2 — últimos movimientos del ledger de Puntos (el admin ve todos los eventos)
      try {
        const { data: ev } = await supabase
          .from('p_ledger_events')
          .select('id,event_type,delta_micro_p,eur_tax_value,created_at,user_id,metadata,profiles:user_id(referral_code, name)')
          .order('created_at', { ascending: false })
          .limit(15);
        setEvents(Array.isArray(ev) ? ev : []);
      } catch { setEvents([]); }
      // SYNC-2 (B7) — catálogo por sku para nombrar artículos en canjes DIGITAL_SHOP
      try {
        const { data: catRows } = await supabase.from('digital_shop_catalog').select('sku, title_es, title_de');
        const m = {};
        for (const c of (catRows || [])) if (c?.sku) m[c.sku] = c;
        setCatalogBySku(m);
      } catch { setCatalogBySku({}); }
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase7.common.error', 'Error'), description: e.message });
    } finally {
      setLoading(false);
    }
  }, [toast, t]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const runCron = async (cronId) => {
    if (!window.confirm(`${t('phase7.common.confirm', 'Confirm')}: ${cronId}?`)) return;
    setRunning(cronId);
    try {
      const { data, error } = await supabase.rpc('admin_run_maintenance_cron', { p_cron_name: cronId });
      if (error) throw error;
      toast({ title: t('phase7.common.success', 'Done'), description: JSON.stringify(data?.result ?? data) });
      await fetchData();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase7.common.error', 'Error'), description: e.message });
    } finally {
      setRunning(null);
    }
  };

  if (loading && !overview) {
    return <div className="flex justify-center p-10"><Loader2 className="animate-spin text-gold" /></div>;
  }

  const pendingTotalEur = withdrawals.reduce((acc, w) => acc + Number(w.eur_tax_value || 0), 0);

  return (
    <div className="space-y-6">
      <AdminPanelHint text={t('phase10.hints.financial')} />
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-xl font-bold flex items-center gap-2 text-foreground"><Landmark className="text-gold" />{t('phase7.financial.title', 'Monitor Financiero & Solvencia')}</h3>
        </div>
        <Button variant="outline" size="sm" onClick={fetchData}><RefreshCw className="h-4 w-4 mr-2" />{t('phase7.common.refresh', 'Refresh')}</Button>
      </div>

      {/* R3-B — Monitor de las Dos Cajas comunitarias (separadas, con guía de impacto) */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <Lock className="h-4 w-4 text-gold" />
              {t('r3.admin.pools.internal.title', 'Caja Interna Comunitaria')}
            </CardTitle>
            <CardDescription>{t('r3.admin.pools.internal.hint', 'Candado: esta caja jamás financia el primer aporte ni participaciones de socios. Solo lectura desde aquí.')}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-black text-foreground tabular-nums">
              {pools ? formatP(Number(pools.community_pool_micro_p || 0) / (Number(pools.micro_p_per_p) || 1000), locale) : '—'}
            </div>
            <div className="text-xs text-muted-foreground mt-1">
              {t('r3.admin.pools.internal.label', 'Saldo interno de la comunidad (Puntos) · libro interno comunitario')}
            </div>
            <div className="text-[11px] text-muted-foreground mt-2 border-t border-border/40 pt-2">
              {t('r3.admin.pools.internal.guide', 'Guía de impacto: sostiene la operativa comunitaria interna. Nunca se usa para el primer aporte de un socio nuevo ni para suscribir participaciones.')}
            </div>
          </CardContent>
        </Card>
        <Card className={`border-brand-gold/25 bg-card/80 backdrop-blur-sm ${isEarlyAccess ? 'opacity-60' : ''}`}>
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <Gift className="h-4 w-4 text-gold" />
              {t('r3.admin.pools.welcome.title', 'Caja de Bienvenida Comunitaria')}
              {/* ADMIN-SYNC 4 — métricas € atenuadas durante Early Access */}
              {isEarlyAccess && (
                <Badge variant="outline" className="text-[10px] text-muted-foreground">
                  {t('admin.common.eur_locked', 'Bloqueado en Early Access')}
                </Badge>
              )}
            </CardTitle>
            <CardDescription>{t('r3.admin.pools.welcome.hint', 'Disponible para primeros aportes de bienvenida y para retiros pendientes de 25,00 € o más.')}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-black text-foreground tabular-nums">
              {isEarlyAccess ? '—' : (pools ? `${Number(pools.welcome_sponsorship_pool_eur || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €` : '—')}
            </div>
            <div className="text-xs text-muted-foreground mt-1">
              {t('r3.admin.pools.welcome.label', 'Saldo de bienvenida (€) · aportes comunitarios sin destinatario')}
            </div>
            <div className="text-[11px] text-muted-foreground mt-2 border-t border-border/40 pt-2">
              {t('r3.admin.pools.welcome.guide', 'Guía de impacto: respalda la bienvenida de nuevos socios (primer aporte) y la liquidación de retiros pendientes desde 25,00 €.')}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* C2 — Retiros pendientes (≥ mínimo vigente) + últimos movimientos del ledger de Puntos */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <Banknote className="h-4 w-4 text-gold" />
              {t('r3.admin.withdrawals.title', 'Retiros pendientes')}
            </CardTitle>
            <CardDescription>
              {t('r3.admin.withdrawals.hint', 'Solicitudes de retiro pendientes de liquidación (desde 25,00 €).', { min: fmtEur(minCashoutEur) })}
              {/* ADMIN-SYNC 4 — importes € ocultos durante Early Access */}
              {isEarlyAccess && (
                <Badge variant="outline" className="ml-2 text-[10px] text-muted-foreground">
                  {t('admin.common.eur_locked', 'Bloqueado en Early Access')}
                </Badge>
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="text-2xl font-black text-foreground tabular-nums">
              {t('r3.admin.withdrawals.count', '{{count}} solicitudes pendientes', { count: withdrawals.length })}
            </div>
            {!isEarlyAccess && (
            <div className="text-xs text-muted-foreground">
              {t('r3.admin.withdrawals.total', 'Total pendiente: {{eur}} €', { eur: fmtEur(pendingTotalEur) })}
              {' · '}
              {t('r3.admin.withdrawals.min', 'Mínimo vigente: {{min}} €', { min: fmtEur(minCashoutEur) })}
            </div>
            )}
            {withdrawals.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t('r3.admin.withdrawals.empty', 'No hay retiros pendientes.')}</p>
            ) : (
              <ul className="space-y-1 max-h-40 overflow-y-auto custom-scrollbar">
                {withdrawals.slice(0, 8).map((w) => (
                  <li key={w.id} className="flex items-center gap-2 text-xs border-b border-border/40 pb-1">
                    <Badge variant="outline">{t(pEventLabelKey(w.event_type), t('r3.wallet.history.events.OTHER', 'Movimiento de Puntos'))}</Badge>
                    {!isEarlyAccess && <span className="font-black tabular-nums">{fmtEur(w.eur_tax_value)} €</span>}
                    <span className="ml-auto text-muted-foreground">{new Date(w.created_at).toLocaleString()}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <History className="h-4 w-4 text-gold" />
              {t('r3.admin.events.title', 'Últimos movimientos de Puntos')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {events.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t('r3.admin.events.empty', 'Sin movimientos recientes.')}</p>
            ) : (
              <ul className="space-y-1 max-h-56 overflow-y-auto custom-scrollbar">
                {events.map((ev) => {
                  const p = Number(ev.delta_micro_p || 0) / mpp;
                  // SYNC-2 (B7): @nickname vía profiles + nombre legible del artículo en canjes de tienda
                  const isShop = ev.event_type === 'DIGITAL_SHOP_PURCHASE'
                    || (ev.event_type === 'SPEND' && String(ev.metadata?.context || '').startsWith('DIGITAL_SHOP:'));
                  const sku = ev.metadata?.sku || String(ev.metadata?.context || '').replace('DIGITAL_SHOP:', '') || '';
                  const itemLabel = ev.metadata?.item_title || catalogBySku[sku]?.title_es || catalogBySku[sku]?.title_de || sku || '';
                  return (
                    <li key={ev.id} className="flex items-center gap-2 text-xs border-b border-border/40 pb-1">
                      <span className="font-mono text-[10px] text-muted-foreground shrink-0">@{ev.profiles?.referral_code || ev.profiles?.name || String(ev.user_id).slice(0, 8) + '…'}</span>
                      <Badge variant="outline">{t(pEventLabelKey(ev.event_type), t('r3.wallet.history.events.OTHER', 'Movimiento de Puntos'))}</Badge>
                      {isShop && itemLabel && <span className="text-[10px] text-muted-foreground truncate">{itemLabel}</span>}
                      <span className={`font-black tabular-nums ${p >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                        {formatDeltaP(p, locale)}
                      </span>
                      {!isEarlyAccess && Number(ev.eur_tax_value) > 0 && (
                        <span className="text-muted-foreground tabular-nums">{fmtEur(ev.eur_tax_value)} €</span>
                      )}
                      <span className="ml-auto text-muted-foreground">{new Date(ev.created_at).toLocaleString()}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><Play className="h-4 w-4 text-gold" />{t('phase7.financial.crons_title', 'Run maintenance crons')}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-2">
            {CRONS.map((c) => (
              <Button key={c.id} variant="outline" size="sm" disabled={running !== null} onClick={() => runCron(c.id)}>
                {running === c.id ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Play className="h-3 w-3 mr-2" />}
                {t(`phase7.financial.${c.key}`, c.id)}
              </Button>
            ))}
          </div>
          <div className="mt-4">
            <div className="text-sm font-semibold mb-2">{t('phase7.financial.cron_log', 'Cron log')}</div>
            <div className="space-y-1 max-h-40 overflow-y-auto custom-scrollbar">
              {cronLog.length === 0 && <div className="text-xs text-muted-foreground">{t('phase7.common.empty', 'No entries')}</div>}
              {cronLog.map((l) => (
                <div key={l.id} className="text-xs flex items-center gap-2 border-b border-border/40 pb-1">
                  <Badge variant="outline">{l.cron_name}</Badge>
                  <span className="text-muted-foreground">{new Date(l.started_at).toLocaleString()}</span>
                  <span className="font-semibold">affected: {l.affected}</span>
                  <span className="text-muted-foreground truncate">{JSON.stringify(l.details)}</span>
                </div>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
        <CardHeader><CardTitle className="text-base flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-gold" />Queue</CardTitle></CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Badge variant="outline">{t('r3.admin.queue.withdrawals', 'Retiros pendientes: {{count}}', { count: withdrawals.length })}</Badge>
          <Badge variant="outline">Co-Creación: {overview?.pending_cocreation ?? 0}</Badge>
          <Badge variant="outline">Pioneros: {overview?.pending_pioneer_claims ?? 0}</Badge>
          <Badge variant="outline">Ecos: {overview?.pending_echoes ?? 0}</Badge>
          <Badge variant="outline">Whitelists activas: {overview?.active_whitelists ?? 0}</Badge>
        </CardContent>
      </Card>
    </div>
  );
};

export default Phase7FinancialMonitor;
