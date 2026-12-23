import React, { useCallback, useEffect, useMemo, useState } from 'react';
import SectionIntro from '@/components/sections/SectionIntro';
import XpProgressionPanel from '@/components/sections/XpProgressionPanel';
import { useTranslation } from 'react-i18next';
import { motion, useReducedMotion } from 'framer-motion';
import { Loader2, Layers, Lock, Check, Timer, Gauge, ShieldCheck, Sparkles } from 'lucide-react';
import { supabase } from '@/lib/customSupabaseClient';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { ruleJson } from '@/utils/phase95SystemConfig';

// C3 — formato de cuenta atrás para la maduración de slots
const fmtDur = (ms) => {
  const totalMin = Math.floor(ms / 60000);
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  if (d > 0) return `${d} d ${h} h`;
  if (h > 0) return `${h} h ${m} min`;
  return `${m} min`;
};

// C3 — categoría FGO del nodo según su código de catálogo
const nodeCategory = (code = '') => {
  if (code.startsWith('myzel_degree')) return 'myzel';
  if (code.startsWith('satellite')) return 'satellite';
  if (code.startsWith('governance')) return 'governance';
  return 'other';
};
const CAT_ORDER = ['myzel', 'satellite', 'governance', 'other'];

/**
 * C3 — Árbol de desbloqueos FGO (antes Skill-Tree de pilares):
 *  - XP y nivel desde get_user_xp_and_progression_summary() + get_effective_xp_multiplier()
 *  - catálogo unlock_nodes_catalog, slots 1-4 paralelos (user_unlock_slots)
 *    y desbloqueos permanentes (user_completed_unlocks, protección permanente)
 *  - RPCs start_unlock_slot / claim_unlock_slot / abandon_unlock_slot
 *  - realtime + foco sobre unlock_nodes_catalog, user_unlock_slots,
 *    user_completed_unlocks y system_rules_config (edición admin en vivo)
 */
const SkillTreeSection = () => {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { toast } = useToast();
  const shouldReduceMotion = useReducedMotion();
  const { config, isEarlyAccess } = useSystemConfig();
  const flags = ruleJson(config, 'ui_feature_flags', {}) || {};
  const slotsEnabled = flags.fgo_unlock_slots_enabled !== false;

  const [summary, setSummary] = useState(null);
  const [mult, setMult] = useState(null);
  const [nodes, setNodes] = useState([]);
  const [slots, setSlots] = useState([]);
  const [done, setDone] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [pick, setPick] = useState({});
  const [nowTs, setNowTs] = useState(Date.now());

  const fetchAll = useCallback(async () => {
    if (!user?.id) { setLoading(false); return; }
    try {
      const [sumRes, multRes, nodesRes, slotsRes, doneRes] = await Promise.all([
        supabase.rpc('get_user_xp_and_progression_summary'),
        supabase.rpc('get_effective_xp_multiplier', { p_user_id: user.id }),
        supabase.from('unlock_nodes_catalog').select('id,code,title_es,title_de,description_es,description_de,xp_reward,min_level,duration_hours,is_active').eq('is_active', true).order('min_level', { ascending: true }).order('code', { ascending: true }),
        supabase.from('user_unlock_slots').select('slot_index,node_id,state,mode,tasks_done,timer_started_at,started_at,maturing_ends_at,is_grandfathered').eq('user_id', user.id),
        supabase.from('user_completed_unlocks').select('node_id').eq('user_id', user.id),
      ]);
      setSummary(sumRes.error ? null : sumRes.data);
      setMult(multRes.error ? null : multRes.data);
      setNodes(Array.isArray(nodesRes.data) ? nodesRes.data : []);
      setSlots(Array.isArray(slotsRes.data) ? slotsRes.data : []);
      setDone(new Set((doneRes.data || []).map((r) => r.node_id)));
    } catch (e) {
      console.warn('[SkillTree C3]', e?.message || e);
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  // C3 — realtime + foco: catálogo de nodos, slots, completados y reglas de sistema
  useEffect(() => {
    if (!user?.id) return undefined;
    const onFocus = () => fetchAll();
    window.addEventListener('focus', onFocus);
    const ch = supabase.channel('c3_skilltree_sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'user_unlock_slots', filter: `user_id=eq.${user.id}` }, fetchAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'user_completed_unlocks', filter: `user_id=eq.${user.id}` }, fetchAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'unlock_nodes_catalog' }, fetchAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'system_rules_config' }, fetchAll)
      .subscribe();
    const iv = setInterval(() => setNowTs(Date.now()), 30000);
    return () => { window.removeEventListener('focus', onFocus); supabase.removeChannel(ch); clearInterval(iv); };
  }, [user?.id, fetchAll]);

  const handleStart = async (slotIndex) => {
    const nodeId = pick[slotIndex];
    if (!nodeId || busy) return;
    setBusy(slotIndex);
    try {
      const { error } = await supabase.rpc('start_unlock_slot', { p_slot_index: slotIndex, p_node_id: nodeId });
      if (error) throw error;
      toast({ title: t('c3.tree.started', 'Slot en marcha'), className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]' });
      await fetchAll();
    } catch (err) {
      toast({ variant: 'destructive', title: t('c3.tree.err', 'No se pudo actualizar el slot'), description: err?.message || String(err) });
    } finally { setBusy(''); }
  };

  const handleAbandon = async (slotIndex) => {
    if (busy) return;
    setBusy(slotIndex);
    try {
      const { error } = await supabase.rpc('abandon_unlock_slot', { p_slot_index: slotIndex });
      if (error) throw error;
      toast({ title: t('c3.tree.abandoned', 'Slot liberado'), className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]' });
      await fetchAll();
    } catch (err) {
      toast({ variant: 'destructive', title: t('c3.tree.err', 'No se pudo actualizar el slot'), description: err?.message || String(err) });
    } finally { setBusy(''); }
  };

  const handleClaim = async (slotIndex) => {
    if (busy) return;
    setBusy(slotIndex);
    try {
      const { error } = await supabase.rpc('claim_unlock_slot', { p_slot_index: slotIndex });
      if (error) throw error;
      toast({ title: t('c3.tree.claimed', 'Nodo desbloqueado de forma permanente'), className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]' });
      await fetchAll();
    } catch (err) {
      toast({ variant: 'destructive', title: t('c3.tree.err', 'No se pudo actualizar el slot'), description: err?.message || String(err) });
    } finally { setBusy(''); }
  };

  const level = Number(summary?.xp_level ?? mult?.level ?? 1);
  const xp = Number(summary?.xp ?? mult?.total_xp ?? 0);
  const fEff = Number(mult?.f_eff ?? summary?.effective_multiplier?.f_eff ?? 1);
  const allowedSlots = Math.min(4, Math.max(1, Number(mult?.allowed_slots) || 1));
  const slotsByIndex = {};
  slots.forEach((s) => { slotsByIndex[s.slot_index] = s; });
  // C3 — i18n de nodos: primero la columna del idioma si la fila de BD la trae
  // (es/de hoy; en/fr si /admin añade columnas), si no la traducción del locale
  // por code (c3.tree.nodes.<code>); último recurso es/de (nodos nuevos sin locale).
  const lang = (i18n.language || 'es').split('-')[0];
  const nodeField = (n, field) => n[`${field}_${lang}`]
    || t(`c3.tree.nodes.${n.code}.${field === 'title' ? 'title' : 'desc'}`, { defaultValue: '' })
    || n[`${field}_es`]
    || n[`${field}_de`]
    || (field === 'title' ? n.code : '');
  const nodeTitle = (n) => nodeField(n, 'title');
  const nodeDesc = (n) => nodeField(n, 'desc');

  const nodesByCat = useMemo(() => {
    const m = { myzel: [], satellite: [], governance: [], other: [] };
    nodes.forEach((n) => { (m[nodeCategory(n.code)] || m.other).push(n); });
    return m;
  }, [nodes]);

  if (loading) return <div className="h-64 flex justify-center items-center"><Loader2 className="w-10 h-10 animate-spin text-gold" /></div>;

  return (
    <div className="relative w-full overflow-hidden rounded-3xl shadow-sm bg-transparent border border-border">
      <div className="p-5 md:p-8 space-y-6">
        <SectionIntro id="skilltree" />
        <div className="flex items-center gap-3 mb-2">
          <div className="p-2.5 bg-gradient-gold-brand shadow-glow-brand rounded-xl text-[#063127]">
            <Layers className="w-5 h-5 md:w-6 md:h-6" />
          </div>
          <div>
            <h2 className="text-xl md:text-2xl font-bold text-foreground">{t('c3.tree.title', 'Árbol de desbloqueos')}</h2>
            <p className="text-xs md:text-sm text-muted-foreground">
              {isEarlyAccess
                ? t('c3.tree.subtitle_ea', 'Nivel XP {{level}} · {{xp}} XP · multiplicador ×{{f}} · {{slots}} de 4 slots · desbloqueos gratuitos', { level, xp, f: fEff.toFixed(2), slots: allowedSlots })
                : t('c3.tree.subtitle', 'Nivel XP {{level}} · {{xp}} XP · multiplicador ×{{f}} · {{slots}} de 4 slots · {{shares}} participaciones computables', { level, xp, f: fEff.toFixed(2), slots: allowedSlots, shares: Number(mult?.computable_shares ?? mult?.anteile_total ?? 0) })}
            </p>
          </div>
        </div>

        {/* EA13 — la tabla de progresión XP vive SOLO aquí (/dashboard/skilltree);
            en early_access explica solo niveles XP y desbloqueos gratuitos,
            en production muestra la tabla FGO completa (ver XpProgressionPanel) */}
        <XpProgressionPanel />

        {/* EA12 — banner Pionero EA retirado de SkillTree (vive SOLO en DashboardSection);
            la esclusa externa, SOLO en /dashboard/cofounders */}

        {slotsEnabled && (
          <section aria-labelledby="c3-tree-slots" className="rounded-2xl border border-border bg-muted/20 p-4 md:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <p id="c3-tree-slots" className="text-[10px] font-black uppercase tracking-[0.22em] text-[#5b8370] dark:text-[#A3C9A8] inline-flex items-center gap-1.5">
                <Gauge size={12} /> {t('c3.tree.overline', 'Desbloqueos del micelio (en vivo)')}
              </p>
              <span className="text-sm font-black tabular-nums text-foreground">×{fEff.toFixed(2)} XP</span>
            </div>
            {isEarlyAccess ? (
            <p className="text-[11px] text-muted-foreground mb-3">
              {t('c3.tree.slot_what_ea', '¿Qué es un slot? Tu espacio activo para desbloquear una habilidad del árbol.')}
            </p>
            ) : (
            <p className="text-[11px] text-muted-foreground mb-3">
              {t('c3.tree.only_xp', 'Los desbloqueos otorgan solo XP; nunca Puntos.')}
            </p>
            )}

            <h3 className="text-sm font-black text-foreground mb-1 inline-flex items-center gap-1.5">
              <Layers size={14} /> {t('c3.tree.slots_title', 'Slots de desbloqueo en paralelo ({{n}} de 4)', { n: allowedSlots })}
            </h3>
            {isEarlyAccess ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-3 text-[11px] font-bold text-foreground">
              <p className="rounded-lg bg-muted/40 border border-border px-2.5 py-1.5">{t('c3.tree.step1_ea', '1) Elige una habilidad y ponla en tu slot libre.')}</p>
              <p className="rounded-lg bg-muted/40 border border-border px-2.5 py-1.5">{t('c3.tree.step2_ea', '2) Suma el XP pedido y espera su tiempo.')}</p>
              <p className="rounded-lg bg-muted/40 border border-border px-2.5 py-1.5">{t('c3.tree.step3_ea', '3) Reclámala con un clic: queda activa y tu slot se libera.')}</p>
            </div>
            ) : (
            <p className="text-[11px] text-muted-foreground mb-3">
              {t('c3.tree.slots_sub', 'Cada nodo avanza con sus misiones y con el temporizador a la vez.')}
            </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
              {[1, 2, 3, 4].map((idx) => {
                const slot = slotsByIndex[idx];
                const state = slot?.state || 'EMPTY';
                const node = slot?.node_id ? nodes.find((n) => n.id === slot.node_id) : null;
                const allowed = idx <= allowedSlots;
                const remainingMs = slot?.maturing_ends_at ? Math.max(0, new Date(slot.maturing_ends_at).getTime() - nowTs) : null;
                const ready = state === 'READY_TO_CLAIM' || (state === 'ACTIVE' && slot?.tasks_done === true && remainingMs === 0);
                return (
                  <div key={idx} className={cn('rounded-2xl border p-3 flex flex-col', state === 'EMPTY' ? 'border-dashed border-border bg-muted/30' : 'border-[#A3C9A8]/50 bg-[#A3C9A8]/5')}>
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">{t('c3.tree.slot', 'Slot {{n}}', { n: idx })}</span>
                      {!allowed && <Lock size={12} className="text-muted-foreground" />}
                    </div>
                    {state === 'EMPTY' && allowed && (
                      <>
                        <select
                          value={pick[idx] || ''}
                          onChange={(e) => setPick((p) => ({ ...p, [idx]: e.target.value }))}
                          className="mt-2 w-full h-8 rounded-lg border border-border bg-background px-2 text-[11px] font-bold"
                          aria-label={t('c3.tree.choose', 'Elegir nodo para el slot {{n}}', { n: idx })}
                        >
                          <option value="">{t('c3.tree.choose_empty', 'Elegir nodo…')}</option>
                          {nodes
                            .filter((n) => !done.has(n.id) && Number(n.min_level || 1) <= level)
                            .map((n) => (
                              <option key={n.id} value={n.id}>{nodeTitle(n)} · +{n.xp_reward || 0} XP</option>
                            ))}
                        </select>
                        <Button type="button" size="sm" disabled={!pick[idx] || !!busy} onClick={() => handleStart(idx)} className="mt-2 h-8 w-full bg-[#063127] text-white text-[11px] font-black hover:bg-[#5b8370]">
                          {busy === idx ? <Loader2 size={12} className="animate-spin" /> : t('c3.tree.start', 'Empezar')}
                        </Button>
                      </>
                    )}
                    {state === 'EMPTY' && !allowed && (
                      <p className="mt-2 text-[10px] text-muted-foreground">
                        {isEarlyAccess && idx >= 2
                          ? t('ea2.slots.opens_with_eg', 'Este slot se abre con la futura cooperativa.')
                          : t('c3.tree.locked_slot', 'Este slot se desbloquea al subir tu etapa de participaciones (pagadas + reservadas).')}
                      </p>
                    )}
                    {state !== 'EMPTY' && node && (
                      <>
                        <p className="mt-2 text-xs font-black text-foreground leading-tight">{nodeTitle(node)}</p>
                        <p className="text-[10px] text-muted-foreground mt-1">
                          {t('c3.tree.tasks', 'Misiones: {{state}}', { state: slot?.tasks_done ? t('c3.tree.tasks_done', 'hechas') : t('c3.tree.tasks_pending', 'pendientes') })}
                        </p>
                        {state === 'ACTIVE' && remainingMs !== null && (
                          <p className="text-[10px] text-muted-foreground inline-flex items-center gap-1 mt-0.5">
                            <Timer size={11} /> {isEarlyAccess ? t('c3.tree.timer_ea', 'Quedan {{time}}', { time: fmtDur(remainingMs) }) : t('c3.tree.timer', 'Maduración: {{time}}', { time: fmtDur(remainingMs) })}
                          </p>
                        )}
                        {ready ? (
                          <Button type="button" size="sm" onClick={() => handleClaim(idx)} disabled={!!busy} className="mt-2 h-8 w-full bg-gradient-gold-brand text-[#063127] text-[11px] font-black hover:brightness-110">
                            {busy === idx ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} className="mr-1" />}
                            {t('c3.tree.claim', 'Reclamar')}
                          </Button>
                        ) : state === 'ACTIVE' ? (
                          <Button type="button" size="sm" variant="outline" onClick={() => handleAbandon(idx)} disabled={!!busy} className="mt-2 h-8 w-full text-[11px] font-black border-border hover:border-rose-400/50 hover:text-rose-500">
                            {t('c3.tree.abandon', 'Cancelar')}
                          </Button>
                        ) : null}
                        <p className="text-[9px] text-muted-foreground mt-1.5">
                          {t('c3.tree.xp_reward', '+{{xp}} XP al completarlo (solo XP, 0 Puntos)', { xp: node.xp_reward || 0 })}
                        </p>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
            {done.size > 0 && (
              <p className="mt-3 text-[10px] font-bold text-[#2E4F3E] dark:text-[#A3C9A8] inline-flex items-center gap-1.5">
                <ShieldCheck size={12} />
                {t('c3.tree.bestand', 'Protección permanente: los nodos ya desbloqueados ({{n}}) jamás se vuelven a bloquear.', { n: done.size })}
              </p>
            )}
          </section>
        )}

        {/* Catálogo de nodos por categoría FGO */}
        <section aria-labelledby="c3-tree-catalog" className="rounded-2xl border border-border bg-card p-4 md:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <p id="c3-tree-catalog" className="text-[10px] font-black uppercase tracking-[0.22em] text-[#5b8370] dark:text-[#A3C9A8] inline-flex items-center gap-1.5">
                <Sparkles size={12} /> {t('c3.tree.catalog_title', 'Catálogo de nodos')}
              </p>
              {!isEarlyAccess && (
              <p className="text-[11px] text-muted-foreground mt-0.5">{t('c3.tree.catalog_sub', 'Editado en vivo desde el consejo; los cambios llegan al instante.')}</p>
              )}
            </div>
          </div>
          {nodes.length === 0 && (
            <p className="text-xs text-muted-foreground border border-dashed border-border rounded-2xl p-4 text-center">
              {t('c3.tree.empty_nodes', 'Aún no hay nodos activos en el catálogo.')}
            </p>
          )}
          {CAT_ORDER.map((cat) => {
            const list = nodesByCat[cat] || [];
            if (list.length === 0) return null;
            return (
              <div key={cat} className="mb-4 last:mb-0">
                <h3 className="text-xs font-black text-foreground mb-2">{t(`c3.tree.cat_${cat}`, cat)}</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {list.map((n) => {
                    const completed = done.has(n.id);
                    const inSlot = slots.some((s) => s.node_id === n.id && s.state !== 'EMPTY');
                    return (
                      <motion.div
                        key={n.id}
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        className={cn('rounded-2xl border p-3.5 flex flex-col', completed ? 'border-[#A3C9A8]/60 bg-[#A3C9A8]/5' : 'border-border bg-muted/20')}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-black text-foreground">{nodeTitle(n)}</span>
                          <div className="flex gap-1 shrink-0">
                            <Badge variant="outline" className="text-[9px]">+{n.xp_reward || 0} XP</Badge>
                            <Badge variant="outline" className="text-[9px]">{t('c3.tree.level_min', 'Nivel mínimo {{n}}', { n: n.min_level || 1 })}</Badge>
                            {completed && (
                              <Badge className="bg-[#2E4F3E] text-[#F4F1EA] border-0 text-[9px] font-bold inline-flex items-center gap-1">
                                <Check size={10} /> {t('c3.tree.node_done', 'Desbloqueado permanente')}
                              </Badge>
                            )}
                            {!completed && inSlot && (
                              <Badge variant="outline" className="text-[9px] border-gold/40 text-gold">{t('r4.slots.slot', 'Slot {{n}}', { n: slots.find((s) => s.node_id === n.id)?.slot_index || '?' })}</Badge>
                            )}
                          </div>
                        </div>
                        {nodeDesc(n) && <p className="text-[11px] text-muted-foreground mt-1 leading-snug">{nodeDesc(n)}</p>}
                      </motion.div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </section>
      </div>
    </div>
  );
};

export default SkillTreeSection;
