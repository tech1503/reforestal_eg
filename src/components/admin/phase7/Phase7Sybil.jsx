import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import { Shield, Loader2, RefreshCw, Ban } from 'lucide-react';
import { WHITELIST_DEFAULT_HOURS, whitelistHours } from '@/utils/phase7AdminAndCrons';
import AdminPanelHint from '@/components/admin/AdminPanelHint';

const Phase7Sybil = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [whitelists, setWhitelists] = useState([]);
  const [echoes, setEchoes] = useState([]);
  const [rateLimits, setRateLimits] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [fingerprint, setFingerprint] = useState('');
  const [label, setLabel] = useState('');
  const [hours, setHours] = useState(WHITELIST_DEFAULT_HOURS);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [w, e, s] = await Promise.all([
        supabase.from('event_ip_whitelists').select('*').order('created_at', { ascending: false }).limit(50),
        supabase.from('pending_sponsor_echoes').select('*').eq('status', 'PENDING_GERMINATION').order('created_at', { ascending: false }).limit(50),
        supabase.from('sybil_rate_limits').select('*').order('window_start', { ascending: false }).limit(50),
      ]);
      if (w.error) throw w.error;
      if (e.error) throw e.error;
      if (s.error) throw s.error;
      setWhitelists(w.data || []);
      setEchoes(e.data || []);
      setRateLimits(s.data || []);
    } catch (err) {
      toast({ variant: 'destructive', title: t('phase7.common.error', 'Error'), description: err.message });
    } finally {
      setLoading(false);
    }
  }, [toast, t]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const grant = async () => {
    if (!fingerprint.trim()) return;
    if (!window.confirm(`${t('phase7.common.grant', 'Grant')} ${fingerprint} · ${whitelistHours(Number(hours))} h?`)) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc('admin_manage_event_whitelist', {
        p_action: 'GRANT', p_ip_or_fingerprint: fingerprint.trim(), p_label: label, p_hours: Number(hours) || WHITELIST_DEFAULT_HOURS,
      });
      if (error) throw error;
      toast({ title: t('phase7.common.success', 'Done'), description: JSON.stringify(data) });
      setFingerprint(''); setLabel('');
      await fetchData();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase7.common.error', 'Error'), description: e.message });
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (fp) => {
    if (!window.confirm(`${t('phase7.common.revoke', 'Revoke')} ${fp}?`)) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc('admin_manage_event_whitelist', {
        p_action: 'REVOKE', p_ip_or_fingerprint: fp, p_label: '', p_hours: WHITELIST_DEFAULT_HOURS,
      });
      if (error) throw error;
      toast({ title: t('phase7.common.success', 'Done'), description: JSON.stringify(data) });
      await fetchData();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase7.common.error', 'Error'), description: e.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <AdminPanelHint text={t('phase10.hints.sybil')} />
      <div className="flex items-center justify-between">
        <h3 className="text-xl font-bold flex items-center gap-2 text-foreground"><Shield className="text-gold" />{t('phase7.sybil.title', 'Sybil Firewall & Events')}</h3>
        <Button variant="outline" size="sm" onClick={fetchData}><RefreshCw className="h-4 w-4 mr-2" />{t('phase7.common.refresh', 'Refresh')}</Button>
      </div>

      <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
        <CardHeader>
          <CardTitle className="text-base">event_ip_whitelists (12 h)</CardTitle>
          <CardDescription>{t('phase7.sybil.title', 'Whitelist temporal para ferias/eventos')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-2 items-end">
            <div className="space-y-1"><Label>{t('phase7.sybil.fingerprint', 'IP / fingerprint')}</Label><Input value={fingerprint} onChange={(e) => setFingerprint(e.target.value)} placeholder="203.0.113.7" /></div>
            <div className="space-y-1"><Label>{t('phase7.sybil.label', 'Label')}</Label><Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Feria Quito 2026" /></div>
            <div className="space-y-1"><Label>{t('phase7.sybil.hours', 'Horas')}</Label><Input type="number" min={1} max={72} value={hours} onChange={(e) => setHours(e.target.value)} /></div>
            <Button onClick={grant} disabled={busy || !fingerprint.trim()} className="bg-gradient-gold text-[#063127] font-bold">{t('phase7.common.grant', 'Grant')}</Button>
          </div>
          {loading ? <div className="flex justify-center p-6"><Loader2 className="animate-spin text-gold" /></div> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('phase7.sybil.fingerprint', 'Fingerprint')}</TableHead>
                  <TableHead>{t('phase7.sybil.label', 'Label')}</TableHead>
                  <TableHead>{t('phase7.sybil.active', 'Activa')}</TableHead>
                  <TableHead>{t('phase7.sybil.expires', 'expira')}</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {whitelists.length === 0 && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">{t('phase7.common.empty', 'No entries')}</TableCell></TableRow>}
                {whitelists.map((w) => {
                  const active = new Date(w.expires_at) > new Date();
                  return (
                    <TableRow key={w.id}>
                      <TableCell className="font-mono text-xs">{w.fingerprint}</TableCell>
                      <TableCell>{w.reason}</TableCell>
                      <TableCell><Badge className={active ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30' : 'bg-muted text-muted-foreground border border-border'}>{active ? t('phase7.sybil.active', 'Activa') : '—'}</Badge></TableCell>
                      <TableCell className="text-xs">{new Date(w.expires_at).toLocaleString()}</TableCell>
                      <TableCell>
                        {active && <Button size="sm" variant="outline" className="text-red-600 border-red-500/40" disabled={busy} onClick={() => revoke(w.fingerprint)}><Ban className="h-4 w-4 mr-1" />{t('phase7.common.revoke', 'Revoke')}</Button>}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
          <CardHeader><CardTitle className="text-base">{t('phase7.sybil.echoes', 'Ecos pendientes')}</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-1 max-h-56 overflow-y-auto custom-scrollbar">
              {echoes.length === 0 && <div className="text-xs text-muted-foreground">{t('phase7.common.empty', 'No entries')}</div>}
              {echoes.map((e) => (
                <div key={e.id} className="text-xs flex gap-2 border-b border-border/40 pb-1">
                  <Badge variant="outline">echo #{e.id}</Badge>
                  <span>sponsor {String(e.sponsor_id).slice(0, 8)}… → child {String(e.child_id).slice(0, 8)}…</span>
                  <span className="font-semibold">{e.amount} P</span>
                  <span className="text-muted-foreground">{new Date(e.created_at).toLocaleDateString()}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
        <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
          <CardHeader><CardTitle className="text-base">{t('phase7.sybil.rate_limits', 'Rate-limits Sybil')}</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-1 max-h-56 overflow-y-auto custom-scrollbar">
              {rateLimits.length === 0 && <div className="text-xs text-muted-foreground">{t('phase7.common.empty', 'No entries')}</div>}
              {rateLimits.map((r) => (
                <div key={r.id} className="text-xs flex gap-2 border-b border-border/40 pb-1">
                  <span className="font-mono">{r.fingerprint.slice(0, 24)}</span>
                  <span className="font-semibold">{r.rooted_count} enraizados</span>
                  <span className="text-muted-foreground">{new Date(r.window_start).toLocaleString()}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default Phase7Sybil;
