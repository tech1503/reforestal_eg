import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';

/**
 * Fase 5 — Sello de Lacre (Wachssiegel) con relieve metálico/cera.
 * Usado en la Credencial Digital Naturwertberater/in (D2D) y en reguladores al 100%.
 */
const WaxSeal = ({ size = 96, label = 'eG', className, tilt = true }) => {
  const shouldReduceMotion = useReducedMotion();
  const id = React.useId().replace(/[^a-zA-Z0-9]/g, '');

  const Wrapper = tilt && !shouldReduceMotion ? motion.div : 'div';
  const motionProps = tilt && !shouldReduceMotion
    ? {
        whileHover: { rotateY: 14, rotateX: -8, scale: 1.06 },
        transition: { type: 'spring', stiffness: 220, damping: 16 },
      }
    : {};

  return (
    <Wrapper
      className={cn('tilt-scene wax-seal', className)}
      style={{ width: size, height: size }}
      {...motionProps}
      role="img"
      aria-label="Sello de lacre de Reforestal eG"
    >
      <svg width={size} height={size} viewBox="0 0 120 120" className="w-full h-full">
        <defs>
          <radialGradient id={`wax-${id}`} cx="38%" cy="32%" r="80%">
            <stop offset="0%" stopColor="#e05252" />
            <stop offset="45%" stopColor="#b02e2e" />
            <stop offset="100%" stopColor="#6e1414" />
          </radialGradient>
          <radialGradient id={`waxGold-${id}`} cx="38%" cy="32%" r="80%">
            <stop offset="0%" stopColor="#fef1a7" />
            <stop offset="55%" stopColor="#cf9c2a" />
            <stop offset="100%" stopColor="#734b07" />
          </radialGradient>
        </defs>
        {/* borde irregular de cera */}
        <path
          d="M60 6 C74 4 88 10 98 20 C110 30 116 44 114 60 C112 78 108 92 96 102 C84 112 70 116 56 114 C40 112 26 106 18 94 C8 82 4 66 6 52 C8 34 16 18 30 10 C40 5 50 7 60 6 Z"
          fill={`url(#wax-${id})`}
        />
        {/* anillo interior con relieve */}
        <circle cx="60" cy="60" r="42" fill="none" stroke="#f3c1c1" strokeOpacity="0.55" strokeWidth="2" className="wax-seal-inner" />
        <circle cx="60" cy="60" r="36" fill={`url(#waxGold-${id})`} />
        <circle cx="60" cy="60" r="36" fill="none" stroke="#5B3B04" strokeOpacity="0.6" strokeWidth="1.5" />
        {/* texto circular */}
        <defs>
          <path id={`sealArc-${id}`} d="M60,60 m-29,0 a29,29 0 1,1 58,0 a29,29 0 1,1 -58,0" fill="none" />
        </defs>
        <text fontSize="8.2" fontWeight="800" fill="#5B3B04" letterSpacing="1.6">
          <textPath href={`#sealArc-${id}`}>REFORESTAL eG · NATURWERT ·</textPath>
        </text>
        {/* hoja central */}
        <g stroke="#063127" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" transform="translate(60 62)">
          <path d="M0 12 C0 4 0 -2 0 -10" />
          <path d="M0 2 C-7 0 -11 -5 -12 -12 C-5 -11 0 -6 0 0 Z" fill="#17a277" fillOpacity="0.85" stroke="none" />
          <path d="M0 -4 C7 -6 11 -11 12 -18 C5 -17 0 -12 0 -6 Z" fill="#82c6ba" fillOpacity="0.9" stroke="none" />
        </g>
        {label && (
          <text x="60" y="98" textAnchor="middle" fontSize="9" fontWeight="900" fill="#f3c1c1" letterSpacing="2">{label}</text>
        )}
      </svg>
    </Wrapper>
  );
};

export default WaxSeal;
