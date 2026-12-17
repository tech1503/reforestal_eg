import React from 'react';
import { motion } from 'framer-motion';
import { Award, Users, TrendingUp, Instagram, Maximize2, ArrowRight, ListChecks, QrCode, Network } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import LanguageSwitcher from '@/components/ui/LanguageSwitcher'; 
import heroImg from '@/assets/hero-reforestal.webp';
import heroImg1 from '@/assets/hero-home-reforestal.webp';
import InfoSections from '@/pages/InfoSections';
import logoReforestal from '@/assets/icons/logo-dorado.png';
import { useSystemConfig } from '@/contexts/SystemConfigContext';

const HomePage = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // FASE EA2 — aviso legal de operador temporal en Early Access
  const { isEarlyAccess } = useSystemConfig();

  const IMAGES = {
      hero: heroImg1, 
      m2_land: heroImg, 
      patterns: {
          carbon: "https://www.transparenttextures.com/patterns/carbon-fibre.png",
          cubes: "https://www.transparenttextures.com/patterns/cubes.png",
          stardust: "https://www.transparenttextures.com/patterns/stardust.png"
      }
  };

  // SYNC-4 — experiencia en 3 pasos (01/02/03)
  const steps = [
    { icon: <ListChecks className="w-8 h-8" />, num: '01', title: t('home.steps.s1_title'), description: t('home.steps.s1_desc'), color: "from-emerald-400 to-teal-500" },
    { icon: <TrendingUp className="w-8 h-8" />, num: '02', title: t('home.steps.s2_title'), description: t('home.steps.s2_desc'), color: "from-teal-400 to-cyan-500" },
    { icon: <Users className="w-8 h-8" />, num: '03', title: t('home.steps.s3_title'), description: t('home.steps.s3_desc'), color: "from-cyan-400 to-blue-500" }
  ];

  // SYNC-4 — vitrina compacta: qué incluye la cuenta gratuita
  const accountItems = [
    { icon: <ListChecks className="w-5 h-5" />, text: t('home.account.item1') },
    { icon: <QrCode className="w-5 h-5" />, text: t('home.account.item2') },
    { icon: <Network className="w-5 h-5" />, text: t('home.account.item3') },
    { icon: <Award className="w-5 h-5" />, text: t('home.account.item4') }
  ];

  const scrollToHowItWorks = () => document.getElementById('how-it-works')?.scrollIntoView({ behavior: 'smooth' });

  return (
    <div className="bg-light dark:bg-darkBgDeep text-foreground font-sans selection:bg-gold selection:text-darkBgDeep overflow-x-hidden">
      
      {/* --- HEADER --- */}
      <motion.header 
        initial={{ y: -100 }} 
        animate={{ y: 0 }} 
        transition={{ duration: 0.5, ease: 'easeOut' }} 
        className="fixed top-0 left-0 right-0 z-50 bg-white/90 dark:bg-background backdrop-blur-xl border-b border-olive/10 shadow-soft"
      >
        <div className="container mx-auto px-4 md:px-6 py-3 md:py-4 flex justify-between items-center">
          <div className="flex items-center space-x-2 md:space-x-3 cursor-pointer" onClick={() => navigate('/')}>

            <img 
                src={logoReforestal} 
                alt="Reforestal eG Logo" 
                className="h-12 md:h-16 lg:h-20 w-auto object-contain" 
            />
             
          </div>
           
          <div className="flex items-center space-x-2 md:space-x-3">
            <LanguageSwitcher className="text-foreground hover:bg-light rounded-full transition-fast" />
            <Button 
                onClick={() => navigate('/auth')} 
                className="rounded-full px-5 md:px-8 h-auto min-h-[2.5rem] md:h-12 text-sm md:text-base bg-gradient-to-r text-foreground hover:scale-105 border-none shadow-glow whitespace-nowrap py-2"
            >
                {t('auth.sign_in')}
            </Button>
          </div>
        </div>
      </motion.header>
 
      <main>
        {/* 1. HERO SECTION — SYNC-4: conversión a registro (/auth) */}
        <section className="relative min-h-[90vh] md:min-h-screen flex items-center justify-center text-center text-white overflow-hidden pt-20">
          <div className="absolute inset-0 z-0">
            <img 
                alt="Bosque denso"
                className="w-full h-full object-cover scale-105 animate-[kenburns_20s_infinite_alternate] brightness-[0.6] saturate-[1.2]" 
                src={IMAGES.hero} 
            />
            <div className="absolute inset-0 bg-gradient-to-b from-darkBg/10 via-darkBg/30 to-darkBgDeep"></div>
            <div className="absolute inset-0 opacity-0 mix-blend-overlay"></div>
          </div>

          <div className="relative z-10 p-4 md:p-6 max-w-6xl mx-auto flex flex-col items-center">
             
            <motion.div initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8 }} className="inline-flex items-center gap-3 px-4 py-2 md:px-6 md:py-2.5 rounded-full bg-white/5 backdrop-blur-md border border-white/20 mb-8 md:mb-10 hover:bg-white/10 transition-normal cursor-default">
               <span className="relative flex h-2.5 w-2.5 md:h-3 md:w-3">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-gold opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 md:h-3 md:w-3 bg-gold"></span>
               </span>
               <span className="text-xs md:text-sm font-bold text-gold uppercase tracking-widest">
                  {t('home.hero_badge')}
               </span>
            </motion.div>
             
            <motion.h1 initial={{ opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay: 0.2 }} className="text-4xl sm:text-5xl md:text-6xl lg:text-7xl font-extrabold mb-6 md:mb-8 leading-[1.1] tracking-tight drop-shadow-2xl">
              {t('home.main_title')}
            </motion.h1>
             
            <motion.p initial={{ opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay: 0.4 }} className="text-base sm:text-lg md:text-3xl max-w-4xl mx-auto mb-10 md:mb-12 text-gray-200 font-light leading-relaxed drop-shadow-md px-2">
              {t('home.subtitle')}
            </motion.p>
             
            <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.8, delay: 0.6 }} className="flex flex-col sm:flex-row items-center justify-center gap-4 md:gap-6 w-full px-4">
               
              <Button 
                onClick={() => navigate('/auth')}
                className="w-full sm:w-auto h-auto min-h-[3.5rem] py-4 px-8 rounded-full bg-[#5b8370] text-[#c2d2c1] hover:bg-[#053127] border-none shadow-glow-lg text-base md:text-xl font-bold hover:scale-105 transition-all whitespace-normal text-center leading-tight"
              >
                {t('home.cta_primary')} <ArrowRight className="ml-2 w-5 h-5 inline-block"/>
              </Button>

              <Button
                variant="outline"
                onClick={scrollToHowItWorks}
                className="w-full sm:w-auto h-auto min-h-[3.5rem] py-4 px-8 rounded-full bg-white/5 text-white border-white/30 hover:bg-white/15 text-base md:text-lg font-bold backdrop-blur-md"
              >
                {t('home.cta_secondary')}
              </Button>
 
            </motion.div>
          </div>
        </section>
 
        {/* 2. SECCIÓN m² vs. ÁRBOLES — SYNC-4 */}
        <section className="py-20 md:py-24 bg-background/70 relative overflow-hidden flex items-center">
            <div className="absolute top-0 left-0 w-full h-full" style={{backgroundImage: `url(${IMAGES.patterns.cubes})`, opacity: 0.05}}></div>
            
            <div className="hidden md:block absolute top-1/4 -left-64 w-[600px] h-[600px] bg-emerald-600/10 rounded-full blur-[120px] animate-pulse-glow"></div>
            <div className="hidden md:block absolute bottom-1/4 -right-64 w-[600px] h-[600px] bg-gold/5 rounded-full blur-[120px]"></div>

            <div className="container mx-auto px-6 relative z-10 grid md:grid-cols-2 gap-12 md:gap-16 items-center">
                <motion.div initial={{ opacity: 0, x: -30 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }}>
                    <div className="flex items-center gap-3 mb-4 md:mb-6 text-foreground">
                        <Maximize2 className="w-5 h-5 md:w-6 md:h-6" />
                        <span className="uppercase tracking-widest font-bold text-xs md:text-sm">
                            {t('home.m2_section.label')}
                        </span>
                    </div>
                    <h2 className="text-4xl md:text-5xl font-black mb-6 md:mb-8 leading-tight text-white">
                        <span className="bg-gradient-to-r from-foreground via-foreground/70 to-gold-500 bg-clip-text text-transparent animate-gradient-x">
                            {t('home.m2_section.title')}
                        </span>
                    </h2>
                    <p className="text-lg md:text-xl text-foreground font-light leading-relaxed">
                        {t('home.m2_section.body')}
                    </p>
                </motion.div>
                 
                <motion.div initial={{ opacity: 0, scale: 0.95 }} whileInView={{ opacity: 1, scale: 1 }} viewport={{ once: true }} className="relative h-[400px] md:h-[500px] rounded-3xl overflow-hidden shadow-2xl border border-white/10 group w-full">
                    <img 
                        src={IMAGES.m2_land}
                        alt="Amazon Land" 
                        className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-110"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-darkBgDeep/90 to-transparent"></div>
                    <div className="absolute bottom-6 left-6 md:bottom-8 md:left-8 text-white">
                        <div className="text-3xl md:text-4xl font-mono font-bold mb-1 text-gold">1 m²</div>
                        <div className="text-xs md:text-sm opacity-80 uppercase tracking-widest">
                            {t('home.m2_section.caption')}
                        </div>
                    </div>
                </motion.div>
            </div>
        </section>
 
        {/* 3. EXPERIENCIA EN 3 PASOS — SYNC-4 */}
        <section id="how-it-works" className="py-20 md:py-32 bg-slate-50 relative overflow-hidden">
          <div className="absolute inset-0 opacity-[0.03]" style={{backgroundImage: `url(${IMAGES.patterns.carbon})`}}></div>
          <div className="absolute top-0 left-0 w-full h-full bg-gradient-to-b from-white via-transparent to-white"></div>
           
          <div className="container mx-auto px-6 relative z-10">
            <div className="text-center mb-16 md:mb-20 max-w-3xl mx-auto">
              <motion.h2 initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} className="text-4xl md:text-6xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-forest to-emerald-600 mb-6 drop-shadow-sm px-2">
                {t('home.steps.title')}
              </motion.h2>
              <motion.p initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: 0.1 }} className="text-slate-600 text-lg md:text-xl leading-relaxed">
                {t('home.steps.subtitle')}
              </motion.p>
            </div>
 
            <div className="grid md:grid-cols-3 gap-6 md:gap-8">
              {steps.map((step, index) => (
                <motion.div 
                    key={index}
                    initial={{ opacity: 0, y: 40 }}
                    whileInView={{ opacity: 1, y: 0 }}
                    viewport={{ once: true }}
                    transition={{ delay: index * 0.15 }}
                    whileHover={{ scale: 1.03, y: -10 }}
                    className="p-8 md:p-10 rounded-[2.5rem] bg-white border border-emerald-100 shadow-xl hover:shadow-2xl hover:shadow-emerald-900/5 transition-all duration-500 group relative overflow-hidden"
                >
                    <div className="absolute inset-0 bg-gradient-to-br from-emerald-50 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-500"></div>
                    <span className="absolute top-6 right-8 text-5xl font-black text-emerald-50 group-hover:text-emerald-100 transition-colors select-none">{step.num}</span>

                    <motion.div 
                        animate={{ y: [0, -8, 0] }}
                        transition={{ repeat: Infinity, duration: 4, ease: "easeInOut", delay: index * 1 }}
                        className={`w-16 h-16 md:w-20 md:h-20 mb-6 md:mb-8 rounded-2xl bg-gradient-to-br ${step.color} flex items-center justify-center text-white shadow-lg group-hover:scale-110 transition-transform duration-500 relative z-10`}
                    >
                        {step.icon}
                    </motion.div>
                    <h3 className="text-2xl md:text-3xl font-bold mb-4 text-forest group-hover:text-emerald-700 transition-colors relative z-10">
                        {step.num}. {step.title}
                    </h3>
                    <p className="text-slate-600 leading-relaxed text-base md:text-lg group-hover:text-slate-800 transition-colors relative z-10">
                        {step.description}
                    </p>
                </motion.div>
              ))}
            </div>

            {/* 4. VITRINA CUENTA GRATUITA + BANNER CTA — SYNC-4 */}
            <div className="mt-16 md:mt-24 rounded-[2.5rem] bg-white border border-emerald-100 shadow-xl p-8 md:p-12 text-center">
              <h3 className="text-2xl md:text-3xl font-bold text-forest mb-8">{t('home.account.title')}</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 md:gap-6 mb-10">
                {accountItems.map((item, idx) => (
                  <div key={idx} className="flex items-center gap-3 p-4 rounded-2xl bg-emerald-50/60 border border-emerald-100 text-left">
                    <span className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-400 to-teal-500 text-white flex items-center justify-center shrink-0 shadow-md">
                      {item.icon}
                    </span>
                    <span className="text-sm font-semibold text-slate-700 leading-snug">{item.text}</span>
                  </div>
                ))}
              </div>
              <h2 className="text-3xl md:text-5xl font-black text-[#063127] mb-4 tracking-tight">{t('home.cta_final_title')}</h2>
              <p className="text-slate-600 text-lg md:text-xl max-w-2xl mx-auto mb-8 leading-relaxed">{t('home.cta_final_subtitle')}</p>
              <Button
                onClick={() => navigate('/genesis-quest')}
                className="h-auto w-full sm:w-auto text-lg md:text-xl px-10 py-6 rounded-full bg-gradient-to-r from-[#063127] to-[#5b8370] text-[#c2d2c1] hover:opacity-90 border-none shadow-lg hover:scale-105 transition-transform whitespace-normal"
              >
                {t('home.cta_final_button')} <ArrowRight className="ml-3 w-5 h-5 shrink-0"/>
              </Button>
            </div>
          </div>
        </section>
 
        {/* FAQ + Land-Dollar (InfoSections) */}
        <InfoSections />

        {/* CTA FINAL — únicamente botón hacia /auth (SYNC-4) */}
        <section className="bg-white text-[#063127] relative overflow-hidden py-16 md:py-20">
          <div className="container mx-auto px-6 text-center relative z-10">
            <Button 
                onClick={() => navigate('/genesis-quest')} 
                className="h-auto w-full sm:w-auto text-lg md:text-xl px-10 py-6 rounded-full bg-gradient-to-r from-[#063127] to-[#5b8370] text-[#c2d2c1] hover:opacity-90 border-none shadow-lg hover:scale-105 transition-transform whitespace-normal"
            >
                {t('home.cta_final_button')} <ArrowRight className="ml-3 w-5 h-5 shrink-0"/>
            </Button>
          </div>
        </section>
      </main>
 
      {/* FOOTER */}
      <footer className="bg-background text-muted-foreground border-t border-border py-12 md:py-16">
        <div className="container mx-auto px-6 flex flex-col items-center justify-center text-center gap-10">
             
            {/* Logo */}
            <div className="flex flex-col items-center justify-center">
              <div className="p-2 rounded-lg flex items-center justify-center">
                <img 
                  src={logoReforestal} 
                  alt="Reforestal eG Logo" 
                  className="h-12 md:h-16 lg:h-20 w-auto object-contain" 
                />
              </div>
            </div>

            {/* Enlaces (Políticas, T&C, Cookies, Contacto) */}
            <div className="flex flex-col md:flex-row flex-wrap items-center justify-center gap-5 md:gap-8 text-sm font-medium w-full">
              <a href="/privacy-policy" className="hover:text-gold transition-colors text-center w-full md:w-auto">
                  {t('footer.privacy')}
              </a>
              <a href="/terms-and-conditions" className="hover:text-gold transition-colors text-center w-full md:w-auto">
                  {t('footer.terms')}
              </a>
              <a href="/cookies-policy" className="hover:text-gold transition-colors text-center w-full md:w-auto">
                  {t('footer.cookies')}
              </a>
              <button onClick={() => navigate('/contact')} className="hover:text-gold transition-colors text-center w-full md:w-auto">
                  {t('footer.contact')}
              </button>
              <button onClick={() => navigate('/impressum')} className="hover:text-gold transition-colors text-center w-full md:w-auto">
                  {t('footer.impressum')}
              </button>
            </div>

            {/* FASE EA2 — Aviso legal Early Access (operador temporal) */}
            {isEarlyAccess && (
              <p className="max-w-2xl text-center text-xs leading-relaxed text-muted-foreground">
                {t('footer.ea_notice', 'Reforestal · Early Access — plataforma comunitaria, · proyecto en preparación para futura transferencia a Reforestal eG en constitución · Operador temporal:')}{' '}
                <span className="font-bold text-foreground">Peter Rosinski</span>
              </p>
            )}
 
            {/* Redes Sociales - Instagram */}
            <div className="flex items-center justify-center">
              <a 
                href="https://www.instagram.com/reforestal" 
                target="_blank" 
                rel="noopener noreferrer" 
                className="text-muted-foreground hover:text-foreground hover:bg-muted p-3 rounded-full transition-all flex items-center justify-center" 
                aria-label={t('footer.socials.instagram')} 
              >
                <Instagram className="w-5 h-5 md:w-6 md:h-6" />
              </a>
            </div>
            
        </div>
      </footer>
    </div>
  );
};
export default HomePage;
