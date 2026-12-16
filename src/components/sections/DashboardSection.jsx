import React, { useState, useEffect } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import SectionIntro from '@/components/sections/SectionIntro';
import ConceptRoadmapWidget from '@/components/sections/ConceptRoadmapWidget';
import XpProgressionPanel from '@/components/sections/XpProgressionPanel';
import {
  Info, ShieldCheck, Coins, Leaf, Zap, Wallet, Calendar, Activity, TreePine,
  Target, Users, ArrowRight, Loader2, Gift, ShoppingBag, Unlock, Copy, Check, Landmark
} from 'lucide-react';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useFinancial } from '@/contexts/FinancialContext';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import TerraUtopiaAirlockCard from '@/components/early-access/TerraUtopiaAirlockCard';
import { supabase } from '@/lib/customSupabaseClient';
import { dm2PerM2 } from '@/utils/phase95SystemConfig';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import LandDollarDisplay from '@/components/LandDollarDisplay';
//import ReforestaProjectWidget from '@/components/ReforestaProjectWidget';
import PillarXpBars from '@/components/ui/PillarXpBars';
import AnimatedNumber from '@/components/ui/AnimatedNumber';
import BadgesShowcase from '@/components/BadgesShowcase';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/use-toast';
import { format } from 'date-fns';
import { formatNumber } from '@/lib/utils';
import { appUrlFor } from '@/utils/phase4Phygital';

// ============================================================
// MOTION PRESETS — Myzel 3.0 Premium (2D Fluid Motion)
// ============================================================
const EASE_OUT_EXPO = [0.16, 1, 0.3, 1];

const staggerContainer = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.08, delayChildren: 0.05 } },
};

const bentoLift = {
  hidden: { opacity: 0, y: 30, scale: 0.95 },
  visible: (i) => ({ 
    opacity: 1, y: 0, scale: 1, 
    transition: { type: 'spring', stiffness: 220, damping: 24, delay: 0.05 + (i * 0.08) } 
  }),
};

const bentoItem = {
  hidden: { opacity: 0, y: 32, scale: 0.97 },
  visible: (i) => ({
    opacity: 1, y: 0, scale: 1,
    transition: { type: 'spring', stiffness: 220, damping: 26, delay: 0.05 + ((i || 0) * 0.07) },
  }),
};

const magneticHover = {
  whileHover: { scale: 1.03, y: -5 },
  whileTap: { scale: 0.97 },
  transition: { type: 'spring', stiffness: 300, damping: 20 },
};

// ============================================================
// COMPONENTE PRINCIPAL: DASHBOARD
// ============================================================
const DashboardSection = () => {
  const { user, profile } = useAuth();
  const shouldReduceMotion = useReducedMotion();
  const { t } = useTranslation();
  const navigate = useNavigate();

  const {
    landDollar, impactCredits, immatureBalance, matureBalance, consolidatedDm2, loading: financialLoading,
  } = useFinancial();

  // R2-B — tarjeta resumen conectada en vivo a get_member_share_summary()
  // EA4 — flujo único de candados (isSectionLocked ya incluye isEarlyAccess)
  const { config, isEarlyAccess, isSectionLocked } = useSystemConfig();
  const dm2m2 = dm2PerM2(config);
  const [shareSummary, setShareSummary] = useState(null);
  // S2 — saldos vivos: Puntos (P) vía get_p_wallet_summary y XP vía get_user_xp_and_progression_summary
  const [pSummary, setPSummary] = useState(null);
  const [xpSummary, setXpSummary] = useState(null);
  useEffect(() => {
    if (!user?.id) return;
    supabase.rpc('get_member_share_summary')
      .then(({ data, error }) => { if (!error && data?.ok) setShareSummary(data); })
      .catch(() => {});
    supabase.rpc('get_p_wallet_summary')
      .then(({ data, error }) => { if (!error && data?.ok) setPSummary(data); })
      .catch(() => {});
    supabase.rpc('get_user_xp_and_progression_summary')
      .then(({ data, error }) => { if (!error && data?.ok) setXpSummary(data); })
      .catch(() => {});
  }, [user?.id]);

  const [isLandDollarModalOpen, setIsLandDollarModalOpen] = useState(false);
  // Fase 10 — acceso directo «Regalar Land-Dollar (100 P)»: comparte tu enlace www.reforest.al/[nickname]
  const [isGiftModalOpen, setIsGiftModalOpen] = useState(false);
  const [giftCopied, setGiftCopied] = useState(false);
  const { toast } = useToast();
  const giftLink = appUrlFor(profile?.nickname || profile?.referral_code || 'start');

  // Pantalla de Carga Segura
  if (financialLoading) {
    return (
      <div className="flex justify-center min-h-[60vh] items-center bg-transparent">
        <Loader2 className="animate-spin w-12 h-12 text-emerald-600 dark:text-emerald-400" />
      </div>
    );
  }

  const registrationDate = user?.created_at ? format(new Date(user.created_at), 'MMM d, yyyy') : '-';
  // S2 — Land-Dollar Activo cuando el socio ya tiene nickname asignado (www.reforest.al/[nickname])
  const hasPersonalLink = Boolean(profile?.nickname || profile?.referral_code);
  const isLandDollarActive = hasPersonalLink || landDollar?.status === 'ROOTED' || landDollar?.status === 'ASSIGNED';
  const landDollarStatus = isLandDollarActive ? t('dashboard.status.active', 'Activo') : t('dashboard.status.pending', 'Pendiente');
  const userNickname = profile?.nickname || profile?.referral_code || profile?.name || t('dashboard.pioneer', 'Pionero');

  // S2 — separación estricta P vs. XP (todo en vivo desde los RPCs, cero hardcode)
  const pMaturing = Number(pSummary?.unmatured_p) || 0;            // en maduración (30 días)
  const pFreeChoice = Number(pSummary?.matured_stage_a_p) || 0;     // maduros de libre elección (12 meses)
  const pReserved = Number(pSummary?.parked_weg_b_p) || 0;          // reservados
  const pPermanent = Number(pSummary?.matured_stage_b_p) || 0;      // saldo permanente
  const pTotal = pMaturing + pFreeChoice + pReserved + pPermanent || Number(impactCredits) || 0;
  const xpTotal = Number(xpSummary?.xp) || 0;
  const xpLevel = Number(xpSummary?.xp_level) || 1;
  const xpNext = Number(xpSummary?.xp_next_level_threshold) || null;
  const fEff = Number(xpSummary?.effective_multiplier?.f_eff) || 1;
  const permeabilityPct = Math.round((Number(xpSummary?.d_myzel_permeability) || 0) * 100);
  const backedDm2 = Number(shareSummary?.rechnerisch_voll_eingezahlte_anteile) || 0;
  const backedM2 = dm2m2 > 0 ? backedDm2 / dm2m2 : 0;
  const pStates = [
    { key: 'maturing', label: t('dashboard.points_card.maturing', 'En maduración (30 días)'), value: pMaturing, dot: 'bg-emerald-500' },
    { key: 'free_choice', label: t('dashboard.points_card.free_choice', 'Maduros de libre elección (12 meses)'), value: pFreeChoice, dot: 'bg-amber-500' },
    { key: 'reserved', label: t('dashboard.points_card.reserved', 'Reservados'), value: pReserved, dot: 'bg-blue-500' },
    { key: 'permanent', label: t('dashboard.points_card.permanent', 'Saldo permanente'), value: pPermanent, dot: 'bg-purple-500' },
  ];

  // Cálculos SVG para el Anillo de maduración (Circunferencia = 534)
  const totalLifo = Math.max((Number(immatureBalance) || 0) + (Number(matureBalance) || 0), 1);
  const greenDash = ((Number(immatureBalance) || 0) / totalLifo) * 534;
  const goldDash = ((Number(matureBalance) || 0) / totalLifo) * 534;

  return (
    <div className="relative w-full min-h-screen bg-background dark:bg-transparent overflow-hidden transition-colors duration-500">
      
      {/* FONDOS ANIMADOS LATENTES */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
        <motion.div 
          {...(!shouldReduceMotion && {
            animate: { x: [0, 120, -60, 0], y: [0, -90, 70, 0], scale: [1, 1.25, 1] },
            transition: { duration: 20, repeat: Infinity, ease: 'linear' }
          })}
          className="absolute -top-32 -left-32 h-[600px] w-[600px] rounded-full bg-emerald-400/30 dark:bg-emerald-500/15 blur-[120px]" 
        />
        <motion.div 
          {...(!shouldReduceMotion && { 
            animate: { x: [0, -90, 80, 0], y: [0, 110, -50, 0], scale: [1, 1.3, 1] }, 
            transition: { duration: 25, repeat: Infinity, ease: 'linear' } 
          })} 
          className="absolute top-1/4 -right-32 h-[500px] w-[500px] rounded-full bg-amber-300/40 dark:bg-amber-500/10 blur-[100px]" 
        />
        <motion.div 
          {...(!shouldReduceMotion && { 
            animate: { x: [0, 70, -100, 0], y: [0, -70, 90, 0] }, 
            transition: { duration: 22, repeat: Infinity, ease: 'linear' } 
          })} 
          className="absolute -bottom-32 left-1/3 h-[450px] w-[450px] rounded-full bg-blue-300/30 dark:bg-blue-500/10 blur-[100px]" 
        />
        
        {/* Patrón de Malla Sutil */}
        <div className="absolute inset-0 opacity-[0.03] dark:opacity-[0.02]" style={{ backgroundImage: 'linear-gradient(rgba(0,0,0,0.8) 1px, transparent 1px), linear-gradient(90deg, rgba(0,0,0,0.8) 1px, transparent 1px)', backgroundSize: '64px 64px' }} />
      </div>

      <div className="relative z-10 space-y-12 max-w-7xl mx-auto pb-20 pt-6 px-4 sm:px-6 lg:px-8">

        <LandDollarInfoModal isOpen={isLandDollarModalOpen} onClose={() => setIsLandDollarModalOpen(false)} t={t} />
        <SectionIntro id="dashboard" />

        {/* FASE EA2 — Early Access: pionero + acceso a cofundadores + esclusa externa */}
        {isEarlyAccess && (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-gold/30 bg-card p-4 shadow-sm">
            <Badge className="bg-gold/15 text-gold border border-gold/30 px-3 py-1 text-[10px] font-black uppercase tracking-widest">
              {t('ea2.badge.pioneer', 'Pionero Early Access')}
            </Badge>
            <p className="min-w-[200px] flex-1 text-xs text-muted-foreground">
              {t('ea2.banner.desc', 'Early Access es gratuito y sin cobros: explora las misiones, suma XP unificado y únete a los cofundadores pioneros.')}
            </p>
            <Button
              onClick={() => navigate('/dashboard/cofounders')}
              className="h-10 rounded-xl bg-gradient-gold px-4 text-sm font-black text-[#063127] hover:brightness-110 shadow-glow"
            >
              {t('ea2.banner.cta', 'Ver cofundadores')}
            </Button>
          </div>
        )}
        {isEarlyAccess && <TerraUtopiaAirlockCard />}

        {/* HEADER DE BIENVENIDA */}
        <motion.header
          initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 24, filter: 'blur(8px)' }}
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          // S3: el filtro usa una transición por duración (sin overshoot de spring):
          // así el desenfoque jamas baja de 0px (evita el keyframe inválido negativo)
          transition={shouldReduceMotion ? { duration: 0.2 } : {
            opacity: { duration: 0.3, ease: 'easeOut' },
            y: { type: 'spring', stiffness: 160, damping: 22 },
            filter: { duration: 0.45, ease: 'easeOut' },
          }}
          className="flex flex-col sm:flex-row justify-between items-center gap-6 py-4"
        >
          <div className="text-center sm:text-left">
            <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.1 }}>
              <Badge className="bg-amber-100 text-amber-900 border border-amber-300 dark:border-0 dark:bg-gradient-gold dark:text-[#063127] shadow-sm dark:shadow-glow mb-3 font-extrabold uppercase tracking-widest px-3 py-1">
                {isEarlyAccess ? t('ea2.badge.pioneer', 'Pionero Early Access') : t('dashboard.status.verified', 'Socio Activo')}
              </Badge>
            </motion.div>
            <h1 className="text-4xl md:text-5xl font-black text-slate-900 dark:text-white drop-shadow-sm tracking-tight">
              {t('dashboard.welcome', 'Hola')}, <span className="text-gradient-gold">{userNickname}</span>
            </h1>
            <p className="text-lg text-slate-600 dark:text-emerald-100/70 mt-2 font-medium max-w-2xl">
              {t('dashboard.subtitle', 'Visualiza tu impacto, desarrolla tus habilidades y fortalece el micelio de Reforestal.')}
            </p>
            {/* SYNC-3 — insignias cosméticas junto al saludo */}
            <BadgesShowcase variant="inline" />
            {isEarlyAccess && (
              <p className="mt-1 max-w-2xl text-[11px] font-medium text-muted-foreground">
                {t('ea2.legal.operator', 'Reforestal · Early Access — plataforma comunitaria, · proyecto en preparación para futura transferencia a Reforestal eG en constitución · Operador:')}{' '}
                <strong className="text-foreground">Peter Rosinski</strong>
              </p>
            )}
          </div>
          {/* Fase 10 — 3 botones de acción directa en la cabecera */}
          <motion.div {...magneticHover} className="flex flex-wrap items-center justify-center sm:justify-end gap-3">
            <Button
              onClick={() => setIsGiftModalOpen(true)}
              title={isEarlyAccess
                ? t('ea2.dashboard.share_hint', 'Comparte tu enlace personal www.reforest.al/[nickname] para sumar aliados a tu Red Micelio.')
                : t('dashboard.direct.gift_hint', 'Comparte tu enlace personal www.reforest.al/[nickname] o configura el presupuesto del regalo (100 P = 1 dm²) en la Red Myzel.')}
              className="bg-emerald-600 hover:bg-emerald-700 dark:hover:bg-emerald-500 text-white font-bold rounded-2xl shadow-lg dark:shadow-glow h-12 px-5 text-sm group"
            >
              <Gift className="w-4 h-4 mr-2 group-hover:scale-110 transition-transform" />
              {isEarlyAccess ? t('ea2.dashboard.share', 'Compartir mi enlace') : t('dashboard.direct.gift', 'Regalar Land-Dollar')}
            </Button>
            {!isSectionLocked('trueque') && (
            <Button
              onClick={() => navigate('/dashboard/trueque')}
              title={t('dashboard.direct.market_hint', 'Abre el Mercado Comunitario: canjea Land-Dollars digitales con tus puntos y aporta al Fondo Comunitario.')}
              //variant="outline"
              className="bg-emerald-600 hover:bg-emerald-700 dark:hover:bg-emerald-500 text-white font-bold rounded-2xl shadow-lg dark:shadow-glow h-12 px-5 text-sm group"
            >
              <ShoppingBag className="w-4 h-4 mr-2" />
              {t('dashboard.direct.market', 'Mercado Comunitario')}
            </Button>
            )}
            <Button
              onClick={() => navigate('/dashboard/quests')}
              title={t('dashboard.direct.quests_hint', 'Abre tus misiones: desbloquea niveles y gana XP en Ecología, Transparencia y Comunidad.')}
              className="bg-emerald-600 hover:bg-emerald-700 dark:hover:bg-emerald-500 text-white font-bold rounded-2xl shadow-lg dark:shadow-glow h-12 px-5 text-sm group"
            >
              <Unlock className="w-4 h-4 mr-2 group-hover:scale-110 transition-transform" />
              {t('dashboard.direct.quests', 'Desbloquear Misiones')}
              <ArrowRight className="w-4 h-4 ml-2 group-hover:translate-x-1 transition-transform" />
            </Button>
          </motion.div>
        </motion.header>

        {/* Fase 10 — Modal «Regalar Land-Dollar»: enlace canónico + acceso al panel de regalo */}
        <Dialog open={isGiftModalOpen} onOpenChange={(o) => !o && setIsGiftModalOpen(false)}>
          <DialogContent className="sm:max-w-md bg-white dark:bg-[#05231c] border border-slate-200 dark:border-white/10 rounded-3xl p-6">
            <DialogHeader>
              <DialogTitle className="text-xl font-black text-slate-900 dark:text-white flex items-center gap-2">
                <Gift className="w-5 h-5 text-gold" /> {isEarlyAccess ? t('ea2.dashboard.share_modal_title', 'Compartir mi enlace') : t('dashboard.gift_modal.title', 'Regalar un Land-Dollar')}
              </DialogTitle>
              <DialogDescription className="text-sm text-slate-600 dark:text-white/70">
                {isEarlyAccess
                  ? t('ea2.dashboard.share_modal_desc', 'Comparte tu enlace personal e invita a tus aliados a sumarse a tu Red Micelio.')
                  : t('dashboard.gift_modal.desc', 'Comparte tu enlace personal: quien lo abra enraíza 1 dm² contigo como padrino. 100 P = 1 dm².')}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2">
              <div className="flex gap-2">
                <Input readOnly value={giftLink} className="font-mono text-xs bg-slate-50 dark:bg-black/20" />
                <Button
                  size="sm"
                  onClick={() => {
                    navigator.clipboard?.writeText(giftLink).catch(() => {});
                    setGiftCopied(true);
                    toast({ title: t('common.copied_clipboard', 'Copiado al portapapeles') });
                    setTimeout(() => setGiftCopied(false), 2000);
                  }}
                >
                  {giftCopied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                </Button>
              </div>
              <Button
                className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                onClick={() => { setIsGiftModalOpen(false); navigate('/dashboard/myzel'); }}
              >
                {isEarlyAccess ? t('ea2.dashboard.share_modal_cta', 'Abrir mi Red Micelio') : t('dashboard.gift_modal.open_panel', 'Configurar presupuesto de regalo en la Red Myzel')}
                <ArrowRight className="w-4 h-4 ml-2" />
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        {/* STATS RÁPIDOS (Tu Diseño Original Respetado) */}
        <motion.div
            variants={staggerContainer}
            initial="hidden"
            animate="visible"
            className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4 mb-8"
        >
            <StatCard
                icon={Calendar}
                iconColor="text-[#063127]"
                bgColor="bg-gradient-gold shadow-glow"
                label={t('dashboard.registration_date', 'Fecha de Registro')}
                value={registrationDate}
                index={3}
            />
            {/* S2 — Puntos (P): tarjeta propia, separada de la XP */}
            <StatCard
                icon={Coins}
                iconColor="text-[#063127]"
                bgColor="bg-gradient-gold shadow-glow"
                label={t('dashboard.points_card.title', 'Puntos (P)')}
                value={<AnimatedNumber value={pTotal} />}
                index={1}
            />
            {/* S2 — XP / Progresión: tarjeta propia, separada de los Puntos (P) */}
            <StatCard
                icon={Zap}
                iconColor="text-[#063127]"
                bgColor="bg-gradient-gold shadow-glow"
                label={t('dashboard.xp_card.title', 'Experiencia (XP)')}
                value={`${formatNumber(xpTotal)} XP · ${t('dashboard.xp_card.level', 'Nivel')} ${xpLevel}`}
                index={4}
            />
            <StatCard
                icon={TreePine}
                iconColor="text-[#063127]"
                bgColor="bg-gradient-gold shadow-glow"
                label={t('dashboard.assets.land_title', 'Suelo Consolidado')}
                value={isEarlyAccess ? t('ea2.dashboard.soil.state', 'Comunidad → Pionero') : `${consolidatedDm2 || 0} dm²`}
                index={0}
            />
            <StatCard
                icon={Wallet}
                iconColor="text-[#063127]"
                bgColor="bg-gradient-gold shadow-glow"
                label={t('dashboard.land_dollar.title.simple', 'Land-Dollar')}
                value={landDollarStatus}
                index={2}
            />
        </motion.div>

                {/* 2. RED MYZEL / RED MICELIO — módulo independiente debajo de las tarjetas */}
        <motion.section
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-50px' }}
            transition={{ type: 'spring', stiffness: 180, damping: 24 }}
            className="w-full flex justify-center"
        >
            <div className="w-full max-w-xl">
                <Card className="bg-white/70 dark:bg-[#05231c]/70 backdrop-blur-2xl border border-slate-200 dark:border-purple-500/20 shadow-xl hover:shadow-2xl hover:border-purple-400/50 transition-all duration-300 flex-1 flex flex-col justify-center overflow-hidden">
                    <CardContent className="p-6 flex flex-col justify-between h-full">
                        <div className="flex items-center gap-2 mb-2">
                            <Activity className="w-5 h-5 text-purple-600 dark:text-purple-400" />
                            <h4 className="font-black text-slate-900 dark:text-white text-base">{t('dashboard.myzel.network', 'Red Micelio')}</h4>
                        </div>
                        <div className="flex items-end justify-between mb-3">
                            <span className="text-3xl font-black text-purple-600 dark:text-purple-400 tabular-nums leading-none">{permeabilityPct}%</span>
                            <span className="text-xs text-slate-500 dark:text-white/50 font-medium uppercase tracking-wider">{t('dashboard.myzel.permeability', 'Permeabilidad del micelio')}</span>
                        </div>
                        <div className="h-2 w-full bg-slate-200 dark:bg-white/10 rounded-full overflow-hidden">
                            <motion.div 
                                initial={{ width: 0 }} 
                                whileInView={{ width: `${Math.max(0, Math.min(100, permeabilityPct))}%` }} 
                                viewport={{ once: true }}
                                transition={{ duration: 1.5, ease: EASE_OUT_EXPO, delay: 0.2 }}
                                className="h-full bg-gradient-to-r from-purple-500 to-purple-400 dark:to-purple-300 w-full rounded-full shadow-sm dark:shadow-[0_0_10px_rgba(168,85,247,0.6)]"
                            />
                        </div>
                    </CardContent>
                </Card>
            </div>
        </motion.section>

        {/* S3 — Tabla de Progresión de Niveles XP + aviso transparente de permeabilidad */}
        <XpProgressionPanel summary={xpSummary} />

        {/* 3. CÓMO FUNCIONA REFORESTAL — explicación del modelo */}
        <ProjectVisionWidget t={t} />

        {/* 4. ROADMAP — Mapa Conceptual Interactivo 2.5D */}
        <ConceptRoadmapWidget />

                {/* BENTO GRID PRINCIPAL (MYZEL 3.0) */}
        <motion.div variants={staggerContainer} initial="hidden" animate="visible" className="grid grid-cols-1 lg:grid-cols-12 gap-6">

            {/* 1. MÓDULO WALLET LIFO */}
            <motion.div variants={bentoLift} custom={0} className="lg:col-span-5 h-full">
                <Card className="bg-white/70 dark:bg-[#05231c]/70 backdrop-blur-2xl border border-slate-200 dark:border-emerald-500/20 shadow-xl hover:shadow-2xl hover:border-emerald-400/50 transition-all duration-500 h-full overflow-hidden relative group">
                    <div className="absolute top-0 right-0 w-48 h-48 bg-emerald-400/20 dark:bg-emerald-500/10 rounded-full blur-[60px] group-hover:scale-125 transition-all duration-700" />
                    <CardContent className="p-6 flex flex-col justify-between h-full relative z-10">
                        <div>
                            <div className="flex items-center gap-3 mb-6">
                                <div className="p-2.5 bg-emerald-100 dark:bg-emerald-500/20 rounded-2xl border border-emerald-200 dark:border-emerald-400/20 shadow-sm"><Wallet className="w-5 h-5 text-emerald-600 dark:text-emerald-400" /></div>
                                <div>
                                    <h3 className="text-base font-black text-slate-900 dark:text-white leading-tight">{t('dashboard.vesting.title', 'Tu cartera viva')}</h3>
                                    <p className="text-xs text-slate-500 dark:text-emerald-400/80 font-medium">{t('dashboard.vesting.subtitle', 'Energía en maduración y energía lista para cosechar.')}</p>
                                </div>
                            </div>

                            {/* ANILLOS LIFO ANIMADOS */}
                            <div className="flex justify-center mb-6 relative">
                                <div className="relative w-44 h-44 flex items-center justify-center">
                                    <motion.div 
                                      animate={{ scale: [1, 1.15, 1], opacity: [0.3, 0.6, 0.3] }} 
                                      transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }} 
                                      className="absolute inset-0 rounded-full bg-emerald-400/20 dark:bg-emerald-500/10 blur-2xl z-0" 
                                    />
                                    <svg width="176" height="176" viewBox="0 0 200 200" className="transform -rotate-90 absolute z-10 drop-shadow-md">
                                        <circle cx="100" cy="100" r="85" stroke="currentColor" className="text-slate-200 dark:text-white/10" strokeWidth="12" fill="none" />
                                        <motion.circle 
                                            cx="100" cy="100" r="85" stroke="#10b981" strokeWidth="12" fill="none" strokeLinecap="round" 
                                            initial={{ strokeDasharray: '0, 1000' }}
                                            animate={{ strokeDasharray: `${greenDash}, 1000` }}
                                            transition={{ duration: 1.5, ease: EASE_OUT_EXPO, delay: 0.2 }}
                                        />
                                        <motion.circle 
                                            cx="100" cy="100" r="85" stroke="#f59e0b" strokeWidth="12" fill="none" strokeLinecap="round" 
                                            initial={{ strokeDasharray: '0, 1000' }}
                                            animate={{ strokeDasharray: `${goldDash}, 1000` }}
                                            transition={{ duration: 1.5, ease: EASE_OUT_EXPO, delay: 0.4 }}
                                            strokeDashoffset={`-${greenDash}`} 
                                        />
                                    </svg>
                                    <div className="text-center z-20 flex flex-col items-center">
                                        <span className="text-4xl font-black text-slate-900 dark:text-white drop-shadow-sm"><AnimatedNumber value={Number(immatureBalance) || 0} /></span>
                                        <span className="text-[10px] uppercase tracking-widest text-emerald-600 dark:text-emerald-300 font-bold">{t('dashboard.vesting.immature_label', 'Verdes')}</span>
                                    </div>
                                </div>
                            </div>
                        </div>
                        
                        {/* S2 — los 4 estados de los Puntos (P), en vivo desde get_p_wallet_summary() */}
                        {/* EA4 — en early_access se oculta el desglose financiero de 4 estados */}
                        {!isEarlyAccess && (
                        <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs font-bold mb-6">
                            {pStates.map((s) => (
                                <div key={s.key} className="flex items-center gap-2">
                                    <span className={`w-3 h-3 rounded-full ${s.dot} shadow-sm shrink-0`} />
                                    <span className="text-slate-600 dark:text-muted-foreground truncate">{s.label}</span>
                                    <span className="ml-auto tabular-nums text-slate-900 dark:text-white">{formatNumber(s.value)}</span>
                                </div>
                            ))}
                        </div>
                        )}
                        <p className="text-[10px] text-slate-500 dark:text-white/40 font-medium mb-4 text-center">
                            {isEarlyAccess ? t('ea2.dashboard.wallet.total', 'Puntos Comunitarios (P)') : t('dashboard.points_card.total', 'Saldo total de Puntos (P)')}: <span className="font-black text-slate-900 dark:text-white tabular-nums">{formatNumber(pTotal)} P</span>{!isEarlyAccess && <> · {t('dashboard.points_card.no_multiplier', 'Sin multiplicador sobre los Puntos (P)')}</>}
                        </p>

                        <motion.div {...magneticHover}>
                            <Button onClick={() => navigate('/dashboard/wallet')} className="w-full bg-slate-100 hover:bg-emerald-50 dark:bg-white/10 dark:hover:bg-white/20 text-emerald-700 dark:text-white border border-slate-200 dark:border-white/10 h-12 font-bold text-sm shadow-sm transition-all rounded-xl">
                                {t('dashboard.wallet.manage', 'Gestionar Billetera')} <ArrowRight className="w-4 h-4 ml-2" />
                            </Button>
                        </motion.div>
                    </CardContent>
                </Card>
            </motion.div>

            {/* 2. ÁRBOL DE HABILIDADES */}
            <motion.div variants={bentoLift} custom={1} className="lg:col-span-4 h-full">
                <Card className="bg-white/70 dark:bg-[#05231c]/70 backdrop-blur-2xl border border-slate-200 dark:border-amber-500/20 shadow-xl hover:shadow-2xl hover:border-amber-400/50 transition-all duration-500 h-full overflow-hidden relative group">
                    <div className="absolute -bottom-16 -left-16 w-48 h-48 bg-amber-400/20 dark:bg-amber-500/10 rounded-full blur-[60px] group-hover:scale-125 transition-all duration-700" />
                    <CardContent className="p-6 h-full flex flex-col justify-center relative z-10">
                        <div className="flex items-center gap-3 mb-4">
                            <div className="p-2.5 bg-amber-100 dark:bg-amber-500/20 rounded-2xl border border-amber-200 dark:border-amber-400/20 shadow-sm"><Target className="w-5 h-5 text-amber-600 dark:text-amber-400" /></div>
                            <div>
                                <h3 className="text-base font-black text-slate-900 dark:text-white leading-tight">{t('dashboard.vision.skill_tree', 'Dual Skill-Tree')}</h3>
                                <p className="text-xs text-amber-600 dark:text-amber-400/80 font-medium">{t('dashboard.vision.skill_subtitle', 'Progresión por Pilares')}</p>
                            </div>
                        </div>
                        <div className="flex-1 mt-2 transform origin-top">
                            <PillarXpBars />
                        </div>
                    </CardContent>
                </Card>
            </motion.div>

            {/* 3. ASSETS & MICELIO */}
            <motion.div variants={bentoLift} custom={2} className="lg:col-span-3 flex flex-col gap-6">
                
                {/* S2 — Land-Dollar con estado real: Activo cuando ya existe nickname (www.reforest.al/[nickname]) */}
                <Card onClick={() => (isEarlyAccess ? navigate('/dashboard/myzel') : (isLandDollarActive ? navigate('/dashboard/tranches') : setIsLandDollarModalOpen(true)))} className="bg-white/70 dark:bg-[#05231c]/70 backdrop-blur-2xl border border-slate-200 dark:border-blue-500/20 shadow-xl hover:shadow-2xl hover:border-blue-400/50 hover:-translate-y-1 transition-all duration-300 flex-1 flex flex-col justify-center relative overflow-hidden cursor-pointer group">
                    <motion.div
                        animate={{ scale: [1, 1.05, 1], rotate: [12, 15, 12] }}
                        transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
                        className="absolute -bottom-8 -right-8 opacity-10 dark:opacity-20"
                    >
                        <Coins className="w-32 h-32 text-blue-500 dark:text-blue-400"/>
                    </motion.div>
                    <CardContent className="p-6 relative z-10 h-full">
                        <div className="flex items-center justify-between mb-1">
                            <h4 className="font-black text-slate-900 dark:text-white text-lg">Land-Dollar</h4>
                            <div className="rounded-full w-10 h-10 bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 flex items-center justify-center group-hover:bg-slate-200 dark:group-hover:bg-white/10 transition-colors shadow-sm">
                                <Info className="w-4 h-4 text-slate-600 dark:text-white" />
                            </div>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-white/60 mb-2">
                            {isLandDollarActive
                                ? t('dashboard.land_dollar.active_state', 'Activo: tu QR y tu enlace personal están enlazados')
                                : t('dashboard.land_dollar.needs_verification', 'Requiere Verificación')}
                        </p>
                        <Badge className="bg-blue-100 dark:bg-blue-500/20 text-blue-800 dark:text-blue-400 border-0 font-bold tracking-widest mb-2">{landDollarStatus}</Badge>
                        {isLandDollarActive && (
                            <div className="mt-2 space-y-2">
                                <p className="text-[11px] font-mono text-slate-700 dark:text-emerald-200/80 break-all">{giftLink}</p>
                                {isEarlyAccess ? (
                                    // EA4 — sin dm²/m² ni tramos: enlace personal + Red Micelio
                                    <Button
                                        size="sm"
                                        className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl h-9 text-xs"
                                        onClick={(e) => { e.stopPropagation(); navigate('/dashboard/myzel'); }}
                                    >
                                        {t('ea2.dashboard.land.cta', 'Abrir mi Red Micelio')} <ArrowRight className="w-3.5 h-3.5 ml-1" />
                                    </Button>
                                ) : (
                                    <>
                                <p className="text-[11px] text-slate-500 dark:text-white/50 font-medium">
                                    {t('dashboard.land_dollar.backing', 'Respaldo cooperativo')}: <span className="font-black text-slate-900 dark:text-white tabular-nums">{formatNumber(backedDm2)} dm²</span>
                                    <span className="text-slate-400 dark:text-white/40"> · {backedM2.toFixed(2)} m²</span>
                                </p>
                                <Button
                                    size="sm"
                                    className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl h-9 text-xs"
                                    onClick={(e) => { e.stopPropagation(); navigate('/dashboard/tranches'); }}
                                >
                                    {t('dashboard.land_dollar.cta_tranches', 'Ampliar participaciones')} <ArrowRight className="w-3.5 h-3.5 ml-1" />
                                </Button>
                                    </>
                                )}
                            </div>
                        )}
                    </CardContent>
                </Card>

                {/* S2 — Tarjeta separada de XP / Progresión (get_user_xp_and_progression_summary) */}
                <Card className="bg-white/70 dark:bg-[#05231c]/70 backdrop-blur-2xl border border-slate-200 dark:border-amber-500/20 shadow-xl hover:shadow-2xl hover:border-amber-400/50 transition-all duration-300 flex-1 flex flex-col justify-center relative overflow-hidden">
                    <CardContent className="p-6 relative z-10">
                        <div className="flex items-center gap-2 mb-3">
                            <Zap className="w-5 h-5 text-amber-600 dark:text-amber-400" />
                            <h4 className="font-black text-slate-900 dark:text-white text-base">{t('dashboard.xp_card.title', 'Experiencia (XP)')}</h4>
                            <Badge className="ml-auto bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-400 border-0 font-bold">{t('dashboard.xp_card.level', 'Nivel')} {xpLevel}</Badge>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-xs">
                            <div>
                                <p className="text-[9px] font-black uppercase tracking-wider text-slate-500 dark:text-white/50">{t('dashboard.xp_card.total', 'XP total')}</p>
                                <p className="font-black text-slate-900 dark:text-white tabular-nums">{formatNumber(xpTotal)} XP</p>
                            </div>
                            <div>
                                <p className="text-[9px] font-black uppercase tracking-wider text-slate-500 dark:text-white/50">{t('dashboard.xp_card.next_level', 'Siguiente nivel')}</p>
                                <p className="font-black text-slate-900 dark:text-white tabular-nums">{xpNext ? `${formatNumber(xpNext)} XP` : '—'}</p>
                            </div>
                            <div>
                                <p className="text-[9px] font-black uppercase tracking-wider text-slate-500 dark:text-white/50">{t('dashboard.xp_card.multiplier', 'Multiplicador ×{{f}} (solo aplica a XP)', { f: fEff })}</p>
                                <p className="font-black text-amber-700 dark:text-amber-300 tabular-nums">×{fEff}</p>
                            </div>
                            <div>
                                <p className="text-[9px] font-black uppercase tracking-wider text-slate-500 dark:text-white/50">{t('dashboard.xp_card.permeability', 'Permeabilidad del micelio')}</p>
                                <p className="font-black text-purple-700 dark:text-purple-300 tabular-nums">{permeabilityPct}%</p>
                            </div>
                        </div>
                    </CardContent>
                </Card>

                {/* R2-B — Resumen de participaciones (get_member_share_summary) con acceso a /dashboard/tranches */}
                {/* EA4 — en early_access no se renderiza (cero €, cero IVA, cero dm²): tarjeta «Cofundadores y Ranking» */}
                {isEarlyAccess ? (
                <Card onClick={() => navigate('/dashboard/cofounders')} className="bg-white/70 dark:bg-[#05231c]/70 backdrop-blur-2xl border border-slate-200 dark:border-gold/30 shadow-xl hover:shadow-2xl hover:border-gold/50 hover:-translate-y-1 transition-all duration-300 flex-1 flex flex-col justify-center relative overflow-hidden cursor-pointer group">
                    <CardContent className="p-6 relative z-10">
                        <div className="flex items-center gap-2 mb-3">
                            <Users className="w-5 h-5 text-gold" />
                            <h4 className="font-black text-slate-900 dark:text-white text-base">{t('ea2.dashboard.cofounders.title', 'Cofundadores y Ranking')}</h4>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-white/60 mb-4">
                            {t('ea2.dashboard.cofounders.sub', 'Únete al círculo de Cofundadores Pioneros y sigue tu posición en el ranking.')}
                        </p>
                        <Button className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl h-10 text-xs group">
                            {t('ea2.dashboard.cofounders.cta', 'Ver cofundadores y ranking')} <ArrowRight className="w-3.5 h-3.5 ml-1.5" />
                        </Button>
                    </CardContent>
                </Card>
                ) : (
                <Card onClick={() => navigate('/dashboard/tranches')} className="bg-white/70 dark:bg-[#05231c]/70 backdrop-blur-2xl border border-slate-200 dark:border-emerald-500/20 shadow-xl hover:shadow-2xl hover:border-emerald-400/50 hover:-translate-y-1 transition-all duration-300 flex-1 flex flex-col justify-center relative overflow-hidden cursor-pointer group">
                    <CardContent className="p-6 relative z-10">
                        <div className="flex items-center gap-2 mb-3">
                            <Landmark className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                            <h4 className="font-black text-slate-900 dark:text-white text-base">{t('dashboard.shares.title', 'Participaciones y Tramos')}</h4>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-xs mb-4">
                            <div>
                                <p className="text-[9px] font-black uppercase tracking-wider text-slate-500 dark:text-white/50">{t('dashboard.shares.signed', 'Suscritas')}</p>
                                <p className="font-black text-slate-900 dark:text-white tabular-nums">{formatNumber(Number(shareSummary?.gezeichnete_anteile) || 0)}</p>
                            </div>
                            <div>
                                <p className="text-[9px] font-black uppercase tracking-wider text-slate-500 dark:text-white/50">{t('dashboard.shares.full', 'Voll eingezahlt (dm²/m²)')}</p>
                                <p className="font-black text-slate-900 dark:text-white tabular-nums">
                                    {formatNumber(Number(shareSummary?.rechnerisch_voll_eingezahlte_anteile) || 0)} dm²
                                    <span className="text-[10px] text-slate-500 dark:text-white/50"> · {((Number(shareSummary?.rechnerisch_voll_eingezahlte_anteile) || 0) / dm2m2).toFixed(2)} m²</span>
                                </p>
                            </div>
                            <div>
                                <p className="text-[9px] font-black uppercase tracking-wider text-slate-500 dark:text-white/50">{t('dashboard.shares.guthaben', 'Guthaben (€)')}</p>
                                <p className="font-black text-slate-900 dark:text-white tabular-nums">€{(Number(shareSummary?.eingezahltes_geschaeftsguthaben_eur) || 0).toFixed(2)}</p>
                            </div>
                            <div>
                                <p className="text-[9px] font-black uppercase tracking-wider text-slate-500 dark:text-white/50">{t('dashboard.shares.kontingent', 'Förder-Kontingent (€)')}</p>
                                <p className="font-black text-emerald-700 dark:text-emerald-300 tabular-nums">€{(Number(shareSummary?.foerder_bezugskontingent_eur) || 0).toFixed(4)}</p>
                            </div>
                        </div>
                        <Button className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl h-10 text-xs group">
                            {t('dashboard.shares.cta', 'Gestionar participaciones y tramos (0 % IVA)')} <ArrowRight className="w-3.5 h-3.5 ml-1.5" />
                        </Button>
                    </CardContent>
                </Card>
                )}

            </motion.div>
        </motion.div>

        {/* WIDGET PROYECTO & ASSET VISUAL */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-stretch pt-8">
            {/*<motion.div variants={bentoLift} custom={3} initial="hidden" whileInView="visible" viewport={{ once: true, margin: '-50px' }}>

            </motion.div>*/}
        
            <motion.div variants={bentoLift} custom={4} initial="hidden" whileInView="visible" viewport={{ once: true, margin: '-50px' }} className="bg-white/80 dark:bg-[#05231c]/60 backdrop-blur-2xl border border-slate-200 dark:border-white/10 shadow-2xl rounded-3xl p-8 flex flex-col items-center justify-center relative overflow-hidden h-full group transition-colors duration-500">
                <div className="absolute top-0 right-0 w-full h-full bg-[url('https://www.transparenttextures.com/patterns/carbon-fibre.png')] opacity-[0.04] dark:opacity-10 pointer-events-none" />
                
                <div className="text-center mb-8 relative z-10">
                    <Badge className="bg-amber-100 text-amber-800 border-amber-300 dark:border-0 dark:bg-amber-500/20 dark:text-amber-400 mb-3 px-4 py-1.5 uppercase tracking-widest font-extrabold shadow-sm">
                        {t('dashboard.land_dollar.certificate_text', 'Asset Físico-Digital')}
                    </Badge>
                    <h3 className="text-3xl font-black text-slate-900 dark:text-white">{t('dashboard.assets.digital_asset_title', 'Sello de Impacto')}</h3>
                    {/*<p className="text-sm text-slate-600 dark:text-white/60 mt-3 max-w-sm mx-auto font-medium">
                        {t('dashboard.land_dollar.certificate_text', 'Tu billete físico se vincula a este activo digital, garantizando la trazabilidad criptográfica de tus metros cuadrados en la Amazonía.')}
                    </p>*/}
                </div>

                <motion.div className="w-full max-w-md transform group-hover:scale-105 group-hover:-translate-y-2 transition-all duration-700 relative z-10">
                    <LandDollarDisplay user={user} profile={profile} landDollar={landDollar} loading={financialLoading} />
                </motion.div>
            </motion.div>
        </div>

      </div>
    </div>
  );
};

// ============================================================
// SUBCOMPONENTES
// ============================================================

// Tarjeta Pequeña de Estadísticas (Exactamente tu diseño y props)
const StatCard = ({ icon: Icon, label, value, bgColor, iconColor, index }) => {
  return (
    <motion.div variants={bentoItem} custom={index || 0}>
      <Card variant="premium" className="group relative overflow-hidden bg-card text-card-foreground border border-border shadow-lg hover:shadow-glow transition-all flex flex-col justify-center h-full min-h-[160px]">
         <div className="absolute inset-0 bg-[url('https://www.transparenttextures.com/patterns/carbon-fibre.png')] opacity-10 pointer-events-none" />
         
         <div className="absolute -top-6 -right-6 opacity-10 group-hover:opacity-20 transition-all duration-700 pointer-events-none rotate-12">
            <Icon className="w-36 h-36 text-gold" />
         </div>

         <CardContent className="relative z-10 p-5 flex flex-col justify-between h-full">
           <div className="flex items-center justify-between mb-4">
              <div className={`p-3 rounded-2xl ${bgColor} border border-gold/20 group-hover:scale-110 transition-all duration-500 shadow-glow`}>
                  <Icon className={`w-6 h-6 ${iconColor}`}/>
              </div>
              <div className="h-1 w-12 bg-gold/20 rounded-full overflow-hidden">
                 <div className="h-full bg-gold/40 w-2/3 rounded-full" />
              </div>
           </div>

           <div>
              <p className="text-[10px] font-black text-gold-600 dark:text-gold uppercase tracking-[0.2em] mb-1 opacity-80">{label}</p>
              <h3 className="text-3xl font-black text-foreground tracking-tight">
                {value}
              </h3>
           </div>
         </CardContent>
      </Card>
    </motion.div>
  );
};

// Widget de 3 Pasos (Visión)
const ProjectVisionWidget = ({ t }) => {
    const [selectedInfo, setSelectedInfo] = useState(null);

    const modalContent = {
        1: { icon: Leaf, color: "text-emerald-600 dark:text-emerald-400", bg: "bg-emerald-100 dark:bg-emerald-950", border: "border-emerald-200 dark:border-emerald-800", title: t('dashboard.vision.pop_up_title1', 'Protección Ecosocial Garantizada'), desc: t('dashboard.vision.pop_up_desc1', 'Nuestra misión va más allá de plantar árboles. Buscamos adquirir y proteger de forma legal metros cuadrados (m²) de selva amazónica. Garantizamos que la tierra nunca será explotada.') },
        2: { icon: ShieldCheck, color: "text-blue-600 dark:text-blue-400", bg: "bg-blue-100 dark:bg-blue-950", border: "border-blue-200 dark:border-blue-800", title: t('dashboard.vision.pop_up_title2', 'Cooperativa Alemana (eG)'), desc: t('dashboard.vision.pop_up_desc2', 'Operamos bajo la estricta legislación alemana. Cada miembro tiene voz y voto equitativo, asegurando transparencia total y auditorías legales sobre el uso de los fondos.') },
        3: { icon: Target, color: "text-amber-600 dark:text-amber-400", bg: "bg-amber-100 dark:bg-amber-950", border: "border-amber-200 dark:border-amber-800", title: t('dashboard.vision.pop_up_title3', 'Motor de Habilidades (XP)'), desc: t('dashboard.vision.pop_up_desc3', 'Gana experiencia en tres pilares clave (Ecológico, Legal y Social). Demuestra tus conocimientos, sube de nivel y desbloquea bonos para expandir tu influencia.') }
    };

    return (
        <motion.div 
            initial={{ opacity: 0, y: 40 }} 
            whileInView={{ opacity: 1, y: 0 }} 
            viewport={{ once: true, margin: '-50px' }}
            transition={{ type: 'spring', stiffness: 180, damping: 24 }}
            className="pt-16 pb-8"
        >
            <div className="flex flex-col items-center text-center mb-10">
                <Badge className="bg-emerald-100 text-emerald-800 border-emerald-300 dark:border-0 dark:bg-white/10 dark:text-white mb-3 px-4 py-1.5 font-bold tracking-widest shadow-sm">
                    MYZEL
                </Badge>
                <h3 className="text-3xl md:text-4xl font-black text-slate-900 dark:text-white">
                    {t('dashboard.vision.title', 'El Modelo Reforestal')}
                </h3>
                <p className="text-slate-600 dark:text-white/60 mt-3 max-w-2xl font-medium">
                    {t('dashboard.vision.subtitle', 'Un sistema horizontal diseñado para maximizar el impacto real, la transparencia legal y la educación regenerativa comunitaria.')}
                </p>
            </div>

            <motion.div variants={staggerContainer} initial="hidden" whileInView="visible" viewport={{ once: true }} className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {[1, 2, 3].map((step) => {
                    const data = modalContent[step];
                    const Icon = data.icon;
                    return (
                        <motion.div key={step} variants={bentoItem} custom={step}>
                            <Card role="button" onClick={() => setSelectedInfo(step)} className="bg-white/80 dark:bg-white/5 border-slate-200 dark:border-white/10 hover:border-emerald-500/40 dark:hover:border-white/30 hover:bg-slate-50 dark:hover:bg-white/10 hover:-translate-y-2 hover:shadow-xl dark:hover:shadow-glow transition-all duration-300 p-6 rounded-3xl cursor-pointer group h-full flex flex-col">
                                <div className={`w-14 h-14 ${data.bg} border ${data.border} rounded-2xl flex items-center justify-center mb-5 group-hover:scale-110 transition-transform shadow-sm`}>
                                    <Icon className={`w-7 h-7 ${data.color}`} />
                                </div>
                                <h4 className="text-lg font-bold text-slate-900 dark:text-white mb-2 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors">{data.title}</h4>
                                <p className="text-slate-600 dark:text-white/60 text-sm leading-relaxed flex-1">{data.desc}</p>
                            </Card>
                        </motion.div>
                    );
                })}
            </motion.div>

            <Dialog open={selectedInfo !== null} onOpenChange={(open) => !open && setSelectedInfo(null)}>
                {selectedInfo !== null && <div className="fixed inset-0 z-[9998] bg-slate-900/50 dark:bg-[#063127]/80 backdrop-blur-sm" />}
                
                <DialogContent className="fixed left-[50%] top-[50%] z-[9999] w-[95vw] sm:max-w-2xl translate-x-[-50%] translate-y-[-50%] bg-white dark:bg-[#05231c] border border-slate-200 dark:border-white/10 shadow-2xl dark:shadow-glow-lg rounded-3xl p-6 sm:p-8 outline-none overflow-hidden">
                    {selectedInfo && (
                        <motion.div initial={{ opacity: 0, scale: 0.95, y: 10 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ type: "spring", duration: 0.5, bounce: 0.4 }} className="flex flex-col items-center text-center space-y-5 relative z-10">
                            <div className="absolute -top-32 -left-32 w-64 h-64 bg-emerald-500/10 rounded-full blur-[80px] pointer-events-none" />
                            
                            <div className={`w-20 h-20 ${modalContent[selectedInfo].bg} rounded-full flex items-center justify-center border ${modalContent[selectedInfo].border} shadow-md dark:shadow-glow`}>
                                {React.createElement(modalContent[selectedInfo].icon, { className: `w-10 h-10 ${modalContent[selectedInfo].color}` })}
                            </div>
                            <DialogTitle className="text-2xl sm:text-3xl font-black text-slate-900 dark:text-white">{modalContent[selectedInfo].title}</DialogTitle>
                            <DialogDescription className="text-slate-600 dark:text-white/70 text-base font-medium leading-relaxed max-w-lg">
                                {modalContent[selectedInfo].desc}
                            </DialogDescription>
                            
                            <Button onClick={() => setSelectedInfo(null)} className="mt-6 w-full sm:w-[250px] bg-emerald-600 hover:bg-emerald-700 dark:bg-white/10 dark:hover:bg-white/20 text-white font-bold h-12 rounded-xl transition-all shadow-md">
                                {t('common.understood', 'Entendido')}
                            </Button>
                        </motion.div>
                    )}
                </DialogContent>
            </Dialog>

        </motion.div>
    );
}

// Modal Informativo del Land Dollar
const LandDollarInfoModal = ({ isOpen, onClose, t }) => {
    return (
        <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
            {isOpen && <div className="fixed inset-0 z-[9998] bg-slate-900/50 dark:bg-[#063127]/80 backdrop-blur-sm" />}
            
            <DialogContent className="fixed left-[50%] top-[50%] z-[9999] w-[95vw] max-w-[95vw] md:max-w-[800px] translate-x-[-50%] translate-y-[-50%] bg-white dark:bg-[#05231c] border border-slate-200 dark:border-blue-500/30 shadow-2xl dark:shadow-glow-lg rounded-3xl p-4 sm:p-8 outline-none overflow-hidden flex flex-col items-center">
                <div className="absolute -top-24 -left-24 w-64 h-64 bg-blue-500/10 rounded-full blur-[80px] pointer-events-none" />
                <div className="absolute -bottom-24 -right-24 w-64 h-64 bg-amber-500/10 rounded-full blur-[80px] pointer-events-none" />

                <DialogHeader className="flex flex-col items-center space-y-3 w-full relative z-10 mb-2">
                    <div className="w-16 h-16 sm:w-20 sm:h-20 bg-blue-100 dark:bg-blue-900/40 rounded-full flex items-center justify-center border border-blue-200 dark:border-blue-500/30 shadow-md dark:shadow-lg shrink-0">
                        <Coins className="w-8 h-8 sm:w-10 sm:h-10 text-blue-600 dark:text-blue-400 drop-shadow-sm" />
                    </div>
                    <DialogTitle className="text-xl sm:text-3xl font-black tracking-tight text-slate-900 dark:text-white leading-tight text-center">
                        {t('dashboard.land_dollar.modal_title', 'Descubre como funciona tu Land Dollar')}
                    </DialogTitle>
                    <DialogDescription className="text-slate-600 dark:text-white/70 text-sm sm:text-base text-center leading-relaxed font-medium">
                        {t('dashboard.land_dollar.modal_subtitle', 'El puente físico-digital que certifica tu impacto ecológico.')}
                    </DialogDescription>
                </DialogHeader>

                <div className="w-full grid grid-cols-1 md:grid-cols-2 gap-4 mt-4 relative z-10 max-h-[55vh] overflow-y-auto pr-1 sm:pr-2 custom-scrollbar">
                    <div className="flex gap-3 sm:gap-4 items-start bg-slate-50 dark:bg-black/20 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-white/5 hover:border-emerald-400/50 transition-colors">
                        <div className="bg-emerald-100 dark:bg-emerald-950 p-2 rounded-xl text-emerald-600 dark:text-emerald-400 shrink-0 border border-emerald-200 dark:border-emerald-800"><Leaf className="w-5 h-5" /></div>
                        <div className="text-left">
                            <h4 className="text-slate-900 dark:text-white text-sm sm:text-base font-bold mb-1 leading-tight">{t('dashboard.land_dollar.q1_title', '¿Qué representa?')}</h4>
                            <p className="text-slate-600 dark:text-white/60 text-xs sm:text-sm leading-relaxed">{t('dashboard.land_dollar.q1_desc', 'Representa tu aporte validado a la protección real de metros cuadrados (m²) de selva amazónica.')}</p>
                        </div>
                    </div>
                    <div className="flex gap-3 sm:gap-4 items-start bg-slate-50 dark:bg-black/20 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-white/5 hover:border-blue-400/50 transition-colors">
                        <div className="bg-blue-100 dark:bg-blue-950 p-2 rounded-xl text-blue-600 dark:text-blue-400 shrink-0 border border-blue-200 dark:border-blue-800"><Target className="w-5 h-5" /></div>
                        <div className="text-left">
                            <h4 className="text-slate-900 dark:text-white text-sm sm:text-base font-bold mb-1 leading-tight">{t('dashboard.land_dollar.q3_title', '¿Para qué sirve el Código QR?')}</h4>
                            <p className="text-slate-600 dark:text-white/60 text-xs sm:text-sm leading-relaxed">{t('dashboard.land_dollar.q3_desc', 'Es tu sello de autenticidad. Al escanear el billete físico, creas un vínculo irrompible (Anastomose) en la red.')}</p>
                        </div>
                    </div>
                    <div className="flex gap-3 sm:gap-4 items-start bg-slate-50 dark:bg-black/20 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-white/5 hover:border-purple-400/50 transition-colors md:col-span-2">
                        <div className="bg-purple-100 dark:bg-purple-950 p-2 rounded-xl text-purple-600 dark:text-purple-400 shrink-0 border border-purple-200 dark:border-purple-800"><Users className="w-5 h-5" /></div>
                        <div className="text-left">
                            <h4 className="text-slate-900 dark:text-white text-sm sm:text-base font-bold mb-1 leading-tight">{t('dashboard.land_dollar.q4_title', '¿Cómo lo comparto?')}</h4>
                            <p className="text-slate-600 dark:text-white/60 text-xs sm:text-sm leading-relaxed">{t('dashboard.land_dollar.q4_desc', 'Puedes donar puntos de tu saldo para fondear un billete digital y regalárselo a otra persona, invitándola a sumarse al impacto colectivo.')}</p>
                        </div>
                    </div>
                </div>

                <DialogFooter className="mt-6 flex w-full justify-center relative z-10">
                    <Button 
                        onClick={onClose} 
                        className="w-full sm:w-[250px] mx-auto bg-emerald-600 hover:bg-emerald-700 dark:bg-gradient-gold dark:text-[#063127] text-white text-sm sm:text-base font-bold rounded-xl h-12 shadow-md dark:shadow-glow transition-all active:scale-95 border-none"
                    >
                        {t('common.understood', 'Entendido')}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

export default DashboardSection;