import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import { Sprout, Loader2, RefreshCw, Plus, Trash2, ListChecks } from 'lucide-react';
import AdminPanelHint from '@/components/admin/AdminPanelHint';

/**
 * FASE 9 — Gestión de Misiones/Quests/Gamificación (admin).
 * Editor visual completo sobre genesis_missions + genesis_mission_translations
 * vía RPCs admin_upsert_mission / admin_toggle_mission (SECURITY DEFINER).
 * Constructor de los 4 bloques: Opción múltiple, Sliders 100%, Barómetro 1–5★,
 * Pregunta abierta. Bono de Co-Creación (+50…+100 P) se otorga en el tab Co-Creación.
 */

const BLOCK_TYPES = ['multiple_choice', 'percent_regulator', 'star_barometer', 'free_text'];
const BLOCK_LABEL = {
  multiple_choice: 'phase9.missions.block_multiple',
  percent_regulator: 'phase9.missions.block_sliders',
  star_barometer: 'phase9.missions.block_stars',
  free_text: 'phase9.missions.block_open',
};
const LANGS = ['de', 'es', 'en', 'fr'];

const EMPTY_BLOCK = { ui_type: 'multiple_choice', question: '', optionsText: '', polesText: '', min_chars: 15, is_required: true };
const EMPTY_FORM = {
  id: null, mission_code: '', title: '', description: '', subtitle: '',
  wave_number: 2, category: 'A', impact_credit_reward: 15,
  xp_a: 0, xp_d: 0, xp_c: 0, buy_in_points: 0, sort_order: 0, is_active: true,
  blocks: [], translations: {},
};

const Phase7Missions = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [missions, setMissions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('genesis_missions')
        .select('id, title, subtitle, description, mission_code, wave_number, category, is_active, status, xp_rewards, buy_in_points, impact_credit_reward, steps, sort_order')
        .order('wave_number', { ascending: true, nullsFirst: false })
        .order('sort_order', { ascending: true })
        .limit(100);
      if (error) throw error;
      setMissions(data || []);
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setLoading(false);
    }
  }, [toast, t]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const toggle = async (m) => {
    setToggling(m.id);
    try {
      const { error } = await supabase.rpc('admin_toggle_mission', { p_mission_id: m.id, p_is_active: !m.is_active });
      if (error) throw error;
      toast({ title: t('phase9.common.success', 'OK'), description: `${m.mission_code || m.title}: ${!m.is_active ? 'ON' : 'OFF'}` });
      await fetchData();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setToggling(null);
    }
  };

  const openCreate = () => { setForm(EMPTY_FORM); setEditing(true); };
  const openEdit = (m) => {
    const steps = Array.isArray(m.steps) ? m.steps : [];
    setForm({
      id: m.id,
      mission_code: m.mission_code || '',
      title: m.title || '',
      description: m.description || '',
      subtitle: m.subtitle || '',
      wave_number: m.wave_number ?? 2,
      category: m.category || 'A',
      impact_credit_reward: m.impact_credit_reward ?? 0,
      xp_a: m.xp_rewards?.environment ?? m.xp_rewards?.A ?? 0,
      xp_d: m.xp_rewards?.data ?? m.xp_rewards?.D ?? 0,
      xp_c: m.xp_rewards?.community ?? m.xp_rewards?.C ?? 0,
      buy_in_points: m.buy_in_points ?? 0,
      sort_order: m.sort_order ?? 0,
      is_active: !!m.is_active,
      blocks: steps.map((s) => ({
        ui_type: s.ui_type || 'free_text',
        question: s.question || s.title || '',
        optionsText: Array.isArray(s.options) ? s.options.join('\n') : '',
        polesText: Array.isArray(s.poles) ? s.poles.map((p) => (typeof p === 'string' ? p : p.pole)).join('\n') : '',
        min_chars: s.min_chars ?? 15,
        is_required: s.is_required !== false,
      })),
      translations: {},
    });
    setEditing(true);
  };

  const setBlock = (i, patch) => {
    setForm((f) => ({ ...f, blocks: f.blocks.map((b, j) => (j === i ? { ...b, ...patch } : b)) }));
  };
  const addBlock = (uiType) => setForm((f) => ({ ...f, blocks: [...f.blocks, { ...EMPTY_BLOCK, ui_type: uiType }] }));
  const removeBlock = (i) => setForm((f) => ({ ...f, blocks: f.blocks.filter((_, j) => j !== i) }));

  const buildSteps = () => form.blocks.map((b) => {
    const step = { ui_type: b.ui_type, question: b.question, is_required: !!b.is_required };
    if (b.ui_type === 'multiple_choice') step.options = b.optionsText.split('\n').map((s) => s.trim()).filter(Boolean);
    if (b.ui_type === 'percent_regulator') step.poles = b.polesText.split('\n').map((s) => s.trim()).filter(Boolean).map((pole) => ({ pole }));
    if (b.ui_type === 'star_barometer') step.scale = 5;
    if (b.ui_type === 'free_text') step.min_chars = Number(b.min_chars) || 15;
    return step;
  });

  const save = async () => {
    if (!form.title.trim()) return;
    setSaving(true);
    try {
      const translations = {};
      for (const lang of LANGS) {
        const tr = form.translations[lang];
        if (tr && (tr.title || tr.description)) {
          translations[lang] = { title: tr.title || null, description: tr.description || null };
        }
      }
      const { error } = await supabase.rpc('admin_upsert_mission', {
        p_mission_id: form.id,
        p_mission_code: form.mission_code?.trim() || null,
        p_title: form.title.trim(),
        p_description: form.description || null,
        p_subtitle: form.subtitle || null,
        p_wave_number: Number(form.wave_number) || 1,
        p_category: form.category,
        p_impact_credit_reward: Number(form.impact_credit_reward) || 0,
        p_xp_rewards: {
          environment: Number(form.xp_a) || 0,
          data: Number(form.xp_d) || 0,
          community: Number(form.xp_c) || 0,
        },
        p_buy_in_points: Number(form.buy_in_points) || 0,
        p_steps: buildSteps(),
        p_is_active: !!form.is_active,
        p_sort_order: Number(form.sort_order) || 0,
        p_translations: translations,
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

  const inputCls = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-gold focus:outline-none';
  const labelCls = 'block text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-1';

  return (
    <div className="space-y-4">
      <AdminPanelHint text={t('phase10.hints.missions')} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xl font-bold flex items-center gap-2 text-foreground"><Sprout className="text-gold" />{t('phase9.missions.title', 'Editor de Misiones y Quests')}</h3>
          <p className="text-xs text-muted-foreground mt-1">{t('phase9.missions.desc', 'Misiones reales que se publican al instante en la sección Misiones de los socios.')}</p>
        </div>
        <div className="flex items-center gap-3">
          <Badge variant="outline">{t('phase9.missions.list', 'Misiones existentes')}: {missions.length}</Badge>
          <Button variant="outline" size="sm" onClick={fetchData}><RefreshCw className="h-4 w-4 mr-2" />{t('phase9.common.refresh', 'Actualizar')}</Button>
          <Button size="sm" onClick={openCreate} className="bg-gradient-gold text-[#063127] font-bold"><Plus className="h-4 w-4 mr-2" />{t('phase9.missions.new', 'Nueva misión')}</Button>
        </div>
      </div>

      {editing && (
        <Card className="border-gold/40 bg-card/90 backdrop-blur-sm shadow-glow">
          <CardHeader>
            <CardTitle className="text-base">genesis_missions + genesis_mission_translations</CardTitle>
            <CardDescription>{t('phase9.missions.bonus_hint', 'El bono de Co-Creación (+50 a +100 P) se otorga desde la pestaña Co-Creación.')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className={labelCls}>{t('phase9.missions.code', 'Código (ej. W2_M1)')}</label>
                <input className={inputCls} value={form.mission_code} onChange={(e) => setForm({ ...form, mission_code: e.target.value })} placeholder="W2_M1" />
              </div>
              <div className="md:col-span-2">
                <label className={labelCls}>{t('phase9.missions.title_f', 'Título')}</label>
                <input className={inputCls} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
              </div>
              <div className="md:col-span-3">
                <label className={labelCls}>{t('phase9.missions.desc_f', 'Descripción')}</label>
                <textarea className={inputCls} rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </div>
              <div className="md:col-span-3">
                <label className={labelCls}>{t('phase9.missions.subtitle_f', 'Subtítulo')}</label>
                <input className={inputCls} value={form.subtitle} onChange={(e) => setForm({ ...form, subtitle: e.target.value })} />
              </div>
              <div>
                <label className={labelCls}>{t('phase9.missions.wave', 'Ola (1–4)')}</label>
                <select className={inputCls} value={form.wave_number} onChange={(e) => setForm({ ...form, wave_number: Number(e.target.value) })}>
                  {[1, 2, 3, 4].map((w) => <option key={w} value={w}>{w}</option>)}
                </select>
              </div>
              <div>
                <label className={labelCls}>{t('phase9.missions.category', 'Pilar (A/D/C)')}</label>
                <select className={inputCls} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                  <option value="A">A</option><option value="D">D</option><option value="C">C</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>{t('phase9.missions.reward', 'Recompensa en Puntos')}</label>
                <input type="number" min="0" className={inputCls} value={form.impact_credit_reward} onChange={(e) => setForm({ ...form, impact_credit_reward: e.target.value })} />
              </div>
              <div>
                <label className={labelCls}>{t('phase9.missions.xp_a', 'XP A')}</label>
                <input type="number" min="0" className={inputCls} value={form.xp_a} onChange={(e) => setForm({ ...form, xp_a: e.target.value })} />
              </div>
              <div>
                <label className={labelCls}>{t('phase9.missions.xp_d', 'XP D')}</label>
                <input type="number" min="0" className={inputCls} value={form.xp_d} onChange={(e) => setForm({ ...form, xp_d: e.target.value })} />
              </div>
              <div>
                <label className={labelCls}>{t('phase9.missions.xp_c', 'XP C')}</label>
                <input type="number" min="0" className={inputCls} value={form.xp_c} onChange={(e) => setForm({ ...form, xp_c: e.target.value })} />
              </div>
              <div>
                <label className={labelCls}>{t('phase9.missions.buyin', 'Buy-In en Puntos')}</label>
                <input type="number" min="0" className={inputCls} value={form.buy_in_points} onChange={(e) => setForm({ ...form, buy_in_points: e.target.value })} />
              </div>
              <div>
                <label className={labelCls}>{t('phase9.missions.sort', 'Orden')}</label>
                <input type="number" className={inputCls} value={form.sort_order} onChange={(e) => setForm({ ...form, sort_order: e.target.value })} />
              </div>
              <div className="flex items-end pb-2">
                <label className="flex items-center gap-2 text-xs font-bold text-foreground">
                  <Switch checked={form.is_active} onCheckedChange={(v) => setForm({ ...form, is_active: !!v })} />
                  {t('phase9.missions.active', 'Activa')}
                </label>
              </div>
            </div>

            {/* Constructor de bloques (4 tipos) */}
            <div className="rounded-xl border border-border p-4 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <p className="text-xs font-black uppercase tracking-wider text-muted-foreground flex items-center gap-2"><ListChecks size={14} /> {t('phase9.missions.blocks', 'Bloques de la misión')}</p>
                <div className="flex flex-wrap gap-2">
                  {BLOCK_TYPES.map((bt) => (
                    <Button key={bt} type="button" variant="outline" size="sm" onClick={() => addBlock(bt)}>
                      + {t(BLOCK_LABEL[bt], bt)}
                    </Button>
                  ))}
                </div>
              </div>
              {form.blocks.length === 0 && <p className="text-xs text-muted-foreground">{t('phase9.common.empty', 'Sin entradas')}</p>}
              {form.blocks.map((b, i) => (
                <div key={i} className="rounded-lg border border-border/70 bg-background/60 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="outline" className="text-[10px]">{t(BLOCK_LABEL[b.ui_type], b.ui_type)}</Badge>
                    <div className="flex items-center gap-3">
                      <label className="flex items-center gap-1.5 text-[11px] font-bold text-foreground">
                        <input type="checkbox" checked={b.is_required} onChange={(e) => setBlock(i, { is_required: e.target.checked })} />
                        {t('phase9.missions.required', 'Obligatorio')}
                      </label>
                      <Button type="button" variant="ghost" size="sm" onClick={() => removeBlock(i)}><Trash2 size={14} className="text-destructive" /></Button>
                    </div>
                  </div>
                  <input className={inputCls} placeholder={t('phase9.missions.question', 'Pregunta')} value={b.question} onChange={(e) => setBlock(i, { question: e.target.value })} />
                  {b.ui_type === 'multiple_choice' && (
                    <textarea className={inputCls} rows={3} placeholder={t('phase9.missions.options', 'Opciones (una por línea)')} value={b.optionsText} onChange={(e) => setBlock(i, { optionsText: e.target.value })} />
                  )}
                  {b.ui_type === 'percent_regulator' && (
                    <textarea className={inputCls} rows={3} placeholder={t('phase9.missions.poles', 'Ejes del slider (uno por línea) — deben sumar 100%')} value={b.polesText} onChange={(e) => setBlock(i, { polesText: e.target.value })} />
                  )}
                  {b.ui_type === 'free_text' && (
                    <div className="flex items-center gap-2">
                      <label className="text-[11px] font-bold text-muted-foreground">{t('phase9.missions.min_chars', 'Mín. caracteres')}</label>
                      <input type="number" min="1" className={`${inputCls} max-w-[90px]`} value={b.min_chars} onChange={(e) => setBlock(i, { min_chars: e.target.value })} />
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Traducciones */}
            <details className="rounded-xl border border-border p-4">
              <summary className="text-xs font-black uppercase tracking-wider text-muted-foreground cursor-pointer">{t('phase9.missions.translations', 'Traducciones (vacío = texto base)')}</summary>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
                {LANGS.map((lang) => (
                  <div key={lang} className="space-y-2 rounded-lg border border-border/60 p-3">
                    <p className="text-[11px] font-black uppercase">{lang}</p>
                    <input className={inputCls} placeholder={t('phase9.missions.title_f', 'Título')} value={form.translations[lang]?.title || ''} onChange={(e) => setForm({ ...form, translations: { ...form.translations, [lang]: { ...(form.translations[lang] || {}), title: e.target.value } } })} />
                    <textarea className={inputCls} rows={2} placeholder={t('phase9.missions.desc_f', 'Descripción')} value={form.translations[lang]?.description || ''} onChange={(e) => setForm({ ...form, translations: { ...form.translations, [lang]: { ...(form.translations[lang] || {}), description: e.target.value } } })} />
                  </div>
                ))}
              </div>
            </details>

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
        <CardHeader>
          <CardTitle className="text-base">genesis_missions</CardTitle>
          <CardDescription>{t('phase9.missions.list', 'Misiones existentes')} — activar/pausar vía admin_toggle_mission</CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? <div className="flex justify-center p-8"><Loader2 className="animate-spin text-gold" /></div> : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Code</TableHead>
                    <TableHead>{t('phase9.missions.title_f', 'Título')}</TableHead>
                    <TableHead>{t('phase9.missions.wave', 'Ola')}</TableHead>
                    <TableHead>{t('phase9.missions.reward', 'Recompensa')}</TableHead>
                    <TableHead>XP</TableHead>
                    <TableHead>{t('phase9.missions.active', 'Activa')}</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {missions.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">{t('phase9.common.empty', 'Sin entradas')}</TableCell></TableRow>}
                  {missions.map((m) => (
                    <TableRow key={m.id}>
                      <TableCell className="font-mono text-xs">{m.mission_code || m.id.slice(0, 8)}</TableCell>
                      <TableCell className="font-medium text-sm max-w-[240px] truncate">{m.title}</TableCell>
                      <TableCell><Badge variant="outline">W{m.wave_number ?? '—'}</Badge></TableCell>
                      <TableCell className="text-xs">{m.impact_credit_reward ?? 0} P · buy-in {m.buy_in_points ?? 0} P</TableCell>
                      <TableCell className="text-xs font-mono">{JSON.stringify(m.xp_rewards || {})}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Switch checked={!!m.is_active} disabled={toggling === m.id} onCheckedChange={() => toggle(m)} />
                          {toggling === m.id && <Loader2 className="h-3 w-3 animate-spin text-gold" />}
                          <Badge className={m.is_active ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30' : 'bg-muted text-muted-foreground border border-border'}>
                            {m.is_active ? t('phase9.common.active', 'Activo') : t('phase9.common.inactive', 'Pausado')}
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Button variant="ghost" size="sm" onClick={() => openEdit(m)}>✎</Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default Phase7Missions;
