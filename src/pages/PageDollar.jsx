import React from 'react';
import { motion, useScroll, useTransform } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import {
  TreePine,
  Sprout,
  Globe,
  ArrowRight,
  ShieldCheck,
  CheckCircle2,
  Instagram,
  HeartHandshake
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import imgPageDollar from '@/assets/vegetacion-ref-arbol.webp';
import LanguageSwitcher from '@/components/ui/LanguageSwitcher';
import { useQrAttribution } from '@/hooks/useQrAttribution';
import { appUrlFor } from '@/utils/phase4Phygital';

const fadeInUp = {
  hidden: { opacity: 0, y: 40 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.8, ease: "easeOut" } }
};

const staggerContainer = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { staggerChildren: 0.2 }
  }
};

const floatingAnimation = {
  y: [0, -15, 0],
  transition: { duration: 4, repeat: Infinity, ease: "easeInOut" }
};

const PageDollar = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { scrollYProgress } = useScroll();
  const yBg = useTransform(scrollYProgress, [0, 1], ['0%', '20%']);
  const opacityHero = useTransform(scrollYProgress, [0, 0.2], [1, 0]);
  // Fase 10: conexión real con campaigns_and_events (campaign_slug = '$')
  // + atribución persistente → /golden-hour/$ → /genesis-quest → Paso 3
  useQrAttribution('$');

  // Navega al flujo de plataforma/registro conservando cualquier parámetro
  // de referido/QR presente en la URL (?ref=, ?src=, token QR, etc.)
  const goToPlatform = () => navigate(`/auth${location.search || ''}`);

  const legalLinks = [
    { to: '/terms-and-conditions', label: t('footer.terms', 'Terms of Service') },
    { to: '/privacy-policy', label: t('footer.privacy', 'Privacy Policy') },
    { to: '/cookies-policy', label: t('footer.cookies', 'Cookies Policy') },
    { to: '/impressum', label: t('footer.impressum', 'Imprint') },
  ];

  return (
    <div className="min-h-screen bg-background text-white selection:bg-gold selection:text-background overflow-x-hidden">
      
      <header className="absolute top-0 left-0 w-full z-50 p-6 lg:px-12 flex justify-end">
        <LanguageSwitcher />
      </header>

      {/* 0. HERO SECTION */}
      <section className="relative min-h-screen flex flex-col items-center justify-center p-6 lg:p-12 overflow-hidden">
        <motion.div
          className="absolute inset-0 z-0 bg-cover bg-center"
          style={{
            backgroundImage: `url(${imgPageDollar})`,
            y: yBg
          }}
        />
        <div className="absolute inset-0 z-0 bg-gradient-to-b from-darkBgDeep/50 via-darkBg/70 to-darkBgDeep backdrop-blur-[1px]" />

        <div className="absolute inset-0 z-0 overflow-hidden pointer-events-none">
          <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-emerald-500/20 rounded-full blur-[120px] mix-blend-screen" />
          <div className="absolute bottom-[20%] right-[-10%] w-[50%] h-[50%] bg-gold/20 rounded-full blur-[150px] mix-blend-screen" />
        </div>

        <motion.div
          initial="hidden"
          animate="visible"
          variants={staggerContainer}
          style={{ opacity: opacityHero }}
          className="relative z-10 max-w-5xl mx-auto text-center mt-20"
        >

          <motion.h1 variants={fadeInUp} className="text-4xl md:text-6xl lg:text-7xl font-black text-white leading-tight mb-8 drop-shadow-2xl">
            {t('pageDe.hero.title', 'A New Measure of Value. Rooted in the Land.')}
          </motion.h1>

          <motion.p variants={fadeInUp} className="text-xl md:text-2xl text-foreground max-w-3xl mx-auto font-light leading-relaxed mb-12">
            {t('pageDe.hero.subtitle', 'The Land Dollar represents a different way of understanding value: one rooted in the land and the ecosystems created through Reforestal. By connecting value to measurable land area, it offers a symbolic perspective on a regenerative model of development.')}
          </motion.p>

          <motion.div variants={fadeInUp} className="flex flex-col items-center gap-4">
            <Button
              onClick={goToPlatform}
              className="btn-gold-gradient rounded-full px-10 py-6 text-xl flex items-center gap-3 hover:-translate-y-1 hover:scale-105 transition-all"
            >
              {t('pageDe.hero.cta', 'See How It Works')} <ArrowRight className="w-6 h-6" />
            </Button>
            <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-white/60">
              {t('pageQr.url_note', 'Canonical link: {{url}}', { url: appUrlFor('$') })}
            </p>
          </motion.div>
        </motion.div>
      </section>

      {/* 1. WHAT DOES YOUR CONTRIBUTION MAKE POSSIBLE? */}
      <section className="relative py-32 bg-darkBgDeep border-t border-border/10">
        <div className="max-w-7xl mx-auto px-6 lg:px-12 flex flex-col md:flex-row items-center gap-16">
          <motion.div
            initial={{ opacity: 0, x: -50 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            className="w-full md:w-1/2 flex justify-center"
          >
            <motion.div animate={floatingAnimation} className="relative w-48 h-48 bg-emerald-500/10 rounded-full border border-emerald-500/30 flex items-center justify-center shadow-lg shadow-emerald-500/20">
              <TreePine className="w-24 h-24 text-emerald-500" />
              <div className="absolute -bottom-4 -right-4 bg-darkBgDeep p-4 rounded-full border border-gold/50 shadow-glow">
                <ShieldCheck className="w-8 h-8 text-gold" />
              </div>
            </motion.div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, x: 50 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            className="w-full md:w-1/2 text-left"
          >
            <h2 className="text-3xl md:text-5xl font-black text-white mb-6">
              {t('pageDe.section1.title', 'What Does Your Contribution Make Possible?')}
            </h2>
            <h3 className="text-2xl md:text-2xl text-gradient-gold font-bold mb-6">
              {t('pageDe.section1.subtitle', 'Supporting a Long-Term Vision for the Amazon.')}
            </h3>
            <p className="text-xl text-muted-foreground font-light leading-relaxed mb-6">
              {t('pageDe.section1.p1', 'Your contribution supports Reforestal\'s development in the Ecuadorian Amazon, helping establish the conditions for diverse ecosystems to develop and thrive. Through land stewardship, agroforestry and collaboration with local communities, each contribution becomes part of a broader process of ecological development.')}
            </p>
            <p className="text-xl text-gradient-gold font-light leading-relaxed p-6 bg-emerald-500/10 rounded-2xl border border-emerald-500/20">
              {t('pageDe.section1.closing', 'A long-term commitment that goes beyond planting trees.')}
            </p>
          </motion.div>
        </div>
      </section>

      {/* 2. WHY CAN'T I PARTICIPATE IN REFORESTAL YET? */}
      <section className="py-32 bg-darkBg relative border-y border-border/10 overflow-hidden">
        <div className="max-w-4xl mx-auto px-6 text-center">
          <motion.div
            initial={{ opacity: 0, y: 40 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
          >
            <h2 className="text-3xl md:text-5xl font-black text-gradient-gold mb-10">
              {t('pageDe.section2.title', "Why can't I participate in Reforestal yet?")}
            </h2>

            <div className="bg-darkBgDeep/50 p-8 md:p-12 rounded-[40px] border border-white/5 shadow-xl text-left space-y-6">
              <p className="text-2xl text-white font-medium">
                {t('pageDe.section2.p1', 'Reforestal is still in the process of being established.')}
              </p>
              <p className="text-xl text-muted-foreground font-light leading-relaxed">
                {t('pageDe.section2.p2', 'The legal foundation of our cooperative is currently receiving its final refinements. This will be followed by the incorporation audit, which will examine not only our statutes but also our economic model.')}
              </p>
             
              <p className="text-xl text-gradient-gold font-light leading-relaxed p-6 bg-emerald-500/10 rounded-2xl border border-emerald-500/20">
                {t('pageDe.section2.p4', 'The great success of our initial on-site pilot projects proves that regenerative economic models are the future!')}
              </p>
            </div>
          </motion.div>
        </div>
      </section>

      {/* 3. ROLES OF TERRA UTOPIA AND REFORESTAL */}
      <section className="py-32 bg-darkBgDeep relative border-b border-border/10">
        <div className="max-w-7xl mx-auto px-6 lg:px-12">
          <div className="text-center mb-16">
            <h2 className="text-3xl md:text-5xl font-black text-white mb-6">
              {t('pageDe.section3.title', 'What roles do terra utopia and Reforestal play?')}
            </h2>
            <p className="text-xl text-gradient-gold font-medium">
              {t('pageDe.section3.subtitle', 'A shared goal—different approaches.')}
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-12">
            <motion.div
              initial={{ opacity: 0, y: 50 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              className="bg-darkBg p-10 rounded-[40px] border border-white/5 relative overflow-hidden group hover:border-gold/30 transition-colors"
            >
              <div className="absolute top-0 right-0 w-32 h-32 bg-gold/5 rounded-bl-full pointer-events-none" />
              <motion.div animate={floatingAnimation}><Globe className="w-12 h-12 text-gold mb-8" /></motion.div>
              <h3 className="text-3xl font-black text-white mb-2">Terra Utopia</h3>
              <p className="text-lg text-gradient-gold font-bold mb-8">
                {t('pageDe.section3.card1.subtitle', 'Land Protection & Project Development')}
              </p>
              <ul className="space-y-4">
                {[ (t('pageDe.section3.list1.item1', 'Acquires and secures land for long-term conservation.')),
                   (t('pageDe.section3.list1.item2', 'Protects existing forests and their natural resources.')),
                   (t('pageDe.section3.list1.item3', 'Supports the regeneration of degraded areas.')),
                   (t('pageDe.section3.list1.item4', 'Develops low-impact infrastructure, including treehouses.')),
                   (t('pageDe.section3.list1.item5', 'Provides the non-profit framework for the project\'s environmental and social mission.'))
                 ]
                 .map((item, i) => (
                   <li key={i} className="flex items-start gap-3 text-lg text-muted-foreground font-light">
                     <CheckCircle2 className="w-6 h-6 text-gold shrink-0 mt-0.5" />
                     <span>{item}</span>
                   </li>
                 ))}
               </ul>
             </motion.div>

             <motion.div
               initial={{ opacity: 0, y: 50 }}
               whileInView={{ opacity: 1, y: 0 }}
               viewport={{ once: true }}
               transition={{ delay: 0.2 }}
               className="bg-darkBg p-10 rounded-[40px] border border-white/5 relative overflow-hidden group hover:border-emerald-500/30 transition-colors"
             >
               <div className="absolute top-0 right-0 w-32 h-32 bg-emerald-500/5 rounded-bl-full pointer-events-none" />
               <motion.div animate={floatingAnimation}><Sprout className="w-12 h-12 text-emerald-500 mb-8" /></motion.div>
               <h3 className="text-3xl font-black text-white mb-2">Reforestal</h3>
               <p className="text-lg text-gradient-gold font-bold mb-8">
                 {t('pageDe.section3.card2.subtitle', 'Agroforestry & Regenerative Development')}
               </p>
               <ul className="space-y-4">
                 {[ (t('pageDe.section3.list2.item1', 'Leases land to develop diverse agroforestry systems.')),
                   (t('pageDe.section3.list2.item2', 'Establishes mixed-species forest and agricultural areas.')),
                   (t('pageDe.section3.list2.item3', 'Manages the cultivation and harvesting of non-timber forest products.')),
                   (t('pageDe.section3.list2.item4', 'Develops productive activities in collaboration with local communities.')),
                   (t('pageDe.section3.list2.item5', 'Connects ecological development with sustainable economic activities.'))
                 ].map((item, i) => (
                   <li key={i} className="flex items-start gap-3 text-lg text-muted-foreground font-light">
                     <CheckCircle2 className="w-6 h-6 text-emerald-500 shrink-0 mt-0.5" />
                     <span>{item}</span>
                   </li>
                 ))}
               </ul>
             </motion.div>
           </div>

           <motion.div
             initial={{ opacity: 0 }}
             whileInView={{ opacity: 1 }}
             viewport={{ once: true }}
             className="mt-16 text-center max-w-3xl mx-auto p-8 bg-forest border border-emerald-500/20 rounded-3xl"
           >
             <p className="text-2xl text-gradient-gold font-light">
               {t('pageDe.section3.footer', 'Here’s how two paths become one shared goal: maximum impact for the rainforest.')}
             </p>
           </motion.div>
         </div>
       </section>

      {/* 4. SEE IT IN ACTION — CIERRE UNIFICADO */}
      <section className="py-32 relative bg-forest overflow-hidden border-t border-border/10">
        <div className="absolute inset-0 bg-gradient-to-t from-darkBgDeep via-darkBgDeep/80 to-transparent z-0" />

        <motion.div
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true }}
          variants={staggerContainer}
          className="max-w-4xl mx-auto px-6 text-center relative z-10"
        >
          <motion.div variants={fadeInUp} animate={floatingAnimation} className="w-24 h-24 bg-gradient-to-r from-gold to-gold-600 rounded-full flex items-center justify-center mx-auto mb-8 shadow-glow-lg">
            <HeartHandshake className="w-12 h-12 text-darkBgDeep" />
          </motion.div>

          <motion.h2 variants={fadeInUp} className="text-4xl md:text-6xl font-black text-white mb-6">
            {t('pageDe.cta.title', 'Your Land Dollar. See It in Action.')}
          </motion.h2>

          <motion.p variants={fadeInUp} className="text-lg md:text-xl text-muted-foreground mb-12 max-w-2xl mx-auto font-light leading-relaxed">
            {t('pageDe.cta.subtitle', 'Curious about how it works? Explore the system in real time and discover how your Land Dollar connects participants through a unique referral network.')}
          </motion.p>

          <motion.div
            variants={fadeInUp}
            className="flex flex-col items-center gap-5 justify-center max-w-xl mx-auto"
          >
            {/* Botón principal */}
            <div className="relative w-full">
              <motion.div
                className="absolute inset-0 rounded-full bg-gold blur-lg opacity-20"
                animate={{
                  scale: [1, 1.25, 1],
                  opacity: [0.15, 0.35, 0.15],
                }}
                transition={{
                  duration: 2.5,
                  repeat: Infinity,
                  ease: "easeInOut",
                }}
              />

              <motion.div
                animate={{ scale: [1, 1.03, 1] }}
                transition={{
                  duration: 2.5,
                  repeat: Infinity,
                  ease: "easeInOut",
                }}
                className="relative"
              >
                <Button
                  onClick={goToPlatform}
                  className="btn-gold-gradient group relative w-full rounded-full px-6 py-6 md:py-7 text-lg md:text-xl hover:scale-[1.02] transition-all duration-300"
                >
                  <span className="relative z-10 flex items-center justify-center gap-3">
                    {t('pageDe.cta.btn', 'See How It Works')}
                    <ArrowRight className="w-6 h-6 shrink-0 transition-transform duration-300 group-hover:translate-x-1" />
                  </span>
                </Button>
              </motion.div>
            </div>

            {/* Instagram */}
            <Button
              onClick={() =>
                window.open(
                  'https://www.instagram.com/reforestal/',
                  '_blank'
                )
              }
              aria-label="Follow Reforestal on Instagram"
              className="mt-10 w-14 h-14 md:w-16 md:h-16 bg-darkBgDeep/50 backdrop-blur-md border border-white/20 text-white hover:bg-white/10 hover:border-white rounded-full transition-all duration-300 hover:scale-110"
            >
              <Instagram className="w-6 h-6 md:w-8 md:h-8" />
            </Button>

            {/* Información legal del pie */}
            <nav className="mt-10 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs font-bold uppercase tracking-[0.2em] text-white/50">
              {legalLinks.map((l) => (
                <Link key={l.to} to={l.to} className="hover:text-gold transition-colors">
                  {l.label}
                </Link>
              ))}
            </nav>
          </motion.div>
               
        </motion.div>
      </section>

    </div>
  );
};

export default PageDollar;
