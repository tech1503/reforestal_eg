/**
 * FASE 10 — Hook de atribución QR para las páginas phygital de
 * www.reforest.al/[slug]: resuelve el código contra el motor real
 * (resolve_qr_code → campaigns_and_events / profiles / land_dollar_tokens),
 * persiste la atribución en sessionStorage/localStorage y devuelve la
 * resolución para que la página muestre el titular de campaña.
 */
import { useEffect, useState } from 'react';
import { resolveQrCode, logQrScan } from '@/services/phygitalService';
import { normalizeQrCode, persistAttribution } from '@/utils/phase4Phygital';

export const useQrAttribution = (code) => {
  const [resolved, setResolved] = useState(null);

  useEffect(() => {
    const c = normalizeQrCode(code);
    if (!c) return undefined;
    let cancelled = false;
    persistAttribution(c, null);
    logQrScan(c); // ea11: escaneo dinámico sin bloquear el render
    resolveQrCode(c)
      .then((r) => {
        if (cancelled) return;
        setResolved(r || null);
        persistAttribution(c, r || null);
      })
      .catch(() => { /* código desconocido: la Golden Hour genérica asume la atribución */ });
    return () => { cancelled = true; };
  }, [code]);

  return resolved;
};

export default useQrAttribution;
