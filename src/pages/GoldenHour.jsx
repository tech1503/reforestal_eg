/**
 * FASE 9 — Golden Hour (entrada visual desde QR /golden-hour y /r/:code).
 *
 * Regla de producto: CERO preguntas y CERO cuestionarios aquí. Es una
 * experiencia visual inmersiva que explica el Land-Dollar (15 × 6,4 cm,
 * 2,34:1) transformándose en suelo vivo de selva amazónica, la escala física
 * (1 Punto = 1 cm² → 100 P = 1 dm² → 10.000 P = 1 m²) y cómo el aprendizaje
 * crece el bosque y la red Myzel. El CTA principal lleva a /genesis-quest,
 * que es el ÚNICO paso con preguntas antes del registro.
 *
 * Paleta bio-digital: #1A1612 humus · #2E4F3E bosque · #A3C9A8 brote · #F4F1EA hueso.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Sparkles, LandPlot, Coins, HeartHandshake, Leaf } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { resolveQrCode } from '@/services/phygitalService';
import { PHYGITAL_COLORS, LAND_DOLLAR_ASPECT, normalizeQrCode, readAttribution, persistAttribution } from '@/utils/phase4Phygital';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { ruleNum, pointsPerDm2, pointsPerM2, dm2PerM2, maturityDays } from '@/utils/phase95SystemConfig';
import landDollarBaseImg from '@/assets/land-dolar-base1.webp';
import soilImg from '@/assets/vegetacion-ref-arbol.webp';

const TOTAL_SCREENS = 6;

// Animación CSS pura de la Pantalla 1 (arte 1,2 s → crossfade 1,8 s hacia suelo vivo)
const SCREEN1_CSS = `
@keyframes ghCrossfade {
  0%   { opacity: 1; transform: scale(1); }
  100% { opacity: 0; transform: scale(1.03); }
}
@keyframes ghSoilIn {
  0%   { opacity: 0; transform: scale(1.03); }
  100% { opacity: 1; transform: scale(1); }
}
.gh-art { animation: ghCrossfade 1.8s ease-in-out 1.2s forwards; }
.gh-soil { animation: ghSoilIn 1.8s ease-in-out 1.2s both; }
@media (prefers-reduced-motion: reduce) {
  .gh-art { animation-duration: 0.2s; animation-delay: 0.2s; }
  .gh-soil { animation-duration: 0.2s; animation-delay: 0.2s; }
}
`;

const Spotlight = ({ index, title, body, onNext, nextLabel }) => (
  <motion.div
    key={`spot-${index}`}
    initial={{ opacity: 0, scale: 0.96 }}
    animate={{ opacity: 1, scale: 1 }}
    exit={{ opacity: 0, scale: 1.02 }}
    transition={{ duration: 0.4 }}
    className="flex flex-col items-center text-center px-4"
  >
    <div className="flex h-16 w-16 items-center justify-center rounded-full border border-[#A3C9A8]/50 bg-[#2E4F3E]/50 shadow-[0_0_40px_-8px_rgba(163,201,168,0.6)]">
      {index === 0 ? <LandPlot className="w-8 h-8 text-[#A3C9A8]" /> : index === 1 ? <Coins className="w-8 h-8 text-[#A3C9A8]" /> : index === 2 ? <HeartHandshake className="w-8 h-8 text-[#A3C9A8]" /> : <Leaf className="w-8 h-8 text-[#A3C9A8]" />}
    </div>
    <h2 className="mt-5 max-w-lg text-2xl sm:text-3xl font-black tracking-tight text-[#F4F1EA]">{title}</h2>
    <p className="mt-3 max-w-md text-sm leading-relaxed text-[#F4F1EA]/70">{body}</p>
    <button type="button" onClick={onNext} className="mt-6 text-[11px] font-bold uppercase tracking-[0.2em] text-[#A3C9A8]/80 hover:text-[#A3C9A8]">
      {nextLabel}
    </button>
  </motion.div>
);

const GoldenHour = () => {
  const { t } = useTranslation();
  const { slug } = useParams();
  const navigate = useNavigate();
  // Fase 9.5 — cifras vivas desde Supabase (system_rules_config), sin hardcode
  const { config } = useSystemConfig();

  const code = useMemo(() => normalizeQrCode(slug || ''), [slug]);
  const reservedDm2 = ruleNum(config, 'day1_initial_reserved_dm2', 1);
  const pPerDm2 = pointsPerDm2(config);
  const pPerM2 = pointsPerM2(config);
  const perM2 = dm2PerM2(config);
  const matDays = maturityDays(config);
  const [resolved, setResolved] = useState(() => readAttribution()?.resolved || null);
  const [screen, setScreen] = useState(1);
  const [phase, setPhase] = useState('art'); // Pantalla 1: art -> soil

  const prefersReducedMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Resolver el código QR (solo para el mensaje de bienvenida; no hay formularios aquí)
  useEffect(() => {
    if (!code) return;
    persistAttribution(code, readAttribution()?.resolved || null);
    resolveQrCode(code).then((r) => {
      setResolved(r);
      persistAttribution(code, r);
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  // Pantalla 1: animación CSS 1,2 s arte -> 1,8 s crossfade a suelo vivo + vibrate(40)
  useEffect(() => {
    if (screen !== 1) return undefined;
    const id = window.setTimeout(() => {
      setPhase('soil');
      try { navigator.vibrate?.(40); } catch { /* no soportado */ }
    }, prefersReducedMotion ? 400 : 1200);
    return () => window.clearTimeout(id);
  }, [screen, prefersReducedMotion]);

  // Micro-copy dinámica Pantalla 1 (solo bienvenida; el CTA lleva a /genesis-quest)
  const welcome = useMemo(() => {
    const r = resolved;
    if (r?.type === 'nickname') {
      return { title: t('goldenHour.welcome_sponsor', 'Bienvenido al Micelio – invitado por {{name}}', { name: code }) };
    }
    if (r?.type === 'campaign' && (r.headline || r.custom_headline)) {
      return { title: r.headline || r.custom_headline, sub: r.subline || r.custom_subline || '' };
    }
    return { title: t('goldenHour.welcome_community', 'Bienvenido al Micelio – tu primer pedazo de tierra viva'), sub: '' };
  }, [resolved, code, t]);

  const goQuest = () => navigate('/genesis-quest');

  // --- Render ---------------------------------------------------------------
  const bg = PHYGITAL_COLORS.humus;

  const renderScreen = () => {
    // Pantalla 1 — Escaneo y transformación del Land-Dollar en suelo vivo (cero distracciones)
    if (screen === 1) {
      return (
        <div className="flex min-h-[100dvh] flex-col items-center justify-center px-5 py-8" style={{ backgroundColor: bg }}>
          <style>{SCREEN1_CSS}</style>
          <div className="w-full max-w-2xl text-center">
            <p className="text-[10px] font-black uppercase tracking-[0.3em] text-[#A3C9A8]">Golden Hour · Land-Dollar</p>
            <h1 className="mt-3 text-2xl sm:text-4xl font-black leading-tight tracking-tight text-[#F4F1EA]">{welcome.title}</h1>
            {welcome.sub && <p className="mt-2 text-sm text-[#F4F1EA]/60">{welcome.sub}</p>}

            {/* Contenedor 2,34:1 fiel al billete 15 x 6,4 cm */}
            <div className="relative mx-auto mt-7 w-full overflow-hidden rounded-2xl border border-[#A3C9A8]/40 shadow-[0_30px_90px_rgba(0,0,0,0.6)]" style={{ aspectRatio: `${LAND_DOLLAR_ASPECT} / 1` }}>
              <img src={landDollarBaseImg} alt="IN SOIL WE TRUST · Land-Dollar" className="gh-art absolute inset-0 h-full w-full object-cover" />
              <img src={soilImg} alt="Suelo vivo de Chakra amazónica" className={`gh-soil absolute inset-0 h-full w-full object-cover ${phase === 'art' ? 'opacity-0' : ''}`} />
              <div className="absolute inset-0 bg-gradient-to-t from-[#1A1612]/70 via-transparent to-[#1A1612]/30 pointer-events-none" />
              <span className="absolute left-3 top-3 rounded-full border border-[#F4F1EA]/25 bg-black/35 px-2.5 py-1 text-[9px] font-black uppercase tracking-[0.2em] text-[#F4F1EA]/85 backdrop-blur">IN SOIL WE TRUST</span>
              <span className="absolute right-3 top-3 rounded-full border border-[#A3C9A8]/40 bg-[#1A1612]/55 px-2.5 py-1 text-[9px] font-black uppercase tracking-[0.2em] text-[#A3C9A8] backdrop-blur">{reservedDm2} dm²</span>
            </div>

            {/* CTA principal → /genesis-quest (único paso con preguntas pre-registro) */}
            <Button
              size="lg"
              onClick={goQuest}
              className="mt-7 w-full sm:w-auto rounded-full bg-[#A3C9A8] px-8 text-base font-black text-[#1A1612] hover:bg-[#F4F1EA]"
            >
              🌱 {t('goldenHour.cta_root', 'Descubrir mi perfil de impacto')}
              <ArrowRight className="ml-2 h-5 w-5" />
            </Button>
          </div>
        </div>
      );
    }

    // Pantallas 2-5 — Explicación visual (sin preguntas): Land-Dollar, escala, bosque/Myzel, recompensas
    if (screen >= 2 && screen <= 5) {
      const spots = [
        { title: t('goldenHour.explain1_title', '¿Qué es un Land-Dollar?'), body: t('goldenHour.explain1_body', 'Un regalo real: {{reservedDm2}} dm² de bosque productivo en Ecuador, a tu nombre y sin compromiso.', { reservedDm2 }) },
        { title: t('goldenHour.explain2_title', 'La escala física, simple'), body: t('goldenHour.explain2_body', '1 Punto = 1 cm² → {{pointsPerDm2}} Puntos = 1 dm² → {{pointsPerM2}} Puntos = 1 m² de selva viva.', { pointsPerDm2: pPerDm2, pointsPerM2: pPerM2, dm2PerM2: perM2 }) },
        { title: t('goldenHour.explain3_title', 'Cómo crece tu bosque'), body: t('goldenHour.explain3_body', 'Tu aprendizaje y participación hacen crecer tu bosque y nutren a tus contactos en la red Myzel.') },
        { title: t('goldenHour.explain4_title', 'Qué ganas al unirte'), body: t('goldenHour.explain4_body', 'Puntos que maduran en {{maturityDays}} días, XP en tres pilares y el Corredor Pionero: hasta tu primer m² cosechas de inmediato.', { maturityDays: matDays }) },
      ];
      const i = screen - 2;
      return (
        <div className="flex min-h-[100dvh] flex-col items-center justify-center px-4" style={{ backgroundColor: bg }}>
          <AnimatePresence mode="wait">
            <Spotlight
              key={screen}
              index={i}
              title={spots[i].title}
              body={spots[i].body}
              onNext={() => (i < 3 ? setScreen(screen + 1) : goQuest())}
              nextLabel={i < 3 ? (t('goldenHour.next', 'Siguiente') + ' →') : t('goldenHour.cta_quest', 'Comenzar el Genesis Quest →')}
            />
          </AnimatePresence>
        </div>
      );
    }

    // Pantalla 6 — Cierre visual + CTA único a /genesis-quest
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center px-4 py-10 text-center" style={{ backgroundColor: bg }}>
        <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 180, damping: 16 }}>
          <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full border border-[#A3C9A8]/60 bg-[#2E4F3E]/60 shadow-[0_0_60px_-10px_rgba(163,201,168,0.8)]">
            <Sparkles className="h-10 w-10 text-[#A3C9A8]" />
          </div>
          <h1 className="mt-5 max-w-lg text-3xl sm:text-4xl font-black tracking-tight text-[#F4F1EA]">
            {t('goldenHour.final_title', '🌱 Tu suelo te espera')}
          </h1>
          <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-[#F4F1EA]/70">
            {t('goldenHour.explain2_body', '1 Punto = 1 cm² → {{pointsPerDm2}} Puntos = 1 dm² → {{pointsPerM2}} Puntos = 1 m² de selva viva.', { pointsPerDm2: pPerDm2, pointsPerM2: pPerM2, dm2PerM2: perM2 })}
          </p>
          <Button onClick={goQuest} className="mt-7 rounded-full bg-[#A3C9A8] px-8 py-5 text-sm font-black text-[#1A1612] hover:bg-[#F4F1EA]">
            {t('goldenHour.final_cta', 'Ir al Genesis Quest')}
            <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </motion.div>
      </div>
    );
  };

  return (
    <div className="min-h-[100dvh] text-[#F4F1EA]" style={{ backgroundColor: bg }}>
      {/* Progressive disclosure: sin barras superiores en la Pantalla 1 */}
      {screen > 1 && (
        <div className="fixed top-3 left-1/2 z-50 flex -translate-x-1/2 gap-1.5 rounded-full border border-white/10 bg-black/40 px-3 py-2 backdrop-blur">
          {Array.from({ length: TOTAL_SCREENS }, (_, i) => i + 1).map((n) => (
            <span key={n} className={`h-1.5 w-1.5 rounded-full transition-colors ${n === screen ? 'bg-[#A3C9A8]' : n < screen ? 'bg-[#A3C9A8]/50' : 'bg-white/20'}`} />
          ))}
        </div>
      )}
      <AnimatePresence mode="wait">
        <motion.div key={screen} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}>
          {renderScreen()}
        </motion.div>
      </AnimatePresence>
    </div>
  );
};

export default GoldenHour;
