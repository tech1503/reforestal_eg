/**
 * Fase C5 — CTA principal dorado (Gold) con degradado oficial
 * (bg-gradient-gold de tailwind.config.js), brillo shimmer elegante y
 * micro-interacciones whileHover/whileTap.
 *
 * GPU-safe: el shimmer anima SOLO `transform` (x) del overlay; el botón
 * anima solo `scale`. Cero `filter`/`blur`.
 */
import React from 'react';
import { motion } from 'framer-motion';

const GoldCta = ({ children, onClick, icon: Icon, className = '', ...rest }) => (
  <motion.button
    type="button"
    onClick={onClick}
    whileHover={{ scale: 1.03 }}
    whileTap={{ scale: 0.97 }}
    transition={{ type: 'tween', duration: 0.15 }}
    className={`relative overflow-hidden rounded-full bg-gradient-gold px-6 py-2.5 font-black text-[#063127] shadow-glow ${className}`}
    {...rest}
  >
    {/* Shimmer: franja luminosa con token dorado oficial, solo transform */}
    <motion.span
      aria-hidden="true"
      className="absolute inset-y-0 w-1/3"
      style={{ background: 'linear-gradient(90deg, transparent, var(--brand-gold-light), transparent)' }}
      animate={{ x: ['-150%', '350%'] }}
      transition={{ duration: 2.8, repeat: Infinity, ease: 'easeInOut' }}
    />
    <span className="relative z-10 inline-flex items-center justify-center gap-2">
      {children}
      {Icon && <Icon className="h-4 w-4" />}
    </span>
  </motion.button>
);

export default GoldCta;
