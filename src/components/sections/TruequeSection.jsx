import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { ShoppingBag, Coins, Gift, TreePine, Award, Leaf, Lock, Loader2, HelpingHand, ShieldCheck, Sparkles, Package, CreditCard } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { supabase } from '@/lib/customSupabaseClient';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useFinancial } from '@/contexts/FinancialContext';
import { useToast } from '@/components/ui/use-toast';
import { formatNumber, cn } from '@/lib/utils';
import {
  fetchTruequeProducts, purchaseTruequeItem, donateToSponsorPool, fetchMyPurchases,
} from '@/services/phase6Service';
import SectionIntro from '@/components/sections/SectionIntro';

// Fallback botánico elegante si la imagen del producto falla o no existe
const BOTANICAL_FALLBACK = '/images/trueque/selva.webp';
import { createStripeCheckout } from '@/services/phase8Service';
import {
  canBuyTrueque, truequeCost, ldPointsPerBill, donationRequiresLevel, donationPointsValid,
  DONATION_POINTS_MIN, WAX_SEAL_TIERS, formatEur,
} from '@/utils/phase6WalletTruequeGovernance';
import { buildCheckoutPayload, parseCheckoutResult } from '@/utils/phase8StripeWallet';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { uiFeatureFlags, ruleNum } from '@/utils/phase95SystemConfig';

const CATEGORY_META = {
  amazonas: { icon: TreePine, labelKey: 'phase6.trueque.cat.amazonas' },
  merch: { icon: Award, labelKey: 'phase6.trueque.cat.merch' },
  land_dollar: { icon: Coins, labelKey: 'phase6.trueque.cat.land_dollar' },
  seguridad: { icon: ShieldCheck, labelKey: 'phase6.trueque.cat.physical' },
  all: { icon: Gift, labelKey: 'phase6.trueque.cat.all' },
};

const KIND_LABEL = {
  AMAZON: 'phase6.trueque.kind.amazon',
  LD_PHYSICAL: 'phase6.trueque.kind.ld_physical',
  LD_WAX: 'phase6.trueque.kind.ld_wax',
  PHYSICAL: 'phase6.trueque.kind.physical',
};

const TruequeSection = () => {
  const { t } = useTranslation();
  const { user, profile } = useAuth();
  const { toast } = useToast();
  const { membershipStage, prepaidLdCredits, pillarLevels, balance, matureBalance, refreshFinancials } = useFinancial();
  // Fase 10: envío físico con candado «Próximamente» (trueque_physical_shipping)
  const { config } = useSystemConfig();
  const flags = uiFeatureFlags(config);
  const physicalShippingEnabled = flags.trueque_physical_shipping === true;

  const [products, setProducts] = useState([]);
  const [purchases, setPurchases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [buying, setBuying] = useState(null);
  const [category, setCategory] = useState('all');
  const [donating, setDonating] = useState(false);
  const [donationMode, setDonationMode] = useState('points'); // 'points' | 'eur'
  const [checkoutBusy, setCheckoutBusy] = useState(null); // product id o 'donate'
  // C7 — saldo maduro gastable en el trueque (solo puntos maduros, nunca en maduración)
  const [walletSum, setWalletSum] = useState(null);

  const stage = membershipStage || profile?.membership_stage || 'SEEDLING_PROSPECT';
  const waxTier = profile?.wax_seal_privilege_tier || 'NONE';
  const levelC = Number(pillarLevels?.C) || 1;
  // C7 — bono cooperativo global leído en vivo de system_rules_config (realtime vía SystemConfigContext)
  const globalBonusPct = Number(ruleNum(config, 'fgo_product_bonus_pct', 0)) || 0;
  const maturedSpendableP = walletSum?.ok
    ? (Number(walletSum.matured_stage_a_p) || 0) + (Number(walletSum.matured_stage_b_p) || 0)
    : (Number(matureBalance) || 0);

  const load = useCallback(async () => {
    if (!user?.id) return;
    setLoading(true);
    try {
      const [prods, myPurchases, walletRes] = await Promise.all([
        fetchTruequeProducts().catch(() => []),
        fetchMyPurchases(user.id).catch(() => []),
        // prelaunch-hotfix: PostgrestBuilder es thenable SIN .catch → Promise.resolve
        Promise.resolve(supabase.rpc('get_p_wallet_summary')).catch(() => ({ data: null })),
      ]);
      setProducts(prods);
      setPurchases(myPurchases);
      setWalletSum(walletRes?.data?.ok ? walletRes.data : null);
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => { load(); }, [load]);

  // C4 — sincronización inmediata con /admin: realtime sobre exchange_products + recarga al enfocar
  useEffect(() => {
    if (!user?.id) return undefined;
    const ch = supabase
      .channel('c4_trueque_products')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'exchange_products' }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'user_purchases', filter: `user_id=eq.${user.id}` }, () => load())
      // C7 — bono global (system_rules_config) y lotes maduros llegan en vivo
      .on('postgres_changes', { event: '*', schema: 'public', table: 'system_rules_config' }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'p_lots', filter: `user_id=eq.${user.id}` }, () => load())
      .subscribe();
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => {
      supabase.removeChannel(ch);
      window.removeEventListener('focus', onFocus);
    };
  }, [user?.id, load]);

  // Fase 8 — confirmación post-checkout (?checkout=success|cancel)
  useEffect(() => {
    const result = parseCheckoutResult(window.location.search);
    if (!result) return;
    window.history.replaceState({}, '', window.location.pathname);
    if (result === 'success') {
      toast({
        title: t('phase8.checkout_success_title', 'Pago confirmado por Stripe'),
        description: t('phase8.trueque_success_desc', 'El pago quedó liquidado y tus puntos se descontaron de tu saldo disponible.'),
        className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
      });
      void load();
      if (typeof refreshFinancials === 'function') void refreshFinancials();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fase 8 — pago EUR vía Stripe Checkout (webhook verificado liquida el pedido)
  const startStripeCheckout = async ({ mode, productId = null, quantity = 1, amountEur, busyKey }) => {
    if (checkoutBusy) return;
    setCheckoutBusy(busyKey);
    try {
      const payload = buildCheckoutPayload({
        mode,
        productId,
        quantity,
        amountEur,
        successUrl: `${window.location.origin}/dashboard/trueque?checkout=success`,
        cancelUrl: `${window.location.origin}/dashboard/trueque?checkout=cancel`,
        userId: user?.id || 'anon',
      });
      const res = await createStripeCheckout(payload);
      if (res?.configured === false || res?.checkoutAvailable === false) {
        toast({
          title: t('phase8.stripe_not_configured', 'Pasarela Stripe aún no configurada'),
          description: t('phase8.stripe_not_configured_desc', 'Configura STRIPE_SECRET_KEY y STRIPE_WEBHOOK_SECRET en las Edge Functions de Supabase para habilitar cobros reales.'),
        });
        return;
      }
      if (res?.url) { window.location.href = res.url; return; }
      throw new Error('CHECKOUT_URL_MISSING');
    } catch (err) {
      toast({ variant: 'destructive', title: t('phase6.trueque.buy_error', 'Error en el trueque'), description: err?.message || String(err) });
    } finally {
      setCheckoutBusy(null);
    }
  };

  // Producto con tasa EUR → el pago EUR va por Stripe (trueque_eur)
  const handleBuyStripe = (product) => {
    const gate = canBuyTrueque({ product, membershipStage: stage, waxSealTier: waxTier });
    if (!gate.ok) {
      toast({ variant: 'destructive', title: t('phase6.trueque.buy_blocked', 'Compra bloqueada'), description: t(`phase6.trueque.reason.${gate.reason}`, gate.reason) });
      return;
    }
    void startStripeCheckout({
      mode: 'trueque_eur', productId: product.id, quantity: 1,
      amountEur: Number(product.eur_fee) || 0, busyKey: product.id,
    });
  };

  const handleBuy = async (product) => {
    if (buying) return;
    const gate = canBuyTrueque({ product, membershipStage: stage, waxSealTier: waxTier });
    if (!gate.ok) {
      toast({ variant: 'destructive', title: t('phase6.trueque.buy_blocked', 'Compra bloqueada'), description: t(`phase6.trueque.reason.${gate.reason}`, gate.reason) });
      return;
    }
    setBuying(product.id);
    try {
      const res = await purchaseTruequeItem(product.id, 1);
      toast({
        title: t('phase6.trueque.buy_ok_title', '¡Trueque completado!'),
        description: t('phase6.trueque.buy_ok_desc', '{{points}} P gastados de tu saldo{{bills}}. {{eur}} de tasa de envío/producto van al micelio.', {
          points: res?.points_spent, bills: res?.ld_bills_credited ? ` · +${res.ld_bills_credited} Land-Dollars prepagados` : '', eur: formatEur(res?.eur_fee_charged || 0),
        }),
        className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
      });
      await load();
      if (typeof refreshFinancials === 'function') await refreshFinancials();
    } catch (err) {
      toast({ variant: 'destructive', title: t('phase6.trueque.buy_error', 'Error en el trueque'), description: err?.message || String(err) });
    } finally {
      setBuying(null);
    }
  };

  const handleDonate = async () => {
    if (donating) return;
    if (donationMode === 'points' && !donationPointsValid(DONATION_POINTS_MIN)) return;
    if (donationMode === 'points' && !donationRequiresLevel(levelC)) {
      toast({ variant: 'destructive', title: t('phase6.trueque.donate_blocked', 'Nivel insuficiente'), description: t('phase6.trueque.donate_need_c2', 'La aportación en puntos exige Nivel Community ≥ 2.') });
      return;
    }
    // Fase 8 — modo EUR: cobro real vía Stripe (sponsor_pool_eur 50/50)
    if (donationMode === 'eur') {
      setDonating(true);
      try {
        await startStripeCheckout({ mode: 'sponsor_pool_eur', amountEur: 10, busyKey: 'donate' });
      } finally {
        setDonating(false);
      }
      return;
    }
    setDonating(true);
    try {
      const res = await donateToSponsorPool({ pointsAmount: DONATION_POINTS_MIN });
      toast({
        title: t('phase6.trueque.donate_ok_title', '¡Aportación al Fondo Comunitario de Padrinos!'),
        description: t('phase6.trueque.donate_ok_points', '{{dm2}} dm² al fondo comunitario + 25 XP Comunidad.', { dm2: res?.dm2_to_pool }),
        className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
      });
      if (typeof refreshFinancials === 'function') await refreshFinancials();
    } catch (err) {
      toast({ variant: 'destructive', title: t('phase6.trueque.donate_error', 'Error en la donación'), description: err?.message || String(err) });
    } finally {
      setDonating(false);
    }
  };

  const categories = useMemo(() => {
    const cats = new Set(products.map((p) => p.category).filter(Boolean));
    return ['all', ...cats];
  }, [products]);

  const visible = useMemo(
    () => products.filter((p) => category === 'all' || p.category === category),
    [products, category]
  );

  return (
    <div className="space-y-8 pb-10">
      <SectionIntro id="trueque" />
      <div className="text-center">
        <Badge className="bg-gradient-to-r from-amber-500/20 to-rose-500/20 text-amber-700 dark:text-amber-300 border-amber-400/30 mb-4 font-black text-xs tracking-[0.2em] uppercase px-4 py-1.5">
          {t('phase6.trueque.badge', 'Fase 6 · Espacio Trueque')}
        </Badge>
        <h1 className="text-3xl md:text-5xl font-extrabold tracking-tight mb-3 text-[#1A1612] dark:text-[#F4F1EA]">
          {t('phase6.trueque.title', 'Trueque — chakras amazónicas, Land-Dollars físicos y Fondo de Padrinos')}
        </h1>
        <p className="text-muted-foreground max-w-2xl mx-auto">
          {t('phase6.trueque.subtitle', 'Compra con tus puntos (Cesta Verde). Pull de Land-Dollars: {{per_bill}} P por billete + tasa EUR. Tu saldo prepagado: {{credits}} LD.', { per_bill: ldPointsPerBill, credits: prepaidLdCredits ?? 0 })}
        </p>
      </div>

      {/* Categorías */}
      <div className="flex flex-wrap justify-center gap-2" role="group" aria-label={t('phase6.trueque.cats_aria', 'Categorías del trueque')}>
        {categories.map((c) => {
          const meta = CATEGORY_META[c] || CATEGORY_META.all;
          const Icon = meta.icon;
          return (
            <button
              key={c}
              type="button"
              onClick={() => setCategory(c)}
              aria-pressed={category === c}
              className={cn(
                'inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-black border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A3C9A8]',
                category === c ? 'bg-[#2E4F3E] text-[#F4F1EA] border-[#2E4F3E]' : 'bg-card text-muted-foreground border-border hover:border-[#A3C9A8]/50'
              )}
            >
              <Icon size={13} /> <span>{t(meta.labelKey, c)}</span>
            </button>
          );
        })}
      </div>

      {/* Catálogo — C6: keys estables y distintos en carga vs. lista para evitar
          removeChild sobre nodos de texto adyacentes a renderizados condicionales */}
      {loading ? (
        <div key="trueque-loading" className="flex justify-center py-16 text-muted-foreground">
          <span className="inline-flex items-center gap-2">
            <Loader2 className="animate-spin" />
            <span>{t('common.loading', 'Cargando…')}</span>
          </span>
        </div>
      ) : (
        <div key="trueque-catalog" className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {visible.map((p) => {
            const gate = canBuyTrueque({ product: p, membershipStage: stage, waxSealTier: waxTier });
            const cost = truequeCost(p, 1);
            // C7 — bono cooperativo en vivo: por producto (bonus_pct) o global (fgo_product_bonus_pct)
            const bonusPct = p.bonus_pct != null ? Number(p.bonus_pct) : globalBonusPct;
            const finalPoints = Math.max(0, Math.round((Number(p.price_points) || 0) * (100 - (Number.isFinite(bonusPct) ? bonusPct : 0)) / 100));
            // C7 — el canje consume SOLO puntos maduros (nunca en maduración)
            const insufficientMatured = maturedSpendableP < finalPoints;
            // Fase 10: artículos con envío físico → candado «Próximamente» si la flag está en false
            const comingSoonPhysical = !physicalShippingEnabled && (p.kind === 'PHYSICAL');
            return (
              <motion.div key={p.id} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}>
                <Card className={cn('h-full flex flex-col overflow-hidden bg-card transition-shadow hover:shadow-[0_20px_50px_-20px_rgba(46,79,62,0.45)]', p.wax_seal ? 'border-[#cf9c2a]/50 shadow-glow' : 'border-border')}>
                  {/* Imagen del producto (2.5D) con fallback botánico */}
                  <div className="relative h-40 w-full overflow-hidden bg-gradient-to-br from-[#2E4F3E]/25 to-[#A3C9A8]/15">
                    <img
                      src={p.image_url || BOTANICAL_FALLBACK}
                      alt={p.name}
                      loading="lazy"
                      onError={(e) => { if (e.currentTarget.src !== window.location.origin + BOTANICAL_FALLBACK && !e.currentTarget.src.endsWith(BOTANICAL_FALLBACK)) e.currentTarget.src = BOTANICAL_FALLBACK; }}
                      className="h-full w-full object-cover transition-transform duration-500 hover:scale-105"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-transparent pointer-events-none" />
                    {p.category && CATEGORY_META[p.category] && (
                      <span className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-black/45 px-2.5 py-1 text-[9px] font-black uppercase tracking-[0.15em] text-[#F4F1EA] backdrop-blur">
                        {(() => { const Icon = CATEGORY_META[p.category].icon; return <Icon size={10} />; })()}
                        <span>{t(CATEGORY_META[p.category].labelKey, p.category)}</span>
                      </span>
                    )}
                  </div>
                  <CardContent className="p-5 flex-1 flex flex-col">
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <h3 className="font-black text-[#1A1612] dark:text-[#F4F1EA] leading-snug">{p.name}</h3>
                      {p.wax_seal && (
                        <Badge className="bg-gradient-gold text-[#1A1612] border-0 text-[9px] font-black shrink-0">
                          <Sparkles size={10} className="mr-0.5" /> <span>Wachssiegel</span>
                        </Badge>
                      )}
                      {comingSoonPhysical && (
                        <Badge className="bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/40 text-[9px] font-black shrink-0">
                          <Lock size={10} className="mr-0.5" /> <span>{t('phase6.trueque.coming_soon', 'Próximamente')}</span>
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed mb-3 flex-1">{p.description}</p>

                    <div className="space-y-1 text-[11px] mb-3">
                      <p className="flex justify-between"><span className="text-muted-foreground">{t('phase6.trueque.kind_label', 'Tipo')}</span><span className="font-bold">{t(KIND_LABEL[p.kind] || KIND_LABEL.AMAZON, p.kind)}</span></p>
                      <p className="flex justify-between items-center gap-2">
                        <span className="text-muted-foreground">{t('phase6.trueque.price_points', 'Precio en puntos')}</span>
                        <span className="font-black tabular-nums inline-flex items-center gap-1.5">
                          {bonusPct > 0 && <span className="line-through text-muted-foreground font-bold">{formatNumber(p.price_points)} P</span>}
                          <span>{formatNumber(finalPoints)} P</span>
                          {bonusPct > 0 && (
                            <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[9px] font-black shrink-0">
                              {t('phase6.trueque.bonus_badge', '−{{pct}} % cooperativo', { pct: Math.round(bonusPct) })}
                            </Badge>
                          )}
                        </span>
                      </p>
                      {cost.eurFee > 0 && (
                        <p className="flex justify-between"><span className="text-muted-foreground">{t('phase6.trueque.eur_fee', 'Tasa EUR (envío/impresión)')}</span><span className="font-bold tabular-nums">{formatEur(cost.eurFee)}</span></p>
                      )}
                      {cost.ldBills > 0 && (
                        <p className="flex justify-between"><span className="text-muted-foreground">{t('phase6.trueque.ld_bills', 'Land-Dollars prepagados')}</span><span className="font-black tabular-nums text-[#2E4F3E] dark:text-[#A3C9A8]">+{cost.ldBills} LD</span></p>
                      )}
                    </div>

                    {/* C7 — transparencia del bono y de la protección de madurez */}
                    <p className="text-[10px] text-muted-foreground mb-1.5">{t('phase6.trueque.matured_note', 'El trueque se paga solo con puntos maduros; los puntos en maduración no se gastan aquí.')}</p>
                    {insufficientMatured && (
                      <p className="mb-2 inline-flex items-center gap-1 text-[10px] font-bold text-amber-600 dark:text-amber-400 rounded-lg border border-amber-500/30 bg-amber-50 dark:bg-amber-950/30 px-2 py-1.5">
                        <Lock size={10} />
                        <span>{t('phase6.trueque.insufficient_matured', 'Saldo maduro insuficiente: tienes {{have}} P maduros y este producto cuesta {{need}} P.', { have: formatNumber(maturedSpendableP), need: formatNumber(finalPoints) })}</span>
                      </p>
                    )}

                    {!gate.ok && (
                      <p className="mb-2 inline-flex items-center gap-1 text-[10px] font-bold text-amber-600 dark:text-amber-400 rounded-lg border border-amber-500/30 bg-amber-50 dark:bg-amber-950/30 px-2 py-1.5">
                        <Lock size={10} />
                        <span>
                          {gate.reason === 'WAX_SEAL_PRIVILEGE_REQUIRED'
                            ? t('phase6.trueque.wax_needed', 'Requiere sello de cera: {{tiers}} (certificación Feld-Pionier). Tu nivel: {{tier}}', { tiers: WAX_SEAL_TIERS.join(' / '), tier: waxTier })
                            : t('phase6.trueque.verified_needed', 'Requiere membresía verificada')}
                        </span>
                      </p>
                    )}

                    {cost.eurFee > 0 ? (
                      // Fase 8 — tasa EUR cobrada por Stripe (el webhook liquida puntos + EUR)
                      <Button
                        onClick={() => handleBuyStripe(p)}
                        disabled={!gate.ok || comingSoonPhysical || checkoutBusy === p.id || insufficientMatured}
                        title={comingSoonPhysical ? t('phase6.trueque.coming_soon_hint', 'El envío físico llega pronto: hoy puedes canjear Land-Dollars digitales y aportar al Fondo Comunitario.') : undefined}
                        className="w-full font-black bg-gradient-to-b from-[#635BFF] to-[#4640c9] text-white hover:brightness-110 disabled:opacity-50"
                      >
                        {checkoutBusy === p.id ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : <CreditCard size={14} className="mr-1.5" />}
                        <span>
                          {comingSoonPhysical
                            ? t('phase6.trueque.coming_soon', 'Próximamente')
                            : t('phase8.trueque.pay_eur_stripe', 'Truequear · {{points}} P + {{eur}} con Stripe', { points: formatNumber(finalPoints), eur: formatEur(cost.eurFee) })}
                        </span>
                      </Button>
                    ) : (
                      <Button
                        onClick={() => handleBuy(p)}
                        disabled={!gate.ok || comingSoonPhysical || buying === p.id || insufficientMatured}
                        title={comingSoonPhysical ? t('phase6.trueque.coming_soon_hint', 'El envío físico llega pronto: hoy puedes canjear Land-Dollars digitales y aportar al Fondo Comunitario.') : undefined}
                        className="w-full font-black bg-gradient-to-b from-[#A3C9A8] to-[#2E4F3E] text-[#1A1612] hover:brightness-110 disabled:opacity-50"
                      >
                        {buying === p.id ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : <ShoppingBag size={14} className="mr-1.5" />}
                        <span>
                          {comingSoonPhysical
                            ? t('phase6.trueque.coming_soon', 'Próximamente')
                            : t('phase6.trueque.buy_cta', 'Truequear · {{points}} P', { points: formatNumber(finalPoints) })}
                        </span>
                      </Button>
                    )}
                  </CardContent>
                </Card>
              </motion.div>
            );
          })}
          {visible.length === 0 && (
            <p className="col-span-full text-center text-sm text-muted-foreground py-10">{t('phase6.trueque.empty', 'No hay productos en esta categoría.')}</p>
          )}
        </div>
      )}

      {/* Tarjeta de Aporte al Fondo Comunitario de Padrinos */}
      <section aria-labelledby="donate-pool" className="rounded-2xl border border-[#cf9c2a]/40 bg-gradient-to-br from-amber-50 to-transparent dark:from-amber-950/30 dark:to-transparent p-5 md:p-6 shadow-sm">
        <div className="flex items-center gap-2 mb-1">
          <HelpingHand size={18} className="text-amber-600 dark:text-amber-400" />
          <h2 id="donate-pool" className="text-xl font-extrabold text-[#1A1612] dark:text-[#F4F1EA]">
            {t('phase6.trueque.donate_title', 'Tarjeta de Aporte al Fondo Comunitario de Padrinos')}
          </h2>
        </div>
        <p className="text-xs text-muted-foreground mb-4 max-w-2xl">
          {t('phase6.trueque.donate_desc', 'Cada aporte financia el siguiente Land-Dollar de un nuevo socio. Elige modo: 10 € en 50/50 (50% al fondo + 50% en puntos al instante, +30 XP Comunidad por dm²) o {{min}} P de tus puntos (requiere Nivel Comunidad ≥ 2, +25 XP C).', { min: DONATION_POINTS_MIN })}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex rounded-xl border border-border overflow-hidden" role="group" aria-label={t('phase6.trueque.donate_mode', 'Modo de donación')}>
            {[
              { id: 'eur', label: t('phase6.trueque.mode_eur', '10 € · 50/50 · Stripe') },
              { id: 'points', label: t('phase6.trueque.mode_points', '100 P · de mis puntos') },
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setDonationMode(m.id)}
                aria-pressed={donationMode === m.id}
                className={cn('px-4 py-2 text-xs font-black transition-colors', donationMode === m.id ? 'bg-[#2E4F3E] text-[#F4F1EA]' : 'bg-card text-muted-foreground hover:bg-muted')}
              >
                {m.label}
              </button>
            ))}
          </div>
          <Button onClick={handleDonate} disabled={donating} className="font-black bg-gradient-gold text-[#1A1612] hover:brightness-110">
            {donating ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : <Package size={14} className="mr-1.5" />}
            <span>{t('phase6.trueque.donate_cta', 'Aportar al fondo de padrinos')}</span>
          </Button>
          {donationMode === 'points' && !donationRequiresLevel(levelC) && (
            <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400 inline-flex items-center gap-1">
              <Lock size={10} /> <span>{t('phase6.trueque.donate_need_c2', 'Nivel Community ≥ 2 requerido (tienes {{n}})', { n: levelC })}</span>
            </span>
          )}
        </div>
      </section>

      {/* Mis compras */}
      {purchases.length > 0 && (
        <section aria-labelledby="my-purchases" className="rounded-2xl border border-border bg-card p-5 shadow-sm">
          <h2 id="my-purchases" className="text-lg font-extrabold text-[#1A1612] dark:text-[#F4F1EA] mb-3">{t('phase6.trueque.my_purchases', 'Mis trueques')}</h2>
          <ul className="divide-y divide-border text-xs">
            {purchases.map((p) => (
              <li key={p.id} className="py-2.5 flex items-center justify-between gap-3">
                <span className="font-semibold">{p.product_id?.slice(0, 8)}…</span>
                <span className="text-muted-foreground tabular-nums">{formatNumber(p.credits_spent)} P × {p.quantity}</span>
                <Badge variant="outline" className="text-[9px]">{p.status}</Badge>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};

export default TruequeSection;
