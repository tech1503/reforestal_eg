import React, { useState, useEffect, useCallback } from 'react';
import { motion } from 'framer-motion';
import { supabase } from '@/lib/customSupabaseClient';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import { Landmark, RefreshCw, Loader2, ShieldCheck, ArrowRightLeft, Play, AlertTriangle, Lock, Gift } from 'lucide-react';
import AdminPanelHint from '@/components/admin/AdminPanelHint';

const CRONS = [
  { id: 'run_monthly_soft_entropy', key: 'cron_entropy' },
  { id: 'run_seedling_90d_rollback', key: 'cron_rollback' },
  { id: 'release_matured_pending_echoes', key: 'cron_echoes' },
  { id: 'all', key: 'cron_all' },
];

const semaphoreStyle = (s) =>
  s === 'GREEN'
    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
    : s === 'AMBER'
      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30'
      : 'bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/30';

const Phase7FinancialMonitor = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [overview, setOverview] = useState(null);
  const [pools, setPools] = useState(null); // R3-B — dos cajas comunitarias vía get_p_wallet_summary
  const [cronLog, setCronLog] = useState([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(null);
  const [newSponsorEmail, setNewSponsorEmail] = useState('');
  const [reassigning, setReassigning] = useState(false);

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

  const reassignLot1 = async () => {
    if (!newSponsorEmail.trim()) return;
    if (!window.confirm(`${t('phase7.financial.reassign_button', 'Reassign')}: ${newSponsorEmail}`)) return;
    setReassigning(true);
    try {
      const { data, error } = await supabase.rpc('admin_reassign_sponsor_batch', {
        p_batch_id: '00000000-0000-0000-0000-000000000001',
        p_new_sponsor_email: newSponsorEmail.trim(),
      });
      if (error) throw error;
      toast({ title: t('phase7.common.success', 'Done'), description: JSON.stringify(data) });
      setNewSponsorEmail('');
      await fetchData();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase7.common.error', 'Error'), description: e.message });
    } finally {
      setReassigning(false);
    }
  };

  if (loading && !overview) {
    return <div className="flex justify-center p-10"><Loader2 className="animate-spin text-gold" /></div>;
  }

  const lot1 = overview?.lot_1 || {};

  return (
    <div className="space-y-6">
      <AdminPanelHint text={t('phase10.hints.financial')} />
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-xl font-bold flex items-center gap-2 text-foreground"><Landmark className="text-gold" />{t('phase7.financial.title', 'Monitor Financiero & Solvencia')}</h3>
        </div>
        <Button variant="outline" size="sm" onClick={fetchData}><RefreshCw className="h-4 w-4 mr-2" />{t('phase7.common.refresh', 'Refresh')}</Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }}>
          <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
            <CardHeader className="pb-2"><CardTitle className="text-sm">{t('phase7.financial.topf_a', 'Topf A (P)')}</CardTitle></CardHeader>
            <CardContent><div className="text-2xl font-black text-foreground">{overview?.topf_a_points ?? 0}</div></CardContent>
          </Card>
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
          <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
            <CardHeader className="pb-2"><CardTitle className="text-sm">{t('phase7.financial.topf_b', 'Topf B (P)')}</CardTitle></CardHeader>
            <CardContent><div className="text-2xl font-black text-foreground">{overview?.topf_b_points ?? 0}</div>
              <div className="text-xs text-muted-foreground">{t('phase7.financial.recycled_lifo', 'Recycled (LIFO)')}: {overview?.recycled_lifo_points ?? 0} P</div></CardContent>
          </Card>
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45 }}>
          <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
            <CardHeader className="pb-2"><CardTitle className="text-sm">{t('phase7.financial.obligations', 'Pending harvest 3510')}</CardTitle></CardHeader>
            <CardContent>
              <div className="text-2xl font-black text-foreground">{overview?.reserved_dm2 ?? 0} dm²</div>
              <div className="text-xs text-muted-foreground">≈ {overview?.obligations_eur ?? 0} € · {overview?.reserved_count ?? 0} claims</div>
            </CardContent>
          </Card>
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
          <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
            <CardHeader className="pb-2"><CardTitle className="text-sm flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-gold" />{t('phase7.financial.solvency', 'Solvency')}</CardTitle></CardHeader>
            <CardContent>
              <Badge className={`${semaphoreStyle(overview?.solvency)} border font-bold`}>
                {overview?.solvency === 'GREEN' ? t('phase7.financial.green', 'GREEN') : overview?.solvency === 'AMBER' ? t('phase7.financial.amber', 'AMBER') : t('phase7.financial.red', 'RED')}
              </Badge>
              <div className="text-xs text-muted-foreground mt-2">{t('phase7.financial.deficit', 'Deficit')}: {overview?.deficit_eur ?? 0} € · 80%: {overview?.available_80pct_eur ?? 0} €</div>
            </CardContent>
          </Card>
        </motion.div>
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
              {pools ? (Number(pools.community_pool_micro_p || 0) / (Number(pools.micro_p_per_p) || 1000)).toLocaleString(undefined, { maximumFractionDigits: 2 }) : '—'} P
            </div>
            <div className="text-xs text-muted-foreground mt-1">
              {t('r3.admin.pools.internal.label', 'Saldo interno de la comunidad (Puntos) · libro interno comunitario')}
            </div>
            <div className="text-[11px] text-muted-foreground mt-2 border-t border-border/40 pt-2">
              {t('r3.admin.pools.internal.guide', 'Guía de impacto: sostiene la operativa comunitaria interna. Nunca se usa para el primer aporte de un socio nuevo ni para suscribir participaciones.')}
            </div>
          </CardContent>
        </Card>
        <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <Gift className="h-4 w-4 text-gold" />
              {t('r3.admin.pools.welcome.title', 'Caja de Bienvenida Comunitaria')}
            </CardTitle>
            <CardDescription>{t('r3.admin.pools.welcome.hint', 'Disponible para primeros aportes de bienvenida y para retiros pendientes de 25,00 € o más.')}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-black text-foreground tabular-nums">
              {pools ? Number(pools.welcome_sponsorship_pool_eur || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'} €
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

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
          <CardHeader>
            <CardTitle className="text-base">{t('phase7.financial.lot1', 'Batch #1')} — {t('phase7.financial.pool_lots', 'Pool')}: {overview?.pool_lots ?? 0} · {t('phase7.financial.pool_shares_remaining', 'Shares remaining')}: {overview?.pool_shares_remaining ?? 0}</CardTitle>
            <CardDescription>{lot1.sponsor_email || '—'} · {lot1.shares_remaining ?? 0}/{lot1.shares_total ?? 0} dm² · {lot1.source_type || '—'}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="text-sm font-semibold">{t('phase7.financial.reassign_title', 'Reassign Batch #1')}</div>
            <div className="flex gap-2">
              <div className="flex-1 space-y-1">
                <Label htmlFor="lot1-email">{t('phase7.financial.reassign_label', 'Email of new holder')}</Label>
                <Input id="lot1-email" type="email" placeholder="peter@reforestal.ec" value={newSponsorEmail} onChange={(e) => setNewSponsorEmail(e.target.value)} />
              </div>
              <div className="flex items-end">
                <Button onClick={reassignLot1} disabled={reassigning || !newSponsorEmail.trim()} className="bg-gradient-gold text-[#063127] font-bold">
                  {reassigning ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRightLeft className="h-4 w-4 mr-2" />}
                  {t('phase7.financial.reassign_button', 'Reassign (audited)')}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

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
      </div>

      <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
        <CardHeader><CardTitle className="text-base flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-gold" />Queue</CardTitle></CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Badge variant="outline">§ 30 GenG pendientes: {overview?.pending_quarterly_claims ?? 0}</Badge>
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
