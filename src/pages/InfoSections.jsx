import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  HelpCircle, Sprout, ShieldCheck, 
  BarChart3, Coins, ChevronDown,
  ArrowRight, HeartHandshake,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import logoLandDollar from '@/assets/land-dolar-base1.webp';

const InfoSections = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [activeFaq, setActiveFaq] = useState(null);

  const faqs = [
    { id: 1, icon: <HeartHandshake className="w-5 h-5 text-emerald-700" /> },
    { id: 2, icon: <Sprout className="w-5 h-5 text-emerald-700" /> },
    { id: 3, icon: <ShieldCheck className="w-5 h-5 text-emerald-700" /> },
    { id: 4, icon: <BarChart3 className="w-5 h-5 text-emerald-700" /> },
    { id: 5, icon: <Coins className="w-5 h-5 text-emerald-700" /> }
  ];
 
  return (
    <div className="w-full relative overflow-hidden">
       
      <section id="faq-section" className="w-full bg-white py-24 relative z-10">
        <div className="max-w-5xl mx-auto px-6">
          <div className="text-center mb-16">
            <motion.div 
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-emerald-50 border border-emerald-100 text-emerald-800 text-sm font-bold mb-6 shadow-sm"
            >
              <HelpCircle size={18} />
              <span className="uppercase tracking-widest">
                {t('faq_pioneers.badge_knowledge', 'Knowledge Base')}
              </span>
            </motion.div>
 
            <h2 className="text-4xl md:text-5xl font-extrabold text-slate-900 mb-6 drop-shadow-sm">
              {t('faq_pioneers.faq_title', 'Frequently Asked Questions')}
            </h2>
 
            <p className="text-slate-600 max-w-2xl mx-auto text-lg">
              {t('faq_pioneers.faq_subtitle', 'Understand how we are transforming conservation into a truly sustainable economic model.')}
            </p>
          </div>

          <div className="grid gap-5 mx-auto">
            {faqs.map((faq, index) => (
              <motion.div 
                key={faq.id}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: index * 0.1 }}
                className={`border rounded-2xl overflow-hidden transition-all duration-300 ${
                  activeFaq === faq.id 
                    ? 'bg-white border-emerald-600 shadow-md' 
                    : 'bg-slate-50 border-slate-200 hover:border-emerald-600/50'
                }`}>
                <button
                  onClick={() => setActiveFaq(activeFaq === faq.id ? null : faq.id)}
                  className="w-full flex items-center justify-between p-6 text-left"
                >
                  <div className="flex items-center gap-5">
                    <div className="p-3 rounded-xl bg-emerald-100/50 shadow-inner">
                      {faq.icon}
                    </div>

                    <span className={`font-bold text-lg pr-4 ${activeFaq === faq.id ? 'text-emerald-700' : 'text-slate-800'}`}>
                      {t(`faq_pioneers.faq_q${faq.id}`, `Question ${faq.id} missing translation`)}
                    </span>
                  </div>
 
                  <ChevronDown className={`w-6 h-6 shrink-0 text-emerald-700 transform transition-transform duration-300 ${activeFaq === faq.id ? 'rotate-180' : ''}`} />
                </button>
                 
                <AnimatePresence>
                  {activeFaq === faq.id && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.3, ease: "easeInOut" }}
                      className="px-6 pb-6 text-slate-600 leading-relaxed ml-[4.5rem] text-base"
                    >
                      {t(`faq_pioneers.faq_a${faq.id}`, `Answer ${faq.id} missing translation`)}
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* SYNC-4 — Land-Dollar: "A New Symbol of Value." */}
      <section id="land-dollar-section" className="relative py-24 md:py-32 overflow-hidden bg-darkBgDeep border-t border-olive/10">
        <div className="absolute inset-0 bg-[url('https://www.transparenttextures.com/patterns/stardust.png')] opacity-10 mix-blend-overlay z-0" />
        <div className="absolute top-0 right-0 -translate-y-1/4 translate-x-1/4 w-[800px] h-[800px] bg-emerald-500/10 rounded-full blur-[140px] z-0 pointer-events-none" />
        <div className="absolute bottom-0 left-0 translate-y-1/4 -translate-x-1/4 w-[600px] h-[600px] bg-gold/5 rounded-full blur-[100px] z-0 pointer-events-none" />

        <div className="relative z-20 max-w-6xl mx-auto px-6 grid lg:grid-cols-2 gap-16 items-center">
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            whileInView={{ opacity: 1, scale: 1 }}
            viewport={{ once: true }}
            className="flex justify-center order-2 lg:order-1"
          >
            <img
              src={logoLandDollar}
              alt="Land Dollar"
              className="w-64 md:w-96 h-auto object-contain drop-shadow-[0_20px_50px_rgba(163,201,168,0.25)]"
            />
          </motion.div>

          <div className="space-y-6 order-1 lg:order-2">
            <motion.div initial={{ opacity: 0, x: -30 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }}>
              <div className="inline-flex items-center gap-2 text-darkBgDeep font-bold tracking-widest text-xs uppercase mb-6 bg-gold px-4 py-2 rounded-full shadow-glow">
                <Coins size={18} />
                <span>{t('info.symbol_section.badge', 'Land-Dollar')}</span>
              </div>
              <h2 className="text-4xl md:text-5xl font-black text-white leading-tight mb-6 drop-shadow-md">
                {t('info.symbol_section.title', 'A New Symbol of Value.')}
              </h2>
              <p className="text-light/80 text-lg leading-relaxed font-light">
                {t('info.symbol_section.body1')}
              </p> <br />
              <p className="text-light/80 text-lg leading-relaxed font-light">
                {t('info.symbol_section.body2')}
              </p>
              <Button
                onClick={() => navigate('/auth')}
                className="mt-4 h-auto py-4 px-8 rounded-full bg-gradient-gold text-foreground font-bold hover:scale-105 shadow-glow-lg transition-all text-base"
              >
                {t('info.symbol_section.cta', 'Get My Digital Land Dollar')} <ArrowRight className="ml-2 w-5 h-5 inline-block" />
              </Button>
            </motion.div>
          </div>
        </div>
      </section>
 
    </div>
  );
};

export default InfoSections;
