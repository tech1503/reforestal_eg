/**
 * FASE 10 — Candado no destructivo «Próximamente».
 *
 * Cuando una bandera de `ui_feature_flags` (system_rules_config) está en
 * false, la ruta sigue existiendo y los componentes subyacentes se conservan
 * intactos: solo se renderiza esta pantalla 2.5D que explica qué hará la
 * sección al habilitarse desde /admin. Nada se borra ni se rompe: el núcleo
 * de puntos/misiones y la base de datos siguen funcionando.
 */
import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Lock, Sprout, ArrowLeft, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useSystemConfig } from '@/contexts/SystemConfigContext';

// Metadatos por bandera (claves literales → audit:i18n las valida en 4 idiomas)
const FLAG_META = {
  sorteos_comunitarios: {
    icon: '🎟️',
    titleKey: 'comingSoon.sorteos_comunitarios.title',
    descKey: 'comingSoon.sorteos_comunitarios.desc',
  },
  field_pioneer_d2d: {
    icon: '🌱',
    titleKey: 'comingSoon.field_pioneer_d2d.title',
    descKey: 'comingSoon.field_pioneer_d2d.desc',
  },
  governance_voting: {
    icon: '🗳️',
    titleKey: 'comingSoon.governance_voting.title',
    descKey: 'comingSoon.governance_voting.desc',
  },
  anastomose_in_person: {
    icon: '🤝',
    titleKey: 'comingSoon.anastomose_in_person.title',
    descKey: 'comingSoon.anastomose_in_person.desc',
  },
  trueque_physical_shipping: {
    icon: '📦',
    titleKey: 'comingSoon.trueque_physical_shipping.title',
    descKey: 'comingSoon.trueque_physical_shipping.desc',
  },
};

// FASE EA2 — metadatos de los candados dinámicos section_locks
// (claves literales → audit:i18n las valida en 4 idiomas)
const EA_LOCK_META = {
  tranches: {
    icon: '🏛️',
    titleKey: 'ea2.lock.tranches.title',
    descKey: 'ea2.lock.tranches.desc',
  },
  trueque: {
    icon: '🛒',
    titleKey: 'ea2.lock.trueque.title',
    descKey: 'ea2.lock.trueque.desc',
  },
  governance: {
    icon: '🗳️',
    titleKey: 'ea2.lock.governance.title',
    descKey: 'ea2.lock.governance.desc',
  },
  serendipity: {
    icon: '🎟️',
    titleKey: 'ea2.lock.serendipity.title',
    descKey: 'ea2.lock.serendipity.desc',
  },
  field_pioneer: {
    icon: '🌱',
    titleKey: 'ea2.lock.field_pioneer.title',
    descKey: 'ea2.lock.field_pioneer.desc',
  },
};

const ComingSoonFeatureGate = ({ flagKey, eaLockKey, cofoundersCta = false }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const shouldReduceMotion = useReducedMotion();
  // EA13 — en early_access el candado habla solo de la Plataforma Early Access
  // (gratuita) y de la futura Cooperativa Reforestal eG (sin pagos/SEPA/euros).
  const { isEarlyAccess } = useSystemConfig();
  const meta = (eaLockKey && EA_LOCK_META[eaLockKey]) || FLAG_META[flagKey] || {
    icon: '🔒',
    titleKey: 'comingSoon.default.title',
    descKey: 'comingSoon.default.desc',
  };

  return (
    <div className="min-h-[70vh] flex items-center justify-center p-6 bg-transparent">
      <motion.div
        initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 32, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={shouldReduceMotion ? { duration: 0.15 } : { type: 'spring', stiffness: 160, damping: 20 }}
        className="relative w-full max-w-lg overflow-hidden rounded-3xl border border-gold/30 bg-white/80 dark:bg-[#05231c]/80 backdrop-blur-2xl shadow-2xl dark:shadow-glow-lg p-8 text-center"
      >
        {/* halos 2.5D */}
        <div aria-hidden="true" className="pointer-events-none absolute -top-16 -left-16 h-48 w-48 rounded-full bg-[#cf9c2a]/25 dark:bg-[#cf9c2a]/10 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-16 -right-16 h-48 w-48 rounded-full bg-amber-400/25 dark:bg-amber-500/10 blur-3xl" />

        <div className="relative z-10">
          <motion.div
            animate={shouldReduceMotion ? undefined : { y: [0, -8, 0] }}
            transition={{ duration: 3.2, repeat: Infinity, ease: 'easeInOut' }}
            className="mx-auto mb-5 flex h-20 w-20 items-center justify-center rounded-full border border-gold/40 bg-gradient-gold shadow-glow"
          >
            <Lock className="h-9 w-9 text-[#1A1612]" />
          </motion.div>

          <Badge className="mb-4 bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-500/20 dark:text-amber-300 dark:border-0 font-black uppercase tracking-[0.25em] text-[10px] px-3 py-1">
            {t('comingSoon.badge', 'Próximamente')}
          </Badge>

          <h1 className="text-2xl md:text-3xl font-black tracking-tight text-slate-900 dark:text-white">
            <span className="mr-2">{meta.icon}</span>
            {t(meta.titleKey, 'Esta sección llega pronto')}
          </h1>

          <p className="mt-4 text-sm md:text-base leading-relaxed text-slate-600 dark:text-white/70 font-medium">
            {t(meta.descKey, 'Estamos preparando esta función. Mientras tanto, todo lo demás sigue funcionando con normalidad.')}
          </p>

          <div className="mt-5 inline-flex items-start gap-2 rounded-2xl border border-[#5b8370]/40 bg-[#5b8370]/10 dark:bg-[#243524]/60 px-4 py-3 text-left">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#5B3B04] dark:text-[#cf9c2a]" />
            <p className="text-[11px] leading-relaxed text-[#243524] dark:text-[#FEF1A7] font-semibold">
              {t('comingSoon.safe_note', 'Esta sección está bloqueada momentaneamente, estamos trabajando para brindarte lo mejor.')}
            </p>
          </div>

          {/* EA13 — solo en early_access: framing legal de marca (sin pagos/SEPA/euros) */}
          {isEarlyAccess && (
            <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground font-medium">
              {t('ea2.lock.ea_note', 'Plataforma Early Access (gratuita): esta sección se activará con la futura Cooperativa Reforestal eG.')}
            </p>
          )}

          <div className="mt-7 flex flex-col sm:flex-row items-center justify-center gap-3">
            {/*<Button onClick={() => navigate('/dashboard', { replace: true })} className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl">
              <ArrowLeft className="mr-2 h-4 w-4" />
              {t('comingSoon.back', 'Volver al panel')}
            </Button>*/}
            {cofoundersCta && (
              <Button onClick={() => navigate('/dashboard/cofounders')} className="btn-gold-gradient rounded-xl">
                {t('ea2.cofoundersCta', 'Ir a Cofundadores')}
              </Button>
            )}
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-muted-foreground">
              <Sprout className="h-3.5 w-3.5 text-emerald-500" />
              {t('comingSoon.growing', 'Seguimos plantando en el micelio…')}
            </span>
          </div>
        </div>
      </motion.div>
    </div>
  );
};

export default ComingSoonFeatureGate;
