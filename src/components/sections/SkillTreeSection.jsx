import React, { useEffect, useMemo, useState } from 'react';
import SectionIntro from '@/components/sections/SectionIntro';
import { useTranslation } from 'react-i18next';
import { motion, useReducedMotion } from 'framer-motion';
import { Loader2, Map, Lock } from 'lucide-react';
import { supabase } from '@/lib/customSupabaseClient';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import PillarIcon from '@/components/icons/PillarIcons';
import {
  PILLARS, XP_LEVEL_THRESHOLDS, skillNodeState, levelCapability,
} from '@/utils/phase5MissionsSkillTree';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { xpThresholdsCfg } from '@/utils/phase95SystemConfig';
import plan1 from '@/assets/Plan1.png';
import plan2 from '@/assets/Plan2.png';
import plan3 from '@/assets/Plan3.png';

/**
 * Fase 5 — Árbol de Habilidades interactivo 2.5D de 3 pilares
 * (Umweltschutz & Impact [A], Daten & Fakten [D], Community & Myzel [C]),
 * 10 niveles (0 .. 3.300 XP) con conexiones de micelio iluminadas,
 * bono único por nivel y capacidades reales desbloqueadas.
 */
const PILLAR_ORDER = ['A', 'D', 'C'];
const MAP_PREVIEWS = [plan1, plan2, plan3];

const Ring = ({ progress, size = 54, stroke = 6, color = '#17a277', children }) => {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} className="ring-track" fill="none" />
        <circle
          cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} fill="none"
          className="ring-fill" stroke={color}
          strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(1, progress))}
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">{children}</div>
    </div>
  );
};

const SkillTreeSection = () => {
  const { t } = useTranslation();
  const { user } = useAuth();
  const shouldReduceMotion = useReducedMotion();
  // Fase 9.5 — umbrales XP y bonos en vivo desde xp_level_thresholds
  const { config } = useSystemConfig();
  const thresholds = xpThresholdsCfg(config);
  const maxXp = thresholds.length ? thresholds[thresholds.length - 1].xp : 3300;
  const [xpByPillar, setXpByPillar] = useState({ A: 0, D: 0, C: 0 });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchXp = async () => {
      if (!user?.id) { setLoading(false); return; }
      try {
        const { data } = await supabase
          .from('user_xp')
          .select('pillar, xp')
          .eq('user_id', user.id);
        const map = { A: 0, D: 0, C: 0 };
        (data || []).forEach(row => {
          if (row.pillar === 'environment') map.A = row.xp;
          else if (row.pillar === 'data') map.D = row.xp;
          else if (row.pillar === 'community') map.C = row.xp;
        });
        setXpByPillar(map);
      } catch (e) { console.warn('[SkillTree] xp:', e?.message || e); }
      finally { setLoading(false); }
    };
    fetchXp();
    const ch = user?.id ? supabase.channel('xp_updates')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'user_xp', filter: `user_id=eq.${user.id}` }, fetchXp)
      .subscribe() : null;
    return () => { if (ch) supabase.removeChannel(ch); };
  }, [user?.id]);

  const pillarStates = useMemo(() => {
    const out = {};
    for (const p of PILLAR_ORDER) out[p] = skillNodeState(xpByPillar[p] || 0, config);
    return out;
  }, [xpByPillar, config]);

  if (loading) return <div className="h-64 flex justify-center items-center"><Loader2 className="w-10 h-10 animate-spin text-gold" /></div>;

  return (
    <div className="relative w-full overflow-hidden rounded-3xl shadow-sm bg-card border border-border">
      <div className="p-5 md:p-8 space-y-6">
        <SectionIntro id="skilltree" />
        <div className="flex items-center gap-3 mb-6">
          <div className="p-2.5 bg-gradient-gold-brand shadow-glow-brand rounded-xl text-[#063127]">
            <PillarIcon pillar="C" size={24} animate={false} />
          </div>
          <div>
            <h2 className="text-xl md:text-2xl font-bold text-foreground">{t('phase5.skilltree.title', 'Skill-Tree del Micelio')}</h2>
            <p className="text-xs md:text-sm text-muted-foreground">{t('phase5.skilltree.subtitle', '3 pilares · 10 niveles (0 → {{maxXp}} XP) · bono único por nivel · capacidades reales', { maxXp })}</p>
          </div>
        </div>

        {/* Conexiones de micelio (SVG) entre pilares */}
        <svg className="w-full h-10 mb-2 hidden md:block" viewBox="0 0 900 40" preserveAspectRatio="none" aria-hidden="true">
          <path className={cn('myzel-link', pillarStates.A.level >= 2 && pillarStates.D.level >= 2 && 'lit')} d="M150 20 C 300 0, 600 40, 750 20" />
          <path className={cn('myzel-link', pillarStates.D.level >= 2 && pillarStates.C.level >= 2 && 'lit')} d="M450 34 C 550 6, 700 6, 820 26" />
          <path className={cn('myzel-link', pillarStates.A.level >= 2 && pillarStates.C.level >= 2 && 'lit')} d="M120 30 C 350 44, 600 0, 800 12" />
        </svg>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {PILLAR_ORDER.map((p, colIdx) => {
            const st = pillarStates[p];
            const pillar = PILLARS[p];
            const cap = levelCapability(p, st.level);
            const color = p === 'A' ? '#17a277' : p === 'D' ? '#C59B27' : '#82c6ba';
            return (
              <div key={p} className="glass-card p-4 flex flex-col items-center">
                <div className="flex items-center gap-2 mb-1">
                  <PillarIcon pillar={p} size={30} lit={st.level >= 3} />
                  <div>
                    <h3 className="font-black text-foreground text-sm leading-tight">{t(pillar.labelKey, p)}</h3>
                    <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wide">{st.xp} XP · Nivel {st.level}</p>
                  </div>
                </div>

                {/* Anillo del nivel actual */}
                <div className="my-3">
                  <Ring progress={st.progress} color={color}>
                    <span className="text-sm font-black" style={{ color }}>{st.level}</span>
                  </Ring>
                </div>
                <div className="w-full mb-3">
                  <div className="h-2 rounded-full bg-muted overflow-hidden">
                    <div className="progress-elastic-fill progress-elastic h-full rounded-full" style={{ width: `${Math.round(st.progress * 100)}%` }} />
                  </div>
                  <p className="text-[10px] text-muted-foreground mt-1 text-center font-semibold">
                    {st.maxed ? t('phase5.skilltree.maxed', 'Nivel máximo') : `${st.xp} / ${st.nextXp} XP → Nivel ${st.level + 1}`}
                  </p>
                </div>

                {/* Bono único de subida */}
                {st.levelUpBonus > 0 && (
                  <Badge className="mb-3 bg-gradient-gold-brand text-[#063127] font-black text-[10px]">
                    +{st.levelUpBonus} P {t('phase5.skilltree.bonus', 'bono de nivel')}
                  </Badge>
                )}

                {/* Nodos de los 10 niveles */}
                <div className="flex flex-wrap justify-center gap-1.5 mb-3">
                  {thresholds.map((th) => {
                    const reached = st.level >= th.level;
                    return (
                      <motion.div
                        key={th.level}
                        whileHover={shouldReduceMotion || !reached ? undefined : { scale: 1.25, y: -3 }}
                        title={`Nivel ${th.level} — ${th.xp} XP${reached ? ` · +${th.level > 1 ? '' : ''}` : ''}`}
                        className={cn(
                          'w-7 h-7 rounded-full flex items-center justify-center text-[9px] font-black border tilt-card',
                          reached ? 'text-[#063127] border-transparent' : 'text-muted-foreground border-border bg-muted/50'
                        )}
                        style={reached ? { background: `linear-gradient(135deg, ${color}, #c4d1c0)`, boxShadow: `0 0 10px ${color}55` } : undefined}
                      >
                        {reached ? th.level : <Lock className="w-3 h-3" />}
                      </motion.div>
                    );
                  })}
                </div>

                {/* Capacidad real desbloqueada */}
                {cap && (
                  <div className="w-full p-2.5 rounded-lg bg-[#17a277]/10 border border-[#17a277]/30 text-[11px] font-bold text-[#17a277] text-center">
                    ✦ {t(cap, cap)}
                  </div>
                )}

                {/* Vista previa del mapa de Pastaza al Nivel A ≥ 3 */}
                {p === 'A' && st.level >= 3 && (
                  <div className="w-full mt-3 grid grid-cols-3 gap-1.5">
                    {MAP_PREVIEWS.map((src, i) => (
                      <div key={i} className="tilt-scene rounded-lg overflow-hidden border border-border">
                        <motion.img
                          src={src} alt={`Pastaza capa ${i + 1}`} loading="lazy"
                          className="tilt-card w-full h-16 object-cover"
                          whileHover={shouldReduceMotion ? undefined : { rotateX: -8, rotateY: 8, scale: 1.06 }}
                        />
                      </div>
                    ))}
                    <div className="col-span-3 flex items-center gap-1.5 text-[10px] font-bold text-muted-foreground mt-1">
                      <Map className="w-3 h-3 text-[#17a277]" /> {t('phase5.skilltree.map_pastaza', 'Mapa / capa satelital de Pastaza desbloqueada (Nivel A ≥ 3)')}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default SkillTreeSection;
