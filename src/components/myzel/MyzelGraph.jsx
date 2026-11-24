import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Lock, Unlock, X, Zap, Sparkles, CreditCard, Coins, ArrowRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTranslation } from 'react-i18next';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { resolveMyzelGrades, GRADE_REQUIRED_PLAN } from '@/utils/myzelGrades';

const EASE_EXIT = [0.4, 0, 1, 1];
const EASE_ENTER = [0.22, 1, 0.36, 1];

const modalVariants = {
  open: { opacity: 1, scale: 1, y: 0 },
  closed: { opacity: 0, scale: 0.88, y: 18 },
};

const compuertaStagger = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.07, delayChildren: 0.16 } },
};

const compuertaItem = {
  hidden: { opacity: 0, y: 16, scale: 0.8 },
  visible: { opacity: 1, y: 0, scale: 1, transition: { type: 'spring', stiffness: 380, damping: 20 } },
};

const VIEW_W = 880;
const VIEW_H = 620;
const CX = 440;
const CY = 322;

const RING_RADII = [76, 128, 180, 232];
const SLOTS_PER_RING = [6, 8, 10, 12];
const RING_OFFSETS = [0, 22, 45, 12];

const PALETTE = {
  bg: '#1A1612',
  deep: '#2E4F3E',
  accent: '#A3C9A8',
  cream: '#F4F1EA',
  muted: '#8B8577',
};

function polarToCartesian(cx, cy, r, angleDeg) {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

const degSlots = (grade) => SLOTS_PER_RING[grade - 1];
const slotAngle = (grade, idx) => -90 + RING_OFFSETS[grade - 1] + idx * (360 / degSlots(grade));

function rayPath(angleDeg, ringRadius) {
  const start = polarToCartesian(CX, CY, 30, angleDeg);
  const end = polarToCartesian(CX, CY, ringRadius + 6, angleDeg);
  const ctrl = polarToCartesian(CX, CY, (30 + ringRadius) / 2 + 16, angleDeg + 15);
  return `M ${start.x} ${start.y} Q ${ctrl.x} ${ctrl.y} ${end.x} ${end.y}`;
}

const PLAN_NAMES = { guardian: 'Guardián/a', campeon: 'Campeón/a', paladin: 'Paladín/a' };

/* Rayos de energía: grado → ángulo del abanico, grosor e impulso (myzelDispersion: 25/12.5/6.25/6.25) */
const RAY_PLAN = [
  { grade: 1, angle: -140, width: 5,   pct: '25%' },
  { grade: 2, angle: -106, width: 3.4, pct: '12.5%' },
  { grade: 3, angle: -74,  width: 2.2, pct: '6.25%' },
  { grade: 4, angle: -42,  width: 1.3, pct: '6.25%' },
];
const PLAN_ROWS = [
  { tier: 'Explorador/a', grade: 1 },
  { tier: 'Guardián/a', grade: 2 },
  { tier: 'Campeón/a', grade: 3 },
  { tier: 'Paladín/a', grade: 4 },
];

export default function MyzelGraph({
  luminosity = 1,
  communityXp = 0,
  subscriptionTier = null,
  pointsUnlockedGrades = [],
  peerNodes = [],
  networkReady = true,
  isVerified = false,
  className,
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const shouldReduceMotion = useReducedMotion();
  const [selected, setSelected] = useState(null);
  const [unlockTarget, setUnlockTarget] = useState(null);
  const [unlockClosing, setUnlockClosing] = useState(false);
  const [centerHovered, setCenterHovered] = useState(false);

  const nodeDelay = (grade, slot = 0) => (shouldReduceMotion ? 0 : 0.18 + (grade - 1) * 0.16 + slot * 0.045);

  const grades = useMemo(
    () => resolveMyzelGrades({ subscriptionTier, pointsUnlockedGrades }),
    [subscriptionTier, pointsUnlockedGrades]
  );
  const unlockedByGrade = useMemo(
    () => Object.fromEntries(grades.map((g) => [g.grade, g])),
    [grades]
  );

  const peersByGrade = useMemo(() => {
    const grouped = { 1: [], 2: [], 3: [], 4: [] };
    for (const node of peerNodes || []) {
      const degree = Math.max(1, Math.min(4, Number(node?.degree) || 1));
      grouped[degree].push({
        id: node?.peerId ?? node?.id ?? `${degree}-${grouped[degree].length}`,
        handle: node?.publicHandle ?? node?.handle ?? 'miembro',
        via: node?.via ?? 'unknown',
        luminosity: Math.max(0, Math.min(1, Number(node?.luminosity ?? 1) || 0)),
      });
    }
    for (const list of Object.values(grouped)) {
      list.sort((a, b) => String(a.id).localeCompare(String(b.id)));
    }
    return grouped;
  }, [peerNodes]);

  const isPreview = !networkReady;
  const visibleRealPeers = useMemo(
    () => [1, 2, 3, 4]
      .filter((g) => unlockedByGrade[g]?.unlocked)
      .reduce((acc, g) => acc + (peersByGrade[g]?.length ?? 0), 0),
    [peersByGrade, unlockedByGrade]
  );

  const previewNodes = useMemo(
    () => [
      { slot: 0, entropy: false },
      { slot: 2, entropy: true },
      { slot: 4, entropy: false },
    ],
    []
  );

  const lum = Math.max(0.2, Math.min(1, luminosity));
  const lumPct = Math.round(lum * 100);
  const haloOpacity = 0.25 + lum * 0.75;

  const closeUnlock = () => {
    if (shouldReduceMotion) {
      setUnlockTarget(null);
      setUnlockClosing(false);
      return;
    }
    setUnlockClosing(true);
  };

  const finishUnlockClose = () => {
    setUnlockTarget(null);
    setUnlockClosing(false);
  };

  const unlockViaDetail = unlockTarget ? {
    plan: PLAN_NAMES[GRADE_REQUIRED_PLAN[unlockTarget]],
  } : null;

  return (
    <div className={cn('rounded-2xl border overflow-hidden shadow-2xl', className)} style={{ background: PALETTE.bg, borderColor: `${PALETTE.deep}` }}>
      <style>{`
        @keyframes myzelHaloPulse {
          0%, 100% { opacity: .55; }
          50% { opacity: 1; }
        }
        @keyframes myzelDashSpin {
          to { stroke-dashoffset: -28; }
        }
        .myzel-halo { animation: myzelHaloPulse 3.6s ease-in-out infinite; }
        .myzel-locked-ring { animation: myzelDashSpin 8s linear infinite; }
        @media (prefers-reduced-motion: reduce) {
          .myzel-halo, .myzel-locked-ring { animation: none; }
        }
      `}</style>

      {/* Header del panel */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-1">
        <div>
          <h3 className="text-lg font-extrabold tracking-tight" style={{ color: PALETTE.cream }}>
            {t('myzel_graph.title', 'Mi Micelio')}
          </h3>
          <p className="text-xs" style={{ color: PALETTE.muted }}>
            {t('myzel_graph.subtitle', 'Red reticular omnidireccional · 4 grados de vecindad')}
            {isVerified ? ` · ${t('myzel_graph.verified', 'Miembro verificado §15b')}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            className="inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider border"
            style={{ color: PALETTE.accent, borderColor: `${PALETTE.accent}55`, background: `${PALETTE.deep}55` }}
            title={t('myzel_graph.luminosity_hint', 'Completar una misión o contratar un plan devuelve tu luminosidad al 100%.')}
          >
            <span className="w-2 h-2 rounded-full" style={{ background: PALETTE.accent, boxShadow: `0 0 8px ${PALETTE.accent}` }} />
            {t('myzel_graph.luminosity', 'Luminosidad')} {lumPct}%
          </span>
          {isPreview && (
            <span
              className="inline-flex items-center rounded-full px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider border"
              style={{ color: PALETTE.cream, borderColor: `${PALETTE.cream}33`, background: `${PALETTE.cream}0d` }}
            >
              {t('myzel_graph.preview', 'Vista previa')}
            </span>
          )}
          {!isPreview && (
            <span
              className="inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider border"
              style={{ color: PALETTE.accent, borderColor: `${PALETTE.accent}55`, background: `${PALETTE.deep}55` }}
            >
              <span className="w-2 h-2 rounded-full" style={{ background: PALETTE.accent, boxShadow: `0 0 8px ${PALETTE.accent}` }} />
              {t('myzel_graph.live_network', 'Red viva')} · {visibleRealPeers}
            </span>
          )}
        </div>
      </div>

      {/* Lienzo 2D */}
      <div className="px-2 sm:px-4">
        <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} className="w-full h-auto select-none" role="img" aria-label={t('myzel_graph.title', 'Mi Micelio')}>
          <defs>
            <radialGradient id="youHalo" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={PALETTE.accent} stopOpacity="0.9" />
              <stop offset="45%" stopColor={PALETTE.accent} stopOpacity="0.35" />
              <stop offset="100%" stopColor={PALETTE.accent} stopOpacity="0" />
            </radialGradient>
            <radialGradient id="youCore" cx="38%" cy="35%" r="75%">
              <stop offset="0%" stopColor={PALETTE.accent} />
              <stop offset="55%" stopColor={PALETTE.deep} />
              <stop offset="100%" stopColor="#16281E" />
            </radialGradient>
            <radialGradient id="peerHalo" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={PALETTE.accent} stopOpacity="0.85" />
              <stop offset="100%" stopColor={PALETTE.accent} stopOpacity="0" />
            </radialGradient>
            <radialGradient id="entropyNode" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={PALETTE.muted} />
              <stop offset="100%" stopColor="#3A362E" />
            </radialGradient>
            <radialGradient id="soilGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={PALETTE.accent} stopOpacity="0.14" />
              <stop offset="100%" stopColor={PALETTE.accent} stopOpacity="0" />
            </radialGradient>
            <filter id="nodeBlur" x="-120%" y="-120%" width="340%" height="340%">
              <feGaussianBlur stdDeviation="9" />
            </filter>
          </defs>

          {/* Suelo de humus */}
          <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill={PALETTE.bg} />
          <circle cx={CX} cy={CY} r="310" fill="url(#soilGlow)" />

          {/* Red reticular: anillos de 1 a 4 grados — aparecen en secuencia armónica G1→G4 */}
          {RING_RADII.map((radius, i) => {
            const grade = i + 1;
            const unlocked = unlockedByGrade[grade]?.unlocked;
            const ringDelay = shouldReduceMotion ? 0 : 0.06 + i * 0.14;
            return (
              <g key={grade}>
                <motion.circle
                  cx={CX}
                  cy={CY}
                  r={radius}
                  fill="none"
                  stroke={unlocked ? PALETTE.accent : PALETTE.cream}
                  strokeOpacity={unlocked ? 0.32 : 0.16}
                  strokeWidth={unlocked ? 1.6 : 1.2}
                  strokeDasharray={unlocked ? 'none' : '3 11'}
                  className={unlocked ? (centerHovered ? 'bio-ring-charge' : undefined) : 'myzel-locked-ring'}
                  initial={{ opacity: 0, scale: 0.88 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={shouldReduceMotion ? { duration: 0.1 } : { type: 'spring', stiffness: 160, damping: 22, delay: ringDelay }}
                  style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                />
                <motion.text
                  x={CX}
                  y={unlocked ? CY - radius - 6 : CY - radius - 25}
                  textAnchor="middle"
                  fontSize="10"
                  fontWeight="700"
                  fill={unlocked ? PALETTE.accent : PALETTE.muted}
                  fillOpacity={unlocked ? 0.85 : 0.8}
                  letterSpacing="2"
                  style={{ textTransform: 'uppercase' }}
                  initial={{ opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={shouldReduceMotion ? { duration: 0.1 } : { duration: 0.4, delay: ringDelay + 0.08, ease: EASE_ENTER }}
                >
                  {`GRADO ${grade}`}
                </motion.text>
              </g>
            );
          })}

          {/* Filamentos de micelio: se dibujan desde el anillo exterior hacia el núcleo */}
          {RING_RADII.map((radius, i) => {
            const grade = i + 1;
            const strands = [0, 1, 2].map((k) => {
              const a = (-150 + k * 130 + grade * 18) * (Math.PI / 180);
              const x1 = CX + radius * Math.cos(a);
              const y1 = CY + radius * Math.sin(a);
              const mx = (CX + x1) / 2 + (k % 2 === 0 ? 22 : -22);
              const my = (CY + y1) / 2;
              const filamentDelay = shouldReduceMotion ? 0 : 0.28 + i * 0.12 + k * 0.05;
              return (
                <motion.path
                  key={k}
                  d={`M ${x1} ${y1} Q ${mx} ${my} ${CX} ${CY}`}
                  fill="none"
                  stroke={PALETTE.accent}
                  strokeWidth="1.1"
                  initial={{ pathLength: 0, opacity: 0 }}
                  animate={{ pathLength: 1, opacity: 0.07 }}
                  transition={shouldReduceMotion ? { duration: 0.1 } : { duration: 0.7, delay: filamentDelay, ease: EASE_ENTER }}
                />
              );
            });
            return <g key={`strands-${grade}`}>{strands}</g>;
          })}

          {/* Nodos por grado */}
          {RING_RADII.map((radius, i) => {
            const grade = i + 1;
            const unlocked = unlockedByGrade[grade]?.unlocked;
            const slots = degSlots(grade);
            const realPeers = peersByGrade[grade];
            const isPreviewGrade = isPreview && grade === 1;
            const previewMap = new Map(previewNodes.map((p) => [p.slot, p]));

            const elements = [];

            for (let slot = 0; slot < slots; slot += 1) {
              const angle = slotAngle(grade, slot);
              const { x, y } = polarToCartesian(CX, CY, radius, angle);

              if (!unlocked) {
                // Silueta atenuada tras el candado
                if (slot % 3 === 0) {
                  elements.push(
                    <motion.circle
                      key={`sil-${grade}-${slot}`}
                      cx={x}
                      cy={y}
                      r="10"
                      fill={PALETTE.cream}
                      fillOpacity="0.06"
                      initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.4 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={shouldReduceMotion ? { duration: 0.15, delay: 0 } : { type: 'spring', stiffness: 200, damping: 24, delay: nodeDelay(grade, slot) }}
                      style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                    />
                  );
                }
                continue;
              }

              // Nodo real enlazado (luminosidad real del peer)
              if (slot < realPeers.length) {
                const peer = realPeers[slot];
                const peerLum = Math.max(0.2, peer.luminosity);
                const peerOpacity = 0.35 + 0.65 * peerLum;
                elements.push(
                  <motion.g
                    key={`real-${grade}-${peer.id}`}
                    className="cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#A3C9A8]"
                    role="button"
                    tabIndex={0}
                    aria-label={`${peer.handle}, grado ${grade}`}
                    initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.2 }}
                    animate={{ opacity: peerOpacity, scale: 1 }}
                    transition={shouldReduceMotion ? { duration: 0.12 } : { type: 'spring', stiffness: 340, damping: 21, delay: nodeDelay(grade, slot) }}
                    whileHover={shouldReduceMotion ? undefined : { scale: 1.18 }}
                    whileTap={shouldReduceMotion ? undefined : { scale: 0.92 }}
                    style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                    onClick={() => setSelected({ kind: 'real', grade, index: slot + 1, handle: peer.handle, via: peer.via, luminosity: peerLum })}
                    onKeyDown={(e) => e.key === 'Enter' && setSelected({ kind: 'real', grade, index: slot + 1, handle: peer.handle, via: peer.via, luminosity: peerLum })}
                  >
                    <title>{`${peer.handle} · Grado ${grade} · ${Math.round(peerLum * 100)}% luminosidad`}</title>
                    <circle cx={x} cy={y} r="14" fill="url(#peerHalo)" className="myzel-halo" style={{ animationDuration: `${(2.2 + (1 - peerLum) * 2.2).toFixed(2)}s` }} />
                    <circle
                      cx={x}
                      cy={y}
                      r="7.5"
                      fill={peerLum < 0.5 ? 'url(#entropyNode)' : PALETTE.accent}
                      stroke={PALETTE.cream}
                      strokeOpacity="0.7"
                      strokeWidth="1"
                      strokeDasharray={peerLum < 0.5 ? '2.5 2.5' : 'none'}
                    />
                  </motion.g>
                );
                continue;
              }

              // Nodo ilustrativo (solo Grado 1, cuando aún no hay red real)
              if (isPreviewGrade && previewMap.has(slot)) {
                const { entropy } = previewMap.get(slot);
                elements.push(
                  <motion.g
                    key={`preview-${grade}-${slot}`}
                    className="cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#A3C9A8]"
                    role="button"
                    tabIndex={0}
                    aria-label={entropy ? 'Nodo ilustrativo en entropía' : 'Nodo ilustrativo activo'}
                    initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.2 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={shouldReduceMotion ? { duration: 0.12 } : { type: 'spring', stiffness: 340, damping: 21, delay: nodeDelay(grade, slot) }}
                    whileHover={shouldReduceMotion ? undefined : { scale: 1.14 }}
                    whileTap={shouldReduceMotion ? undefined : { scale: 0.92 }}
                    style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                    onClick={() => setSelected({ kind: 'preview', grade, entropy })}
                    onKeyDown={(e) => e.key === 'Enter' && setSelected({ kind: 'preview', grade, entropy })}
                  >
                    {entropy ? (
                      <>
                        <circle cx={x} cy={y} r="11" fill="url(#entropyNode)" fillOpacity="0.55" stroke={PALETTE.cream} strokeOpacity="0.25" strokeWidth="1" strokeDasharray="3 3" />
                        <circle cx={x} cy={y} r="3" fill={PALETTE.muted} fillOpacity="0.9" />
                      </>
                    ) : (
                      <>
                        <circle cx={x} cy={y} r="15" fill="url(#peerHalo)" className="myzel-halo" />
                        <circle cx={x} cy={y} r="8" fill={PALETTE.accent} stroke={PALETTE.cream} strokeOpacity="0.6" strokeWidth="1" strokeDasharray="2.5 2.5" />
                      </>
                    )}
                  </motion.g>
                );
                continue;
              }

              // Hueco disponible (score) en grado abierto
              elements.push(
                <motion.g
                  key={`socket-${grade}-${slot}`}
                  className="cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#A3C9A8]"
                  role="button"
                  tabIndex={0}
                  aria-label={`Hueco disponible en Grado ${grade}`}
                  initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.3 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={shouldReduceMotion ? { duration: 0.12 } : { type: 'spring', stiffness: 300, damping: 23, delay: nodeDelay(grade, slot) }}
                  whileHover={shouldReduceMotion ? undefined : { scale: 1.2 }}
                  style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                  onClick={() => setSelected({ kind: 'socket', grade, index: slot + 1 })}
                  onKeyDown={(e) => e.key === 'Enter' && setSelected({ kind: 'socket', grade, index: slot + 1 })}
                >
                  <circle cx={x} cy={y} r="7.5" fill="none" stroke={PALETTE.accent} strokeOpacity="0.22" strokeWidth="1.2" strokeDasharray="3 4" />
                  <path d={`M ${x - 3} ${y} H ${x + 3} M ${x} ${y - 3} V ${y + 3}`} stroke={PALETTE.accent} strokeOpacity="0.3" strokeWidth="1.1" strokeLinecap="round" />
                </motion.g>
              );
            }

            return <g key={`nodes-${grade}`}>{elements}</g>;
          })}

          {/* Candados de grados bloqueados (Grados 2-4) */}
          {RING_RADII.map((radius, i) => {
            const grade = i + 1;
            if (unlockedByGrade[grade]?.unlocked) return null;
            const { x, y } = polarToCartesian(CX, CY, radius, -90);
            return (
              <motion.g
                key={`lock-${grade}`}
                className="cursor-pointer bio-lock-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#A3C9A8]"
                role="button"
                tabIndex={0}
                aria-label={`Grado ${grade} bloqueado. Pulsa para ver cómo abrirlo.`}
                initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.3, y: -12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                transition={shouldReduceMotion ? { duration: 0.12 } : { type: 'spring', stiffness: 380, damping: 18, delay: nodeDelay(grade, 0) + 0.1 }}
                whileHover={shouldReduceMotion ? undefined : { scale: 1.22 }}
                whileTap={shouldReduceMotion ? undefined : { scale: 0.9 }}
                style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                onClick={() => setUnlockTarget(grade)}
                onKeyDown={(e) => e.key === 'Enter' && setUnlockTarget(grade)}
              >
                <circle cx={x} cy={y} r="17" fill={PALETTE.bg} stroke={PALETTE.accent} strokeOpacity="0.75" strokeWidth="1.4" />
                {/* Chispas que invitan a abrir la compuerta */}
                <path className="bio-sparkle" d={`M ${x + 12} ${y - 14} l 0 -5 M ${x + 9.7} ${y - 16.5} l 4.6 0`} stroke={PALETTE.accent} strokeWidth="1.5" strokeLinecap="round" />
                <path className="bio-sparkle" style={{ animationDelay: '0.85s' }} d={`M ${x - 13} ${y - 9} l 0 -4 M ${x - 15} ${y - 11} l 4 0`} stroke={PALETTE.cream} strokeWidth="1.2" strokeLinecap="round" strokeOpacity="0.9" />
                <g transform={`translate(${x - 7}, ${y - 6}) scale(0.585)`} stroke={PALETTE.accent} strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="4" y="11" width="16" height="9" rx="2" fill={PALETTE.deep} stroke={PALETTE.accent} />
                  <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                </g>
              </motion.g>
            );
          })}

          {/* Rayos de energía: se disparan en secuencia (G1→G4) y se desvaneen al salir */}
          <AnimatePresence>
            {centerHovered && (
              <motion.g pointerEvents="none" initial={false}>
                {/* Capa de trazado: el rayo se dibuja hacia su anillo */}
                {RAY_PLAN.map(({ grade, angle, width }, idx) => {
                  const unlocked = unlockedByGrade[grade]?.unlocked;
                  return (
                    <motion.path
                      key={`ray-under-${grade}`}
                      d={rayPath(angle, RING_RADII[grade - 1])}
                      fill="none"
                      stroke={unlocked ? PALETTE.accent : PALETTE.muted}
                      strokeWidth={width + 2.4}
                      strokeLinecap="round"
                      strokeOpacity={unlocked ? 0.35 : 0.2}
                      initial={{ pathLength: 0, opacity: 0 }}
                      animate={{ pathLength: 1, opacity: 1, transition: shouldReduceMotion ? { duration: 0.12 } : { duration: 0.5, delay: idx * 0.085, ease: EASE_ENTER } }}
                      exit={{ pathLength: 0, opacity: 0, transition: { duration: 0.2, ease: EASE_EXIT } }}
                    />
                  );
                })}
                {/* Capa de pulso: guiones marchando con halo */}
                <motion.g
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1, transition: { duration: 0.35, delay: shouldReduceMotion ? 0 : 0.12 } }}
                  exit={{ opacity: 0, transition: { duration: 0.18, ease: EASE_EXIT } }}
                >
                  {RAY_PLAN.map(({ grade, angle, width }) => {
                    const unlocked = unlockedByGrade[grade]?.unlocked;
                    return (
                      <path
                        key={`ray-${grade}`}
                        d={rayPath(angle, RING_RADII[grade - 1])}
                        fill="none"
                        stroke={unlocked ? PALETTE.accent : PALETTE.muted}
                        strokeWidth={width}
                        strokeLinecap="round"
                        strokeOpacity={unlocked ? 1 : 0.55}
                        className="bio-ray"
                      />
                    );
                  })}
                </motion.g>
                {/* Vértices de impacto */}
                {RAY_PLAN.map(({ grade, angle }, idx) => {
                  const end = polarToCartesian(CX, CY, RING_RADII[grade - 1] + 6, angle);
                  return (
                    <motion.circle
                      key={`ray-dot-${grade}`}
                      cx={end.x}
                      cy={end.y}
                      r="3"
                      fill={PALETTE.accent}
                      initial={{ opacity: 0, scale: 0.3 }}
                      animate={shouldReduceMotion
                        ? { opacity: 1, scale: 1, transition: { duration: 0.12 } }
                        : { opacity: [0.4, 1, 0.4], scale: 1, transition: { opacity: { duration: 1.2, repeat: Infinity, delay: idx * 0.085, ease: 'easeInOut' }, scale: { type: 'spring', stiffness: 400, damping: 18, delay: idx * 0.085 } } }}
                      exit={{ opacity: 0, scale: 0.3, transition: { duration: 0.16, ease: EASE_EXIT } }}
                      style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                    />
                  );
                })}
              </motion.g>
            )}
          </AnimatePresence>

          {/* Nodo central: TÚ (hover revela el flujo de energía 50/25/12.5/6.25/6.25) */}
          <motion.g
            aria-label="Tu nodo"
            className="cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#A3C9A8]"
            tabIndex={0}
            role="button"
            aria-pressed={centerHovered}
            initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.45 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={shouldReduceMotion ? { duration: 0.14 } : { type: 'spring', stiffness: 300, damping: 17, delay: 0.05 }}
            style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
            onMouseEnter={() => setCenterHovered(true)}
            onMouseLeave={() => setCenterHovered(false)}
            onFocus={() => setCenterHovered(true)}
            onBlur={() => setCenterHovered(false)}
            onKeyDown={(e) => e.key === 'Enter' && setCenterHovered((v) => !v)}
          >
            <circle cx={CX} cy={CY} r={72 * lum + 34} fill="url(#youHalo)" opacity={haloOpacity} className="myzel-halo" filter="url(#nodeBlur)" style={{ animationDuration: `${(4.6 - lum * 2.4).toFixed(2)}s` }} />
            {/* Órbita de energía: dashes que marchan alrededor del núcleo */}
            <circle cx={CX} cy={CY} r="34" fill="none" stroke={PALETTE.accent} strokeOpacity="0.6" strokeWidth="1.3" strokeDasharray="4 10" className="myzel-locked-ring" />
            <circle cx={CX} cy={CY} r="26" fill="url(#youCore)" stroke={PALETTE.cream} strokeOpacity="0.85" strokeWidth="1.6" />
            {/* Brote */}
            <g transform={`translate(${CX - 9}, ${CY - 10}) scale(0.75)`} stroke={PALETTE.cream} strokeWidth="1.9" fill="none" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 22V11" />
              <path d="M12 13C12 8 8 5 3 5c0 6 4 9 9 8" />
              <path d="M12 11c0-5 4-8 9-8 0 6-4 9-9 8" />
            </g>
            <circle cx={CX + 17} cy={CY - 17} r="6.5" fill={PALETTE.bg} stroke={PALETTE.accent} strokeWidth="1.2" />
            <circle cx={CX + 17} cy={CY - 17} r="3" fill={PALETTE.accent} />
            <text
              x={CX}
              y={CY + 44}
              textAnchor="middle"
              fontSize="12"
              fontWeight="800"
              fill={PALETTE.cream}
              letterSpacing="3"
            >
              TÚ
            </text>
          </motion.g>

          {/* Etiquetas de dispersión sobre los rayos */}
          <AnimatePresence>
            {centerHovered && (
              <motion.g pointerEvents="none" initial={false} exit={{ opacity: 0, transition: { duration: 0.15 } }}>
                {RAY_PLAN.map(({ grade, angle, pct }, idx) => {
                  const pos = polarToCartesian(CX, CY, RING_RADII[grade - 1] + 26, angle);
                  const w = pct.length > 4 ? 46 : 38;
                  const unlocked = unlockedByGrade[grade]?.unlocked;
                  return (
                    <g key={`ray-label-${grade}`} transform={`translate(${pos.x}, ${pos.y})`}>
                      <motion.g
                        initial={{ opacity: 0, scale: 0.5 }}
                        animate={{ opacity: 1, scale: 1, transition: shouldReduceMotion ? { duration: 0.12 } : { type: 'spring', stiffness: 380, damping: 20, delay: 0.2 + idx * 0.085 } }}
                        style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                      >
                        <rect x={-w / 2} y="-10" width={w} height="20" rx="10" fill="#1A1612" fillOpacity="0.92" stroke={unlocked ? PALETTE.accent : PALETTE.muted} strokeOpacity="0.8" strokeWidth="1" />
                        <text x="0" y="4" textAnchor="middle" fontSize="10.5" fontWeight="800" fill={unlocked ? PALETTE.accent : PALETTE.muted} letterSpacing="0.5">
                          {pct}
                        </text>
                      </motion.g>
                    </g>
                  );
                })}
              </motion.g>
            )}
          </AnimatePresence>
        </svg>
      </div>

      {/* Leyenda + panel de detalle */}
      <div className="px-5 pb-5 pt-1 space-y-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px]" style={{ color: PALETTE.muted }}>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full" style={{ background: PALETTE.accent, boxShadow: `0 0 6px ${PALETTE.accent}` }} />
            {t('myzel_graph.legend_active', 'Nodo activo (halo)')}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full border border-dashed" style={{ background: `${PALETTE.muted}55`, borderColor: PALETTE.muted }} />
            {t('myzel_graph.legend_entropy', 'Entropía (−10%/mes · suelo 20%)')}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Lock size={11} strokeWidth={2.5} />
            {t('myzel_graph.legend_locked', 'Grado bloqueado (2–4)')}
          </span>
          {communityXp > 0 && (
            <span className="inline-flex items-center gap-1.5" style={{ color: PALETTE.cream }}>
              {t('myzel_graph.xp_community', 'XP Community')}: {Math.round(communityXp)}
            </span>
          )}
        </div>

        <div
          className="min-h-[44px] rounded-xl border px-4 py-2.5 text-xs flex items-center gap-2"
          style={{ borderColor: `${PALETTE.deep}aa`, background: `${PALETTE.deep}2e`, color: PALETTE.cream }}
          aria-live="polite"
        >
          {selected?.kind === 'real' && (
            <span>
              <strong>{selected.handle}</strong> {t('myzel_graph.detail_real', 'enlazado en el Grado {{grade}} ({{via}}) · {{lum}}% luminosidad. Su actividad impulsa tu cosecha (50/25/12,5/6,25/6,25).', { grade: selected.grade, via: selected.via, lum: Math.round((selected.luminosity ?? 1) * 100) })}
            </span>
          )}
          {selected?.kind === 'preview' && !selected.entropy && (
            <span>{t('myzel_graph.detail_preview', 'Nodo ilustrativo con halo. Así brillará tu red real cuando enlaces a tu primer invitado: pulsos que viajan 4 grados.')}</span>
          )}
          {selected?.kind === 'preview' && selected.entropy && (
            <span>{t('myzel_graph.detail_entropy', 'Nodo en entropía: atenuado por más de 30 días sin actividad (−10%/mes, suelo 20%). Completar una misión o contratar un plan lo cura al 100%.')}</span>
          )}
          {selected?.kind === 'socket' && (
            <span>{t('myzel_graph.detail_socket', 'Hueco disponible en el Grado {{grade}}. Invita a un amigo: cuando se registre, su nodo enraíza aquí y tú recibes +25 P.', { grade: selected.grade })}</span>
          )}
          {centerHovered && (
            <span>
              <strong>{t('myzel_graph.dispersion_title', 'Dispersión de energía')}:</strong>{' '}
              {t('myzel_graph.dispersion_detail', 'TÚ 50% · Grado 1 → 25% · Grado 2 → 12,5% · Grados 3 y 4 → 6,25% c/u. Los puntos viajan por tu red en tiempo real.')}
            </span>
          )}
          {!centerHovered && !selected && (
            <span style={{ color: PALETTE.muted }}>{t('myzel_graph.detail_hint', 'Pasa el cursor sobre “TÚ” para ver la dispersión · pulsa un nodo para explorar, o un candado para abrir tu micelio completo.')}</span>
          )}
          {selected && (
            <button onClick={() => setSelected(null)} className="ml-auto p-1 rounded hover:bg-white/5" aria-label="Cerrar detalle">
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Modal: cómo abrir Grados 2-4 — compuerta gamificada, apertura/cierre elástico */}
      <Dialog open={unlockTarget !== null} onOpenChange={(open) => { if (!open) closeUnlock(); }}>
        <DialogContent disableCssAnimation className={cn('max-w-md overflow-hidden p-0 gap-0', unlockClosing && 'pointer-events-none')} style={{ background: PALETTE.bg, borderColor: PALETTE.deep, color: PALETTE.cream }}>
          <motion.div
            initial="closed"
            animate={unlockClosing ? 'closed' : 'open'}
            variants={modalVariants}
            transition={
              shouldReduceMotion
                ? { duration: 0.1, ease: 'linear' }
                : unlockClosing
                  ? { duration: 0.28, ease: EASE_EXIT }
                  : { type: 'spring', stiffness: 340, damping: 24 }
            }
            onAnimationComplete={(def) => {
              if (def === 'closed' && unlockClosing) finishUnlockClose();
            }}
          >
            {/* Header bioluminiscente */}
            <div
              className="relative border-b px-6 pb-5 pt-6 text-center"
              style={{ borderColor: `${PALETTE.deep}88`, background: 'radial-gradient(circle at 50% -10%, rgba(163,201,168,0.22), transparent 65%)' }}
            >
              <div className="relative mx-auto flex h-16 w-16 items-center justify-center">
                <div className="bio-glow-breath absolute inset-0 rounded-2xl border border-[#A3C9A8]/45 bg-[#2E4F3E]/70" style={{ animationDuration: '2.2s' }} />
                <motion.div
                  className="relative"
                  initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.3, rotate: -30 }}
                  animate={{ opacity: 1, scale: 1, rotate: 0 }}
                  transition={shouldReduceMotion ? { duration: 0.14 } : { type: 'spring', stiffness: 360, damping: 14, delay: 0.08 }}
                >
                  <Lock size={28} strokeWidth={2.2} className="bio-float" style={{ color: PALETTE.accent }} />
                </motion.div>
                <Sparkles size={15} className="bio-sparkle absolute -right-1.5 -top-1.5" style={{ color: PALETTE.cream }} />
                <Sparkles size={11} className="bio-sparkle absolute -left-2.5 bottom-0.5" style={{ color: PALETTE.accent, animationDelay: '0.8s' }} />
              </div>
              <DialogHeader className="mt-3 space-y-1">
                <DialogTitle className="text-lg font-black tracking-tight" style={{ color: PALETTE.cream }}>
                  {t('myzel_graph.unlock_title', 'Grado {{grade}} bloqueado', { grade: unlockTarget })}
                </DialogTitle>
                <DialogDescription className="text-[11px] leading-snug" style={{ color: PALETTE.muted }}>
                  {t('myzel_graph.unlock_desc', 'Tu red de 4 grados está tejida, pero los grados superiores solo recepcionan impulsos si abres la compuerta.')}
                </DialogDescription>
              </DialogHeader>
            </div>

            {/* Mapa vivo: compuertas por plan */}
            <div className="px-6 pt-4">
              <p className="text-[9px] font-black uppercase tracking-[0.22em]" style={{ color: PALETTE.muted }}>
                {t('myzel_graph.unlock_map_title', 'Compuertas por plan')}
              </p>
              <motion.div
                className="mt-2 grid grid-cols-4 gap-1.5"
                variants={compuertaStagger}
                initial={shouldReduceMotion ? false : 'hidden'}
                animate="visible"
              >
                {PLAN_ROWS.map((row) => {
                  const isTarget = row.grade === unlockTarget;
                  const included = unlockTarget != null && row.grade < unlockTarget;
                  return (
                    <motion.div
                      key={row.tier}
                      variants={compuertaItem}
                      className={cn(
                        'rounded-xl border px-1.5 py-2 text-center transition-colors duration-300',
                        isTarget
                          ? 'border-[#A3C9A8]/75 bg-[#2E4F3E]/55 shadow-[0_0_20px_-6px_rgba(163,201,168,0.65)]'
                          : 'border-white/10 bg-white/[0.03]'
                      )}
                    >
                      {included
                        ? <Unlock size={12} className="mx-auto" style={{ color: PALETTE.accent }} strokeWidth={2.4} />
                        : <Lock size={12} className="mx-auto" style={{ color: isTarget ? PALETTE.accent : PALETTE.muted }} strokeWidth={2.4} />}
                      <p className="mt-1 text-[9px] font-bold leading-tight" style={{ color: PALETTE.cream }}>{row.tier}</p>
                      <p className="text-[8px] font-semibold uppercase tracking-wider" style={{ color: PALETTE.muted }}>Grado {row.grade}</p>
                    </motion.div>
                  );
                })}
              </motion.div>
            </div>

            {/* Dos caminos para abrir la compuerta */}
            <div className="space-y-2.5 px-6 py-4">
              <motion.button
                type="button"
                onClick={() => navigate('/dashboard/subscription')}
                className="group flex w-full items-center gap-3 rounded-2xl border border-[#A3C9A8]/45 bg-gradient-to-r from-[#2E4F3E]/60 to-[#1A1612] p-3 text-left transition-colors duration-300 hover:border-[#A3C9A8] hover:shadow-[0_0_28px_-8px_rgba(163,201,168,0.55)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A3C9A8]"
                whileHover={shouldReduceMotion ? undefined : { scale: 1.02, y: -2 }}
                whileTap={shouldReduceMotion ? undefined : { scale: 0.97 }}
                transition={{ type: 'spring', stiffness: 420, damping: 22 }}
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#A3C9A8] text-[#1A1612] transition-transform duration-300 group-hover:scale-110">
                  <CreditCard size={18} strokeWidth={2.2} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[10px] font-black uppercase tracking-[0.18em]" style={{ color: PALETTE.accent }}>
                    {t('myzel_graph.unlock_opt_sub_title', 'Abrir con suscripción')}
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-snug" style={{ color: PALETTE.cream }}>
                    {t('myzel_graph.unlock_opt_sub_desc', '{{plan}} desbloquea hasta el Grado {{grade}} al instante.', { plan: unlockViaDetail?.plan ?? 'Guardián/a', grade: unlockTarget })}
                  </span>
                </span>
                <ArrowRight size={16} className="shrink-0 transition-transform duration-300 group-hover:translate-x-1" style={{ color: PALETTE.accent }} />
              </motion.button>

              <div className="flex w-full items-center gap-3 rounded-2xl border border-[#cf9c2a]/35 bg-[#241D12]/55 p-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#cf9c2a]/50 bg-[#cf9c2a]/15 text-[#fef1a7]">
                  <Coins size={18} strokeWidth={2.2} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-black uppercase tracking-[0.18em] text-[#fef1a7]">
                      {t('myzel_graph.unlock_opt_lifo_title', 'Abrir con puntos')}
                    </span>
                    <span className="rounded-full border border-[#cf9c2a]/45 bg-[#cf9c2a]/10 px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wider text-[#cf9c2a]">
                      {t('myzel_graph.soon', 'pronto')}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug" style={{ color: PALETTE.cream }}>
                    {t('myzel_graph.unlock_opt_lifo_desc', 'Freischaltung vía senke LIFO: se consumen primero tus puntos inmaduros más recientes. El costo exacto se muestra al confirmar.')}
                  </p>
                </div>
              </div>

              <p className="flex items-start gap-1.5 text-[10px] leading-snug" style={{ color: PALETTE.muted }}>
                <Zap size={10} className="mt-0.5 shrink-0" style={{ color: PALETTE.accent }} />
                {t('myzel_graph.unlock_zero_waste', 'Mientras un grado esté cerrado, los impulsos dirigidos a él regresan íntegros al fondo comunitario (Zero-Waste-Loop).')}
              </p>
            </div>
          </motion.div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
