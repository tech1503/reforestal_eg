import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';

/**
 * Fase 5 — Iconografía botánica SVG nítida para los 3 pilares:
 *  A = Umweltschutz & Impact (brote/hoja)
 *  D = Daten & Fakten (base de datos / barras)
 *  C = Community & Myzel (red de nodos)
 * Colores: tokens de marca (emerald/moss para A, gold para D, mint para C).
 */

const PILLAR_COLORS = {
  A: { main: '#17a277', soft: '#82c6ba', glow: 'rgba(23,162,119,0.5)' },
  D: { main: '#C59B27', soft: '#FEF1A7', glow: 'rgba(197,155,39,0.5)' },
  C: { main: '#82c6ba', soft: '#c4d1c0', glow: 'rgba(130,198,186,0.5)' },
};

export const PillarIcon = ({ pillar = 'A', size = 28, className, animate = true, lit = false }) => {
  const shouldReduceMotion = useReducedMotion();
  const c = PILLAR_COLORS[pillar] || PILLAR_COLORS.A;
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 48 48',
    fill: 'none',
    className: cn('shrink-0', className),
    role: 'img',
    'aria-label': `Pilar ${pillar}`,
  };

  const Wrapper = animate && !shouldReduceMotion ? motion.svg : 'svg';
  const motionProps = animate && !shouldReduceMotion
    ? { initial: { scale: 0.8, opacity: 0 }, animate: { scale: 1, opacity: 1 }, whileHover: { scale: 1.12, rotate: 4 }, transition: { type: 'spring', stiffness: 260, damping: 18 } }
    : {};

  return (
    <Wrapper {...common} {...motionProps} style={lit ? { filter: `drop-shadow(0 0 8px ${c.glow})` } : undefined}>
      {pillar === 'A' && (
        <g stroke={c.main} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M24 42 C24 30 24 22 24 14" />
          <path d="M24 26 C16 24 11 18 10 10 C18 11 23 16 24 24" fill={c.soft} fillOpacity="0.35" />
          <path d="M24 20 C32 18 37 12 38 5 C30 6 25 11 24 18" fill={c.soft} fillOpacity="0.35" />
          <path d="M14 42 H34" stroke={c.main} />
        </g>
      )}
      {pillar === 'D' && (
        <g stroke={c.main} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <ellipse cx="24" cy="10" rx="14" ry="5.5" fill={c.soft} fillOpacity="0.3" />
          <path d="M10 10 V24 C10 26.8 16.3 32 24 32 C31.7 32 38 26.8 38 24 V10" />
          <path d="M10 24 V38 C10 40.8 16.3 46 24 46 C31.7 46 38 40.8 38 38 V24" />
          <path d="M10 17 C10 19.8 16.3 25 24 25 C31.7 25 38 19.8 38 17" stroke={c.soft} />
        </g>
      )}
      {pillar === 'C' && (
        <g stroke={c.main} strokeWidth="2.4" strokeLinecap="round">
          <circle cx="24" cy="24" r="5" fill={c.main} fillOpacity="0.25" />
          <circle cx="24" cy="24" r="5" />
          <circle cx="9" cy="12" r="4" fill={c.soft} fillOpacity="0.4" />
          <circle cx="39" cy="12" r="4" fill={c.soft} fillOpacity="0.4" />
          <circle cx="9" cy="36" r="4" fill={c.soft} fillOpacity="0.4" />
          <circle cx="39" cy="36" r="4" fill={c.soft} fillOpacity="0.4" />
          <path d="M20.5 21 L12 14 M27.5 21 L36 14 M20.5 27 L12 34 M27.5 27 L36 34" stroke={c.soft} />
        </g>
      )}
    </Wrapper>
  );
};

export default PillarIcon;
