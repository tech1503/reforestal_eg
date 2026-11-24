import React, { useEffect, useRef } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { Sprout, Users, Database, Sparkles } from 'lucide-react';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useToast } from '@/components/ui/use-toast';
import { usePillarXp } from '@/hooks/usePillarXp';
import { cn } from '@/lib/utils';

const PILLAR_META = {
  environment: { labelKey: 'pillars.environment', fallback: 'Ambiente', icon: Sprout, bar: 'from-[#2E4F3E] via-[#4a7a5b] to-[#A3C9A8]', glow: 'rgba(163,201,168,0.5)', text: '#A3C9A8' },
  community:   { labelKey: 'pillars.community',   fallback: 'Colaboración', icon: Users, bar: 'from-[#5a5344] via-[#8f8672] to-[#F4F1EA]', glow: 'rgba(244,241,234,0.4)', text: '#F4F1EA' },
  data:        { labelKey: 'pillars.data',        fallback: 'Datos Sólidos', icon: Database, bar: 'from-[#734b07] via-[#cf9c2a] to-[#fef1a7]', glow: 'rgba(207,156,42,0.45)', text: '#e8c766' },
};

/**
 * Barras de XP de los 3 pilares (perfil de impacto) para el Sidebar.
 * Se llenan con transición suave; al subir de nivel dispara un toast gamificado.
 */
export default function PillarXpBars({ className }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { toast } = useToast();
  const { pillars, loading } = usePillarXp();
  const seenRef = useRef(null);
  const shouldReduceMotion = useReducedMotion();

  const seenKey = user?.id ? `pillar_xp_seen_${user.id}` : null;

  useEffect(() => {
    if (!seenKey || loading) return;

    if (seenRef.current === null) {
      try {
        const raw = window.localStorage.getItem(seenKey);
        seenRef.current = raw ? JSON.parse(raw) : Object.fromEntries(pillars.map((p) => [p.id, p.level]));
        if (!raw) window.localStorage.setItem(seenKey, JSON.stringify(seenRef.current));
      } catch {
        seenRef.current = Object.fromEntries(pillars.map((p) => [p.id, p.level]));
      }
      return undefined;
    }

    const seen = seenRef.current;
    let changed = false;
    const next = { ...seen };

    for (const pillar of pillars) {
      const prevLevel = Number(seen[pillar.id]) || 1;
      if (pillar.level > prevLevel) {
        const meta = PILLAR_META[pillar.id];
        const label = t(meta.labelKey, meta.fallback);
        toast({
          title: `${t('pillars.level_up_title', '¡Subes de nivel!')} ${label} · Nv ${pillar.level}`,
          description: t('pillars.level_up_desc', 'Tu micelio pulsa más fuerte. Cada nivel acerca tu cosecha de suelo.'),
          className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
        });
        next[pillar.id] = pillar.level;
        changed = true;
      }
    }

    if (changed) {
      seenRef.current = next;
      try { window.localStorage.setItem(seenKey, JSON.stringify(next)); } catch { /* almacenamiento no disponible */ }
    }

    return undefined;
  }, [pillars, loading, seenKey, t, toast]);

  return (
    <div className={cn('rounded-xl border border-white/10 bg-black/25 backdrop-blur-sm p-3 space-y-2.5', className)} aria-label={t('pillars.title', 'Progreso de XP')}>
      <div className="flex items-center justify-between">
        <p className="text-[9px] font-black uppercase tracking-[0.22em] text-[#A3C9A8] inline-flex items-center gap-1.5">
          <Sparkles size={11} />
          {t('pillars.title', 'Tu Progreso')}
        </p>
        <span className="text-[8px] font-bold uppercase tracking-wider text-white/35">{t('pillars.xp_per_level', '{{xp}} XP / nivel', { xp: pillars[0]?.target || 40 })}</span>
      </div>

      {pillars.map((pillar, idx) => {
        const meta = PILLAR_META[pillar.id];
        const Icon = meta.icon;
        const label = t(meta.labelKey, meta.fallback);
        return (
          <div key={pillar.id} className="group">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white/5 border border-white/10">
                <Icon size={13} style={{ color: meta.text }} strokeWidth={2.2} />
              </span>
              <span className="flex-1 truncate text-[11px] font-semibold text-white/85">{label}</span>
              <span
                className="shrink-0 rounded-full border border-[#cf9c2a]/40 bg-[#cf9c2a]/10 px-1.5 py-0.5 text-[9px] font-black text-[#fef1a7] tabular-nums"
                title={t('pillars.level', 'Nivel {{level}}', { level: pillar.level })}
              >
                Nv {pillar.level}
              </span>
            </div>

            <div className="mt-1 flex items-center gap-2 pl-8">
              <div
                className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-white/10"
                role="progressbar"
                aria-valuenow={Math.round(pillar.progress)}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`${label} XP`}
              >
                <motion.div
                  className={cn('absolute inset-y-0 left-0 rounded-full bg-gradient-to-r', meta.bar)}
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.max(pillar.progress, pillar.xp > 0 ? 4 : 0)}%` }}
                  transition={shouldReduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 120, damping: 22, delay: 0.1 + idx * 0.12 }}
                  style={{ boxShadow: `0 0 8px 0 ${meta.glow}` }}
                />
              </div>
              <span className="w-10 shrink-0 text-right text-[8px] font-bold tabular-nums text-white/40">
                {pillar.intoLevel}/{pillar.target}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
