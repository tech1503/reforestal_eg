import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import { Sprout, Loader2, RefreshCw, Plus, Trash2, ListChecks, Check, Languages } from 'lucide-react';
import AdminPanelHint from '@/components/admin/AdminPanelHint';
import { autoTranslateMission } from '@/services/missionAutoTranslator';
import { cn } from '@/lib/utils';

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
// SYNC-3 — pestañas de idioma del editor (ES | DE | EN | FR)
const TAB_LANGS = ['es', 'de', 'en', 'fr'];

const EMPTY_BLOCK = { ui_type: 'multiple_choice', question: '', optionsText: '', polesText: '', min_chars: 15, is_required: true };
// C3: category queda como valor interno legacy de la columna (NOT NULL en la tabla);
// la UI ya no muestra pilares y la XP es un único total (se guarda como recompensa global).
const EMPTY_FORM = {
  id: null, mission_code: '', title: '', description: '', subtitle: '',
  wave_number: 2, impact_credit_reward: 15,
  xp_total: 0, buy_in_points: 0, sort_order: 0, is_active: true, cooldown_hours: null,
  blocks: [], translations: {},
};
// SYNC-4: alias de ui_type que el editor preserva tal cual (sin degradar a free_text)
const isChoiceUi = (u) => u === 'multiple_choice' || u === 'single_choice';
const isSliderUi = (u) => u === 'percent_regulator' || u === 'sliders' || u === 'slider_100' || u === 'allocation_sliders' || u === 'circular_slider';
const isStarUi = (u) => u === 'star_barometer' || u === 'barometer' || u === 'scale_5';
const isTextUi = (u) => u === 'free_text' || u === 'open' || u === 'text' || u === 'two_phase_text';
// SYNC-5: alias de ui_type → clave localizada canónica (cubre TODOS los alias)
const blockLabelKey = (u) => {
  if (isChoiceUi(u)) return u === 'single_choice' ? 'mission.block_type.single_choice' : 'mission.block_type.multiple_choice';
  if (isSliderUi(u)) return 'mission.block_type.percent_regulator';
  if (isStarUi(u)) return 'mission.block_type.star_barometer';
  return 'mission.block_type.free_text';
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
  // SYNC-3 — idioma fuente activo del editor + estado del autotraductor
  const [activeLang, setActiveLang] = useState('es');
  const [translating, setTranslating] = useState(false);
  // SYNC-6 — filtro superior Activas / Borradores / Todas (por defecto Activas)
  const [statusFilter, setStatusFilter] = useState('active');

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('genesis_missions')
        .select('id, title, subtitle, description, mission_code, wave_number, category, is_active, status, xp_rewards, buy_in_points, impact_credit_reward, steps, sort_order, cooldown_hours')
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

  const openCreate = () => { setForm(EMPTY_FORM); setActiveLang('es'); setEditing(true); };
  const openEdit = async (m) => {
    const steps = Array.isArray(m.steps) ? m.steps : [];
    // SYNC-3 — carga las filas existentes de genesis_mission_translations
    // (es/de/en/fr) con subtitle y steps_translation: NUNCA translations vacío
    // ni steps_translation pisado con [].
    let translations = {};
    if (m.id) {
      try {
        const { data: trs } = await supabase
          .from('genesis_mission_translations')
          .select('language_code,title,subtitle,description,steps_translation')
          .eq('genesis_mission_id', m.id);
        (trs || []).forEach((tr) => {
          let stepsT = tr.steps_translation;
          if (typeof stepsT === 'string' && stepsT.trim()) {
            try { stepsT = JSON.parse(stepsT); } catch { stepsT = []; }
          }
          translations[tr.language_code] = {
            title: tr.title || '',
            subtitle: tr.subtitle || '',
            description: tr.description || '',
            steps_translation: Array.isArray(stepsT) ? stepsT : [],
          };
        });
      } catch (e) {
        console.warn('[Phase7Missions] translations load:', e?.message || e);
      }
    }
    setForm({
      id: m.id,
      mission_code: m.mission_code || '',
      title: m.title || '',
      description: m.description || '',
      subtitle: m.subtitle || '',
      wave_number: m.wave_number ?? 2,
      impact_credit_reward: m.impact_credit_reward ?? 0,
      xp_total: Object.values(m.xp_rewards || {}).reduce((a, b) => a + (Number(b) || 0), 0),
      buy_in_points: m.buy_in_points ?? 0,
      sort_order: m.sort_order ?? 0,
      is_active: !!m.is_active,
      cooldown_hours: m.cooldown_hours ?? null,
      blocks: steps.map((s) => ({
        // SYNC-4: preserva el ui_type REAL sembrado (star_barometer, sliders,
        // multiple_choice, single_choice, free_text…) sin degradarlo a free_text
        ui_type: s.ui_type || 'free_text',
        question: s.question || s.title || '',
        optionsText: Array.isArray(s.options) ? s.options.join('\n') : '',
        polesText: Array.isArray(s.poles) ? s.poles.map((p) => (typeof p === 'string' ? p : p.pole)).join('\n') : '',
        min_chars: s.min_chars ?? 15,
        is_required: s.is_required !== false,
        scale: s.scale ?? undefined,
        correct_answer: s.correct_answer ?? '',
      })),
      translations,
    });
    setActiveLang('es');
    setEditing(true);
  };

  const setBlock = (i, patch) => {
    setForm((f) => ({ ...f, blocks: f.blocks.map((b, j) => (j === i ? { ...b, ...patch } : b)) }));
  };
  const addBlock = (uiType) => setForm((f) => ({ ...f, blocks: [...f.blocks, { ...EMPTY_BLOCK, ui_type: uiType }] }));
  const removeBlock = (i) => setForm((f) => ({ ...f, blocks: f.blocks.filter((_, j) => j !== i) }));

  const buildSteps = () => form.blocks.map((b) => {
    // SYNC-4: todo bloque interactivo sale con type: 'question' (la BD lo normaliza
    // igualmente en admin_upsert_mission) y preserva scale/options/poles/correct_answer
    const step = { type: 'question', ui_type: b.ui_type, question: b.question, is_required: !!b.is_required };
    if (isChoiceUi(b.ui_type)) step.options = b.optionsText.split('\n').map((s) => s.trim()).filter(Boolean);
    if (isSliderUi(b.ui_type) && b.ui_type !== 'circular_slider') step.poles = b.polesText.split('\n').map((s) => s.trim()).filter(Boolean).map((pole) => ({ pole }));
    if (isStarUi(b.ui_type)) step.scale = Number(b.scale) || 5;
    if (isTextUi(b.ui_type)) step.min_chars = Number(b.min_chars) || 15;
    if (b.correct_answer !== undefined && b.correct_answer !== null && String(b.correct_answer).trim() !== '') {
      const ca = String(b.correct_answer).trim();
      step.correct_answer = isChoiceUi(b.ui_type) && b.ui_type === 'multiple_choice' && ca.includes(',')
        ? ca.split(',').map((x) => x.trim()).filter(Boolean)
        : ca;
    }
    return step;
  });

  // SYNC-3 — ¿el idioma tiene traducción cargada/editada? (check en la pestaña)
  const langLoaded = (lang) => {
    const tr = form.translations[lang];
    return !!(tr && (tr.title || tr.subtitle || tr.description || (Array.isArray(tr.steps_translation) && tr.steps_translation.length)));
  };

  // SYNC-3 — steps_translation de un idioma: parte de los bloques traducidos
  // guardados en translations[lang] (forma editor: question/optionsText/polesText)
  // y cae al bloque base si falta alguno.
  const buildStepsTranslation = (lang) => {
    const tr = form.translations[lang] || {};
    const trSteps = Array.isArray(tr.steps_translation) ? tr.steps_translation : [];
    const baseSteps = buildSteps();
    return form.blocks.map((b, i) => {
      const ts = trSteps[i] || {};
      const base = baseSteps[i] || { ui_type: b.ui_type };
      const step = { ...base, question: ts.question ?? base.question, is_required: !!b.is_required };
      if (isChoiceUi(b.ui_type)) {
        step.options = ts.optionsText
          ? ts.optionsText.split('\n').map((s) => s.trim()).filter(Boolean)
          : (Array.isArray(ts.options) && ts.options.length ? ts.options : base.options);
      }
      if (isSliderUi(b.ui_type) && b.ui_type !== 'circular_slider') {
        step.poles = ts.polesText
          ? ts.polesText.split('\n').map((s) => s.trim()).filter(Boolean).map((pole) => ({ pole }))
          : (Array.isArray(ts.poles) && ts.poles.length ? ts.poles : base.poles);
      }
      if (ts.title) step.title = ts.title;
      return step;
    });
  };

  // SYNC-3 — editar campo del idioma activo: 'es' vive en los campos base;
  // el resto en translations[lang].
  const setLangField = (lang, key, value) => {
    if (lang === 'es') { setForm((f) => ({ ...f, [key]: value })); return; }
    setForm((f) => ({
      ...f,
      translations: { ...f.translations, [lang]: { ...(f.translations[lang] || {}), [key]: value } },
    }));
  };
  // patch: { question } | { optionsText } | { polesText } | { title }
  const setLangStepField = (lang, i, patch) => {
    if (lang === 'es') { setBlock(i, patch); return; }
    setForm((f) => {
      const tr = { ...(f.translations[lang] || {}) };
      const stepsT = Array.isArray(tr.steps_translation) ? [...tr.steps_translation] : [];
      stepsT[i] = { ...(stepsT[i] || {}), ...patch };
      return { ...f, translations: { ...f.translations, [lang]: { ...tr, steps_translation: stepsT } } };
    });
  };
  // valor mostrado en el panel del idioma activo para un campo de bloque
  const langStepValue = (lang, i, key, baseValue) => {
    if (lang === 'es') return baseValue;
    const ts = form.translations[lang]?.steps_translation?.[i] || {};
    return ts[key] ?? baseValue;
  };

  // SYNC-5 — normaliza steps_translation al shape del editor (optionsText/
  // polesText en texto plano) para que las pestañas ES|DE|EN|FR muestren de
  // verdad el contenido traducido en los inputs al cambiar de idioma.
  const toEditorSteps = (stepsTr) => (Array.isArray(stepsTr) ? stepsTr : []).map((s) => ({
    ...s,
    optionsText: Array.isArray(s.options)
      ? s.options.map((o) => String(o)).join('\n')
      : (s.optionsText || ''),
    polesText: Array.isArray(s.poles)
      ? s.poles.map((p) => (typeof p === 'string' ? p : p.pole)).filter(Boolean).join('\n')
      : (s.polesText || ''),
  }));

  // SYNC-3 — Botón ✨ Traducir misión a los 4 idiomas (online, con fallback)
  const handleAutoTranslate = async () => {
    if (translating) return;
    setTranslating(true);
    try {
      const res = await autoTranslateMission({
        supabaseClient: supabase,
        sourceLang: activeLang,
        title: activeLang === 'es' ? form.title : (form.translations[activeLang]?.title || form.title),
        subtitle: activeLang === 'es' ? form.subtitle : (form.translations[activeLang]?.subtitle || form.subtitle),
        description: activeLang === 'es' ? form.description : (form.translations[activeLang]?.description || form.description),
        steps: buildSteps(),
      });
      // SYNC-5: reflejar el contenido traducido en las pestañas (shape editor)
      const translations = {};
      for (const [lang, tr] of Object.entries(res.translations || {})) {
        translations[lang] = { ...tr, steps_translation: toEditorSteps(tr.steps_translation) };
      }
      setForm((f) => ({ ...f, translations: { ...f.translations, ...translations } }));
      toast({
        title: t('admin.missions.translate_done', 'Traducción lista: revisa las pestañas ES/DE/EN/FR antes de guardar'),
        description: `proveedor: ${res.provider}`,
        className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
      });
    } catch (e) {
      toast({ variant: 'destructive', title: t('admin.missions.translate_err', 'No se pudo traducir la misión'), description: e?.message || String(e) });
    } finally {
      setTranslating(false);
    }
  };

  const save = async () => {
    if (!form.title.trim()) return;
    setSaving(true);
    try {
      // SYNC-3 — las columnas base se sincronizan con el idioma fuente activo
      const srcLang = TAB_LANGS.includes(activeLang) ? activeLang : 'es';
      const srcTr = srcLang === 'es' ? null : (form.translations[srcLang] || null);
      const pTitle = (srcTr?.title || form.title).trim();
      const pDescription = srcTr?.description ?? form.description;
      const pSubtitle = srcTr?.subtitle || form.subtitle || null;

      // p_translations completo para los idiomas cargados (incluye subtitle
      // y steps_translation) + siempre 'es' desde los campos base.
      const translations = { es: { title: form.title.trim() || null, subtitle: form.subtitle || null, description: form.description || null, steps_translation: buildSteps() } };
      for (const lang of LANGS) {
        if (lang === 'es') continue;
        const tr = form.translations[lang];
        if (tr && (tr.title || tr.subtitle || tr.description || (Array.isArray(tr.steps_translation) && tr.steps_translation.length))) {
          translations[lang] = {
            title: tr.title || null,
            subtitle: tr.subtitle || null,
            description: tr.description || null,
            steps_translation: buildStepsTranslation(lang),
          };
        }
      }
      const { error } = await supabase.rpc('admin_upsert_mission', {
        p_mission_id: form.id,
        p_mission_code: form.mission_code?.trim() || null,
        p_title: pTitle,
        p_description: pDescription || null,
        p_subtitle: pSubtitle,
        p_wave_number: Number(form.wave_number) || 1,
        p_category: 'A', // C3: valor interno legacy de la columna; la UI no usa pilares
        p_impact_credit_reward: Number(form.impact_credit_reward) || 0,
        p_xp_rewards: { community: Number(form.xp_total) || 0 },
        p_buy_in_points: Number(form.buy_in_points) || 0,
        p_steps: buildSteps(),
        p_is_active: !!form.is_active,
        p_sort_order: Number(form.sort_order) || 0,
        p_translations: translations,
        // SYNC-4: cooldown explícito del admin (null → default: 72 h en olas >= 3, 0 en olas 1-2)
        p_cooldown_hours: form.cooldown_hours === null || form.cooldown_hours === undefined || form.cooldown_hours === '' ? null : Number(form.cooldown_hours),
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

  // SYNC-6 — una misión es "Activa" sólo si is_active = true Y status = 'active'
  const isActiveMission = (m) => m.is_active === true && String(m.status || '').toLowerCase() === 'active';
  const activeCount = missions.filter(isActiveMission).length;
  const draftCount = missions.length - activeCount;
  const visibleMissions = statusFilter === 'all'
    ? missions
    : statusFilter === 'draft'
      ? missions.filter((m) => !isActiveMission(m))
      : missions.filter(isActiveMission);
  const FILTERS = [
    { id: 'active', key: 'phase9.missions.filter_active', n: activeCount },
    { id: 'draft', key: 'phase9.missions.filter_draft', n: draftCount },
    { id: 'all', key: 'phase9.missions.filter_all', n: missions.length },
  ];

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

      {/* SYNC-6 — filtro superior Activas (N) / Borradores (N) / Todas (N) */}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('phase9.missions.filter_label', 'Filtro por estado')}>
        {FILTERS.map((f) => (
          <Button
            key={f.id}
            type="button"
            size="sm"
            variant={statusFilter === f.id ? 'default' : 'outline'}
            className={statusFilter === f.id ? 'bg-gradient-gold text-[#063127] font-bold' : ''}
            aria-pressed={statusFilter === f.id}
            onClick={() => setStatusFilter(f.id)}
          >
            {t(f.key)} ({f.n})
          </Button>
        ))}
      </div>

      {editing && (
        <Card className="border-gold/40 bg-card/90 backdrop-blur-sm shadow-glow">
          <CardHeader>
            <CardTitle className="text-base">genesis_missions + genesis_mission_translations</CardTitle>
            <CardDescription>{t('phase9.missions.hint_c3', 'Reparto 50/50 al completar: la mitad en Puntos para quien la hace y la mitad entre su red y la caja comunitaria. La XP se acredita con el multiplicador activo del socio (×F).')}</CardDescription>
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
                <label className={labelCls}>{t('phase9.missions.reward', 'Recompensa en Puntos')}</label>
                <input type="number" min="0" className={inputCls} value={form.impact_credit_reward} onChange={(e) => setForm({ ...form, impact_credit_reward: e.target.value })} />
                <p className="text-[9px] text-muted-foreground mt-0.5">{t('phase9.missions.reward_hint', 'Puntos para quien completa la misión; la otra mitad va a su red y a la caja (50/50).')}</p>
              </div>
              <div>
                <label className={labelCls}>{t('phase9.missions.xp_total', 'XP base (total)')}</label>
                <input type="number" min="0" className={inputCls} value={form.xp_total} onChange={(e) => setForm({ ...form, xp_total: e.target.value })} />
                <p className="text-[9px] text-muted-foreground mt-0.5">{t('phase9.missions.xp_total_hint', 'Se acredita como XP × multiplicador activo del socio; nunca Puntos.')}</p>
              </div>
              <div>
                <label className={labelCls}>{t('phase9.missions.buyin', 'Buy-In en Puntos')}</label>
                <input type="number" min="0" className={inputCls} value={form.buy_in_points} onChange={(e) => setForm({ ...form, buy_in_points: e.target.value })} />
                <p className="text-[9px] text-muted-foreground mt-0.5">{t('phase9.missions.buyin_hint', 'Solo aplica para saltar cooldown en Olas 3–4 (Olas 1–2 son siempre gratuitas desde 0 P)')}</p>
              </div>
              <div>
                <label className={labelCls}>{t('phase9.missions.cooldown', 'Cooldown (h)')}</label>
                <input type="number" min="0" className={inputCls} value={form.cooldown_hours ?? ''} onChange={(e) => setForm({ ...form, cooldown_hours: e.target.value === '' ? null : Number(e.target.value) })} placeholder="auto: 72 en olas 3-4" />
                <p className="text-[9px] text-muted-foreground mt-0.5">{t('phase9.missions.cooldown_hint', 'Vacío = automático: 72 h en Olas 3-4, 0 h en Olas 1-2.')}</p>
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
                    <Badge variant="outline" className="text-[10px]">{`#${i + 1} · ${t(blockLabelKey(b.ui_type), b.ui_type)}`}</Badge>
                    <div className="flex items-center gap-3">
                      <label className="flex items-center gap-1.5 text-[11px] font-bold text-foreground">
                        <input type="checkbox" checked={b.is_required} onChange={(e) => setBlock(i, { is_required: e.target.checked })} />
                        {t('phase9.missions.required', 'Obligatorio')}
                      </label>
                      <Button type="button" variant="ghost" size="sm" onClick={() => removeBlock(i)}><Trash2 size={14} className="text-destructive" /></Button>
                    </div>
                  </div>
                  <input className={inputCls} placeholder={t('phase9.missions.question', 'Pregunta')} value={b.question} onChange={(e) => setBlock(i, { question: e.target.value })} />
                  {isChoiceUi(b.ui_type) && (
                    <textarea className={inputCls} rows={3} placeholder={t('phase9.missions.options', 'Opciones (una por línea)')} value={b.optionsText} onChange={(e) => setBlock(i, { optionsText: e.target.value })} />
                  )}
                  {isChoiceUi(b.ui_type) && (
                    <input className={inputCls} placeholder={t('phase9.missions.correct_answer', 'correct_answer (índice "0"/"1" o texto; vacío = sin corrección)')} value={b.correct_answer || ''} onChange={(e) => setBlock(i, { correct_answer: e.target.value })} />
                  )}
                  {isSliderUi(b.ui_type) && b.ui_type !== 'circular_slider' && (
                    <textarea className={inputCls} rows={3} placeholder={t('phase9.missions.poles', 'Ejes del slider (uno por línea) — deben sumar 100%')} value={b.polesText} onChange={(e) => setBlock(i, { polesText: e.target.value })} />
                  )}
                  {isStarUi(b.ui_type) && (
                    <input type="number" min="1" max="10" className={`${inputCls} max-w-[90px]`} value={b.scale ?? 5} onChange={(e) => setBlock(i, { scale: Number(e.target.value) })} />
                  )}
                  {isTextUi(b.ui_type) && (
                    <div className="flex items-center gap-2">
                      <label className="text-[11px] font-bold text-muted-foreground">{t('phase9.missions.min_chars', 'Mín. caracteres')}</label>
                      <input type="number" min="1" className={`${inputCls} max-w-[90px]`} value={b.min_chars} onChange={(e) => setBlock(i, { min_chars: e.target.value })} />
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* SYNC-3 — Traducciones con pestañas ES | DE | EN | FR + autotraductor online */}
            <div className="rounded-xl border border-border p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-black uppercase tracking-wider text-muted-foreground">{t('phase9.missions.translations', 'Traducciones (vacío = texto base)')}</p>
                <Button type="button" variant="outline" size="sm" onClick={handleAutoTranslate} disabled={translating} className="h-8 text-[11px] font-black">
                  {translating ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <Languages className="h-3.5 w-3.5 mr-1.5" />}
                  {translating
                    ? t('admin.missions.translate_loading', 'Traduciendo...')
                    : `✨ ${t('admin.missions.translate_btn', 'Traducir misión a los 4 idiomas')}`}
                </Button>
              </div>
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Idiomas">
                {TAB_LANGS.map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    role="tab"
                    aria-selected={activeLang === lang}
                    onClick={() => setActiveLang(lang)}
                    className={cn(
                      'px-3 py-1.5 rounded-lg text-[11px] font-black uppercase border flex items-center gap-1 transition-colors',
                      activeLang === lang ? 'bg-gold/15 text-gold border-gold/40' : 'border-border text-muted-foreground hover:border-gold/30'
                    )}
                  >
                    {lang}
                    {langLoaded(lang) && <Check className="h-3 w-3 text-emerald-500" aria-label="traducido" />}
                  </button>
                ))}
              </div>
              <div className="space-y-2 rounded-lg border border-border/60 p-3">
                <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                  {activeLang === 'es'
                    ? t('phase9.missions.lang_es_source', 'ES — idioma fuente (campos base de arriba)')
                    : t('phase9.missions.lang_source', '{{lang}} — idioma fuente activo', { lang: activeLang.toUpperCase() })}
                </p>
                <input className={inputCls} placeholder={t('phase9.missions.title_f', 'Título')} value={activeLang === 'es' ? form.title : (form.translations[activeLang]?.title || '')} onChange={(e) => setLangField(activeLang, 'title', e.target.value)} />
                <input className={inputCls} placeholder={t('phase9.missions.subtitle_f', 'Subtítulo')} value={activeLang === 'es' ? form.subtitle : (form.translations[activeLang]?.subtitle || '')} onChange={(e) => setLangField(activeLang, 'subtitle', e.target.value)} />
                <textarea className={inputCls} rows={2} placeholder={t('phase9.missions.desc_f', 'Descripción')} value={activeLang === 'es' ? form.description : (form.translations[activeLang]?.description || '')} onChange={(e) => setLangField(activeLang, 'description', e.target.value)} />
                {form.blocks.map((b, i) => (
                  <div key={i} className="rounded-md border border-border/50 bg-background/50 p-2 space-y-1.5">
                    <Badge variant="outline" className="text-[9px]">{`#${i + 1} · ${t(blockLabelKey(b.ui_type), b.ui_type)}`}</Badge>
                    <input className={inputCls} placeholder={t('phase9.missions.question', 'Pregunta')} value={langStepValue(activeLang, i, 'question', b.question)} onChange={(e) => setLangStepField(activeLang, i, { question: e.target.value })} />
                    {isChoiceUi(b.ui_type) && (
                      <textarea className={inputCls} rows={2} placeholder={t('phase9.missions.options', 'Opciones (una por línea)')} value={langStepValue(activeLang, i, 'optionsText', b.optionsText)} onChange={(e) => setLangStepField(activeLang, i, { optionsText: e.target.value })} />
                    )}
                    {isSliderUi(b.ui_type) && b.ui_type !== 'circular_slider' && (
                      <textarea className={inputCls} rows={2} placeholder={t('phase9.missions.poles', 'Ejes del slider (uno por línea)')} value={langStepValue(activeLang, i, 'polesText', b.polesText)} onChange={(e) => setLangStepField(activeLang, i, { polesText: e.target.value })} />
                    )}
                  </div>
                ))}
              </div>
            </div>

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
                  {visibleMissions.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">{t('phase9.common.empty', 'Sin entradas')}</TableCell></TableRow>}
                  {visibleMissions.map((m) => (
                    <TableRow key={m.id}>
                      <TableCell className="font-mono text-xs">{m.mission_code || m.id.slice(0, 8)}</TableCell>
                      <TableCell className="font-medium text-sm max-w-[240px] truncate">{m.title}</TableCell>
                      <TableCell><Badge variant="outline">W{m.wave_number ?? '—'}</Badge></TableCell>
                      <TableCell className="text-xs">{t('phase9.missions.split_cell', '{{p}} P socio · buy-in {{b}} P · 50/50 al completar', { p: m.impact_credit_reward ?? 0, b: m.buy_in_points ?? 0 })}</TableCell>
                      <TableCell className="text-xs font-mono">{Object.values(m.xp_rewards || {}).reduce((a, b) => a + (Number(b) || 0), 0)} XP</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Switch checked={!!m.is_active} disabled={toggling === m.id} onCheckedChange={() => toggle(m)} />
                          {toggling === m.id && <Loader2 className="h-3 w-3 animate-spin text-gold" />}
                          <Badge className={isActiveMission(m) ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30' : 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/30'}>
                            {isActiveMission(m) ? t('phase9.common.active', 'Activa') : t('phase9.missions.badge_draft', 'Borrador')}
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
