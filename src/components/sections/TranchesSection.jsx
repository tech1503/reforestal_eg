/**
 * FASE R2-B — Módulo de Participaciones y Tramos (0 % IVA).
 *
 * Reemplaza en sitio a las suscripciones de pago (corte FGO: 0 P por
 * dinero, sin auto-renovación). Todo valor financiero sale en vivo de:
 *   - get_member_share_summary()  → resumen real del socio
 *   - get_active_agio_config()    → Agio vigente y plazos abiertos
 *   - useSystemConfig()           → reglas (dm2_per_m2, eur/dm² nominal)
 *
 * Escrituras (RPCs SECURITY DEFINER, 0 % IVA):
 *   - settle_mandatory_first_share(p_payment_source, p_gobd_payload)
 *   - create_participation_tranche(p_shares_count, p_duration_months, p_declaration_accepted)
 *   - request_tranche_pause(p_tranche_id, p_months)
 *   - prepare_tranche_early_payoff(p_tranche_id)
 * Pagos reales solo vía Edge Function create-stripe-checkout (SEPA Skatbank):
 *   modo 'mandatory_share' | 'tranche_setup_and_first_rate' | 'tranche_early_payoff'
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import SectionIntro from '@/components/sections/SectionIntro';
import { motion, useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import {
  Landmark, ShieldCheck, PauseCircle, Zap, Loader2, Wallet, Users,
  Check, AlertTriangle, ArrowRight, Scale, Coins,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useFinancial } from '@/contexts/FinancialContext';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { useToast } from '@/components/ui/use-toast';
import { supabase } from '@/lib/customSupabaseClient';
import { createStripeCheckout } from '@/services/phase8Service';
import LegalGateModal from '@/components/modals/LegalGateModal';
import { needsLegalGate } from '@/utils/phase6WalletTruequeGovernance';
import { ruleNum, eurPerDm2, dm2PerM2 } from '@/utils/phase95SystemConfig';
import { parseCheckoutResult } from '@/utils/phase8StripeWallet';
import { cn, formatNumber } from '@/lib/utils';

const TRANCHE_STORAGE_KEY = 'fgo_open_tranche_id';
const ALL_MONTHS = [1, 3, 6, 12, 24, 30];

const TranchesSection = () => {
  const { t } = useTranslation();
  const { user, profile } = useAuth();
  const { membershipStage, refreshFinancials } = useFinancial();
  const { config } = useSystemConfig();
  const { toast } = useToast();
  const shouldReduceMotion = useReducedMotion();

  const stage = membershipStage || profile?.membership_stage || '';
  const legalGate = needsLegalGate(stage);
  // Valores en vivo desde la config (sin hardcode): 0,01 €/Anteil nominal y dm²/m²
  const perShareNominal = eurPerDm2(config);
  const dm2m2 = dm2PerM2(config);

  const [summary, setSummary] = useState(null);
  const [agio, setAgio] = useState(null);
  const [loading, setLoading] = useState(true);
  const [openTrancheId, setOpenTrancheId] = useState(() => {
    try { return localStorage.getItem(TRANCHE_STORAGE_KEY) || ''; } catch { return ''; }
  });
  const [shares, setShares] = useState(100);
  const [months, setMonths] = useState(null);
  const [declaration, setDeclaration] = useState(false);
  const [busy, setBusy] = useState('');
  const [legalOpen, setLegalOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [guide, setGuide] = useState([]);
  const [pauseMonths, setPauseMonths] = useState(1);
  const [payoff, setPayoff] = useState(null);

  const load = useCallback(async () => {
    if (!user?.id) return;
    setLoading(true);
    try {
      const [summaryRes, agioRes] = await Promise.all([
        supabase.rpc('get_member_share_summary'),
        supabase.rpc('get_active_agio_config', {}),
      ]);
      if (summaryRes.error) throw summaryRes.error;
      if (agioRes.error) throw agioRes.error;
      setSummary(summaryRes.data || null);
      setAgio(agioRes.data?.ok ? agioRes.data : null);
    } catch (err) {
      console.warn('[tranches] load:', err?.message || err);
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => { load(); }, [load]);

  // C2 — el Agio publicado desde el panel admin se refleja en vivo aquí
  useEffect(() => {
    const ch = supabase
      .channel('tranches_agio_live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'agio_config_history' }, () => load())
      .subscribe();
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => { supabase.removeChannel(ch); window.removeEventListener('focus', onFocus); };
  }, [load]);

  // Preview de liquidación anticipada del tramo abierto (si lo hay)
  useEffect(() => {
    if (!user?.id || !openTrancheId) { setPayoff(null); return; }
    supabase.rpc('prepare_tranche_early_payoff', { p_tranche_id: openTrancheId })
      .then(({ data, error }) => { if (!error) setPayoff(data); })
      .catch(() => {});
  }, [user?.id, openTrancheId]);

  // Resultado post-checkout (?checkout=success|cancel)
  useEffect(() => {
    const result = parseCheckoutResult(window.location.search);
    if (!result) return;
    window.history.replaceState({}, '', window.location.pathname);
    if (result === 'success') {
      toast({ title: t('tranches.toast.paid', 'Pago SEPA confirmado'), description: t('tranches.toast.paid_desc', 'El webhook verificó el cobro: 0 % IVA, sin auto-renovación.') });
      load();
      if (typeof refreshFinancials === 'function') void refreshFinancials();
    } else {
      toast({ title: t('tranches.toast.cancelled', 'Checkout cancelado'), description: t('tranches.toast.cancelled_desc', 'No se realizó ningún cobro.') });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const firstSettled = (Number(summary?.gezeichnete_anteile) || 0) > 0;
  const openMonths = useMemo(() => {
    const arr = Array.isArray(agio?.open_tranche_months) ? agio.open_tranche_months : [];
    return arr.length ? arr : ALL_MONTHS;
  }, [agio?.open_tranche_months]);
  const duration = openMonths.includes(Number(months)) ? Number(months) : openMonths[0];

  const agioPerShare = Number(agio?.agio_per_share_eur) || 0;
  const entryAgio = Number(agio?.entry_agio_eur) || 0;
  const sharesCount = Math.max(1, Math.floor(Number(shares) || 1));
  const nominalTotal = sharesCount * perShareNominal;
  const agioTotal = sharesCount * agioPerShare;
  const total = nominalTotal + agioTotal;
  const perRate = duration > 0 ? total / duration : total;

  const checkoutUrls = useMemo(() => ({
    successUrl: `${window.location.origin}/dashboard/tranches?checkout=success`,
    cancelUrl: `${window.location.origin}/dashboard/tranches?checkout=cancel`,
  }), []);

  const showGuide = (res) => {
    setGuide(Array.isArray(res?.guide) ? res.guide : []);
    setGuideOpen(true);
  };

  // Bloque 2 — 1.er aporte obligatorio: pago propio (Stripe SEPA)
  const handleMandatorySelf = async () => {
    if (busy) return;
    if (legalGate) { setLegalOpen(true); return; }
    setBusy('self');
    try {
      const res = await createStripeCheckout({
        mode: 'mandatory_share',
        successUrl: checkoutUrls.successUrl,
        cancelUrl: checkoutUrls.cancelUrl,
        idempotency_key: `fgo:mandatory_share:${user?.id}:${Date.now()}`,
      });
      if (res?.configured === false || res?.checkoutAvailable === false) { showGuide(res); return; }
      if (res?.url) { window.location.href = res.url; return; }
      throw new Error('CHECKOUT_URL_MISSING');
    } catch (err) {
      toast({ variant: 'destructive', title: t('tranches.toast.error', 'Error'), description: err?.message || String(err) });
    } finally {
      setBusy('');
    }
  };

  // Bloque 2 — 1.er aporte obligatorio: aporte comunitario de bienvenida (Caja de Bienvenida Comunitaria)
  const handleMandatoryWegX = async () => {
    if (busy) return;
    if (legalGate) { setLegalOpen(true); return; }
    setBusy('wegx');
    try {
      const { data, error } = await supabase.rpc('settle_mandatory_first_share', {
        p_payment_source: 'WELCOME_SPONSORSHIP_POOL',
        p_gobd_payload: { via: 'ui_tranches_welcome_pool', vat_eur: 0, points_emitted: 0 },
      });
      if (error) throw error;
      toast({ title: t('tranches.toast.first_done', '1.ª participación liquidada'), description: t('tranches.toast.first_done_desc', 'Primer aporte registrado vía aporte comunitario de bienvenida.') });
      await load();
      if (typeof refreshFinancials === 'function') await refreshFinancials();
    } catch (err) {
      toast({ variant: 'destructive', title: t('tranches.toast.error', 'Error'), description: err?.message || String(err) });
    } finally {
      setBusy('');
    }
  };

  // Bloque 3 — alta de tramo: create_participation_tranche + checkout SEPA (setup + 1.ª cuota)
  const handleCreateTranche = async () => {
    if (busy) return;
    if (legalGate) { setLegalOpen(true); return; }
    if (!firstSettled) {
      toast({ variant: 'destructive', title: t('tranches.config.need_first', 'Liquida primero el 1.er aporte'), description: t('tranches.config.need_first_desc', 'El bloque de arriba debe quedar liquidado antes de abrir un tramo.') });
      return;
    }
    if (!declaration) {
      toast({ variant: 'destructive', title: t('tranches.config.declaration', 'Declaración de suscripción'), description: t('tranches.config.need_first_desc', 'Confirma la casilla antes de continuar.') });
      return;
    }
    setBusy('create');
    try {
      const { data: created, error: cErr } = await supabase.rpc('create_participation_tranche', {
        p_shares_count: sharesCount,
        p_duration_months: duration,
        p_declaration_accepted: true,
      });
      if (cErr) throw cErr;
      const trancheId = created?.tranche_id;
      if (!trancheId) throw new Error('TRANCHE_ID_MISSING');
      try { localStorage.setItem(TRANCHE_STORAGE_KEY, trancheId); } catch { /* sin storage */ }
      setOpenTrancheId(trancheId);

      const res = await createStripeCheckout({
        mode: 'tranche_setup_and_first_rate',
        trancheId,
        successUrl: checkoutUrls.successUrl,
        cancelUrl: checkoutUrls.cancelUrl,
        idempotency_key: `fgo:tranche_setup_and_first_rate:${trancheId}:${Date.now()}`,
      });
      if (res?.configured === false || res?.checkoutAvailable === false) { showGuide(res); return; }
      if (res?.url) { window.location.href = res.url; return; }
      // SetupIntent SEPA creado (mandato off_session): el webhook liquida la 1.ª cuota
      toast({
        title: t('tranches.toast.created', 'Tramo creado'),
        description: t('tranches.toast.created_desc', 'Mandato SEPA registrado; la primera cuota se carga vía SEPA (0 % IVA, 0 % interés).'),
      });
      setDeclaration(false);
      await load();
    } catch (err) {
      toast({ variant: 'destructive', title: t('tranches.toast.error', 'Error'), description: err?.message || String(err) });
    } finally {
      setBusy('');
    }
  };

  // Bloque 3 — pausa self-service del tramo abierto
  const handlePause = async () => {
    if (busy || !openTrancheId) return;
    setBusy('pause');
    try {
      const { data, error } = await supabase.rpc('request_tranche_pause', {
        p_tranche_id: openTrancheId,
        p_months: Number(pauseMonths) || 1,
      });
      if (error) throw error;
      toast({ title: t('tranches.toast.paused', 'Pausa aplicada'), description: t('tranches.toast.paused_desc', 'Cuotas marcadas como omitidas según topes del tramo.') });
      await load();
    } catch (err) {
      toast({ variant: 'destructive', title: t('tranches.toast.error', 'Error'), description: err?.message || String(err) });
    } finally {
      setBusy('');
    }
  };

  // Bloque 3 — liquidación anticipada: preview + pago único SEPA
  const handlePayoff = async () => {
    if (busy || !openTrancheId) return;
    setBusy('payoff');
    try {
      if (!payoff) {
        const { data, error } = await supabase.rpc('prepare_tranche_early_payoff', { p_tranche_id: openTrancheId });
        if (error) throw error;
        setPayoff(data);
      }
      const res = await createStripeCheckout({
        mode: 'tranche_early_payoff',
        trancheId: openTrancheId,
        successUrl: checkoutUrls.successUrl,
        cancelUrl: checkoutUrls.cancelUrl,
        idempotency_key: `fgo:tranche_early_payoff:${openTrancheId}:${Date.now()}`,
      });
      if (res?.configured === false || res?.checkoutAvailable === false) { showGuide(res); return; }
      if (res?.url) { window.location.href = res.url; return; }
      throw new Error('CHECKOUT_URL_MISSING');
    } catch (err) {
      toast({ variant: 'destructive', title: t('tranches.toast.error', 'Error'), description: err?.message || String(err) });
    } finally {
      setBusy('');
    }
  };

  const handleLegalVerified = async () => {
    setLegalOpen(false);
    await load();
    if (typeof refreshFinancials === 'function') await refreshFinancials();
  };

  const fullShares = Number(summary?.rechnerisch_voll_eingezahlte_anteile) || 0;
  const guthaben = Number(summary?.eingezahltes_geschaeftsguthaben_eur) || 0;
  const kontingent = Number(summary?.foerder_bezugskontingent_eur) || 0;
  const signed = Number(summary?.gezeichnete_anteile) || 0;
  const perShareKontingent = ruleNum(config, 'fgo_foerder_kontingent_per_share_eur', 0.05);

  return (
    <div className="space-y-8 pb-10">
      <SectionIntro id="tranches" />

      {/* Header */}
      <div className="text-center">
        <Badge className="bg-gradient-to-r from-emerald-500/20 to-teal-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-400/30 mb-4 font-black text-xs tracking-[0.2em] uppercase px-4 py-1.5">
          {t('tranches.badge', 'FGO · 0 % IVA · sin auto-renovación')}
        </Badge>
        <h1 className="text-3xl md:text-5xl font-extrabold tracking-tight mb-3 text-[#1A1612] dark:text-[#F4F1EA]">
          {t('tranches.title', 'Participaciones cooperativas y Tramos')}
        </h1>
        <p className="text-muted-foreground max-w-2xl mx-auto">
          {t('tranches.subtitle', 'Tus participaciones de 0,01 € (1 dm² nominal) se abonan en tramos a 0 % IVA y 0 % de interés, vía SEPA. Sin suscripciones: tú eliges cuántas participaciones y en qué plazo.')}
        </p>
      </div>

      {loading && (
        <div className="flex justify-center py-6"><Loader2 className="animate-spin w-8 h-8 text-emerald-600" /></div>
      )}

      {/* BLOQUE 1 — Resumen real (get_member_share_summary) */}
      <Card className="border-[#A3C9A8]/50 bg-card">
        <CardContent className="p-6">
          <div className="flex items-center gap-2 mb-4">
            <Landmark className="w-5 h-5 text-emerald-600 dark:text-emerald-300" />
            <h2 className="text-lg font-black text-[#1A1612] dark:text-[#F4F1EA]">{t('tranches.summary.title', 'Tu resumen de participaciones')}</h2>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="rounded-xl bg-muted/50 border border-border p-3">
              <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground mb-1">{t('tranches.summary.signed', 'Participaciones suscritas')}</p>
              <p className="text-2xl font-black tabular-nums text-[#1A1612] dark:text-white">{formatNumber(signed)}</p>
            </div>
            <div className="rounded-xl bg-muted/50 border border-border p-3">
              <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground mb-1">{t('tranches.summary.full', 'Participaciones totales (dm²/m² efectivos)')}</p>
              <p className="text-2xl font-black tabular-nums text-[#1A1612] dark:text-white">{formatNumber(fullShares)} <span className="text-xs font-bold text-muted-foreground">dm² · {(fullShares / dm2m2).toFixed(2)} m²</span></p>
            </div>
            <div className="rounded-xl bg-muted/50 border border-border p-3">
              <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground mb-1">{t('tranches.summary.guthaben', 'Capital social aportado (€)')}</p>
              <p className="text-2xl font-black tabular-nums text-[#1A1612] dark:text-white">€{guthaben.toFixed(2)}</p>
            </div>
            <div className="rounded-xl bg-muted/50 border border-border p-3">
              <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground mb-1">{t('tranches.summary.kontingent', 'Cuota anual de subvención (€)')}</p>
              <p className="text-2xl font-black tabular-nums text-[#2E4F3E] dark:text-[#A3C9A8]">€{kontingent.toFixed(4)} <span className="text-xs font-bold text-muted-foreground">· €{perShareKontingent.toFixed(2)}/Anteil</span></p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* BLOQUE 2 — 1.er aporte obligatorio (pago propio o Caja de Bienvenida Comunitaria) */}
      {!firstSettled && (
        <Card className="border-amber-400/40 bg-amber-500/5">
          <CardContent className="p-6 space-y-4">
            <div className="flex items-start gap-3">
              <Scale className="w-5 h-5 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
              <div>
                <h2 className="text-lg font-black text-[#1A1612] dark:text-[#F4F1EA]">{t('tranches.first.title', '1.er aporte obligatorio (0,01 € + Agio de entrada)')}</h2>
                <p className="text-sm text-muted-foreground">
                  {t('tranches.first.desc', 'Como socio verificado debes liquidar primero una participación de 0,01 € antes de abrir tramos. Puedes pagarla tú (SEPA) o con aporte comunitario de bienvenida.')}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              <Button onClick={handleMandatorySelf} disabled={!!busy} className="bg-[#2E4F3E] text-[#F4F1EA] hover:bg-[#A3C9A8] hover:text-[#1A1612] font-black">
                {busy === 'self' ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Wallet className="w-4 h-4 mr-1.5" />}
                {t('tranches.first.self', 'Pago propio (Stripe SEPA)')} · €{(perShareNominal + entryAgio).toFixed(2)}
              </Button>
              <Button onClick={handleMandatoryWegX} disabled={!!busy} variant="outline" className="border-emerald-500/40 text-emerald-700 dark:text-emerald-300 font-black hover:bg-emerald-500/10">
                {busy === 'wegx' ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Users className="w-4 h-4 mr-1.5" />}
                {t('tranches.first.wegx', 'Aporte comunitario de bienvenida')}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
      {firstSettled && (
        <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4 flex items-center gap-3 text-sm font-bold text-emerald-800 dark:text-emerald-300">
          <Check className="w-5 h-5 shrink-0" />
          {t('tranches.first.done', '1.er aporte obligatorio ya liquidado. Ya puedes configurar un tramo.')}
        </div>
      )}

      {/* BLOQUE 3 — Configurador de tramos */}
      <Card className="border-border bg-card">
        <CardContent className="p-6 space-y-5">
          <div className="flex items-start gap-3">
            <Coins className="w-5 h-5 text-emerald-600 dark:text-emerald-300 mt-0.5 shrink-0" />
            <div>
              <h2 className="text-lg font-black text-[#1A1612] dark:text-[#F4F1EA]">{t('tranches.config.title', 'Configurador de tramos (0 % IVA · 0 % interés)')}</h2>
              <p className="text-sm text-muted-foreground">{t('tranches.config.desc', 'Elige participaciones y plazo. El Agio se fija al crear el tramo según la configuración vigente; las cuotas se redondean a céntimos y la diferencia se ajusta en la última cuota.')}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-[10px] font-black uppercase tracking-wider text-muted-foreground mb-1.5">{t('tranches.config.shares', 'Participaciones (1 = 0,01 € nominal = 1 dm²)')}</label>
              <input
                type="number" min="1" step="1"
                value={shares}
                onChange={(e) => setShares(e.target.value)}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[10px] font-black uppercase tracking-wider text-muted-foreground mb-1.5">{t('tranches.config.duration', 'Plazo del tramo (meses, escalera individual)')}</label>
              <div className="flex flex-wrap gap-2">
                {openMonths.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMonths(m)}
                    className={cn(
                      'px-3 py-1.5 rounded-lg border text-sm font-black transition-colors',
                      months === m
                        ? 'bg-[#2E4F3E] text-[#F4F1EA] border-[#2E4F3E]'
                        : 'bg-background text-foreground border-border hover:border-emerald-400'
                    )}
                  >
                    {m} {t('tranches.months_unit', 'meses')}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Desglose Nominal + Agio garantizado */}
          <div className="rounded-xl bg-muted/50 border border-border p-4 grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            <div>
              <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground mb-0.5">{t('tranches.config.nominal', 'Nominal total')}</p>
              <p className="font-black tabular-nums">€{nominalTotal.toFixed(2)}</p>
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground mb-0.5">{t('tranches.config.agio', 'Agio garantizado (fijado al crear)')}</p>
              <p className="font-black tabular-nums">€{agioTotal.toFixed(6)} <span className="text-[10px] text-muted-foreground">· €{agioPerShare.toFixed(6)}/Anteil</span></p>
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground mb-0.5">{t('tranches.config.total', 'Total tramo (0 % IVA)')}</p>
              <p className="font-black tabular-nums text-[#2E4F3E] dark:text-[#A3C9A8]">€{total.toFixed(2)}</p>
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground mb-0.5">{t('tranches.config.rate', 'Cuota mensual (0 % interés)')}</p>
              <p className="font-black tabular-nums">€{perRate.toFixed(2)} × {duration}</p>
            </div>
          </div>

          {/* C7 — Agio vigente + alcance exacto del descuento activo (leído en vivo de get_active_agio_config) */}
          <div className="rounded-xl border border-border bg-muted/30 p-3 text-[11px] text-muted-foreground flex items-start gap-2">
            <ShieldCheck className="w-3.5 h-3.5 mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-300" />
            <span>
              {t('tranches.config.aktiven_note', 'Agio vigente: €{{agio}} por participación (garantía de precio al crear el tramo). El descuento activo del {{disc}} % aplica solo al convertir tus puntos reservados en participaciones nuevas; los tramos en efectivo pagan el Agio completo.', { agio: agioPerShare.toFixed(6), disc: Number(agio?.aktiven_agio_discount_pct ?? 0).toFixed(2) })}
            </span>
          </div>

          <label className="flex items-start gap-3 rounded-xl border border-border bg-background/60 p-3 cursor-pointer">
            <Checkbox checked={declaration} onCheckedChange={(v) => setDeclaration(v === true)} className="mt-0.5" />
            <span className="text-sm text-foreground">
              <span className="font-black flex items-center gap-1.5"><ShieldCheck className="w-4 h-4 text-emerald-600" />{t('tranches.config.declaration', 'Declaración de suscripción')}</span>
              <span className="text-muted-foreground">{t('tranches.config.declaration_desc', 'Declaro que solicito la suscripción de participaciones de Reforestal eG y acepto que solo puede haber un tramo abierto a la vez. La declaración y la admisión quedan archivadas.')}</span>
            </span>
          </label>

          <Button
            onClick={handleCreateTranche}
            disabled={!!busy || !firstSettled || !!openTrancheId || !declaration}
            className="w-full md:w-auto bg-gradient-to-r from-emerald-600 to-teal-500 text-white font-black h-12 px-6 rounded-xl shadow-glow"
          >
            {busy === 'create' ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Zap className="w-4 h-4 mr-1.5" />}
            {t('tranches.config.submit', 'Crear tramo y registrar mandato SEPA')}
            <ArrowRight className="w-4 h-4 ml-1.5" />
          </Button>
          {!firstSettled && (
            <p className="text-xs font-bold text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4" /> {t('tranches.config.need_first', 'Liquida primero el 1.er aporte obligatorio (bloque superior).')}
            </p>
          )}
          {!!openTrancheId && (
            <p className="text-xs font-bold text-muted-foreground">{t('tranches.active.title', 'Ya tienes un tramo abierto')}: <span className="font-mono">{openTrancheId.slice(0, 8)}…</span></p>
          )}
        </CardContent>
      </Card>

      {/* BLOQUE 3 — Gestión del tramo abierto: pausa self-service + liquidación anticipada */}
      {!!openTrancheId && (
        <Card className="border-border bg-card">
          <CardContent className="p-6 space-y-4">
            <h2 className="text-lg font-black text-[#1A1612] dark:text-[#F4F1EA] flex items-center gap-2">
              <PauseCircle className="w-5 h-5 text-emerald-600 dark:text-emerald-300" />
              {t('tranches.active.manage', 'Gestiona tu tramo abierto')}
            </h2>

            {payoff && Number(payoff?.rest_total_cents) > 0 && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm">
                <p className="font-black text-emerald-800 dark:text-emerald-300">{t('tranches.active.payoff_preview', 'Liquidación anticipada disponible')}</p>
                <p className="tabular-nums font-bold">
                  €{Number(payoff?.rest_total_eur || 0).toFixed(2)}
                  <span className="text-muted-foreground font-medium"> ({t('tranches.active.payoff_rest', 'Rest-Nennwert + Rest-Agio · 0 % IVA · 0 % interés')})</span>
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="block text-[10px] font-black uppercase tracking-wider text-muted-foreground mb-1.5">{t('tranches.active.pause_months', 'Meses de pausa (self-service)')}</label>
                <select
                  value={pauseMonths}
                  onChange={(e) => setPauseMonths(Number(e.target.value))}
                  className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-emerald-500 focus:outline-none"
                >
                  {[1, 2, 3].map((m) => <option key={m} value={m}>{m} {t('tranches.months_unit', 'meses')}</option>)}
                </select>
              </div>
              <Button onClick={handlePause} disabled={!!busy} variant="outline" className="border-amber-500/40 text-amber-700 dark:text-amber-300 font-black hover:bg-amber-500/10">
                {busy === 'pause' ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <PauseCircle className="w-4 h-4 mr-1.5" />}
                {t('tranches.active.pause', 'Solicitar pausa')}
              </Button>
              <Button onClick={handlePayoff} disabled={!!busy} className="bg-[#2E4F3E] text-[#F4F1EA] hover:bg-[#A3C9A8] hover:text-[#1A1612] font-black">
                {busy === 'payoff' ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Wallet className="w-4 h-4 mr-1.5" />}
                {t('tranches.active.payoff', 'Liquidación anticipada (SEPA)')}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Modal de verificación del socio antes de cualquier pago real */}
      <LegalGateModal open={legalOpen} onClose={() => setLegalOpen(false)} onVerified={handleLegalVerified} context="tranches" />

      {/* Guía cuando Stripe aún no está configurado en el entorno */}
      <Dialog open={guideOpen} onOpenChange={setGuideOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Wallet size={18} className="text-[#635BFF]" /> {t('tranches.guide.title', 'Pasarela Stripe aún no configurada en este entorno')}
            </DialogTitle>
            <DialogDescription>
              {t('tranches.guide.desc', 'Por seguridad, ningún pago real se inicia sin claves verificadas. Configura los secretos y vuelve a pulsar el botón de pago.')}
            </DialogDescription>
          </DialogHeader>
          <ol className="space-y-2 text-sm text-muted-foreground list-decimal list-inside">
            {(guide.length ? guide : [
              'Añade STRIPE_SECRET_KEY en los secretos de las Edge Functions de Supabase.',
              'Añade STRIPE_WEBHOOK_SECRET y registra el endpoint stripe-webhook.',
              'Vuelve a pulsar el botón de pago.',
            ]).map((step, i) => <li key={i}>{step}</li>)}
          </ol>
          <DialogFooter>
            <Button onClick={() => setGuideOpen(false)} className="bg-[#2E4F3E] text-[#F4F1EA] font-black">{t('common.close', 'Cerrar')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default TranchesSection;
