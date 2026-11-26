import React, { useEffect, useMemo, useState } from 'react';
import SectionIntro from '@/components/sections/SectionIntro';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { Check, Crown, Shield, Zap, Leaf, Sparkles, ChevronRight, Star, Lock, Scale, PauseCircle, AlertTriangle, Loader2, CreditCard, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useFinancial } from '@/contexts/FinancialContext';
import { useToast } from '@/components/ui/use-toast';
import LegalGateModal from '@/components/modals/LegalGateModal';
import {
  cancelSubscriptionWithBrake, fetchActiveSubscription,
} from '@/services/phase6Service';
import { createStripeCheckout } from '@/services/phase8Service';
import {
  SUBSCRIPTION_PLANS, planEfficiency, kuendigungsbremse, needsLegalGate, formatEur,
} from '@/utils/phase6WalletTruequeGovernance';
import {
  buildCheckoutPayload, parseCheckoutResult, planM2,
} from '@/utils/phase8StripeWallet';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { getPlans, cancelKeepPct, maturityDays } from '@/utils/phase95SystemConfig';
import { cn, formatNumber } from '@/lib/utils';

const PLAN_META = {
  explorador: { icon: Leaf, color: 'from-emerald-500 to-teal-400', bg: 'bg-emerald-950/40', border: 'border-emerald-400/20', text: 'text-emerald-300' },
  guardian: { icon: Shield, color: 'from-blue-500 to-indigo-400', bg: 'bg-blue-950/40', border: 'border-blue-400/20', text: 'text-blue-300', featured: true },
  campeon: { icon: Zap, color: 'from-violet-500 to-fuchsia-400', bg: 'bg-violet-950/40', border: 'border-violet-400/20', text: 'text-violet-300' },
  paladin: { icon: Crown, color: 'from-amber-400 to-rose-400', bg: 'bg-amber-950/40', border: 'border-amber-400/20', text: 'text-amber-300' },
};

const EASE_EXIT = [0.4, 0, 1, 1];

const SubscriptionSection = () => {
  const { t } = useTranslation();
  const { user, profile } = useAuth();
  const { toast } = useToast();
  const { membershipStage, immatureBalance, refreshFinancials } = useFinancial();
  const shouldReduceMotion = useReducedMotion();
  // Fase 9.5 — planes y freno de cancelación en vivo desde subscription_plans + system_rules_config
  const { config } = useSystemConfig();
  const keepPct = cancelKeepPct(config);
  const matDays = maturityDays(config);

  const [activeSub, setActiveSub] = useState(null);
  const [legalOpen, setLegalOpen] = useState(false);
  const [pendingPlan, setPendingPlan] = useState(null);
  const [activating, setActivating] = useState(null);
  const [brakeOpen, setBrakeOpen] = useState(false);
  const [brakeResult, setBrakeResult] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const [stripeGuideOpen, setStripeGuideOpen] = useState(false);
  const [stripeGuide, setStripeGuide] = useState([]);

  const stage = membershipStage || profile?.membership_stage || 'SEEDLING_PROSPECT';

  useEffect(() => {
    if (!user?.id) return;
    fetchActiveSubscription(user.id).then(setActiveSub).catch(() => setActiveSub(null));
  }, [user?.id]);

  // Fase 8 — confirmación post-checkout (?checkout=success|cancel)
  useEffect(() => {
    const result = parseCheckoutResult(window.location.search);
    if (!result) return;
    window.history.replaceState({}, '', window.location.pathname);
    if (result === 'success') {
      toast({
        title: t('phase8.checkout_success_title', 'Pago confirmado por Stripe'),
        description: t('phase8.checkout_success_desc', 'El webhook verificó el pago: plan activado, m² dispersados y cashflow 90/10 ejecutado con el neto real.'),
        className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
      });
      if (user?.id) fetchActiveSubscription(user.id).then(setActiveSub).catch(() => {});
      if (typeof refreshFinancials === 'function') void refreshFinancials();
    } else {
      toast({
        title: t('phase8.checkout_cancel_title', 'Checkout cancelado'),
        description: t('phase8.checkout_cancel_desc', 'No se realizó ningún cobro. Puedes reintentar cuando quieras.'),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const plans = useMemo(() => {
    // Planes desde BD (subscription_plans); fallback solo si aún no cargó la config
    const live = getPlans(config);
    const list = live.length ? live : SUBSCRIPTION_PLANS;
    return list.map((p) => ({ ...p, ...PLAN_META[p.id], eff: planEfficiency(p, config) }));
  }, [config]);

  const handleSelectPlan = (plan) => {
    // Compuerta legal: sin verificación §§15/15b GenG no hay suscripción de pago
    if (needsLegalGate(stage)) {
      setPendingPlan(plan);
      setLegalOpen(true);
      return;
    }
    void doActivate(plan);
  };

  // Fase 8 — el pago real va por Stripe Checkout; el webhook verificado activa el plan
  const doActivate = async (plan) => {
    if (activating) return;
    setActivating(plan.id);
    try {
      const payload = buildCheckoutPayload({
        mode: 'subscription',
        plan: plan.plan,
        amountEur: plan.priceMonthly,
        successUrl: `${window.location.origin}/dashboard/subscription?checkout=success`,
        cancelUrl: `${window.location.origin}/dashboard/subscription?checkout=cancel`,
        userId: user?.id || 'anon',
        cfg: config,
      });
      const res = await createStripeCheckout(payload);
      if (res?.configured === false || res?.checkoutAvailable === false) {
        // Stripe aún no configurado en el entorno: guía clara, sin pagos falsos
        setStripeGuide(Array.isArray(res?.guide) ? res.guide : []);
        setStripeGuideOpen(true);
        return;
      }
      if (res?.url) {
        window.location.href = res.url; // redirección a Stripe Checkout
        return;
      }
      throw new Error('CHECKOUT_URL_MISSING');
    } catch (err) {
      toast({ variant: 'destructive', title: t('phase6.subs.activate_error', 'No se pudo activar'), description: err?.message || String(err) });
    } finally {
      setActivating(null);
    }
  };

  const handleLegalVerified = async () => {
    setLegalOpen(false);
    if (typeof refreshFinancials === 'function') await refreshFinancials();
    if (pendingPlan) {
      const p = pendingPlan;
      setPendingPlan(null);
      await doActivate(p);
    }
  };

  const handleCancel = async () => {
    if (cancelling) return;
    setCancelling(true);
    try {
      const res = await cancelSubscriptionWithBrake(activeSub?.id || null);
      setBrakeResult(res);
      setActiveSub(null);
      if (typeof refreshFinancials === 'function') await refreshFinancials();
    } catch (err) {
      toast({ variant: 'destructive', title: t('phase6.subs.cancel_error', 'Error al cancelar'), description: err?.message || String(err) });
    } finally {
      setCancelling(false);
    }
  };

  const brake = kuendigungsbremse(immatureBalance, config);

  return (
    <div className="space-y-8 pb-10">
      <SectionIntro id="subscription" />
      {/* Header */}
      <div className="text-center">
        <Badge className="bg-gradient-to-r from-amber-500/20 to-rose-500/20 text-amber-700 dark:text-amber-300 border-amber-400/30 mb-4 font-black text-xs tracking-[0.2em] uppercase px-4 py-1.5">
          {t('phase6.subs.badge', 'Fase 6 · Suscripciones cooperativas oficiales')}
        </Badge>
        <h1 className="text-3xl md:text-5xl font-extrabold tracking-tight mb-3 text-[#1A1612] dark:text-[#F4F1EA]">
          {t('phase6.subs.title', 'Planes cooperativos — calculadora m²/€')}
        </h1>
        <p className="text-muted-foreground max-w-2xl mx-auto">
          {t('phase6.subs.subtitle', 'Cada plan suma suelo real (dm²/m²) y abre grados del micelio. Activa tras completar la verificación §§ 15/15b GenG.')}
        </p>
      </div>

      {/* Suscripción activa + freno */}
      {activeSub && (
        <div className="rounded-2xl border border-[#A3C9A8]/50 bg-[#A3C9A8]/10 p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[#2E4F3E] dark:text-[#A3C9A8]">{t('phase6.subs.current', 'Tu suscripción activa')}</p>
            <p className="text-xl font-black text-[#1A1612] dark:text-[#F4F1EA]">{activeSub.plan_type} · {t('common.active', 'activa')}</p>
          </div>
          <Button
            variant="outline"
            onClick={() => { setBrakeResult(null); setBrakeOpen(true); }}
            className="border-red-400/40 text-red-600 dark:text-red-400 font-black hover:bg-red-500/10"
          >
            <PauseCircle size={15} className="mr-1.5" /> {t('phase6.subs.cancel_cta', 'Cancelar (Kündigungsbremse)')}
          </Button>
        </div>
      )}

      {/* Plans Grid + calculadora m²/€ */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 items-start auto-rows-min">
        {plans.map((plan, idx) => {
          const isCurrent = activeSub?.plan_type === plan.plan;
          return (
            <motion.div
              key={plan.id}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={shouldReduceMotion ? { duration: 0.1 } : { duration: 0.4, delay: idx * 0.1 }}
            >
              <Card className={cn(
                'relative overflow-hidden h-full flex flex-col bg-card backdrop-blur-sm transition-all hover:-translate-y-1',
                plan.featured ? 'border-amber-400/40 shadow-glow ring-1 ring-amber-400/20' : 'border-border shadow-lg hover:border-[#A3C9A8]/40',
                isCurrent && 'ring-2 ring-[#A3C9A8]'
              )}>
                {plan.featured && (
                  <div className="absolute top-0 right-0 bg-gradient-to-l from-amber-400 to-rose-400 text-[#063127] text-[10px] font-black px-3 py-1 rounded-bl-xl shadow-glow z-10 flex items-center gap-1">
                    <Star className="w-3 h-3" /> {t('phase6.subs.most_popular', 'MÁS POPULAR')}
                  </div>
                )}
                <CardContent className="p-6 md:p-7 flex-1 flex flex-col">
                  <div className={cn('w-12 h-12 rounded-2xl bg-gradient-to-br flex items-center justify-center shadow-glow mb-4', plan.color)}>
                    <plan.icon className="w-6 h-6 text-white" />
                  </div>
                  <h3 className={cn('text-2xl font-black mb-1', plan.text)}>{plan.plan}</h3>
                  <div className="flex items-baseline gap-2 mb-1">
                    <span className="text-3xl font-black text-[#1A1612] dark:text-white tracking-tight">€{plan.priceMonthly.toFixed(2)}</span>
                    <span className="text-sm text-muted-foreground font-medium">/mes</span>
                  </div>

                  {/* Calculadora m²/€ */}
                  <div className="rounded-xl bg-muted/50 border border-border px-3 py-2.5 mb-4">
                    <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground mb-1">{t('phase6.subs.efficiency', 'Eficiencia del plan')}</p>
                    <p className="text-sm font-black text-[#1A1612] dark:text-[#F4F1EA] tabular-nums">
                      +{plan.dm2PerMonth} dm² = {planM2(plan.plan, config) ?? plan.m2PerMonth} m²/mes (directos)
                    </p>
                    <p className="text-sm font-black text-[#2E4F3E] dark:text-[#A3C9A8] tabular-nums">
                      {plan.eff.m2PerEur.toFixed(3)} m²/€
                    </p>
                  </div>

                  <div className="space-y-3 mb-6 flex-1">
                    <div className="flex items-center gap-3 bg-muted/40 rounded-xl px-3 py-2.5 border border-border">
                      <Lock className={cn('w-4 h-4 shrink-0', plan.text)} />
                      <span className="text-sm font-medium text-[#1A1612] dark:text-white">
                        {t('phase6.subs.grades_open', 'Grados 1–{{n}} abiertos', { n: plan.grades })}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 bg-muted/40 rounded-xl px-3 py-2.5 border border-border">
                      <Leaf className="w-4 h-4 text-emerald-600 dark:text-emerald-300 shrink-0" />
                      <span className="text-sm font-medium text-[#1A1612] dark:text-white">
                        {t('phase6.subs.ld_per_period', '{{n}} Land-Dollars {{period}}', { n: plan.ldPerPeriod, period: t(`phase6.subs.period.${plan.ldPeriod}`, plan.ldPeriod) })}
                      </span>
                    </div>
                    <ul className="space-y-2 pt-2">
                      {[
                        t('phase6.subs.feat1', 'Acceso a misiones de los grados desbloqueados'),
                        t('phase6.subs.feat2', 'Puntos inmaduros (Cesta Verde) en maduración'),
                        t('phase6.subs.feat3', 'Precio -20% en pases de grado (Dual-Unlocking)'),
                        t('phase6.subs.feat4', 'Seguimiento de impacto y certificación Land-Dollar'),
                      ].map((feat, i) => (
                        <li key={i} className="flex items-start gap-2 text-sm text-muted-foreground">
                          <Check className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <Button
                    onClick={() => handleSelectPlan(plan)}
                    disabled={isCurrent || activating === plan.id}
                    className={cn(
                      'w-full h-12 font-black rounded-xl text-base shadow-glow transition-all active:scale-[0.98]',
                      plan.featured
                        ? 'bg-gradient-to-r from-amber-400 to-rose-400 text-[#063127] hover:brightness-110'
                        : 'bg-[#2E4F3E] text-[#F4F1EA] hover:bg-[#A3C9A8] hover:text-[#1A1612]',
                      isCurrent && 'opacity-70'
                    )}
                  >
                    {activating === plan.id ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : needsLegalGate(stage) ? <Scale className="w-4 h-4 mr-1" /> : <CreditCard className="w-4 h-4 mr-1" />}
                    {isCurrent
                      ? t('phase6.subs.current_plan', 'Plan activo')
                      : needsLegalGate(stage)
                        ? t('phase6.subs.verify_first', 'Verificar §§15/15b primero')
                        : t('phase8.subs.pay_stripe', 'Pagar con Stripe · {{plan}}', { plan: plan.plan })}
                    {!isCurrent && <ChevronRight className="w-4 h-4 ml-1" />}
                  </Button>
                </CardContent>
              </Card>
            </motion.div>
          );
        })}
      </div>

      {/* Footer info */}
      <div className="max-w-4xl mx-auto text-center">
        <div className="bg-muted/40 border border-border rounded-2xl p-6 backdrop-blur-sm">
          <h3 className="text-lg font-black text-[#1A1612] dark:text-[#F4F1EA] mb-2 flex items-center justify-center gap-2"><Sparkles className="w-5 h-5 text-amber-500" /> {t('phase6.subs.model_title', 'Modelo cooperativo Myzel 3.0')}</h3>
          <p className="text-sm text-muted-foreground leading-relaxed">
            {t('phase6.subs.model_desc', 'Sin barrera de entrada: la Cesta Verde (inmaduros) permite explorar gratis. El pago activa grados y m² reales. Al cancelar, se conservan el 100% de dm²/m², 100% de puntos maduros y 100% de XP; de los inmaduros, el {{keepPct}}% (el resto vuelve al fondo comunitario).', { keepPct })}
          </p>
        </div>
      </div>

      {/* Modal Legal §§15/15b antes de suscripción de pago */}
      <LegalGateModal open={legalOpen} onClose={() => { setLegalOpen(false); setPendingPlan(null); }} onVerified={handleLegalVerified} context="subscription" />

      {/* Kündigungsbremse */}
      <Dialog open={brakeOpen} onOpenChange={setBrakeOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle size={18} className="text-amber-500" /> {t('phase6.subs.brake_title', 'Kündigungsbremse — cancelar suscripción')}
            </DialogTitle>
            <DialogDescription>
              {t('phase6.subs.brake_desc', 'Transparencia total antes de cancelar: esto es exactamente lo que se conserva y lo que vuelve al fondo comunitario.')}
            </DialogDescription>
          </DialogHeader>

          {brakeResult ? (
            <div className="rounded-xl border border-[#A3C9A8]/40 bg-[#A3C9A8]/10 p-4 text-sm space-y-1.5">
              <p className="font-black text-[#2E4F3E] dark:text-[#A3C9A8]">{t('phase6.subs.brake_done', 'Suscripción cancelada. Resumen exacto:')}</p>
              <p>✅ {t('phase6.subs.brake_keep_all', '100% de dm²/m², 100% de puntos maduros (≥ {{maturityDays}} d) y 100% de XP — conservados de por vida.', { maturityDays: matDays })}</p>
              <p>🌱 {t('phase6.subs.brake_keep_half', 'Puntos inmaduros conservados ({{keepPct}}%): {{kept}} P', { kept: formatNumber(brakeResult.unripe_kept), keepPct })}</p>
              <p>♻️ {t('phase6.subs.brake_recycled', 'Puntos inmaduros al fondo comunitario ({{keepPct}}% reciclado): {{rec}} P', { rec: formatNumber(brakeResult.unripe_recycled_to_topf_b), keepPct: 100 - keepPct })}</p>
            </div>
          ) : (
            <div className="space-y-3 text-sm">
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-50 dark:bg-emerald-950/30 p-4">
                <p className="font-black text-emerald-800 dark:text-emerald-300 text-xs uppercase tracking-wider mb-1.5">{t('phase6.subs.brake_kept', 'Se conserva de por vida')}</p>
                <ul className="space-y-1 text-emerald-900 dark:text-emerald-200">
                  <li>✅ 100% de dm² / m² consolidados</li>
                  <li>✅ 100% de puntos maduros (≥ {matDays} días)</li>
                  <li>✅ 100% de XP (pilares A/D/C)</li>
                  <li>🌱 {keepPct}% de los puntos inmaduros actuales: <b className="tabular-nums">{formatNumber(brake.unripeKept)} P</b></li>
                </ul>
              </div>
              <div className="rounded-xl border border-amber-500/30 bg-amber-50 dark:bg-amber-950/30 p-4">
                <p className="font-black text-amber-800 dark:text-amber-300 text-xs uppercase tracking-wider mb-1.5">{t('phase6.subs.brake_lost', 'Vuelve al fondo comunitario')}</p>
                <p className="text-amber-900 dark:text-amber-200">♻️ {100 - keepPct}% de los puntos inmaduros (&lt; {matDays} d): <b className="tabular-nums">{formatNumber(brake.recycledToCommunity)} P</b> (de {formatNumber(brake.unripeTotal)} P inmaduros)</p>
              </div>
            </div>
          )}

          <DialogFooter className="flex-col-reverse sm:flex-row gap-2">
            {!brakeResult && (
              <Button variant="outline" onClick={() => setBrakeOpen(false)}>{t('phase6.subs.brake_keep_sub', 'Mantener suscripción')}</Button>
            )}
            {brakeResult ? (
              <Button onClick={() => setBrakeOpen(false)} className="bg-[#2E4F3E] text-[#F4F1EA] font-black">{t('common.close', 'Cerrar')}</Button>
            ) : (
              <Button onClick={handleCancel} disabled={cancelling} className="bg-red-600 hover:bg-red-700 text-white font-black">
                {cancelling ? <Loader2 size={15} className="mr-1.5 animate-spin" /> : <PauseCircle size={15} className="mr-1.5" />}
                {t('phase6.subs.brake_confirm', 'Confirmar cancelación (freno aplicado)')}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Fase 8 — Guía de configuración de Stripe cuando aún no hay claves */}
      <Dialog open={stripeGuideOpen} onOpenChange={setStripeGuideOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Wallet size={18} className="text-[#635BFF]" /> {t('phase8.stripe_guide_title', 'Pasarela Stripe aún no configurada en este entorno')}
            </DialogTitle>
            <DialogDescription>
              {t('phase8.stripe_guide_desc', 'Por seguridad, ningún plan de pago se activa sin un webhook verificado de Stripe. Configura las claves y el pago será real e idempotente (80 % neto).')}
            </DialogDescription>
          </DialogHeader>
          <ol className="space-y-2 text-sm text-muted-foreground list-decimal list-inside">
            {(stripeGuide.length ? stripeGuide : [
              'Añade STRIPE_SECRET_KEY en los secretos de las Edge Functions de Supabase.',
              'Añade STRIPE_WEBHOOK_SECRET y registra el endpoint stripe-webhook.',
              'Vuelve a pulsar «Pagar con Stripe».',
            ]).map((step, i) => <li key={i}>{step}</li>)}
          </ol>
          <DialogFooter>
            <Button onClick={() => setStripeGuideOpen(false)} className="bg-[#2E4F3E] text-[#F4F1EA] font-black">{t('common.close', 'Cerrar')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default SubscriptionSection;
