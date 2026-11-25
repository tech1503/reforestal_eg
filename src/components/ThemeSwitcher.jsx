import React from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/contexts/ThemeContext';
import { Sun, Moon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';

/**
 * Fase 5 — Selector de tema Dark/Light accesible (barra superior y perfil).
 * Persiste en localStorage vía ThemeContext (respeta prefers-color-scheme).
 */
const ThemeSwitcher = ({ className, showLabel = false }) => {
  const { theme, toggleTheme } = useTheme();
  const { t } = useTranslation();
  const shouldReduceMotion = useReducedMotion();
  const isDark = theme === 'dark';

  const label = isDark
    ? t('phase5.theme.to_light', 'Cambiar a modo claro')
    : t('phase5.theme.to_dark', 'Cambiar a modo oscuro');

  return (
    <Button
      variant="ghost"
      size={showLabel ? 'default' : 'icon'}
      onClick={toggleTheme}
      className={`relative overflow-hidden hover:bg-accent hover:text-accent-foreground ${className}`}
      aria-label={label}
      aria-pressed={isDark}
      title={label}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={theme}
          initial={shouldReduceMotion ? { opacity: 0 } : { y: -20, opacity: 0, rotate: -45 }}
          animate={{ y: 0, opacity: 1, rotate: 0 }}
          exit={shouldReduceMotion ? { opacity: 0 } : { y: 20, opacity: 0, rotate: 45 }}
          transition={{ duration: 0.2, ease: 'easeInOut' }}
          className="flex items-center gap-2"
        >
          {isDark ? (
            <Sun className="h-5 w-5 text-amber-500" />
          ) : (
            <Moon className="h-5 w-5 text-[#5b8370]" />
          )}
          {showLabel && <span className="text-xs font-bold">{isDark ? t('phase5.theme.dark', 'Oscuro') : t('phase5.theme.light', 'Claro')}</span>}
        </motion.div>
      </AnimatePresence>
    </Button>
  );
};

export default ThemeSwitcher;
