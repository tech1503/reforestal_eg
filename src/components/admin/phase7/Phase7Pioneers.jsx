import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import { Trophy, Loader2, RefreshCw, Check, X } from 'lucide-react';
import AdminPanelHint from '@/components/admin/AdminPanelHint';

const Phase7Pioneers = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(null);
  const [monthsById, setMonthsById] = useState({});
  const [noteById, setNoteById] = useState({});

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('pioneer_legacy_claims')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      setRows(data || []);
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase7.common.error', 'Error'), description: e.message });
    } finally {
      setLoading(false);
    }
  }, [toast, t]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const resolve = async (row, decision) => {
    const months = decision === 'APPROVED' ? Number(monthsById[row.id] ?? 12) : 0;
    if (decision === 'APPROVED' && (!Number.isInteger(months) || months < 0 || months > 36)) {
      toast({ variant: 'destructive', title: t('phase7.common.error', 'Error'), description: '0–36 meses' });
      return;
    }
    if (!window.confirm(`${t(`phase7.common.${decision === 'APPROVED' ? 'approve' : 'reject'}`, decision)} claim ${row.id.slice(0, 8)}?`)) return;
    setBusy(row.id + decision);
    try {
      const { data, error } = await supabase.rpc('admin_resolve_pioneer_claim', {
        p_claim_id: row.id,
        p_decision: decision,
        p_granted_months: months,
        p_admin_note: noteById[row.id] || '',
      });
      if (error) throw error;
      toast({ title: t('phase7.common.success', 'Done'), description: JSON.stringify(data) });
      await fetchData();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase7.common.error', 'Error'), description: e.message });
    } finally {
      setBusy(null);
    }
  };

  const statusBadge = (s) =>
    s === 'APPROVED'
      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
      : s === 'REJECTED'
        ? 'bg-red-500/15 text-red-600 dark:text-red-400 border border-red-500/30'
        : 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30';

  return (
    <div className="space-y-4">
      <AdminPanelHint text={t('phase10.hints.pioneers')} />
      <div className="flex items-center justify-between">
        <h3 className="text-xl font-bold flex items-center gap-2 text-foreground"><Trophy className="text-gold" />{t('phase7.pioneers.title', 'Pioneros históricos')}</h3>
        <Button variant="outline" size="sm" onClick={fetchData}><RefreshCw className="h-4 w-4 mr-2" />{t('phase7.common.refresh', 'Refresh')}</Button>
      </div>
      <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
        <CardHeader>
          <CardTitle className="text-base">{t('phase7.pioneers.card_title', 'pioneer_legacy_claims')}</CardTitle>
          <CardDescription>pioneer_legacy_claims</CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex justify-center p-8"><Loader2 className="animate-spin text-gold" /></div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('phase7.pioneers.platform', 'Plataforma')}</TableHead>
                  <TableHead>Legacy-Email</TableHead>
                  <TableHead>{t('phase7.pioneers.amount', 'Importe')}</TableHead>
                  <TableHead>{t('phase7.pioneers.months', 'Meses')}</TableHead>
                  <TableHead>{t('phase7.pioneers.note', 'Nota')}</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">{t('phase7.common.empty', 'No entries')}</TableCell></TableRow>}
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell><Badge variant="outline">{r.platform}</Badge></TableCell>
                    <TableCell className="text-xs">{r.legacy_email || '—'}</TableCell>
                    <TableCell>{r.legacy_amount ?? '—'}</TableCell>
                    <TableCell>
                      {r.status === 'PENDING' ? (
                        <Input type="number" min={0} max={36} className="w-20 h-8" value={monthsById[r.id] ?? 12} onChange={(e) => setMonthsById((s) => ({ ...s, [r.id]: e.target.value }))} />
                      ) : '—'}
                    </TableCell>
                    <TableCell>
                      {r.status === 'PENDING' ? (
                        <Input className="w-36 h-8" value={noteById[r.id] || ''} onChange={(e) => setNoteById((s) => ({ ...s, [r.id]: e.target.value }))} />
                      ) : (r.notes || '').slice(0, 40)}
                    </TableCell>
                    <TableCell><Badge className={statusBadge(r.status)}>{r.status}</Badge></TableCell>
                    <TableCell>
                      {r.status === 'PENDING' && (
                        <div className="flex gap-1">
                          <Button size="sm" variant="outline" className="text-emerald-600 border-emerald-500/40" disabled={busy !== null} onClick={() => resolve(r, 'APPROVED')}>
                            {busy === r.id + 'APPROVED' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                          </Button>
                          <Button size="sm" variant="outline" className="text-red-600 border-red-500/40" disabled={busy !== null} onClick={() => resolve(r, 'REJECTED')}>
                            {busy === r.id + 'REJECTED' ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
                          </Button>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default Phase7Pioneers;
