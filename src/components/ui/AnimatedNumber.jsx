import React, { useEffect, useState } from 'react';
import { useMotionValue, useSpring, useMotionValueEvent, useReducedMotion } from 'framer-motion';
import { formatNumber } from '@/lib/utils';

/**
 * Número que "suma" fluidamente hacia su valor objetivo con físicas de spring.
 * Con prefers-reduced-motion renderiza el valor final al instante.
 */
export default function AnimatedNumber({
  value = 0,
  format = formatNumber,
  className,
  stiffness = 90,
  damping = 22,
  delay = 0,
}) {
  const shouldReduceMotion = useReducedMotion();
  const source = useMotionValue(0);
  const spring = useSpring(source, { stiffness, damping, restDelta: 0.5 });
  const [display, setDisplay] = useState(() => format(0));

  useMotionValueEvent(spring, 'change', (latest) => {
    setDisplay(format(latest));
  });

  useEffect(() => {
    if (shouldReduceMotion) {
      setDisplay(format(value));
      return undefined;
    }
    if (delay > 0) {
      const id = window.setTimeout(() => source.set(value), delay);
      return () => window.clearTimeout(id);
    }
    source.set(value);
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, delay, shouldReduceMotion]);

  return <span className={className}>{display}</span>;
}
