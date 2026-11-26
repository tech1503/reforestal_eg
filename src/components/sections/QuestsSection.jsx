import React, { useState, useEffect, useCallback, useMemo } from 'react';
import SectionIntro from '@/components/sections/SectionIntro';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useFinancial } from '@/contexts/FinancialContext';
import { supabase } from '@/lib/customSupabaseClient';
import { Button } from '@/components/ui/button';
import { Zap, Lock, Rocket, Check, Trophy, Target, Loader2, FileText, ShoppingBag, ShieldAlert, Clock, History, ArrowUpRight, Sprout, Gift, Unlock, MapPin, Timer } from 'lucide-react';
import { useToast } from '@/components/ui/use-toast';
import { cn, formatNumber } from '@/lib/utils';
import { useNavigate } from 'react-router-dom';
import { executeGamificationAction } from '@/utils/gamificationEngine';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Badge } from '@/components/ui/badge';
import PillarIcon from '@/components/icons/PillarIcons';
import {
  waveTwoOpenMissions, hitoUnlocked, HITO_PATHS, HITO_MISSION_CODE,
  buyInQuote, missionAccess, weeklyCheckinState, WEEKLY_CHECKIN_DAYS, WEEKLY_CHECKIN_REWARD,
} from '@/utils/phase5MissionsSkillTree';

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
  const [hasSubscription, setHasSubscription] = useState(false);
  const [lastCheckinAt, setLastCheckinAt] = useState(null);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState(null);
  const [checkingIn, setCheckingIn] = useState(false);

  const [activeTab, setActiveTab] = useState('waves'); // 'waves' | 'active' | 'completed'

  const hasGenesisProfile = !!profile?.genesis_profile;
  const showDiscoveryCard = !hasGenesisProfile;

  const fetchAllMissions = useCallback(async () => {
    try {
      setLoading(true);

      const [simpleQuestsRes, complexMissionsRes, simpleHistoryRes, complexHistoryRes, purchasesRes, pioneerRes,
        unlockRes, checkinRes, subRes] = await Promise.all([
          supabase.from('gamification_actions').select(`*, gamification_action_translations(language_code, action_title, description)`).in('action_type', ['Quest', 'quest', 'Mission Quest', 'mission_quest', 'Custom', 'custom', 'Gamification', 'gamification', 'Profile', 'profile', 'Contribution', 'contribution', 'Referral', 'referral']).eq('is_active', true).eq('is_visible', true),
          supabase.from('genesis_missions').select(`*, genesis_mission_translations!genesis_mission_translations_genesis_mission_id_fkey(language_code, title, description)`).eq('status', 'active'),
          supabase.from('gamification_history').select('action_name').eq('user_id', user.id),
          supabase.from('user_quest_responses').select('mission_id, review_status, is_correct, created_at').eq('user_id', user.id),
          supabase.from('user_purchases').select('product_id, exchange_products!inner(unlocks_quest_id)').eq('user_id', user.id).not('exchange_products.unlocks_quest_id', 'is', null),
          supabase.from('founding_pioneer_metrics').select('founding_pioneer_access_status').eq('user_id', user.id).maybeSingle(),
          supabase.from('mission_unlock_log').select('mission_id, method, paid_points').eq('user_id', user.id).eq('method', 'LIFO_BUYIN'),
          supabase.from('weekly_field_checkins').select('checked_in_at').eq('user_id', user.id).order('checked_in_at', { ascending: false }).limit(1).maybeSingle(),
          supabase.from('subscriptions').select('id, status, end_date').eq('user_id', user.id).eq('status', 'active').limit(1).maybeSingle(),
      ]);

      const simpleCompletedSet = new Set(simpleHistoryRes.data?.map(h => h.action_name) || []);
      const unlockedProductIds = new Set(purchasesRes.data?.map(p => p.exchange_products?.unlocks_quest_id) || []);

      const complexCompletedSet = new Set();
      const complexPendingSet = new Set();

      (complexHistoryRes.data || []).forEach(h => {
          if (h.review_status === 'approved' || h.review_status === 'auto_approved' || h.is_correct) {
              complexCompletedSet.add(h.mission_id);
          } else if (h.review_status === 'pending') {
              complexPendingSet.add(h.mission_id);
          }
      });

      // Fase 5: última misión de ola >= 3 completada (para el cooldown)
      const wave3plus = (complexMissionsRes.data || []).filter(m => (m.wave_number || 0) >= 3);
      const lastW3 = (complexHistoryRes.data || [])
        .filter(h => complexCompletedSet.has(h.mission_id))
        .map(h => h.created_at)
        .sort()
        .pop() || null;
      setLastWaveCompletionAt(lastW3);
      setCompletedIds(complexCompletedSet);
      setUnlockedIds(new Set((unlockRes.data || []).map(u => u.mission_id)));
      setHasSubscription(!!subRes.data && (!subRes.data.end_date || new Date(subRes.data.end_date) > new Date()));
      setLastCheckinAt(checkinRes.data?.checked_in_at || null);

      const userRole = profile?.role || 'user';
      const isPioneer = pioneerRes.data?.founding_pioneer_access_status === 'approved';
      const now = new Date();

      const checkAccess = (targetRoleRaw, isPremium = false, systemBinding = '') => {
          let targetRole = (targetRoleRaw || 'all').toLowerCase().trim();
          const binding = (systemBinding || '').toLowerCase().trim();
          // Fase 9: el rol legacy de la antigua plataforma de crowdfunding queda
          // absorbido por el modelo freemium actual (user_premium / pionero).
          if (userRole === 'admin') return { locked: false };
          if (binding === 'genesis_quest' || binding === 'initial_profile_quest') return { locked: false };
          if (!hasGenesisProfile) return { locked: true, reason: 'genesis_required' };
          if (isPremium) return { locked: false };
          if (targetRole === 'user_premium') {
              if (userRole !== 'user_premium' && !isPioneer) return { locked: true, reason: 'premium_required' };
          }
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
              const isPremium = unlockedProductIds.has(q.id) && q.target_role !== 'all' && q.target_role !== userRole;
              const access = checkAccess(q.target_role, isPremium, q.system_binding);
              return {
                  id: q.id, type: 'simple', title: trans.title, credits: q.impact_credits_value,
                  description: trans.description, slug: q.action_name, system_binding: q.system_binding,
                  action_type: q.action_type, completed: simpleCompletedSet.has(q.action_name),
                  isPending: false, isPremium, targetRole: q.target_role, isLocked: access.locked, lockReason: access.reason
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
            const access = checkAccess(q.target_role, false, 'genesis_rpg_mission');
            const pointsCost = q.points_cost || 0;
            const canAfford = pointsCost <= (immatureBalance || 0);
            return {
                id: q.id, type: 'genesis', title: trans.title, credits: q.impact_credit_reward,
                description: trans.description, slug: null,
                completed: complexCompletedSet.has(q.id), isPending: complexPendingSet.has(q.id),
                targetRole: q.target_role, isLocked: access.locked, lockReason: access.reason,
                category: q.category, level: q.level, gradeUnlock: q.grade_unlock,
                pointsCost, canAfford,
                // Fase 5 — metadatos de ola
                wave: q.wave_number || 0, code: q.mission_code, pillar: q.pillar_primary,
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

  useEffect(() => {
    if (user?.id) {
        fetchAllMissions();
        const sub1 = supabase.channel('gamification_updates').on('postgres_changes', { event: '*', schema: 'public', table: 'gamification_actions' }, () => fetchAllMissions()).subscribe();
        const sub2 = supabase.channel('genesis_updates').on('postgres_changes', { event: '*', schema: 'public', table: 'genesis_missions' }, () => fetchAllMissions()).subscribe();
        const sub3 = supabase.channel('purchases_updates').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'user_purchases', filter: `user_id=eq.${user.id}` }, () => fetchAllMissions()).subscribe();
        const sub4 = supabase.channel('user_responses_updates').on('postgres_changes', { event: '*', schema: 'public', table: 'user_quest_responses', filter: `user_id=eq.${user.id}` }, () => fetchAllMissions()).subscribe();
        const sub5 = supabase.channel('unlock_updates').on('postgres_changes', { event: '*', schema: 'public', table: 'mission_unlock_log', filter: `user_id=eq.${user.id}` }, () => fetchAllMissions()).subscribe();
        const sub6 = supabase.channel('checkin_updates').on('postgres_changes', { event: '*', schema: 'public', table: 'weekly_field_checkins', filter: `user_id=eq.${user.id}` }, () => fetchAllMissions()).subscribe();
        return () => { [sub1, sub2, sub3, sub4, sub5, sub6].forEach(s => supabase.removeChannel(s)); }
    } else {
        setLoading(false);
    }
  }, [user?.id, fetchAllMissions]);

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

  // Fase 5 — Buy-In LIFO (Nivel 3/4): 50% de la recompensa bruta, 100% → Topf B
  const handleUnlockBuyIn = async (mission) => {
      setProcessingId(mission.id);
      try {
          const { data, error } = await supabase.rpc('unlock_mission_lifo_buyin', { p_mission_id: mission.id });
          if (error) throw error;
          if (data?.status === 'subscription_free') {
              toast({ title: t('phase5.buyin.subscription_title', 'Suscripción activa'), description: t('phase5.buyin.subscription_desc', 'Con tu suscripción todas las misiones están abiertas sin espera ni costo.') });
          } else {
              const q = buyInQuote(mission);
              toast({
                  title: t('phase5.buyin.unlocked_title', 'Misión desbloqueada'),
                  description: t('phase5.buyin.unlocked_desc', { cost: data?.paid_points ?? q.cost, net: data?.net_reward ?? q.net, defaultValue: `Pagaste {{cost}} P (reciclados al fondo comunitario). Recompensa neta: +{{net}} P.` }),
                  className: "bg-[#063127] text-white"
              });
          }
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
              description: t('phase5.checkin.desc', { a: WEEKLY_CHECKIN_REWARD.actorPoints, m: WEEKLY_CHECKIN_REWARD.myzelPoints, xp: WEEKLY_CHECKIN_REWARD.xpA, defaultValue: `+${WEEKLY_CHECKIN_REWARD.actorPoints} P actor, +${WEEKLY_CHECKIN_REWARD.myzelPoints} P micelio, +${WEEKLY_CHECKIN_REWARD.xpA} XP A. Tu nodo brilla al 100%.` }),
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

  // ---------- Fase 5: derivaciones de olas ----------
  const wave2 = waveMissions.filter(m => m.wave === 2);
  const wave3 = waveMissions.filter(m => m.wave === 3);
  const wave4 = waveMissions.filter(m => m.wave === 4);
  const hitoMission = wave2.find(m => m.code === HITO_MISSION_CODE);
  const roll = waveTwoOpenMissions(wave2, completedIds);
  const hitoReady = hitoUnlocked(wave2, completedIds, immatureBalance || 0);
  const checkin = weeklyCheckinState(lastCheckinAt);
  const pointsNow = immatureBalance || 0;

  const accessFor = (m) => missionAccess(m, {
      hasSubscription,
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
                              {m.pillar ? <PillarIcon pillar={m.pillar} size={18} animate={false} /> : <FileText className="w-4 h-4" />}
                          </div>
                          <Badge variant="outline" className="text-[9px] uppercase font-bold text-gold border-gold/30 bg-gold/10">
                              {m.code || `L${m.level}`}
                          </Badge>
                          {m.pillar && (
                              <Badge variant="outline" className="text-[9px] uppercase font-bold border-border text-muted-foreground">
                                  {m.pillar === 'A' ? 'Umwelt' : m.pillar === 'D' ? 'Daten' : 'Community'}
                              </Badge>
                          )}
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
                              {' '}<span className="opacity-80">{t('phase5.cooldown.hint', 'Con suscripción desde 4,99 €/mes todas las misiones están abiertas sin espera.')}</span>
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
                                  {t('phase5.buyin.button', { cost: quote.cost, defaultValue: `Desbloquear ahora por ${quote.cost} P` })}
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
                      {t('phase5.checkin.card_desc', { days: WEEKLY_CHECKIN_DAYS, a: WEEKLY_CHECKIN_REWARD.actorPoints, m: WEEKLY_CHECKIN_REWARD.myzelPoints, xp: WEEKLY_CHECKIN_REWARD.xpA, defaultValue: `1× cada ${WEEKLY_CHECKIN_DAYS} días: +${WEEKLY_CHECKIN_REWARD.actorPoints} P actor, +${WEEKLY_CHECKIN_REWARD.myzelPoints} P micelio, +${WEEKLY_CHECKIN_REWARD.xpA} XP A — tu parcela cura al 100%.` })}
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
    <div className="relative w-full overflow-hidden rounded-3xl shadow-sm bg-card border border-border">
      <div className="p-5 md:p-8 space-y-6">
        <SectionIntro id="quests" />
        {/* Cabecera Principal */}
        <div className="flex items-center justify-between flex-wrap gap-4 mb-8">
            <div className="flex items-center gap-3">
                <div className="p-2.5 bg-gradient-gold-brand shadow-glow-brand rounded-xl text-[#063127]">
                    <Trophy className="w-5 h-5 md:w-6 md:h-6"/>
                </div>
                <div>
                  <h2 className="text-xl md:text-2xl font-bold text-foreground">{t('quest.title', 'Misiones y Logros')}</h2>
                  <p className="text-xs md:text-sm text-muted-foreground">{t('phase5.subtitle', 'Catálogo de 30 días · Olas 2–4 · Skill-Tree · Hitos')}</p>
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

        {/* ============ FASE 5 — VISTA OLAS ============ */}
        {activeTab === 'waves' && (
            <div className="space-y-8">
                {renderCheckinCard()}
                {renderHitoCard()}

                {/* Ola 2 — rodillo "siempre 2 abiertas" */}
                <div>
                    <div className="flex items-center gap-2 mb-3">
                        <h3 className="text-lg font-black text-foreground">{t('phase5.wave2.title', 'Ola 2 · Nivel 2 — "Siempre 2 abiertas"')}</h3>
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
                </div>

                {/* Ola 3 */}
                {wave3.length > 0 && (
                <div>
                    <div className="flex items-center gap-2 mb-3 flex-wrap">
                        <h3 className="text-lg font-black text-foreground">{t('phase5.wave3.title', 'Ola 3 · Nivel 3')}</h3>
                        <Badge variant="outline" className="text-[9px] uppercase font-bold text-gold border-gold/30 bg-gold/10">{t('phase5.wave3.badge', 'Cooldown 3–4 días vs. desbloqueo inmediato con puntos')}</Badge>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 md:gap-5">
                        <AnimatePresence mode="popLayout">
                            {wave3.map(m => renderWaveCard(m))}
                        </AnimatePresence>
                    </div>
                </div>
                )}

                {/* Ola 4 */}
                {wave4.length > 0 && (
                <div>
                    <div className="flex items-center gap-2 mb-3 flex-wrap">
                        <h3 className="text-lg font-black text-foreground">{t('phase5.wave4.title', 'Ola 4 · Nivel 4 — Quests Profundas I–IV')}</h3>
                        <Badge variant="outline" className="text-[9px] uppercase font-bold text-gold border-gold/30 bg-gold/10">{t('phase5.wave4.badge', 'Buy-In 5–10 P → 25 P brutos / +50 XP')}</Badge>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 md:gap-5">
                        <AnimatePresence mode="popLayout">
                            {wave4.map(m => renderWaveCard(m))}
                        </AnimatePresence>
                    </div>
                </div>
                )}

                {/* Catálogo complementario */}
                {waveMissions.filter(m => m.wave === 2 && m.code !== HITO_MISSION_CODE && !['2.1','2.2','2.3','2.4'].includes(m.code)).length > 0 && (
                <div>
                    <h3 className="text-lg font-black text-foreground mb-3">{t('phase5.catalog.title', 'Catálogo complementario')}</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 md:gap-5">
                        <AnimatePresence mode="popLayout">
                            {waveMissions.filter(m => m.wave === 2 && m.code !== HITO_MISSION_CODE && !['2.1','2.2','2.3','2.4'].includes(m.code)).map(m => renderWaveCard(m))}
                        </AnimatePresence>
                    </div>
                </div>
                )}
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
                                {quest.targetRole === 'user_premium' && (
                                    <Badge variant="outline" className={`text-[9px] uppercase font-bold ${quest.isLocked ? 'text-muted-foreground border-border bg-muted' : 'text-gold border-gold/30 bg-gold/10'}`}><Lock className={`w-3 h-3 mr-1 text-gold ${!quest.isLocked && 'hidden'}`}/> {t('quest.badges.premium', 'Premium')}</Badge>
                                )}
                                {quest.targetRole === 'pioneer' && (
                                    <Badge variant="outline" className={`text-[9px] uppercase font-bold ${quest.isLocked ? 'text-muted-foreground border-border bg-muted' : 'text-gold border-gold/30 bg-gold/10'}`}><Lock className={`w-3 h-3 mr-1 text-gold ${!quest.isLocked && 'hidden'}`}/> {t('quest.badges.pioneer', 'Pionero')}</Badge>
                                )}
                                {quest.isPremium && (
                                    <Badge variant="outline" className="text-[9px] uppercase font-bold text-gold bg-gold/10 border-gold/30"><ShoppingBag className="w-3 h-3 mr-1 text-gold"/> {t('quest.badges.premium', 'Premium')}</Badge>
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
