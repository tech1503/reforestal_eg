/**
 * Fase 4/10 — Router universal www.reforest.al/[code] conectado a resolve_qr_code.
 *
 * Rutas soportadas: /:code (raíz), /r/:code, ruta legacy de dominio corto, /anastomose/:slug y ?ref=...
 *
 *  - Visitante NO autenticado (nickname / start / campaign / short_code):
 *    persiste la atribución en sessionStorage/localStorage y redirige en
 *    <500 ms a la Pantalla 1 de la Golden Hour.
 *  - Socio autenticado + billete físico POOL (land_dollar_tokens.status='POOL'):
 *    modal de 1 clic para vincular vía claim_physical_ld_bundle (código
 *    individual o rango Base62 p. ej. a7X1–a7X5).
 *  - Socio autenticado escanea a otro socio: ambos Community Nivel >= 4
 *    (>= 250 XP) => flujo Anastomose (initiate_anastomosis); si alguno tiene
 *    Nivel C < 4 => tarjeta motivadora con progreso hacia los 250 XP.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useNavigate, useSearchParams, Navigate } from 'react-router-dom';
import { Loader2, HeartHandshake, Sprout, AlertCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { supabase } from '@/lib/customSupabaseClient';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useFinancial } from '@/contexts/FinancialContext';
import { resolveQrCode } from '@/services/phygitalService';
import {
  normalizeQrCode, resolveQrRoute, persistAttribution,
  ANASTOMOSIS_LEVEL_XP, xpLevelFromXp,
} from '@/utils/phase4Phygital';
import ClaimPhysicalBundleModal from '@/components/myzel/ClaimPhysicalBundleModal';
import AnastomosePanel from '@/components/myzel/AnastomosePanel';

const UniversalQrRouter = ({ forcedCode = null }) => {
  const params = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { user, loading: authLoading } = useAuth();
  const { pillarXp } = useFinancial();

  const code = useMemo(() => {
    const raw = forcedCode ?? params.code ?? params.slug ?? params.username ?? searchParams.get('ref') ?? '';
    return normalizeQrCode(raw);
  }, [forcedCode, params.code, params.slug, params.username, searchParams]);

  const [state, setState] = useState({ loading: true, error: null, resolved: null, route: null });
  const [claimCode, setClaimCode] = useState(null);
  const [anastomosePartner, setAnastomosePartner] = useState(null);
  const redirectTimer = useRef(null);

  const viewerCommunityXp = Number(pillarXp?.community) || 0;
  const viewerCLevel = xpLevelFromXp(viewerCommunityXp);

  useEffect(() => {
    let cancelled = false;
    if (!code) {
      setState({ loading: false, error: 'CODE_REQUIRED', resolved: null, route: null });
      return undefined;
    }

    const run = async () => {
      setState({ loading: true, error: null, resolved: null, route: null });
      try {
        const resolved = await resolveQrCode(code);
        if (cancelled) return;
        const route = resolveQrRoute(resolved, {
          code,
          isAuthenticated: !!user,
          viewerCommunityXp,
        });
        setState({ loading: false, error: null, resolved, route });

        if (route.action === 'golden_hour') {
          // Persistir atribución y redirigir a la Pantalla 1 en <500 ms
          persistAttribution(code, resolved);
          redirectTimer.current = window.setTimeout(() => {
            navigate(`/golden-hour/${encodeURIComponent(code)}`, { replace: true });
          }, 350);
        } else if (route.action === 'claim_ld') {
          setClaimCode(code);
        } else if (route.action === 'anastomose') {
          setAnastomosePartner(route.meta.partnerId || code);
        }
      } catch (err) {
        if (cancelled) return;
        // Código desconocido: igualmente iniciamos la Golden Hour genérica
        persistAttribution(code, null);
        redirectTimer.current = window.setTimeout(() => {
          navigate(`/golden-hour/${encodeURIComponent(code)}`, { replace: true });
        }, 350);
        setState({ loading: false, error: err?.message || 'RESOLVE_FAILED', resolved: null, route: { action: 'golden_hour', code, meta: { unknown: true } } });
      }
    };

    if (!authLoading) run();
    return () => {
      cancelled = true;
      if (redirectTimer.current) window.clearTimeout(redirectTimer.current);
    };
  }, [code, user, authLoading, viewerCommunityXp, navigate]);

  // --- Render según acción ------------------------------------------------
  if (authLoading || state.loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#1A1612] text-[#F4F1EA] gap-4">
        <Loader2 className="w-10 h-10 animate-spin text-[#A3C9A8]" />
        <p className="text-xs uppercase tracking-[0.25em] text-[#A3C9A8]/80">
          {t('phygital.router.resolving', 'Resolviendo www.reforest.al/{{code}}…', { code })}
        </p>
      </div>
    );
  }

  const route = state.route;

  if (route?.action === 'level_gate') {
    const have = route.meta.viewerCommunityXp;
    const missing = Math.max(0, ANASTOMOSIS_LEVEL_XP - have);
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#1A1612] text-[#F4F1EA] p-6">
        <div className="max-w-md w-full rounded-3xl border border-[#2E4F3E] bg-[#1A1612] p-8 text-center shadow-[0_30px_80px_rgba(0,0,0,0.5)]">
          <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-[#2E4F3E]/60 border border-[#A3C9A8]/40">
            <HeartHandshake className="w-8 h-8 text-[#A3C9A8]" />
          </div>
          <h1 className="text-2xl font-black tracking-tight">
            {t('phygital.router.gate_title', 'El apretón de manos digital está cerca')}
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-[#F4F1EA]/70">
            {t('phygital.router.gate_body', 'Para el Myzel-Handschlag necesitáis ambos Nivel 4 en Comunidad (250 XP). Tú llevas {{have}} XP — te faltan {{missing}} XP.', { have, missing })}
          </p>
          <div className="mt-5 h-2.5 rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#2E4F3E] to-[#A3C9A8] transition-all duration-500"
              style={{ width: `${Math.min(100, (have / ANASTOMOSIS_LEVEL_XP) * 100)}%` }}
            />
          </div>
          <p className="mt-2 text-[11px] font-semibold uppercase tracking-widest text-[#A3C9A8]">
            {t('phygital.router.gate_progress', 'Nivel C {{level}} · {{have}}/{{need}} XP', { level: route.meta.viewerCommunityLevel, have, need: ANASTOMOSIS_LEVEL_XP })}
          </p>
          <button
            type="button"
            onClick={() => navigate(user ? '/dashboard' : '/golden-hour/' + encodeURIComponent(code), { replace: true })}
            className="mt-6 inline-flex items-center gap-2 rounded-full bg-[#A3C9A8] px-6 py-2.5 text-sm font-black text-[#1A1612] hover:bg-[#F4F1EA] transition-colors"
          >
            <Sprout className="w-4 h-4" />
            {t('phygital.router.gate_cta', 'Seguir creciendo en el micelio')}
          </button>
        </div>
      </div>
    );
  }

  if (route?.action === 'claim_ld' && claimCode) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#1A1612] p-6">
        <ClaimPhysicalBundleModal
          shortCode={claimCode}
          onClose={() => { setClaimCode(null); navigate('/dashboard', { replace: true }); }}
          onClaimed={() => { setClaimCode(null); navigate('/dashboard', { replace: true }); }}
        />
      </div>
    );
  }

  if (route?.action === 'anastomose' && anastomosePartner) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#1A1612] p-4 sm:p-6">
        <AnastomosePanel
          initialPartnerId={typeof anastomosePartner === 'string' && /^[0-9a-f-]{36}$/i.test(anastomosePartner) ? anastomosePartner : null}
          initialPartnerCode={typeof anastomosePartner === 'string' && !/^[0-9a-f-]{36}$/i.test(anastomosePartner) ? anastomosePartner : null}
          onClose={() => navigate('/dashboard', { replace: true })}
        />
      </div>
    );
  }

  if (!code) return <Navigate to="/" replace />;

  // Fallback: pantalla de resolución (la redirección a Golden Hour ya está en curso)
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-[#1A1612] text-[#F4F1EA] gap-4 p-6 text-center">
      {state.error ? (
        <>
          <AlertCircle className="w-10 h-10 text-amber-400" />
          <p className="text-sm text-[#F4F1EA]/70">{t('phygital.router.unknown', 'Código no reconocido — te llevamos al inicio del micelio.')}</p>
        </>
      ) : (
        <>
          <Loader2 className="w-10 h-10 animate-spin text-[#A3C9A8]" />
          <p className="text-xs uppercase tracking-[0.25em] text-[#A3C9A8]/80">{t('phygital.router.redirecting', 'Entrando en la Golden Hour…')}</p>
        </>
      )}
    </div>
  );
};

export default UniversalQrRouter;
