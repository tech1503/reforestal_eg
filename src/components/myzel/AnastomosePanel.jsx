/**
 * Fase 4 — Interfaz completa de Anastomose ("🤝 Myzel-Handschlag").
 *
 *  - Emisor: QR personal + enlace corto, ventana en vivo de 60 s y escucha
 *    realtime sobre anastomosis_log (pop-up inmediato con cuenta regresiva).
 *  - Confirmación Nivel 1 (≤ 60 s): 1 clic → confirm_anastomosis sin reto.
 *  - Confirmación Nivel 2 (> 60 s, anti-screenshot): pregunta MC de 3 opciones
 *    vía get_anastomosis_challenge; la respuesta se valida en servidor (SHA-256).
 *  - Panel de balance "3 + 27" + pair-cooldown de 30 días.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QRCodeSVG } from 'qrcode.react';
import { HeartHandshake, Loader2, ShieldCheck, Timer, X, CheckCircle2, Copy, Link2 } from 'lucide-react';
import { supabase } from '@/lib/customSupabaseClient';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useToast } from '@/components/ui/use-toast';
import {
  initiateAnastomosis, confirmAnastomosis, getAnastomosisChallenge, fetchAnastomosisBalance, resolveQrCode, fetchPartnerPublicMeta,
} from '@/services/phygitalService';
import {
  ANASTOMOSIS_WINDOW_S, anastomosisScale, challengeRequired, shortLinkFor, normalizeQrCode,
} from '@/utils/phase4Phygital';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { anastomosisRules, anastomosisScaleCfg } from '@/utils/phase95SystemConfig';

const AnastomosePanel = ({ initialPartnerId = null, initialPartnerCode = null, onClose = null }) => {
  const { t } = useTranslation();
  const { user, profile } = useAuth();
  const { toast } = useToast();
  // Fase 9.5 — ventana TOTP, cooldown y escala 3+27 en vivo desde anastomose_rules
  const { config } = useSystemConfig();
  const anaRules = anastomosisRules(config);
  const WINDOW_S = anaRules.windowS;
  const COOLDOWN_DAYS = anaRules.cooldownDays;

  // Fase 10: shortLinkFor ya devuelve la URL absoluta https://www.reforest.al/[nickname]
  const myLink = shortLinkFor(profile?.nickname || profile?.referral_code || (user?.id ? user.id.slice(0, 8) : 'start'));
  const myLinkUrl = /^https?:\/\//i.test(myLink) ? myLink : `https://${myLink}`;

  const [partnerId, setPartnerId] = useState(initialPartnerId);
  const [partnerMeta, setPartnerMeta] = useState(null);
  const [pendingPair, setPendingPair] = useState(null); // { partnerId, scanInitiatedAt, initiatedByMe }
  const [countdown, setCountdown] = useState(WINDOW_S);
  const [busy, setBusy] = useState(false);
  const [completed, setCompleted] = useState(null);
  const [challenge, setChallenge] = useState(null); // { question, options }
  const [challengeAnswer, setChallengeAnswer] = useState(null);
  const [balance, setBalance] = useState({ monthCount: 0, rows: [], pending: [], cooldowns: [] });
  const [copied, setCopied] = useState(false);
  const timers = useRef([]);

  const clearTimers = () => { timers.current.forEach((id) => window.clearInterval(id)); timers.current = []; };

  const refreshBalance = useCallback(async () => {
    if (!user?.id) return;
    try {
      const b = await fetchAnastomosisBalance(user.id);
      setBalance(b);
    } catch (err) {
      console.warn('[Anastomose] balance no disponible:', err?.message || err);
    }
  }, [user?.id]);

  // Resolver código de par (www.reforest.al/[nickname] o an_...) a user_id
  const resolvePartner = useCallback(async (code) => {
    const res = await resolveQrCode(code);
    if (res?.type === 'nickname' && res.user_id) {
      setPartnerId(res.user_id);
      const meta = await fetchPartnerPublicMeta(res.user_id).catch(() => null);
      setPartnerMeta(meta);
      return res.user_id;
    }
    throw new Error('PARTNER_NOT_FOUND');
  }, []);

  useEffect(() => {
    if (initialPartnerCode && !initialPartnerId) {
      resolvePartner(initialPartnerCode).catch((err) => toast({ variant: 'destructive', title: 'Anastomose', description: err?.message || String(err) }));
    } else if (initialPartnerId) {
      fetchPartnerPublicMeta(initialPartnerId).then(setPartnerMeta).catch(() => null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPartnerId, initialPartnerCode]);

  // Cargar balance + realtime sobre anastomosis_log
  useEffect(() => {
    if (!user?.id) return undefined;
    refreshBalance();
    const channel = supabase
      .channel(`anastomosis_${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'anastomosis_log' }, (payload) => {
        const row = payload.new || {};
        const involvesMe = row.user_a_id === user.id || row.user_b_id === user.id;
        if (!involvesMe) return;
        refreshBalance();
        if (row.status === 'PENDING_CONFIRMATION' && row.initiated_by_user_id !== user.id) {
          const partner = row.user_a_id === user.id ? row.user_b_id : row.user_a_id;
          setPendingPair({ partnerId: partner, scanInitiatedAt: row.scan_initiated_at, initiatedByMe: false });
          fetchPartnerPublicMeta(partner).then(setPartnerMeta).catch(() => null);
        }
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); clearTimers(); };
  }, [user?.id, refreshBalance]);

  // Cuenta regresiva de la ventana de 60 s
  useEffect(() => {
    if (!pendingPair?.scanInitiatedAt) return undefined;
    const tick = () => {
      const elapsed = (Date.now() - new Date(pendingPair.scanInitiatedAt).getTime()) / 1000;
      const left = Math.max(0, Math.round(WINDOW_S - elapsed));
      setCountdown(left);
      if (challengeRequired(elapsed, WINDOW_S) && !challenge && pendingPair.partnerId) {
        // >60 s: pedir el reto de seguridad (3 opciones, sin respuesta correcta expuesta)
        getAnastomosisChallenge(pendingPair.partnerId)
          .then((c) => { if (c?.challenge_required) setChallenge({ question: c.question, options: c.options || [] }); })
          .catch(() => {});
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    timers.current.push(id);
    return () => window.clearInterval(id);
  }, [pendingPair, challenge]);

  const handleInitiate = async () => {
    if (!partnerId || busy) return;
    setBusy(true);
    try {
      const res = await initiateAnastomosis(partnerId);
      setPendingPair({ partnerId, scanInitiatedAt: new Date().toISOString(), initiatedByMe: true });
      setChallenge(null);
      setCompleted(null);
      toast({
        title: t('phygital.ana.initiated', '🤝 Solicitud enviada — ventana de {{windowS}} segundos', { windowS: WINDOW_S }),
        className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
      });
      await refreshBalance();
      return res;
    } catch (err) {
      toast({ variant: 'destructive', title: t('phygital.ana.error', 'No se pudo iniciar'), description: err?.message || String(err) });
    } finally {
      setBusy(false);
    }
    return null;
  };

  const handleConfirm = async () => {
    if (!pendingPair?.partnerId || busy) return;
    setBusy(true);
    try {
      const elapsedS = (Date.now() - new Date(pendingPair.scanInitiatedAt).getTime()) / 1000;
      const needChallenge = challengeRequired(elapsedS, WINDOW_S);
      if (needChallenge && !challengeAnswer) {
        toast({ variant: 'destructive', title: t('phygital.ana.challenge_needed', 'Elige una opción de seguridad'), description: t('phygital.ana.challenge_needed_desc', 'La ventana de {{windowS}} s expiró: confirma con la pregunta de seguridad.', { windowS: WINDOW_S }) });
        return;
      }
      const res = await confirmAnastomosis(pendingPair.partnerId, needChallenge ? challengeAnswer : null);
      setCompleted(res);
      setPendingPair(null);
      setChallenge(null);
      setChallengeAnswer(null);
      navigator.vibrate?.(60);
      toast({
        title: t('phygital.ana.completed', '🤝 ¡Apretón de manos confirmado! Luminosidad al 100%.'),
        description: t('phygital.ana.reward', '+{{p}} P · +{{xp}} XP C', { p: res?.actor_points ?? 0, xp: res?.xp_c ?? 0 }),
        className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
      });
      await refreshBalance();
    } catch (err) {
      toast({ variant: 'destructive', title: t('phygital.ana.confirm_error', 'Confirmación fallida'), description: err?.message || String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(myLinkUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard no disponible */ }
  };

  const scale = useMemo(() => anastomosisScaleCfg(config, balance.monthCount), [config, balance.monthCount]);
  const partnerName = partnerMeta ? (partnerMeta.nickname ? `@${partnerMeta.nickname}` : (partnerMeta.name || '').split(' ')[0] || 'par') : null;

  return (
    <div className="w-full max-w-lg rounded-3xl border border-[#4E614E] dark:border-[#2E4F3E] bg-[#243524] dark:bg-[#1A1612] p-5 sm:p-7 text-[#F4F1EA] shadow-[0_30px_80px_rgba(0,0,0,0.6)] relative max-h-[92vh] overflow-y-auto">
      {onClose && (
        <button type="button" onClick={onClose} aria-label={t('common.close', 'Cerrar')} className="absolute right-4 top-4 rounded-full p-1.5 text-[#F4F1EA]/50 hover:bg-white/10 hover:text-[#F4F1EA]">
          <X className="w-5 h-5" />
        </button>
      )}

      <div className="flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#2E4F3E]/60 border border-[#A3C9A8]/40">
          <HeartHandshake className="w-5 h-5 text-[#A3C9A8]" />
        </div>
        <div>
          <h2 className="text-lg sm:text-xl font-black tracking-tight">{t('phygital.ana.title', '🤝 Myzel-Handschlag')}</h2>
          <p className="text-[11px] text-[#F4F1EA]/60">{t('phygital.ana.subtitle', 'Conecta 1:1 con otro socio — ventana de {{windowS}} segundos', { windowS: WINDOW_S })}</p>
        </div>
      </div>

      {/* Emisor: QR + enlace */}
      <div className="mt-5 flex items-center gap-4 rounded-2xl border border-white/10 bg-black/25 p-4">
        <div className="rounded-xl bg-[#F4F1EA] p-2 shrink-0">
          <QRCodeSVG value={myLinkUrl} size={84} level="M" includeMargin={false} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-bold uppercase tracking-widest text-[#A3C9A8]">{t('phygital.ana.my_link', 'Tu enlace de videollamada 1:1')}</p>
          <p className="mt-1 truncate font-mono text-sm font-bold text-[#F4F1EA]">{myLink}</p>
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={handleCopy} className="inline-flex items-center gap-1.5 rounded-full border border-[#A3C9A8]/40 bg-[#A3C9A8]/10 px-3 py-1.5 text-[11px] font-bold text-[#A3C9A8] hover:bg-[#A3C9A8]/20">
              {copied ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? t('common.copied', 'Copiado') : t('phygital.ana.copy', 'Copiar')}
            </button>
            <a href={myLinkUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-3 py-1.5 text-[11px] font-bold text-[#F4F1EA]/80 hover:bg-white/10">
              <Link2 className="w-3.5 h-3.5" /> www.reforest.al
            </a>
          </div>
        </div>
      </div>

      {/* Iniciar con un par (por código) */}
      <div className="mt-4 flex gap-2">
        <input
          id="ana-partner-code"
          placeholder={t('phygital.ana.partner_placeholder', 'Apodo del par (www.reforest.al/apodo)')}
          className="flex-1 rounded-xl border border-[#2E4F3E] bg-black/30 px-3.5 py-2.5 text-sm text-[#F4F1EA] placeholder:text-[#F4F1EA]/30 focus:border-[#A3C9A8] focus:outline-none"
          onKeyDown={(e) => { if (e.key === 'Enter') resolvePartner(normalizeQrCode(e.currentTarget.value)).catch(() => {}); }}
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            const el = document.getElementById('ana-partner-code');
            if (el?.value) resolvePartner(normalizeQrCode(el.value)).catch((err) => toast({ variant: 'destructive', description: err?.message || String(err) }));
          }}
          className="rounded-xl bg-[#2E4F3E] px-4 text-sm font-black text-[#F4F1EA] hover:bg-[#A3C9A8] hover:text-[#1A1612] disabled:opacity-50"
        >
          {t('phygital.ana.resolve', 'Buscar')}
        </button>
        <button
          type="button"
          disabled={!partnerId || busy}
          onClick={handleInitiate}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#A3C9A8] px-4 text-sm font-black text-[#1A1612] hover:bg-[#F4F1EA] disabled:opacity-50"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <HeartHandshake className="w-4 h-4" />}
          {t('phygital.ana.initiate', 'Iniciar ({{windowS}} s)', { windowS: WINDOW_S })}
        </button>
      </div>

      {/* Pop-up inmediato de ventana en vivo */}
      {pendingPair && (
        <div className="mt-4 rounded-2xl border border-[#A3C9A8]/50 bg-[#2E4F3E]/30 p-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-black">
              {pendingPair.initiatedByMe
                ? t('phygital.ana.waiting', '🤝 {{partner}} debe confirmar — ventana en vivo', { partner: partnerName || '…' })
                : t('phygital.ana.incoming', '🤝 {{partner}} quiere conectarse contigo — ¿confirmar ahora?', { partner: partnerName || '…' })}
            </p>
            <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-black tabular-nums ${countdown > 0 ? 'bg-[#A3C9A8]/15 text-[#A3C9A8] border border-[#A3C9A8]/40' : 'bg-amber-500/15 text-amber-300 border border-amber-400/40'}`}>
              <Timer className="w-3.5 h-3.5" /> {countdown}s
            </span>
          </div>

          {countdown <= 0 && challenge && (
            <div className="mt-3 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3">
              <p className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-widest text-amber-300">
                <ShieldCheck className="w-3.5 h-3.5" /> {t('phygital.ana.challenge_title', 'Pregunta de seguridad (anti-screenshot)')}
              </p>
              <p className="mt-1.5 text-sm font-bold">{challenge.question}</p>
              <div className="mt-2 grid gap-2">
                {(challenge.options || []).map((opt) => (
                  <button
                    key={String(opt)}
                    type="button"
                    onClick={() => setChallengeAnswer(String(opt))}
                    className={`rounded-lg border px-3 py-2 text-left text-sm font-semibold transition-colors ${challengeAnswer === String(opt) ? 'border-[#A3C9A8] bg-[#A3C9A8]/20 text-[#F4F1EA]' : 'border-white/15 bg-black/20 text-[#F4F1EA]/75 hover:border-[#A3C9A8]/50'}`}
                  >
                    {String(opt)}
                  </button>
                ))}
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={busy || (countdown <= 0 && challenge && !challengeAnswer)}
            onClick={handleConfirm}
            className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#A3C9A8] px-5 py-2.5 text-sm font-black text-[#1A1612] hover:bg-[#F4F1EA] disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <HeartHandshake className="w-4 h-4" />}
            {countdown > 0
              ? t('phygital.ana.confirm_fast', 'Confirmar ahora (1 clic)')
              : t('phygital.ana.confirm_challenge', 'Confirmar con respuesta de seguridad')}
          </button>
        </div>
      )}

      {completed && (
        <div className="mt-4 flex items-center gap-3 rounded-2xl border border-[#A3C9A8]/50 bg-[#2E4F3E]/30 p-4">
          <CheckCircle2 className="w-8 h-8 text-[#A3C9A8] shrink-0" />
          <div>
            <p className="text-sm font-black">{t('phygital.ana.done_title', '¡Raíces entrelazadas! Luminosidad 100%.')}</p>
            <p className="text-xs text-[#F4F1EA]/70">
              {t('phygital.ana.done_body', '+{{p}} P para ti · +{{np}} P para tu par · +{{xp}} XP C', { p: completed.actor_points ?? 0, np: completed.network_points ?? 0, xp: completed.xp_c ?? 0 })}
              {completed.cooldown_active ? ` · ${t('phygital.ana.cooldown', 'pair-cooldown {{days}} días activo', { days: COOLDOWN_DAYS })}` : ''}
            </p>
          </div>
        </div>
      )}

      {/* Panel de balance 3 + 27 */}
      <div className="mt-5 rounded-2xl border border-white/10 bg-black/25 p-4">
        <p className="text-[10px] font-black uppercase tracking-widest text-[#A3C9A8]">
          {t('phygital.ana.balance_title', 'Balance del mes — escala “3 + 27”')}
        </p>
        <p className="mt-1 text-sm font-bold">
          {t('phygital.ana.balance_count', 'Apretones este mes: {{n}} → tier {{tier}}', { n: balance.monthCount, tier: scale.tier })}
        </p>
        <div className="mt-2 grid grid-cols-3 gap-2 text-center text-[11px]">
          {[
            { tier: `1-${anaRules.tier1.maxCount}`, p: `+${anaRules.tier1.points} P`, xp: `+${anaRules.tier1.xpC} XP C` },
            { tier: `${anaRules.tier1.maxCount + 1}-${anaRules.tier2.maxCount}`, p: `+${anaRules.tier2.points} P`, xp: `+${anaRules.tier2.xpC} XP C` },
            { tier: `${anaRules.tier2.maxCount + 1}+`, p: `+0 P`, xp: `+${anaRules.tier3.xpC} XP C` },
          ].map((row) => (
            <div key={row.tier} className={`rounded-lg border px-2 py-2 ${scale.tier === row.tier ? 'border-[#A3C9A8]/60 bg-[#A3C9A8]/10' : 'border-white/10 bg-black/20 opacity-70'}`}>
              <p className="font-black text-[#A3C9A8]">{row.tier}</p>
              <p className="mt-0.5 font-semibold text-[#F4F1EA]/80">{row.p}</p>
              <p className="text-[#F4F1EA]/60">{row.xp}</p>
            </div>
          ))}
        </div>
        {balance.cooldowns.length > 0 && (
          <p className="mt-2 text-[11px] text-amber-200/80">
            {t('phygital.ana.cooldown_note', 'Stammtisch-Refresh: cooldown de {{days}} días activo con {{n}} par(es).', { n: balance.cooldowns.length, days: COOLDOWN_DAYS })}
          </p>
        )}
      </div>
    </div>
  );
};

export default AnastomosePanel;
