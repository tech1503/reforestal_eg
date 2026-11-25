import React, { useCallback, useEffect, useMemo, useState } from 'react';
import SectionIntro from '@/components/sections/SectionIntro';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { Ticket, Sprout, Lock, Loader2, Sparkles, ShieldCheck, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useFinancial } from '@/contexts/FinancialContext';
import { useToast } from '@/components/ui/use-toast';
import { formatNumber, cn } from '@/lib/utils';
import { buySerendipityTicket, fetchSerendipityTicketsMonth } from '@/services/phase6Service';
import {
  serendipityGate, SERENDIPITY_TICKET_PRICE_P, SERENDIPITY_BODEN_FIRST_DM2, SERENDIPITY_PIONEER_CAP_PER_MONTH, isPioneerCorridor,
} from '@/utils/phase6WalletTruequeGovernance';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { serendipityRules } from '@/utils/phase95SystemConfig';

const SerendipitySection = () => {
  const { t } = useTranslation();
  const { user, profile } = useAuth();
  const { toast } = useToast();
  const { membershipStage, fixedDm2, pioneerHarvestedDm2, balance, refreshFinancials } = useFinancial();
  const shouldReduceMotion = useReducedMotion();
  // Fase 9.5 — boleto, Boden-First y cap mensual en vivo desde sybil_and_entropy_rules
  const { config } = useSystemConfig();
  const serRules = serendipityRules(config);
  const TICKET_P = serRules.ticketPriceP;
  const MIN_DM2 = serRules.minDm2;
  const CAP_MONTH = serRules.pioneerCapPerMonth;

  const [tickets, setTickets] = useState([]);
  const [buying, setBuying] = useState(false);
  const [celebrate, setCelebrate] = useState(false);

  const stage = membershipStage || profile?.membership_stage || 'SEEDLING_PROSPECT';
  const dm2 = Number(fixedDm2) || 0;
  const pioneer = isPioneerCorridor(pioneerHarvestedDm2, config);

  const gate = serendipityGate({
    membershipStage: stage,
    fixedDm2: dm2,
    pioneerHarvestedDm2,
    ticketsThisMonth: tickets.length,
  }, config);

  const load = useCallback(async () => {
    if (!user?.id) return;
    try {
      setTickets(await fetchSerendipityTicketsMonth(user.id));
    } catch (err) {
      console.warn('[Serendipity] tickets:', err?.message || err);
    }
  }, [user?.id]);

  useEffect(() => { load(); }, [load]);

  const handleBuy = async () => {
    if (buying || !gate.ok) return;
    setBuying(true);
    try {
      await buySerendipityTicket();
      setCelebrate(true);
      toast({
        title: t('phase6.serendipity.ok_title', '¡Boleto Serendipity canjeado!'),
        description: t('phase6.serendipity.ok_desc', '{{price}} P · participas en el sorteo mensual.', { price: TICKET_P }),
        className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
      });
      await load();
      if (typeof refreshFinancials === 'function') await refreshFinancials();
      window.setTimeout(() => setCelebrate(false), 2600);
    } catch (err) {
      toast({ variant: 'destructive', title: t('phase6.serendipity.error', 'No se pudo canjear el boleto'), description: err?.message || String(err) });
    } finally {
      setBuying(false);
    }
  };

  const monthCap = pioneer ? CAP_MONTH : null;
  const usedPct = monthCap ? Math.min(100, (tickets.length / monthCap) * 100) : 0;

  const gateReason = useMemo(() => {
    if (!gate.ok) return gate.reason;
    return null;
  }, [gate]);

  return (
    <div className="space-y-8 pb-10 max-w-3xl mx-auto">
      <SectionIntro id="serendipity" />
      <div className="text-center">
        <Badge className="bg-gradient-to-r from-amber-500/20 to-rose-500/20 text-amber-700 dark:text-amber-300 border-amber-400/30 mb-4 font-black text-xs tracking-[0.2em] uppercase px-4 py-1.5">
          {t('phase6.serendipity.badge', 'Fase 6 · Lotería Serendipity')}
        </Badge>
        <h1 className="text-3xl md:text-5xl font-extrabold tracking-tight mb-3 text-[#1A1612] dark:text-[#F4F1EA] flex items-center justify-center gap-2">
          <Sparkles size={30} className="text-amber-500" /> {t('phase6.serendipity.title', 'Lotería Serendipity')}
        </h1>
        <p className="text-muted-foreground max-w-xl mx-auto">
          {t('phase6.serendipity.subtitle', 'Canjea boletos a {{price}} P. Regla Boden-First: primero suelo (≥ {{dm2}} dm² consolidados + verificación §15b GenG).', { price: TICKET_P, dm2: MIN_DM2 })}
        </p>
      </div>

      {/* Estado de la regla Boden-First */}
      <section className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-3">
        <div className="flex items-center justify-between text-sm">
          <span className="inline-flex items-center gap-1.5 font-bold"><ShieldCheck size={14} className="text-[#2E4F3E] dark:text-[#A3C9A8]" /> {t('phase6.serendipity.verified', 'Verificación §15b GenG')}</span>
          <Badge className={stage === 'VERIFIED_MEMBER_15GENG' ? 'bg-[#2E4F3E] text-[#F4F1EA] border-0' : 'bg-amber-600/90 text-white border-0'}>
            {stage === 'VERIFIED_MEMBER_15GENG' ? t('common.yes', 'sí') : t('common.no', 'no')}
          </Badge>
        </div>
        <div className="flex items-center justify-between text-sm">
          <span className="inline-flex items-center gap-1.5 font-bold"><Sprout size={14} className="text-[#2E4F3E] dark:text-[#A3C9A8]" /> {t('phase6.serendipity.boden', 'Suelo consolidado (Boden-First ≥ {{n}} dm²)', { n: MIN_DM2 })}</span>
          <span className={cn('font-black tabular-nums', dm2 >= MIN_DM2 ? 'text-[#2E4F3E] dark:text-[#A3C9A8]' : 'text-amber-600 dark:text-amber-400')}>
            {dm2} dm²
          </span>
        </div>
        {pioneer && (
          <div>
            <div className="flex items-center justify-between text-[11px] font-bold text-muted-foreground mb-1">
              <span className="inline-flex items-center gap-1"><Info size={11} /> {t('phase6.serendipity.month_cap', 'Corredor Pionero: máx. {{cap}} boletos/mes', { cap: CAP_MONTH })}</span>
              <span className="tabular-nums">{tickets.length}/{monthCap}</span>
            </div>
            <Progress value={usedPct} className="h-2" indicatorClassName="bg-gradient-to-r from-[#8a5a0b] via-[#cf9c2a] to-[#fef1a7]" />
          </div>
        )}
      </section>

      {/* Acción de canje */}
      <div className="relative rounded-2xl border border-[#cf9c2a]/40 bg-gradient-to-br from-amber-50 to-transparent dark:from-amber-950/30 dark:to-transparent p-6 text-center shadow-sm overflow-hidden">
        <AnimatePresence>
          {celebrate && (
            <motion.div
              initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}
              transition={shouldReduceMotion ? { duration: 0.1 } : { type: 'spring', stiffness: 260, damping: 16 }}
              className="absolute inset-0 z-10 flex items-center justify-center bg-[#1A1612]/90 text-[#fef1a7] font-black text-2xl gap-2"
            >
              <Ticket size={26} /> {t('phase6.serendipity.celebrate', '¡Boleto dentro!')}
            </motion.div>
          )}
        </AnimatePresence>
        <p className="text-[10px] font-black uppercase tracking-[0.25em] text-amber-600 dark:text-amber-400 mb-2">{t('phase6.serendipity.price_overline', 'Precio por boleto')}</p>
        <p className="text-5xl font-black text-[#1A1612] dark:text-[#F4F1EA] tabular-nums mb-1">{TICKET_P} P</p>
        <p className="text-xs text-muted-foreground mb-5">{t('phase6.serendipity.price_hint', 'Se descuentan vía LIFO de tu Cesta Verde · saldo actual: {{balance}} P', { balance: formatNumber(balance) })}</p>

        <Button
          onClick={handleBuy}
          disabled={!gate.ok || buying || (Number(balance) || 0) < TICKET_P}
          className="font-black bg-gradient-gold text-[#1A1612] hover:brightness-110 disabled:opacity-50"
        >
          {buying ? <Loader2 size={15} className="mr-1.5 animate-spin" /> : <Ticket size={15} className="mr-1.5" />}
          {t('phase6.serendipity.buy_cta', 'Canjear boleto · {{price}} P', { price: TICKET_P })}
        </Button>

        {gateReason && (
          <p className="mt-3 inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-600 dark:text-amber-400 rounded-lg border border-amber-500/30 bg-amber-50 dark:bg-amber-950/30 px-3 py-1.5">
            <Lock size={11} />
            {gateReason === 'VERIFIED_MEMBER_15GENG_REQUIRED' && t('phase6.serendipity.reason.verified', 'Verificación §15b GenG requerida')}
            {gateReason.startsWith('BODEN_FIRST') && t('phase6.serendipity.reason.boden', 'Regla Boden-First: consolida primero ≥ {{n}} dm² de suelo', { n: MIN_DM2 })}
            {gateReason.startsWith('MAX_') && t('phase6.serendipity.reason.cap', 'Tope alcanzado: máx. {{cap}} boletos/mes dentro del Corredor Pionero', { cap: CAP_MONTH })}
          </p>
        )}
      </div>

      {/* Mis boletos del mes */}
      {tickets.length > 0 && (
        <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
          <h2 className="text-sm font-extrabold text-[#1A1612] dark:text-[#F4F1EA] mb-2">{t('phase6.serendipity.my_tickets', 'Mis boletos este mes ({{n}})', { n: tickets.length })}</h2>
          <ul className="text-xs text-muted-foreground space-y-1">
            {tickets.map((tk) => (
              <li key={tk.id} className="flex justify-between tabular-nums">
                <span>{tk.month}</span><span>{formatNumber(tk.points_spent)} P · {new Date(tk.created_at).toLocaleString()}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};

export default SerendipitySection;
