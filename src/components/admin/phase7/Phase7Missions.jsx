import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import { Sprout, Loader2, RefreshCw } from 'lucide-react';

const Phase7Missions = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [missions, setMissions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [toggling, setToggling] = useState(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('genesis_missions')
        .select('id, title, mission_code, wave_number, is_active, status, xp_rewards, buy_in_points, impact_credit_reward')
        .order('wave_number', { ascending: true, nullsFirst: false })
        .order('sort_order', { ascending: true })
        .limit(100);
      if (error) throw error;
      setMissions(data || []);
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase7.common.error', 'Error'), description: e.message });
    } finally {
      setLoading(false);
    }
  }, [toast, t]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const toggle = async (m) => {
    setToggling(m.id);
    try {
      const { error } = await supabase
        .from('genesis_missions')
        .update({ is_active: !m.is_active, status: m.is_active ? 'inactive' : 'active', updated_at: new Date().toISOString() })
        .eq('id', m.id);
      if (error) throw error;
      toast({ title: t('phase7.common.success', 'Done'), description: `${m.mission_code || m.title}: ${!m.is_active ? 'ON' : 'OFF'}` });
      await fetchData();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase7.common.error', 'Error'), description: e.message });
    } finally {
      setToggling(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-xl font-bold flex items-center gap-2 text-foreground"><Sprout className="text-gold" />{t('phase7.missions.title', 'Gestor de Misiones')}</h3>
        <div className="flex items-center gap-3">
          <Badge variant="outline">{t('phase7.missions.total', 'Misiones en total')}: {missions.length}</Badge>
          <Button variant="outline" size="sm" onClick={fetchData}><RefreshCw className="h-4 w-4 mr-2" />{t('phase7.common.refresh', 'Refresh')}</Button>
        </div>
      </div>
      <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
        <CardHeader>
          <CardTitle className="text-base">genesis_missions</CardTitle>
          <CardDescription>{t('phase7.missions.toggle', 'activar/desactivar')} is_active</CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? <div className="flex justify-center p-8"><Loader2 className="animate-spin text-gold" /></div> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Code</TableHead>
                  <TableHead>{t('phase7.cocreation.idea', 'Título')}</TableHead>
                  <TableHead>{t('phase7.missions.wave', 'Ola')}</TableHead>
                  <TableHead>Recompensa</TableHead>
                  <TableHead>XP</TableHead>
                  <TableHead>{t('phase7.missions.active', 'activa')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {missions.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">{t('phase7.common.empty', 'No entries')}</TableCell></TableRow>}
                {missions.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell className="font-mono text-xs">{m.mission_code || m.id.slice(0, 8)}</TableCell>
                    <TableCell className="font-medium text-sm">{m.title}</TableCell>
                    <TableCell><Badge variant="outline">W{m.wave_number ?? '—'}</Badge></TableCell>
                    <TableCell className="text-xs">{m.impact_credit_reward ?? 0} IC · buy-in {m.buy_in_points ?? 0} P</TableCell>
                    <TableCell className="text-xs font-mono">{JSON.stringify(m.xp_rewards || {})}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Switch checked={!!m.is_active} disabled={toggling === m.id} onCheckedChange={() => toggle(m)} />
                        {toggling === m.id && <Loader2 className="h-3 w-3 animate-spin text-gold" />}
                        <Badge className={m.is_active ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30' : 'bg-muted text-muted-foreground border border-border'}>
                          {m.is_active ? t('phase7.missions.active', 'activa') : t('phase7.missions.inactive', 'inactiva')}
                        </Badge>
                      </div>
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

export default Phase7Missions;
