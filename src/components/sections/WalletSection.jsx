import React, { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import {
  LandPlot,
  Leaf,
  Coins,
  ShieldCheck,
  Sprout,
  Trees,
  CalendarClock,
  CircleDollarSign,
  ArrowRight,
  Sparkles,
  CheckCircle2,
  Info,
} from 'lucide-react';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useToast } from '@/components/ui/use-toast';
import { useFinancial } from '@/contexts/FinancialContext';
import { supabase } from '@/lib/customSupabaseClient';
import { cn, formatNumber } from '@/lib/utils';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import MyzelGraph from '@/components/myzel/MyzelGraph';
import useMyzelNetwork from '@/hooks/useMyzelNetwork';
import LeafBurst from '@/components/ui/LeafBurst';
import AnimatedNumber from '@/components/ui/AnimatedNumber';
import LandDollarCard from '@/components/myzel/LandDollarCard';
import AnastomosePanel from '@/components/myzel/AnastomosePanel';
import { HeartHandshake } from 'lucide-react';

const EASE_EXIT = [0.4, 0, 1, 1];
const EASE_ENTER = [0.22, 1, 0.36, 1];

const modalVariants = {
  open: { opacity: 1, scale: 1, y: 0 },
  closed: { opacity: 0, scale: 0.9, y: 16 },
};

const celebrationVariants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.09, delayChildren: 0.06 } },
  exit: { opacity: 0, scale: 0.96, y: -12, transition: { duration: 0.26, ease: EASE_EXIT } },
};

const celebrationItem = {
  hidden: { opacity: 0, y: 24, scale: 0.85 },
  visible: { opacity: 1, y: 0, scale: 1, transition: { type: 'spring', stiffness: 320, damping: 22 } },
};

const celebrationPop = {
  hidden: { opacity: 0, scale: 0.3, rotate: -16 },
  visible: { opacity: 1, scale: 1, rotate: 0, transition: { type: 'spring', stiffness: 300, damping: 15 } },
};

const formVariants = {
  hidden: { opacity: 0, y: 18 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.34, ease: EASE_ENTER } },
  exit: { opacity: 0, y: -14, scale: 0.98, transition: { duration: 0.24, ease: EASE_EXIT } },
};

export default function WalletSection() {
  const { t } = useTranslation();
  const { user, profile } = useAuth();
  const { toast } = useToast();
  const {
    balance,
    immatureBalance,
    matureBalance,
    landDollar,
    consolidatedDm2: consolidatedDm2FromCtx,
    refreshFinancials,
  } = useFinancial();

  const [lots, setLots] = useState([]);
  const [lotsError, setLotsError] = useState(false);
  const [harvestOpen, setHarvestOpen] = useState(false);
  const [harvestCelebrated, setHarvestCelebrated] = useState(false);
  const [harvestClosing, setHarvestClosing] = useState(false);
  const [lifoTipOpen, setLifoTipOpen] = useState(false);
  const [anaOpen, setAnaOpen] = useState(false);
  const shouldReduceMotion = useReducedMotion();

  const isVerified = profile?.membership_stage === 'VERIFIED_MEMBER_15GENG';
  const reservedDm2 = landDollar ? 1 : 0;
  const [harvesting, setHarvesting] = useState(false);
  const consolidatedDm2 = Number(consolidatedDm2FromCtx) || 0; // Aún no existen cosechas §15b registradas (REQ-03); la vista se alimentará de share_conversions.
  const totalPoints = Number(balance) || 0;
  const mature = Number(matureBalance) || 0;
  const immature = Number(immatureBalance) || 0;
  const dm2Harvestable = Math.floor(mature / 100);
  const matureRemainder = mature % 100;
  const canHarvest = mature >= 100;
  const missingForHarvest = Math.max(0, 100 - mature);

  const handleErnteAkt = async () => {
    if (!canHarvest || harvesting) return;
    setHarvesting(true);
    try {
      const { error } = await supabase.rpc('harvest_mature_dm2', { p_shares_count: 1 });
      if (error) throw error;
      setHarvestCelebrated(true);
      if (typeof refreshFinancials === 'function') await refreshFinancials();
      toast({
        title: t('wallet.ernte_toast_title', 'Ernte-Akt completado!'),
        description: t('wallet.ernte_toast_desc', '+1 dm2 en camino. Se formaliza en el proximo corte trimestral del Libro de Socios.'),
        className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
      });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: t('wallet.ernte_error', 'Error en la cosecha'),
        description: err?.message || 'No se pudo cosechar',
      });
    } finally {
      setHarvesting(false);
    }
  };

  const handleHarvestOpenChange = (open) => {
    if (open) {
      setHarvestOpen(true);
      return;
    }
    if (shouldReduceMotion) {
      setHarvestOpen(false);
      setHarvestCelebrated(false);
      return;
    }
    // Cierre elástico: el Dialog permanece abierto hasta que termina la física de salida
    setHarvestClosing(true);
  };

  const finishHarvestClose = () => {
    setHarvestOpen(false);
    setHarvestClosing(false);
    window.setTimeout(() => setHarvestCelebrated(false), 320);
  };

  const { luminosity, communityXp, peerNodes, networkReady, loading: myzelLoading } = useMyzelNetwork();

  useEffect(() => {
    let mounted = true;
    if (!user?.id) return undefined;

    const fetchLots = async () => {
      try {
        const { data, error } = await supabase.rpc('wallet_lifo_lots', { p_user_id: user.id });
        if (error) throw error;
        if (mounted) {
          setLots(Array.isArray(data) ? data : []);
          setLotsError(false);
        }
      } catch (err) {
        console.warn('[Wallet] wallet_lifo_lots no disponible:', err?.message || err);
        if (mounted) {
          setLots([]);
          setLotsError(true);
        }
      }
    };

    fetchLots();
    const channel = supabase
      .channel(`wallet_lots_${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ic_ledger', filter: `user_id=eq.${user.id}` }, fetchLots)
      .subscribe();

    return () => {
      mounted = false;
      supabase.removeChannel(channel);
    };
  }, [user?.id]);

  const immatureLots = useMemo(
    () => lots.filter((l) => !l.is_mature).slice(0, 4),
    [lots]
  );

  return (
    <div className="space-y-6 pb-10">
      {/* Encabezado de la Cartera */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-[#5b8370] dark:text-[#A3C9A8]">
            {t('wallet.overline', 'REQ-02 · Tokenomics')}
          </p>
          <h1 className="text-3xl md:text-4xl font-black tracking-tight text-[#1A1612] dark:text-[#F4F1EA] mt-1">
            {t('wallet.title', 'La Cartera de 3 Cuentas')}
          </h1>
          <p className="text-sm text-muted-foreground max-w-xl mt-1">
            {t('wallet.subtitle', 'Suelo consolidado, puntos inmaduros en maduración LIFO y puntos maduros listos para cosechar.')}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="rounded-2xl border border-border bg-card px-4 py-2.5 text-right shadow-sm">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">{t('wallet.total_points', 'Total')}</p>
            <p className="text-xl font-black text-[#1A1612] dark:text-[#F4F1EA] leading-tight tabular-nums"><AnimatedNumber value={totalPoints} /> P</p>
          </div>
          <div className="rounded-2xl border border-amber-500/30 bg-amber-50 dark:bg-amber-950/30 px-4 py-2.5 text-right shadow-sm">
            <p className="text-[10px] uppercase tracking-wider text-amber-700 dark:text-amber-400 font-semibold">{t('wallet.harvestable', 'dm² cosechables')}</p>
            <p className="text-xl font-black text-amber-700 dark:text-amber-300 leading-tight tabular-nums"><AnimatedNumber value={dm2Harvestable} /></p>
          </div>
        </div>
      </div>

      {/* PANELES */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">

        {/* Panel 1 — Suelo en Propiedad */}
        <section
          aria-labelledby="panel-suelo"
          className="rounded-2xl bg-[#F4F1EA] text-[#1A1612] border border-[#1A1612]/10 shadow-lg p-5 flex flex-col relative overflow-hidden"
        >
          <div className="absolute -right-6 -bottom-6 opacity-[0.08] pointer-events-none">
            <Trees size={180} strokeWidth={1.2} />
          </div>

          <div className="flex items-center justify-between relative">
            <p id="panel-suelo" className="text-[10px] font-black uppercase tracking-[0.22em] text-[#2E4F3E] inline-flex items-center gap-1.5">
              <LandPlot size={13} /> {t('wallet.panel_soil', 'Suelo en Propiedad')}
            </p>
            {isVerified ? (
              <Badge className="bg-[#2E4F3E] text-[#F4F1EA] border-0 text-[10px] font-bold px-2 py-0.5">
                <ShieldCheck size={11} className="mr-1" /> §15b
              </Badge>
            ) : (
              <Badge className="bg-amber-600/90 text-white border-0 text-[10px] font-bold px-2 py-0.5">
                <Sprout size={11} className="mr-1" /> {t('wallet.seed', 'Semilla')}
              </Badge>
            )}
          </div>

          <div className="mt-4 relative">
            <p className="text-6xl font-black tracking-tight leading-none tabular-nums">
              <AnimatedNumber value={consolidatedDm2} format={(v) => v.toFixed(1)} />
              <span className="text-2xl font-extrabold align-top ml-1">dm²</span>
            </p>
            <p className="text-xs font-medium text-[#1A1612]/70 mt-1.5">
              {t('wallet.soil_consolidated', 'Participaciones sociales consolidadas e inalienables')}
            </p>
          </div>

          <div className="mt-4 rounded-xl bg-[#1A1612]/[0.06] border border-[#1A1612]/10 px-4 py-3 relative">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-xs font-semibold uppercase tracking-wide text-[#2E4F3E]">{t('wallet.soil_reserved', 'En reserva')}</span>
              <span className="text-xl font-black">{reservedDm2} <span className="text-sm font-bold">dm²</span></span>
            </div>
            <p className="text-[11px] leading-snug text-[#1A1612]/70 mt-1">
              {t('wallet.soil_reserved_hint', 'Tu suelo reservado de la Golden Hour. Se transfiere al capital social al completar la verificación GenG.')}
            </p>
          </div>

          <p className="text-[10px] leading-snug text-[#1A1612]/60 mt-auto pt-3 border-t border-[#1A1612]/10">
            {t('wallet.soil_geng', 'Las cosechas de Puntos Maduros (100 P = 1 dm²) se formalizan mediante el formulario GenG y la aprobación trimestral del Libro de Socios (§ 30 GenG).')}
          </p>
        </section>

        {/* Panel 2 — Puntos Inmaduros (Bolsa Verde) */}
        <section
          aria-labelledby="panel-verde"
          className="rounded-2xl text-[#F4F1EA] border border-[#2E4F3E] shadow-lg p-5 flex flex-col bg-gradient-to-br from-[#10241A] via-[#16281E] to-[#1A1612]"
        >
          <div className="flex items-center justify-between">
            <p id="panel-verde" className="text-[10px] font-black uppercase tracking-[0.22em] text-[#A3C9A8] inline-flex items-center gap-1.5">
              <Leaf size={13} /> {t('wallet.panel_immature', 'Puntos Inmaduros · Bolsa Verde')}
            </p>
            {/* Micro-interacción: tooltip físico que explica la maduración LIFO */}
            <span
              className="relative inline-flex"
              onMouseEnter={() => setLifoTipOpen(true)}
              onMouseLeave={() => setLifoTipOpen(false)}
              onFocus={() => setLifoTipOpen(true)}
              onBlur={() => setLifoTipOpen(false)}
            >
              <button
                type="button"
                className="bio-pulse-dot inline-flex items-center gap-1.5 rounded-full border border-[#A3C9A8]/40 bg-[#A3C9A8]/10 py-1 pl-1.5 pr-2.5 text-[9px] font-black uppercase tracking-wider text-[#A3C9A8] transition-colors hover:bg-[#A3C9A8]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A3C9A8]"
                aria-label={t('wallet.lifo_tooltip_title', '¿Por qué LIFO?')}
                aria-describedby="lifo-tooltip"
                aria-expanded={lifoTipOpen}
              >
                <Info size={11} strokeWidth={2.6} />
                &lt; 90 {t('wallet.days', 'días')}
              </button>
              <AnimatePresence>
                {lifoTipOpen && (
                  <motion.span
                    id="lifo-tooltip"
                    role="tooltip"
                    className="pointer-events-none absolute right-0 top-[calc(100%+10px)] z-30 w-64 origin-top-right rounded-xl border border-[#A3C9A8]/35 bg-[#1A1612]/95 p-3 text-left shadow-[0_12px_40px_-10px_rgba(0,0,0,0.8)] backdrop-blur-md"
                    initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.92 }}
                    animate={{ opacity: 1, y: 0, scale: 1, transition: shouldReduceMotion ? { duration: 0.15 } : { type: 'spring', stiffness: 380, damping: 26 } }}
                    exit={{ opacity: 0, y: shouldReduceMotion ? 0 : 6, scale: shouldReduceMotion ? 1 : 0.96, transition: { duration: 0.18, ease: EASE_EXIT } }}
                  >
                    <span className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.18em] text-[#A3C9A8]">
                      <Sprout size={12} className="bio-sprout-grow" />
                      {t('wallet.lifo_tooltip_title', 'Estos puntos están madurando')}
                    </span>
                    <span className="mt-1.5 block text-[11px] leading-snug text-[#F4F1EA]/85">
                      {t('wallet.lifo_tooltip_body', 'Cada lote inmaduro cumple 90 días antes de pasar a la Bolsa Dorada. Cualquier gasto (misiones, desbloqueos, donaciones) extrae primero los lotes más recientes: LIFO, lo último en entrar es lo primero en salir.')}
                    </span>
                    <span className="mt-1.5 block text-[9px] font-semibold uppercase tracking-wider text-[#A3C9A8]/60">
                      {t('wallet.lifo_tooltip_foot', 'Los lotes antiguos conservan su maduración intacta')}
                    </span>
                  </motion.span>
                )}
              </AnimatePresence>
            </span>
          </div>

          <div className="mt-4 flex items-end justify-between gap-3">
            <p className="relative text-6xl font-black tracking-tight leading-none text-[#A3C9A8] tabular-nums" style={{ textShadow: '0 0 32px rgba(163,201,168,0.35)' }}>
              <AnimatedNumber value={immature} />
              <span className="text-2xl font-extrabold align-top ml-1">P</span>
              <Sprout size={18} className="bio-sprout-grow absolute -right-6 top-0 text-[#A3C9A8]/70" strokeWidth={2} />
            </p>
            <div className="group/lifo2 text-right text-[11px] leading-tight text-[#A3C9A8]/80 rounded-lg border border-transparent px-2 py-1 transition-all duration-300 hover:border-[#A3C9A8]/30 hover:bg-[#A3C9A8]/5">
              <p className="font-bold inline-flex items-center gap-1">{t('wallet.lifo_badge', 'Consumo LIFO')}<span className="h-1.5 w-1.5 rounded-full bg-[#A3C9A8] bio-pulse-dot" /></p>
              <p>{t('wallet.lifo_sub', 'lo reciente primero')}</p>
            </div>
          </div>
          <p className="text-[11px] text-[#F4F1EA]/60 mt-1">
            {t('wallet.immature_hint', 'Poder adquisitivo digital pleno: misiones, desbloqueos y donaciones. Aún no convertibles en suelo.')}
          </p>

          {/* Lotes con días restantes */}
          <div className="mt-4 space-y-2.5 flex-1">
            {lotsError && (
              <p className="text-[11px] text-amber-300/90 bg-amber-950/30 border border-amber-500/20 rounded-lg px-3 py-2">
                {t('wallet.lots_unavailable', 'Desglose por lotes no disponible. El saldo se calcula desde ic_ledger.')}
              </p>
            )}
            {!lotsError && immatureLots.length === 0 && (
              <div className="rounded-xl border border-dashed border-[#A3C9A8]/25 px-4 py-5 text-center">
                <Sprout size={22} className="mx-auto text-[#A3C9A8]/60 mb-2" />
                <p className="text-xs text-[#F4F1EA]/70">{t('wallet.lots_empty', 'Aún no hay puntos inmaduros en maduración. Completa misiones para sembrarlos.')}</p>
              </div>
            )}
            {immatureLots.map((lot, idx) => {
              const daysLeft = Number(lot.days_to_maturity) || 0;
              const progress = Math.max(0, Math.min(100, ((90 - daysLeft) / 90) * 100));
              return (
                <div key={lot.lot_id ?? idx} className="lot-card rounded-xl bg-black/25 border border-[#A3C9A8]/15 px-3 py-2.5 transition-colors duration-300 hover:border-[#A3C9A8]/40">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-[#F4F1EA] inline-flex items-center gap-1.5">
                      <CalendarClock size={12} className="text-[#A3C9A8]" />
                      +{formatNumber(lot.remaining_amount)} P
                    </span>
                    {daysLeft <= 7 && (
                      <span className="bio-pulse-dot rounded-full bg-[#A3C9A8]/15 px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wider text-[#A3C9A8] border border-[#A3C9A8]/35">
                        {t('wallet.almost_ready', 'casi listo')}
                      </span>
                    )}
                    <span className="text-[#A3C9A8] font-semibold">
                      {daysLeft <= 1
                        ? t('wallet.matures_tomorrow', 'madura mañana')
                        : t('wallet.days_left', '{{days}} días para madurar', { days: daysLeft })}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <motion.div
                      className="bio-bar h-full rounded-full bg-gradient-to-r from-[#2E4F3E] to-[#A3C9A8]"
                      initial={{ width: 0 }}
                      animate={{ width: `${progress}%` }}
                      transition={shouldReduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 110, damping: 20, delay: 0.15 + idx * 0.12 }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <p className="text-[10px] leading-snug text-[#F4F1EA]/55 mt-3 pt-3 border-t border-white/5">
            {t('wallet.lifo_note', 'Consumo estricto LIFO: cualquier senke digital extrae los lotes más recientes (días 1–89); los lotes antiguos conservan su vencimiento intactos.')}
          </p>
        </section>

        {/* Panel 3 — Puntos Maduros (Bolsa Dorada) */}
        <section
          aria-labelledby="panel-dorada"
          className={cn(
            'rounded-2xl text-[#F4F1EA] border p-5 flex flex-col bg-gradient-to-br from-[#1A1612] via-[#241D12] to-[#1A1612] relative overflow-hidden transition-shadow duration-700',
            mature > 0
              ? 'border-[#A3C9A8]/50 bio-glow-breath'
              : 'border-amber-400/30 shadow-[0_0_45px_-12px_rgba(207,156,42,0.45)]'
          )}
        >
          <div
            className="absolute inset-0 opacity-[0.15] pointer-events-none"
            style={{ background: 'radial-gradient(circle at 85% 0%, rgba(254,241,167,0.35), transparent 55%)' }}
          />
          <div className="flex items-center justify-between relative">
            <p id="panel-dorada" className="text-[10px] font-black uppercase tracking-[0.22em] text-amber-300 inline-flex items-center gap-1.5">
              <Coins size={13} /> {t('wallet.panel_mature', 'Puntos Maduros · Bolsa Dorada')}
            </p>
            {dm2Harvestable >= 1 ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#A3C9A8]/50 bg-[#A3C9A8]/15 py-1 pl-1.5 pr-2.5 text-[9px] font-black uppercase tracking-wider text-[#A3C9A8]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#A3C9A8] bio-pulse-dot" />
                {t('wallet.harvest_ready', 'listo para cosechar')}
              </span>
            ) : (
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-200/70">≥ 90 {t('wallet.days', 'días')}</span>
            )}
          </div>

          <p className="mt-4 text-6xl font-black tracking-tight leading-none text-transparent bg-clip-text bg-gradient-to-b from-[#fef1a7] via-[#cf9c2a] to-[#734b07] relative tabular-nums">
            <AnimatedNumber value={mature} />
            <span className="text-2xl font-extrabold align-top ml-1">P</span>
          </p>
          <p className="text-[11px] text-amber-100/60 mt-1 relative">
            {t('wallet.mature_hint', 'Puntos con maduración completa. Los únicos que pueden convertirse en valor real.')}
          </p>

          <div className="mt-4 rounded-xl border border-amber-400/20 bg-black/30 px-4 py-3 relative">
            <div className="flex items-center justify-between text-[11px] text-amber-200/80 font-semibold">
              <span>{t('wallet.next_dm2', 'Hacia tu próxima dm²')}</span>
              <span><AnimatedNumber value={matureRemainder} format={(v) => String(Math.round(v))} />/100 P</span>
            </div>
            <Progress value={matureRemainder} indicatorClassName="bg-gradient-to-r from-[#8a5a0b] via-[#cf9c2a] to-[#fef1a7] transition-all duration-500 motion-reduce:transition-none" className="h-2 mt-2 bg-white/10" />
            <p className="text-[10px] text-amber-100/55 mt-1.5">
              {t('wallet.rate', '100 P = 1 dm² de suelo · 10.000 P = 1 m² = 100 participaciones')}
            </p>
          </div>

          <div className="mt-4 flex items-center justify-between gap-3 relative">
            <div>
              <p className={cn('text-3xl font-black text-amber-200 leading-none tabular-nums', dm2Harvestable >= 1 && 'bio-glow-text')}>
                <AnimatedNumber value={dm2Harvestable} /><span className="text-base font-bold ml-1">dm²</span>
                {dm2Harvestable >= 1 && <Sparkles size={16} className="bio-sparkle inline-block ml-1.5 -mt-2 text-[#fef1a7]" />}
              </p>
              <p className="text-[10px] uppercase tracking-wider text-amber-100/60 font-semibold mt-1">{t('wallet.harvestable_now', 'cosechables ahora')}</p>
            </div>
            <Button
              onClick={() => handleHarvestOpenChange(true)}
              className="relative overflow-hidden bg-gradient-to-b from-[#fef1a7] via-[#cf9c2a] to-[#8a5a0b] text-[#1A1612] font-black border border-amber-200/50 hover:brightness-110 shadow-md active:scale-95 transition-transform"
            >
              <span className="bio-shimmer pointer-events-none absolute inset-0" />
              <CircleDollarSign size={16} className="mr-1.5 relative" />
              <span className="relative">{t('wallet.harvest_cta', 'Cosechar dm²')}</span>
              <ArrowRight size={16} className="ml-1.5 relative" />
            </Button>
          </div>

          <p className="text-[10px] leading-snug text-amber-100/50 mt-auto pt-3 border-t border-amber-400/10 relative">
            {t('wallet.mature_note', 'La cosecha exige verificación GenG (Fase 2) y aprobación trimestral del Consejo. Los puntos maduros nunca se consumen en senkes digitales.')}
          </p>
        </section>
      </div>

      {/* Fase 4 — Tarjeta Land-Dollar digital + Pase Wallet + Stop-Loss + Anastomose */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section aria-labelledby="panel-ldcard" className="rounded-2xl border border-border bg-card p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-[#5b8370] dark:text-[#A3C9A8]">{t('phygital.card.overline', 'Fase 4 · Phygital')}</p>
              <h2 id="panel-ldcard" className="text-xl font-extrabold text-[#1A1612] dark:text-[#F4F1EA]">{t('phygital.card.title', 'Tu Land-Dollar & Wallet')}</h2>
            </div>
            <button
              type="button"
              onClick={() => setAnaOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#2E4F3E] px-4 py-2 text-xs font-black text-[#F4F1EA] hover:bg-[#A3C9A8] hover:text-[#1A1612] transition-colors"
            >
              <HeartHandshake size={14} /> {t('phygital.ana.open', '🤝 Myzel-Handschlag')}
            </button>
          </div>
          <LandDollarCard />
        </section>
      </div>

      {anaOpen && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm overflow-y-auto">
          <AnastomosePanel onClose={() => setAnaOpen(false)} />
        </div>
      )}

      {/* Visualizador 2D del Micelio */}
      <div>
        <div className="flex items-center justify-between mb-3 px-1">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-[#5b8370] dark:text-[#A3C9A8]">{t('wallet.graph_overline', 'REQ-06 · Red Myzel')}</p>
            <h2 className="text-xl font-extrabold text-[#1A1612] dark:text-[#F4F1EA]">{t('wallet.graph_title', 'Visualizador del Micelio')}</h2>
          </div>
          <p className="hidden md:block text-[10px] uppercase tracking-wider text-muted-foreground font-semibold text-right">
            {t('wallet.graph_split', 'Reparto 50 / 25 / 12,5 / 6,25 / 6,25')}
          </p>
        </div>
        <MyzelGraph
          luminosity={luminosity}
          communityXp={communityXp}
          subscriptionTier={null}
          peerNodes={peerNodes}
          networkReady={networkReady}
          isVerified={isVerified}
        />
        {myzelLoading && (
          <p className="text-[11px] text-muted-foreground mt-2 px-1">{t('wallet.graph_loading', 'Sincronizando tu nodo…')}</p>
        )}
      </div>

      {/* Modal — Cosecha §15b GenG / Ernte-Akt */}
      <Dialog open={harvestOpen} onOpenChange={handleHarvestOpenChange}>
        <DialogContent disableCssAnimation className={cn('max-w-md overflow-hidden', harvestClosing && 'pointer-events-none')}>
          <motion.div
            initial="closed"
            animate={harvestClosing ? 'closed' : 'open'}
            variants={modalVariants}
            transition={
              shouldReduceMotion
                ? { duration: 0.1, ease: 'linear' }
                : harvestClosing
                  ? { duration: 0.3, ease: EASE_EXIT }
                  : { type: 'spring', stiffness: 340, damping: 26 }
            }
            onAnimationComplete={(def) => {
              if (def === 'closed' && harvestClosing) finishHarvestClose();
            }}
          >
          <AnimatePresence mode="wait" initial={false}>
          {harvestCelebrated ? (
            /* --- Celebración "brote de hojas" tras el Ernte-Akt --- */
            <motion.div key="harvest-celebration" variants={celebrationVariants} initial="hidden" animate="visible" exit="exit" className="relative -m-6 flex min-h-[420px] flex-col items-center justify-center overflow-hidden rounded-lg bg-gradient-to-b from-[#10241A] via-[#1A1612] to-[#1A1612] px-6 py-10 text-center">
              <DialogTitle className="sr-only">{t('wallet.ernte_title', '¡Ernte-Akt completado!')}</DialogTitle>
              <DialogDescription className="sr-only">{t('wallet.ernte_desc', 'Tu cosecha será propuesta en el próximo corte trimestral del Libro de Socios (§30 GenG) e inscrita a tu nombre, imputada a Pastaza (Ecuador).')}</DialogDescription>
              <LeafBurst burstCount={16} fallCount={26} />
              <div className="relative z-10 flex flex-col items-center">
                <motion.div variants={celebrationPop} className="flex h-20 w-20 items-center justify-center rounded-2xl border border-[#A3C9A8]/50 bg-[#2E4F3E]/60 shadow-[0_0_40px_-8px_rgba(163,201,168,0.6)]">
                  <CheckCircle2 size={40} className="text-[#A3C9A8]" strokeWidth={2.2} />
                </motion.div>
                <motion.h3 variants={celebrationItem} className="mt-5 text-2xl font-black tracking-tight text-[#F4F1EA]">
                  {t('wallet.ernte_title', '¡Ernte-Akt completado!')}
                </motion.h3>
                <motion.p variants={celebrationPop} className="mt-2 text-5xl font-black tabular-nums text-transparent bg-clip-text bg-gradient-to-b from-[#fef1a7] via-[#cf9c2a] to-[#8a5a0b]">
                  +1 dm²
                </motion.p>
                <motion.p variants={celebrationItem} className="mt-3 max-w-xs text-xs leading-relaxed text-[#F4F1EA]/75">
                  {t('wallet.ernte_desc', 'Tu cosecha será propuesta en el próximo corte trimestral del Libro de Socios (§30 GenG) e inscrita a tu nombre, imputada a Pastaza (Ecuador).')}
                </motion.p>
                <motion.div variants={celebrationItem}>
                  <Button onClick={() => handleHarvestOpenChange(false)} className="mt-6 bg-[#A3C9A8] font-black text-[#1A1612] hover:bg-[#F4F1EA]">
                    {t('wallet.ernte_ack', 'Volver a mi cartera')}
                  </Button>
                </motion.div>
              </div>
            </motion.div>
          ) : (
            <motion.div key="harvest-form" variants={formVariants} initial="hidden" animate="visible" exit="exit">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <LandPlot size={18} /> {t('wallet.harvest_title', 'Cosecha de suelo §15b GenG')}
            </DialogTitle>
            <DialogDescription>
              {t('wallet.harvest_desc', 'Canjear 100 Puntos Maduros por 1 dm² de suelo real. Este es el flujo legal completo:')}
            </DialogDescription>
          </DialogHeader>
          <ol className="text-sm space-y-3 list-none">
            {[
              t('wallet.harvest_step1', 'Acumula al menos 100 P maduros (≥ 90 días de maduración). Tienes {{points}} P.', { points: formatNumber(mature) }),
              t('wallet.harvest_step2', 'Firma el formulario de afiliación cooperativa (arts. 15 y 15b GenG): nombre legal, dirección postal, fecha de nacimiento y aceptación de estatutos.'),
              t('wallet.harvest_step3', 'El Consejo de Administración aprueba trimestralmente el lote en el Libro de Socios (§ 30 GenG): tu dm² pasa a capital social (Geschüftsguthaben).'),
              t('wallet.harvest_step4', 'El decímetro queda inscrito a tu nombre en el registro cooperativo e imputado a Pastaza (Ecuador).'),
            ].map((step, i) => (
              <li key={i} className="flex items-start gap-2.5">
                <span className="shrink-0 w-6 h-6 rounded-full bg-amber-500/90 text-[#1A1612] text-[11px] font-black flex items-center justify-center">{i + 1}</span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
          <div className={cn('rounded-xl border px-4 py-2.5 text-xs', isVerified ? 'border-emerald-500/30 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300' : 'border-amber-500/30 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300')}>
            {isVerified
              ? t('wallet.harvest_verified', 'Tu verificación GenG está completa. Tu cosecha quedará registrada para el próximo corte trimestral.')
              : t('wallet.harvest_unverified', 'Aún no eres miembro verificado. Te pediremos los datos GenG al solicitar tu primera cosecha (Fase 2 de membresía).')}
          </div>
          <DialogFooter className="flex-col-reverse sm:flex-row gap-2">
            <Button variant="outline" onClick={() => handleHarvestOpenChange(false)}>
              {t('wallet.harvest_ack', 'Entendido')}
            </Button>
            <Button
              onClick={handleErnteAkt}
              disabled={!canHarvest}
              title={canHarvest ? t('wallet.ernte_cta', 'Confirmar Ernte-Akt') : t('wallet.ernte_missing', 'Te faltan {{points}} P maduros', { points: formatNumber(missingForHarvest) })}
              className={cn(
                'font-black transition-all',
                canHarvest
                  ? 'bg-gradient-to-b from-[#A3C9A8] to-[#2E4F3E] text-[#1A1612] hover:brightness-110 shadow-[0_0_25px_-8px_rgba(163,201,168,0.7)]'
                  : 'opacity-60'
              )}
            >
              <LandPlot size={16} className="mr-1.5" />
              {canHarvest
                ? t('wallet.ernte_cta', 'Confirmar Ernte-Akt')
                : t('wallet.ernte_missing', 'Te faltan {{points}} P', { points: formatNumber(missingForHarvest) })}
            </Button>
          </DialogFooter>
            </motion.div>
          )}
          </AnimatePresence>
          </motion.div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
