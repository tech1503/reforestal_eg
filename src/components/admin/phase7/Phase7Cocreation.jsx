import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import { Lightbulb, Loader2, RefreshCw, Award } from 'lucide-react';
import { COCREATION_BONUS_MIN, COCREATION_BONUS_MAX, cocreationBonusValid } from '@/utils/phase7AdminAndCrons';
import { formatCocreationResponse } from '@/utils/cocreationReadable';
import AdminPanelHint from '@/components/admin/AdminPanelHint';

const Phase7Cocreation = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [missions, setMissions] = useState({});
  const [loading, setLoading] = useState(true);
  const [awarding, setAwarding] = useState(null);
  const [pointsById, setPointsById] = useState({});
  const [noteById, setNoteById] = useState({});

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('user_quest_responses')
        .select('id, user_id, mission_id, response_data, innovation_awarded, admin_feedback, created_at, profiles:user_id(referral_code, name, email)')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      setRows(data || []);
      const mIds = [...new Set((data || []).map((r) => r.mission_id).filter(Boolean))];
      if (mIds.length > 0) {
        const { data: ms, error: mErr } = await supabase.from('genesis_missions').select('id, title, mission_code, wave_number, steps').in('id', mIds);
        if (mErr) throw mErr;
        setMissions(Object.fromEntries((ms || []).map((m) => [m.id, m])));
      }
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase7.common.error', 'Error'), description: e.message });
    } finally {
      setLoading(false);
    }
  }, [toast, t]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const award = async (row) => {
    const pts = Number(pointsById[row.id] ?? COCREATION_BONUS_MIN);
    if (!cocreationBonusValid(pts)) {
      toast({ variant: 'destructive', title: t('phase7.common.error', 'Error'), description: `50–100 P` });
      return;
    }
    if (!window.confirm(`${t('phase7.cocreation.award', 'Award')} ${pts} P + 50 P myzel + 50 XP C?`)) return;
    setAwarding(row.id);
    try {
      const { data, error } = await supabase.rpc('admin_award_cocreation_bonus', {
        p_response_id: row.id,
        p_bonus_points: pts,
        p_admin_note: noteById[row.id] || '',
      });
      if (error) throw error;
      toast({ title: t('phase7.common.success', 'Done'), description: JSON.stringify(data) });
      await fetchData();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase7.common.error', 'Error'), description: e.message });
    } finally {
      setAwarding(null);
    }
  };

  // ADMIN-SYNC 2 — nunca JSON crudo: texto libre primero + píldoras compactas
  const ideaParts = (r) => formatCocreationResponse(r.response_data, missions[r.mission_id]?.steps);
  const nickOf = (r) => {
    const p = r.profiles;
    return p ? `@${p.referral_code || p.name || (p.email || '').split('@')[0] || '—'}` : '—';
  };

  return (
    <div className="space-y-4">
      <AdminPanelHint text={t('phase10.hints.cocreation')} />
      <div className="flex items-center justify-between">
        <h3 className="text-xl font-bold flex items-center gap-2 text-foreground"><Lightbulb className="text-gold" />{t('phase7.cocreation.title', 'Co-Creación')}</h3>
        <Button variant="outline" size="sm" onClick={fetchData}><RefreshCw className="h-4 w-4 mr-2" />{t('phase7.common.refresh', 'Refresh')}</Button>
      </div>
      <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
        <CardHeader>
          <CardTitle className="text-base">{t('phase7.cocreation.title', 'Co-Creación e Innovación Aplicada')}</CardTitle>
          <CardDescription>{t('phase7.cocreation.points', 'Points (50–100 P)')} · +50 P pulso micelial · +50 XP C</CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex justify-center p-8"><Loader2 className="animate-spin text-gold" /></div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('phase7.cocreation.socio', 'Socio')}</TableHead>
                  <TableHead>{t('phase7.cocreation.idea', 'Idea / Respuestas')}</TableHead>
                  <TableHead>Misión</TableHead>
                  <TableHead>{t('phase7.cocreation.points', 'Points')}</TableHead>
                  <TableHead>{t('phase7.cocreation.note', 'Note')}</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">{t('phase7.common.empty', 'No entries')}</TableCell></TableRow>}
                {rows.map((r) => {
                  const parts = ideaParts(r);
                  const fullText = [...parts.texts, ...(parts.pills.length ? [parts.pills.join(' · ')] : [])].join('\n');
                  return (
                  <TableRow key={r.id}>
                    <TableCell className="font-mono text-xs whitespace-nowrap">{nickOf(r)}</TableCell>
                    <TableCell className="max-w-sm">
                      {parts.texts.map((tx, i) => (
                        <p key={i} className="text-xs text-foreground whitespace-pre-wrap break-words" title={tx}>{tx}</p>
                      ))}
                      {parts.pills.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {parts.pills.map((p, i) => (
                            <span key={i} className="text-[10px] px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground border border-border">{p}</span>
                          ))}
                        </div>
                      )}
                      {!parts.texts.length && !parts.pills.length && <span className="text-xs text-muted-foreground">—</span>}
                      <span className="sr-only">{fullText}</span>
                    </TableCell>
                    <TableCell className="text-xs">{missions[r.mission_id]?.title || missions[r.mission_id]?.mission_code || r.mission_id?.slice(0, 8)}</TableCell>
                    <TableCell>
                      <Input
                        type="number" min={COCREATION_BONUS_MIN} max={COCREATION_BONUS_MAX}
                        className="w-20 h-8"
                        value={pointsById[r.id] ?? COCREATION_BONUS_MIN}
                        onChange={(e) => setPointsById((s) => ({ ...s, [r.id]: e.target.value }))}
                      />
                    </TableCell>
                    <TableCell>
                      <Input className="w-40 h-8" placeholder={t('phase7.cocreation.note', 'Nota admin')} value={noteById[r.id] || ''} onChange={(e) => setNoteById((s) => ({ ...s, [r.id]: e.target.value }))} />
                    </TableCell>
                    <TableCell>
                      {r.innovation_awarded ? (
                        <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">{t('phase7.cocreation.awarded', 'premiada')}</Badge>
                      ) : (
                        <Button size="sm" onClick={() => award(r)} disabled={awarding === r.id} className="bg-gradient-gold text-[#063127] font-bold">
                          {awarding === r.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Award className="h-4 w-4 mr-1" />}
                          {t('phase7.cocreation.award', 'Premiar')}
                        </Button>
                      )}
                    </TableCell>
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

export default Phase7Cocreation;
