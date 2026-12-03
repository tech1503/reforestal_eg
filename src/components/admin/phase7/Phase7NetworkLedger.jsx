import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import { Share2, Loader2, RefreshCw, QrCode } from 'lucide-react';
import { APP_URL } from '@/utils/phase4Phygital';
import AdminPanelHint from '@/components/admin/AdminPanelHint';

const Phase7NetworkLedger = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [ledger, setLedger] = useState([]);
  const [filter, setFilter] = useState('ALL');
  const [campaigns, setCampaigns] = useState([]);
  const [graph, setGraph] = useState(null);
  const [loading, setLoading] = useState(true);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      let q = supabase.from('p_ledger_events').select('id, user_id, delta_micro_p, event_type, eur_tax_value, created_at').order('created_at', { ascending: false }).limit(80);
      if (filter !== 'ALL') q = q.eq('event_type', filter);
      const { data, error } = await q;
      if (error) throw error;
      setLedger(data || []);
      const { data: camps, error: cErr } = await supabase.from('campaigns_and_events').select('campaign_slug, custom_headline, is_active').order('campaign_slug');
      if (cErr) throw cErr;
      setCampaigns(camps || []);
      const { data: g, error: gErr } = await supabase.rpc('get_myzel_2d_graph');
      if (gErr) throw gErr;
      setGraph(g);
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase7.common.error', 'Error'), description: e.message });
    } finally {
      setLoading(false);
    }
  }, [filter, toast, t]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const peers = Array.isArray(graph?.nodes) ? graph.nodes.filter((n) => n.id !== graph?.center) : [];

  return (
    <div className="space-y-4">
      <AdminPanelHint text={t('phase10.hints.network')} />
      <div className="flex items-center justify-between">
        <h3 className="text-xl font-bold flex items-center gap-2 text-foreground"><Share2 className="text-gold" />{t('phase7.network.title', 'Myzel, Ledger & QR')}</h3>
        <div className="flex gap-2">
          {['ALL', 'SPEND', 'GRANT'].map((f) => (
            <Button key={f} size="sm" variant={filter === f ? 'default' : 'outline'} className={filter === f ? 'bg-gradient-gold text-[#063127] font-bold' : ''} onClick={() => setFilter(f)}>
              {f}
            </Button>
          ))}
          <Button variant="outline" size="sm" onClick={fetchData}><RefreshCw className="h-4 w-4 mr-2" />{t('phase7.common.refresh', 'Refresh')}</Button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
          <CardHeader>
            <CardTitle className="text-base">p_ledger_events — {filter}</CardTitle>
            <CardDescription>{t('phase7.network.ledger_desc', 'Ledger append-only de puntos (Micro-P) por tipo de evento')}</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? <div className="flex justify-center p-6"><Loader2 className="animate-spin text-gold" /></div> : (
              <Table>
                <TableHeader>
                  <TableRow><TableHead>user</TableHead><TableHead>delta (P)</TableHead><TableHead>event_type</TableHead><TableHead>eur_tax_value</TableHead><TableHead>created</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {ledger.length === 0 && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">{t('phase7.common.empty', 'No entries')}</TableCell></TableRow>}
                  {ledger.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell className="font-mono text-xs">{String(l.user_id).slice(0, 8)}…</TableCell>
                      <TableCell className={l.delta_micro_p < 0 ? 'text-red-500 font-semibold' : 'text-emerald-600 dark:text-emerald-400 font-semibold'}>{(Number(l.delta_micro_p) / 1000).toFixed(3)} P</TableCell>
                      <TableCell className="text-xs">{l.event_type}</TableCell>
                      <TableCell><Badge variant="outline">{l.eur_tax_value}</Badge></TableCell>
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
              <CardTitle className="text-base">{t('phase7.network.graph', 'Myzel 2D (4 grados)')}</CardTitle>
              <CardDescription>{peers.length} peers</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-1 max-h-48 overflow-y-auto custom-scrollbar">
                {peers.length === 0 && <div className="text-xs text-muted-foreground">{t('phase7.common.empty', 'No entries')}</div>}
                {peers.map((n) => (
                  <div key={n.id} className="text-xs flex gap-2 items-center border-b border-border/40 pb-1">
                    <Badge variant="outline">G{n.degree ?? n.depth ?? '?'}</Badge>
                    <span className="font-mono">{String(n.id).slice(0, 8)}…</span>
                    <span className="text-muted-foreground">{n.nickname || n.name || ''}</span>
                    {n.brightness_pct != null && <span className="text-gold">☀ {n.brightness_pct}%</span>}
                  </div>
                ))}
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
                      <TableCell className="text-xs">{APP_URL}/{c.campaign_slug}</TableCell>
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
