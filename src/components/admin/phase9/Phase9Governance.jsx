import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import { Vote, Loader2, RefreshCw, Plus, Lock, BarChart3 } from 'lucide-react';
import AdminPanelHint from '@/components/admin/AdminPanelHint';

const EMPTY_FORM = {
  id: null, title: '', description: '', optionsText: 'A favor\nEn contra',
  start: '', end: '', pillar: '', minLevel: '', publish: true,
};

const STATUS_LABEL = { open: 'phase9.gov.open', closed: 'phase9.gov.closed', draft: 'phase9.gov.draft' };

/**
 * FASE 9 — Votaciones y Gobernanza cooperativa (admin).
 * Crea/edita propuestas vía admin_upsert_proposal y cierra con auditoría
 * de resultados vía admin_close_proposal (SECURITY DEFINER + require_admin).
 */
const Phase9Governance = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [proposals, setProposals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [closing, setClosing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [editing, setEditing] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('proposals')
        .select('id, title, description, status, options, vote_config, start_date, end_date, created_at')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      setProposals(data || []);
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setLoading(false);
    }
  }, [toast, t]);

  useEffect(() => {
    fetchData();
    // C4 — sincronización inmediata con la sección Gobernanza del socio
    const ch = supabase.channel('c4_admin_proposals')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'proposals' }, fetchData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'votes' }, fetchData)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [fetchData]);

  const openCreate = () => { setForm(EMPTY_FORM); setEditing(true); };
  const openEdit = (p) => {
    setForm({
      id: p.id, title: p.title || '', description: p.description || '',
      optionsText: Array.isArray(p.options) ? p.options.join('\n') : 'A favor\nEn contra',
      start: p.start_date ? p.start_date.slice(0, 16) : '',
      end: p.end_date ? p.end_date.slice(0, 16) : '',
      pillar: p.vote_config?.pillar || '', minLevel: p.vote_config?.min_level || '',
      publish: p.status !== 'draft',
    });
    setEditing(true);
  };

  const save = async () => {
    if (!form.title.trim()) return;
    const options = form.optionsText.split('\n').map((s) => s.trim()).filter(Boolean);
    if (options.length < 2) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: t('phase9.gov.options_f', 'Opciones (mín. 2)') });
      return;
    }
    setSaving(true);
    try {
      const { error } = await supabase.rpc('admin_upsert_proposal', {
        p_proposal_id: form.id,
        p_title: form.title.trim(),
        p_description: form.description || null,
        p_options: options,
        p_start_date: form.start ? new Date(form.start).toISOString() : null,
        p_end_date: form.end ? new Date(form.end).toISOString() : null,
        p_vote_config: {
          pillar: form.pillar || null,
          min_level: form.minLevel ? Number(form.minLevel) : null,
        },
        p_publish: !!form.publish,
      });
      if (error) throw error;
      toast({ title: t('phase9.common.saved', 'Guardado'), description: form.title });
      setEditing(false);
      await fetchData();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setSaving(false);
    }
  };

  const closeProposal = async (p) => {
    if (!window.confirm(t('phase9.gov.confirm_close', '¿Cerrar la votación y archivar los resultados?'))) return;
    setClosing(p.id);
    try {
      const { data, error } = await supabase.rpc('admin_close_proposal', { p_proposal_id: p.id });
      if (error) throw error;
      toast({ title: t('phase9.gov.closed', 'Cerrada'), description: `${t('phase9.gov.total_votes', 'Votos totales')}: ${data?.total_votes ?? 0}` });
      await fetchData();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setClosing(null);
    }
  };

  const inputCls = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-gold focus:outline-none';
  const labelCls = 'block text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-1';

  return (
    <div className="space-y-4">
      <AdminPanelHint text={t('phase10.hints.governance')} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xl font-bold flex items-center gap-2 text-foreground"><Vote className="text-gold" />{t('phase9.gov.title', 'Votaciones y Gobernanza')}</h3>
          <p className="text-xs text-muted-foreground mt-1">{t('phase9.gov.desc', 'Crea propuestas, publícalas para los socios y cierra con auditoría de resultados.')}</p>
        </div>
        <div className="flex items-center gap-3">
          <Badge variant="outline">{proposals.length} proposals</Badge>
          <Button variant="outline" size="sm" onClick={fetchData}><RefreshCw className="h-4 w-4 mr-2" />{t('phase9.common.refresh', 'Actualizar')}</Button>
          <Button size="sm" onClick={openCreate} className="bg-gradient-gold text-[#063127] font-bold"><Plus className="h-4 w-4 mr-2" />{t('phase9.gov.new', 'Nueva propuesta')}</Button>
        </div>
      </div>

      {editing && (
        <Card className="border-gold/40 bg-card/90 backdrop-blur-sm shadow-glow">
          <CardHeader>
            <CardTitle className="text-base">{form.id ? t('phase9.common.edit', 'Editar') : t('phase9.common.create', 'Crear')} — proposals</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="md:col-span-2">
                <label className={labelCls}>{t('phase9.gov.title_f', 'Título')}</label>
                <input className={inputCls} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
              </div>
              <div className="md:col-span-2">
                <label className={labelCls}>{t('phase9.gov.desc_f', 'Contexto')}</label>
                <textarea className={inputCls} rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </div>
              <div>
                <label className={labelCls}>{t('phase9.gov.options_f', 'Opciones de voto (una por línea, mín. 2)')}</label>
                <textarea className={inputCls} rows={4} value={form.optionsText} onChange={(e) => setForm({ ...form, optionsText: e.target.value })} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>{t('phase9.gov.start_f', 'Inicio')}</label>
                  <input type="datetime-local" className={inputCls} value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} />
                </div>
                <div>
                  <label className={labelCls}>{t('phase9.gov.end_f', 'Cierre')}</label>
                  <input type="datetime-local" className={inputCls} value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} />
                </div>
                <div>
                  <label className={labelCls}>{t('phase9.gov.pillar_f', 'Pilar requerido (A/D/C)')}</label>
                  <select className={inputCls} value={form.pillar} onChange={(e) => setForm({ ...form, pillar: e.target.value })}>
                    <option value="">—</option><option value="A">A</option><option value="D">D</option><option value="C">C</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>{t('phase9.gov.level_f', 'Nivel mínimo')}</label>
                  <input type="number" min="0" className={inputCls} value={form.minLevel} onChange={(e) => setForm({ ...form, minLevel: e.target.value })} />
                </div>
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs font-bold text-foreground">
              <input type="checkbox" checked={form.publish} onChange={(e) => setForm({ ...form, publish: e.target.checked })} />
              {t('phase9.gov.publish', 'Publicar (visible para socios)')}
            </label>
            <div className="flex gap-3">
              <Button onClick={save} disabled={saving} className="bg-gradient-gold text-[#063127] font-bold">
                {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}{t('phase9.common.save', 'Guardar')}
              </Button>
              <Button variant="outline" onClick={() => setEditing(false)}>{t('phase9.common.cancel', 'Cancelar')}</Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
        <CardContent className="pt-4">
          {loading ? <div className="flex justify-center p-8"><Loader2 className="animate-spin text-gold" /></div> : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('phase9.gov.title_f', 'Título')}</TableHead>
                    <TableHead>{t('phase9.gov.results', 'Resultados')}</TableHead>
                    <TableHead>{t('phase9.gov.end_f', 'Cierre')}</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {proposals.length === 0 && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">{t('phase9.gov.empty', 'Sin propuestas')}</TableCell></TableRow>}
                  {proposals.map((p) => {
                    const results = p.vote_config?.results;
                    return (
                      <TableRow key={p.id}>
                        <TableCell className="font-medium text-sm max-w-[260px]">
                          <div className="truncate">{p.title}</div>
                          <div className="text-[10px] text-muted-foreground">{Array.isArray(p.options) ? p.options.length : 0} opciones</div>
                        </TableCell>
                        <TableCell className="text-xs">
                          {results ? (
                            <span className="inline-flex items-center gap-1"><BarChart3 size={12} className="text-gold" />
                              {t('phase9.gov.total_votes', 'Votos totales')}: {p.vote_config?.total_votes ?? 0} · {Object.entries(results).map(([k, v]) => `${k}: ${v}`).join(' · ')}
                            </span>
                          ) : '—'}
                        </TableCell>
                        <TableCell className="text-xs tabular-nums">{p.end_date ? new Date(p.end_date).toLocaleString() : '—'}</TableCell>
                        <TableCell>
                          <Badge className={p.status === 'open' ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30' : p.status === 'closed' ? 'bg-muted text-muted-foreground border border-border' : 'bg-amber-500/15 text-amber-600 border border-amber-500/30'}>
                            {t(STATUS_LABEL[p.status] || 'phase9.gov.draft', p.status)}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex gap-1">
                            <Button variant="ghost" size="sm" onClick={() => openEdit(p)} title={t('phase9.common.edit', 'Editar')}>✎</Button>
                            {p.status === 'open' && (
                              <Button variant="ghost" size="sm" disabled={closing === p.id} onClick={() => closeProposal(p)} title={t('phase9.gov.close', 'Cerrar votación')}>
                                {closing === p.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock size={14} />}
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default Phase9Governance;
