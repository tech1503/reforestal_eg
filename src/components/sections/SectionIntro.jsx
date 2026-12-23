import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { HelpCircle, ChevronDown } from 'lucide-react';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { cn } from '@/lib/utils';

/**
 * FASE 9 — Banner introductorio colapsable "¿Cómo funciona esta sección?".
 * Explica en 2–3 líneas qué hace el socio aquí y qué gana.
 * Uso: <SectionIntro id="wallet" />  →  claves sectionIntro.<id>.{title,body}
 *
 * EA13 — MODO DUAL: en early_access usa sectionIntro.<id>.body_ea (texto EA,
 * con fallback a body); en production usa sectionIntro.<id>.body (texto
 * operativo de la Cooperativa Reforestal eG). Al pasar a production no hay
 * mezcla de textos.
 */
const SectionIntro = ({ id, className }) => {
  const { t } = useTranslation();
  const { isEarlyAccess } = useSystemConfig();
  const [open, setOpen] = useState(false);
  const title = t(`sectionIntro.${id}.title`, '');
  const body = isEarlyAccess
    ? t(`sectionIntro.${id}.body_ea`, t(`sectionIntro.${id}.body`, ''))
    : t(`sectionIntro.${id}.body`, '');

  return (
    <div className={cn('rounded-2xl border border-[#A3C9A8]/30 bg-gradient-to-br from-[#2E4F3E]/10 to-transparent dark:from-[#A3C9A8]/10 dark:to-transparent shadow-sm overflow-hidden', className)}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 px-4 py-3 text-left transition-colors hover:bg-[#A3C9A8]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A3C9A8]"
      >
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#2E4F3E]/15 text-[#2E4F3E] dark:bg-[#A3C9A8]/20 dark:text-[#A3C9A8]">
          <HelpCircle size={15} />
        </span>
        <span className="flex-1 text-xs font-black uppercase tracking-[0.15em] text-[#2E4F3E] dark:text-[#A3C9A8]">
          {t('sectionIntro.how', '¿Cómo funciona esta sección?')}
        </span>
        <ChevronDown size={15} className={cn('shrink-0 text-muted-foreground transition-transform duration-300', open && 'rotate-180')} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: 'easeInOut' }}
            className="overflow-hidden"
          >
            <div className="px-4 pb-4 pl-[3.25rem]">
              <p className="text-sm font-extrabold text-[#1A1612] dark:text-[#F4F1EA]">{title}</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{body}</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default SectionIntro;
