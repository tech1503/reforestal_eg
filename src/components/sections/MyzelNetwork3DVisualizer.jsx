/**
 * UI-2 — Visualizador futurista 2.5D/3D del Micelio de 4 grados.
 *
 * Datos reales (sin endpoints inventados):
 *  - RPC `myzel_network` (27_myzel_network.sql): aliados por grado 1–4.
 *  - RPC `get_user_xp_and_progression_summary`: nivel XP + cupo grado 1.
 *  - RPC `get_myzel_permeability`: permeabilidad del micelio (0–1 → %).
 *
 * Escena: perspectiva CSS 3D (perspective 1100px + rotateX/rotateY reactivo al
 * puntero) con toggle Vista 2.5D ↔ Vista 2D, 4 anillos orbitales con hifas
 * Bézier y pulsos luminosos, núcleo vivo con @nickname / Nivel XP /
 * Permeabilidad %. Selector por grado con estado Activo/Latente, aliados,
 * barra de progreso y guía de expansión. Respeta useReducedMotion().
 * Cero menciones a €, dm² o pagos (early_access y production).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { Network, Gauge, Users, Sparkles } from 'lucide-react';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { supabase } from '@/lib/customSupabaseClient';
import { cn, formatNumber } from '@/lib/utils';

const CX = 260;
const CY = 260;

// Paleta: esmeralda bosque / oro / púrpura / cian (claro y oscuro vía opacidades)
const RINGS = [
  { grade: 1, r: 80, slots: 6, color: '#A3C9A8' },
  { grade: 2, r: 124, slots: 10, color: '#D4AF37' },
  { grade: 3, r: 168, slots: 14, color: '#A78BFA' },
  { grade: 4, r: 212, slots: 18, color: '#22D3EE' },
];
// Cupos ilustrativos para la barra de progreso (Grado 1 usa el real del RPC)
const GRADE_CAPS = { 2: 10, 3: 20, 4: 40 };

const polar = (r, deg) => {
  const rad = (deg * Math.PI) / 180;
  return { x: CX + r * Math.cos(rad), y: CY + r * Math.sin(rad) };
};

// Hifa orgánica: curva Bézier desde el nodo del anillo hacia el núcleo
function hyphaPath(r, deg) {
  const a = polar(r, deg);
  const c = polar((r + 46) / 2, deg + 24);
  const core = polar(46, deg + 8);
  return `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${c.x.toFixed(1)} ${c.y.toFixed(1)} ${core.x.toFixed(1)} ${core.y.toFixed(1)}`;
}

export default function MyzelNetwork3DVisualizer() {
  const { t } = useTranslation();
  const { user, profile } = useAuth();
  const shouldReduceMotion = useReducedMotion();

  const [view, setView] = useState('2.5d'); // '2.5d' | '2d'
  const [sel, setSel] = useState('all'); // 'all' | 1..4
  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });
  const [peers, setPeers] = useState([]);
  const [xpLevel, setXpLevel] = useState(1);
  const [maxG1, setMaxG1] = useState(0);
  const [perm, setPerm] = useState(1);

  // Datos reales desde los RPCs existentes (fallback latente si algún RPC falla)
  useEffect(() => {
    if (!user?.id) return undefined;
    let mounted = true;
    (async () => {
      try {
        const [netRes, xpRes, permRes] = await Promise.all([
          supabase.rpc('myzel_network', { p_user_id: user.id }),
          supabase.rpc('get_user_xp_and_progression_summary'),
          supabase.rpc('get_myzel_permeability', { p_user_id: user.id }),
        ]);
        if (!mounted) return;
        const rows = Array.isArray(netRes?.data) ? netRes.data : [];
        setPeers(rows
          .map((r) => ({ degree: Number(r?.degree), handle: r?.public_handle || 'miembro' }))
          .filter((p) => p.degree >= 1 && p.degree <= 4 && Number.isFinite(p.degree)));
        if (!xpRes?.error && xpRes?.data) {
          setXpLevel(Number(xpRes.data.xp_level) || 1);
          setMaxG1(Number(xpRes.data.max_degree1_contacts) || 0);
        }
        const p = Number(permRes?.data);
        setPerm(Number.isFinite(p) && p > 0 ? Math.min(1, p) : 1);
      } catch (err) {
        console.warn('[Myzel3D] RPCs no disponibles, órbitas latentes:', err?.message || err);
      }
    })();
    return () => { mounted = false; };
  }, [user?.id]);

  const counts = useMemo(() => {
    const c = { 1: 0, 2: 0, 3: 0, 4: 0 };
    for (const p of peers) c[p.degree] = (c[p.degree] || 0) + 1;
    return c;
  }, [peers]);

  const peersByGrade = useMemo(() => {
    const g = { 1: [], 2: [], 3: [], 4: [] };
    for (const p of peers) if (g[p.degree]) g[p.degree].push(p);
    return g;
  }, [peers]);

  const totalPeers = peers.length;
  const nickname = profile?.nickname || user?.user_metadata?.nickname || 'miembro';
  const permPct = Math.max(0, Math.min(100, Math.round(perm * 100)));

  const gradeTabs = [
    { n: 1, label: t('myzel3d.tab.g1', 'Grado 1') },
    { n: 2, label: t('myzel3d.tab.g2', 'Grado 2') },
    { n: 3, label: t('myzel3d.tab.g3', 'Grado 3') },
    { n: 4, label: t('myzel3d.tab.g4', 'Grado 4') },
  ];
  const guides = {
    1: t('myzel3d.guide.g1', 'Grado 1 — invitación directa: comparte tu enlace personal con aliados.'),
    2: t('myzel3d.guide.g2', 'Grado 2 — expansión orgánica: tus aliados del Grado 1 conectan los suyos.'),
    3: t('myzel3d.guide.g3', 'Grado 3 — red viva: completa misiones de XP para subir la permeabilidad.'),
    4: t('myzel3d.guide.g4', 'Grado 4 — micelio completo: toda la red respira hacia tu núcleo.'),
  };

  const selGrade = sel === 'all' ? null : Number(sel);
  const selCount = selGrade ? counts[selGrade] : totalPeers;
  const cap = selGrade === 1 ? (maxG1 || 5) : (GRADE_CAPS[selGrade] || 10);
  const progressPct = Math.max(0, Math.min(100, Math.round((selCount / Math.max(1, cap)) * 100)));

  const handlePointer = (e) => {
    if (shouldReduceMotion || view !== '2.5d') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    setTilt({ rx: -py * 12, ry: px * 14 });
  };

  const baseRx = shouldReduceMotion ? 16 : 18;
  const rotateX = view === '2.5d' ? baseRx + tilt.rx : 0;
  const rotateY = view === '2.5d' ? tilt.ry : 0;

  const tabCls = (active) => cn(
    'rounded-full px-3 py-1.5 text-[11px] font-black transition-colors',
    active ? 'bg-[#2E4F3E] text-[#F4F1EA] dark:bg-[#A3C9A8] dark:text-[#1A1612]' : 'text-muted-foreground hover:bg-muted',
  );

  return (
    <section aria-labelledby="myz3d-title" className="rounded-2xl border border-border bg-card p-5 shadow-sm">
      <style>{`
        @keyframes myz3dTravel { to { offset-distance: 100%; } }
        @keyframes myz3dCorePulse { 0%,100% { opacity: .55; } 50% { opacity: 1; } }
        .myz3d-pulse { animation: myz3dTravel 3s linear infinite; }
        @media (prefers-reduced-motion: reduce) { .myz3d-pulse { animation: none; } }
      `}</style>

      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-[#5b8370] dark:text-[#A3C9A8] inline-flex items-center gap-1.5">
            <Network size={13} /> {t('myzel3d.overline', 'Red Micelio · 4 grados')}
          </p>
          <h2 id="myz3d-title" className="text-xl font-extrabold text-[#1A1612] dark:text-[#F4F1EA]">
            {t('myzel3d.title', 'Tu micelio en órbita')}
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            {t('myzel3d.subtitle', 'Hifas vivas desde cada grado hacia tu núcleo')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-[10px] font-black text-foreground">
            <Gauge size={11} className="text-[#2E4F3E] dark:text-[#A3C9A8]" />
            {t('myzel3d.core.perm', 'Permeabilidad {{pct}} %', { pct: permPct })}
          </span>
          <div className="flex gap-1 rounded-full border border-border p-0.5" role="group" aria-label={t('myzel3d.aria.view', 'Cambiar vista')}>
            <button type="button" onClick={() => setView('2.5d')} aria-pressed={view === '2.5d'}
              className={tabCls(view === '2.5d')}>
              {t('myzel3d.view.25d', 'Vista 2.5D')}
            </button>
            <button type="button" onClick={() => setView('2d')} aria-pressed={view === '2d'}
              className={tabCls(view === '2d')}>
              {t('myzel3d.view.2d', 'Vista 2D')}
            </button>
          </div>
        </div>
      </div>

      {/* Escena orbital 2.5D reactiva al puntero / plana 2D */}
      <div
        className="relative select-none"
        onMouseMove={handlePointer}
        onMouseLeave={() => setTilt({ rx: 0, ry: 0 })}
      >
        <div style={{ perspective: view === '2.5d' ? '1100px' : 'none' }}>
          <motion.div
            data-myz3d-scene
            data-view={view}
            className="relative mx-auto w-full max-w-md"
            style={{ transformStyle: 'preserve-3d' }}
            animate={{ rotateX, rotateY }}
            transition={shouldReduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 55, damping: 15 }}
          >
            <svg viewBox="0 0 520 520" className="w-full h-auto" role="img" aria-label={t('myzel3d.aria.scene', 'Visualizador orbital del micelio de 4 grados')}>
              <defs>
                <radialGradient id="myz3d-core" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#A3C9A8" stopOpacity="0.95" />
                  <stop offset="55%" stopColor="#2E4F3E" stopOpacity="0.95" />
                  <stop offset="100%" stopColor="#12241B" stopOpacity="1" />
                </radialGradient>
                <filter id="myz3d-glow" x="-60%" y="-60%" width="220%" height="220%">
                  <feGaussianBlur stdDeviation="4" result="b" />
                  <feMerge>
                    <feMergeNode in="b" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>

              {/* 4 anillos orbitales */}
              {RINGS.map((ring) => {
                const count = counts[ring.grade];
                const active = count > 0;
                const selected = selGrade === ring.grade;
                return (
                  <g
                    key={ring.grade}
                    style={view === '2.5d' ? {
                      transform: selected ? 'translateZ(54px)' : 'translateZ(0px)',
                      transformOrigin: '260px 260px',
                      transition: 'transform .45s ease',
                    } : undefined}
                  >
                    <circle
                      cx={CX} cy={CY} r={ring.r} fill="none"
                      stroke={ring.color}
                      strokeOpacity={active ? 0.85 : 0.22}
                      strokeWidth={selected ? 3 : active ? 2 : 1.2}
                      strokeDasharray={active ? 'none' : '3 7'}
                      filter={active || selected ? 'url(#myz3d-glow)' : undefined}
                    />
                    {peersByGrade[ring.grade].map((p, i) => {
                      const deg = -90 + (i % ring.slots) * (360 / ring.slots);
                      const pt = polar(ring.r, deg);
                      const d = hyphaPath(ring.r, deg);
                      return (
                        <g key={`${p.handle}-${i}`}>
                          <path d={d} fill="none" stroke={ring.color}
                            strokeOpacity={active ? 0.5 : 0.12} strokeWidth={active ? 1.6 : 0.8} />
                          {active && (
                            <circle r="3" fill={ring.color} className="myz3d-pulse"
                              style={{ offsetPath: `path("${d}")`, animationDuration: `${2.6 + ring.grade * 0.7}s`, animationDelay: `${i * 0.35}s` }} />
                          )}
                          <circle cx={pt.x} cy={pt.y} r={selected ? 5 : 4}
                            fill={active ? ring.color : '#0B1F16'}
                            stroke={ring.color} strokeOpacity={active ? 1 : 0.4} strokeWidth="1.5"
                            filter={active ? 'url(#myz3d-glow)' : undefined} />
                        </g>
                      );
                    })}
                    <text x={CX} y={CY - ring.r - 8} textAnchor="middle" fontSize="11" fontWeight="800"
                      fill={ring.color} fillOpacity={active ? 0.95 : 0.45}>
                      G{ring.grade}
                    </text>
                  </g>
                );
              })}

              {/* Núcleo central vivo */}
              <g>
                <motion.circle
                  cx={CX} cy={CY} r="46" fill="url(#myz3d-core)"
                  stroke="#A3C9A8" strokeOpacity="0.7" strokeWidth="1.5"
                  filter="url(#myz3d-glow)"
                  style={{ transformOrigin: '260px 260px' }}
                  animate={shouldReduceMotion ? undefined : { scale: [1, 1.06, 1] }}
                  transition={{ repeat: Infinity, duration: 3.2, ease: 'easeInOut' }}
                />
                <circle cx={CX} cy={CY} r="56" fill="none" stroke="#A3C9A8" strokeOpacity="0.35"
                  strokeDasharray="2 6" style={{ animation: shouldReduceMotion ? 'none' : 'myz3dCorePulse 3.2s ease-in-out infinite' }} />
                <text x={CX} y={CY - 12} textAnchor="middle" fontSize="13" fontWeight="900" fill="#F4F1EA">
                  @{nickname}
                </text>
                <text x={CX} y={CY + 6} textAnchor="middle" fontSize="10" fontWeight="700" fill="#A3C9A8">
                  {t('myzel3d.core.level', 'Nivel {{level}}', { level: xpLevel })}
                </text>
                <text x={CX} y={CY + 22} textAnchor="middle" fontSize="10" fontWeight="700" fill="#D4AF37">
                  {t('myzel3d.core.perm', 'Permeabilidad {{pct}} %', { pct: permPct })}
                </text>
              </g>
            </svg>
          </motion.div>
        </div>
      </div>

      {/* Selector por grado */}
      <div className="mt-4 flex flex-wrap items-center gap-1.5" role="tablist" aria-label={t('myzel3d.aria.tabs', 'Elegir grado del micelio')}>
        <button type="button" role="tab" aria-selected={sel === 'all'} onClick={() => setSel('all')} className={tabCls(sel === 'all')}>
          {t('myzel3d.tab.all', 'Todos')}
        </button>
        {gradeTabs.map((tab) => (
          <button key={tab.n} type="button" role="tab" aria-selected={sel === tab.n} onClick={() => setSel(tab.n)} className={tabCls(sel === tab.n)}>
            {tab.label} · {formatNumber(counts[tab.n])}
          </button>
        ))}
      </div>

      {/* Panel de detalle del grado elegido */}
      <div className="mt-3 rounded-xl border border-border bg-muted/30 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-black text-foreground inline-flex items-center gap-1.5">
            <Users size={12} className="text-[#2E4F3E] dark:text-[#A3C9A8]" />
            {selGrade ? gradeTabs[selGrade - 1].label : t('myzel3d.tab.all', 'Todos')}
          </p>
          <span className={cn(
            'rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider',
            selCount > 0 ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-muted text-muted-foreground',
          )}>
            {selCount > 0 ? t('myzel3d.status.active', 'Activo') : t('myzel3d.status.latent', 'Latente')}
          </span>
        </div>

        <p className="mt-1 text-[11px] text-muted-foreground">
          {selCount > 0
            ? t('myzel3d.allies', '{{count}} aliados conectados', { count: selCount })
            : t('myzel3d.empty', 'Órbita latente, lista para despertar')}
        </p>

        {selGrade && peersByGrade[selGrade].length > 0 && (
          <ul className="mt-1.5 flex flex-wrap gap-1">
            {peersByGrade[selGrade].slice(0, 8).map((p, i) => (
              <li key={i} className="rounded-full border border-border bg-card px-2 py-0.5 text-[10px] font-bold text-foreground">
                @{p.handle}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-2">
          <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            <span>{t('myzel3d.progress', 'Progreso del grado')}</span>
            <span className="tabular-nums">{progressPct} %</span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-border/60">
            <div className="h-full rounded-full bg-gradient-to-r from-[#2E4F3E] via-[#A3C9A8] to-[#D4AF37]" style={{ width: `${progressPct}%` }} />
          </div>
        </div>

        <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
          <Sparkles size={11} className="mr-1 inline text-[#D4AF37]" />
          <strong className="text-foreground">{t('myzel3d.guide.title', 'Cómo expandir de grado')}:</strong>{' '}
          {selGrade ? guides[selGrade] : t('myzel3d.guide.all', 'Invita en el Grado 1; los Grados 2–4 crecen de forma orgánica y las misiones de XP elevan tu permeabilidad.')}
        </p>
      </div>
    </section>
  );
}
