/**
 * Fase 4 — Tarjeta digital Land-Dollar + Pase Wallet + Regulador Stop-Loss.
 *
 * Desbloqueo: Community Nivel >= 2 (>= 40 XP C).
 *  - Tarjeta animada 2,34:1 con QR de www.reforest.al/[nickname] y compartir en 1 clic
 *    (Web Share API, WhatsApp, Telegram, copiar).
 *  - Vista previa estática "Tarjeta Oficial" (logo + QR alto contraste + pie
 *    configurable NICKNAME/FULL_NAME/ANONYMOUS) con descarga PNG de alta
 *    resolución (15 x 6,4 cm) lista para guardar/imprimir; estructura lista
 *    para .pkpass / Google Wallet Pass cuando haya certificados de producción.
 *  - Regulador Stop-Loss (personal_ld_points_cap) en saltos de 100 P con las
 *    3 prioridades: 1. créditos prepagados, 2. cap personal vía LIFO,
 *    3. red de seguridad comunitaria FIFO (cero deudas).
 *  - Botón para vincular billetes físicos de Charge 2 (claim_physical_ld_bundle).
 */
import React, { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QRCodeSVG } from 'qrcode.react';
import html2canvas from 'html2canvas';
import { Share2, MessageCircle, Send, Copy, Download, Banknote, ShieldCheck, CheckCircle2, Lock, Wallet, Loader2 } from 'lucide-react';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useFinancial } from '@/contexts/FinancialContext';
import { useToast } from '@/components/ui/use-toast';
import { updatePersonalLdCap, updateWalletDisplayNameMode } from '@/services/phygitalService';
import { generateWalletPass } from '@/services/phase8Service';
import {
  LAND_DOLLAR_ASPECT, STOP_LOSS_STEPS, stopLossCascade,
  shortLinkFor, buildShareTargets, walletDisplayName, WALLET_NAME_MODES,
} from '@/utils/phase4Phygital';
import ClaimPhysicalBundleModal from '@/components/myzel/ClaimPhysicalBundleModal';
import logoReforestal from '@/assets/icons/logo-dorado.png';

const LandDollarCard = () => {
  const { t } = useTranslation();
  const { profile } = useAuth();
  const { toast } = useToast();
  const {
    pillarLevels, prepaidLdCredits, personalLdPointsCap, walletDisplayNameMode, nickname, refreshFinancials,
  } = useFinancial();

  const communityLevel = Number(pillarLevels?.C) || 1;
  const unlocked = communityLevel >= 2; // >= 40 XP C

  const code = nickname || profile?.referral_code || '';
  const link = shortLinkFor(code || 'start'); // Fase 10: https://www.reforest.al/[nickname]
  const fullUrl = /^https?:\/\//i.test(link) ? link : `https://${link}`;

  const [copied, setCopied] = useState(false);
  const [cap, setCap] = useState(Number(personalLdPointsCap) || 0);
  const [nameMode, setNameMode] = useState(walletDisplayNameMode || 'NICKNAME');
  const [saving, setSaving] = useState(false);
  const [claimOpen, setClaimOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [passBusy, setPassBusy] = useState(null); // 'APPLE' | 'GOOGLE' | null
  const [passNote, setPassNote] = useState(null);
  const cardRef = useRef(null);

  const cascadeMode = useMemo(
    () => stopLossCascade({ prepaid: Number(prepaidLdCredits) || 0, cap, wallet: 0 }),
    [prepaidLdCredits, cap],
  );

  const displayName = walletDisplayName({ name: profile?.name, nickname: code }, nameMode);

  const handleShare = async () => {
    const targets = buildShareTargets(fullUrl);
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Reforestal eG — Mi Land-Dollar', text: fullUrl, url: fullUrl });
        return;
      } catch { /* usuario cancela o no soportado: sigue con los botones */ }
    }
    try { await navigator.clipboard.writeText(fullUrl); setCopied(true); window.setTimeout(() => setCopied(false), 1500); } catch { /* noop */ }
  };

  const openTarget = (kind) => {
    const targets = buildShareTargets(fullUrl);
    if (kind === 'copy') {
      navigator.clipboard?.writeText(targets.copy).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500); }).catch(() => {});
    } else {
      window.open(targets[kind], '_blank', 'noopener,noreferrer');
    }
  };

  const handleCapChange = async (value) => {
    const next = Math.max(0, Math.round(value / 100) * 100);
    setCap(next);
    if (!profile?.id) return;
    setSaving(true);
    try {
      await updatePersonalLdCap(profile.id, next);
      toast({ title: t('phygital.card.cap_saved', 'Stop-Loss guardado: {{cap}} P', { cap: next }), className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]' });
      if (typeof refreshFinancials === 'function') await refreshFinancials();
    } catch (err) {
      toast({ variant: 'destructive', title: t('phygital.card.cap_error', 'No se pudo guardar el Stop-Loss'), description: err?.message || String(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleNameMode = async (mode) => {
    setNameMode(mode);
    if (!profile?.id) return;
    try {
      await updateWalletDisplayNameMode(profile.id, mode);
      if (typeof refreshFinancials === 'function') await refreshFinancials();
    } catch (err) {
      console.warn('[LandDollarCard] name mode:', err?.message || err);
    }
  };

  // Fase 8 — pase nativo Apple Wallet (.pkpass) / Google Wallet (URL firmada)
  const handleWalletPass = async (provider) => {
    if (passBusy) return;
    setPassBusy(provider);
    try {
      const res = await generateWalletPass();
      if (res?.configured === false || (!res?.apple?.available && !res?.google?.available)) {
        setPassNote(t('phase8.pass_not_configured', 'Los certificados nativos (APPLE_PASS_CERT_PEM / GOOGLE_WALLET_SERVICE_ACCOUNT) aún no están cargados: usa la descarga PNG 15×6,4 cm de abajo.'));
        toast({
          title: t('phase8.pass_manifest_only', 'Pase en modo manifiesto'),
          description: t('phase8.pass_manifest_only_desc', 'Se generó el manifiesto firmado; la tarjeta PNG de alta resolución está lista para descargar.'),
        });
        return;
      }
      if (provider === 'APPLE' && res?.apple?.available && res.apple.pkpassBase64) {
        const bin = atob(res.apple.pkpassBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const blob = new Blob([bytes], { type: 'application/vnd.apple.pkpass' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = res.apple.filename || `Reforestal-LandDollar-${code || 'rfrst'}.pkpass`;
        a.click();
        URL.revokeObjectURL(a.href);
        setPassNote(t('phase8.pass_apple_ok', 'Pase .pkpass descargado — ábrelo para añadirlo a Apple Wallet.'));
      } else if (provider === 'GOOGLE' && res?.google?.available && res.google.saveUrl) {
        window.open(res.google.saveUrl, '_blank', 'noopener,noreferrer');
        setPassNote(t('phase8.pass_google_ok', 'Abriendo Google Wallet — guarda la tarjeta en tu móvil.'));
      } else {
        setPassNote(t('phase8.pass_provider_unavailable', 'Este proveedor aún no tiene certificado configurado; prueba el otro o descarga el PNG.'));
      }
    } catch (err) {
      toast({ variant: 'destructive', title: t('phase8.pass_error', 'No se pudo generar el pase'), description: err?.message || String(err) });
    } finally {
      setPassBusy(null);
    }
  };

  const handleDownloadPng = async () => {
    if (!cardRef.current || downloading) return;
    setDownloading(true);
    try {
      // Alta resolución: 15 cm a 300 dpi = ~1772 px de ancho (2,34:1)
      const canvas = await html2canvas(cardRef.current, { scale: 4, backgroundColor: '#1A1612', useCORS: true });
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = `LandDollar_${code || 'rfrst'}_15x6.4cm.png`;
      a.click();
    } catch (err) {
      toast({ variant: 'destructive', title: t('phygital.card.png_error', 'No se pudo generar el PNG'), description: err?.message || String(err) });
    } finally {
      setDownloading(false);
    }
  };

  if (!unlocked) {
    return (
      <section className="rounded-2xl border border-dashed border-[#2E4F3E] dark:border-[#2E4F3E] border-[#4E614E] bg-[#1A1612]/40 dark:bg-[#1A1612]/40 bg-[#243524]/30 p-6 text-center">
        <Lock className="mx-auto w-6 h-6 text-[#A3C9A8]/70" />
        <p className="mt-2 text-sm font-bold text-[#1A1612] dark:text-[#F4F1EA]">
          {t('phygital.card.locked_title', 'Tu Land-Dollar digital se desbloquea en Community Nivel 2 (40 XP)')}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {t('phygital.card.locked_body', 'Nivel C actual: {{level}}. Completa misiones para abrir tu tarjeta y tu pase wallet.', { level: communityLevel })}
        </p>
      </section>
    );
  }

  return (
    <section className="space-y-4">
      {/* Tarjeta animada 2,34:1 */}
      <div className="relative mx-auto w-full max-w-xl">
        <div className="absolute -inset-3 rounded-[1.8rem] bg-[#A3C9A8]/10 blur-xl pointer-events-none" aria-hidden="true" />
        <div
          ref={cardRef}
          className="tilt-card relative overflow-hidden rounded-2xl border border-[#A3C9A8]/50 bg-gradient-to-br from-[#1A1612] via-[#2E4F3E] to-[#1A1612] dark:from-[#1A1612] dark:via-[#2E4F3E] dark:to-[#1A1612] from-[#243524] via-[#4E614E] to-[#243524] p-4 text-[#F4F1EA] shadow-[0_20px_60px_rgba(0,0,0,0.45)]"
          style={{ aspectRatio: `${LAND_DOLLAR_ASPECT} / 1` }}
        >
          <div className="flex h-full items-center gap-4">
            <div className="flex flex-col items-center gap-1.5 shrink-0">
              <img src={logoReforestal} alt="Reforestal eG" className="h-8 w-8 rounded-full object-contain" />
              <div className="rounded-lg bg-[#F4F1EA] p-1.5">
                <QRCodeSVG value={fullUrl} size={72} level="H" includeMargin={false} />
              </div>
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[9px] font-black uppercase tracking-[0.28em] text-[#A3C9A8]">Reforestal eG · Land-Dollar</p>
              <p className="mt-1 truncate text-lg font-black leading-tight">{displayName}</p>
              <p className="truncate font-mono text-[11px] text-[#F4F1EA]/70">{link}</p>
              <p className="mt-1 text-[10px] uppercase tracking-widest text-[#F4F1EA]/50">IN SOIL WE TRUST · 1 dm²</p>
            </div>
          </div>
        </div>
      </div>

      {/* Compartir en 1 clic */}
      <div className="flex flex-wrap items-center justify-center gap-2">
        <button type="button" onClick={handleShare} className="inline-flex items-center gap-1.5 rounded-full bg-[#2E4F3E] px-4 py-2 text-xs font-black text-[#F4F1EA] hover:bg-[#A3C9A8] hover:text-[#1A1612]">
          <Share2 className="w-3.5 h-3.5" /> {t('phygital.card.share', 'Compartir')}
        </button>
        <button type="button" onClick={() => openTarget('whatsapp')} aria-label="WhatsApp" className="rounded-full border border-[#2E4F3E] p-2 text-[#2E4F3E] hover:bg-[#A3C9A8]/20 dark:text-[#A3C9A8]"><MessageCircle className="w-4 h-4" /></button>
        <button type="button" onClick={() => openTarget('telegram')} aria-label="Telegram" className="rounded-full border border-[#2E4F3E] p-2 text-[#2E4F3E] hover:bg-[#A3C9A8]/20 dark:text-[#A3C9A8]"><Send className="w-4 h-4" /></button>
        <button type="button" onClick={() => openTarget('copy')} aria-label={t('phygital.card.copy', 'Copiar enlace')} className="inline-flex items-center gap-1.5 rounded-full border border-[#2E4F3E] px-4 py-2 text-xs font-black text-[#2E4F3E] hover:bg-[#A3C9A8]/20 dark:text-[#A3C9A8]">
          {copied ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? t('common.copied', 'Copiado') : t('phygital.card.copy', 'Copiar enlace')}
        </button>
      </div>

      {/* Tarjeta oficial / Pase Wallet */}
      <div className="rounded-2xl border border-border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[10px] font-black uppercase tracking-[0.22em] text-[#2E4F3E] dark:text-[#A3C9A8]">
            {t('phygital.card.pass_title', 'Tarjeta oficial para smartphone / wallet')}
          </p>
          <div className="flex gap-1 rounded-full border border-border p-0.5">
            {WALLET_NAME_MODES.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => handleNameMode(m)}
                className={`rounded-full px-2.5 py-1 text-[9px] font-black uppercase tracking-wider transition-colors ${nameMode === m ? 'bg-[#2E4F3E] text-[#F4F1EA]' : 'text-muted-foreground hover:bg-muted'}`}
              >
                {m === 'NICKNAME' ? '@apodo' : m === 'FULL_NAME' ? t('phygital.card.full_name', 'Nombre') : t('phygital.card.anonymous', 'Anónimo')}
              </button>
            ))}
          </div>
        </div>

        {/* Vista previa estática purista — estructura lista para .pkpass / Google Wallet */}
        <div className="mx-auto mt-3 w-full max-w-sm rounded-xl border border-[#1A1612]/15 bg-[#F4F1EA] p-3 text-[#1A1612] shadow-sm" data-wallet-pass="reforestal-ld-v1">
          <div className="flex items-center gap-2">
            <img src={logoReforestal} alt="" className="h-7 w-7 rounded-full object-contain" />
            <div>
              <p className="text-[11px] font-black leading-none">Reforestal eG</p>
              <p className="text-[8px] uppercase tracking-widest text-[#1A1612]/60">Land-Dollar · 1 dm²</p>
            </div>
          </div>
          <div className="mt-2 flex justify-center rounded-lg bg-white p-2">
            <QRCodeSVG value={fullUrl} size={110} level="H" includeMargin={false} fgColor="#1A1612" />
          </div>
          <p className="mt-2 text-center text-[10px] font-bold">{displayName}</p>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleWalletPass('APPLE')}
            disabled={!!passBusy}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#1A1612] px-4 py-2 text-xs font-black text-[#F4F1EA] hover:bg-[#2E4F3E] disabled:opacity-50"
          >
            {passBusy === 'APPLE' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wallet className="w-3.5 h-3.5" />}
            {t('phase8.pass_apple_cta', 'Añadir a Apple Wallet')}
          </button>
          <button
            type="button"
            onClick={() => handleWalletPass('GOOGLE')}
            disabled={!!passBusy}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#2E4F3E] px-4 py-2 text-xs font-black text-[#2E4F3E] hover:bg-[#A3C9A8]/20 dark:text-[#A3C9A8] disabled:opacity-50"
          >
            {passBusy === 'GOOGLE' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wallet className="w-3.5 h-3.5" />}
            {t('phase8.pass_google_cta', 'Añadir a Google Wallet')}
          </button>
          <button
            type="button"
            onClick={handleDownloadPng}
            disabled={downloading}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#2E4F3E] px-4 py-2 text-xs font-black text-[#F4F1EA] hover:bg-[#1A1612] disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            {downloading ? t('phygital.card.generating', 'Generando…') : t('phygital.card.png_cta', 'Descargar PNG 15×6,4 cm')}
          </button>
          <p className="text-[10px] text-muted-foreground">
            {passNote || t('phygital.card.pass_note', 'Lista para guardar/imprimir. .pkpass / Google Wallet Pass se activan con los certificados de producción.')}
          </p>
        </div>
      </div>

      {/* Regulador Stop-Loss */}
      <div className="rounded-2xl border border-border bg-card p-4 sm:p-5">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#2E4F3E] dark:text-[#A3C9A8]" />
          <p className="text-[10px] font-black uppercase tracking-[0.22em] text-[#2E4F3E] dark:text-[#A3C9A8]">
            {t('phygital.card.stoploss_title', 'Regulador Stop-Loss — tu límite personal de Land-Dollar')}
          </p>
        </div>
        <p className="mt-2 text-2xl font-black tabular-nums">{cap} P</p>
        <input
          type="range"
          min={0}
          max={3000}
          step={100}
          value={cap}
          onChange={(e) => handleCapChange(Number(e.target.value))}
          aria-label={t('phygital.card.stoploss_slider', 'Stop-Loss en saltos de 100 puntos')}
          className="mt-2 w-full accent-[#2E4F3E]"
        />
        <div className="mt-1 flex justify-between text-[9px] font-bold uppercase tracking-wider text-muted-foreground">
          {STOP_LOSS_STEPS.filter((_, i) => i % 5 === 0).map((s) => <span key={s}>{s}</span>)}
        </div>
        <ol className="mt-3 space-y-1.5 text-[11px] leading-snug text-muted-foreground">
          <li><strong className="text-foreground">1.</strong> {t('phygital.card.priority1', 'Créditos prepagados (prepaid) — primero.')} {Number(prepaidLdCredits) > 0 && <span className="font-bold text-[#2E4F3E] dark:text-[#A3C9A8]">({prepaidLdCredits} activos)</span>}</li>
          <li><strong className="text-foreground">2.</strong> {t('phygital.card.priority2', 'Tu reserva personal de puntos (este regulador, saltos de 100 P).')} <span className="font-semibold">{cascadeMode === 'points_cap' ? t('phygital.card.mode_active', '(modo activo ahora)') : ''}</span></li>
          <li><strong className="text-foreground">3.</strong> {t('phygital.card.priority3', 'Red de seguridad comunitaria — cero deudas.')}</li>
        </ol>
        {saving && <p className="mt-2 text-[10px] font-bold uppercase tracking-widest text-[#A3C9A8]">{t('common.saving', 'Guardando…')}</p>}
      </div>

      {/* Vincular billete físico Charge 2 */}
      <div className="rounded-2xl border border-dashed border-[#2E4F3E] p-4 text-center">
        <button
          type="button"
          onClick={() => setClaimOpen(true)}
          className="inline-flex items-center gap-2 rounded-full border border-[#2E4F3E] px-5 py-2.5 text-xs font-black text-[#2E4F3E] hover:bg-[#A3C9A8]/20 dark:text-[#A3C9A8]"
        >
          <Banknote className="w-4 h-4" />
          {t('phygital.card.claim_physical', 'Vincular billete físico (Charge 2)')}
        </button>
      </div>

      {claimOpen && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <ClaimPhysicalBundleModal
            shortCode=""
            onClose={() => setClaimOpen(false)}
            onClaimed={() => { setClaimOpen(false); if (typeof refreshFinancials === 'function') refreshFinancials(); }}
          />
        </div>
      )}
    </section>
  );
};

export default LandDollarCard;
