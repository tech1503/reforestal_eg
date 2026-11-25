import React from 'react';
import { useTranslation } from 'react-i18next';
import { motion, useReducedMotion } from 'framer-motion';
import { Minus, Plus, Leaf } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { regulatorSum } from '@/utils/phase5MissionsSkillTree';

/**
 * Fase 5 — Reguladores circulares SVG (ui_type 'circular_slider').
 * Cada polo tiene un anillo de progreso; la suma debe ser EXACTAMENTE 100%.
 * Táctil y accesible: botones +/- y slider nativo por polo.
 */
const RING_COLORS = ['#17a277', '#C59B27', '#5b8370', '#82c6ba', '#cf9c2a', '#4E614E'];

const Ring = ({ label, value, max, color, onChange, index }) => {
  const size = 92;
  const stroke = 9;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.min(1, (value || 0) / 100);
  const offset = c * (1 - pct);
  const shouldReduceMotion = useReducedMotion();

  return (
    <div className="flex flex-col items-center gap-1.5 min-w-[104px]">
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="-rotate-90">
          <circle cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} className="ring-track" fill="none" />
          <motion.circle
            cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} fill="none"
            className="ring-fill"
            stroke={color}
            strokeDasharray={c}
            initial={shouldReduceMotion ? offset : c}
            animate={{ strokeDashoffset: offset }}
            transition={{ duration: shouldReduceMotion ? 0 : 0.35, ease: [0.22, 1, 0.36, 1] }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-lg font-black leading-none" style={{ color }}>{value || 0}%</span>
          <span className="text-[9px] font-bold text-muted-foreground uppercase tracking-wide">{label?.slice(0, 12)}</span>
        </div>
      </div>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => onChange(Math.max(0, (value || 0) - 5))}
          aria-label={`${label}: -5%`}
          className="w-7 h-7 rounded-full border border-border bg-background hover:bg-muted flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5b8370]"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <input
          type="range" min="0" max={max} step="5" value={value || 0}
          onChange={(e) => onChange(parseInt(e.target.value, 10))}
          aria-label={`${label} (%)`}
          className="w-16 h-2 accent-[#17a277] cursor-pointer"
        />
        <button
          type="button"
          onClick={() => onChange(Math.min(max, (value || 0) + 5))}
          aria-label={`${label}: +5%`}
          className="w-7 h-7 rounded-full border border-border bg-background hover:bg-muted flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5b8370]"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>
      <span className="text-[10px] font-semibold text-center text-muted-foreground leading-tight px-1">{label}</span>
    </div>
  );
};

const CircularRegulator = ({ poles = [], values = {}, onChange }) => {
  const { t } = useTranslation();
  const total = regulatorSum(values);
  const remaining = 100 - total;
  const labels = poles.map((p) => (typeof p === 'string' ? p : p.pole));

  // Al subir un polo, recorta los demás si la suma supera 100 (igual que el lineal)
  const handleChange = (idx, newValue) => {
    const next = { ...values };
    const key = labels[idx];
    const diff = newValue - (values[key] || 0);
    if (remaining - diff < 0) {
      // recorta desde el último polo distinto
      for (let i = labels.length - 1; i >= 0; i--) {
        if (i === idx) continue;
        const k = labels[i];
        const take = Math.min(next[k] || 0, diff - remaining);
        if (take > 0) { next[k] = (next[k] || 0) - take; }
        if (remaining - diff + take >= 0) break;
      }
    }
    next[key] = newValue;
    onChange(next);
  };

  return (
    <div className="space-y-4 bg-card/60 backdrop-blur-xl p-4 lg:p-6 rounded-xl border border-border shadow-sm relative overflow-hidden">
      <div className="absolute top-0 right-0 w-32 h-32 rounded-full blur-[40px] pointer-events-none" style={{ background: 'rgba(23,162,119,0.12)' }} />
      <div className="flex justify-between items-center mb-3 relative z-10">
        <span className="font-bold text-foreground text-sm flex items-center gap-2">
          <Leaf className="w-4 h-4" style={{ color: '#17a277' }} />
          {t('phase5.blocks.regulator_circular', 'Reguladores circulares — suma exacta 100%')}
        </span>
        <Badge
          variant={remaining === 0 ? 'default' : 'secondary'}
          className={cn('px-2 py-1 shadow-sm font-bold text-xs', remaining === 0 && 'text-white')}
          style={remaining === 0 ? { background: '#17a277' } : undefined}
        >
          {remaining}% {t('mission.remaining', 'Restante')}
        </Badge>
      </div>
      <div className="flex flex-wrap justify-center gap-3 relative z-10">
        {labels.map((label, idx) => (
          <Ring
            key={label + idx}
            index={idx}
            label={label}
            value={values[label] || 0}
            max={100}
            color={RING_COLORS[idx % RING_COLORS.length]}
            onChange={(v) => handleChange(idx, v)}
          />
        ))}
      </div>
    </div>
  );
};

export default CircularRegulator;
