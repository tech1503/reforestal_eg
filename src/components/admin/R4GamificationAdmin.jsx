import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Layers, ShoppingBag, Loader2, Save, Plus, Pencil, SlidersHorizontal, ScrollText } from 'lucide-react';
import { supabase } from '@/lib/customSupabaseClient';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/components/ui/use-toast';
import AdminPanelHint from '@/components/admin/AdminPanelHint';
import { cn, formatNumber } from '@/lib/utils';

/**
 * R4-B — Panel admin de gamificación cooperativa:
 *  - Editor de Nodos de Desbloqueo (admin_upsert_unlock_node)
 *  - Editor del Catálogo de la Tienda Digital (admin_upsert_digital_shop_item)
 * Ambas tablas se leen en vivo y cada guardado queda auditado en el registro
 * de configuración del consejo (ver AdminPanelHint).
 */
const SHOP_KINDS = ['XP_BOOST', 'SLOT_ACCELERATOR', 'MISSION_UNLOCK', 'COSMETIC'];

// S3 — claves de system_rules_config que el configurador global lee/escribe
const RULE_KEYS_NUM = ['fgo_genesis_quest_reward_p', 'fgo_genesis_quest_reward_xp', 'fgo_profile_complete_reward_p', 'fgo_profile_complete_reward_xp', 'fgo_daily_refresh_reward_xp'];
const RULE_KEYS_JSON = ['fgo_xp_levels_table', 'fgo_tier_thresholds', 'fgo_myzel_permeability_curve'];
const RULE_KEYS = [...RULE_KEYS_NUM, ...RULE_KEYS_JSON];

const emptyNodeForm = { code: '', title_es: '', title_de: '', description_es: '', description_de: '', xp_reward: 0, min_level: 1, duration_hours: '', is_active: true };
const emptyItemForm = { sku: '', kind: 'XP_BOOST', title_es: '', title_de: '', description_es: '', description_de: '', price_micro_p: '', boost_add: '', duration_hours: '', is_active: true, effect_json: '{}' };
const emptyCfgForm = {
  fgo_genesis_quest_reward_p: '', fgo_genesis_quest_reward_xp: '',
  fgo_profile_complete_reward_p: '', fgo_profile_complete_reward_xp: '',
  fgo_daily_refresh_reward_xp: '',
  fgo_xp_levels_table: '[]', fgo_tier_thresholds: '{}', fgo_myzel_permeability_curve: '{}',
};

// S3 — estados del ledger de Puntos mostrados con las claves ya existentes del dashboard
const LOT_STATE_KEY = {
  UNMATURED: 'dashboard.points_card.maturing',
  MATURED_STAGE_A: 'dashboard.points_card.free_choice',
  PARKED_WEG_B: 'dashboard.points_card.reserved',
  MATURED_STAGE_B: 'dashboard.points_card.permanent',
};

const R4GamificationAdmin = () => {
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const lang = (i18n.language || 'es').split('-')[0];

  const [nodes, setNodes] = useState([]);
  const [shop, setShop] = useState([]);
  const [nodeForm, setNodeForm] = useState(emptyNodeForm);
  const [itemForm, setItemForm] = useState(emptyItemForm);
  const [editingNode, setEditingNode] = useState(null);
  const [editingItem, setEditingItem] = useState(null);
  const [busy, setBusy] = useState('');
  const [loading, setLoading] = useState(true);
  // S3 — configurador global de recompensas (P/XP) + auditoría de recompensas
  const [cfgForm, setCfgForm] = useState(emptyCfgForm);
  const [rewards, setRewards] = useState([]);
  // SYNC-3 — tabla «Canjes realizados por usuarios (Tienda Digital)»
  const [redeems, setRedeems] = useState([]);
  const [redeemsSearch, setRedeemsSearch] = useState('');
  const [redeemsLoading, setRedeemsLoading] = useState(false);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [nodesRes, shopRes, rulesRes, rewardsRes] = await Promise.all([
        supabase.from('unlock_nodes_catalog').select('id,code,title_es,title_de,description_es,description_de,xp_reward,min_level,duration_hours,is_active').order('code', { ascending: true }),
        supabase.from('digital_shop_catalog').select('id,sku,kind,title_es,title_de,description_es,description_de,price_micro_p,boost_add,duration_hours,is_active,effect_json').order('sku', { ascending: true }),
        supabase.from('system_rules_config').select('rule_key,numeric_value,json_value').in('rule_key', RULE_KEYS),
        supabase.rpc('admin_get_recent_rewards_log', { p_limit: 50 }),
      ]);
      setNodes(Array.isArray(nodesRes.data) ? nodesRes.data : []);
      setShop(Array.isArray(shopRes.data) ? shopRes.data : []);
      // S3 — precargar el configurador global con los valores vigentes
      const next = { ...emptyCfgForm };
      (Array.isArray(rulesRes.data) ? rulesRes.data : []).forEach((r) => {
        if (RULE_KEYS_NUM.includes(r.rule_key)) next[r.rule_key] = r.numeric_value ?? '';
        if (RULE_KEYS_JSON.includes(r.rule_key)) next[r.rule_key] = JSON.stringify(r.json_value ?? (r.rule_key === 'fgo_xp_levels_table' ? [] : {}), null, 2);
      });
      setCfgForm(next);
      setRewards(rewardsRes?.data?.ok ? (Array.isArray(rewardsRes.data.rewards) ? rewardsRes.data.rewards : []) : []);
    } catch (err) {
      console.warn('[R4 admin]', err?.message || err);
    } finally {
      setLoading(false);
    }
  }, []);

  // SYNC-3 — canjes de la Tienda Digital por usuarios (p_ledger_events × profiles × catálogo)
  const fetchRedeems = useCallback(async () => {
    setRedeemsLoading(true);
    try {
      const [evRes, profRes, catRes] = await Promise.all([
        supabase.from('p_ledger_events').select('id,user_id,event_type,delta_micro_p,created_at,metadata').order('created_at', { ascending: false }).limit(200),
        supabase.from('profiles').select('id,nickname,email'),
        supabase.from('digital_shop_catalog').select('id,sku,kind,title_es,title_de,description_es,description_de,effect_json'),
      ]);
      const profById = {};
      (profRes.data || []).forEach((p) => { profById[p.id] = p; });
      const catBySku = {};
      (catRes.data || []).forEach((c) => { if (c?.sku) catBySku[c.sku] = c; });
      const rows = (evRes.data || [])
        .filter((ev) => ev.event_type === 'DIGITAL_SHOP_PURCHASE'
          || (ev.event_type === 'SPEND' && String(ev.metadata?.context || '').startsWith('DIGITAL_SHOP:')))
        .map((ev) => {
          const md = ev.metadata || {};
          const sku = md.sku || String(md.context || '').replace('DIGITAL_SHOP:', '') || '';
          const c = catBySku[sku];
          const p = profById[ev.user_id] || {};
          const kindRaw = String(md.effect || '').trim();
          const kindLabel = kindRaw && !kindRaw.includes('_')
            ? kindRaw
            : (c?.kind ? t(`r4.shop.kind_${String(c.kind).toLowerCase()}`) : (md.kind || '—'));
          return {
            id: ev.id,
            nickname: p.nickname || '',
            email: p.email || '',
            userId: ev.user_id,
            sku,
            title: md.item_title || (c ? (lang === 'de' ? (c.title_de || c.title_es) : (c.title_es || c.title_de)) : null) || sku || '—',
            kindLabel,
            p: Number(ev.delta_micro_p || 0) / 1000,
            date: ev.created_at,
          };
        });
      setRedeems(rows);
    } catch (err) {
      console.warn('[R4 admin redeems]', err?.message || err);
    } finally {
      setRedeemsLoading(false);
    }
  }, [lang, t]);

  useEffect(() => { fetchAll(); fetchRedeems(); }, [fetchAll, fetchRedeems]);

  // C3 — realtime + foco: los cambios del catálogo/tienda/reglas llegan al instante
  // (sincroniza con el árbol de desbloqueos de los socios)
  useEffect(() => {
    const onFocus = () => fetchAll();
    window.addEventListener('focus', onFocus);
    const ch = supabase.channel('c3_admin_gamification_sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'unlock_nodes_catalog' }, fetchAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'digital_shop_catalog' }, fetchAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'system_rules_config' }, fetchAll)
      .subscribe();
    return () => { window.removeEventListener('focus', onFocus); supabase.removeChannel(ch); };
  }, [fetchAll]);

  const setNF = (k, v) => setNodeForm((f) => ({ ...f, [k]: v }));
  const setIF = (k, v) => setItemForm((f) => ({ ...f, [k]: v }));

  const loadNodeIntoForm = (n) => {
    setEditingNode(n.code);
    setNodeForm({
      code: n.code,
      title_es: n.title_es || '',
      title_de: n.title_de || '',
      description_es: n.description_es || '',
      description_de: n.description_de || '',
      xp_reward: n.xp_reward ?? 0,
      min_level: n.min_level ?? 1,
      duration_hours: n.duration_hours ?? '',
      is_active: n.is_active !== false,
    });
  };

  const loadItemIntoForm = (it) => {
    setEditingItem(it.sku);
    setItemForm({
      sku: it.sku,
      kind: it.kind || 'XP_BOOST',
      title_es: it.title_es || '',
      title_de: it.title_de || '',
      description_es: it.description_es || '',
      description_de: it.description_de || '',
      price_micro_p: it.price_micro_p ?? '',
      boost_add: it.boost_add ?? '',
      duration_hours: it.duration_hours ?? '',
      is_active: it.is_active !== false,
      effect_json: JSON.stringify(it.effect_json || {}, null, 0),
    });
  };

  const handleSaveNode = async () => {
    if (!nodeForm.code.trim() || busy) return;
    setBusy('node');
    try {
      const { error } = await supabase.rpc('admin_upsert_unlock_node', {
        p_code: nodeForm.code.trim(),
        p_title_es: nodeForm.title_es || null,
        p_title_de: nodeForm.title_de || null,
        p_description_es: nodeForm.description_es || null,
        p_description_de: nodeForm.description_de || null,
        p_xp_reward: Number(nodeForm.xp_reward) || 0,
        p_min_level: Number(nodeForm.min_level) || 1,
        p_duration_hours: nodeForm.duration_hours === '' ? null : Number(nodeForm.duration_hours),
        p_is_active: nodeForm.is_active === true,
      });
      if (error) throw error;
      toast({ title: t('r4.admin.saved', 'Nodo guardado'), description: t('r4.admin.saved_desc', 'El cambio se propaga al instante a toda la app.'), className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]' });
      setNodeForm(emptyNodeForm);
      setEditingNode(null);
      await fetchAll();
    } catch (err) {
      toast({ variant: 'destructive', title: t('r4.admin.err', 'No se pudo guardar'), description: err?.message || String(err) });
    } finally {
      setBusy('');
    }
  };

  const handleSaveItem = async () => {
    if (!itemForm.sku.trim() || !itemForm.price_micro_p || busy) return;
    setBusy('item');
    try {
      let effectJson = {};
      try { effectJson = JSON.parse(itemForm.effect_json || '{}'); } catch { effectJson = {}; }
      const { error } = await supabase.rpc('admin_upsert_digital_shop_item', {
        p_sku: itemForm.sku.trim(),
        p_kind: itemForm.kind,
        p_title_es: itemForm.title_es || null,
        p_title_de: itemForm.title_de || null,
        p_description_es: itemForm.description_es || null,
        p_description_de: itemForm.description_de || null,
        p_price_micro_p: Number(itemForm.price_micro_p),
        p_boost_add: itemForm.boost_add === '' ? null : Number(itemForm.boost_add),
        p_duration_hours: itemForm.duration_hours === '' ? null : Number(itemForm.duration_hours),
        p_is_active: itemForm.is_active === true,
        p_effect_json: effectJson,
      });
      if (error) throw error;
      toast({ title: t('r4.admin.saved', 'Artículo guardado'), description: t('r4.admin.saved_desc', 'El cambio se propaga al instante a toda la app.'), className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]' });
      setItemForm(emptyItemForm);
      setEditingItem(null);
      await fetchAll();
    } catch (err) {
      toast({ variant: 'destructive', title: t('r4.admin.err', 'No se pudo guardar'), description: err?.message || String(err) });
    } finally {
      setBusy('');
    }
  };

  // S3 — configurador global conectado a admin_update_fgo_gamification_config
  const setCF = (k, v) => setCfgForm((f) => ({ ...f, [k]: v }));

  const handleSaveConfig = async () => {
    if (busy) return;
    setBusy('cfg');
    try {
      const parseJson = (key) => {
        try {
          return JSON.parse(cfgForm[key] || (key === 'fgo_xp_levels_table' ? '[]' : '{}'));
        } catch {
          throw new Error(t('s3.admin.cfg_invalid_json', 'JSON inválido en {{field}}', { field: key }));
        }
      };
      const { error } = await supabase.rpc('admin_update_fgo_gamification_config', {
        p_genesis_p: Number(cfgForm.fgo_genesis_quest_reward_p) || 0,
        p_genesis_xp: Number(cfgForm.fgo_genesis_quest_reward_xp) || 0,
        p_profile_p: Number(cfgForm.fgo_profile_complete_reward_p) || 0,
        p_profile_xp: Number(cfgForm.fgo_profile_complete_reward_xp) || 0,
        p_daily_refresh_xp: Number(cfgForm.fgo_daily_refresh_reward_xp) || 0,
        p_xp_levels_table: parseJson('fgo_xp_levels_table'),
        p_tier_thresholds: parseJson('fgo_tier_thresholds'),
        p_permeability_curve: parseJson('fgo_myzel_permeability_curve'),
      });
      if (error) throw error;
      toast({ title: t('s3.admin.cfg_saved', 'Configuración global guardada'), description: t('s3.admin.cfg_saved_desc', 'Los nuevos parámetros ya aplican en toda la app.'), className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]' });
      await fetchAll();
    } catch (err) {
      toast({ variant: 'destructive', title: t('r4.admin.err', 'No se pudo guardar'), description: err?.message || String(err) });
    } finally {
      setBusy('');
    }
  };

  // S3 — auditoría conectada a admin_get_recent_rewards_log
  const handleLoadRewards = async () => {
    if (busy) return;
    setBusy('audit');
    try {
      const { data, error } = await supabase.rpc('admin_get_recent_rewards_log', { p_limit: 50 });
      if (error) throw error;
      setRewards(data?.ok && Array.isArray(data.rewards) ? data.rewards : []);
    } catch (err) {
      toast({ variant: 'destructive', title: t('r4.admin.err', 'No se pudo guardar'), description: err?.message || String(err) });
    } finally {
      setBusy('');
    }
  };

  const inputCls = 'h-8 text-xs bg-background border-border';
  const labelCls = 'text-[10px] font-black uppercase tracking-wider text-muted-foreground';

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-black text-foreground">{t('r4.admin.panel_title', 'Desbloqueos y Tienda Digital')}</h2>
        <p className="text-sm text-muted-foreground mt-1">{t('r4.admin.panel_sub', 'Configuración cooperativa de los slots de desbloqueo y del catálogo de la tienda de Puntos.')}</p>
      </div>
      <AdminPanelHint text={t('r4.admin.hint', 'Ambos editores escriben en las tablas de catálogo y cada cambio queda registrado en la auditoría de configuración. Nada se borra: desactivar un elemento solo lo oculta de la app.')} />

      {/* ============ Nodos de desbloqueo ============ */}
      <section className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-4">
        <div className="flex items-center gap-2">
          <Layers size={18} className="text-[#5b8370] dark:text-[#A3C9A8]" />
          <div>
            <h3 className="text-lg font-extrabold text-foreground">{t('r4.admin.nodes_title', 'Nodos de desbloqueo')}</h3>
            <p className="text-xs text-muted-foreground">{t('r4.admin.impact_node', 'Impacto: cada nodo puede asignarse a un slot paralelo; al reclamarlo queda desbloqueado de forma permanente y otorga solo XP.')}</p>
          </div>
        </div>

        {loading ? (
          <div className="flex justify-center py-6"><Loader2 className="animate-spin text-gold" /></div>
        ) : (
          <ul className="space-y-1.5">
            {nodes.length === 0 && <li className="text-xs text-muted-foreground">{t('r4.admin.empty_nodes', 'Aún no hay nodos configurados.')}</li>}
            {nodes.map((n) => (
              <li key={n.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-xs">
                <span className="font-black">{n.code}</span>
                <span className="text-muted-foreground">{lang === 'de' ? (n.title_de || n.title_es) : (n.title_es || n.title_de)}</span>
                <Badge variant="outline" className="text-[9px]">+{n.xp_reward ?? 0} XP</Badge>
                <Badge variant="outline" className="text-[9px]">{t('r4.admin.f_min_level', 'Nivel mínimo')}: {n.min_level ?? 1}</Badge>
                {n.duration_hours != null && <Badge variant="outline" className="text-[9px]">{n.duration_hours} h</Badge>}
                <Badge className={cn('text-[9px] border-0', n.is_active !== false ? 'bg-[#2E4F3E] text-[#F4F1EA]' : 'bg-muted text-muted-foreground')}>
                  {n.is_active !== false ? t('r4.admin.f_active_on', 'activo') : t('r4.admin.f_active_off', 'oculto')}
                </Badge>
                <Button type="button" size="sm" variant="ghost" onClick={() => loadNodeIntoForm(n)} className="ml-auto h-7 text-[10px] font-bold">
                  <Pencil size={11} className="mr-1" /> {t('r4.admin.edit', 'Editar')}
                </Button>
              </li>
            ))}
          </ul>
        )}

        <div className="rounded-xl border border-dashed border-border p-4 space-y-3 bg-muted/10">
          <div className="flex items-center justify-between">
            <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">{editingNode ? t('r4.admin.editing', 'Editando: {{code}}', { code: editingNode }) : t('r4.admin.new_node', 'Nuevo nodo')}</p>
            <Button type="button" size="sm" variant="ghost" onClick={() => { setNodeForm(emptyNodeForm); setEditingNode(null); }} className="h-7 text-[10px] font-bold">
              <Plus size={11} className="mr-1" /> {t('r4.admin.new', 'Nuevo')}
            </Button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            <div>
              <p className={labelCls}>{t('r4.admin.f_code', 'Código (clave única)')}</p>
              <Input value={nodeForm.code} onChange={(e) => setNF('code', e.target.value)} className={inputCls} placeholder="mi_nodo" disabled={!!editingNode} />
            </div>
            <div>
              <p className={labelCls}>{t('r4.admin.f_xp_reward', 'Recompensa XP al reclamarlo')}</p>
              <Input type="number" min="0" value={nodeForm.xp_reward} onChange={(e) => setNF('xp_reward', e.target.value)} className={inputCls} />
              <p className="text-[9px] text-muted-foreground mt-0.5">{t('r4.admin.f_xp_hint', 'Solo XP; nunca se reparten Puntos por desbloquear o subir de nivel.')}</p>
            </div>
            <div>
              <p className={labelCls}>{t('r4.admin.f_title_es', 'Título (ES)')}</p>
              <Input value={nodeForm.title_es} onChange={(e) => setNF('title_es', e.target.value)} className={inputCls} />
            </div>
            <div>
              <p className={labelCls}>{t('r4.admin.f_title_de', 'Título (DE)')}</p>
              <Input value={nodeForm.title_de} onChange={(e) => setNF('title_de', e.target.value)} className={inputCls} />
            </div>
            <div>
              <p className={labelCls}>{t('r4.admin.f_desc_es', 'Descripción (ES)')}</p>
              <Input value={nodeForm.description_es} onChange={(e) => setNF('description_es', e.target.value)} className={inputCls} />
            </div>
            <div>
              <p className={labelCls}>{t('r4.admin.f_desc_de', 'Descripción (DE)')}</p>
              <Input value={nodeForm.description_de} onChange={(e) => setNF('description_de', e.target.value)} className={inputCls} />
            </div>
            <div>
              <p className={labelCls}>{t('r4.admin.f_min_level', 'Nivel mínimo')}</p>
              <Input type="number" min="1" value={nodeForm.min_level} onChange={(e) => setNF('min_level', e.target.value)} className={inputCls} />
              <p className="text-[9px] text-muted-foreground mt-0.5">{t('r4.admin.f_min_level_hint', 'Nivel XP total que necesita el socio para asignar el nodo a un slot.')}</p>
            </div>
            <div>
              <p className={labelCls}>{t('r4.admin.f_duration', 'Duración de maduración (horas)')}</p>
              <Input type="number" min="1" value={nodeForm.duration_hours} onChange={(e) => setNF('duration_hours', e.target.value)} className={inputCls} placeholder="72" />
              <p className="text-[9px] text-muted-foreground mt-0.5">{t('r4.admin.f_duration_hint', 'El slot debe cumplir las misiones y esperar este tiempo antes de poder reclamarlo.')}</p>
            </div>
          </div>
          <label className="flex items-center gap-2 text-[11px] font-bold text-foreground">
            <input type="checkbox" checked={nodeForm.is_active} onChange={(e) => setNF('is_active', e.target.checked)} />
            {t('r4.admin.f_active', 'Visible y asignable en la app')}
          </label>
          <Button type="button" onClick={handleSaveNode} disabled={!nodeForm.code.trim() || busy === 'node'} className="h-9 bg-[#2E4F3E] text-[#F4F1EA] font-black text-xs hover:bg-[#A3C9A8] hover:text-[#1A1612]">
            {busy === 'node' ? <Loader2 size={13} className="mr-1.5 animate-spin" /> : <Save size={13} className="mr-1.5" />}
            {t('r4.admin.save', 'Guardar nodo')}
          </Button>
        </div>
      </section>

      {/* ============ Catálogo de la tienda digital ============ */}
      <section className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-4">
        <div className="flex items-center gap-2">
          <ShoppingBag size={18} className="text-[#5b8370] dark:text-[#A3C9A8]" />
          <div>
            <h3 className="text-lg font-extrabold text-foreground">{t('r4.admin.shop_title', 'Catálogo de la tienda digital')}</h3>
            <p className="text-xs text-muted-foreground">{t('r4.admin.impact_shop', 'Impacto: define qué puede comprar un socio con sus Puntos y el efecto inmediato (boost de XP, acelerador de slot, desbloqueo de misión o insignia).')}</p>
          </div>
        </div>

        {!loading && (
          <ul className="space-y-1.5">
            {shop.length === 0 && <li className="text-xs text-muted-foreground">{t('r4.admin.empty_shop', 'Aún no hay artículos en el catálogo.')}</li>}
            {shop.map((it) => (
              <li key={it.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-xs">
                <span className="font-black">{it.sku}</span>
                <Badge variant="outline" className="text-[9px]">{t(`r4.shop.kind_${String(it.kind || '').toLowerCase()}`)}</Badge>
                <span className="text-muted-foreground">{lang === 'de' ? (it.title_de || it.title_es) : (it.title_es || it.title_de)}</span>
                <Badge variant="outline" className="text-[9px]">{Number(it.price_micro_p || 0) / 1000} P</Badge>
                <Badge className={cn('text-[9px] border-0', it.is_active !== false ? 'bg-[#2E4F3E] text-[#F4F1EA]' : 'bg-muted text-muted-foreground')}>
                  {it.is_active !== false ? t('r4.admin.f_active_on', 'activo') : t('r4.admin.f_active_off', 'oculto')}
                </Badge>
                <Button type="button" size="sm" variant="ghost" onClick={() => loadItemIntoForm(it)} className="ml-auto h-7 text-[10px] font-bold">
                  <Pencil size={11} className="mr-1" /> {t('r4.admin.edit', 'Editar')}
                </Button>
              </li>
            ))}
          </ul>
        )}

        <div className="rounded-xl border border-dashed border-border p-4 space-y-3 bg-muted/10">
          <div className="flex items-center justify-between">
            <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">{editingItem ? t('r4.admin.editing', 'Editando: {{code}}', { code: editingItem }) : t('r4.admin.new_item', 'Nuevo artículo')}</p>
            <Button type="button" size="sm" variant="ghost" onClick={() => { setItemForm(emptyItemForm); setEditingItem(null); }} className="h-7 text-[10px] font-bold">
              <Plus size={11} className="mr-1" /> {t('r4.admin.new', 'Nuevo')}
            </Button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            <div>
              <p className={labelCls}>{t('r4.admin.f_sku', 'SKU (clave única)')}</p>
              <Input value={itemForm.sku} onChange={(e) => setIF('sku', e.target.value)} className={inputCls} placeholder="xp_boost_05_24h" disabled={!!editingItem} />
            </div>
            <div>
              <p className={labelCls}>{t('r4.admin.f_kind', 'Tipo de artículo')}</p>
              <select value={itemForm.kind} onChange={(e) => setIF('kind', e.target.value)} className="w-full h-8 rounded-md border border-border bg-background px-2 text-xs font-bold">
                {SHOP_KINDS.map((k) => (
                  <option key={k} value={k}>{t(`r4.shop.kind_${k.toLowerCase()}`)}</option>
                ))}
              </select>
              <p className="text-[9px] text-muted-foreground mt-0.5">{t('r4.admin.f_kind_hint', 'Boost de XP, acelerador de slot, desbloqueo de misión o insignia cosmética.')}</p>
            </div>
            <div>
              <p className={labelCls}>{t('r4.admin.f_title_es', 'Título (ES)')}</p>
              <Input value={itemForm.title_es} onChange={(e) => setIF('title_es', e.target.value)} className={inputCls} />
            </div>
            <div>
              <p className={labelCls}>{t('r4.admin.f_title_de', 'Título (DE)')}</p>
              <Input value={itemForm.title_de} onChange={(e) => setIF('title_de', e.target.value)} className={inputCls} />
            </div>
            <div>
              <p className={labelCls}>{t('r4.admin.f_desc_es', 'Descripción (ES)')}</p>
              <Input value={itemForm.description_es} onChange={(e) => setIF('description_es', e.target.value)} className={inputCls} />
            </div>
            <div>
              <p className={labelCls}>{t('r4.admin.f_desc_de', 'Descripción (DE)')}</p>
              <Input value={itemForm.description_de} onChange={(e) => setIF('description_de', e.target.value)} className={inputCls} />
            </div>
            <div>
              <p className={labelCls}>{t('r4.admin.f_price', 'Precio (1 Punto = 1.000 unidades internas)')}</p>
              <Input type="number" min="1" value={itemForm.price_micro_p} onChange={(e) => setIF('price_micro_p', e.target.value)} className={inputCls} placeholder="25000" />
              <p className="text-[9px] text-muted-foreground mt-0.5">{t('r4.admin.f_price_hint', 'En la tienda se muestra como Puntos; al comprar se usan primero los puntos recientes en maduración.')}</p>
            </div>
            <div>
              <p className={labelCls}>{t('r4.admin.f_boost', 'Boost aditivo de XP (solo artículos XP)')}</p>
              <Input type="number" step="0.1" min="0" value={itemForm.boost_add} onChange={(e) => setIF('boost_add', e.target.value)} className={inputCls} placeholder="0.5" />
              <p className="text-[9px] text-muted-foreground mt-0.5">{t('r4.admin.f_boost_hint', 'Se suma al multiplicador de XP solo mientras dura el boost; nunca afecta a los Puntos.')}</p>
            </div>
            <div>
              <p className={labelCls}>{t('r4.admin.f_hours', 'Duración del efecto (horas)')}</p>
              <Input type="number" min="1" value={itemForm.duration_hours} onChange={(e) => setIF('duration_hours', e.target.value)} className={inputCls} placeholder="24" />
            </div>
            <div>
              <p className={labelCls}>{t('r4.admin.f_effect', 'Efecto adicional (JSON)')}</p>
              <Input value={itemForm.effect_json} onChange={(e) => setIF('effect_json', e.target.value)} className={inputCls} placeholder='{"mode":"pct","value":0.25}' />
              <p className="text-[9px] text-muted-foreground mt-0.5">{t('r4.admin.f_effect_hint', 'Por ejemplo un acelerador de -25 % o -24 h, o la insignia asignada.')}</p>
            </div>
          </div>
          <label className="flex items-center gap-2 text-[11px] font-bold text-foreground">
            <input type="checkbox" checked={itemForm.is_active} onChange={(e) => setIF('is_active', e.target.checked)} />
            {t('r4.admin.f_active', 'Visible en la tienda digital')}
          </label>
          <Button type="button" onClick={handleSaveItem} disabled={!itemForm.sku.trim() || !itemForm.price_micro_p || busy === 'item'} className="h-9 bg-[#2E4F3E] text-[#F4F1EA] font-black text-xs hover:bg-[#A3C9A8] hover:text-[#1A1612]">
            {busy === 'item' ? <Loader2 size={13} className="mr-1.5 animate-spin" /> : <Save size={13} className="mr-1.5" />}
            {t('r4.admin.save_item', 'Guardar artículo')}
          </Button>
        </div>
      </section>

      {/* ============ SYNC-3 — Canjes realizados por usuarios (Tienda Digital) ============ */}
      <section className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShoppingBag size={18} className="text-[#5b8370] dark:text-[#A3C9A8]" />
            <div>
              <h3 className="text-lg font-extrabold text-foreground">{t('r4.admin.redeems_title', 'Canjes realizados por usuarios (Tienda Digital)')}</h3>
              <p className="text-xs text-muted-foreground">{t('r4.admin.redeems_sub', 'Quién canjeó qué artículo, con qué beneficio, cuántos Puntos y cuándo. Solo lectura para el consejo.')}</p>
            </div>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={fetchRedeems} disabled={redeemsLoading} className="h-8 text-[11px] font-black">
            {redeemsLoading ? <Loader2 size={12} className="mr-1.5 animate-spin" /> : null}
            {t('r4.admin.redeems_refresh', 'Actualizar')}
          </Button>
        </div>
        <Input
          value={redeemsSearch}
          onChange={(e) => setRedeemsSearch(e.target.value)}
          placeholder={t('r4.admin.redeems_search', 'Buscar por @nickname, email o artículo…')}
          className="h-8 text-xs bg-background border-border"
        />
        {(() => {
          const q = redeemsSearch.trim().toLowerCase();
          const rows = q
            ? redeems.filter((r) => [r.nickname, r.email, r.sku, r.title].some((v) => String(v || '').toLowerCase().includes(q)))
            : redeems;
          if (rows.length === 0) {
            return <p className="text-xs text-muted-foreground border border-dashed border-border rounded-xl p-3">{t('r4.admin.redeems_empty', 'Aún no hay canjes de la tienda digital.')}</p>;
          }
          return (
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-muted/50 text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                    <th className="px-3 py-2 font-black">{t('r4.admin.th_user', 'Usuario')}</th>
                    <th className="px-3 py-2 font-black">{t('r4.admin.th_item', 'Artículo canjeado')}</th>
                    <th className="px-3 py-2 font-black">{t('r4.admin.th_kind', 'Beneficio')}</th>
                    <th className="px-3 py-2 font-black">{t('r4.admin.th_points', 'Puntos')}</th>
                    <th className="px-3 py-2 font-black">{t('r4.admin.th_date', 'Fecha/Hora')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-t border-border/60">
                      <td className="px-3 py-2 font-bold">
                        {r.nickname ? `@${r.nickname}` : (r.userId || '—')}
                        {r.email && <span className="block text-[10px] font-normal text-muted-foreground">{r.email}</span>}
                      </td>
                      <td className="px-3 py-2">{r.title}</td>
                      <td className="px-3 py-2 text-muted-foreground"><Badge variant="outline" className="text-[9px]">{r.kindLabel}</Badge></td>
                      <td className="px-3 py-2 font-black tabular-nums text-amber-700 dark:text-amber-400">−{formatNumber(Math.abs(Number(r.p) || 0))} P</td>
                      <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">{r.date ? new Date(r.date).toLocaleString() : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })()}
      </section>

      {/* ============ S3 — Configurador global de recompensas (P/XP), niveles XP, velocidad y curva ============ */}
      <section className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-4">
        <div className="flex items-center gap-2">
          <SlidersHorizontal size={18} className="text-[#5b8370] dark:text-[#A3C9A8]" />
          <div>
            <h3 className="text-lg font-extrabold text-foreground">{t('s3.admin.cfg_title', 'Configurador global de recompensas')}</h3>
            <p className="text-xs text-muted-foreground">{t('s3.admin.cfg_sub', 'Recompensas base en Puntos (P) y XP, tabla de niveles XP, niveles de velocidad (slots 1–4) y curva de permeabilidad del micelio.')}</p>
            <p className="text-[11px] text-amber-600 dark:text-amber-400 font-semibold mt-0.5">{t('s3.admin.cfg_impact', 'Impacto: todos los parámetros se ajustan en vivo desde la base de datos, sin redesplegar código; cada guardado queda registrado en la auditoría. Subir de nivel nunca otorga Puntos.')}</p>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {RULE_KEYS_NUM.map((k) => (
            <div key={k}>
              <p className={labelCls}>{t(`s3.admin.${k === 'fgo_genesis_quest_reward_p' ? 'f_genesis_p' : k === 'fgo_genesis_quest_reward_xp' ? 'f_genesis_xp' : k === 'fgo_profile_complete_reward_p' ? 'f_profile_p' : k === 'fgo_profile_complete_reward_xp' ? 'f_profile_xp' : 'f_daily_xp'}`)}</p>
              <Input type="number" min="0" step="0.5" value={cfgForm[k]} onChange={(e) => setCF(k, e.target.value)} className={inputCls} />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-2">
          {RULE_KEYS_JSON.map((k) => (
            <div key={k}>
              <p className={labelCls}>{t(`s3.admin.${k === 'fgo_xp_levels_table' ? 'f_levels_json' : k === 'fgo_tier_thresholds' ? 'f_tiers_json' : 'f_curve_json'}`)}</p>
              <textarea
                value={cfgForm[k]}
                onChange={(e) => setCF(k, e.target.value)}
                rows={5}
                spellCheck={false}
                className="w-full rounded-md border border-border bg-background px-2 py-1.5 font-mono text-[10px] leading-relaxed"
              />
              <p className="text-[9px] text-muted-foreground mt-0.5">{t(`s3.admin.${k === 'fgo_xp_levels_table' ? 'f_levels_hint' : k === 'fgo_tier_thresholds' ? 'f_tiers_hint' : 'f_curve_hint'}`)}</p>
            </div>
          ))}
        </div>
        <Button type="button" onClick={handleSaveConfig} disabled={busy === 'cfg'} className="h-9 bg-[#2E4F3E] text-[#F4F1EA] font-black text-xs hover:bg-[#A3C9A8] hover:text-[#1A1612]">
          {busy === 'cfg' ? <Loader2 size={13} className="mr-1.5 animate-spin" /> : <Save size={13} className="mr-1.5" />}
          {t('s3.admin.cfg_save', 'Guardar configuración global')}
        </Button>
      </section>

      {/* ============ S3 — Auditoría de Puntos (P) y XP entregados por usuario ============ */}
      <section className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ScrollText size={18} className="text-[#5b8370] dark:text-[#A3C9A8]" />
            <div>
              <h3 className="text-lg font-extrabold text-foreground">{t('s3.admin.audit_title', 'Auditoría de Puntos y XP entregados')}</h3>
              <p className="text-xs text-muted-foreground">{t('s3.admin.audit_sub', 'Últimos lotes de Puntos creados: usuario, origen, Puntos (P), estado y XP actual. Solo lectura para el consejo.')}</p>
            </div>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={handleLoadRewards} disabled={busy === 'audit'} className="h-8 text-[11px] font-black">
            {busy === 'audit' ? <Loader2 size={12} className="mr-1.5 animate-spin" /> : null}
            {t('s3.admin.audit_refresh', 'Actualizar auditoría')}
          </Button>
        </div>
        {rewards.length === 0 ? (
          <p className="text-xs text-muted-foreground border border-dashed border-border rounded-xl p-3">{t('s3.admin.audit_empty', 'Aún no hay recompensas registradas.')}</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-muted/50 text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-3 py-2 font-black">{t('s3.admin.th_user', 'Usuario')}</th>
                  <th className="px-3 py-2 font-black">{t('s3.admin.th_source', 'Origen')}</th>
                  <th className="px-3 py-2 font-black">{t('s3.admin.th_points', 'Puntos (P)')}</th>
                  <th className="px-3 py-2 font-black">{t('s3.admin.th_state', 'Estado')}</th>
                  <th className="px-3 py-2 font-black">{t('s3.admin.th_xp', 'XP actual')}</th>
                  <th className="px-3 py-2 font-black">{t('s3.admin.th_date', 'Fecha')}</th>
                </tr>
              </thead>
              <tbody>
                {rewards.map((r) => (
                  <tr key={r.lot_id} className="border-t border-border/60">
                    <td className="px-3 py-2 font-bold">{r.nickname ? `@${r.nickname}` : (r.name || r.user_id)}</td>
                    <td className="px-3 py-2 text-muted-foreground">{r.source_type}</td>
                    <td className="px-3 py-2 font-black tabular-nums">{formatNumber(Number(r.points_p) || 0)} P</td>
                    <td className="px-3 py-2"><Badge variant="outline" className="text-[9px]">{t(LOT_STATE_KEY[r.state] || 'dashboard.points_card.maturing')}</Badge></td>
                    <td className="px-3 py-2 tabular-nums">{formatNumber(Number(r.xp_actual) || 0)}</td>
                    <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">{r.earned_at ? new Date(r.earned_at).toLocaleString() : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

export default R4GamificationAdmin;
