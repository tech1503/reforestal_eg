import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Zap, Network } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import AnimatedNumber from '@/components/ui/AnimatedNumber';

/* Easing premium (Premium archetype): desaceleración marcada en entradas */
const EASE_OUT_QUINT = [0.22, 1, 0.36, 1];
const EASE_OUT_EXPO = [0.16, 1, 0.3, 1];
const MEDALLION_SPRING = { type: 'spring', stiffness: 220, damping: 16 };

const PARTICLE_COUNT = 5;

/**
 * Split-XP gamificado: al completar una misión los puntos se dividen
 * visualmente entre el saldo personal (sube por la izquierda) y la red
 * Myzel (sube por la derecha), con partículas viajando a cada destino.
 * Respeta prefers-reduced-motion.
 */
export default function RewardSplit({ earnedCredits = 0, networkShare = 0, className }) {
  const { t } = useTranslation();
  const shouldReduceMotion = useReducedMotion();
  const total = earnedCredits + networkShare;
  const personalPct = total > 0 ? Math.round((earnedCredits / total) * 100) : 50;
  const networkPct = total > 0 ? 100 - personalPct : 50;

  return (
    <div
      className={cn(
        'relative mx-auto w-full max-w-md overflow-hidden rounded-2xl border border-[#A3C9A8]/30 bg-gradient-to-br from-[#10241A] via-[#16281E] to-[#1A1612] px-4 py-4 shadow-[0_0_40px_-12px_rgba(163,201,168,0.35)]',
        className
      )}
      aria-live="polite"
    >
      {/* Resplandor de fondo */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{ background: 'radial-gradient(circle at 50% 0%, rgba(163,201,168,0.16), transparent 60%)' }}
      />

      <p className="relative text-center text-[9px] font-black uppercase tracking-[0.28em] text-[#A3C9A8]">
        {t('mission.reward_split_title', 'Split-XP · Dispersión Myzel')}
      </p>

      {/* Carriles + partículas */}
      <div className="relative mt-4">
        {/* Partículas hacia el saldo personal (izquierda) */}
        {!shouldReduceMotion && Array.from({ length: PARTICLE_COUNT }).map((_, i) => (
          <motion.span
            key={`p-left-${i}`}
            className="pointer-events-none absolute left-1/2 top-9 h-2 w-2 rounded-full"
            style={{ background: '#fef1a7', boxShadow: '0 0 8px 2px rgba(254,241,167,0.8)' }}
            initial={{ x: 0, y: 0, opacity: 0, scale: 0.4 }}
            animate={{ x: [-0, -120 - (i % 3) * 14], y: [0, -34, 6], opacity: [0, 1, 1, 0], scale: [0.4, 1.1, 1, 0.6] }}
            transition={{ duration: 1.5, delay: 0.55 + i * 0.3, repeat: Infinity, repeatDelay: 1.1, ease: EASE_OUT_QUINT }}
          />
        ))}
        {/* Partículas hacia el micelio (derecha) */}
        {!shouldReduceMotion && Array.from({ length: PARTICLE_COUNT }).map((_, i) => (
          <motion.span
            key={`p-right-${i}`}
            className="pointer-events-none absolute left-1/2 top-9 h-2 w-2 rounded-full"
            style={{ background: '#A3C9A8', boxShadow: '0 0 8px 2px rgba(163,201,168,0.8)' }}
            initial={{ x: 0, y: 0, opacity: 0, scale: 0.4 }}
            animate={{ x: [0, 120 + (i % 3) * 14], y: [0, -34, 6], opacity: [0, 1, 1, 0], scale: [0.4, 1.1, 1, 0.6] }}
            transition={{ duration: 1.5, delay: 0.55 + i * 0.3, repeat: Infinity, repeatDelay: 1.1, ease: EASE_OUT_QUINT }}
          />
        ))}

        <div className="relative flex items-start justify-between gap-2">
          {/* Destino personal */}
          <div className="flex w-28 flex-col items-center text-center sm:w-32">
            <motion.div
              initial={shouldReduceMotion ? { opacity: 0 } : { scale: 0, rotate: -24 }}
              animate={{ opacity: 1, scale: 1, rotate: 0 }}
              transition={shouldReduceMotion ? { duration: 0.15 } : { ...MEDALLION_SPRING, delay: 0.35 }}
            >
              <motion.div
                animate={shouldReduceMotion ? undefined : { scale: [1, 1.12, 1] }}
                transition={shouldReduceMotion ? undefined : { duration: 2.2, repeat: Infinity, ease: 'easeInOut', delay: 1.2 }}
                className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#cf9c2a]/55 bg-gradient-to-br from-[#fef1a7] via-[#cf9c2a] to-[#8a5a0b] shadow-[0_0_20px_-6px_rgba(207,156,42,0.75)]"
              >
                <Zap size={26} className="text-[#1A1612]" strokeWidth={2.3} fill="#1A1612" fillOpacity="0.25" />
              </motion.div>
            </motion.div>
            <p className="mt-2 text-[8px] font-black uppercase tracking-[0.2em] text-[#cf9c2a]">{t('mission.split_you', 'Tú · saldo')}</p>
            <p className="text-xl font-black tabular-nums leading-none text-[#fef1a7]">
              +<AnimatedNumber value={earnedCredits} delay={shouldReduceMotion ? 0 : 350} />
              <span className="ml-0.5 text-[10px] font-bold">BP</span>
            </p>
          </div>

          {/* Núcleo: insignia 50/50 */}
          <div className="flex flex-col items-center pt-1">
            <motion.div
              initial={shouldReduceMotion ? { opacity: 0 } : { scale: 0, rotate: -160 }}
              animate={{ opacity: 1, scale: 1, rotate: 0 }}
              transition={shouldReduceMotion ? { duration: 0.15 } : { type: 'spring', stiffness: 240, damping: 16, delay: 0.2 }}
              className="flex h-14 w-14 items-center justify-center rounded-full border border-[#A3C9A8]/45 bg-[#1A1612]"
              style={{ boxShadow: '0 0 26px -6px rgba(163,201,168,0.6), inset 0 0 14px rgba(163,201,168,0.18)' }}
            >
              <span className="text-[11px] font-black leading-tight text-[#A3C9A8]">50<br />50</span>
            </motion.div>
            <p className="mt-1.5 max-w-[64px] text-center text-[7px] font-bold uppercase leading-tight tracking-wider text-[#F4F1EA]/45">
              {t('mission.split_core', 'dispersión')}
            </p>
          </div>

          {/* Destino micelio */}
          <div className="flex w-28 flex-col items-center text-center sm:w-32">
            <motion.div
              initial={shouldReduceMotion ? { opacity: 0 } : { scale: 0, rotate: 24 }}
              animate={{ opacity: 1, scale: 1, rotate: 0 }}
              transition={shouldReduceMotion ? { duration: 0.15 } : { ...MEDALLION_SPRING, delay: 0.45 }}
            >
              <motion.div
                animate={shouldReduceMotion ? undefined : { scale: [1, 1.12, 1] }}
                transition={shouldReduceMotion ? undefined : { duration: 2.2, repeat: Infinity, ease: 'easeInOut', delay: 1.65 }}
                className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#A3C9A8]/55 bg-gradient-to-br from-[#A3C9A8] via-[#4a7a5b] to-[#10241A] shadow-[0_0_20px_-6px_rgba(163,201,168,0.75)]"
              >
                <Network size={26} className="text-[#F4F1EA]" strokeWidth={2} />
              </motion.div>
            </motion.div>
            <p className="mt-2 text-[8px] font-black uppercase tracking-[0.2em] text-[#A3C9A8]">{t('mission.split_myzel', 'Micelio · G1–G4')}</p>
            <p className="text-xl font-black tabular-nums leading-none text-[#A3C9A8]">
              +<AnimatedNumber value={networkShare} delay={shouldReduceMotion ? 0 : 500} />
              <span className="ml-0.5 text-[10px] font-bold">P</span>
            </p>
          </div>
        </div>
      </div>

      {/* Barras espejo de dispersión */}
      <div className="relative mt-4 space-y-1.5">
        <div className="flex items-center gap-2">
          <span className="w-16 text-[8px] font-bold uppercase tracking-wider text-[#cf9c2a]/90">{t('mission.split_you_bar', 'Tu parte')} {personalPct}%</span>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10" role="presentation">
            <motion.div
              className="h-full rounded-full bg-gradient-to-r from-[#8a5a0b] via-[#cf9c2a] to-[#fef1a7]"
              initial={{ width: '0%' }}
              animate={{ width: `${personalPct}%` }}
              transition={shouldReduceMotion ? { duration: 0 } : { duration: 1.15, delay: 0.55, ease: EASE_OUT_EXPO }}
            />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-16 text-[8px] font-bold uppercase tracking-wider text-[#A3C9A8]/90">{t('mission.split_myzel_bar', 'Red')} {networkPct}%</span>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10" role="presentation">
            <motion.div
              className="h-full rounded-full bg-gradient-to-r from-[#2E4F3E] via-[#4a7a5b] to-[#A3C9A8]"
              initial={{ width: '0%' }}
              animate={{ width: `${networkPct}%` }}
              transition={shouldReduceMotion ? { duration: 0 } : { duration: 1.15, delay: 0.7, ease: EASE_OUT_EXPO }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
