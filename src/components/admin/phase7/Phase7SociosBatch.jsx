import React, { useState, useEffect, useCallback } from 'react';
import { motion } from 'framer-motion';
import { supabase } from '@/lib/customSupabaseClient';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import { ScrollText, Download, CheckSquare, Loader2, RefreshCw } from 'lucide-react';
import { QUARTER_CLOSE_DATES, normalizeQuarterLabel } from '@/utils/phase7AdminAndCrons';
import AdminPanelHint from '@/components/admin/AdminPanelHint';

const Phase7SociosBatch = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [profiles, setProfiles] = useState({});
  const [verifs, setVerifs] = useState({});
  const [quarter, setQuarter] = useState(QUARTER_CLOSE_DATES[QUARTER_CLOSE_DATES.length - 1]);
  const [loading, setLoading] = useState(true);
  const [approving, setApproving] = useState(false);
  const [lastApproval, setLastApproval] = useState(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const q = normalizeQuarterLabel(quarter) || `${new Date().getFullYear()}-Q4`;
      const { data, error } = await supabase
        .from('quarterly_share_claims')
        .select('*')
        .eq('quarter', q)
        .order('created_at', { ascending: true });
      if (error) throw error;
      setRows(data || []);
      const userIds = [...new Set((data || []).map((r) => r.user_id))];
      if (userIds.length > 0) {
        const { data: profs, error: pErr } = await supabase.from('profiles').select('id, name, email, identity_dedup_hash').in('id', userIds);
        if (pErr) throw pErr;
        setProfiles(Object.fromEntries((profs || []).map((p) => [p.id, p])));
        const { data: mvs, error: mErr } = await supabase
          .from('member_verifications')
          .select('user_id, first_name, last_name, street, zip, city, birth_date, identity_hash')
          .in('user_id', userIds);
        if (mErr) throw mErr;
        setVerifs(Object.fromEntries((mvs || []).map((m) => [m.user_id, m])));
      } else {
        setProfiles({}); setVerifs({});
      }
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase7.common.error', 'Error'), description: e.message });
    } finally {
      setLoading(false);
    }
  }, [quarter, toast, t]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const exportCsv = () => {
    const header = ['claim_id', 'user_id', 'legal_name', 'street', 'zip', 'city', 'birth_date', 'identity_dedup_hash', 'dm2', 'quarter', 'status', 'skr04_account'];
    const lines = [header.join(';')];
    for (const r of rows) {
      const p = profiles[r.user_id] || {};
      const mv = verifs[r.user_id] || {};
      const legal = [mv.first_name, mv.last_name].filter(Boolean).join(' ') || p.name || '';
      lines.push([r.id, r.user_id, legal, mv.street || '', mv.zip || '', mv.city || '', mv.birth_date || '', p.identity_dedup_hash || mv.identity_hash || '', r.dm2_claimed, r.quarter, r.status, r.skr04_account].map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';'));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `socio_book_${normalizeQuarterLabel(quarter) || quarter}_${new Date().toISOString().slice(0, 10)}_30GenG.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const approveBatch = async () => {
    if (!window.confirm(`${t('phase7.socios.approve_batch', 'Approve quarter')} ${quarter}?`)) return;
    setApproving(true);
    try {
      const { data, error } = await supabase.rpc('admin_approve_quarterly_batch', { p_quarter_label: quarter });
      if (error) throw error;
      setLastApproval(data);
      toast({ title: t('phase7.common.success', 'Done'), description: `${data?.claims ?? 0} claims · ${data?.dm2_total ?? 0} dm² · ${data?.skr04_move ?? '3510->2900'}` });
      await fetchData();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase7.common.error', 'Error'), description: e.message });
    } finally {
      setApproving(false);
    }
  };

  const pending = rows.filter((r) => r.status === 'RESERVED_QUARTERLY');

  return (
    <div className="space-y-4">
      <AdminPanelHint text={t('phase10.hints.socios')} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-xl font-bold flex items-center gap-2 text-foreground"><ScrollText className="text-gold" />{t('phase7.socios.title', 'Members\' Book § 30 GenG')}</h3>
        <div className="flex items-center gap-2">
          <div className="flex gap-1">
            {QUARTER_CLOSE_DATES.map((q) => (
              <Button key={q} size="sm" variant={quarter === q ? 'default' : 'outline'} className={quarter === q ? 'bg-gradient-gold text-[#063127] font-bold' : ''} onClick={() => setQuarter(q)}>{q}</Button>
            ))}
          </div>
          <Button variant="outline" size="sm" onClick={fetchData}><RefreshCw className="h-4 w-4 mr-2" />{t('phase7.common.refresh', 'Refresh')}</Button>
          <Button variant="outline" size="sm" onClick={exportCsv} disabled={rows.length === 0}><Download className="h-4 w-4 mr-2" />{t('phase7.common.export_csv', 'Export CSV § 30 GenG')}</Button>
          <Button size="sm" onClick={approveBatch} disabled={approving || pending.length === 0} className="bg-gradient-gold text-[#063127] font-bold">
            {approving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <CheckSquare className="h-4 w-4 mr-2" />}
            {t('phase7.socios.approve_batch', 'Approve quarter (3510 → 2900)')}
          </Button>
        </div>
      </div>

      {lastApproval && (
        <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm">
          <b>{lastApproval.batch_no}</b> · {lastApproval.claims} claims · {lastApproval.dm2_total} dm² · {lastApproval.skr04_move}
        </motion.div>
      )}

      <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
        <CardHeader>
          <CardTitle className="text-base">{t('phase7.socios.quarter', 'Quarter')} {normalizeQuarterLabel(quarter)}</CardTitle>
          <CardDescription>{pending.length} RESERVED_QUARTERLY (3510) · {rows.length - pending.length} APPROVED_30GENG (2900)</CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex justify-center p-8"><Loader2 className="animate-spin text-gold" /></div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('phase7.socios.legal_name', 'Legal name')}</TableHead>
                  <TableHead>{t('phase7.socios.identity_hash', 'Identity hash')}</TableHead>
                  <TableHead>{t('phase7.socios.dm2', 'dm²')}</TableHead>
                  <TableHead>SKR 04</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>created</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">{t('phase7.common.empty', 'No entries')}</TableCell></TableRow>}
                {rows.map((r) => {
                  const p = profiles[r.user_id] || {};
                  const mv = verifs[r.user_id] || {};
                  const legal = [mv.first_name, mv.last_name].filter(Boolean).join(' ') || p.name || r.user_id;
                  return (
                    <TableRow key={r.id}>
                      <TableCell className="font-medium">{legal}</TableCell>
                      <TableCell className="font-mono text-xs">{(p.identity_dedup_hash || mv.identity_hash || '').slice(0, 16)}…</TableCell>
                      <TableCell>{r.dm2_claimed}</TableCell>
                      <TableCell><Badge variant="outline">{r.skr04_account}</Badge></TableCell>
                      <TableCell>
                        <Badge className={r.status === 'APPROVED_30GENG' ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30' : 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30'}>
                          {r.status === 'APPROVED_30GENG' ? t('phase7.socios.status_approved', 'APPROVED_30GENG') : t('phase7.socios.status_reserved', 'RESERVED_QUARTERLY')}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{new Date(r.created_at).toLocaleString()}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default Phase7SociosBatch;
