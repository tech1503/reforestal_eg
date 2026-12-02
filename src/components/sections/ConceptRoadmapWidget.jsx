/**
 * FASE 10 — Mapa Conceptual Interactivo 2.5D del dashboard.
 *
 * Tarjeta visual con nodos ampliables y flechas que explica en lenguaje
 * sencillo el modelo Reforestal: quiénes somos, tu Land-Dollar
 * (https://www.reforest.al/[nickname]), puntos/bonos y reloj de maduración,
 * la Red Myzel de 4 grados, XP y misiones (3 pilares × 10 niveles) y el
 * Mercado Comunitario con sus próximas etapas.
 */
import React, { useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import {
  Compass, Banknote, Coins, Network, Trophy, ShoppingBag, ChevronDown, ArrowDown, Map, Landmark
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { pointsPerDm2, pointsPerM2, maturityDays, dm2PerM2 } from '@/utils/phase95SystemConfig';
import { uiFeatureFlags } from '@/utils/phase95SystemConfig';
import { appUrlFor } from '@/utils/phase4Phygital';
import { useAuth } from '@/contexts/SupabaseAuthContext';

const NODE_DEFS = [
  { id: 'who', icon: Compass, titleKey: 'conceptRoadmap.n1.title', bodyKey: 'conceptRoadmap.n1.body' },
  { id: 'landdollar', icon: Banknote, titleKey: 'conceptRoadmap.n2.title', bodyKey: 'conceptRoadmap.n2.body' },
  { id: 'points', icon: Coins, titleKey: 'conceptRoadmap.n3.title', bodyKey: 'conceptRoadmap.n3.body' },
  { id: 'myzel', icon: Network, titleKey: 'conceptRoadmap.n4.title', bodyKey: 'conceptRoadmap.n4.body' },
  { id: 'xp', icon: Trophy, titleKey: 'conceptRoadmap.n5.title', bodyKey: 'conceptRoadmap.n5.body' },
  { id: 'tranches', icon: Landmark, titleKey: 'conceptRoadmap.n7.title', bodyKey: 'conceptRoadmap.n7.body' },
  { id: 'market', icon: ShoppingBag, titleKey: 'conceptRoadmap.n6.title', bodyKey: 'conceptRoadmap.n6.body' },
];

const ConceptRoadmapWidget = () => {
  const { t } = useTranslation();
  const { profile } = useAuth();
  const { config } = useSystemConfig();
  const shouldReduceMotion = useReducedMotion();
  const [open, setOpen] = useState('who');

  const pPerDm2 = pointsPerDm2(config);
  const pPerM2 = pointsPerM2(config);
  const perM2 = dm2PerM2(config);
  const matDays = maturityDays(config);
  const flags = uiFeatureFlags(config);
  const myLink = appUrlFor(profile?.nickname || profile?.referral_code || 'start');

  const nextStages = [
    { key: 'sorteos_comunitarios', label: t('conceptRoadmap.next.raffles', 'Sorteos Comunitarios') },
    { key: 'governance_voting', label: t('conceptRoadmap.next.voting', 'Votaciones de la cooperativa') },
    { key: 'field_pioneer_d2d', label: t('conceptRoadmap.next.pioneers', 'Pioneros de Campo') },
  ];

  return (
    <motion.section
      initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 40 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-50px' }}
      transition={shouldReduceMotion ? { duration: 0.15 } : { type: 'spring', stiffness: 160, damping: 24 }}
      className="pt-14 pb-6"
      aria-label={t('conceptRoadmap.aria', 'Mapa conceptual del modelo Reforestal')}
    >
      <div className="flex flex-col items-center text-center mb-10">
        <Badge className="bg-emerald-100 text-emerald-800 border-emerald-300 dark:border-0 dark:bg-white/10 dark:text-white mb-3 px-4 py-1.5 font-bold tracking-widest shadow-sm">
          <Map className="w-3.5 h-3.5 mr-1.5 inline" /> {t('conceptRoadmap.badge', 'Mapa conceptual')}
        </Badge>
        <h3 className="text-3xl md:text-4xl font-black text-slate-900 dark:text-white">
          {t('conceptRoadmap.title', 'Cómo funciona el micelio, paso a paso')}
        </h3>
        <p className="text-slate-600 dark:text-white/60 mt-3 max-w-2xl font-medium">
          {t('conceptRoadmap.subtitle', 'Toca cada nodo para entender qué es cada pieza y cómo crece tu impacto real.')}
        </p>
      </div>

      <div className="max-w-3xl mx-auto relative">
        {/* línea vertical 2.5D */}
        <div aria-hidden="true" className="absolute left-[27px] top-4 bottom-4 w-px bg-gradient-to-b from-emerald-400/60 via-gold/50 to-purple-400/50" />

        <div className="space-y-4">
          {NODE_DEFS.map((n, i) => {
            const Icon = n.icon;
            const isOpen = open === n.id;
            return (
              <div key={n.id} className="relative pl-16">
                {/* nodo circular */}
                <motion.div
                  animate={shouldReduceMotion ? undefined : { scale: [1, 1.08, 1] }}
                  transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut', delay: i * 0.3 }}
                  className={`absolute left-0 top-1 flex h-14 w-14 items-center justify-center rounded-2xl border shadow-lg transition-colors ${
                    isOpen
                      ? 'bg-gradient-gold border-gold/60 shadow-glow text-[#1A1612]'
                      : 'bg-white dark:bg-[#05231c] border-slate-200 dark:border-white/15 text-emerald-600 dark:text-emerald-300'
                  }`}
                >
                  <Icon className="h-6 w-6" />
                </motion.div>

                <button
                  type="button"
                  onClick={() => setOpen(isOpen ? null : n.id)}
                  aria-expanded={isOpen}
                  className={`w-full text-left rounded-2xl border bg-white/80 dark:bg-[#05231c]/70 backdrop-blur-xl p-5 transition-all duration-300 hover:-translate-y-0.5 hover:shadow-xl ${
                    isOpen ? 'border-gold/50 shadow-glow' : 'border-slate-200 dark:border-white/10 shadow-md'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <h4 className="font-black text-slate-900 dark:text-white text-base md:text-lg">
                      <span className="text-gold mr-2">{i + 1}.</span>
                      {t(n.titleKey)}
                    </h4>
                    <ChevronDown className={`h-5 w-5 shrink-0 text-muted-foreground transition-transform duration-300 ${isOpen ? 'rotate-180 text-gold' : ''}`} />
                  </div>

                  <AnimatePresence initial={false}>
                    {isOpen && (
                      <motion.div
                        initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.25 }}
                        className="overflow-hidden"
                      >
                        <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-white/70 font-medium">
                          {t(n.bodyKey, '', {
                            pointsPerDm2: pPerDm2,
                            pointsPerM2: pPerM2,
                            dm2PerM2: perM2,
                            maturityDays: matDays,
                            myLink,
                          })}
                        </p>
                        {n.id === 'market' && (
                          <div className="mt-3 flex flex-wrap gap-2">
                            {nextStages.map((s) => (
                              <span
                                key={s.key}
                                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider ${
                                  flags[s.key]
                                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                    : 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                                }`}
                              >
                                {flags[s.key] ? '✅' : '🔒'} {s.label}
                                {!flags[s.key] && ` · ${t('conceptRoadmap.soon', 'Próximamente')}`}
                              </span>
                            ))}
                          </div>
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </button>

                {i < NODE_DEFS.length - 1 && (
                  <ArrowDown aria-hidden="true" className="absolute left-[24px] -bottom-4 h-4 w-4 text-gold/60 z-10" />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </motion.section>
  );
};

export default ConceptRoadmapWidget;
