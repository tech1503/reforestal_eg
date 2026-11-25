import React, { useEffect, useMemo, useState } from 'react';
import SectionIntro from '@/components/sections/SectionIntro';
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
  Minus,
  Plus,
  Scale,
  Gauge,
  Landmark,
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
import LeafBurst from '@/components/ui/LeafBurst';
import AnimatedNumber from '@/components/ui/AnimatedNumber';
import LandDollarCard from '@/components/myzel/LandDollarCard';
import AnastomosePanel from '@/components/myzel/AnastomosePanel';
import LegalGateModal from '@/components/modals/LegalGateModal';
import { HeartHandshake } from 'lucide-react';
import { harvestMatureDm2, fetchQuarterlyReservedDm2 } from '@/services/phase6Service';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import {
  pointsPerDm2, dm2PerM2, eurPerDm2, maturityDays,
  monthlyEffortCap, yearlyBountyCapEur, pioneerCorridorLimit, dm2ToM2cfg, eurValueOfDm2cfg,
} from '@/utils/phase95SystemConfig';
import {
  SKR04_RESERVED_ACCOUNT,
  effortUsagePct,
  taxShieldAllows,
  harvestGate,
  isPioneerCorridor,
  needsLegalGate,
  formatEur,
} from '@/utils/phase6WalletTruequeGovernance';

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
    consolidatedDm2: consolidatedDm2FromCtx,
    refreshFinancials,
    financialContext,
    pioneerHarvestedDm2,
    monthlyEffortPointsUsed,
    monthlyEffortCap,
    yearlyNetworkBountyEurUsed,
    yearlyNetworkBountyCapEur,
    membershipStage,
  } = useFinancial();

  const [lots, setLots] = useState([]);
  const [lotsError, setLotsError] = useState(false);
  const [reservedDm2, setReservedDm2] = useState(0);
  const [harvestOpen, setHarvestOpen] = useState(false);
  const [harvestCelebrated, setHarvestCelebrated] = useState(null); // dm² cosechados
  const [harvestClosing, setHarvestClosing] = useState(false);
  const [harvestAmount, setHarvestAmount] = useState(1);
  const [harvesting, setHarvesting] = useState(false);
  const [legalOpen, setLegalOpen] = useState(false);
  const [lifoTipOpen, setLifoTipOpen] = useState(false);
  const [anaOpen, setAnaOpen] = useState(false);
  const shouldReduceMotion = useReducedMotion();

  const stage = membershipStage || profile?.membership_stage || 'SEEDLING_PROSPECT';
  const isVerified = stage === 'VERIFIED_MEMBER_15GENG';
  const consolidatedDm2 = Number(consolidatedDm2FromCtx) || 0;
  const totalPoints = Number(balance) || 0;
  const mature = Number(matureBalance) || 0;
  const immature = Number(immatureBalance) || 0;
  // Fase 9.5 — umbrales y equivalencias en vivo desde system_rules_config
  const { config } = useSystemConfig();
  const ppdm2 = pointsPerDm2(config);
  const perM2 = dm2PerM2(config);
  const eurDm2 = eurPerDm2(config);
  const matDays = maturityDays(config);
  const monthCap = monthlyEffortCap(config);
  const yearCap = yearlyBountyCapEur(config);
  const pioneerLimit = pioneerCorridorLimit(config);
  const yearCapEur = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(yearCap);
  const pioneer = isPioneerCorridor(pioneerHarvestedDm2, config);
  const pioneerRemaining = Math.max(0, pioneerLimit - (Number(pioneerHarvestedDm2) || 0));

  const gate = harvestGate({
    membershipStage: stage,
    pioneerHarvestedDm2,
    maturePoints: mature,
    totalPoints,
    amountDm2: harvestAmount,
    yearlyEurUsed: yearlyNetworkBountyEurUsed,
  }, config);

  const dm2Harvestable = gate.dm2Max;

  useEffect(() => {
    if (harvestAmount > Math.max(1, dm2Harvestable)) setHarvestAmount(Math.max(1, dm2Harvestable));
  }, [dm2Harvestable]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cosecha: si falta la verificación legal §§15/15b → abrir el Modal Legal primero
  const handleHarvestClick = () => {
    if (needsLegalGate(stage)) {
      setLegalOpen(true);
      return;
    }
    setHarvestOpen(true);
  };

  const runHarvest = async () => {
    if (!gate.canHarvest || harvesting) return;
    setHarvesting(true);
    try {
      const res = await harvestMatureDm2(harvestAmount, true);
      setHarvestCelebrated(harvestAmount);
      if (typeof refreshFinancials === 'function') await refreshFinancials();
      toast({
        title: t('phase6.wallet.harvest_toast_title', '¡Cosecha §15b GenG registrada!'),
        description: t('phase6.wallet.harvest_toast_desc', '+{{dm2}} dm² — reserva trimestral SKR 04 · 3510 (RESERVED_QUARTERLY).', { dm2: harvestAmount }),
        className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
      });
      return res;
    } catch (err) {
      toast({ variant: 'destructive', title: t('phase6.wallet.harvest_error', 'Error en la cosecha'), description: err?.message || String(err) });
      throw err;
    } finally {
      setHarvesting(false);
    }
  };

  const handleErnteAkt = async () => {
    try { await runHarvest(); } catch { /* toast ya emitido */ }
  };

  // Tras verificar en el Modal Legal, se abre directamente la cosecha
  const handleLegalVerified = async () => {
    setLegalOpen(false);
    if (typeof refreshFinancials === 'function') await refreshFinancials();
    setHarvestOpen(true);
  };

  const handleHarvestOpenChange = (open) => {
    if (open) { setHarvestOpen(true); return; }
    if (shouldReduceMotion) { setHarvestOpen(false); setHarvestCelebrated(null); return; }
    setHarvestClosing(true);
  };

  const finishHarvestClose = () => {
    setHarvestOpen(false);
    setHarvestClosing(false);
    window.setTimeout(() => setHarvestCelebrated(null), 320);
  };

  useEffect(() => {
    let mounted = true;
    if (!user?.id) return undefined;

    const fetchLots = async () => {
      try {
        const { data, error } = await supabase.rpc('wallet_lifo_lots', { p_user_id: user.id, p_maturity_days: matDays });
        if (error) throw error;
        if (mounted) { setLots(Array.isArray(data) ? data : []); setLotsError(false); }
      } catch (err) {
        console.warn('[Wallet] wallet_lifo_lots no disponible:', err?.message || err);
        if (mounted) { setLots([]); setLotsError(true); }
      }
    };
    const fetchReserved = async () => {
      try {
        const total = await fetchQuarterlyReservedDm2(user.id);
        if (mounted) setReservedDm2(total);
      } catch (err) {
        console.warn('[Wallet] quarterly_share_claims no disponible:', err?.message || err);
      }
    };

    fetchLots();
    fetchReserved();
    const channel = supabase
      .channel(`wallet_lots_${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ic_ledger', filter: `user_id=eq.${user.id}` }, fetchLots)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'share_conversions', filter: `user_id=eq.${user.id}` }, fetchReserved)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'quarterly_share_claims', filter: `user_id=eq.${user.id}` }, fetchReserved)
      .subscribe();

    return () => { mounted = false; supabase.removeChannel(channel); };
  }, [user?.id]);

  const immatureLots = useMemo(() => lots.filter((l) => !l.is_mature).slice(0, 4), [lots]);

  const effortPct = effortUsagePct(monthlyEffortPointsUsed, monthlyEffortCap || monthCap);
  const bountyUsed = Number(yearlyNetworkBountyEurUsed) || 0;
  const bountyCap = Number(yearlyNetworkBountyCapEur) || yearCap;
  const bountyPct = Math.max(0, Math.min(100, (bountyUsed / bountyCap) * 100));

  return (
    <div className="space-y-6 pb-10">
      <SectionIntro id="wallet" />
      {/* Encabezado de la Cartera */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-[#5b8370] dark:text-[#A3C9A8]">
            {t('phase6.wallet.overline', 'Fase 6 · Cartera de 3 cestas')}
          </p>
          <h1 className="text-3xl md:text-4xl font-black tracking-tight text-[#1A1612] dark:text-[#F4F1EA] mt-1">
            {t('phase6.wallet.title', 'La Cartera de 3 Cuentas')}
          </h1>
          <p className="text-sm text-muted-foreground max-w-xl mt-1">
            {t('phase6.wallet.subtitle', 'Suelo firme consolidado, puntos inmaduros en maduración LIFO y puntos maduros listos para la cosecha §15b GenG.')}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="rounded-2xl border border-border bg-card px-4 py-2.5 text-right shadow-sm">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">{t('phase6.wallet.total_points', 'Total')}</p>
            <p className="text-xl font-black text-[#1A1612] dark:text-[#F4F1EA] leading-tight tabular-nums"><AnimatedNumber value={totalPoints} /> P</p>
          </div>
          <div className="rounded-2xl border border-amber-500/30 bg-amber-50 dark:bg-amber-950/30 px-4 py-2.5 text-right shadow-sm">
            <p className="text-[10px] uppercase tracking-wider text-amber-700 dark:text-amber-400 font-semibold">{t('phase6.wallet.harvestable', 'dm² cosechables')}</p>
            <p className="text-xl font-black text-amber-700 dark:text-amber-300 leading-tight tabular-nums"><AnimatedNumber value={dm2Harvestable} /></p>
          </div>
        </div>
      </div>

      {/* PANELES */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">

        {/* Panel 1 — Suelo Firme Consolidado */}
        <section
          aria-labelledby="panel-suelo"
          className="rounded-2xl bg-[#F4F1EA] text-[#1A1612] border border-[#1A1612]/10 shadow-lg p-5 flex flex-col relative overflow-hidden dark:bg-[#241D12] dark:text-[#F4F1EA] dark:border-white/10"
        >
          <div className="absolute -right-6 -bottom-6 opacity-[0.08] pointer-events-none">
            <Trees size={180} strokeWidth={1.2} />
          </div>

          <div className="flex items-center justify-between relative">
            <p id="panel-suelo" className="text-[10px] font-black uppercase tracking-[0.22em] text-[#2E4F3E] dark:text-[#A3C9A8] inline-flex items-center gap-1.5">
              <LandPlot size={13} /> {t('phase6.wallet.panel_soil', '1 · Suelo Firme Consolidado')}
            </p>
            {isVerified ? (
              <Badge className="bg-[#2E4F3E] text-[#F4F1EA] border-0 text-[10px] font-bold px-2 py-0.5">
                <ShieldCheck size={11} className="mr-1" /> §15b
              </Badge>
            ) : (
              <Badge className="bg-amber-600/90 text-white border-0 text-[10px] font-bold px-2 py-0.5">
                <Sprout size={11} className="mr-1" /> {t('phase6.wallet.seed', 'Semilla')}
              </Badge>
            )}
          </div>

          <div className="mt-4 relative">
            <p className="text-6xl font-black tracking-tight leading-none tabular-nums">
              <AnimatedNumber value={consolidatedDm2} format={(v) => v.toFixed(1)} />
              <span className="text-2xl font-extrabold align-top ml-1">dm²</span>
            </p>
            <p className="text-xs font-medium opacity-70 mt-1.5">
              {t('phase6.wallet.soil_m2', '= {{m2}} m² · valor nominal {{eur}}/dm² · ≈ {{eurTotal}}', {
                m2: dm2ToM2cfg(consolidatedDm2, config).toFixed(2),
                eur: formatEur(eurDm2),
                eurTotal: formatEur(eurValueOfDm2cfg(consolidatedDm2, config)),
              })}
            </p>
          </div>

          <div className="mt-4 rounded-xl bg-[#1A1612]/[0.06] dark:bg-white/[0.06] border border-[#1A1612]/10 dark:border-white/10 px-4 py-3 relative">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-xs font-semibold uppercase tracking-wide text-[#2E4F3E] dark:text-[#A3C9A8] inline-flex items-center gap-1.5">
                <Landmark size={12} /> {t('phase6.wallet.soil_reserved', 'Reserva trimestral (SKR 04 · 3510)')}
              </span>
              <span className="text-xl font-black">{reservedDm2} <span className="text-sm font-bold">dm²</span></span>
            </div>
            <p className="text-[11px] leading-snug opacity-70 mt-1">
              {t('phase6.wallet.soil_reserved_hint', 'Cuotas cosechadas pendientes del corte trimestral. {{dm2PerM2}} dm² = 1 m².', { dm2PerM2: perM2 })}
            </p>
          </div>

          <p className="text-[10px] leading-snug opacity-60 mt-auto pt-3 border-t border-[#1A1612]/10 dark:border-white/10">
            {t('phase6.wallet.soil_geng', 'Las cosechas §15b GenG ({{pointsPerDm2}} P = 1 dm²) se registran en el libro de socios y se formalizan trimestralmente (§ 30 Abs. 2 GenG).', { pointsPerDm2: ppdm2 })}
          </p>
        </section>

        {/* Panel 2a — Cesta Verde: Puntos Inmaduros (< 90 días, LIFO) */}
        <section
          aria-labelledby="panel-verde"
          className="rounded-2xl text-[#F4F1EA] border border-[#2E4F3E] shadow-lg p-5 flex flex-col bg-gradient-to-br from-[#10241A] via-[#16281E] to-[#1A1612]"
        >
          <div className="flex items-center justify-between gap-2">
            <p id="panel-verde" className="text-[10px] font-black uppercase tracking-[0.22em] text-[#A3C9A8] inline-flex items-center gap-1.5">
              <Leaf size={13} /> {t('phase6.wallet.panel_immature', '2a · Cesta Verde — Inmaduros < {{maturityDays}} d', { maturityDays: matDays })}
            </p>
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
                aria-label={t('phase6.wallet.lifo_tooltip_title', '¿Por qué LIFO?')}
                aria-describedby="lifo-tooltip"
                aria-expanded={lifoTipOpen}
              >
                <Info size={11} strokeWidth={2.6} />
                &lt; {matDays} {t('phase6.wallet.days', 'días')}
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
                      {t('phase6.wallet.lifo_tooltip_title', 'Estos puntos están madurando')}
                    </span>
                    <span className="mt-1.5 block text-[11px] leading-snug text-[#F4F1EA]/85">
                      {t('phase6.wallet.lifo_tooltip_body', 'Cada lote inmaduro cumple {{maturityDays}} días antes de pasar a la Cesta Dorada. Cualquier gasto extrae primero los lotes más recientes.', { maturityDays: matDays })}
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
            <div className="text-right text-[11px] leading-tight text-[#A3C9A8]/80 rounded-lg px-2 py-1">
              <p className="font-bold inline-flex items-center gap-1">{t('phase6.wallet.lifo_badge', 'Saldo disponible al instante')}<span className="h-1.5 w-1.5 rounded-full bg-[#A3C9A8] bio-pulse-dot" /></p>
              <p>{t('phase6.wallet.lifo_sub', 'ventajas digitales · LIFO')}</p>
            </div>
          </div>

          {pioneer && (
            <div className="mt-3 rounded-xl border border-[#fef1a7]/40 bg-[#fef1a7]/10 px-3 py-2 flex items-center gap-2">
              <Sparkles size={14} className="text-[#fef1a7] shrink-0" />
              <p className="text-[11px] font-bold text-[#fef1a7] leading-snug">
                {t('phase6.wallet.pioneer_badge', 'Corredor Pionero activo: 0 días de espera hasta tu 1er m² (quedan {{left}} dm² de corredor).', { left: pioneerRemaining })}
              </p>
            </div>
          )}

          {/* Lotes con barra de maduración */}
          <div className="mt-4 space-y-2.5 flex-1">
            {lotsError && (
              <p className="text-[11px] text-amber-300/90 bg-amber-950/30 border border-amber-500/20 rounded-lg px-3 py-2">
                {t('phase6.wallet.lots_unavailable', 'Desglose por lotes no disponible. El saldo se calcula desde ic_ledger.')}
              </p>
            )}
            {!lotsError && immatureLots.length === 0 && (
              <div className="rounded-xl border border-dashed border-[#A3C9A8]/25 px-4 py-5 text-center">
                <Sprout size={22} className="mx-auto text-[#A3C9A8]/60 mb-2" />
                <p className="text-xs text-[#F4F1EA]/70">{t('phase6.wallet.lots_empty', 'Aún no hay puntos inmaduros en maduración. Completa misiones para sembrarlos.')}</p>
              </div>
            )}
            {immatureLots.map((lot, idx) => {
              const daysLeft = Number(lot.days_to_maturity) || 0;
              const progress = Math.max(0, Math.min(100, ((matDays - daysLeft) / matDays) * 100));
              return (
                <div key={lot.lot_id ?? idx} className="lot-card rounded-xl bg-black/25 border border-[#A3C9A8]/15 px-3 py-2.5 transition-colors duration-300 hover:border-[#A3C9A8]/40">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-[#F4F1EA] inline-flex items-center gap-1.5">
                      <CalendarClock size={12} className="text-[#A3C9A8]" />
                      +{formatNumber(lot.remaining_amount)} P
                    </span>
                    {daysLeft <= 7 && (
                      <span className="bio-pulse-dot rounded-full bg-[#A3C9A8]/15 px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wider text-[#A3C9A8] border border-[#A3C9A8]/35">
                        {t('phase6.wallet.almost_ready', 'casi listo')}
                      </span>
                    )}
                    <span className="text-[#A3C9A8] font-semibold">
                      {daysLeft <= 1
                        ? t('phase6.wallet.matures_tomorrow', 'madura mañana')
                        : t('phase6.wallet.days_left', '{{days}} días para madurar', { days: daysLeft })}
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
            {t('phase6.wallet.lifo_note', 'Cualquier gasto digital extrae los lotes más recientes (días 1–{{maturityLastDay}}); los lotes antiguos conservan su maduración.', { maturityLastDay: Math.max(1, matDays - 1) })}
          </p>
        </section>

        {/* Panel 2b — Cesta Dorada: Puntos maduros + 🌱 Cosechar dm² */}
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
              <Coins size={13} /> {t('phase6.wallet.panel_mature', '2b · Cesta Dorada — Listos ≥ {{maturityDays}} d', { maturityDays: matDays })}
            </p>
            {dm2Harvestable >= 1 ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#A3C9A8]/50 bg-[#A3C9A8]/15 py-1 pl-1.5 pr-2.5 text-[9px] font-black uppercase tracking-wider text-[#A3C9A8]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#A3C9A8] bio-pulse-dot" />
                {t('phase6.wallet.harvest_ready', 'listo para cosechar')}
              </span>
            ) : (
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-200/70">≥ {matDays} {t('phase6.wallet.days', 'días')}</span>
            )}
          </div>

          <p className="mt-4 text-6xl font-black tracking-tight leading-none text-transparent bg-clip-text bg-gradient-to-b from-[#fef1a7] via-[#cf9c2a] to-[#734b07] relative tabular-nums">
            <AnimatedNumber value={mature} />
            <span className="text-2xl font-extrabold align-top ml-1">P</span>
          </p>
          <p className="text-[11px] text-amber-100/60 mt-1 relative">
            {pioneer
              ? t('phase6.wallet.mature_hint_pioneer', 'Puntos listos (≥ {{maturityDays}} d). En el Corredor Pionero también valen los inmaduros: 0 días de espera.', { maturityDays: matDays })
              : t('phase6.wallet.mature_hint', 'Puntos con maduración completa (≥ {{maturityDays}} d). Los únicos convertibles fuera del Corredor Pionero.', { maturityDays: matDays })}
          </p>

          {/* Selector de cantidad + acción 🌱 Cosechar */}
          <div className="mt-4 rounded-xl border border-amber-400/20 bg-black/30 px-4 py-3 relative">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] text-amber-200/80 font-semibold">{t('phase6.wallet.harvest_amount', 'Cantidad a cosechar (1 dm² = {{pointsPerDm2}} P, mín. 1)', { pointsPerDm2: ppdm2 })}</span>
              <div className="flex items-center gap-2">
                <Button
                  type="button" variant="outline" size="icon"
                  className="h-7 w-7 border-amber-400/30 text-amber-200 hover:bg-amber-400/10"
                  onClick={() => setHarvestAmount((a) => Math.max(1, a - 1))}
                  disabled={harvestAmount <= 1}
                  aria-label={t('phase6.wallet.less', 'Menos')}
                >
                  <Minus size={13} />
                </Button>
                <span className="w-10 text-center font-black tabular-nums text-amber-100">{harvestAmount} dm²</span>
                <Button
                  type="button" variant="outline" size="icon"
                  className="h-7 w-7 border-amber-400/30 text-amber-200 hover:bg-amber-400/10"
                  onClick={() => setHarvestAmount((a) => Math.min(Math.max(1, dm2Harvestable), a + 1))}
                  disabled={harvestAmount >= Math.max(1, dm2Harvestable)}
                  aria-label={t('phase6.wallet.more', 'Más')}
                >
                  <Plus size={13} />
                </Button>
              </div>
            </div>
            <p className="text-[10px] text-amber-100/55 mt-1.5">
              {t('phase6.wallet.harvest_cost', 'Coste: {{points}} P · máximo cosechable ahora: {{max}} dm²', { points: formatNumber(harvestAmount * ppdm2), max: dm2Harvestable })}
            </p>
          </div>

          <div className="mt-4 flex items-center justify-between gap-3 relative">
            <div>
              <p className={cn('text-3xl font-black text-amber-200 leading-none tabular-nums', dm2Harvestable >= 1 && 'bio-glow-text')}>
                <AnimatedNumber value={dm2Harvestable} /><span className="text-base font-bold ml-1">dm²</span>
                {dm2Harvestable >= 1 && <Sparkles size={16} className="bio-sparkle inline-block ml-1.5 -mt-2 text-[#fef1a7]" />}
              </p>
              <p className="text-[10px] uppercase tracking-wider text-amber-100/60 font-semibold mt-1">{t('phase6.wallet.harvestable_now', 'cosechables ahora')}</p>
            </div>
            <Button
              onClick={handleHarvestClick}
              disabled={dm2Harvestable < 1 && !needsLegalGate(stage)}
              className="relative overflow-hidden bg-gradient-to-b from-[#fef1a7] via-[#cf9c2a] to-[#8a5a0b] text-[#1A1612] font-black border border-amber-200/50 hover:brightness-110 shadow-md active:scale-95 transition-transform"
            >
              <span className="bio-shimmer pointer-events-none absolute inset-0" />
              {needsLegalGate(stage) ? <Scale size={16} className="mr-1.5 relative" /> : <CircleDollarSign size={16} className="mr-1.5 relative" />}
              <span className="relative">🌱 {t('phase6.wallet.harvest_cta', 'Cosechar dm²')}</span>
              <ArrowRight size={16} className="ml-1.5 relative" />
            </Button>
          </div>

          <p className="text-[10px] leading-snug text-amber-100/50 mt-auto pt-3 border-t border-amber-400/10 relative">
            {isVerified
              ? t('phase6.wallet.mature_note_verified', 'Verificado §15b GenG: la cosecha se registra al instante (share_conversions) y entra en la reserva trimestral SKR 04 · 3510.')
              : t('phase6.wallet.mature_note_unverified', 'Al pulsar «Cosechar» se abre la compuerta legal §§ 15/15b/30 Abs. 2 GenG (60 s + formulario) antes de ejecutar harvest_mature_dm2.')}
          </p>
        </section>
      </div>

      {/* Indicadores de transparencia y Escudo Fiscal */}
      <section aria-labelledby="panel-topes" className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <p id="panel-topes" className="text-[10px] font-black uppercase tracking-[0.22em] text-[#5b8370] dark:text-[#A3C9A8] inline-flex items-center gap-1.5 mb-4">
          <Gauge size={13} /> {t('phase6.wallet.limits_title', 'Transparencia: topes y escudo fiscal')}
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-xl border border-border bg-muted/30 px-4 py-3">
            <div className="flex items-center justify-between text-[11px] font-bold">
              <span>{t('phase6.wallet.effort_cap', 'Tope mensual de esfuerzo')}</span>
              <span className="tabular-nums">{formatNumber(monthlyEffortPointsUsed)} / {monthlyEffortCap || monthCap} P</span>
            </div>
            <Progress value={effortPct} className="h-2 mt-2" indicatorClassName="bg-gradient-to-r from-[#2E4F3E] to-[#A3C9A8]" />
            <p className="text-[10px] text-muted-foreground mt-1.5">{t('phase6.wallet.effort_hint', 'Puntos de esfuerzo (misiones, check-in, votos…) del mes en curso.')}</p>
          </div>
          <div className="rounded-xl border border-border bg-muted/30 px-4 py-3">
            <div className="flex items-center justify-between text-[11px] font-bold">
              <span className="inline-flex items-center gap-1.5"><ShieldCheck size={12} className="text-[#2E4F3E] dark:text-[#A3C9A8]" />{t('phase6.wallet.tax_shield', 'Escudo fiscal alemán (§ 22 Nr. 3 EStG)')}</span>
              <span className="tabular-nums">{formatEur(bountyUsed)} / {formatEur(bountyCap)}</span>
            </div>
            <Progress value={bountyPct} className="h-2 mt-2" indicatorClassName="bg-gradient-to-r from-[#8a5a0b] via-[#cf9c2a] to-[#fef1a7]" />
            <p className="text-[10px] text-muted-foreground mt-1.5">
              {t('phase6.wallet.tax_shield_hint', 'Reembolso personal (§ 22 KStG) ilimitado y libre de impuestos · bono de red con tope anual de {{yearCapEur}} €. ¿Cabe esta cosecha? {{ok}}', { ok: taxShieldAllows(bountyUsed, harvestAmount, yearCap) ? t('common.yes', 'sí') : t('common.no', 'no'), yearCapEur })}
            </p>
          </div>
        </div>
      </section>

      {/* Fase 4 — Tarjeta Land-Dollar digital + Anastomose */}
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

      {/* Modal Legal §§ 15/15b/30 Abs. 2 GenG (60 s, etapa 1 → etapa 2) */}
      <LegalGateModal
        open={legalOpen}
        onClose={() => setLegalOpen(false)}
        onVerified={handleLegalVerified}
        context="harvest"
      />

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
            onAnimationComplete={(def) => { if (def === 'closed' && harvestClosing) finishHarvestClose(); }}
          >
          <AnimatePresence mode="wait" initial={false}>
          {harvestCelebrated ? (
            <motion.div key="harvest-celebration" variants={celebrationVariants} initial="hidden" animate="visible" exit="exit" className="relative -m-6 flex min-h-[420px] flex-col items-center justify-center overflow-hidden rounded-lg bg-gradient-to-b from-[#10241A] via-[#1A1612] to-[#1A1612] px-6 py-10 text-center">
              <DialogTitle className="sr-only">{t('phase6.wallet.ernte_title', '¡Cosecha §15b GenG completada!')}</DialogTitle>
              <DialogDescription className="sr-only">{t('phase6.wallet.ernte_desc', 'Tu cosecha queda en reserva trimestral (SKR 04 · 3510) hasta el próximo corte del Libro de Socios (§ 30 Abs. 2 GenG).')}</DialogDescription>
              <LeafBurst burstCount={16} fallCount={26} />
              <div className="relative z-10 flex flex-col items-center">
                <motion.div variants={celebrationPop} className="flex h-20 w-20 items-center justify-center rounded-2xl border border-[#A3C9A8]/50 bg-[#2E4F3E]/60 shadow-[0_0_40px_-8px_rgba(163,201,168,0.6)]">
                  <CheckCircle2 size={40} className="text-[#A3C9A8]" strokeWidth={2.2} />
                </motion.div>
                <motion.h3 variants={celebrationItem} className="mt-5 text-2xl font-black tracking-tight text-[#F4F1EA]">
                  {t('phase6.wallet.ernte_title', '¡Cosecha §15b GenG completada!')}
                </motion.h3>
                <motion.p variants={celebrationPop} className="mt-2 text-5xl font-black tabular-nums text-transparent bg-clip-text bg-gradient-to-b from-[#fef1a7] via-[#cf9c2a] to-[#8a5a0b]">
                  +{harvestCelebrated} dm²
                </motion.p>
                <motion.p variants={celebrationItem} className="mt-3 max-w-xs text-xs leading-relaxed text-[#F4F1EA]/75">
                  {t('phase6.wallet.ernte_desc', 'Tu cosecha queda en reserva trimestral (SKR 04 · 3510 RESERVED_QUARTERLY) hasta el próximo corte del Libro de Socios (§ 30 Abs. 2 GenG) e inscrita a tu nombre, imputada a Pastaza (Ecuador).')}
                </motion.p>
                <motion.div variants={celebrationItem}>
                  <Button onClick={() => handleHarvestOpenChange(false)} className="mt-6 bg-[#A3C9A8] font-black text-[#1A1612] hover:bg-[#F4F1EA]">
                    {t('phase6.wallet.ernte_ack', 'Volver a mi cartera')}
                  </Button>
                </motion.div>
              </div>
            </motion.div>
          ) : (
            <motion.div key="harvest-form" variants={formVariants} initial="hidden" animate="visible" exit="exit">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <LandPlot size={18} /> {t('phase6.wallet.harvest_title', 'Cosecha de suelo §15b GenG')}
            </DialogTitle>
            <DialogDescription>
              {t('phase6.wallet.harvest_desc', 'Canjear {{pointsPerDm2}} P por 1 dm² de suelo real. Declaración §15b GenG confirmada:', { pointsPerDm2: ppdm2 })}
            </DialogDescription>
          </DialogHeader>
          <ol className="text-sm space-y-3 list-none">
            {[
              t('phase6.wallet.harvest_step1', 'Cantidad seleccionada: {{dm2}} dm² = {{points}} P (tienes {{mature}} P maduros{{pioneer}}).', { dm2: harvestAmount, points: formatNumber(harvestAmount * ppdm2), mature: formatNumber(mature), pioneer: pioneer ? ' · Corredor Pionero: también valen inmaduros' : '' }),
              t('phase6.wallet.harvest_step2', 'Declaración §15b GenG ya aceptada (miembro verificado): la cosecha se ejecuta vía harvest_mature_dm2.'),
              t('phase6.wallet.harvest_step3', 'La reserva trimestral (SKR 04 · 3510 RESERVED_QUARTERLY) se formaliza en el Libro de Socios (§ 30 Abs. 2 GenG).'),
              t('phase6.wallet.harvest_step4', 'El decímetro queda inscrito a tu nombre en el registro cooperativo e imputado a Pastaza (Ecuador).'),
            ].map((step, i) => (
              <li key={i} className="flex items-start gap-2.5">
                <span className="shrink-0 w-6 h-6 rounded-full bg-amber-500/90 text-[#1A1612] text-[11px] font-black flex items-center justify-center">{i + 1}</span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
          <div className={cn('rounded-xl border px-4 py-2.5 text-xs', isVerified ? 'border-emerald-500/30 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300' : 'border-amber-500/30 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300')}>
            {isVerified
              ? t('phase6.wallet.harvest_verified', 'Tu verificación GenG está completa. Confirmación directa de la declaración § 15b GenG.')
              : t('phase6.wallet.harvest_unverified', 'Se requiere la verificación §§ 15/15b GenG antes de cosechar.')}
          </div>
          <DialogFooter className="flex-col-reverse sm:flex-row gap-2">
            <Button variant="outline" onClick={() => handleHarvestOpenChange(false)}>
              {t('common.cancel', 'Cancelar')}
            </Button>
            <Button
              onClick={handleErnteAkt}
              disabled={!gate.canHarvest || harvesting}
              title={!gate.canHarvest ? t(`phase6.wallet.reason.${gate.reason}`, gate.reason) : t('phase6.wallet.ernte_cta', 'Confirmar cosecha §15b')}
              className={cn(
                'font-black transition-all',
                gate.canHarvest
                  ? 'bg-gradient-to-b from-[#A3C9A8] to-[#2E4F3E] text-[#1A1612] hover:brightness-110 shadow-[0_0_25px_-8px_rgba(163,201,168,0.7)]'
                  : 'opacity-60'
              )}
            >
              <LandPlot size={16} className="mr-1.5" />
              {gate.canHarvest
                ? t('phase6.wallet.ernte_cta', 'Confirmar cosecha §15b ({{dm2}} dm²)', { dm2: harvestAmount })
                : t(`phase6.wallet.reason.${gate.reason}`, gate.reason)}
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
