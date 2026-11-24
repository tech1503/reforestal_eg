import React, { useMemo } from 'react';
import { motion, useReducedMotion } from 'framer-motion';

const LeafShape = ({ size, color }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path
      d="M12 2C7.2 8.4 4.6 14.4 12 22c7.4-7.6 4.8-13.6 0-20Z"
      fill={color}
      fillOpacity="0.92"
      stroke="#1A1612"
      strokeOpacity="0.35"
      strokeWidth="0.8"
    />
    <path d="M12 6v13" stroke="#1A1612" strokeOpacity="0.4" strokeWidth="0.9" strokeLinecap="round" />
  </svg>
);

const LEAF_COLORS = ['#A3C9A8', '#2E4F3E', '#F4F1EA', '#7FB48A', '#CFE8CF'];

const BURST_EASE = [0.17, 0.67, 0.35, 1.2];
const FALL_EASE = [0.25, 0.4, 0.35, 1];

function rand(seed) {
  const x = Math.sin(seed * 999 + 7) * 10000;
  return x - Math.floor(x);
}

/**
 * Ráfaga de hojas "brote" coreografiada con framer-motion.
 * Anillo de choque + explosión radial + hojas cayendo.
 * El contenedor padre debe tener `position: relative` y `overflow: hidden`.
 * Con prefers-reduced-motion no renderiza nada (decorativo).
 */
export default function LeafBurst({ burstCount = 14, fallCount = 22 }) {
  const shouldReduceMotion = useReducedMotion();

  const burstLeaves = useMemo(
    () =>
      Array.from({ length: burstCount }, (_, i) => {
        const angle = (i / burstCount) * Math.PI * 2 + rand(i) * 0.5;
        const dist = 70 + rand(i + 40) * 90;
        return {
          id: `burst-${i}`,
          bx: Math.cos(angle) * dist,
          by: Math.sin(angle) * dist - 40,
          spin: 140 + rand(i + 80) * 260,
          size: 16 + rand(i + 120) * 18,
          delay: rand(i + 160) * 0.18,
          color: LEAF_COLORS[i % LEAF_COLORS.length],
        };
      }),
    [burstCount]
  );

  const fallingLeaves = useMemo(
    () =>
      Array.from({ length: fallCount }, (_, i) => ({
        id: `fall-${i}`,
        left: rand(i + 300) * 100,
        size: 12 + rand(i + 340) * 16,
        delay: 0.25 + rand(i + 380) * 1.6,
        drift: (rand(i + 420) - 0.5) * 160,
        spin: 180 + rand(i + 460) * 300,
        color: LEAF_COLORS[(i * 2 + 1) % LEAF_COLORS.length],
      })),
    [fallCount]
  );

  if (shouldReduceMotion) return null;

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      {/* Anillo de choque del brote */}
      <div className="absolute left-1/2 top-[38%] h-24 w-24 -translate-x-1/2 -translate-y-1/2">
        <motion.div
          className="absolute inset-0 rounded-full border-2 border-[#A3C9A8]"
          initial={{ scale: 0.55, opacity: 0.9 }}
          animate={{ scale: 1.9, opacity: 0 }}
          transition={{ duration: 1.6, ease: 'easeOut' }}
        />
        <motion.div
          className="absolute inset-0 rounded-full border border-[#F4F1EA]/70"
          initial={{ scale: 0.55, opacity: 0.8 }}
          animate={{ scale: 1.9, opacity: 0 }}
          transition={{ duration: 1.5, delay: 0.18, ease: 'easeOut' }}
        />
      </div>

      {/* Explosión radial de hojas desde el centro */}
      {burstLeaves.map((leaf) => (
        <motion.div
          key={leaf.id}
          className="absolute left-1/2 top-[38%]"
          initial={{ x: 0, y: 0, scale: 0.4, rotate: 0, opacity: 0 }}
          animate={{ x: leaf.bx, y: leaf.by, scale: 1.15, rotate: leaf.spin, opacity: [0, 1, 1, 0] }}
          transition={{ duration: 1.5, delay: leaf.delay, ease: BURST_EASE, opacity: { duration: 1.5, delay: leaf.delay, times: [0, 0.15, 0.7, 1] } }}
        >
          <LeafShape size={leaf.size} color={leaf.color} />
        </motion.div>
      ))}

      {/* Hojas cayendo en toda la superficie */}
      {fallingLeaves.map((leaf) => (
        <motion.div
          key={leaf.id}
          className="absolute -top-6"
          style={{ left: `${leaf.left}%` }}
          initial={{ y: '-12%', x: 0, rotate: 0, opacity: 0 }}
          animate={{ y: 480, x: leaf.drift, rotate: leaf.spin, opacity: [0, 1, 1, 0] }}
          transition={{ duration: 3.4, delay: leaf.delay, ease: FALL_EASE, opacity: { duration: 3.4, delay: leaf.delay, times: [0, 0.1, 0.75, 1] } }}
        >
          <LeafShape size={leaf.size} color={leaf.color} />
        </motion.div>
      ))}
    </div>
  );
}
