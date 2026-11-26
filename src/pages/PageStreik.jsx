/**
 * FASE 10 — Página QR phygital `https://www.reforest.al/streik`
 * (alias seguro: /striek redirige a /streik).
 *
 * Billetes físicos de la campaña climática: landing premium Dark/Light con
 * motion 2.5D y tarjeta Land-Dollar en proporción 2,34:1, conectada al motor
 * real (resolve_qr_code → campaigns_and_events, campaign_slug = 'streik') y
 * al flujo de enraizamiento de 1 dm² desde el Fondo Comunitario
 * (sessionStorage/localStorage → /golden-hour/streik → /genesis-quest → Paso 3).
 */
import React from 'react';
import { motion, useScroll, useTransform, useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Megaphone, Sprout, ArrowRight, Lock, Leaf } from 'lucide-react';
import { Button } from '@/components/ui/button';
import LanguageSwitcher from '@/components/ui/LanguageSwitcher';
import { LAND_DOLLAR_ASPECT, PHYGITAL_COLORS, appUrlFor } from '@/utils/phase4Phygital';
import { useQrAttribution } from '@/hooks/useQrAttribution';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { ruleNum } from '@/utils/phase95SystemConfig';
import landDollarBaseImg from '@/assets/land-dolar-base1.webp';
import soilImg from '@/assets/vegetacion-ref-arbol.webp';

const PageStreik = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const shouldReduceMotion = useReducedMotion();
  const { scrollYProgress } = useScroll();
  const yBg = useTransform(scrollYProgress, [0, 1], ['0%', '18%']);

  // Conexión real con el motor de atribución/campaña
  const resolved = useQrAttribution('streik');
  const { config } = useSystemConfig();
  const reservedDm2 = ruleNum(config, 'day1_initial_reserved_dm2', 1);

  const headline = resolved?.headline || t('pageQr.streik.headline', 'Streik fürs Klima — cada billete cuenta 1 dm² de selva viva');
  const subline = resolved?.subline || t('pageQr.streik.subline', 'Este billete físico de campaña enraíza suelo real en Napo y Pastaza (Ecuador) a través del Fondo Comunitario.');

  const goRoot = () => navigate('/golden-hour/streik', { replace: false });

  return (
    <div className="min-h-screen bg-background text-foreground overflow-x-hidden selection:bg-gold selection:text-background">
      <header className="absolute top-0 left-0 w-full z-50 p-6 lg:px-12 flex justify-between items-center">
        <span className="inline-flex items-center gap-2 rounded-full border border-[#A3C9A8]/40 bg-[#1A1612]/60 px-3 py-1 text-[10px] font-black uppercase tracking-[0.25em] text-[#A3C9A8] backdrop-blur">
          <Megaphone className="h-3.5 w-3.5" /> www.reforest.al/streik
        </span>
        <LanguageSwitcher />
      </header>

      {/* HERO 2.5D */}
      <section className="relative min-h-screen flex flex-col items-center justify-center p-6 lg:p-12 overflow-hidden">
        <motion.div
          className="absolute inset-0 z-0 bg-cover bg-center"
          style={{ backgroundImage: `url(${soilImg})`, y: yBg }}
        />
        <div className="absolute inset-0 z-0 bg-gradient-to-b from-[#1A1612]/60 via-[#1A1612]/75 to-[#1A1612] backdrop-blur-[1px]" />
        <div aria-hidden="true" className="absolute inset-0 z-0 overflow-hidden pointer-events-none">
          <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-emerald-500/20 rounded-full blur-[120px] mix-blend-screen" />
          <div className="absolute bottom-[20%] right-[-10%] w-[50%] h-[50%] bg-amber-400/20 rounded-full blur-[150px] mix-blend-screen" />
        </div>

        <motion.div
          initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 40 }}
          animate={{ opacity: 1, y: 0 }}
          transition={shouldReduceMotion ? { duration: 0.15 } : { duration: 0.8, ease: 'easeOut' }}
          className="relative z-10 max-w-3xl mx-auto text-center mt-16"
        >
          <span className="inline-flex items-center gap-2 rounded-full border border-[#F4F1EA]/25 bg-black/35 px-3 py-1 text-[10px] font-black uppercase tracking-[0.25em] text-[#F4F1EA]/85 backdrop-blur mb-6">
            <Lock className="h-3 w-3" /> {t('pageQr.badge', 'Billete físico de campaña · 1 dm²')}
          </span>
          <h1 className="text-4xl md:text-6xl font-black text-white leading-tight mb-5 drop-shadow-2xl">{headline}</h1>
          <p className="text-lg md:text-xl text-[#F4F1EA]/80 max-w-2xl mx-auto font-light leading-relaxed mb-8">{subline}</p>

          {/* Tarjeta Land-Dollar 2,34:1 */}
          <motion.div
            animate={shouldReduceMotion ? undefined : { y: [0, -10, 0] }}
            transition={{ duration: 4.5, repeat: Infinity, ease: 'easeInOut' }}
            className="relative mx-auto w-full max-w-xl overflow-hidden rounded-2xl border border-[#A3C9A8]/40 shadow-[0_30px_90px_rgba(0,0,0,0.6)] mb-9"
            style={{ aspectRatio: `${LAND_DOLLAR_ASPECT} / 1` }}
          >
            <img src={landDollarBaseImg} alt="Land-Dollar · IN SOIL WE TRUST" className="absolute inset-0 h-full w-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#1A1612]/70 via-transparent to-[#1A1612]/30 pointer-events-none" />
            <span className="absolute left-3 top-3 rounded-full border border-[#F4F1EA]/25 bg-black/35 px-2.5 py-1 text-[9px] font-black uppercase tracking-[0.2em] text-[#F4F1EA]/85 backdrop-blur">IN SOIL WE TRUST</span>
            <span className="absolute right-3 top-3 rounded-full border border-[#A3C9A8]/40 bg-[#1A1612]/55 px-2.5 py-1 text-[9px] font-black uppercase tracking-[0.2em] text-[#A3C9A8] backdrop-blur">{reservedDm2} dm²</span>
          </motion.div>

          <Button
            size="lg"
            onClick={goRoot}
            className="rounded-full bg-[#A3C9A8] px-8 text-base font-black text-[#1A1612] hover:bg-[#F4F1EA] shadow-glow"
          >
            <Sprout className="mr-2 h-5 w-5" />
            {t('pageQr.cta_root', 'Enraizar mi 1 dm² ahora')}
            <ArrowRight className="ml-2 h-5 w-5" />
          </Button>
          <p className="mt-4 text-[11px] font-bold uppercase tracking-[0.2em] text-[#A3C9A8]/80">
            {t('pageQr.url_note', 'Enlace canónico: {{url}}', { url: appUrlFor('streik') })}
          </p>
        </motion.div>
      </section>

      {/* Qué ocurre con este billete */}
      <section className="relative py-20 bg-darkBgDeep border-t border-border/10">
        <div className="max-w-4xl mx-auto px-6 grid grid-cols-1 md:grid-cols-3 gap-6 text-center">
          {[
            { icon: Leaf, title: t('pageQr.streik.f1_title', '1 dm² desde el Fondo Comunitario'), body: t('pageQr.streik.f1_body', 'Tu billete se fondea con las aportaciones comunitarias: sin esperar, sin intermediarios opacos.') },
            { icon: Megaphone, title: t('pageQr.streik.f2_title', 'Campaña climática medible'), body: t('pageQr.streik.f2_body', 'Cada código escaneado queda trazado en la campaña «streik» y suma visibilidad real al proyecto en Ecuador.') },
            { icon: Sprout, title: t('pageQr.streik.f3_title', 'Unirse al micelio'), body: t('pageQr.streik.f3_body', 'Al enraizar recibes tus primeros puntos y XP, y puedes invitar a tus contactos con tu enlace personal.') },
          ].map((f, i) => (
            <motion.div
              key={i}
              initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 30 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: i * 0.12 }}
              className="rounded-3xl border border-white/10 bg-darkBg p-7 hover:border-[#A3C9A8]/40 transition-colors"
            >
              <f.icon className="mx-auto mb-4 h-8 w-8 text-[#A3C9A8]" />
              <h3 className="text-lg font-black text-white mb-2">{f.title}</h3>
              <p className="text-sm text-muted-foreground font-light leading-relaxed">{f.body}</p>
            </motion.div>
          ))}
        </div>
      </section>
    </div>
  );
};

export default PageStreik;
