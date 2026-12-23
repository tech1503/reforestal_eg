import React, { useCallback, useEffect, useMemo, useState } from 'react';
import SectionIntro from '@/components/sections/SectionIntro';
import { motion, useReducedMotion } from 'framer-motion';
import {
  LandPlot,
  Leaf,
  Coins,
  ShieldCheck,
  Sprout,
  CalendarClock,
  ArrowRight,
  Info,
  Landmark,
  PiggyBank,
  Banknote,
  History,
  Lock,
  Unlock,
  Infinity as InfinityIcon,
  HeartHandshake,
  ShoppingBag,
  Zap,
  Loader2,
} from 'lucide-react';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useToast } from '@/components/ui/use-toast';
import { supabase } from '@/lib/customSupabaseClient';
import { cn, formatNumber } from '@/lib/utils';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import AnimatedNumber from '@/components/ui/AnimatedNumber';
import LandDollarCard from '@/components/myzel/LandDollarCard';
import AnastomosePanel from '@/components/myzel/AnastomosePanel';
// EA13 — el visual 2.5D del micelio se trasladó a ReferralSection (/dashboard/myzel);
// la Billetera conserva intactos sus bloques de production (candados !monetaryLocked).
// import MyzelNetwork3DVisualizer from '@/components/sections/MyzelNetwork3DVisualizer';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import {
  ruleNum,
  ruleJson,
  dm2PerM2,
  dm2ToM2cfg,
  maturityDays,
} from '@/utils/phase95SystemConfig';
import { LOT_STATE_IN_MATURATION, pEventLabelKey } from '@/utils/pLedgerLabels';
import { missionAccess } from '@/utils/phase5MissionsSkillTree';

// SYNC-3 — códigos crudos de efecto que NUNCA se imprimen tal cual
const RAW_EFFECT_KEY = {
  cosmetic_badge: 'r4.redeems.effect_cosmetic',
  xp_boost: 'r4.redeems.effect_xp',
  slot_accelerator: 'r4.redeems.effect_slot',
  mission_unlock: 'r4.redeems.effect_mission',
};

const EASE_EXIT = [0.4, 0, 1, 1];

// R4-B — etiquetas de tipo de artículo de la tienda digital
const SHOP_KIND_KEY = {
  XP_BOOST: 'r4.shop.kind_xp',
  SLOT_ACCELERATOR: 'r4.shop.kind_slot',
  MISSION_UNLOCK: 'r4.shop.kind_mission',
  COSMETIC: 'r4.shop.kind_cosmetic',
};

// Clave local donde TranchesSection guarda el tramo abierto del socio
const TRANCHE_STORAGE_KEY = 'fgo_open_tranche_id';

export default function WalletSection() {
  const { t, i18n } = useTranslation();
  const { user, profile } = useAuth();
  const { toast } = useToast();
  const { config, isEarlyAccess, isSectionLocked } = useSystemConfig();
  const shouldReduceMotion = useReducedMotion();

  // FASE EA2 — en Early Access con candado monetario activo no hay cobros
  // visibles: fuera SEPA, conversión a participaciones, amortización, dm² y €.
  // Quedan los Puntos comunitarios (sin valor monetario), el historial
  // p_ledger_events y la Tienda Digital. En production todo vuelve intacto.
  const monetaryLocked = isEarlyAccess && isSectionLocked('wallet_monetary');

  const [summary, setSummary] = useState(null);
  const [shares, setShares] = useState(null);
  const [agio, setAgio] = useState(null);
  const [lots, setLots] = useState([]);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [anaOpen, setAnaOpen] = useState(false);

  // R4-B — tienda digital de Puntos (flag vivo desde ui_feature_flags)
  const r4Flags = ruleJson(config, 'ui_feature_flags', {}) || {};
  const shopEnabled = r4Flags.fgo_digital_shop_enabled !== false;
  const [shopItems, setShopItems] = useState([]);
  const [shopSlots, setShopSlots] = useState([]);
  const [shopMissions, setShopMissions] = useState([]);
  const [shopSlotPick, setShopSlotPick] = useState('');
  const [shopMissionPick, setShopMissionPick] = useState('');
  // SYNC-2 (B9) — panel «Mis canjes y beneficios activos»
  const [boosts, setBoosts] = useState([]);
  const [catalogAll, setCatalogAll] = useState([]);

  // Controles de acciones (cantidades en Puntos, IBAN)
  const [parkAmount, setParkAmount] = useState('');
  const [unparkAmount, setUnparkAmount] = useState('');
  const [amortizeAmount, setAmortizeAmount] = useState('');
  const [cashoutAmount, setCashoutAmount] = useState('');
  const [ibanLast4, setIbanLast4] = useState('');
  const [autoWegA, setAutoWegA] = useState(false);

  const stage = profile?.membership_stage || 'SEEDLING_PROSPECT';
  const isVerified = stage === 'VERIFIED_MEMBER_15GENG';
  const mpp = Number(summary?.micro_p_per_p) || 1000; // Micro-P por Punto
  const matDays = maturityDays(config);
  const stageAMonths = ruleNum(config, 'fgo_stage_a_months', 12);
  const perM2 = dm2PerM2(config);

  const openTrancheId = useMemo(() => {
    try { return window.localStorage.getItem(TRANCHE_STORAGE_KEY) || ''; } catch { return ''; }
  }, [summary]);

  const pToMicro = (p) => Math.round(Number(p) * mpp);
  const microToP = (micro) => Number(micro || 0) / mpp;
  const eur = (micro) => Number(micro || 0) / (mpp * 100);
  const fmtEur = (v) => new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v) || 0);

  const fetchAll = useCallback(async () => {
    if (!user?.id) return;
    setLoading(true);
    try {
      const [sumRes, shareRes, agioRes] = await Promise.all([
        supabase.rpc('get_p_wallet_summary'),
        supabase.rpc('get_member_share_summary'),
        supabase.rpc('get_active_agio_config', {}),
      ]);
      if (sumRes.error) throw sumRes.error;
      if (shareRes.error) throw shareRes.error;
      setSummary(sumRes.data || null);
      setShares(shareRes.data || null);
      setAgio(agioRes.error ? null : (agioRes.data || null));

      // Lotes y eventos del ledger P (si el perfil permite leerlos; si no, se usa el resumen agregado)
      try {
        const { data: lotRows } = await supabase
          .from('p_lots')
          .select('id,state,micro_p_remaining,matures_at,stage_a_expires_at,earned_at')
          .eq('user_id', user.id);
        setLots(Array.isArray(lotRows) ? lotRows : []);
      } catch { setLots([]); }
      try {
        const { data: evRows } = await supabase
          .from('p_ledger_events')
          .select('id,event_type,delta_micro_p,eur_tax_value,created_at,metadata')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .limit(20);
        setEvents(Array.isArray(evRows) ? evRows : []);
      } catch { setEvents([]); }
      // SYNC-2 (B9) — boosts de XP activos (multiplicador + tiempo restante)
      try {
        const { data: boostRows } = await supabase
          .from('user_active_xp_boosts')
          .select('shop_item_id,boost_add,starts_at,expires_at')
          .eq('user_id', user.id)
          .gt('expires_at', new Date().toISOString())
          .order('expires_at', { ascending: true });
        setBoosts(Array.isArray(boostRows) ? boostRows : []);
      } catch { setBoosts([]); }
    } catch (err) {
      console.warn('[Wallet] resumen no disponible:', err?.message || err);
      toast({ variant: 'destructive', title: t('r3.wallet.toast.err', 'No se pudo cargar la cartera'), description: err?.message || String(err) });
    } finally {
      setLoading(false);
    }
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // R4-B — catálogo activo de la tienda digital + slots activos + misiones con espera
  const fetchShop = useCallback(async () => {
    if (!user?.id) return;
    try {
      const [itemsRes, slotsRes, missionsRes, catalogRes, responsesRes, unlockRes] = await Promise.all([
        supabase.from('digital_shop_catalog').select('id,sku,kind,title_es,title_de,description_es,description_de,price_micro_p,boost_add,duration_hours,effect_json').eq('is_active', true).order('price_micro_p', { ascending: true }),
        supabase.from('user_unlock_slots').select('slot_index,state,node_id,maturing_ends_at').eq('user_id', user.id).eq('state', 'ACTIVE'),
        supabase.from('genesis_missions').select('id,mission_code,title,cooldown_hours,wave_number,buy_in_points').eq('status', 'active'),
        // SYNC-2 (B9) — catálogo completo (incluye inactivos) para resolver títulos
        // de canjes históricos pre-ea6 por sku
        supabase.from('digital_shop_catalog').select('id,sku,kind,title_es,title_de,description_es,description_de'),
        // SYNC-3 — para filtrar solo misiones realmente en cooldown desbloqueable
        supabase.from('user_quest_responses').select('mission_id,review_status,is_correct,created_at').eq('user_id', user.id),
        supabase.from('mission_unlock_log').select('mission_id,method').eq('user_id', user.id).eq('method', 'LIFO_BUYIN'),
      ]);
      setShopItems(Array.isArray(itemsRes.data) ? itemsRes.data : []);
      setShopSlots(Array.isArray(slotsRes.data) ? slotsRes.data : []);
      setCatalogAll(Array.isArray(catalogRes.data) ? catalogRes.data : []);
      // SYNC-3 — solo misiones en cooldown (Olas 3–4) entran en el select de
      // MISSION_UNLOCK: Olas 1–2 son siempre gratuitas y no se listan.
      const completed = new Set((responsesRes.data || [])
        .filter((r) => r.review_status === 'approved' || r.review_status === 'auto_approved' || r.is_correct)
        .map((r) => r.mission_id));
      const lastWaveCompletionAt = (responsesRes.data || [])
        .filter((r) => completed.has(r.mission_id))
        .map((r) => r.created_at).sort().pop() || null;
      const unlocked = new Set((unlockRes.data || []).map((u) => u.mission_id));
      let openTranche = '';
      try { openTranche = window.localStorage.getItem(TRANCHE_STORAGE_KEY) || ''; } catch { openTranche = ''; }
      const cooldownMissions = (missionsRes.data || []).filter((m) =>
        missionAccess(m, {
          hasSubscription: !!openTranche,
          lastWaveCompletionAt,
          unlockPaid: unlocked.has(m.id),
          now: Date.now(),
        }).state === 'cooldown'
      );
      setShopMissions(cooldownMissions);
    } catch (err) {
      console.warn('[R4 Shop]', err?.message || err);
    }
  }, [user?.id]);

  // C2 — catálogo de la tienda digital y resumen se refrescan en vivo (cambios desde R4GamificationAdmin)
  useEffect(() => {
    if (!shopEnabled) return undefined;
    fetchShop();
    const ch = supabase
      .channel('r4_shop_catalog_live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'digital_shop_catalog' }, () => fetchShop())
      .subscribe();
    const onFocus = () => { fetchAll(); fetchShop(); };
    window.addEventListener('focus', onFocus);
    return () => { supabase.removeChannel(ch); window.removeEventListener('focus', onFocus); };
  }, [fetchShop, fetchAll, shopEnabled]);

  // R4-B — compra con cobro prioritario: primero los puntos recientes en maduración
  const handleBuyShopItem = async (item) => {
    if (busy) return;
    if (item.kind === 'SLOT_ACCELERATOR' && !shopSlotPick) {
      toast({ variant: 'destructive', title: t('r4.shop.err', 'No se pudo completar la compra'), description: t('r4.shop.no_slot', 'Elige primero un slot activo al que aplicar el acelerador.') });
      return;
    }
    if (item.kind === 'MISSION_UNLOCK' && !shopMissionPick) {
      toast({ variant: 'destructive', title: t('r4.shop.err', 'No se pudo completar la compra'), description: t('r4.shop.no_mission', 'Elige primero la misión que quieres desbloquear antes de tiempo.') });
      return;
    }
    setBusy(`shop:${item.id}`);
    try {
      const { data, error } = await supabase.rpc('purchase_digital_shop_item', {
        p_item_id: item.id,
        p_target_slot_index: item.kind === 'SLOT_ACCELERATOR' ? Number(shopSlotPick) : null,
        p_target_mission_id: item.kind === 'MISSION_UNLOCK' ? shopMissionPick : null,
        // C7: la misión bloqueada seleccionada viaja en p_metadata.mission_id;
        // el backend escribe mission_unlock_log y QuestsSection se refresca en vivo
        p_metadata: item.kind === 'MISSION_UNLOCK' && shopMissionPick ? { mission_id: shopMissionPick } : null,
      });
      if (error) throw error;
      // SYNC-2 (B9): SIN notificación genérica en cliente — ea6 inserta en SQL la
      // notificación detallada (usuario + admin). El toast inmediato ya describe
      // artículo, puntos gastados y beneficio activado.
      const spentP = formatNumber(microToP(data?.spent_micro_p ?? item.price_micro_p));
      toast({
        title: t('r4.shop.bought', 'Compra realizada'),
        description: `${shopTitle(item)} · −${spentP} P · ${shopEffectNote(item) || t('r4.shop.benefit_on', 'Beneficio activado')}`,
        className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
      });
      await fetchAll();
      await fetchShop();
    } catch (err) {
      toast({ variant: 'destructive', title: t('r4.shop.err', 'No se pudo completar la compra'), description: err?.message || String(err) });
    } finally {
      setBusy('');
    }
  };

  useEffect(() => { fetchAll(); }, [fetchAll]);

  useEffect(() => {
    if (!user?.id) return undefined;
    const channel = supabase
      .channel(`r3_wallet_${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'p_ledger_events', filter: `user_id=eq.${user.id}` }, fetchAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'p_lots', filter: `user_id=eq.${user.id}` }, fetchAll)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [user?.id, fetchAll]);

  // ---- Acciones sobre los Puntos Maduros (libre elección) ----
  const runAction = async (key, fn, toastOk) => {
    if (busy) return;
    setBusy(key);
    try {
      const res = await fn();
      if (toastOk) toast({ title: t('r3.wallet.toast.ok', 'Hecho'), description: toastOk(res), className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]' });
      await fetchAll();
      return res;
    } catch (err) {
      toast({ variant: 'destructive', title: t('r3.wallet.toast.err', 'No se pudo completar la acción'), description: err?.message || String(err) });
      return null;
    } finally {
      setBusy('');
    }
  };

  const needAmount = (raw) => {
    const n = Number(raw);
    if (!raw || isNaN(n) || n <= 0) {
      toast({ variant: 'destructive', title: t('r3.wallet.toast.err', 'Error'), description: t('r3.wallet.toast.invalid_amount', 'Introduce una cantidad válida de Puntos.') });
      return null;
    }
    return pToMicro(n);
  };

  const handlePark = () => {
    const micro = needAmount(parkAmount); if (micro === null) return;
    runAction('park', () => supabase.rpc('park_p_weg_b', { p_micro_p: micro }).then(({ data, error }) => { if (error) throw error; return data; }),
      (d) => t('r3.wallet.toast.parked', '{{p}} Puntos reservados para nuevas participaciones.', { p: formatNumber(microToP(d?.parked_micro_p ?? micro)) }))
      .then(() => setParkAmount(''));
  };

  const handleUnpark = () => {
    const micro = needAmount(unparkAmount); if (micro === null) return;
    runAction('unpark', () => supabase.rpc('unpark_p_weg_b', { p_micro_p: micro }).then(({ data, error }) => { if (error) throw error; return data; }),
      (d) => t('r3.wallet.toast.unparked', '{{p}} Puntos liberados de la reserva.', { p: formatNumber(microToP(d?.unparked_micro_p ?? micro)) }))
      .then(() => setUnparkAmount(''));
  };

  const handleConvert = () => {
    if (!window.confirm(t('r3.wallet.actions.convert_confirm', '¿Convertir tus Puntos reservados en participaciones con el descuento activo del {{discount}} %?', { discount: agio?.aktiven_agio_discount_pct ?? 0 }))) return;
    runAction('convert', () => supabase.rpc('convert_weg_b_to_shares', { p_declaration_accepted: true }).then(({ data, error }) => { if (error) throw error; return data; }),
      (d) => t('r3.wallet.toast.converted', '{{shares}} participaciones creadas con descuento activo.', { shares: d?.shares_converted ?? 0 }));
  };

  const handleAmortize = () => {
    if (!openTrancheId) {
      toast({ variant: 'destructive', title: t('r3.wallet.toast.err', 'Error'), description: t('r3.wallet.actions.no_tranche', 'No tienes un tramo abierto para amortizar.') });
      return;
    }
    const micro = needAmount(amortizeAmount); if (micro === null) return;
    runAction('amortize', () => supabase.rpc('amortize_tranche_weg_a', { p_tranche_id: openTrancheId, p_micro_p: micro }).then(({ data, error }) => { if (error) throw error; return data; }),
      (d) => t('r3.wallet.toast.amortized', 'Cuotas amortizadas con {{p}} Puntos ({{eur}} €).', { p: formatNumber(microToP(d?.micro_p_spent ?? micro)), eur: fmtEur(d?.eur_amortized ?? eur(d?.micro_p_spent ?? micro)) }))
      .then(() => setAmortizeAmount(''));
  };

  const handleToggleAuto = () => {
    if (!openTrancheId) {
      toast({ variant: 'destructive', title: t('r3.wallet.toast.err', 'Error'), description: t('r3.wallet.actions.no_tranche', 'No tienes un tramo abierto para amortizar.') });
      return;
    }
    const next = !autoWegA;
    runAction('auto', () => supabase.rpc('toggle_auto_weg_a', { p_tranche_id: openTrancheId, p_enabled: next }).then(({ data, error }) => { if (error) throw error; return data; }),
      () => next ? t('r3.wallet.toast.auto_on', 'Amortización automática activada.') : t('r3.wallet.toast.auto_off', 'Amortización automática desactivada.'))
      .then(() => setAutoWegA(next));
  };

  const handleCashout = () => {
    const micro = needAmount(cashoutAmount); if (micro === null) return;
    if (eur(micro) < minCashoutEur) {
      toast({ variant: 'destructive', title: t('r3.wallet.toast.err', 'Error'), description: t('r3.wallet.toast.min_cashout', 'El retiro mínimo es de {{min}}.', { min: fmtEur(minCashoutEur) }) });
      return;
    }
    const last4 = (ibanLast4 || '').trim();
    if (!/^[A-Za-z0-9]{4}$/.test(last4)) {
      toast({ variant: 'destructive', title: t('r3.wallet.toast.err', 'Error'), description: t('r3.wallet.toast.invalid_iban', 'Introduce los últimos 4 dígitos de tu IBAN.') });
      return;
    }
    runAction('cashout', () => supabase.rpc('request_stage_a_cashout', { p_micro_p: micro, p_iban_last4: last4 }).then(({ data, error }) => { if (error) throw error; return data; }),
      (d) => t('r3.wallet.toast.cashout', 'Retiro de {{eur}} € solicitado. El Consejo lo liquida manualmente.', { eur: fmtEur(d?.eur ?? eur(micro)) }))
      .then(() => { setCashoutAmount(''); setIbanLast4(''); });
  };

  // ---- Derivados del resumen ----
  const soilDm2 = Number(shares?.gezeichnete_anteile) || 0;
  const unmaturedP = microToP(summary?.unmatured_micro_p);
  const stageAP = microToP(summary?.matured_stage_a_micro_p);
  const parkedP = microToP(summary?.parked_weg_b_micro_p);
  const stageBP = microToP(summary?.matured_stage_b_micro_p);
  const totalP = microToP(summary?.total_micro_p);
  const daysToMaturity = summary?.days_to_maturity ?? null;
  const daysToStageB = summary?.days_to_stage_b ?? null;
  const taxLimitEur = ruleNum(config, 'fgo_tax_info_limit_eur', 256);
  const tax = summary?.tax_info_22_nr_3_estg || { year_eur: 0, limit_eur: taxLimitEur, remaining_eur: taxLimitEur };
  const discountPct = Number(agio?.aktiven_agio_discount_pct) || 0;
  // Umbral de retiro leído en vivo desde la config (cero hardcode)
  const minCashoutEur = ruleNum(config, 'fgo_min_cashout_eur', 25);

  const unmaturedLots = useMemo(() => lots.filter((l) => l.state === LOT_STATE_IN_MATURATION && Number(l.micro_p_remaining) > 0), [lots]);
  const daysLeftOf = (ts) => {
    if (!ts) return null;
    return Math.max(0, Math.ceil((new Date(ts).getTime() - Date.now()) / 86400000));
  };
  const matProgress = matDays > 0 && daysToMaturity !== null ? Math.max(0, Math.min(100, ((matDays - daysToMaturity) / matDays) * 100)) : 0;
  const stageAWindowDays = stageAMonths * 30;
  const stageBProgress = stageAWindowDays > 0 && daysToStageB !== null ? Math.max(0, Math.min(100, ((stageAWindowDays - daysToStageB) / stageAWindowDays) * 100)) : 0;

  const cardCls = 'rounded-2xl border border-border bg-card p-5 flex flex-col shadow-sm relative overflow-hidden';
  const overlineCls = 'text-[10px] font-black uppercase tracking-[0.22em] inline-flex items-center gap-1.5';

  // R4-B — textos de catálogo según idioma activo
  const lang = (i18n.language || 'es').split('-')[0];
  const shopTitle = (it) => (lang === 'de' ? (it.title_de || it.title_es) : (it.title_es || it.title_de)) || it.sku;
  const shopDesc = (it) => (lang === 'de' ? (it.description_de || it.description_es) : (it.description_es || it.description_de)) || '';
  const shopEffectNote = (it) => {
    const fx = it.effect_json || {};
    if (it.kind === 'SLOT_ACCELERATOR' && fx.mode === 'hours') {
      return t('r4.shop.accel_hours', 'Resta {{v}} h a la maduración del slot elegido.', { v: Number(fx.value) || 0 });
    }
    if (it.kind === 'SLOT_ACCELERATOR' && fx.mode === 'pct') {
      return t('r4.shop.accel_pct', 'Acelera un {{v}} % la maduración del slot elegido.', { v: Math.round((Number(fx.value) || 0) * 100) });
    }
    if (it.kind === 'XP_BOOST') {
      return t('r4.shop.boost_note', 'Boost aditivo +{{v}} de XP durante {{h}} h (solo XP, nunca Puntos).', { v: Number(it.boost_add) || 0, h: Number(it.duration_hours) || 0 });
    }
    return null;
  };

  // SYNC-2 (B9) — «Mis canjes y beneficios activos»: catálogo por sku (incluye
  // artículos inactivos para compras históricas pre-ea6) + canjes del ledger
  const catalogBySku = useMemo(() => {
    const m = {};
    for (const c of catalogAll) if (c?.sku) m[c.sku] = c;
    return m;
  }, [catalogAll]);

  // SYNC-3 — nunca imprimir códigos crudos (cosmetic_badge, xp_boost,
  // slot_accelerator): se resuelven a una descripción limpia localizada,
  // priorizando la descripción del catálogo del artículo canjeado.
  const cleanRedeemEffect = (md, cat) => {
    const raw = String(md?.effect_summary || md?.effect || '').trim();
    if (RAW_EFFECT_KEY[raw]) return t(RAW_EFFECT_KEY[raw]);
    if (raw && !raw.includes('_') && raw.length < 80) return raw; // texto libre legible
    if (cat) {
      const desc = lang === 'de' ? (cat.description_de || cat.description_es) : (cat.description_es || cat.description_de);
      if (desc) return desc;
      return t(SHOP_KIND_KEY[cat.kind] || 'r4.shop.kind_cosmetic');
    }
    return '';
  };

  const redemptions = useMemo(() => (events || [])
    .filter((ev) => ev.event_type === 'DIGITAL_SHOP_PURCHASE'
      || (ev.event_type === 'SPEND' && String(ev.metadata?.context || '').startsWith('DIGITAL_SHOP:')))
    .map((ev) => {
      const md = ev.metadata || {};
      const sku = md.sku || String(md.context || '').replace('DIGITAL_SHOP:', '') || '';
      const cat = catalogBySku[sku];
      const title = md.item_title
        || (cat ? ((lang === 'de' ? (cat.title_de || cat.title_es) : (cat.title_es || cat.title_de)) || sku) : null)
        || sku || '—';
      const effect = cleanRedeemEffect(md, cat);
      return { id: ev.id, title, effect, p: microToP(ev.delta_micro_p), date: ev.created_at };
    }), [events, catalogBySku, lang, t]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-6 pb-10">
      <SectionIntro id="wallet" />

      {/* Encabezado */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-[#5b8370] dark:text-[#A3C9A8]">
            {monetaryLocked
              ? t('ea2.wallet.overline', 'Early Access · Puntos comunitarios')
              : t('r3.wallet.overline', 'Tu ecosistema · 4 estados')}
          </p>
          <h1 className="text-3xl md:text-4xl font-black tracking-tight text-[#1A1612] dark:text-[#F4F1EA] mt-1">
            {t('r3.wallet.title', 'Mi Cartera')}
          </h1>
          <p className="text-sm text-muted-foreground max-w-xl mt-1">
            {t('r3.wallet.subtitle', 'Suelo firme en propiedad, puntos en maduración, puntos maduros de libre elección y tu saldo permanente del ecosistema.')}
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card px-4 py-2.5 text-right shadow-sm">
          <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">{t('r3.wallet.total_points', 'Puntos totales')}</p>
          <p className="text-xl font-black text-[#1A1612] dark:text-[#F4F1EA] leading-tight tabular-nums"><AnimatedNumber value={totalP} /> P</p>
        </div>
      </div>

      {/* 4 tarjetas Hero (ocultas en Early Access con candado monetario) */}
      {!monetaryLocked && (
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* 1 — Suelo Firme en Propiedad */}
        <section aria-labelledby="r3-soil" className={cn(cardCls, 'bg-[#F4F1EA] text-[#1A1612] border-[#1A1612]/10 dark:bg-[#241D12] dark:text-[#F4F1EA] dark:border-white/10')}>
          <p id="r3-soil" className={cn(overlineCls, 'text-[#2E4F3E] dark:text-[#A3C9A8]')}>
            <LandPlot size={13} /> {t('r3.wallet.soil.title', '1 · Suelo Firme en Propiedad')}
          </p>
          <p className="mt-4 text-5xl font-black tracking-tight leading-none tabular-nums">
            <AnimatedNumber value={soilDm2} format={(v) => v.toFixed(1)} />
            <span className="text-2xl font-extrabold align-top ml-1">dm²</span>
          </p>
          <p className="text-xs font-medium opacity-70 mt-1.5">
            {t('r3.wallet.soil.eq_m2', '= {{m2}} m² de ecosistema creado', { m2: dm2ToM2cfg(soilDm2, config).toFixed(2) })}
          </p>
          <p className="text-[10px] leading-snug opacity-60 mt-auto pt-3 border-t border-[#1A1612]/10 dark:border-white/10">
            {t('r3.wallet.soil.hint', 'Tus participaciones cooperativas consolidadas: 1 participación = 0,01 € = 1 dm². {{perM2}} dm² = 1 m².', { perM2 })}
          </p>
        </section>

        {/* 2 — Puntos Recientes en Maduración */}
        <section aria-labelledby="r3-maturing" className={cn(cardCls, 'text-[#F4F1EA] border-[#2E4F3E] bg-gradient-to-br from-[#10241A] via-[#16281E] to-[#1A1612]')}>
          <div className="flex items-center justify-between gap-2">
            <p id="r3-maturing" className={cn(overlineCls, 'text-[#A3C9A8]')}>
              <Leaf size={13} /> {t('r3.wallet.maturing.title', '2 · Puntos Recientes en Maduración')}
            </p>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#A3C9A8]/40 bg-[#A3C9A8]/10 py-1 pl-1.5 pr-2.5 text-[9px] font-black uppercase tracking-wider text-[#A3C9A8]">
              <Info size={11} strokeWidth={2.6} /> {t('r3.wallet.maturing.window', '{{days}} días', { days: matDays })}
            </span>
          </div>
          <p className="mt-4 text-5xl font-black tracking-tight leading-none text-[#A3C9A8] tabular-nums">
            <AnimatedNumber value={unmaturedP} />
            <span className="text-2xl font-extrabold align-top ml-1">P</span>
          </p>
          <div className="mt-3">
            <Progress value={matProgress} className="h-2" indicatorClassName="bg-gradient-to-r from-[#2E4F3E] to-[#A3C9A8]" />
            <p className="text-[11px] text-[#A3C9A8]/80 mt-1.5 font-semibold">
              {daysToMaturity === null
                ? t('r3.wallet.maturing.empty', 'Aún no hay puntos en maduración.')
                : daysToMaturity <= 1
                  ? t('r3.wallet.maturing.matures_tomorrow', 'El lote más próximo madura mañana.')
                  : t('r3.wallet.maturing.days_left', 'Próximo lote: {{days}} días restantes.', { days: daysToMaturity })}
            </p>
          </div>
          {/* Barras por lote */}
          {unmaturedLots.length > 0 && (
            <div className="mt-3 space-y-2">
              {unmaturedLots.slice(0, 4).map((lot) => {
                const dl = daysLeftOf(lot.matures_at);
                const p = matDays > 0 && dl !== null ? Math.max(0, Math.min(100, ((matDays - dl) / matDays) * 100)) : 0;
                return (
                  <div key={lot.id} className="rounded-lg bg-black/25 border border-[#A3C9A8]/15 px-2.5 py-1.5">
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="font-bold text-[#F4F1EA] inline-flex items-center gap-1"><CalendarClock size={11} className="text-[#A3C9A8]" /> +{formatNumber(microToP(lot.micro_p_remaining))} P</span>
                      <span className="text-[#A3C9A8] font-semibold">{dl === null ? '—' : dl <= 1 ? t('r3.wallet.maturing.matures_tomorrow', 'madura mañana') : t('r3.wallet.maturing.days_left_short', '{{days}} d', { days: dl })}</span>
                    </div>
                    <div className="mt-1 h-1 rounded-full bg-white/10 overflow-hidden">
                      <motion.div className="h-full rounded-full bg-gradient-to-r from-[#2E4F3E] to-[#A3C9A8]" initial={{ width: 0 }} animate={{ width: `${p}%` }} transition={shouldReduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 110, damping: 20 }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <p className="text-[10px] leading-snug text-[#F4F1EA]/55 mt-auto pt-3 border-t border-white/5">
            {t('r3.wallet.maturing.note', 'Al gastar, se utilizan primero los puntos más recientes; así se protegen los que están por madurar.')}
          </p>
        </section>

        {/* 3 — Puntos Maduros · Libre Elección */}
        <section aria-labelledby="r3-mature" className={cn(cardCls, 'text-[#F4F1EA] border-amber-400/30 bg-gradient-to-br from-[#1A1612] via-[#241D12] to-[#1A1612]')}>
          <div className="flex items-center justify-between gap-2">
            <p id="r3-mature" className={cn(overlineCls, 'text-amber-300')}>
              <Coins size={13} /> {t('r3.wallet.mature.title', '3 · Puntos Maduros · Libre Elección')}
            </p>
            {isVerified ? (
              <Badge className="bg-[#2E4F3E] text-[#F4F1EA] border-0 text-[10px] font-bold px-2 py-0.5"><ShieldCheck size={11} className="mr-1" />{t('r3.wallet.verified', 'Socio verificado')}</Badge>
            ) : (
              <Badge className="bg-amber-600/90 text-white border-0 text-[10px] font-bold px-2 py-0.5"><Sprout size={11} className="mr-1" />{t('r3.wallet.seed', 'En verificación')}</Badge>
            )}
          </div>
          <p className="mt-4 text-5xl font-black tracking-tight leading-none text-transparent bg-clip-text bg-gradient-to-b from-[#fef1a7] via-[#cf9c2a] to-[#734b07] tabular-nums">
            <AnimatedNumber value={stageAP} />
            <span className="text-2xl font-extrabold align-top ml-1">P</span>
          </p>
          <div className="mt-3">
            <Progress value={stageBProgress} className="h-2" indicatorClassName="bg-gradient-to-r from-[#8a5a0b] via-[#cf9c2a] to-[#fef1a7]" />
            <p className="text-[11px] text-amber-100/60 mt-1.5 font-semibold">
              {t('r3.wallet.mature.window', 'Ventana de libre elección: {{months}} meses.', { months: stageAMonths })}{' '}
              {daysToStageB !== null && (daysToStageB <= 1
                ? t('r3.wallet.mature.days_left_tomorrow', 'Te quedan días para decidir.')
                : t('r3.wallet.mature.days_left', 'Te quedan {{days}} días para decidir.', { days: daysToStageB }))}
            </p>
          </div>
          {parkedP > 0 && (
            <p className="mt-2 text-[11px] font-bold text-[#A3C9A8] inline-flex items-center gap-1">
              <Lock size={11} /> {t('r3.wallet.mature.reserved', 'Reservados para nuevas participaciones: {{p}} P', { p: formatNumber(parkedP) })}
            </p>
          )}

          {/* Acciones directas */}
          <div className="mt-3 space-y-2">
            <div className="flex gap-2">
              <Input value={parkAmount} onChange={(e) => setParkAmount(e.target.value)} inputMode="decimal" placeholder={t('r3.wallet.actions.amount_ph', 'Cantidad en Puntos')} className="h-8 text-xs bg-black/30 border-amber-400/20 text-amber-100 placeholder:text-amber-100/40" />
              <Button type="button" size="sm" onClick={handlePark} disabled={!!busy || stageAP <= 0} className="h-8 bg-[#A3C9A8] text-[#1A1612] font-black hover:bg-[#F4F1EA]">
                <Lock size={12} className="mr-1" /> {t('r3.wallet.actions.reserve', 'Reservar')}
              </Button>
            </div>
            {parkedP > 0 && (
              <>
                <div className="flex gap-2">
                  <Input value={unparkAmount} onChange={(e) => setUnparkAmount(e.target.value)} inputMode="decimal" placeholder={t('r3.wallet.actions.amount_ph', 'Cantidad en Puntos')} className="h-8 text-xs bg-black/30 border-amber-400/20 text-amber-100 placeholder:text-amber-100/40" />
                  <Button type="button" size="sm" variant="outline" onClick={handleUnpark} disabled={!!busy} className="h-8 border-[#A3C9A8]/40 text-[#A3C9A8] hover:bg-[#A3C9A8]/10">
                    <Unlock size={12} className="mr-1" /> {t('r3.wallet.actions.unreserve', 'Liberar')}
                  </Button>
                </div>
                <Button type="button" size="sm" onClick={handleConvert} disabled={!!busy || !isVerified} className="w-full h-8 bg-gradient-to-b from-[#fef1a7] via-[#cf9c2a] to-[#8a5a0b] text-[#1A1612] font-black">
                  <PiggyBank size={12} className="mr-1" /> {t('r3.wallet.actions.convert', 'Convertir a participaciones · descuento {{discount}} %', { discount: discountPct })}
                </Button>
              </>
            )}
            <div className="flex gap-2">
              <Input value={amortizeAmount} onChange={(e) => setAmortizeAmount(e.target.value)} inputMode="decimal" placeholder={t('r3.wallet.actions.amount_ph', 'Cantidad en Puntos')} className="h-8 text-xs bg-black/30 border-amber-400/20 text-amber-100 placeholder:text-amber-100/40" />
              <Button type="button" size="sm" variant="outline" onClick={handleAmortize} disabled={!!busy || !openTrancheId} title={!openTrancheId ? t('r3.wallet.actions.no_tranche', 'No tienes un tramo abierto para amortizar.') : undefined} className="h-8 border-amber-400/30 text-amber-200 hover:bg-amber-400/10">
                {t('r3.wallet.actions.amortize', 'Amortizar cuotas')}
              </Button>
            </div>
            <Button type="button" size="sm" variant="ghost" onClick={handleToggleAuto} disabled={!!busy || !openTrancheId} className="w-full h-7 text-[11px] text-amber-100/80 hover:bg-white/5 justify-start">
              <span className={cn('mr-2 inline-block h-3.5 w-6 rounded-full border transition-colors', autoWegA ? 'bg-[#A3C9A8]/60 border-[#A3C9A8]' : 'bg-white/10 border-white/20')}>
                <span className={cn('block h-3 w-3 rounded-full bg-white transition-transform', autoWegA ? 'translate-x-2.5' : 'translate-x-0.5')} />
              </span>
              {t('r3.wallet.actions.auto_amortize', 'Amortización automática de cuotas')}
            </Button>
            <div className="flex gap-2">
              <Input value={cashoutAmount} onChange={(e) => setCashoutAmount(e.target.value)} inputMode="decimal" placeholder={t('r3.wallet.actions.amount_ph', 'Cantidad en Puntos')} className="h-8 text-xs bg-black/30 border-amber-400/20 text-amber-100 placeholder:text-amber-100/40" />
              <Input value={ibanLast4} onChange={(e) => setIbanLast4(e.target.value)} maxLength={4} placeholder={t('r3.wallet.actions.iban_ph', 'IBAN ····')} className="h-8 w-24 text-xs bg-black/30 border-amber-400/20 text-amber-100 placeholder:text-amber-100/40" />
              <Button type="button" size="sm" onClick={handleCashout} disabled={!!busy || !isVerified || stageAP <= 0} className="h-8 bg-amber-500/90 text-[#1A1612] font-black hover:bg-amber-400">
                <Banknote size={12} className="mr-1" /> {t('r3.wallet.actions.cashout', 'Retiro SEPA')}
              </Button>
            </div>
            <p className="text-[9px] text-amber-100/50">{t('r3.wallet.actions.min_cashout', 'Retiro bancario SEPA desde 25,00 €. Liquidación manual del Consejo.', { min: fmtEur(minCashoutEur) })}</p>
          </div>
        </section>

        {/* 4 — Saldo Permanente del Ecosistema */}
        <section aria-labelledby="r3-permanent" className={cn(cardCls, 'bg-[#F4F1EA] text-[#1A1612] border-[#1A1612]/10 dark:bg-[#241D12] dark:text-[#F4F1EA] dark:border-white/10')}>
          <p id="r3-permanent" className={cn(overlineCls, 'text-[#2E4F3E] dark:text-[#A3C9A8]')}>
            <InfinityIcon size={13} /> {t('r3.wallet.permanent.title', '4 · Saldo Permanente del Ecosistema')}
          </p>
          <p className="mt-4 text-5xl font-black tracking-tight leading-none tabular-nums">
            <AnimatedNumber value={stageBP} />
            <span className="text-2xl font-extrabold align-top ml-1">P</span>
          </p>
          <p className="text-xs font-medium opacity-70 mt-1.5">
            {t('r3.wallet.permanent.no_expiry', 'Sin caducidad: nunca vencen.')}
          </p>
          <p className="text-[10px] leading-snug opacity-60 mt-auto pt-3 border-t border-[#1A1612]/10 dark:border-white/10">
            {t('r3.wallet.permanent.hint', 'Úsalos en productos del marketplace comunitario o para amortizar cuotas de tus tramos.')}
          </p>
        </section>
      </div>
      )}

      {/* EA2 — Early Access: Puntos comunitarios, sin valor monetario (sin dm² ni €) */}
      {monetaryLocked && (
      <section aria-labelledby="ea2-wallet-points" className="rounded-2xl border border-gold/30 bg-card p-5 shadow-sm">
        <p id="ea2-wallet-points" className="text-[10px] font-black uppercase tracking-[0.22em] text-[#5b8370] dark:text-[#A3C9A8] inline-flex items-center gap-1.5">
          <Coins size={13} /> {t('ea2.wallet.community', 'Puntos comunitarios')}
        </p>
        <p className="mt-3 text-4xl font-black tracking-tight tabular-nums text-[#1A1612] dark:text-[#F4F1EA]">
          <AnimatedNumber value={totalP} />
          <span className="ml-1 align-top text-xl font-extrabold">P</span>
        </p>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          {t('ea2.wallet.no_monetary', 'En Early Access tus Puntos son comunitarios y no tienen valor monetario: no hay pagos, cobros, retiros ni conversión a participaciones.')}
        </p>
      </section>
      )}

      {/* Indicador informativo anual de beneficios (256,00 €) — solo en production */}
      {!monetaryLocked && (
      <section aria-labelledby="r3-tax" className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <p id="r3-tax" className="text-[10px] font-black uppercase tracking-[0.22em] text-[#5b8370] dark:text-[#A3C9A8] inline-flex items-center gap-1.5 mb-3">
          <Landmark size={13} /> {t('r3.wallet.tax.title', 'Indicador informativo anual de beneficios')}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm font-bold">
            {t('r3.wallet.tax.line', 'Este año: {{used}} € de {{limit}} € · quedan {{remaining}} € en el indicador.', {
              used: fmtEur(tax.year_eur), limit: fmtEur(tax.limit_eur), remaining: fmtEur(tax.remaining_eur),
            })}
          </p>
          <div className="w-full md:w-72">
            <Progress value={tax.limit_eur > 0 ? Math.max(0, Math.min(100, (Number(tax.year_eur) / Number(tax.limit_eur)) * 100)) : 0} className="h-2" indicatorClassName="bg-gradient-to-r from-[#8a5a0b] via-[#cf9c2a] to-[#fef1a7]" />
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground mt-2">
          {t('r3.wallet.tax.note', 'Barra informativa: tus movimientos con valor en euros (aportes comunitarios, amortizaciones, conversiones y retiros) se anotan en tu indicador anual de 256,00 €.', { limit: fmtEur(tax.limit_eur) })}
        </p>
      </section>
      )}

      {/* Historial de movimientos (p_ledger_events) */}
      <section aria-labelledby="r3-history" className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <p id="r3-history" className="text-[10px] font-black uppercase tracking-[0.22em] text-[#5b8370] dark:text-[#A3C9A8] inline-flex items-center gap-1.5 mb-4">
          <History size={13} /> {t('r3.wallet.history.title', 'Historial de movimientos')}
        </p>
        {events.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('r3.wallet.history.empty', 'Aún no hay movimientos en tu cartera.')}</p>
        ) : (
          <ul className="space-y-1.5 max-h-72 overflow-y-auto custom-scrollbar">
            {events.map((ev) => {
              const p = microToP(ev.delta_micro_p);
              return (
                <li key={ev.id} className="flex items-center gap-3 text-xs border-b border-border/40 pb-1.5">
                  <Badge variant="outline" className="shrink-0">{t(pEventLabelKey(ev.event_type), t('r3.wallet.history.events.OTHER', 'Movimiento de Puntos'))}</Badge>
                  <span className={cn('font-black tabular-nums', p >= 0 ? 'text-[#2E4F3E] dark:text-[#A3C9A8]' : 'text-amber-700 dark:text-amber-400')}>
                    {p >= 0 ? '+' : '−'}{formatNumber(Math.abs(p))} P
                  </span>
                  {!monetaryLocked && Number(ev.eur_tax_value) > 0 && (
                    <span className="text-muted-foreground tabular-nums">{fmtEur(ev.eur_tax_value)} €</span>
                  )}
                  <span className="ml-auto text-muted-foreground">{new Date(ev.created_at).toLocaleString()}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* R4-B — Tienda digital de Puntos */}
      {shopEnabled && (
        <section aria-labelledby="r4-shop" className="rounded-2xl border border-border bg-card p-5 shadow-sm">
          <p id="r4-shop" className={cn(overlineCls, 'text-[#5b8370] dark:text-[#A3C9A8] mb-1')}>
            <ShoppingBag size={13} /> {t('r4.shop.overline', 'Tienda digital de Puntos')}
          </p>
          <h2 className="text-xl font-extrabold text-[#1A1612] dark:text-[#F4F1EA]">{t('r4.shop.title', 'Canjea tus Puntos en mejoras')}</h2>
          <p className="text-xs text-muted-foreground mt-1 mb-4">
            {t('r4.shop.sub', 'Al comprar se usan primero tus puntos recientes en maduración; así se protegen los puntos que ya están maduros.')}
          </p>

          {shopItems.length === 0 ? (
            <p className="text-xs text-muted-foreground border border-dashed border-border rounded-2xl p-4 text-center">
              {t('r4.shop.empty', 'La tienda digital aún no tiene artículos activos.')}
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
              {shopItems.map((item) => {
                const priceP = microToP(item.price_micro_p);
                const needsSlot = item.kind === 'SLOT_ACCELERATOR';
                const needsMission = item.kind === 'MISSION_UNLOCK';
                return (
                  <div key={item.id} className="rounded-2xl border border-border bg-muted/20 p-4 flex flex-col">
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <Badge variant="outline" className="text-[9px] uppercase font-bold text-[#5b8370] border-[#5b8370]/30 bg-[#5b8370]/10">
                        {t(SHOP_KIND_KEY[item.kind] || 'r4.shop.kind_cosmetic')}
                      </Badge>
                      <span className="inline-flex items-center gap-1 text-xs font-black text-gradient-gold tabular-nums">
                        <Zap size={12} className="text-gold" /> {t('r4.shop.price', '{{p}} P', { p: formatNumber(priceP) })}
                      </span>
                    </div>
                    <h3 className="text-sm font-black text-foreground leading-tight">{shopTitle(item)}</h3>
                    <p className="text-[11px] text-muted-foreground mt-1 leading-snug">{shopDesc(item)}</p>
                    {shopEffectNote(item) && (
                      <p className="text-[10px] font-bold text-[#2E4F3E] dark:text-[#A3C9A8] mt-1.5">{shopEffectNote(item)}</p>
                    )}

                    {needsSlot && (
                      <select
                        value={shopSlotPick}
                        onChange={(e) => setShopSlotPick(e.target.value)}
                        className="mt-3 w-full h-8 rounded-lg border border-border bg-popover text-popover-foreground px-2 text-[11px] font-bold"
                        aria-label={t('r4.shop.pick_slot', 'Elige el slot a acelerar')}
                      >
                        <option value="">{shopSlots.length ? t('r4.shop.pick_slot', 'Elige el slot a acelerar') : t('r4.shop.no_slot', 'Necesitas un slot activo para este artículo')}</option>
                        {shopSlots.map((s) => (
                          <option key={s.slot_index} value={s.slot_index}>{t('r4.shop.slot_n', 'Slot {{n}}', { n: s.slot_index })}</option>
                        ))}
                      </select>
                    )}
                    {needsMission && (
                      <select
                        value={shopMissionPick}
                        onChange={(e) => setShopMissionPick(e.target.value)}
                        disabled={shopMissions.length === 0}
                        className="mt-3 w-full h-8 rounded-lg border border-border bg-popover text-popover-foreground px-2 text-[11px] font-bold disabled:opacity-60"
                        aria-label={t('r4.shop.pick_mission', 'Elige la misión a desbloquear')}
                      >
                        {shopMissions.length === 0 ? (
                          <option value="">{t('r4.redeems.no_cooldown', 'No tienes misiones en espera (Olas 1–2 son gratuitas)')}</option>
                        ) : (
                          <>
                            <option value="">{t('r4.shop.pick_mission', 'Elige la misión a desbloquear')}</option>
                            {shopMissions.map((m) => (
                              <option key={m.id} value={m.id}>{m.mission_code || m.title}</option>
                            ))}
                          </>
                        )}
                      </select>
                    )}

                    <Button
                      type="button"
                      size="sm"
                      onClick={() => handleBuyShopItem(item)}
                      disabled={!!busy || (needsSlot && (!shopSlotPick || shopSlots.length === 0)) || (needsMission && !shopMissionPick)}
                      className="mt-3 h-9 w-full bg-gradient-gold-brand text-white font-black text-xs hover:brightness-110"
                    >
                      {busy === `shop:${item.id}` ? <Loader2 size={13} className="animate-spin" /> : <ShoppingBag size={13} className="mr-1.5" />}
                      {t('r4.shop.buy', 'Comprar con Puntos')}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* SYNC-2 (B9) — «Mis Canjes y Beneficios Activos» debajo de la Tienda Digital (0 €/dm² en EA) */}
      {shopEnabled && (
        <section aria-labelledby="r4-redeems" className="rounded-2xl border border-border bg-card p-5 shadow-sm">
          <p id="r4-redeems" className={cn(overlineCls, 'text-[#5b8370] dark:text-[#A3C9A8] mb-1')}>
            <Zap size={13} /> {t('r4.redeems.overline', 'Tu progreso en la tienda')}
          </p>
          <h2 className="text-xl font-extrabold text-[#1A1612] dark:text-[#F4F1EA]">{t('r4.redeems.title', 'Mis canjes y beneficios activos')}</h2>

          {boosts.length === 0 && redemptions.length === 0 ? (
            <p className="text-xs text-muted-foreground border border-dashed border-border rounded-2xl p-4 text-center mt-4">
              {t('r4.redeems.empty', 'Todavía no tienes canjes ni beneficios activos.')}
            </p>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.22em] text-[#5b8370] dark:text-[#A3C9A8] mb-2">
                  {t('r4.redeems.boosts_title', 'Boosts de XP activos')}
                </p>
                {boosts.length === 0 ? (
                  <p className="text-xs text-muted-foreground">—</p>
                ) : (
                  <ul className="space-y-1.5">
                    {boosts.map((b, i) => {
                      const hLeft = Math.max(0, (new Date(b.expires_at).getTime() - Date.now()) / 3600000);
                      return (
                        <li key={`${b.shop_item_id}-${i}`} className="flex items-center gap-2 text-xs border-b border-border/40 pb-1.5">
                          <Zap size={12} className="text-gold shrink-0" />
                          <span className="font-black text-[#2E4F3E] dark:text-[#A3C9A8]">
                            {t('r4.redeems.boost_line', '+{{v}} XP · quedan ~{{h}} h', { v: Number(b.boost_add) || 0, h: Math.round(hLeft) })}
                          </span>
                          <span className="ml-auto text-muted-foreground">{new Date(b.expires_at).toLocaleString()}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.22em] text-[#5b8370] dark:text-[#A3C9A8] mb-2">
                  {t('r4.redeems.list_title', 'Canjes recientes')}
                </p>
                {redemptions.length === 0 ? (
                  <p className="text-xs text-muted-foreground">—</p>
                ) : (
                  <ul className="space-y-1.5 max-h-56 overflow-y-auto custom-scrollbar">
                    {redemptions.map((r) => (
                      <li key={r.id} className="flex items-center gap-3 text-xs border-b border-border/40 pb-1.5">
                        <span className="font-bold text-foreground truncate">{r.title}</span>
                        {r.effect && <span className="text-muted-foreground truncate">{r.effect}</span>}
                        <span className="font-black tabular-nums text-amber-700 dark:text-amber-400 shrink-0">−{formatNumber(Math.abs(r.p))} P</span>
                        <span className="ml-auto text-muted-foreground shrink-0">{new Date(r.date).toLocaleString()}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </section>
      )}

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
              className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-black text-primary-foreground hover:bg-accent hover:text-accent-foreground transition-colors"
            >
              <HeartHandshake size={14} /> {t('phygital.ana.open', '🤝 Myzel-Handschlag')}
            </button>
          </div>
          <LandDollarCard />
        </section>
      </div>

      {/* EA13 — visual 2.5D del micelio retirado de la Billetera (vive en /dashboard/myzel) */}
      {/* <MyzelNetwork3DVisualizer /> */}

      {anaOpen && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm overflow-y-auto">
          <AnastomosePanel onClose={() => setAnaOpen(false)} />
        </div>
      )}
    </div>
  );
}
