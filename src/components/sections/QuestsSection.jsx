import React, { useState, useEffect, useCallback, useMemo } from 'react';
import SectionIntro from '@/components/sections/SectionIntro';
import XpProgressionPanel from '@/components/sections/XpProgressionPanel';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useFinancial } from '@/contexts/FinancialContext';
import { supabase } from '@/lib/customSupabaseClient';
import { Button } from '@/components/ui/button';
import { Zap, Lock, Rocket, Check, Trophy, Target, Loader2, FileText, ShoppingBag, ShieldAlert, Clock, History, ArrowUpRight, Sprout, Gift, Unlock, MapPin, Timer, Layers, Gauge } from 'lucide-react';
import { useToast } from '@/components/ui/use-toast';
import { cn, formatNumber } from '@/lib/utils';
import { useNavigate } from 'react-router-dom';
import { executeGamificationAction } from '@/utils/gamificationEngine';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Badge } from '@/components/ui/badge';
import {
  waveTwoOpenMissions, hitoUnlocked, HITO_PATHS, HITO_MISSION_CODE,
  buyInQuote, missionAccess, weeklyCheckinState, WEEKLY_CHECKIN_DAYS, WEEKLY_CHECKIN_REWARD,
} from '@/utils/phase5MissionsSkillTree';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import TerraUtopiaAirlockCard from '@/components/early-access/TerraUtopiaAirlockCard';
import { ruleJson } from '@/utils/phase95SystemConfig';

// R4-B — formato de cuenta atrás para la maduración de slots
const fmtDur = (ms) => {
    const totalMin = Math.floor(ms / 60000);
    const d = Math.floor(totalMin / 1440);
    const h = Math.floor((totalMin % 1440) / 60);
    const m = totalMin % 60;
    if (d > 0) return `${d} d ${h} h`;
    if (h > 0) return `${h} h ${m} min`;
    return `${m} min`;
};

/**
 * Fase 5 — Dashboard de Misiones por Olas (30 días):
 *  - Ola 2 "siempre 2 abiertas" (rodillo sin candados hasta terminar 2.1–2.4)
 *  - Hito 100 Puntos (Misión 2.5) con 3 caminos en tarjetas 2.5D
 *  - Olas 3/4 con cooldown 3–4 días vs. botón "Desbloquear ahora por X P (LIFO)"
 *  - Check-in semanal de campo (Pastaza) 1× cada 7 días
 *  - Pestañas legacy de misiones simples (activas/historial)
 */
const QuestsSection = () => {
  const { t, i18n } = useTranslation();
  const { profile, user } = useAuth();
  const { refreshFinancials, immatureBalance } = useFinancial();
  const { toast } = useToast();
  const navigate = useNavigate();
  const shouldReduceMotion = useReducedMotion();

  const [quests, setQuests] = useState([]);
  const [waveMissions, setWaveMissions] = useState([]);
  const [completedIds, setCompletedIds] = useState(new Set());
  const [unlockedIds, setUnlockedIds] = useState(new Set());
  const [lastWaveCompletionAt, setLastWaveCompletionAt] = useState(null);
  // R2-B: las suscripciones de pago desaparecen; el equivalente es tener un tramo abierto (FGO)
  const [hasActiveTranche] = useState(() => {
    try { return Boolean(localStorage.getItem('fgo_open_tranche_id')); } catch { return false; }
  });
  const [lastCheckinAt, setLastCheckinAt] = useState(null);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState(null);
  const [checkingIn, setCheckingIn] = useState(false);

  const [activeTab, setActiveTab] = useState('waves'); // 'waves' | 'active' | 'completed'

  // R4-B — multiplicador XP aditivo + unlock-slots (flags vivos desde ui_feature_flags)
  const { config, isEarlyAccess } = useSystemConfig();
  const r4Flags = ruleJson(config, 'ui_feature_flags', {}) || {};
  const slotsEnabled = r4Flags.fgo_unlock_slots_enabled !== false;
  const [r4, setR4] = useState({ mult: null, slots: [], nodes: [], done: new Set(), loading: true });
  const [slotBusy, setSlotBusy] = useState('');
  const [slotPick, setSlotPick] = useState({});
  const [nowTs, setNowTs] = useState(Date.now());

  const hasGenesisProfile = !!profile?.genesis_profile;
  const showDiscoveryCard = !hasGenesisProfile;

  const fetchAllMissions = useCallback(async () => {
    try {
      setLoading(true);

      const [simpleQuestsRes, complexMissionsRes, simpleHistoryRes, complexHistoryRes, purchasesRes, pioneerRes,
        unlockRes, checkinRes] = await Promise.all([
          supabase.from('gamification_actions').select(`*, gamification_action_translations(language_code, action_title, description)`).in('action_type', ['Quest', 'quest', 'Mission Quest', 'mission_quest', 'Custom', 'custom', 'Gamification', 'gamification', 'Profile', 'profile', 'Contribution', 'contribution', 'Referral', 'referral']).eq('is_active', true).eq('is_visible', true),
          // SYNC-6: el usuario sólo ve misiones activas (is_active = true Y status = 'active')
          supabase.from('genesis_missions').select(`*, genesis_mission_translations!genesis_mission_translations_genesis_mission_id_fkey(language_code, title, description)`).eq('status', 'active').eq('is_active', true),
          supabase.from('gamification_history').select('action_name').eq('user_id', user.id),
          supabase.from('user_quest_responses').select('mission_id, review_status, is_correct, created_at').eq('user_id', user.id),
          supabase.from('user_purchases').select('product_id, exchange_products!inner(unlocks_quest_id)').eq('user_id', user.id).not('exchange_products.unlocks_quest_id', 'is', null),
          supabase.from('founding_pioneer_metrics').select('founding_pioneer_access_status').eq('user_id', user.id).maybeSingle(),
          supabase.from('mission_unlock_log').select('mission_id, method, paid_points').eq('user_id', user.id).eq('method', 'LIFO_BUYIN'),
          supabase.from('weekly_field_checkins').select('checked_in_at').eq('user_id', user.id).order('checked_in_at', { ascending: false }).limit(1).maybeSingle(),
      ]);

      const simpleCompletedSet = new Set(simpleHistoryRes.data?.map(h => h.action_name) || []);

      const complexCompletedSet = new Set();
      const complexPendingSet = new Set();

      (complexHistoryRes.data || []).forEach(h => {
          if (h.review_status === 'approved' || h.review_status === 'auto_approved' || h.is_correct) {
              complexCompletedSet.add(h.mission_id);
          } else if (h.review_status === 'pending') {
              complexPendingSet.add(h.mission_id);
          }
      });

      // Fase 5 / SYNC-4: última misión de ola >= 3 completada (para el cooldown).
      // Solo misiones con wave_number >= 3 (alineado con internal_mission_access):
      // completar misiones de Ola 1 u Ola 2 no debe mostrar falsos bloqueos de cooldown.
      const wave3plus = (complexMissionsRes.data || []).filter(m => (m.wave_number || 0) >= 3);
      const wave3Ids = new Set(wave3plus.map(m => m.id));
      const lastW3 = (complexHistoryRes.data || [])
        .filter(h => wave3Ids.has(h.mission_id) && complexCompletedSet.has(h.mission_id))
        .map(h => h.created_at)
        .sort()
        .pop() || null;
      setLastWaveCompletionAt(lastW3);
      setCompletedIds(complexCompletedSet);
      setUnlockedIds(new Set((unlockRes.data || []).map(u => u.mission_id)));
      setLastCheckinAt(checkinRes.data?.checked_in_at || null);

      const userRole = profile?.role || 'user';
      const isPioneer = pioneerRes.data?.founding_pioneer_access_status === 'approved';
      const now = new Date();

      const checkAccess = (targetRoleRaw, systemBinding = '') => {
          let targetRole = (targetRoleRaw || 'all').toLowerCase().trim();
          const binding = (systemBinding || '').toLowerCase().trim();
          // R2-B: sin planes de pago — solo persiste el requisito de pionero aprobado.
          if (userRole === 'admin') return { locked: false };
          if (binding === 'genesis_quest' || binding === 'initial_profile_quest') return { locked: false };
          if (!hasGenesisProfile) return { locked: true, reason: 'genesis_required' };
          if (targetRole === 'pioneer') {
              if (!isPioneer) return { locked: true, reason: 'pioneer_required' };
          }
          return { locked: false };
      };

      const getTrans = (item, type) => {
          const lang = i18n.language ? i18n.language.split('-')[0] : 'en';
          if (type === 'simple') {
              const tr = item.gamification_action_translations?.find(t => t.language_code === lang);
              return { title: tr?.action_title || item.action_title || item.action_name, description: tr?.description || item.description };
          } else {
              const tr = item.genesis_mission_translations?.find(t => t.language_code === lang);
              return { title: tr?.title || item.title, description: tr?.description || item.description };
          }
      };

      const simpleMapped = (simpleQuestsRes.data || [])
          .filter(q => {
              const binding = (q.system_binding || '').toLowerCase().trim();
              return binding !== 'initial_profile_quest' && binding !== 'genesis_quest';
          })
          .map(q => {
              const trans = getTrans(q, 'simple');
              const access = checkAccess(q.target_role, q.system_binding);
              return {
                  id: q.id, type: 'simple', title: trans.title, credits: 0, // R5-B: las misiones ya no emiten Puntos (solo XP)
                  description: trans.description, slug: q.action_name, system_binding: q.system_binding,
                  action_type: q.action_type, completed: simpleCompletedSet.has(q.action_name),
                  isPending: false, targetRole: q.target_role, isLocked: access.locked, lockReason: access.reason
              };
          });

      const complexMapped = (complexMissionsRes.data || [])
        .filter(q => {
            if (q.start_date) { const sDate = new Date(q.start_date); if (!isNaN(sDate.getTime()) && sDate > now) return false; }
            if (q.end_date) { const eDate = new Date(q.end_date); if (!isNaN(eDate.getTime()) && eDate < now) return false; }
            return true;
        })
        .map(q => {
            const trans = getTrans(q, 'genesis');
            const access = checkAccess(q.target_role, 'genesis_rpg_mission');
            const pointsCost = q.points_cost || 0;
            const canAfford = pointsCost <= (immatureBalance || 0);
            return {
                id: q.id, type: 'genesis', title: trans.title, credits: Number(q.impact_credit_reward) || 0, // SYNC-3: recompensa real en Puntos configurada en Admin (⚡ +N)
                description: trans.description, slug: null,
                completed: complexCompletedSet.has(q.id), isPending: complexPendingSet.has(q.id),
                targetRole: q.target_role, isLocked: access.locked, lockReason: access.reason,
                category: q.category, level: q.level, gradeUnlock: q.grade_unlock,
                pointsCost, canAfford,
                // Fase 5 — metadatos de ola
                wave: q.wave_number || 0, code: q.mission_code,
                buyIn: q.buy_in_points || 0, cooldownHours: q.cooldown_hours || 0, sortOrder: q.sort_order || 0,
                xpRewards: q.xp_rewards || {},
            };
        });

      const allQuests = [...simpleMapped, ...complexMapped].sort((a, b) => b.credits - a.credits);
      setQuests(allQuests);

      // Fase 5 — misiones por ola (solo las sembradas con wave_number)
      const waves = complexMapped
        .filter(m => m.wave > 0)
        .sort((a, b) => (a.wave - b.wave) || (a.sortOrder - b.sortOrder));
      setWaveMissions(waves);
    } catch (err) {
      console.error('Fetch error:', err);
    } finally {
      setLoading(false);
    }
  }, [user.id, profile?.role, i18n.language, hasGenesisProfile, immatureBalance]);

  // R4-B — carga viva del multiplicador XP y de los slots de desbloqueo
  const fetchR4 = useCallback(async () => {
    if (!user?.id) return;
    try {
        const [multRes, slotsRes, nodesRes, doneRes] = await Promise.all([
            supabase.rpc('get_effective_xp_multiplier', { p_user_id: user.id }),
            supabase.from('user_unlock_slots').select('slot_index,node_id,state,mode,tasks_done,timer_started_at,started_at,maturing_ends_at,is_grandfathered').eq('user_id', user.id),
            supabase.from('unlock_nodes_catalog').select('id,code,title_es,title_de,xp_reward,min_level,duration_hours,is_active').eq('is_active', true),
            supabase.from('user_completed_unlocks').select('node_id').eq('user_id', user.id),
        ]);
        setR4({
            mult: multRes.error ? null : multRes.data,
            slots: Array.isArray(slotsRes.data) ? slotsRes.data : [],
            nodes: Array.isArray(nodesRes.data) ? nodesRes.data : [],
            done: new Set((doneRes.data || []).map((r) => r.node_id)),
            loading: false,
        });
    } catch (err) {
        console.warn('[R4 slots]', err?.message || err);
        setR4((p) => ({ ...p, loading: false }));
    }
  }, [user?.id]);

  useEffect(() => { if (slotsEnabled && user?.id) fetchR4(); }, [slotsEnabled, user?.id, fetchR4]);

  useEffect(() => {
    if (!slotsEnabled || !user?.id) return undefined;
    const ch = supabase.channel('r4_unlock_slots')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'user_unlock_slots', filter: `user_id=eq.${user.id}` }, fetchR4)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'user_completed_unlocks', filter: `user_id=eq.${user.id}` }, fetchR4)
        .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [slotsEnabled, user?.id, fetchR4]);

  // R4-B — reloj para la cuenta atrás de maduración de los slots
  useEffect(() => {
    if (!slotsEnabled) return undefined;
    const iv = setInterval(() => setNowTs(Date.now()), 30000);
    return () => clearInterval(iv);
  }, [slotsEnabled]);

  const handleStartSlot = async (slotIndex) => {
    const nodeId = slotPick[slotIndex];
    if (!nodeId || slotBusy) return;
    setSlotBusy(slotIndex);
    try {
        const { error } = await supabase.rpc('start_unlock_slot', { p_slot_index: slotIndex, p_node_id: nodeId });
        if (error) throw error;
        toast({ title: t('r4.slots.started', 'Slot en marcha'), className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]' });
        await fetchR4();
    } catch (err) {
        toast({ variant: 'destructive', title: t('r4.slots.err', 'No se pudo actualizar el slot'), description: err?.message || String(err) });
    } finally { setSlotBusy(''); }
  };

  const handleAbandonSlot = async (slotIndex) => {
    if (slotBusy) return;
    setSlotBusy(slotIndex);
    try {
        const { error } = await supabase.rpc('abandon_unlock_slot', { p_slot_index: slotIndex });
        if (error) throw error;
        toast({ title: t('r4.slots.abandoned', 'Slot liberado'), className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]' });
        await fetchR4();
    } catch (err) {
        toast({ variant: 'destructive', title: t('r4.slots.err', 'No se pudo actualizar el slot'), description: err?.message || String(err) });
    } finally { setSlotBusy(''); }
  };

  const handleClaimSlot = async (slotIndex) => {
    if (slotBusy) return;
    setSlotBusy(slotIndex);
    try {
        const { error } = await supabase.rpc('claim_unlock_slot', { p_slot_index: slotIndex });
        if (error) throw error;
        toast({ title: t('r4.slots.claimed', 'Nodo desbloqueado de forma permanente'), className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]' });
        await fetchR4();
    } catch (err) {
        toast({ variant: 'destructive', title: t('r4.slots.err', 'No se pudo actualizar el slot'), description: err?.message || String(err) });
    } finally { setSlotBusy(''); }
  };

  useEffect(() => {
    if (user?.id) {
        fetchAllMissions();
        // C3 — foco: al volver a la pestaña se refrescan misiones y saldos
        const onFocus = () => { fetchAllMissions(); refreshFinancials(); };
        window.addEventListener('focus', onFocus);
        const sub1 = supabase.channel('gamification_updates').on('postgres_changes', { event: '*', schema: 'public', table: 'gamification_actions' }, () => fetchAllMissions()).subscribe();
        const sub2 = supabase.channel('genesis_updates').on('postgres_changes', { event: '*', schema: 'public', table: 'genesis_missions' }, () => fetchAllMissions()).subscribe();
        const sub3 = supabase.channel('purchases_updates').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'user_purchases', filter: `user_id=eq.${user.id}` }, () => fetchAllMissions()).subscribe();
        // C3 — al completar una misión se refrescan también los saldos (P en p_lots + XP)
        const sub4 = supabase.channel('user_responses_updates').on('postgres_changes', { event: '*', schema: 'public', table: 'user_quest_responses', filter: `user_id=eq.${user.id}` }, () => { fetchAllMissions(); refreshFinancials(); }).subscribe();
        const sub5 = supabase.channel('unlock_updates').on('postgres_changes', { event: '*', schema: 'public', table: 'mission_unlock_log', filter: `user_id=eq.${user.id}` }, () => fetchAllMissions()).subscribe();
        const sub6 = supabase.channel('checkin_updates').on('postgres_changes', { event: '*', schema: 'public', table: 'weekly_field_checkins', filter: `user_id=eq.${user.id}` }, () => fetchAllMissions()).subscribe();
        return () => { window.removeEventListener('focus', onFocus); [sub1, sub2, sub3, sub4, sub5, sub6].forEach(s => supabase.removeChannel(s)); }
    } else {
        setLoading(false);
    }
  }, [user?.id, fetchAllMissions, refreshFinancials]);

  const handleInteraction = async (quest) => {
      if (quest.completed || quest.isPending || quest.isLocked) return;
      const basePath = '/dashboard';
      if (quest.type === 'genesis') { navigate(`${basePath}/mission/${quest.id}`); return; }

      const binding = (quest.system_binding || '').toLowerCase();
      const actionType = (quest.action_type || '').toLowerCase();

      if (binding === 'profile' || binding === 'profile_update') { navigate(`${basePath}/profile`); return; }
      if (binding === 'referral' || actionType.includes('referral')) { navigate(`${basePath}/referral`); return; }

      setProcessingId(quest.id);
      const result = await executeGamificationAction(user.id, quest.slug);

      if (result.success) {
          toast({ title: t('common.success'), description: t('quest.earn_credits', { credits: formatNumber(result.creditsAwarded) }), className: "bg-card text-foreground border-border" });
          await refreshFinancials();
          setQuests(prev => prev.map(q => q.id === quest.id ? { ...q, completed: true } : q));
      } else {
          toast({ variant: "destructive", title: t('common.error'), description: result.error });
      }
      setProcessingId(null);
  };

  // C3 — Buy-In FGO (olas 3/4): consume puntos reales de tus lotes, sin suscripciones
  const handleUnlockBuyIn = async (mission) => {
      setProcessingId(mission.id);
      try {
          const { data, error } = await supabase.rpc('unlock_mission_lifo_buyin', { p_mission_id: mission.id });
          if (error) throw error;
          const q = buyInQuote(mission);
          toast({
              title: t('phase5.buyin.unlocked_title', 'Misión desbloqueada'),
              description: t('c3.quests.buyin_done', { cost: data?.paid_points ?? q.cost, defaultValue: `Desbloqueaste la misión con {{cost}} P. Al completarla se reparte 50/50: la mitad para ti y la mitad para tu red y la caja comunitaria.` }),
              className: "bg-[#063127] text-white"
          });
          await refreshFinancials();
          await fetchAllMissions();
      } catch (err) {
          toast({ variant: "destructive", title: t('common.error'), description: err?.message || String(err) });
      } finally {
          setProcessingId(null);
      }
  };

  // Fase 5 — Check-in semanal de campo (Pastaza): 1× cada 7 días
  const handleWeeklyCheckin = async () => {
      setCheckingIn(true);
      try {
          const { data, error } = await supabase.rpc('submit_weekly_field_checkin');
          if (error) throw error;
          toast({
              title: t('phase5.checkin.title', '🌿 Check-in de campo registrado'),
              description: t('c3.quests.checkin_done', { a: WEEKLY_CHECKIN_REWARD.actorPoints, m: WEEKLY_CHECKIN_REWARD.myzelPoints, xp: data?.xp_awarded ?? WEEKLY_CHECKIN_REWARD.xpA, defaultValue: `+${WEEKLY_CHECKIN_REWARD.actorPoints} P para ti, +${WEEKLY_CHECKIN_REWARD.myzelPoints} P para tu red y la caja, +${WEEKLY_CHECKIN_REWARD.xpA} XP × multiplicador. Tu nodo brilla al 100 %.` }),
              className: "bg-[#063127] text-white"
          });
          await refreshFinancials();
          await fetchAllMissions();
      } catch (err) {
          toast({ variant: "destructive", title: t('common.error'), description: err?.message || String(err) });
      } finally {
          setCheckingIn(false);
      }
  };

  if (loading) return <div className="h-64 flex justify-center items-center"><Loader2 className="w-10 h-10 animate-spin text-gold" /></div>;

  const getButtonText = (quest) => {
      if (quest.completed) return <span className="flex items-center justify-center gap-1.5"><Check className="w-4 h-4"/> {t('common.success', 'Completado')}</span>;
      if (quest.isPending) return <span className="flex items-center justify-center gap-1.5"><Clock className="w-4 h-4"/> {t('quest.status_in_review', 'En Revisión')}</span>;
      if (quest.isLocked) {
          if (quest.lockReason === 'genesis_required') return <span className="flex items-center justify-center gap-1.5"><Lock className="w-4 h-4"/> {t('quest.requires_genesis', 'Requiere Inicial')}</span>;
          if (quest.lockReason === 'premium_required') return <span className="flex items-center justify-center gap-1.5"><Lock className="w-4 h-4"/> {t('quest.requires_premium', 'Premium')}</span>;
          if (quest.lockReason === 'pioneer_required') return <span className="flex items-center justify-center gap-1.5"><Lock className="w-4 h-4"/> {t('quest.requires_pioneer', 'Pionero')}</span>;
          return <span className="flex items-center justify-center gap-1.5"><Lock className="w-4 h-4"/> {t('common.locked', 'Bloqueado')}</span>;
      }
      const binding = (quest.system_binding || '').toLowerCase();
      if (quest.type === 'genesis') return t('dashboard.start_quest', 'Comenzar');
      if (binding === 'profile') return t('navigation.profile', 'Ir a Perfil');
      if (binding === 'referral') return t('quest.go_to_referrals', 'Ir a Referidos');
      return t('quest.complete_quest', 'Completar Acción');
  };

  const activeQuests = quests.filter(q => !q.completed && !q.isPending);
  const completedQuests = quests.filter(q => q.completed || q.isPending);

  // ---------- Fase 5/C7: derivación DINÁMICA de olas desde las misiones activas ----------
  // (rango Ola 1-4 derivado del catálogo; cero «Olas 2-4» hardcodeado)
  const waveNumbers = [...new Set(waveMissions.map(m => m.wave))].sort((a, b) => a - b);
  const waveRange = waveNumbers.length ? `${waveNumbers[0]}–${waveNumbers[waveNumbers.length - 1]}` : '';
  const wave2 = waveMissions.filter(m => m.wave === 2);
  const hitoMission = wave2.find(m => m.code === HITO_MISSION_CODE);
  const roll = waveTwoOpenMissions(wave2, completedIds);
  const hitoReady = hitoUnlocked(wave2, completedIds, immatureBalance || 0);
  const checkin = weeklyCheckinState(lastCheckinAt);
  const pointsNow = immatureBalance || 0;
  const catalogExtras = waveMissions.filter(m => m.wave === 2 && m.code !== HITO_MISSION_CODE && !['2.1', '2.2', '2.3', '2.4'].includes(m.code));

  // R4-B — derivados del multiplicador XP y de los slots
  const mult = r4.mult;
  const allowedSlots = Math.min(4, Math.max(1, Number(mult?.allowed_slots) || 1));
  const slotsByIndex = {};
  (r4.slots || []).forEach((s) => { slotsByIndex[s.slot_index] = s; });
  const nodeTitle = (n) => (i18n.language && i18n.language.split('-')[0] === 'de' ? (n.title_de || n.title_es) : (n.title_es || n.title_de)) || n.code;

  const accessFor = (m) => missionAccess(m, {
      hasSubscription: hasActiveTranche,
      lastWaveCompletionAt,
      unlockPaid: unlockedIds.has(m.id),
      now: Date.now(),
  });

  const renderWaveCard = (m, { isRollActive = true } = {}) => {
      const access = accessFor(m);
      const quote = buyInQuote(m);
      const completed = completedIds.has(m.id);
      const pending = m.isPending;
      const isHito = m.code === HITO_MISSION_CODE;
      const lockedByCooldown = access.state === 'cooldown';
      const canPlay = !completed && !pending && !m.isLocked && (isHito ? hitoReady : (access.state !== 'cooldown'));

      return (
          <motion.div
              key={m.id}
              layout
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              whileHover={canPlay && !shouldReduceMotion ? { scale: 1.02, y: -4 } : {}}
              transition={{ duration: 0.2 }}
              className={cn(
                  'relative rounded-2xl border p-4 md:p-5 transition-all flex flex-col justify-between glass-card glass-card-hover tilt-scene',
                  completed || pending ? 'opacity-80' : lockedByCooldown ? 'border-dashed' : ''
              )}
          >
              <div>
                  <div className="flex justify-between items-start mb-3">
                      <div className="flex flex-wrap items-center gap-2">
                          <div className={cn(
                              'p-1.5 rounded-lg flex items-center justify-center shadow-glow',
                              completed || pending ? 'bg-[#5b8370]/30 text-[#5b8370] shadow-none'
                              : lockedByCooldown ? 'bg-muted text-muted-foreground shadow-none'
                              : 'bg-gradient-gold-brand text-[#063127]'
                          )}>
                              <FileText className="w-4 h-4" />
                          </div>
                          <Badge variant="outline" className="text-[9px] uppercase font-bold text-gold border-gold/30 bg-gold/10">
                              {m.code || `L${m.level}`}
                          </Badge>
                          {Object.keys(m.xpRewards || {}).length > 0 && (
                              <Badge variant="outline" className="text-[9px] uppercase font-bold text-emerald-500 bg-emerald-500/10 border-emerald-500/30">
                                  +{Object.values(m.xpRewards).reduce((a, b) => a + (Number(b) || 0), 0)} XP
                              </Badge>
                          )}
                      </div>
                      <span className={cn(
                          'flex items-center gap-1 text-xs font-black px-2 py-1 rounded-md shrink-0',
                          completed || pending ? 'text-[#5b8370] bg-[#5b8370]/10' : 'text-gradient-gold bg-gold/10 border border-gold/20'
                      )}>
                          <Zap className="w-3 h-3 text-gold"/> +{formatNumber(Math.floor(Number(m.credits) || 0))}
                      </span>
                  </div>

                  <div className="mb-2">
                      <h3 className="font-bold text-base leading-tight mb-1.5 text-foreground">{t(m.title, m.title)}</h3>
                      <p className="text-[13px] text-muted-foreground leading-snug line-clamp-2">{t(m.description, m.description)}</p>
                  </div>

                  {/* Fase 5 — puente contextual suave Nivel 3/4 */}
                  {lockedByCooldown && !completed && (
                      <div className="mb-3 p-2.5 rounded-lg bg-muted/60 border border-border text-[11px] font-medium text-muted-foreground flex items-start gap-2">
                          <Clock className="w-3.5 h-3.5 mt-0.5 shrink-0 text-gold" />
                          <span>
                              {t('phase5.cooldown.wait', { hours: Math.ceil(access.remainingHours), defaultValue: `Espera gratuita: ~${Math.ceil(access.remainingHours)} h` })}
                              {' '}<span className="opacity-80">{t('c3.quests.cooldown_hint', 'O esperas gratis, o desbloqueas al instante con tus Puntos.')}</span>
                          </span>
                      </div>
                  )}
              </div>

              <div className="flex flex-col gap-2 mt-3">
                  {lockedByCooldown && !completed && (
                      <Button
                          onClick={() => handleUnlockBuyIn(m)}
                          disabled={processingId === m.id || quote.cost > (immatureBalance || 0)}
                          className="w-full font-bold h-10 text-xs rounded-xl bg-gradient-gold-brand text-[#063127] shadow-glow-brand hover:brightness-110 border-transparent"
                      >
                          {processingId === m.id ? <Loader2 className="w-4 h-4 animate-spin" /> : (
                              <span className="flex items-center justify-center gap-1.5">
                                  <Unlock className="w-3.5 h-3.5" />
                                  {t('c3.quests.buyin_button', { cost: quote.cost, defaultValue: `Desbloquear ahora por ${quote.cost} P` })}
                              </span>
                          )}
                      </Button>
                  )}
                  <Button
                      onClick={() => canPlay && navigate(`/dashboard/mission/${m.id}`)}
                      disabled={!canPlay || processingId === m.id}
                      variant={lockedByCooldown ? 'outline' : 'default'}
                      className={cn(
                          'w-full font-bold h-10 text-xs sm:text-sm rounded-xl border',
                          completed ? 'bg-muted text-gold border-transparent cursor-default'
                          : pending ? 'bg-gold/20 text-gold border-gold/30 cursor-default'
                          : !canPlay ? 'bg-muted/40 text-muted-foreground border-border cursor-not-allowed'
                          : 'bg-[#063127] hover:bg-[#5b8370] text-white shadow-md'
                      )}
                  >
                      {completed ? <span className="flex items-center justify-center gap-1.5"><Check className="w-4 h-4"/> {t('common.success', 'Completado')}</span>
                        : pending ? <span className="flex items-center justify-center gap-1.5"><Clock className="w-4 h-4"/> {t('quest.status_in_review', 'En Revisión')}</span>
                        : lockedByCooldown ? <span className="flex items-center justify-center gap-1.5"><Clock className="w-4 h-4"/> {t('phase5.cooldown.locked', { hours: Math.ceil(access.remainingHours), defaultValue: `En cooldown (~${Math.ceil(access.remainingHours)} h)` })}</span>
                        : access.state === 'unlocked_buyin' ? t('phase5.buyin.play_unlocked', '▶ Jugar (desbloqueada)')
                        : t('dashboard.start_quest', 'Comenzar')}
                  </Button>
              </div>
          </motion.div>
      );
  };

  const renderHitoCard = () => {
      if (!hitoMission || !hitoReady) return null;
      const icons = { sprout: Sprout, gift: Gift, lock: Unlock };
      return (
          <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="col-span-full rounded-2xl border border-gold/40 bg-gradient-hero-brand p-5 md:p-7 relative overflow-hidden shadow-glow-brand"
          >
              <div className="absolute -top-10 -right-10 w-48 h-48 rounded-full bg-gradient-gold-radial-brand opacity-20 blur-2xl pointer-events-none" />
              <div className="relative z-10 flex flex-col md:flex-row md:items-center gap-4 justify-between">
                  <div>
                      <Badge className="mb-2 bg-gradient-gold-brand text-[#063127] font-black uppercase tracking-wider text-[10px] pulse-gold-ring">
                          <Trophy className="w-3 h-3 mr-1" /> {t('phase5.hito.badge', 'Hito 100 Puntos')}
                      </Badge>
                      <h3 className="text-xl md:text-2xl font-black text-white mb-1">{t(hitoMission.title, hitoMission.title)}</h3>
                      <p className="text-sm text-[#c4d1c0] max-w-xl">{t('phase5.hito.desc', 'Elige uno de los 3 caminos de tu energía — sin presión, puedes cambiar después.')}</p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 md:w-auto w-full">
                      {HITO_PATHS.map((p) => {
                          const Icon = icons[p.icon] || Sprout;
                          return (
                              <motion.button
                                  key={p.id}
                                  type="button"
                                  onClick={() => navigate(`/dashboard/mission/${hitoMission.id}`)}
                                  whileHover={shouldReduceMotion ? undefined : { rotateX: -6, rotateY: 6, scale: 1.03 }}
                                  whileTap={{ scale: 0.97 }}
                                  className="tilt-card glass-card text-left p-3.5 rounded-xl border-white/15 hover:border-gold/60 transition-colors"
                              >
                                  <div className="tilt-layer">
                                      <Icon className="w-5 h-5 text-gold mb-2" />
                                      <p className="text-xs font-bold text-white leading-snug">{t(p.labelKey, p.id)}</p>
                                  </div>
                              </motion.button>
                          );
                      })}
                  </div>
              </div>
          </motion.div>
      );
  };

  const renderCheckinCard = () => (
      <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="col-span-full rounded-2xl border border-[#5b8370]/40 bg-card p-5 flex flex-col md:flex-row md:items-center gap-4 justify-between"
      >
          <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-[#5b8370]/15 text-[#5b8370] border border-[#5b8370]/30">
                  <MapPin className="w-5 h-5" />
              </div>
              <div>
                  <h3 className="font-black text-foreground text-base">{t('phase5.checkin.card_title', 'Check-in semanal de campo — Pastaza')}</h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                      {t('c3.quests.checkin_desc', { days: WEEKLY_CHECKIN_DAYS, a: WEEKLY_CHECKIN_REWARD.actorPoints, m: WEEKLY_CHECKIN_REWARD.myzelPoints, xp: WEEKLY_CHECKIN_REWARD.xpA, defaultValue: `1× cada ${WEEKLY_CHECKIN_DAYS} días: +${WEEKLY_CHECKIN_REWARD.actorPoints} P para ti, +${WEEKLY_CHECKIN_REWARD.myzelPoints} P para tu red y la caja, +${WEEKLY_CHECKIN_REWARD.xpA} XP × tu multiplicador — tu nodo vuelve al 100 %.` })}
                  </p>
              </div>
          </div>
          <Button
              onClick={handleWeeklyCheckin}
              disabled={!checkin.available || checkingIn}
              className={cn(
                  'font-bold rounded-xl h-11 px-6 shrink-0',
                  checkin.available ? 'bg-gradient-gold-brand text-[#063127] shadow-glow-brand hover:brightness-110' : 'bg-muted text-muted-foreground'
              )}
          >
              {checkingIn ? <Loader2 className="w-4 h-4 animate-spin" /> : checkin.available ? (
                  <span className="flex items-center gap-2"><Sprout className="w-4 h-4" /> {t('phase5.checkin.button', 'Check-in de esta semana')}</span>
              ) : (
                  <span className="flex items-center gap-2"><Timer className="w-4 h-4" /> {t('phase5.checkin.next', { date: checkin.nextAt ? checkin.nextAt.toLocaleDateString() : '—', defaultValue: `Disponible el ${checkin.nextAt ? checkin.nextAt.toLocaleDateString() : '—'}` })}</span>
              )}
          </Button>
      </motion.div>
  );

  const displayedQuests = activeTab === 'active' ? activeQuests : completedQuests;

  return (
    <div className="relative w-full overflow-hidden rounded-3xl shadow-sm bg-transparent border border-border">
      <div className="p-5 md:p-8 space-y-6">
        <SectionIntro id="quests" />
        {/* FASE EA2 — Early Access: pionero + cofundadores + esclusa externa (sin dm² ni cobros) */}
        {isEarlyAccess && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-gold/30 bg-muted/30 p-4">
              <span className="rounded-full bg-gold/15 px-3 py-1 text-[10px] font-black uppercase tracking-widest text-gold border border-gold/30">
                {t('ea2.badge.pioneer', 'Pionero Early Access')}
              </span>
              <p className="min-w-[200px] flex-1 text-xs text-muted-foreground">
                {t('ea2.banner.desc', 'Early Access es gratuito y sin cobros: explora las misiones, suma XP unificado y únete a los cofundadores pioneros.')}
              </p>
              <Button
                onClick={() => navigate('/dashboard/cofounders')}
                className="h-10 rounded-xl bg-gradient-gold px-4 text-sm font-black text-[#063127] shadow-glow"
              >
                {t('ea2.banner.cta', 'Ver cofundadores')}
              </Button>
            </div>
            <TerraUtopiaAirlockCard />
          </div>
        )}
        {/* Cabecera Principal */}
        <div className="flex items-center justify-between flex-wrap gap-4 mb-8">
            <div className="flex items-center gap-3">
                <div className="p-2.5 bg-gradient-gold-brand shadow-glow-brand rounded-xl text-[#063127]">
                    <Trophy className="w-5 h-5 md:w-6 md:h-6"/>
                </div>
                <div>
                  <h2 className="text-xl md:text-2xl font-bold text-foreground">{t('quest.title', 'Misiones y Logros')}</h2>
                  <p className="text-xs md:text-sm text-muted-foreground">{t('phase5.subtitle', { waves: waveRange, defaultValue: `Catálogo de 30 días · Olas ${waveRange || '1–4'} · Árbol de habilidades · Hitos` })}</p>
                </div>
            </div>

            {/* Pestañas premium con motion */}
            <div className="flex items-center gap-1 bg-muted/60 p-1.5 rounded-xl border border-border shrink-0" role="tablist" aria-label={t('quest.tabs', 'Pestañas de misiones')}>
                {[
                    { id: 'waves', label: t('phase5.tab_waves', 'Olas 30 días'), icon: Target },
                    { id: 'active', label: t('quest.tab_active', 'Disponibles'), icon: Zap },
                    { id: 'completed', label: t('quest.tab_history', 'Historial'), icon: History },
                ].map(tab => (
                <button
                    key={tab.id}
                    role="tab"
                    aria-selected={activeTab === tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={cn(
                        "relative px-4 sm:px-5 py-2 text-xs sm:text-sm font-bold rounded-lg transition-all z-10",
                        activeTab === tab.id ? "text-[#063127]" : "text-muted-foreground hover:text-foreground"
                    )}
                >
                    {activeTab === tab.id && (
                        <motion.div layoutId="questTab" className="absolute inset-0 bg-gradient-gold-brand rounded-lg shadow-glow-brand -z-10" />
                    )}
                    <span className="flex items-center gap-2">
                        <tab.icon className="w-4 h-4 hidden sm:block" /> {tab.label}
                    </span>
                </button>
                ))}
            </div>
        </div>

        {/* ============ R4-B — MULTIPLICADOR XP + UNLOCK-SLOTS ============ */}
        {slotsEnabled && (
          <section aria-labelledby="r4-xp" className="rounded-2xl border border-border bg-muted/20 p-4 md:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <p id="r4-xp" className="text-[10px] font-black uppercase tracking-[0.22em] text-[#5b8370] dark:text-[#A3C9A8] inline-flex items-center gap-1.5">
                <Gauge size={12} /> {t('r4.xp.overline', 'Multiplicador de XP activo')}
              </p>
              {mult && (
                <span className="text-lg font-black tabular-nums text-[#1A1612] dark:text-[#F4F1EA]">×{Number(mult.f_eff ?? 1).toFixed(2)}</span>
              )}
            </div>
            {mult && (
              <>
                <p className="text-xs font-bold text-foreground">
                  {t('r4.xp.formula', 'Etapa ×{{m}} + sinergia +{{bSyn}} + tienda +{{bShop}} = ×{{f}} (tope ×{{cap}})', {
                    m: Number(mult.m_stufe ?? 1).toFixed(1),
                    bSyn: Number(mult.b_synergie ?? 0).toFixed(1),
                    bShop: Number(mult.b_shop ?? 0).toFixed(2),
                    f: Number(mult.f_eff ?? 1).toFixed(2),
                    cap: Number(mult.f_cap ?? 4).toFixed(1),
                  })}
                </p>
                <p className="text-[11px] text-muted-foreground mt-1">
                  {t('r4.xp.only_xp', 'Este multiplicador solo aplica a la XP que ganas; nunca multiplica tus Puntos P.')}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {t('r4.xp.level', 'Nivel XP total: {{n}} · slots de desbloqueo disponibles: {{s}} de 4', { n: mult.level ?? 1, s: allowedSlots })}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {t('r4.xp.shares', 'Etapa {{tier}} por participaciones computables: {{n}} (pagadas + reservadas) · slots: {{s}} de 4', { tier: mult.tier ?? '1', n: Number(mult.computable_shares ?? mult.anteile_total ?? 0), s: allowedSlots })}
                </p>
                {mult.in_default === true && (
                  <p className="mt-1.5 text-[11px] font-bold text-amber-600 dark:text-amber-400 inline-flex items-center gap-1.5">
                    <ShieldAlert size={12} />
                    {t('r4.xp.paused', 'Pausado por una cuota pendiente de pago: tu multiplicador vuelve a ×1,0 hasta regularizarla.')}
                  </p>
                )}
              </>
            )}

            <div className="mt-4">
              <h3 className="text-sm font-black text-foreground mb-1 inline-flex items-center gap-1.5">
                <Layers size={14} /> {t('r4.slots.title', 'Slots de desbloqueo en paralelo ({{n}} de 4)', { n: allowedSlots })}
              </h3>
              <p className="text-[11px] text-muted-foreground mb-3">
                {t('r4.slots.dual', 'Cada nodo avanza con sus misiones y con el temporizador a la vez.')}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                {[1, 2, 3, 4].map((idx) => {
                  const slot = slotsByIndex[idx];
                  const state = slot?.state || 'EMPTY';
                  const node = slot?.node_id ? r4.nodes.find((n) => n.id === slot.node_id) : null;
                  const allowed = idx <= allowedSlots;
                  const remainingMs = slot?.maturing_ends_at ? Math.max(0, new Date(slot.maturing_ends_at).getTime() - nowTs) : null;
                  const ready = state === 'READY_TO_CLAIM' || (state === 'ACTIVE' && slot?.tasks_done === true && remainingMs === 0);
                  return (
                    <div key={idx} className={cn('rounded-2xl border p-3 flex flex-col', state === 'EMPTY' ? 'border-dashed border-border bg-muted/30' : 'border-[#A3C9A8]/50 bg-[#A3C9A8]/5')}>
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">{t('r4.slots.slot', 'Slot {{n}}', { n: idx })}</span>
                        {!allowed && <Lock size={12} className="text-muted-foreground" />}
                      </div>
                      {state === 'EMPTY' && allowed && (
                        <>
                          <select
                            value={slotPick[idx] || ''}
                            onChange={(e) => setSlotPick((p) => ({ ...p, [idx]: e.target.value }))}
                            className="mt-2 w-full h-8 rounded-lg border border-border bg-background px-2 text-[11px] font-bold"
                            aria-label={t('r4.slots.assign', 'Elegir nodo para el slot {{n}}', { n: idx })}
                          >
                            <option value="">{t('r4.slots.assign_empty', 'Elegir nodo…')}</option>
                            {r4.nodes
                              .filter((n) => !r4.done.has(n.id) && Number(n.min_level || 1) <= Number(mult?.level || 1))
                              .map((n) => (
                                <option key={n.id} value={n.id}>{nodeTitle(n)} · +{n.xp_reward || 0} XP</option>
                              ))}
                          </select>
                          <Button type="button" size="sm" disabled={!slotPick[idx] || !!slotBusy} onClick={() => handleStartSlot(idx)} className="mt-2 h-8 w-full bg-[#063127] text-white text-[11px] font-black hover:bg-[#5b8370]">
                            {slotBusy === idx ? <Loader2 size={12} className="animate-spin" /> : t('r4.slots.start', 'Empezar')}
                          </Button>
                        </>
                      )}
                      {state === 'EMPTY' && !allowed && (
                        <p className="mt-2 text-[10px] text-muted-foreground">{t('r4.slots.locked_slot', 'Este slot se desbloquea al subir tu etapa de participaciones (pagadas + reservadas).')}</p>
                      )}
                      {state !== 'EMPTY' && node && (
                        <>
                          <p className="mt-2 text-xs font-black text-foreground leading-tight">{nodeTitle(node)}</p>
                          <p className="text-[10px] text-muted-foreground mt-1">
                            {t('r4.slots.tasks', 'Misiones: {{state}}', { state: slot?.tasks_done ? t('r4.slots.tasks_done', 'hechas') : t('r4.slots.tasks_pending', 'pendientes') })}
                          </p>
                          {state === 'ACTIVE' && remainingMs !== null && (
                            <p className="text-[10px] text-muted-foreground inline-flex items-center gap-1 mt-0.5">
                              <Timer size={11} /> {t('r4.slots.timer', 'Maduración: {{time}}', { time: fmtDur(remainingMs) })}
                            </p>
                          )}
                          {ready ? (
                            <Button type="button" size="sm" onClick={() => handleClaimSlot(idx)} disabled={!!slotBusy} className="mt-2 h-8 w-full bg-gradient-gold-brand text-[#063127] text-[11px] font-black hover:brightness-110">
                              {slotBusy === idx ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} className="mr-1" />}
                              {t('r4.slots.claim', 'Reclamar')}
                            </Button>
                          ) : state === 'ACTIVE' ? (
                            <Button type="button" size="sm" variant="outline" onClick={() => handleAbandonSlot(idx)} disabled={!!slotBusy} className="mt-2 h-8 w-full text-[11px] font-black border-border hover:border-rose-400/50 hover:text-rose-500">
                              {t('r4.slots.abandon', 'Cancelar')}
                            </Button>
                          ) : null}
                          <p className="text-[9px] text-muted-foreground mt-1.5">
                            {t('r4.slots.xp_reward', '+{{xp}} XP al completarlo (solo XP, 0 Puntos)', { xp: node.xp_reward || 0 })}
                          </p>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
              {r4.done.size > 0 && (
                <p className="mt-3 text-[10px] font-bold text-[#2E4F3E] dark:text-[#A3C9A8] inline-flex items-center gap-1.5">
                  <Check size={12} />
                  {t('r4.slots.bestand', 'Protección permanente: los nodos ya desbloqueados ({{n}}) jamás se vuelven a bloquear.', { n: r4.done.size })}
                </p>
              )}
            </div>
          </section>
        )}

        {/* ============ S3 — TABLA DE PROGRESIÓN DE NIVELES XP ============ */}
        <XpProgressionPanel />

        {/* ============ FASE 5 — VISTA OLAS ============ */}
        {activeTab === 'waves' && (
            <div className="space-y-8">
                <p className="text-[11px] md:text-xs font-medium text-muted-foreground rounded-xl border border-border bg-muted/30 px-3.5 py-2.5 inline-flex items-start gap-2">
                    <Zap className="w-3.5 h-3.5 mt-0.5 shrink-0 text-gold" />
                    <span>
                        {t('c3.quests.split', { f: Number(mult?.f_eff ?? 1).toFixed(2), defaultValue: 'Reparto real al completar una misión: 50 % para ti en Puntos (sin multiplicador) y 50 % entre tu red directa y la caja comunitaria. La XP se acredita con tu multiplicador ×{{f}}.' })}
                    </span>
                </p>
                {renderCheckinCard()}
                {renderHitoCard()}

                {/* C7 — olas derivadas dinámicamente del catálogo activo (Ola 1–4) */}
                {waveNumbers.map((w) => {
                    if (w === 2) {
                        return (
                            <div key={w}>
                                <div className="flex items-center gap-2 mb-3">
                                    <h3 className="text-lg font-black text-foreground">{t('phase5.wave.title', 'Ola {{n}}', { n: w })}</h3>
                                    <Badge variant="outline" className="text-[9px] uppercase font-bold text-emerald-500 border-emerald-500/30 bg-emerald-500/10">{t('phase5.wave2.badge', 'sin espera ni costo')}</Badge>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 md:gap-5">
                                    <AnimatePresence mode="popLayout">
                                        {roll.active.map(m => renderWaveCard(m, { isRollActive: true }))}
                                        {roll.waiting.map(m => renderWaveCard(m, { isRollActive: false }))}
                                    </AnimatePresence>
                                </div>
                                {roll.active.length === 0 && roll.waiting.length === 0 && (
                                    <p className="text-sm text-muted-foreground border border-dashed border-border rounded-2xl p-6 text-center">{t('phase5.wave2.empty', 'Completa las misiones del Día 1 para abrir la Ola 2.')}</p>
                                )}
                                {catalogExtras.length > 0 && (
                                    <div className="mt-6">
                                        <h3 className="text-lg font-black text-foreground mb-3">{t('phase5.catalog.title', 'Catálogo complementario')}</h3>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 md:gap-5">
                                            <AnimatePresence mode="popLayout">
                                                {catalogExtras.map(m => renderWaveCard(m))}
                                            </AnimatePresence>
                                        </div>
                                    </div>
                                )}
                            </div>
                        );
                    }
                    const inWave = waveMissions.filter(m => m.wave === w);
                    if (inWave.length === 0) return null;
                    return (
                        <div key={w}>
                            <div className="flex items-center gap-2 mb-3 flex-wrap">
                                <h3 className="text-lg font-black text-foreground">{t('phase5.wave.title', 'Ola {{n}}', { n: w })}</h3>
                                {w >= 3 && (
                                    <Badge variant="outline" className="text-[9px] uppercase font-bold text-gold border-gold/30 bg-gold/10">{t('phase5.wave3.badge', 'Cooldown 3–4 días vs. desbloqueo inmediato con puntos')}</Badge>
                                )}
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 md:gap-5">
                                <AnimatePresence mode="popLayout">
                                    {inWave.map(m => renderWaveCard(m))}
                                </AnimatePresence>
                            </div>
                        </div>
                    );
                })}
            </div>
        )}

        {/* ============ VISTAS LEGACY (simples) ============ */}
        {activeTab !== 'waves' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 md:gap-5">
            {showDiscoveryCard && activeTab === 'active' && (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="col-span-full bg-gradient-hero-brand rounded-2xl p-6 md:p-8 text-white relative overflow-hidden shadow-lg border border-gold/30">
                    <div className="relative z-10 flex flex-col items-start justify-center h-full">
                        <h3 className="text-2xl md:text-3xl font-bold mb-2 text-white">{t('dashboard.discover_investor_profile')}</h3>
                        <p className="mb-6 opacity-90 text-sm md:text-base max-w-xl leading-relaxed">{t('dashboard.discover_investor_profile_desc')}</p>
                        <Button onClick={() => navigate('/genesis-quest')} className="bg-gradient-gold-brand text-[#063127] font-bold text-sm md:text-base px-6 py-5 rounded-xl shadow-glow-brand transition-all active:scale-95 border-none">
                            <Rocket className="w-4 h-4 mr-2"/> {t('dashboard.start_genesis_quest')}
                        </Button>
                    </div>
                </motion.div>
            )}

            <AnimatePresence mode="popLayout">
                {displayedQuests.map((quest) => (
                <motion.div
                    key={`${quest.type}-${quest.id}`}
                    layout
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    whileHover={(!quest.completed && !quest.isPending && !quest.isLocked) ? { scale: 1.02, y: -4 } : {}}
                    transition={{ duration: 0.2 }}
                    className={cn(`relative rounded-2xl border p-4 md:p-5 transition-all flex flex-col justify-between glass-card`,
                        (quest.completed || quest.isPending) ? 'opacity-80'
                        : quest.isLocked ? 'border-dashed opacity-70'
                        : 'border-gold/40 shadow-glow-brand'
                    )}
                >
                    <div>
                        <div className="flex justify-between items-start mb-3">
                            <div className="flex flex-wrap items-center gap-2">
                                <div className={cn(
                                    "p-1.5 rounded-lg flex items-center justify-center",
                                    quest.isLocked ? 'bg-muted text-muted-foreground'
                                    : (quest.completed || quest.isPending) ? 'bg-[#5b8370]/30 text-[#5b8370]'
                                    : 'bg-gradient-gold-brand text-[#063127] shadow-glow-brand'
                                )}>
                                    {quest.type === 'genesis' ? <FileText className="w-4 h-4" /> : <Target className="w-4 h-4" />}
                                </div>
                                {quest.isLocked && quest.lockReason === 'genesis_required' && (
                                    <Badge variant="outline" className="text-[9px] uppercase font-bold text-muted-foreground border-border bg-muted"><ShieldAlert className="w-3 h-3 mr-1"/> {t('quest.requires_genesis', 'Inicio')}</Badge>
                                )}
                                {quest.targetRole === 'pioneer' && (
                                    <Badge variant="outline" className={`text-[9px] uppercase font-bold ${quest.isLocked ? 'text-muted-foreground border-border bg-muted' : 'text-gold border-gold/30 bg-gold/10'}`}><Lock className={`w-3 h-3 mr-1 text-gold ${!quest.isLocked && 'hidden'}`}/> {t('quest.badges.pioneer', 'Pionero')}</Badge>
                                )}
                                {quest.pointsCost > 0 && (
                                    <Badge variant="outline" className="text-[9px] uppercase font-bold text-rose-500 bg-rose-500/10 border-rose-500/30">
                                        <ArrowUpRight className="w-3 h-3 mr-1"/> {formatNumber(quest.pointsCost)}
                                    </Badge>
                                )}
                            </div>
                            <span className={cn(
                                "flex items-center gap-1 text-xs font-black px-2 py-1 rounded-md shrink-0",
                                quest.isLocked ? 'text-muted-foreground bg-muted'
                                : (quest.completed || quest.isPending) ? 'text-[#5b8370] bg-[#5b8370]/10'
                                : 'text-gradient-gold bg-gold/10 border border-gold/20'
                            )}>
                                <Zap className="w-3 h-3 text-gold"/> +{formatNumber(quest.credits)}
                            </span>
                        </div>
                        <div className="mb-2">
                            <h3 className={cn("font-bold text-base leading-tight mb-1.5", quest.isLocked ? 'text-muted-foreground' : 'text-foreground')}>
                                {t(quest.title, quest.title)}
                            </h3>
                            <p className="text-[13px] text-muted-foreground leading-snug line-clamp-2">
                                {t(quest.description, quest.description)}
                            </p>
                        </div>
                    </div>

                    <Button
                        onClick={() => handleInteraction(quest)}
                        disabled={quest.completed || quest.isPending || processingId === quest.id || quest.isLocked || (quest.pointsCost > 0 && quest.pointsCost > (immatureBalance || 0))}
                        className={cn(
                            "w-full font-bold transition-all mt-4 h-10 text-xs sm:text-sm rounded-xl border",
                            quest.completed ? 'bg-muted text-gold border-transparent cursor-default'
                            : quest.isPending ? 'bg-gold/20 text-gold border-gold/30 cursor-default'
                            : quest.isLocked || (quest.pointsCost > 0 && quest.pointsCost > (immatureBalance || 0)) ? 'bg-muted/40 text-muted-foreground border-border cursor-not-allowed'
                            : 'bg-gradient-gold-brand text-[#063127] border-transparent shadow-glow-brand hover:brightness-110'
                        )}
                    >
                        {processingId === quest.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <div className="flex items-center justify-center">{getButtonText(quest)}</div>}
                    </Button>
                </motion.div>
                ))}
            </AnimatePresence>

            {displayedQuests.length === 0 && (
                <div className="col-span-full text-center py-12 text-muted-foreground border border-dashed border-border rounded-2xl bg-muted/30 mt-4">
                    {activeTab === 'active' ? (
                        <><Target className="w-10 h-10 mx-auto mb-3 opacity-30"/><p className="text-sm font-medium">{t('quest.empty_active', "No tienes misiones pendientes por ahora. ¡Vuelve pronto!")}</p></>
                    ) : (
                        <><History className="w-10 h-10 mx-auto mb-3 opacity-30"/><p className="text-sm font-medium">{t('quest.empty_history', "Aún no has completado ninguna misión.")}</p></>
                    )}
                </div>
            )}
        </div>
        )}
      </div>
    </div>
  );
};

export default QuestsSection;
