/**
 * Fase C5 — Router universal www.reforest.al/[code] conectado a resolve_qr_code.
 *
 * Rutas soportadas: /:code (raíz), /r/:code, ruta legacy de dominio corto, /anastomose/:slug y ?ref=...
 *
 *  - Visitante NO autenticado (nickname / start / campaign / short_code):
 *    persiste la atribución en sessionStorage/localStorage y redirige en
 *    350 ms a la Pantalla 1 de la Golden Hour.
 *  - Socio autenticado + billete físico POOL (land_dollar_tokens.status='POOL'):
 *    modal de 1 clic para vincular vía claim_physical_ld_bundle (código
 *    individual o rango Base62 p. ej. a7X1–a7X5).
 *  - Socio autenticado escanea a otro socio: flujo Anastomose
 *    (initiate_anastomosis); si alguno no cumple el nivel comunitario
 *    requerido => tarjeta de apretón de manos (level_gate) sin cifras de XP.
 *
 * Rediseño C5: paleta 100 % nativa claro/oscuro (bg-background, glass-card,
 * tokens gold), fondo animado ForestBackdrop y CTAs dorados GoldCta.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useNavigate, useSearchParams, Navigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Loader2, HeartHandshake, Sprout, ArrowRight, AlertCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { supabase } from '@/lib/customSupabaseClient';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useFinancial } from '@/contexts/FinancialContext';
import { resolveQrCode, logQrScan } from '@/services/phygitalService';
import {
  normalizeQrCode, resolveQrRoute, persistAttribution,
} from '@/utils/phase4Phygital';
import ClaimPhysicalBundleModal from '@/components/myzel/ClaimPhysicalBundleModal';
import AnastomosePanel from '@/components/myzel/AnastomosePanel';
import ForestBackdrop from '@/components/ui/ForestBackdrop';
import GoldCta from '@/components/ui/GoldCta';

const UniversalQrRouter = ({ forcedCode = null }) => {
  const params = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { user, profile, loading: authLoading } = useAuth();
  const { pillarXp } = useFinancial();

  const code = useMemo(() => {
    const raw = forcedCode ?? params.code ?? params.slug ?? params.username ?? searchParams.get('ref') ?? '';
    return normalizeQrCode(raw);
  }, [forcedCode, params.code, params.slug, params.username, searchParams]);

  const [state, setState] = useState({ loading: true, error: null, resolved: null, route: null });
  const [claimCode, setClaimCode] = useState(null);
  const [anastomosePartner, setAnastomosePartner] = useState(null);
  const redirectTimer = useRef(null);

  // C5: XP del lector vía profile (fallback pilar Community de FinancialContext)
  const viewerCommunityXp = Number(profile?.xp ?? pillarXp?.community) || 0;

  useEffect(() => {
    let cancelled = false;
    if (!code) {
      setState({ loading: false, error: 'CODE_REQUIRED', resolved: null, route: null });
      return undefined;
    }

    const run = async () => {
      setState({ loading: true, error: null, resolved: null, route: null });
      logQrScan(code); // ea11: escaneo dinámico (dedup 10 min servidor + por pestaña)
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
          // Persistir atribución y redirigir a la Pantalla 1 en 350 ms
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
      <div className="relative min-h-screen flex flex-col items-center justify-center overflow-hidden bg-background text-foreground gap-4">
        <ForestBackdrop />
        <motion.div
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.4 }}
          className="relative z-10 flex flex-col items-center gap-4"
        >
          <Loader2 className="w-10 h-10 animate-spin text-gold" />
          <p className="text-xs uppercase tracking-[0.25em] text-muted-foreground">
            {t('phygital.router.resolving', 'Resolviendo www.reforest.al/{{code}}…', { code })}
          </p>
        </motion.div>
      </div>
    );
  }

  const route = state.route;

  if (route?.action === 'level_gate') {
    return (
      <div className="relative min-h-screen flex items-center justify-center overflow-hidden bg-background text-foreground p-6">
        <ForestBackdrop />
        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.4 }}
          className="glass-card relative z-10 max-w-md w-full p-8 text-center"
        >
          <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full border border-gold/40 bg-gold-500/10 shadow-glow">
            <motion.div
              animate={{ rotate: [0, -8, 8, 0] }}
              transition={{ duration: 3.2, repeat: Infinity, ease: 'easeInOut' }}
            >
              <HeartHandshake className="w-8 h-8 text-gold" />
            </motion.div>
          </div>
          <span className="inline-block rounded-full border border-gold/40 bg-gold-500/10 px-3 py-1 text-xs font-black tracking-wide text-gold">
            @{code}
          </span>
          <h1 className="mt-4 text-2xl font-black tracking-tight text-foreground">
            {t('phygital.router.gate_title', 'El apretón de manos digital está cerca')}
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            {t('phygital.router.gate_body', 'Este código te conecta con la comunidad de Reforestal eG. Únete y haz crecer tu micelio junto a @{{code}}.', { code })}
          </p>
          <div className="mt-7 flex flex-col items-center gap-3">
            <GoldCta onClick={() => navigate('/dashboard/myzel', { replace: true })} icon={Sprout} className="w-full sm:w-auto">
              {t('phygital.router.gate_cta', 'Ir a Mi Red')}
            </GoldCta>
            <button
              type="button"
              onClick={() => navigate('/dashboard', { replace: true })}
              className="inline-flex items-center gap-2 rounded-full border border-border px-6 py-2.5 text-sm font-bold text-muted-foreground transition-colors hover:border-gold/50 hover:text-foreground"
            >
              <ArrowRight className="w-4 h-4 rotate-180" />
              {t('phygital.router.gate_cta_secondary', 'Volver a mi panel')}
            </button>
          </div>
        </motion.div>
      </div>
    );
  }

  if (route?.action === 'claim_ld' && claimCode) {
    return (
      <div className="relative min-h-screen flex items-center justify-center overflow-hidden bg-background p-6">
        <ForestBackdrop />
        <div className="relative z-10">
          <ClaimPhysicalBundleModal
            shortCode={claimCode}
            onClose={() => { setClaimCode(null); navigate('/dashboard', { replace: true }); }}
            onClaimed={() => { setClaimCode(null); navigate('/dashboard', { replace: true }); }}
          />
        </div>
      </div>
    );
  }

  if (route?.action === 'anastomose' && anastomosePartner) {
    return (
      <div className="relative min-h-screen flex items-center justify-center overflow-hidden bg-background p-4 sm:p-6">
        <ForestBackdrop />
        <div className="relative z-10">
          <AnastomosePanel
            initialPartnerId={typeof anastomosePartner === 'string' && /^[0-9a-f-]{36}$/i.test(anastomosePartner) ? anastomosePartner : null}
            initialPartnerCode={typeof anastomosePartner === 'string' && !/^[0-9a-f-]{36}$/i.test(anastomosePartner) ? anastomosePartner : null}
            onClose={() => navigate('/dashboard', { replace: true })}
          />
        </div>
      </div>
    );
  }

  if (!code) return <Navigate to="/" replace />;

  // Fallback: pantalla de resolución (la redirección a Golden Hour ya está en curso)
  return (
    <div className="relative min-h-screen flex flex-col items-center justify-center overflow-hidden bg-background text-foreground gap-4 p-6 text-center">
      <ForestBackdrop />
      <div className="relative z-10 flex flex-col items-center gap-4">
        {state.error ? (
          <>
            <AlertCircle className="w-10 h-10 text-gold" />
            <p className="text-sm text-muted-foreground">{t('phygital.router.unknown', 'Código no reconocido — te llevamos al inicio del micelio.')}</p>
          </>
        ) : (
          <>
            <Loader2 className="w-10 h-10 animate-spin text-gold" />
            <p className="text-xs uppercase tracking-[0.25em] text-muted-foreground">{t('phygital.router.redirecting', 'Entrando en la Golden Hour…')}</p>
          </>
        )}
      </div>
    </div>
  );
};

export default UniversalQrRouter;
