/**
 * Fase C5 — Capa de fondo animada viva, 100 % con tokens nativos de marca
 * (var(--brand-*) de src/index.css) y adaptable a modo claro/oscuro.
 *
 * Reglas GPU-safe: SOLO se animan `transform` (translate/scale) y `opacity`
 * vía framer-motion; cero `filter`/`blur`. Respeta prefers-reduced-motion.
 */
import React from 'react';
import { motion } from 'framer-motion';

// Partículas deterministas (sin Math.random → estable en tests/SSR)
const PARTICLES = Array.from({ length: 14 }, (_, i) => {
  const seed = (i * 137.5) % 100;
  return {
    left: `${(seed * 7.13) % 100}%`,
    top: `${(seed * 3.71) % 100}%`,
    size: 3 + ((i * 13) % 5),
    duration: 9 + ((i * 7) % 9),
    delay: (i * 0.7) % 4,
    drift: 12 + ((i * 11) % 18),
  };
});

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const ForestBackdrop = () => {
  const reduced = prefersReducedMotion();
  const animate = reduced ? {} : undefined;

  return (
    <div aria-hidden="true" data-testid="forest-backdrop" className="pointer-events-none fixed inset-0 overflow-hidden">
      {/* Resplandores orgánicos suaves con tokens de marca (bosque + dorado) */}
      <motion.div
        className="absolute -top-32 -left-24 h-[28rem] w-[28rem] rounded-full opacity-20 dark:opacity-35"
        style={{ background: 'radial-gradient(circle at center, var(--brand-moss) 0%, transparent 65%)' }}
        animate={animate ?? { x: [0, 44, 0], y: [0, 26, 0], scale: [1, 1.08, 1] }}
        transition={{ duration: 18, repeat: Infinity, ease: 'easeInOut' }}
      />
      <motion.div
        className="absolute top-1/3 -right-32 h-[30rem] w-[30rem] rounded-full opacity-15 dark:opacity-30"
        style={{ background: 'radial-gradient(circle at center, var(--brand-emerald) 0%, transparent 65%)' }}
        animate={animate ?? { x: [0, -50, 0], y: [0, -30, 0], scale: [1, 1.12, 1] }}
        transition={{ duration: 22, repeat: Infinity, ease: 'easeInOut' }}
      />
      <motion.div
        className="absolute -bottom-40 left-1/4 h-[26rem] w-[26rem] rounded-full opacity-15 dark:opacity-25"
        style={{ background: 'radial-gradient(circle at center, var(--brand-gold) 0%, transparent 60%)' }}
        animate={animate ?? { x: [0, 30, 0], y: [0, -36, 0], scale: [1, 1.1, 1] }}
        transition={{ duration: 20, repeat: Infinity, ease: 'easeInOut' }}
      />
      {/* Partículas flotantes sutiles (polen del bosque) */}
      {PARTICLES.map((p, i) => (
        <motion.span
          key={`particle-${i}`}
          className="absolute rounded-full bg-[var(--brand-gold)] opacity-30 dark:bg-[var(--brand-gold-light)]"
          style={{ left: p.left, top: p.top, width: p.size, height: p.size }}
          animate={animate ?? { y: [0, -p.drift, 0], opacity: [0.12, 0.45, 0.12] }}
          transition={{ duration: p.duration, delay: p.delay, repeat: Infinity, ease: 'easeInOut' }}
        />
      ))}
    </div>
  );
};

export default ForestBackdrop;
