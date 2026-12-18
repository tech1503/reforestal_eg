import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import { Share2, Loader2, RefreshCw, QrCode, Link2 } from 'lucide-react';
import { APP_URL } from '@/utils/phase4Phygital';
import { pEventLabelKey } from '@/utils/pLedgerLabels';
import { formatMicroP } from '@/utils/formatPoints';
import AdminPanelHint from '@/components/admin/AdminPanelHint';
import { useSystemConfig } from '@/contexts/SystemConfigContext';

// ADMIN-SYNC 3 — base pública real de las campañas: nunca un host local de
// desarrollo; el enlace mostrado/copiable es siempre el de la plataforma.
const SITE_URL = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_PUBLIC_SITE_URL) || 'https://www.reforest.al';
const LOCAL_HOST_RE = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const publicBase = String(APP_URL || SITE_URL).replace(LOCAL_HOST_RE, SITE_URL);
const campaignUrl = (slug) => `${publicBase}/${slug}`;

// C3 — filtros de tipos de evento del ledger (etiquetas legibles vía pLedgerLabels)
const EVENT_FILTERS = ['ALL', 'MYZEL_ACTIVITY', 'SPEND', 'MISSION_BUYIN', 'WEG_X_CONTRIBUTION'];

// SYNC-2 (B7) — ¿el evento es un canje de la tienda digital?
const isShopEvent = (l) => l.event_type === 'DIGITAL_SHOP_PURCHASE'
  || (l.event_type === 'SPEND' && String(l.metadata?.context || '').startsWith('DIGITAL_SHOP:'));

// SYNC-2 (B7) — nombre legible del artículo: metadata.item_title || catálogo por sku || sku
const shopItemLabel = (l, catalogBySku) => {
  const md = l.metadata || {};
  const sku = md.sku || String(md.context || '').replace('DIGITAL_SHOP:', '') || '';
  return md.item_title || catalogBySku[sku]?.title_es || catalogBySku[sku]?.title_de || sku || '—';
};

const Phase7NetworkLedger = () => {
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const { isEarlyAccess } = useSystemConfig();
  const locale = i18n.language;
  const [ledger, setLedger] = useState([]);
  const [edges, setEdges] = useState([]);
  const [edgeProfiles, setEdgeProfiles] = useState({});
  const [filter, setFilter] = useState('ALL');
  const [campaigns, setCampaigns] = useState([]);
  const [catalogBySku, setCatalogBySku] = useState({});
  const [loading, setLoading] = useState(true);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      let q = supabase.from('p_ledger_events').select('id, user_id, delta_micro_p, event_type, eur_tax_value, created_at, metadata, profiles:user_id(referral_code, name)').order('created_at', { ascending: false }).limit(80);
      if (filter !== 'ALL') q = q.eq('event_type', filter);
      const { data, error } = await q;
      if (error) throw error;
      setLedger(data || []);
      try {
        const { data: catRows } = await supabase.from('digital_shop_catalog').select('sku, title_es, title_de');
        const m = {};
        for (const c of (catRows || [])) if (c?.sku) m[c.sku] = c;
        setCatalogBySku(m);
      } catch { setCatalogBySku({}); }
      const { data: edgeRows, error: eErr } = await supabase
        .from('mycelium_edges')
        .select('id, user_low_id, user_high_id, origin, status, activated_at, created_at')
        .order('created_at', { ascending: false })
        .limit(60);
      if (eErr) throw eErr;
      setEdges(edgeRows || []);
      // ADMIN-SYNC 3 — resuelve ambos extremos contra profiles (@nickname, sin UUID)
      try {
        const ids = [...new Set((edgeRows || []).flatMap((e) => [e.user_low_id, e.user_high_id]).filter(Boolean))];
        if (ids.length > 0) {
          const { data: profs } = await supabase.from('profiles').select('id, referral_code, name, email').in('id', ids);
          setEdgeProfiles(Object.fromEntries((profs || []).map((p) => [p.id, p])));
        }
      } catch { setEdgeProfiles({}); }
      const { data: camps, error: cErr } = await supabase.from('campaigns_and_events').select('campaign_slug, custom_headline, is_active').order('campaign_slug');
      if (cErr) throw cErr;
      setCampaigns(camps || []);
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase7.common.error', 'Error'), description: e.message });
    } finally {
      setLoading(false);
    }
  }, [filter, toast, t]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // C3 — realtime + foco sobre mycelium_edges, p_ledger_events y campañas
  useEffect(() => {
    const onFocus = () => fetchData();
    window.addEventListener('focus', onFocus);
    const ch = supabase.channel('c3_admin_network_sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mycelium_edges' }, fetchData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'p_ledger_events' }, fetchData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'campaigns_and_events' }, fetchData)
      .subscribe();
    return () => { window.removeEventListener('focus', onFocus); supabase.removeChannel(ch); };
  }, [fetchData]);

  return (
    <div className="space-y-4">
      <AdminPanelHint text={t('phase10.hints.network')} />
      <div className="flex items-center justify-between">
        <h3 className="text-xl font-bold flex items-center gap-2 text-foreground"><Share2 className="text-gold" />{t('phase7.network.title', 'Red entre iguales, ledger de Puntos y campañas QR')}</h3>
        <div className="flex gap-2 flex-wrap">
          {EVENT_FILTERS.map((f) => (
            <Button key={f} size="sm" variant={filter === f ? 'default' : 'outline'} className={filter === f ? 'bg-gradient-gold text-[#063127] font-bold' : ''} onClick={() => setFilter(f)}>
              {f === 'ALL' ? t('phase7.network.filter_all', 'Todos') : t(pEventLabelKey(f), f)}
            </Button>
          ))}
          <Button variant="outline" size="sm" onClick={fetchData}><RefreshCw className="h-4 w-4 mr-2" />{t('phase7.common.refresh', 'Refresh')}</Button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
          <CardHeader>
            <CardTitle className="text-base">p_ledger_events — {filter}</CardTitle>
            <CardDescription>{t('phase7.network.ledger_desc', 'Ledger de Puntos por tipo de evento (etiquetas legibles, en vivo)')}</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? <div className="flex justify-center p-6"><Loader2 className="animate-spin text-gold" /></div> : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('phase7.network.user_col', 'Socio')}</TableHead>
                    <TableHead>{t('phase7.network.delta_col', 'Delta (P)')}</TableHead>
                    <TableHead>{t('phase7.network.event_col', 'Evento')}</TableHead>
                    {/* SYNC-2 (B8) — columna € oculta durante early_access */}
                    {!isEarlyAccess && <TableHead>{t('phase7.network.eur_col', 'Valor informativo (€)')}</TableHead>}
                    <TableHead>{t('phase7.network.created_col', 'Fecha')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ledger.length === 0 && <TableRow><TableCell colSpan={isEarlyAccess ? 4 : 5} className="text-center text-muted-foreground">{t('phase7.common.empty', 'No entries')}</TableCell></TableRow>}
                  {ledger.map((l) => (
                    <TableRow key={l.id}>
                      {/* SYNC-2 (B7) — @nickname resuelto vía profiles, nunca UUID truncado */}
                      <TableCell className="font-mono text-xs">@{l.profiles?.referral_code || l.profiles?.name || String(l.user_id).slice(0, 8) + '…'}</TableCell>
                      <TableCell className={l.delta_micro_p < 0 ? 'text-red-500 font-semibold' : 'text-emerald-600 dark:text-emerald-400 font-semibold'}>{formatMicroP(l.delta_micro_p, locale)}</TableCell>
                      <TableCell className="text-xs">
                        <Badge variant="outline">{t(pEventLabelKey(l.event_type), l.event_type)}</Badge>
                        {/* SYNC-2 (B7) — canjes de tienda muestran el nombre legible del artículo */}
                        {isShopEvent(l) && (
                          <span className="ml-1.5 text-[10px] text-muted-foreground">{shopItemLabel(l, catalogBySku)}</span>
                        )}
                      </TableCell>
                      {!isEarlyAccess && <TableCell><Badge variant="outline">{l.eur_tax_value}</Badge></TableCell>}
                      <TableCell className="text-xs text-muted-foreground">{new Date(l.created_at).toLocaleString()}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2"><Link2 className="h-4 w-4 text-gold" />{t('phase7.network.edges_title', 'Conexiones entre socios (en vivo)')}</CardTitle>
              <CardDescription>{t('phase7.network.edges_desc', '{n} conexiones P2P simétricas: invitaciones y solicitudes aceptadas.', { n: edges.length })}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-1 max-h-48 overflow-y-auto custom-scrollbar">
                {edges.length === 0 && <div className="text-xs text-muted-foreground">{t('phase7.common.empty', 'No entries')}</div>}
                {edges.map((e) => {
                  // ADMIN-SYNC 3 — @requester ↔ @addressee resueltos vía profiles (nunca UUID truncado)
                  const nickOf = (id) => {
                    const p = edgeProfiles[id];
                    return p ? `@${p.referral_code || p.name || (p.email || '').split('@')[0] || '…'}` : '…';
                  };
                  return (
                  <div key={e.id} className="text-xs flex gap-2 items-center border-b border-border/40 pb-1">
                    <Badge variant="outline">{e.origin === 'INVITE' ? t('phase7.network.origin_invite', 'Invitación QR') : t('phase7.network.origin_peer', 'Conexión entre socios')}</Badge>
                    <span className="font-mono font-semibold">{nickOf(e.user_low_id)} ↔ {nickOf(e.user_high_id)}</span>
                    <Badge className={e.status === 'ACTIVE' ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30' : 'bg-muted text-muted-foreground border border-border'}>
                      {e.status === 'ACTIVE' ? t('phase7.network.status_active', 'activa') : t('phase7.network.status_pending', 'pendiente')}
                    </Badge>
                    <span className="text-muted-foreground ml-auto">{new Date(e.activated_at || e.created_at).toLocaleDateString()}</span>
                  </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>

          <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2"><QrCode className="h-4 w-4 text-gold" />{t('phase7.network.campaigns', 'Campañas QR')}</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader><TableRow><TableHead>{t('phase7.network.slug', 'Slug')}</TableHead><TableHead>{t('phase7.network.link', 'Link')}</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
                <TableBody>
                  {campaigns.map((c) => (
                    <TableRow key={c.campaign_slug}>
                      <TableCell className="font-mono text-xs">{c.campaign_slug}</TableCell>
                      <TableCell className="text-xs font-mono">{campaignUrl(c.campaign_slug)}</TableCell>
                      <TableCell><Badge className={c.is_active ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30' : 'bg-muted text-muted-foreground border border-border'}>{c.is_active ? t('phase7.missions.active', 'activa') : t('phase7.missions.inactive', 'inactiva')}</Badge></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
};

export default Phase7NetworkLedger;
