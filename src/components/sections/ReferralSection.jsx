import React, { useCallback, useEffect, useMemo, useState } from 'react';
import SectionIntro from '@/components/sections/SectionIntro';
import XpProgressionPanel from '@/components/sections/XpProgressionPanel';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Users, Gift, TrendingUp, Loader2, Lock, Unlock, Zap, Sparkles, Radio, Link2, Gauge, RefreshCw, Send, Check, XCircle, HeartHandshake } from 'lucide-react';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useFinancial } from '@/contexts/FinancialContext';
import { supabase } from '@/lib/customSupabaseClient';
import MyzelGiftPanel from '@/components/sections/MyzelGiftPanel';
import LandDollarCard from '@/components/myzel/LandDollarCard';
import { useTranslation } from 'react-i18next';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { useToast } from '@/components/ui/use-toast';
import { formatNumber, cn } from '@/lib/utils';
import {
  getMyzel2dGraph, unlockMyzelGradeLifo, fetchActiveSubscription,
} from '@/services/phase6Service';
import {
  GRADE_UNLOCK, UNLOCK_DISCOUNT_PCT, UNLOCK_DAYS, GUARANTEE_MULTIPLIER, HARD_CAP_MULTIPLIER,
  unlockPrice, guaranteeTarget, hardCapTarget, guaranteeProgressPct, canUnlockGrade, gradeUnlockCfg,
} from '@/utils/phase6WalletTruequeGovernance';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { ruleJson } from '@/utils/phase95SystemConfig';
import { resolveQrCode, fetchPartnerPublicMeta } from '@/services/phygitalService';
import { Input } from '@/components/ui/input';

// ---------------------------------------------------------------
// Grafo 2D SVG (zero WebGL): anillos concéntricos por grado 1-4
// ---------------------------------------------------------------
const VIEW_W = 880;
const VIEW_H = 620;
const CX = 440;
const CY = 310;
const RING_RADII = [76, 132, 188, 244];
const SLOTS_PER_RING = [6, 8, 10, 12];
const RING_OFFSETS = [0, 22, 45, 12];

const polar = (cx, cy, r, angleDeg) => {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
};
const slotAngle = (grade, idx) => -90 + RING_OFFSETS[grade - 1] + idx * (360 / SLOTS_PER_RING[grade - 1]);

function Myzel2DGraph({ graph, gradeFilter, onSelectNode, selectedNodeId }) {
  const { t } = useTranslation();
  const shouldReduceMotion = useReducedMotion();
  const nodes = (graph?.nodes || []).filter((n) => gradeFilter === 'all' || n.grade === gradeFilter);
  const nodeIds = new Set(nodes.map((n) => n.peer_id));
  const edges = (graph?.edges || []).filter((e) => nodeIds.has(e.from) && nodeIds.has(e.to));

  // Agrupar nodos por grado para repartirlos en slots
  const byGrade = useMemo(() => {
    const m = { 1: [], 2: [], 3: [], 4: [] };
    nodes.forEach((n) => { if (m[n.grade]) m[n.grade].push(n); });
    return m;
  }, [nodes]);

  const positioned = useMemo(() => {
    const out = [];
    for (const g of [1, 2, 3, 4]) {
      const list = byGrade[g] || [];
      list.forEach((n, i) => {
        const a = slotAngle(g, i);
        const p = polar(CX, CY, RING_RADII[g - 1], a);
        out.push({ ...n, x: p.x, y: p.y });
      });
    }
    return out;
  }, [byGrade]);

  const self = graph?.self || {};
  const selfBright = Math.max(20, Math.min(100, Number(self.brightness_pct) || 100));
  const haloR = 26 + (selfBright / 100) * 22;

  return (
    <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} className="w-full h-auto select-none" role="img" aria-label={t('phase6.myzel.graph_aria', 'Grafo 2D del micelio: 4 grados de vecindad')}>
      <defs>
        <radialGradient id="halo-self" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#A3C9A8" stopOpacity="0.85" />
          <stop offset="60%" stopColor="#2E4F3E" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#2E4F3E" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Anillos concéntricos interactivos */}
      {[1, 2, 3, 4].map((g) => (
        <g key={g}>
          <circle
            cx={CX} cy={CY} r={RING_RADII[g - 1]}
            fill={gradeFilter === g ? 'rgba(163,201,168,0.08)' : 'none'}
            stroke={gradeFilter === g ? '#A3C9A8' : 'rgba(163,201,168,0.22)'}
            strokeDasharray="4 6"
            strokeWidth={gradeFilter === g ? 1.6 : 1}
          />
          <text x={CX} y={CY - RING_RADII[g - 1] - 8} textAnchor="middle" fill={gradeFilter === g ? '#A3C9A8' : 'rgba(163,201,168,0.55)'} fontSize="11" fontWeight="800">
            {t('phase6.myzel.grade_n', 'Grado {{n}}', { n: g })}
          </text>
        </g>
      ))}

      {/* Aristas */}
      {edges.map((e, i) => {
        const a = positioned.find((n) => n.peer_id === e.from);
        const b = positioned.find((n) => n.peer_id === e.to);
        if (!a || !b) return null;
        return (
          <line
            key={i}
            x1={a.x} y1={a.y} x2={b.x} y2={b.y}
            stroke={e.kind === 'anastomosis' ? '#cf9c2a' : 'rgba(163,201,168,0.35)'}
            strokeWidth={e.kind === 'anastomosis' ? 1.8 : 1.2}
            strokeDasharray={e.kind === 'anastomosis' ? 'none' : '3 4'}
          />
        );
      })}

      {/* Nodos de los 4 grados */}
      {positioned.map((n) => {
        const bright = Math.max(20, Math.min(100, Number(n.brightness_pct) || 100));
        const r = 7 + (bright / 100) * 6;
        const isSel = selectedNodeId === n.peer_id;
        const gradeState = (graph?.grades || []).find((g) => g.grade === n.grade);
        const closed = gradeState && !gradeState.open;
        return (
          <g key={n.peer_id} onClick={() => onSelectNode?.(n)} className="cursor-pointer">
            <title>{`${n.handle} · ${t('phase6.myzel.grade_n', 'Grado {{n}}', { n: n.grade })} · ${bright}% · ${n.membership_stage}${n.active ? '' : ' · inactivo'}`}</title>
            {closed && (
              <motion.circle
                cx={n.x} cy={n.y} r={r + 7}
                fill="none" stroke="rgba(139,133,119,0.7)" strokeWidth="1.5"
                initial={false}
                animate={shouldReduceMotion ? undefined : { r: [r + 5, r + 11, r + 5], opacity: [0.9, 0.2, 0.9] }}
                transition={shouldReduceMotion ? undefined : { duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
              />
            )}
            <circle
              cx={n.x} cy={n.y} r={r}
              fill={closed ? '#8B8577' : `rgba(163,201,168,${0.35 + (bright / 100) * 0.65})`}
              stroke={isSel ? '#fef1a7' : 'rgba(26,22,18,0.6)'} strokeWidth={isSel ? 2.5 : 1}
            />
            <text x={n.x} y={n.y + r + 11} textAnchor="middle" fill="rgba(244,241,234,0.85)" fontSize="9.5" fontWeight="700">
              {n.handle}
            </text>
          </g>
        );
      })}

      {/* Nodo central con halo proporcional al brillo */}
      <g>
        <circle cx={CX} cy={CY} r={haloR + 14} fill="url(#halo-self)" />
        <motion.circle
          cx={CX} cy={CY} r={haloR}
          fill="#2E4F3E" stroke="#A3C9A8" strokeWidth="2"
          animate={shouldReduceMotion ? undefined : { scale: [1, 1.05, 1] }}
          transition={shouldReduceMotion ? undefined : { duration: 3.2, repeat: Infinity, ease: 'easeInOut' }}
          style={{ transformOrigin: `${CX}px ${CY}px` }}
        />
        <text x={CX} y={CY + 4} textAnchor="middle" fill="#F4F1EA" fontSize="12" fontWeight="900">
          {self.handle || 'Tú'}
        </text>
        <text x={CX} y={CY + haloR + 14} textAnchor="middle" fill="#A3C9A8" fontSize="10" fontWeight="800">
          {selfBright}% · {t('phase6.myzel.grade_n', 'Grado {{n}}', { n: self.open_grades || 1 })}{t('phase6.myzel.open_suffix', ' abiertos')}
        </text>
      </g>
    </svg>
  );
}

// ---------------------------------------------------------------
// Sección Myzel (ReferralSection) — Fase 6
// ---------------------------------------------------------------
const ReferralSection = () => {
  const { user, profile, loading: authLoading } = useAuth();
  const { t } = useTranslation();
  const { toast } = useToast();
  const { userTier, landDollar, loading: financialLoading, pillarLevels } = useFinancial();
  // Fase 9.5 — precios/multiplicadores Dual-Unlocking en vivo desde grade_unlock_prices
  const { config } = useSystemConfig();
  const unlockCfg = gradeUnlockCfg(config);
  const GRADE_TABLE = unlockCfg.grades;
  const DAYS = unlockCfg.days;
  const GMULT = unlockCfg.minGuaranteeMult;
  const HMULT = unlockCfg.hardCapMult;

  const [graph, setGraph] = useState(null);
  const [graphLoading, setGraphLoading] = useState(true);
  const [gradeFilter, setGradeFilter] = useState('all');
  const [selectedNode, setSelectedNode] = useState(null);
  const [activeSub, setActiveSub] = useState(null);
  const [unlocking, setUnlocking] = useState(null);

  // R4-B — micelio P2P simétrico + permeabilidad (flags vivos desde ui_feature_flags)
  const r4Flags = ruleJson(config, 'ui_feature_flags', {}) || {};
  const p2pEnabled = r4Flags.fgo_symmetric_myzel_enabled !== false;
  const [p2p, setP2p] = useState({ edges: [], handles: {}, perm: 1, maxG1: null, loading: true });
  const [peerInput, setPeerInput] = useState('');
  const [p2pBusy, setP2pBusy] = useState('');
  // S3 — resumen XP/progresión (tabla de niveles + puntos no captados por permeabilidad < 100 %)
  const [xpSummary, setXpSummary] = useState(null);

  const fetchXpSummary = useCallback(async () => {
    if (!user?.id) return;
    try {
      const { data, error } = await supabase.rpc('get_user_xp_and_progression_summary');
      if (!error && data?.ok) setXpSummary(data);
    } catch (err) {
      console.warn('[S3 xp summary]', err?.message || err);
    }
  }, [user?.id]);

  const fetchP2P = useCallback(async () => {
    if (!user?.id) return;
    try {
      const [permRes, maxRes, edgesRes] = await Promise.all([
        supabase.rpc('get_myzel_permeability', { p_user_id: user.id }),
        supabase.rpc('get_max_degree1_contacts', { p_user_id: user.id }),
        supabase.from('mycelium_edges').select('id,user_low_id,user_high_id,origin,status,activated_at').or(`user_low_id.eq.${user.id},user_high_id.eq.${user.id}`),
      ]);
      const edges = Array.isArray(edgesRes.data) ? edgesRes.data : [];
      const peerIds = [...new Set(edges.map((e) => (e.user_low_id === user.id ? e.user_high_id : e.user_low_id)))];
      const handles = {};
      await Promise.all(peerIds.map(async (pid) => {
        const meta = await fetchPartnerPublicMeta(pid).catch(() => null);
        handles[pid] = meta?.nickname ? `@${meta.nickname}` : (((meta?.name || '').split(' ')[0]) || 'socio');
      }));
      setP2p({
        edges,
        handles,
        perm: permRes.error ? 1 : Number(permRes.data ?? 1),
        maxG1: maxRes.error ? null : Number(maxRes.data),
        loading: false,
      });
    } catch (err) {
      console.warn('[R4 Myzel P2P]', err?.message || err);
      setP2p((p) => ({ ...p, loading: false }));
    }
  }, [user?.id]);

  const handleRefreshActivity = async () => {
    if (p2pBusy) return;
    setP2pBusy('refresh');
    try {
      const { data, error } = await supabase.rpc('refresh_myzel_activity', { p_mission_code: 'daily_refresh' });
      if (error) throw error;
      toast({
        title: t('r4.myzel.perm_refreshed', 'Micelio al 100 % de nuevo'),
        description: t('r4.myzel.perm_refreshed_desc', '+{{xp}} XP con tu multiplicador activo. Solo XP, nunca Puntos.', { xp: data?.xp_awarded ?? 10 }),
        className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
      });
      await fetchP2P();
      await fetchXpSummary();
    } catch (err) {
      toast({ variant: 'destructive', title: t('r4.myzel.err', 'No se pudo completar la acción'), description: err?.message || String(err) });
    } finally {
      setP2pBusy('');
    }
  };

  const handleRequestPeer = async () => {
    const code = peerInput.trim().replace(/^@/, '');
    if (!code || p2pBusy) return;
    setP2pBusy('request');
    try {
      const res = await resolveQrCode(code).catch(() => null);
      const targetId = res?.user_id || (/^[0-9a-f-]{36}$/i.test(code) ? code : null);
      if (!targetId) throw new Error('TARGET_NOT_FOUND');
      const { error } = await supabase.rpc('request_peer_connection', { p_target_user_id: targetId });
      if (error) throw error;
      toast({ title: t('r4.myzel.req_sent', 'Solicitud de conexión enviada'), className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]' });
      setPeerInput('');
      await fetchP2P();
    } catch (err) {
      toast({ variant: 'destructive', title: t('r4.myzel.err', 'No se pudo completar la acción'), description: err?.message || String(err) });
    } finally {
      setP2pBusy('');
    }
  };

  const handleRespond = async (edgeId, accept) => {
    if (p2pBusy) return;
    setP2pBusy(edgeId);
    try {
      const { error } = await supabase.rpc('respond_peer_connection', { p_edge_id: edgeId, p_accept: accept });
      if (error) throw error;
      await fetchP2P();
    } catch (err) {
      toast({ variant: 'destructive', title: t('r4.myzel.err', 'No se pudo completar la acción'), description: err?.message || String(err) });
    } finally {
      setP2pBusy('');
    }
  };

  const levelC = Number(pillarLevels?.C) || 1;
  const hasActiveSubscription = !!activeSub;

  const fetchGraph = useCallback(async () => {
    if (!user?.id) return;
    try {
      const [g, sub] = await Promise.all([
        getMyzel2dGraph().catch((e) => { console.warn('[Myzel2D] get_myzel_2d_graph:', e?.message || e); return null; }),
        fetchActiveSubscription(user.id).catch(() => null),
      ]);
      setGraph(g);
      setActiveSub(sub);
    } finally {
      setGraphLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    fetchGraph();
    if (p2pEnabled) { fetchP2P(); fetchXpSummary(); }
    if (!user?.id) return undefined;
    const channel = supabase
      .channel(`myzel2d_${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'myzel_knocking_impulses', filter: `to_user_id=eq.${user.id}` }, fetchGraph)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'myzel_grade_unlocks', filter: `user_id=eq.${user.id}` }, fetchGraph)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'anastomosis_log' }, fetchGraph)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'subscriptions', filter: `user_id=eq.${user.id}` }, fetchGraph)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mycelium_edges' }, fetchP2P)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [user?.id, fetchGraph, fetchP2P, p2pEnabled]);

  const handleUnlock = async (grade) => {
    if (unlocking) return;
    setUnlocking(grade);
    try {
      const res = await unlockMyzelGradeLifo(grade);
      toast({
        title: t('phase6.myzel.unlock_toast_title', 'Grado {{g}} desbloqueado 30 días', { g: grade }),
        description: t('phase6.myzel.unlock_toast_desc', '{{spent}} P gastados · garantía anti-frustración {{guarantee}} P ({{mult}}×) · tope {{cap}} P ({{capMult}}×).', {
          spent: res?.points_spent, guarantee: res?.min_guarantee_target, cap: res?.hard_cap_target, mult: GMULT, capMult: HMULT,
        }),
        className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
      });
      await fetchGraph();
    } catch (err) {
      toast({ variant: 'destructive', title: t('phase6.myzel.unlock_error', 'No se pudo desbloquear'), description: err?.message || String(err) });
    } finally {
      setUnlocking(null);
    }
  };

  if (authLoading || (financialLoading && !user)) {
    return <div className="space-y-6 p-4"><Skeleton className="h-10 w-64 rounded-full" /></div>;
  }

  const knocking = graph?.knocking_impulses || [];
  const grades = graph?.grades || [1, 2, 3, 4].map((g) => ({ grade: g, open: g === 1, via: g === 1 ? 'open' : null }));
  const openGrades = Number(graph?.self?.open_grades) || 1;
  const peerCount = (graph?.nodes || []).length;

  // R4-B — red P2P simétrica (sin jerarquías: todas las aristas son iguales)
  const activeEdges = p2p.edges.filter((e) => e.status === 'ACTIVE');
  const pendingEdges = p2p.edges.filter((e) => e.status === 'PENDING');
  const peerOf = (e) => (e.user_low_id === user?.id ? e.user_high_id : e.user_low_id);
  const permPct = Math.max(0, Math.min(100, Math.round(Number(p2p.perm) * 100)));
  // S3 — puntos no captados en los últimos 7 días por permeabilidad < 100 %
  const missedP = Number(xpSummary?.missed_p_last_7d) || 0;

  return (
    <div className="space-y-8 pb-10">
      <SectionIntro id="myzel" />
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="text-center">
        <h2 className="text-3xl font-bold text-[#053127] dark:text-[#c2d2c1] mb-3">{t('phase6.myzel.title', 'Mi Micelio — Grafo 2D & Dual-Unlocking')}</h2>
        {userTier && <span className="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-[#5b8370]/10 text-[#5b8370] border border-[#5b8370]/20">{userTier.name}</span>}
        <p className="text-muted-foreground max-w-2xl mx-auto mt-2">
          {t('phase6.myzel.subtitle', 'Tu nodo brilla al {{bright}}%. 4 grados de vecindad; los grados cerrados acumulan «impulsos llamando a la puerta».', { bright: graph?.self?.brightness_pct ?? 100 })}
        </p>
      </motion.div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {[
          { title: t('phase6.myzel.stat_nodes', 'Vecinos en 4 grados'), value: peerCount, icon: Users },
          { title: t('phase6.myzel.stat_open', 'Grados abiertos'), value: `${openGrades}/4`, icon: TrendingUp },
          { title: t('phase6.myzel.stat_knocking', 'Impulsos pendientes'), value: knocking.reduce((s, k) => s + (k.points || 0), 0), icon: Gift, suffix: 'P' },
        ].map((stat, index) => {
          const Icon = stat.icon;
          return (
            <motion.div key={stat.title} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.1 }} className="bg-card rounded-xl p-6 shadow-sm border border-border">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-muted-foreground text-sm font-medium uppercase tracking-wide">{stat.title}</p>
                  <p className="text-3xl font-black text-gradient-gold drop-shadow-md mt-1 tabular-nums">
                    {graphLoading ? <Loader2 className="h-6 w-6 animate-spin text-[#5b8370]" /> : `${formatNumber(stat.value)}${stat.suffix || ''}`}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-muted"><Icon className="w-6 h-6 text-emerald-600 dark:text-[#A3C9A8]" /></div>
              </div>
            </motion.div>
          );
        })}
      </div>

      {/* Visualizador 2D + filtros por grado */}
      <section className="rounded-2xl border border-border bg-card p-4 md:p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-[#5b8370] dark:text-[#A3C9A8]">{t('phase6.myzel.graph_overline', 'Fase 6 · Visualizador 2D del Micelio')}</p>
            <h3 className="text-xl font-extrabold text-[#1A1612] dark:text-[#F4F1EA]">{t('phase6.myzel.graph_title', '4 Grados de Vecindad')}</h3>
          </div>
          <div className="flex items-center gap-2" role="group" aria-label={t('phase6.myzel.filter_aria', 'Filtrar por grado')}>
            {['all', 1, 2, 3, 4].map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGradeFilter(g)}
                aria-pressed={gradeFilter === g}
                className={cn(
                  'px-3 py-1.5 rounded-full text-[11px] font-black uppercase tracking-wider border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A3C9A8]',
                  gradeFilter === g
                    ? 'bg-[#2E4F3E] text-[#F4F1EA] border-[#2E4F3E]'
                    : 'bg-transparent text-muted-foreground border-border hover:border-[#A3C9A8]/50'
                )}
              >
                {g === 'all' ? t('phase6.myzel.filter_all', 'Todos') : t('phase6.myzel.grade_n', 'Grado {{n}}', { n: g })}
              </button>
            ))}
          </div>
        </div>

        {(graph?.self?.brightness_pct ?? 100) < 100 && (
          <p className="mb-3 text-[11px] rounded-lg border border-amber-500/30 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 px-3 py-2 inline-flex items-center gap-1.5">
            <Sparkles size={12} />
            {t('phase6.myzel.heal_hint', 'Tu nodo está al {{bright}}%: una misión o una suscripción lo cura al instante al 100%.', { bright: graph?.self?.brightness_pct })}
          </p>
        )}

        <div className="rounded-2xl bg-[#1A1612] p-2 md:p-4 overflow-hidden">
          {graphLoading && !graph ? (
            <div className="flex items-center justify-center h-64 text-[#A3C9A8]/70 text-sm"><Loader2 className="animate-spin mr-2" size={18} /> {t('phase6.myzel.loading', 'Sincronizando tu micelio…')}</div>
          ) : (
            <Myzel2DGraph graph={graph} gradeFilter={gradeFilter} onSelectNode={setSelectedNode} selectedNodeId={selectedNode?.peer_id} />
          )}
        </div>

        {/* Tooltip del nodo seleccionado */}
        <AnimatePresence>
          {selectedNode && (
            <motion.div
              initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}
              className="mt-3 rounded-xl border border-border bg-muted/40 px-4 py-3 text-xs flex flex-wrap items-center gap-x-4 gap-y-1"
            >
              <span className="font-black">{selectedNode.handle}</span>
              <Badge variant="outline" className="text-[10px]">{t('phase6.myzel.grade_n', 'Grado {{n}}', { n: selectedNode.grade })}</Badge>
              <span>{t('phase6.myzel.bright', 'Brillo {{p}}%', { p: selectedNode.brightness_pct })}</span>
              <span className="text-muted-foreground">{selectedNode.membership_stage}{selectedNode.active ? '' : ` · ${t('phase6.myzel.inactive', 'inactivo')}`}</span>
              <button type="button" onClick={() => setSelectedNode(null)} className="ml-auto text-muted-foreground hover:text-foreground font-bold">{t('common.close', 'Cerrar')}</button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Impulsos llamando a la puerta (grados cerrados) */}
        {knocking.length > 0 && (
          <div className="mt-4 space-y-2">
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground inline-flex items-center gap-1.5">
              <Radio size={12} /> {t('phase6.myzel.knocking_title', 'Impulsos llamando a la puerta (grados cerrados)')}
            </p>
            {knocking.map((k) => (
              <div key={k.grade} className="flex items-center gap-3 rounded-xl border border-dashed border-border bg-muted/30 px-4 py-2.5">
                <span className="bio-pulse-dot h-2.5 w-2.5 rounded-full bg-[#8B8577] shrink-0" />
                <span className="text-xs font-bold">{t('phase6.myzel.grade_n', 'Grado {{n}}', { n: k.grade })}</span>
                <span className="text-xs text-muted-foreground">{t('phase6.myzel.knocking_detail', '{{n}} impulsos · {{points}} P acumulados', { n: k.impulses, points: formatNumber(k.points) })}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Dual-Unlocking Grados 2–4 */}
      <section aria-labelledby="dual-unlock" className="rounded-2xl border border-border bg-card p-5 md:p-6 shadow-sm">
        <p id="dual-unlock" className="text-[10px] font-black uppercase tracking-[0.22em] text-[#5b8370] dark:text-[#A3C9A8] mb-1">{t('phase6.myzel.dual_overline', 'Fase 6 · Dual-Unlocking')}</p>
        <h3 className="text-xl font-extrabold text-[#1A1612] dark:text-[#F4F1EA] mb-1">{t('phase6.myzel.dual_title', 'Dos vías para abrir cada grado (cascada G2 → G3 → G4)')}</h3>
        <p className="text-xs text-muted-foreground mb-4">
          {t('phase6.myzel.dual_sub', 'Vía 1: pase temporal de {{days}} días con puntos (-{{pct}}% de descuento). Vía 2: apertura permanente según tu nivel de aliado.', { days: DAYS, pct: UNLOCK_DISCOUNT_PCT })}
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[2, 3, 4].map((grade) => {
            const g = GRADE_TABLE[grade] || GRADE_UNLOCK[grade];
            const state = grades.find((x) => x.grade === grade) || { grade, open: false };
            const price = unlockPrice(grade, hasActiveSubscription, config);
            const check = canUnlockGrade({ grade, levelC, openGrades, hasActiveSubscription }, config);
            const isUnlocking = unlocking === grade;
            return (
              <div key={grade} className={cn('rounded-2xl border p-4 flex flex-col', state.open ? 'border-[#A3C9A8]/60 bg-[#A3C9A8]/5' : 'border-border bg-muted/20')}>
                <div className="flex items-center justify-between">
                  <span className="font-black text-sm inline-flex items-center gap-1.5">
                    {state.open ? <Unlock size={14} className="text-[#2E4F3E] dark:text-[#A3C9A8]" /> : <Lock size={14} className="text-muted-foreground" />}
                    {t('phase6.myzel.grade_n', 'Grado {{n}}', { n: grade })}
                  </span>
                  {state.open && (
                    <Badge className="bg-[#2E4F3E] text-[#F4F1EA] border-0 text-[9px] font-bold">
                      {state.via === 'subscription' ? t('phase6.myzel.via_subscription', 'suscripción') : t('phase6.myzel.via_points', 'pase 30 d')}
                    </Badge>
                  )}
                </div>

                {state.open && state.via === 'points' && (
                  <div className="mt-3">
                    <div className="flex justify-between text-[10px] font-bold text-muted-foreground mb-1">
                      <span>{t('phase6.myzel.guarantee_progress', 'Garantía {{mult}}×: {{got}}/{{target}} P', { got: state.points_received || 0, target: state.min_guarantee_target, mult: GMULT })}</span>
                      <span>{guaranteeProgressPct(state.points_received || 0, state.min_guarantee_target)}%</span>
                    </div>
                    <Progress value={guaranteeProgressPct(state.points_received || 0, state.min_guarantee_target) || 0} className="h-1.5" indicatorClassName="bg-gradient-to-r from-[#2E4F3E] to-[#A3C9A8]" />
                    <p className="text-[9px] text-muted-foreground mt-1">{t('phase6.myzel.cap_note', 'Tope de volumen {{mult}}×: {{cap}} P · expira {{date}}', { cap: state.hard_cap_target, date: state.expires_at ? new Date(state.expires_at).toLocaleDateString() : '—', mult: HMULT })}</p>
                  </div>
                )}

                {!state.open && (
                  <>
                    <div className="mt-3 space-y-1.5 text-[11px]">
                      <p className="flex justify-between"><span className="text-muted-foreground">{t('phase6.myzel.price_base', 'Precio base')}</span><span className="font-black tabular-nums line-through text-muted-foreground/70">{g.base} P</span></p>
                      <p className="flex justify-between">
                        <span className="text-muted-foreground">{t('phase6.myzel.price_sub', 'Con suscripción (-{{pct}}%)', { pct: g.discountPct ?? UNLOCK_DISCOUNT_PCT })}</span>
                        <span className="font-black tabular-nums text-[#2E4F3E] dark:text-[#A3C9A8]">{g.withSubscription} P</span>
                      </p>
                      <p className="flex justify-between"><span className="text-muted-foreground">{t('phase6.myzel.level_needed', 'Nivel Community')}</span><span className="font-bold">{g.levelCRequired}</span></p>
                      <p className="flex justify-between"><span className="text-muted-foreground">{t('phase6.myzel.guarantee', 'Garantía anti-frustración {{mult}}×', { mult: GMULT })}</span><span className="font-bold tabular-nums">{guaranteeTarget(price, config)} P</span></p>
                      <p className="flex justify-between"><span className="text-muted-foreground">{t('phase6.myzel.cap', 'Tope de volumen {{mult}}×', { mult: HMULT })}</span><span className="font-bold tabular-nums">{hardCapTarget(price, config)} P</span></p>
                    </div>
                    <Button
                      onClick={() => handleUnlock(grade)}
                      disabled={!check.ok || isUnlocking}
                      title={!check.ok ? t(`phase6.myzel.reason.${check.reason}`, check.reason) : undefined}
                      className={cn('mt-3 w-full font-black text-xs', check.ok ? 'bg-gradient-to-b from-[#A3C9A8] to-[#2E4F3E] text-[#1A1612] hover:brightness-110' : 'opacity-60')}
                    >
                      {isUnlocking ? <Loader2 size={13} className="mr-1.5 animate-spin" /> : <Zap size={13} className="mr-1.5" />}
                      {t('phase6.myzel.unlock_cta', 'Pase {{days}} d · {{price}} P', { price, days: DAYS })}
                    </Button>
                    {!check.ok && (
                      <p className="mt-1.5 text-[9px] text-amber-600 dark:text-amber-400 font-semibold">
                        {check.reason === 'LEVEL_REQUIREMENT_NOT_MET'
                          ? t('phase6.myzel.reason.level', 'Necesitas Nivel Community {{n}}', { n: check.needLevel })
                          : t('phase6.myzel.reason.cascade', 'Requiere primero el Grado {{n}} abierto', { n: check.needGrade })}
                      </p>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* R4-B — Red P2P simétrica + permeabilidad del micelio */}
      {p2pEnabled && (
        <section aria-labelledby="r4-p2p" className="rounded-2xl border border-border bg-card p-5 md:p-6 shadow-sm">
          <p id="r4-p2p" className="text-[10px] font-black uppercase tracking-[0.22em] text-[#5b8370] dark:text-[#A3C9A8] mb-1 inline-flex items-center gap-1.5">
            <Link2 size={12} /> {t('r4.myzel.p2p_overline', 'Micelio entre iguales')}
          </p>
          <h3 className="text-xl font-extrabold text-[#1A1612] dark:text-[#F4F1EA] mb-1">{t('r4.myzel.p2p_title', 'Tu red directa, sin jerarquías')}</h3>
          <p className="text-xs text-muted-foreground mb-4">
            {t('r4.myzel.p2p_sub', 'Todas las conexiones valen lo mismo: no hay aliados de nivel superior ni inferior, solo conexiones directas entre socios.')}
          </p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-5">
            <div className="rounded-2xl border border-border bg-muted/20 p-4">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground inline-flex items-center gap-1.5">
                <Users size={12} /> {t('r4.myzel.stat_allies', 'Aliados directos')}
              </p>
              <p className="text-3xl font-black mt-1 tabular-nums text-[#1A1612] dark:text-[#F4F1EA]">
                {activeEdges.length}
                {p2p.maxG1 !== null && <span className="text-base font-bold text-muted-foreground"> / {p2p.maxG1}</span>}
              </p>
              <p className="text-[10px] text-muted-foreground mt-1">{t('r4.myzel.stat_limit', 'Tope de aliados directos según tu nivel XP actual.')}</p>
              {p2p.maxG1 !== null && activeEdges.length >= p2p.maxG1 && (
                <p className="text-[10px] font-bold text-amber-600 dark:text-amber-400 mt-1">
                  {t('r4.myzel.limit_reached', 'Has llegado al tope de tu nivel; al subir de nivel XP tu red puede crecer.')}
                </p>
              )}
            </div>

            <div className="rounded-2xl border border-border bg-muted/20 p-4 md:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground inline-flex items-center gap-1.5">
                  <Gauge size={12} /> {t('r4.myzel.stat_perm', 'Permeabilidad del micelio')}
                </p>
                <span className="text-sm font-black tabular-nums">{permPct} %</span>
              </div>
              <Progress value={permPct} className="h-2 mt-2" indicatorClassName="bg-gradient-to-r from-[#2E4F3E] to-[#A3C9A8]" />
              <p className="text-[10px] text-muted-foreground mt-1.5">
                {t('r4.myzel.perm_hint', 'Días 0–7 al 100 %; a partir del día 8 sin actividad, baja poco a poco.')}
              </p>
              {permPct < 100 && missedP > 0 && (
                <p className="text-[10px] font-bold text-amber-600 dark:text-amber-400 mt-1.5">
                  {t('s3.missed.notice', 'Con 1 breve actualización habrías recibido {{p}} P adicionales en los últimos 7 días.', { p: formatNumber(missedP) })}
                </p>
              )}
              {permPct < 100 && (
                <Button type="button" size="sm" onClick={handleRefreshActivity} disabled={!!p2pBusy} className="mt-2 h-8 bg-gradient-gold-brand text-[#063127] font-black hover:brightness-110">
                  {p2pBusy === 'refresh' ? <Loader2 size={12} className="mr-1.5 animate-spin" /> : <RefreshCw size={12} className="mr-1.5" />}
                  {t('r4.myzel.perm_refresh', 'Actividad diaria · volver al 100 %')}
                </Button>
              )}
            </div>
          </div>

          {/* Solicitar conexión directa */}
          <div className="flex flex-wrap gap-2 mb-5">
            <Input
              value={peerInput}
              onChange={(e) => setPeerInput(e.target.value)}
              placeholder={t('r4.myzel.req_ph', 'Handle o código del socio (p. ej. @nombre)')}
              className="h-9 max-w-xs text-xs"
            />
            <Button type="button" onClick={handleRequestPeer} disabled={!peerInput.trim() || !!p2pBusy} className="h-9 bg-[#2E4F3E] text-[#F4F1EA] font-black text-xs hover:bg-[#A3C9A8] hover:text-[#1A1612]">
              {p2pBusy === 'request' ? <Loader2 size={13} className="mr-1.5 animate-spin" /> : <Send size={13} className="mr-1.5" />}
              {t('r4.myzel.req_button', 'Enviar solicitud')}
            </Button>
          </div>

          {/* Conexiones activas (lista horizontal, todas iguales) */}
          {activeEdges.length > 0 && (
            <div className="mb-4">
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground mb-2">{t('r4.myzel.active_title', 'Conexiones activas')}</p>
              <div className="flex flex-wrap gap-2">
                {activeEdges.map((e) => (
                  <span key={e.id} className="inline-flex items-center gap-1.5 rounded-full border border-[#A3C9A8]/50 bg-[#A3C9A8]/10 px-3 py-1.5 text-[11px] font-bold text-[#2E4F3E] dark:text-[#A3C9A8]">
                    <HeartHandshake size={12} /> {p2p.handles[peerOf(e)] || 'socio'}
                    <span className="text-[9px] font-semibold text-muted-foreground">
                      {e.origin === 'INVITE' ? t('r4.myzel.origin_invite', 'por invitación') : t('r4.myzel.origin_peer', 'conexión directa')}
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}
          {!p2p.loading && activeEdges.length === 0 && pendingEdges.length === 0 && (
            <p className="text-xs text-muted-foreground border border-dashed border-border rounded-2xl p-4 mb-4 text-center">
              {t('r4.myzel.empty', 'Aún no tienes conexiones directas: invita a un socio o envía una solicitud arriba.')}
            </p>
          )}

          {/* Solicitudes pendientes */}
          {pendingEdges.length > 0 && (
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground mb-2">{t('r4.myzel.pending_title', 'Solicitudes de conexión pendientes')}</p>
              <div className="space-y-2">
                {pendingEdges.map((e) => (
                  <div key={e.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-border bg-muted/30 px-4 py-2.5">
                    <span className="bio-pulse-dot h-2.5 w-2.5 rounded-full bg-[#cf9c2a] shrink-0" />
                    <span className="text-xs font-bold">{p2p.handles[peerOf(e)] || 'socio'}</span>
                    <span className="text-[10px] text-muted-foreground">{t('r4.myzel.waiting', 'Esperando respuesta')}</span>
                    <div className="ml-auto flex gap-2">
                      <Button type="button" size="sm" onClick={() => handleRespond(e.id, true)} disabled={!!p2pBusy} className="h-7 bg-[#2E4F3E] text-[#F4F1EA] text-[10px] font-black hover:bg-[#A3C9A8] hover:text-[#1A1612]">
                        <Check size={12} className="mr-1" /> {t('r4.myzel.accept', 'Aceptar')}
                      </Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => handleRespond(e.id, false)} disabled={!!p2pBusy} className="h-7 text-[10px] font-black border-rose-400/40 text-rose-500 hover:bg-rose-500/10">
                        <XCircle size={12} className="mr-1" /> {t('r4.myzel.reject', 'Rechazar')}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* S3 — Tabla de Progresión de Niveles XP + aviso D_Myzel */}
      {p2pEnabled && <XpProgressionPanel summary={xpSummary} onRefreshed={fetchXpSummary} />}

      {/* Fase 4 — Tarjeta Land-Dollar + Regalo Myzel */}
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }} className="mt-8">
        <LandDollarCard />
      </motion.div>
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }} className="mt-8">
        <MyzelGiftPanel />
      </motion.div>
    </div>
  );
};

export default ReferralSection;
