/**
 * Fase 4 — Modal de 1 clic: vincular un Land-Dollar físico no asignado
 * (land_dollar_tokens.status = 'POOL') al perfil del padrino vía
 * claim_physical_ld_bundle. Acepta código individual o rango Base62
 * (p. ej. a7X1–a7X5).
 */
import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Banknote, CheckCircle2, Loader2, X } from 'lucide-react';
import { claimPhysicalLdBundle } from '@/services/phygitalService';
import { parseLdRange } from '@/utils/phase4Phygital';
import { useToast } from '@/components/ui/use-toast';

const ClaimPhysicalBundleModal = ({ shortCode, onClaimed, onClose }) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [input, setInput] = useState(shortCode || '');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);

  const codes = useMemo(() => parseLdRange(input), [input]);
  const valid = !!codes && codes.length > 0;

  const handleClaim = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      // El RPC valida POOL por código; un rango se reclama secuencialmente (1 dm² por código)
      const results = [];
      for (const c of codes) {
        // eslint-disable-next-line no-await-in-loop
        const res = await claimPhysicalLdBundle(c);
        results.push({ code: c, ok: !!res?.ok });
      }
      const failed = results.filter((r) => !r.ok);
      if (failed.length > 0) throw new Error(`TOKEN_NOT_IN_POOL: ${failed.map((f) => f.code).join(', ')}`);
      setDone(results);
      toast({
        title: t('phygital.claim.success_title', '¡Land-Dollar vinculado!'),
        description: t('phygital.claim.success_desc', '{{count}} billete(s) asignado(s) a tu perfil de padrino.', { count: results.length }),
        className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
      });
      if (typeof onClaimed === 'function') onClaimed(results);
    } catch (err) {
      toast({
        variant: 'destructive',
        title: t('phygital.claim.error_title', 'No se pudo vincular'),
        description: err?.message || String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="w-full max-w-md rounded-3xl border border-[#2E4F3E] bg-[#1A1612] p-6 sm:p-8 text-[#F4F1EA] shadow-[0_30px_80px_rgba(0,0,0,0.6)] relative">
      <button
        type="button"
        onClick={onClose}
        aria-label={t('common.close', 'Cerrar')}
        className="absolute right-4 top-4 rounded-full p-1.5 text-[#F4F1EA]/50 hover:bg-white/10 hover:text-[#F4F1EA]"
      >
        <X className="w-5 h-5" />
      </button>

      <div className="flex items-center gap-3">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#2E4F3E]/60 border border-[#A3C9A8]/40">
          <Banknote className="w-6 h-6 text-[#A3C9A8]" />
        </div>
        <div>
          <h2 className="text-xl font-black tracking-tight">
            {t('phygital.claim.title', '¿Vincular este Land-Dollar físico a tu perfil?')}
          </h2>
          <p className="text-xs text-[#F4F1EA]/60">
            {t('phygital.claim.subtitle', '1 clic: el billete o fajo queda asignado a tu padrino (1 dm² por código).')}
          </p>
        </div>
      </div>

      {done ? (
        <div className="mt-6 flex flex-col items-center text-center">
          <CheckCircle2 className="w-12 h-12 text-[#A3C9A8]" />
          <p className="mt-3 text-sm font-bold">{t('phygital.claim.done', '{{count}} código(s) vinculado(s).', { count: done.length })}</p>
          <button
            type="button"
            onClick={onClose}
            className="mt-5 rounded-full bg-[#A3C9A8] px-6 py-2.5 text-sm font-black text-[#1A1612] hover:bg-[#F4F1EA]"
          >
            {t('common.continue', 'Continuar')}
          </button>
        </div>
      ) : (
        <>
          <label className="mt-5 block text-[11px] font-bold uppercase tracking-widest text-[#A3C9A8]">
            {t('phygital.claim.code_label', 'Código del billete o rango (p. ej. a7X1–a7X5)')}
          </label>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="a7X1  o  a7X1-a7X5"
            className="mt-2 w-full rounded-xl border border-[#2E4F3E] bg-black/30 px-4 py-3 font-mono text-sm text-[#F4F1EA] placeholder:text-[#F4F1EA]/30 focus:border-[#A3C9A8] focus:outline-none"
          />
          {input && !valid && (
            <p className="mt-2 text-[11px] text-amber-300/90">
              {t('phygital.claim.invalid_range', 'Introduce un código Base62 de 4–5 caracteres o un rango tipo a7X1-a7X5 (máx. 50).')}
            </p>
          )}
          {valid && codes.length > 1 && (
            <p className="mt-2 text-[11px] text-[#A3C9A8]/90">
              {t('phygital.claim.range_info', 'Se vincularán {{count}} billetes: {{from}} … {{to}}', { count: codes.length, from: codes[0], to: codes[codes.length - 1] })}
            </p>
          )}
          <button
            type="button"
            disabled={!valid || busy}
            onClick={handleClaim}
            className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#A3C9A8] px-6 py-3 text-sm font-black text-[#1A1612] transition-all hover:bg-[#F4F1EA] disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Banknote className="w-4 h-4" />}
            {t('phygital.claim.cta', 'Sí, vincular a mi perfil')}
          </button>
        </>
      )}
    </div>
  );
};

export default ClaimPhysicalBundleModal;
