import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next'; 
import { supabase } from '@/lib/customSupabaseClient';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { format } from 'date-fns';
import { formatMicroP, formatP, formatDeltaP } from '@/utils/formatPoints';
import { pEventLabelKey } from '@/utils/pLedgerLabels';

const AnalyticsLandDollarsIC = () => {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const [ldMetrics, setLdMetrics] = useState(null);
  const [icMetrics, setIcMetrics] = useState(null);
  const [history, setHistory] = useState([]);
  const [catalogBySku, setCatalogBySku] = useState({}); // SYNC-2 (B7) — títulos de catálogo por sku
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchMetrics();

    const channel = supabase
      .channel('analytics-financial-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'gamification_history' }, () => fetchMetrics())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'land_dollar_tokens' }, () => fetchMetrics())
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  const fetchMetrics = async () => {
    try {
      setLoading(true);
      
      // 1. Métricas Land Dollars
      const { data: ldData, error: ldError } = await supabase
        .from('land_dollar_tokens')
        .select('id, status');
      
      if (ldError) throw ldError;

      const totalLD = ldData?.length || 0;
      const activeLD = ldData?.filter(ld => ld.status === 'issued' || ld.status === 'active').length || 0;
      const inactiveLD = totalLD - activeLD;
      
      setLdMetrics({ total: totalLD, active: activeLD, inactive: inactiveLD });

      // 2. Métricas de Puntos — ledger FGO (p_ledger_events, Micro-P)
      const { data: pData, error: pError } = await supabase
        .from('p_ledger_events')
        .select('delta_micro_p, event_type');

      if (pError) throw pError;

      const totalP = pData?.reduce((sum, item) => sum + (Number(item.delta_micro_p) || 0), 0) / 1000 || 0;

      const sourceMap = pData?.reduce((acc, item) => {
        const src = item.event_type || 'system';
        acc[src] = (acc[src] || 0) + (Number(item.delta_micro_p) || 0);
        return acc;
      }, {}) || {};

      const bySource = Object.entries(sourceMap).map(([source, total]) => ({ source, total: total / 1000 }));

      setIcMetrics({ total: totalP, bySource });

      // 3. Historial
      const { data: historyData, error: histError } = await supabase
        .from('p_ledger_events')
        .select(`
          id,
          user_id,
          delta_micro_p,
          event_type,
          metadata,
          created_at,
          profiles:user_id(name, email, referral_code)
        `)
        .order('created_at', { ascending: false })
        .limit(20);

      if (histError) throw histError;

      // SYNC-2 (B7) — catálogo por sku para nombrar artículos en canjes DIGITAL_SHOP
      try {
        const { data: catRows } = await supabase.from('digital_shop_catalog').select('sku, title_es, title_de');
        const m = {};
        for (const c of (catRows || [])) if (c?.sku) m[c.sku] = c;
        setCatalogBySku(m);
      } catch { setCatalogBySku({}); }

      setHistory(historyData || []);

    } catch (err) {
      console.error('Analytics Fetch error:', err);
    } finally {
      setLoading(false);
    }
  };

  if (loading && !ldMetrics) {
      return <div className="p-8 flex justify-center"><Loader2 className="animate-spin text-gold" /></div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex justify-end">
          <Button variant="ghost" size="sm" onClick={fetchMetrics} className="text-muted-foreground hover:text-gold hover:bg-muted/50">
              <RefreshCw className="w-4 h-4 mr-2" /> Refresh Data
          </Button>
      </div>

      <Card className="border-border shadow-sm bg-card">
        <CardHeader>
          <CardTitle className="text-lg font-medium text-foreground">{t('admin.analytics.land_dollars_metrics')}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 bg-background rounded-lg border border-border">
              <div className="text-sm text-muted-foreground uppercase font-bold tracking-wider">{t('admin.analytics.total_issued', 'Total emitidos')}</div>
              <div className="text-3xl font-bold text-foreground mt-1">{ldMetrics?.total}</div>
            </div>
            <div className="p-4 bg-gold/5 rounded-lg border border-gold/30">
              <div className="text-sm text-gold uppercase font-bold tracking-wider">{t('admin.analytics.active_assets', 'Activos')}</div>
              <div className="text-3xl font-bold text-foreground mt-1">{ldMetrics?.active}</div>
            </div>
            <div className="p-4 bg-background rounded-lg border border-border opacity-70">
              <div className="text-sm text-muted-foreground uppercase font-bold tracking-wider">{t('admin.analytics.inactive_pending', 'Inactivos / Pendientes')}</div>
              <div className="text-3xl font-bold text-foreground mt-1">{ldMetrics?.inactive}</div>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card className="border-border shadow-sm bg-card">
            <CardHeader>
              <CardTitle className="text-lg font-medium text-foreground">{t('admin.analytics.points_metrics', 'Métricas de Puntos')}</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="mb-6 flex items-baseline gap-2">
                <span className="text-3xl font-bold text-gold">{formatP(icMetrics?.total || 0, locale)}</span>
                <span className="text-sm text-muted-foreground font-medium">{t('admin.analytics.total_p_distributed', 'Puntos netos en circulación')}</span>
              </div>
              
              <div className="h-[250px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={icMetrics?.bySource || []}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" strokeOpacity={0.2} />
                    <XAxis dataKey="source" tick={{fontSize: 12, fill: 'currentColor'}} axisLine={false} tickLine={false} className="text-muted-foreground" />
                    <YAxis axisLine={false} tickLine={false} tick={{fill: 'currentColor'}} className="text-muted-foreground" />
                    <Tooltip cursor={{fill: 'transparent'}} contentStyle={{ backgroundColor: 'hsl(var(--card))', borderColor: 'hsl(var(--border))', color: 'hsl(var(--foreground))' }} />
                    <Bar dataKey="total" fill="#C59B27" radius={[4, 4, 0, 0]} barSize={40} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          <Card className="border-border shadow-sm h-full bg-card">
            <CardHeader>
              <CardTitle className="text-lg font-medium text-foreground">{t('admin.analytics.audit_history')}</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-y-auto max-h-[350px] custom-scrollbar">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-xs uppercase text-muted-foreground font-semibold sticky top-0 backdrop-blur-sm">
                    <tr>
                      <th className="p-3 text-left">{t('admin.analytics.user')}</th>
                      <th className="p-3 text-left">{t('admin.analytics.action')}</th>
                      <th className="p-3 text-right">{t('admin.analytics.p_awarded', 'Puntos')}</th>
                      <th className="p-3 text-right">{t('admin.analytics.date')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {history.map((item) => {
                      // SYNC-2 (B7): @nickname vía profiles + nombre legible del artículo en canjes de tienda
                      const isShop = item.event_type === 'DIGITAL_SHOP_PURCHASE'
                        || (item.event_type === 'SPEND' && String(item.metadata?.context || '').startsWith('DIGITAL_SHOP:'));
                      const sku = item.metadata?.sku || String(item.metadata?.context || '').replace('DIGITAL_SHOP:', '') || '';
                      const itemLabel = item.metadata?.item_title || catalogBySku[sku]?.title_es || catalogBySku[sku]?.title_de || sku;
                      // ADMIN-SYNC 1 — contexto legible (ISSUE → recompensa misión / eco Micelio / saldo migrado / canje tienda)
                      const ctx = String(item.metadata?.context || item.metadata?.source || '').toUpperCase();
                      const ctxLabel = isShop
                        ? t('admin.analytics.ctx_shop', 'Canje tienda digital')
                        : ctx.includes('MYZEL')
                          ? t('admin.analytics.ctx_myzel', 'Eco de red Micelio')
                          : ctx.includes('MISSION')
                            ? t('admin.analytics.ctx_mission', 'Recompensa de misión')
                            : (ctx.includes('LEGACY') || ctx.includes('BACKFILL') || ctx.includes('MIGR'))
                              ? t('admin.analytics.ctx_legacy', 'Saldo migrado')
                              : '';
                      return (
                      <tr key={item.id} className="hover:bg-muted/30 transition-colors">
                        <td className="p-3">
                            <div className="font-medium text-foreground">
                                {item.profiles?.referral_code ? `@${item.profiles.referral_code}` : (item.profiles?.name || 'System')}
                            </div>
                            <div className="text-[12px] text-muted-foreground hidden sm:block">{item.profiles?.email}</div>
                        </td>
                        <td className="p-3">
                            <div className="text-foreground font-medium text-xs">{t(pEventLabelKey(item.event_type), item.event_type)}</div>
                            <div className="text-[12px] text-muted-foreground truncate max-w-[120px]" title={item.metadata?.context}>
                                {isShop ? (itemLabel || '—') : (ctxLabel || item.metadata?.context || '—')}
                            </div>
                        </td>
                        <td className="p-3 text-right font-bold text-gold tabular-nums">{formatDeltaP(Number(item.delta_micro_p) / 1000, locale)}</td>
                        <td className="p-3 text-right text-muted-foreground font-mono text-[12px]">
                          {format(new Date(item.created_at), 'HH:mm')}
                        </td>
                      </tr>
                      );
                    })}
                    {history.length === 0 && (
                        <tr><td colSpan="4" className="p-4 text-center text-foreground text-xs">No activity recorded yet.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
      </div>
    </div>
  );
};

export default AnalyticsLandDollarsIC;