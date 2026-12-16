/**
 * UI-2.2 — Visualizador Ejecutivo Bio-Tech 2.5D/2D del Micelio (motor propio <canvas>,
 * 0 dependencias nuevas). Estética limpia y sobria integrada a la tarjeta de Reforestal:
 * superficie botánica sin caja negra, paleta bicolor Esmeralda Reforestal + Oro Champagne,
 * elipses isométricas anchas (rx ≈ 72 % del ancho, ry = rx * 0.44), micro-nodos de precisión
 * unidos por hifas Bézier finas (1.2 px) con pulsos delicados, núcleo limpio (@nickname + Nivel)
 * y una única píldora flotante sobre el nodo en hover/selección.
 *
 * Datos reales (sin endpoints inventados):
 *  - RPC `myzel_network`: aliados por grado 1–4.
 *  - RPC `get_user_xp_and_progression_summary`: nivel XP + cupo grado 1.
 *  - RPC `get_myzel_permeability`: permeabilidad del micelio (0–1 → %).
 *
 * Controles intactos: Vista 2.5D ↔ Vista 2D, Simular red viva, Emitir pulso,
 * tabs Todos / Grado 1–4, copiar enlace, useReducedMotion(). Sin montos monetarios ni unidades de superficie.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import {
  Network, Gauge, Users, Sparkles, Zap, UserPlus, Sprout, GitBranch,
  Shield, Globe, Copy, Check, Activity, Layers,
} from 'lucide-react';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useTheme } from '@/contexts/ThemeContext';
import { supabase } from '@/lib/customSupabaseClient';
import { cn, formatNumber } from '@/lib/utils';

// 4 anillos orbitales: 4 slots por grado (16 en total)
const RINGS = [
  { grade: 1, r: 74, h: 14, slots: 4, dir: 1, speed: 0.32 },
  { grade: 2, r: 118, h: 5, slots: 4, dir: -1, speed: 0.26 },
  { grade: 3, r: 162, h: -4, slots: 4, dir: 1, speed: 0.21 },
  { grade: 4, r: 206, h: -13, slots: 4, dir: -1, speed: 0.16 },
];
const GRADE_CAPS = { 2: 10, 3: 20, 4: 40 };
const SLOT_ICONS = [UserPlus, Sprout, Zap, GitBranch, Shield, Sparkles, Globe];

// UI-2.2 — paleta bicolor de marca exclusivamente:
// G1–G2 Esmeralda Reforestal, G3–G4 Oro Champagne. Sin cian, violeta, magenta ni naranja.
const GRADE_COLORS = ['#10b981', '#34d399', '#d4a843', '#e5b94c'];
const JADE_LATENT = '#34d399';
const PAL = {
  dark: {
    grid: 'rgba(52,211,153,0.07)',
    spoke: 'rgba(52,211,153,0.05)',
    mote: '#A3C9A8',
    label: '#cfe8db',
    coreFillA: '#0b352a',
    coreFillB: '#062920',
    coreText: '#F4F1EA',
    halo: 'rgba(244,241,234,0.5)',
    pillBg: 'rgba(4,29,23,0.88)',
    pillText: '#F4F1EA',
  },
  light: {
    grid: 'rgba(6,49,39,0.06)',
    spoke: 'rgba(6,49,39,0.05)',
    mote: '#063127',
    label: '#063127',
    coreFillA: '#ffffff',
    coreFillB: '#dcefe4',
    coreText: '#063127',
    halo: 'rgba(6,49,39,0.35)',
    pillBg: 'rgba(244,249,246,0.94)',
    pillText: '#063127',
  },
};

const hexA = (hex, a) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};
const easeOut = (u) => 1 - Math.pow(1 - u, 3);
// relación ry/rx de la elipse isométrica en Vista 2.5D
const ELLIPSE_RY = 0.44;

export default function MyzelNetwork3DVisualizer() {
  const { t } = useTranslation();
  const { user, profile } = useAuth();
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const shouldReduceMotion = useReducedMotion();

  const [view, setView] = useState('2.5d'); // '2.5d' | '2d'
  const [sel, setSel] = useState('all'); // 'all' | 1..4
  const [simulating, setSimulating] = useState(false);
  const [inspected, setInspected] = useState(null); // {type:'node',node} | {type:'grade',grade}
  const [copied, setCopied] = useState(false);
  const [peers, setPeers] = useState([]);
  const [xpLevel, setXpLevel] = useState(1);
  const [maxG1, setMaxG1] = useState(0);
  const [perm, setPerm] = useState(1);
  const [pulseAt, setPulseAt] = useState(0);

  const arenaRef = useRef(null);
  const canvasRef = useRef(null);
  const ctxRef = useRef(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const tiltRef = useRef({ rx: 0, ry: 0 });
  const layoutRef = useRef({ nodePts: [], ringPts: [] });
  const lastHitKey = useRef(null);
  const pulseRef = useRef(0);
  const sceneRef = useRef({});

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
          .map((r) => ({
            // SYNC-2 (B1-UI): nombres reales del RPC ea6 (degree/public_handle/peer_id)
            // con fallbacks a variantes (depth / handle / nickname / user_id / node_id).
            degree: Number(r?.degree ?? r?.depth),
            handle: r?.public_handle || r?.handle || r?.nickname || 'miembro',
          }))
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

  // 16 slots orbitales: aliados reales encendidos o slots latentes
  const nodes = useMemo(() => {
    const arr = [];
    for (const ring of RINGS) {
      for (let i = 0; i < ring.slots; i += 1) {
        const real = peersByGrade[ring.grade][i] || null;
        arr.push({
          grade: ring.grade,
          index: i,
          handle: real?.handle || null,
          active: Boolean(real) || simulating,
          simulated: simulating && !real,
          icon: real ? Zap : SLOT_ICONS[(ring.grade * 4 + i) % SLOT_ICONS.length],
        });
      }
    }
    return arr;
  }, [peersByGrade, simulating]);

  // motas ambientales de un solo tono (semilla fija, sin re-roll por render)
  const spores = useMemo(() => {
    const maxR = RINGS[RINGS.length - 1].r + 30;
    return Array.from({ length: 56 }, (_, i) => ({
      a: (i * 2.399) % (Math.PI * 2),
      r: 24 + ((i * 37) % maxR),
      y0: -24 + ((i * 53) % 58),
      sp: 2 + ((i * 29) % 5),
      ph: (i * 1.7) % (Math.PI * 2),
    }));
  }, []);

  const totalPeers = peers.length;
  const nickname = profile?.nickname || user?.user_metadata?.nickname || 'miembro';
  const permPct = Math.max(0, Math.min(100, Math.round(perm * 100)));
  const multXp = `×${(1 + perm * 2).toFixed(1)}`;
  const topGrade = simulating ? 4 : (RINGS.map((r) => r.grade).reverse().find((g) => counts[g] > 0) || 1);
  const selGrade = sel === 'all' ? null : Number(sel);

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

  // ---------- escena (refleja el estado React para el bucle del canvas) ----------
  useEffect(() => {
    sceneRef.current = {
      view, simulating, selGrade, inspected, perm, nodes, isDark,
      pulseAt: pulseRef.current, xpLevel, nickname,
      levelText: t('myzel3d.core.level', 'Nivel {{level}}', { level: xpLevel }),
      slotText: t('myzel3d.status.slot', 'Slot disponible'),
    };
  });

  // ---------- geometría 2.5D elíptica amplia (proyección ortográfica) ----------
  const computeLayout = useCallback((w, h, tSec) => {
    const s = sceneRef.current;
    const maxR = RINGS[RINGS.length - 1].r + 46;
    // rx usa ~72 % del ancho del canvas; la altura se ajusta para no recortar los anillos
    const scale = Math.min((w * 0.72) / (2 * maxR), (h * 0.92) / (2 * (maxR * ELLIPSE_RY + 40)));
    const tilt = tiltRef.current;
    // 2.5D: pitch = asin(0.44) → ry = rx * 0.44 (elipses anchas); 2D: pitch = 90° → círculos
    const basePitch = s.view === '2d' ? Math.PI / 2 : Math.asin(ELLIPSE_RY);
    const pitch = basePitch + (s.view === '2d' ? 0 : tilt.rx * 0.5);
    const yaw = s.view === '2d' ? 0 : tilt.ry * 0.8;
    const cx = w / 2;
    const cy = h / 2 + (s.view === '2d' ? 0 : 10);
    const cosY = Math.cos(yaw); const sinY = Math.sin(yaw);
    const cosX = Math.cos(pitch); const sinX = Math.sin(pitch);
    const project = (p) => {
      const x1 = p.x * cosY + p.z * sinY;
      const z1 = -p.x * sinY + p.z * cosY;
      const y2 = p.y * cosX - z1 * sinX;
      return { sx: cx + x1 * scale, sy: cy - y2 * scale, z: z1 };
    };
    const ringAng = RINGS.map((r, i) => tSec * r.speed * r.dir + i * 0.7);
    const ringPts = RINGS.map((r, gi) => {
      const pts = [];
      for (let k = 0; k <= 72; k += 1) {
        const a = (k / 72) * Math.PI * 2 + ringAng[gi];
        pts.push(project({ x: r.r * Math.cos(a), y: r.h, z: r.r * Math.sin(a) }));
      }
      return { grade: r.grade, pts };
    });
    const nodePts = (s.nodes || []).map((n) => {
      const ring = RINGS[n.grade - 1];
      const a = -Math.PI / 2 + (n.index / ring.slots) * Math.PI * 2 + ringAng[n.grade - 1];
      const world = { x: ring.r * Math.cos(a), y: ring.h + 4, z: ring.r * Math.sin(a) };
      const pr = project(world);
      return { ...pr, node: n, world };
    });
    const corePt = project({ x: 0, y: 10, z: 0 });
    return { project, ringPts, nodePts, corePt, maxR, ringAng };
  }, []);

  const hyphaCtrl = (world) => ({
    x: world.x * 0.5 - world.z * 0.38,
    y: world.y * 0.35 + 14,
    z: world.z * 0.5 + world.x * 0.38,
  });
  const quad = (p0, c, p2, u) => {
    const a = (1 - u) * (1 - u); const b = 2 * (1 - u) * u; const c2 = u * u;
    return { x: a * p0.x + b * c.x + c2 * p2.x, y: a * p0.y + b * c.y + c2 * p2.y, z: a * p0.z + b * c.z + c2 * p2.z };
  };
  const isHighlighted = (n, s) => {
    const ins = s.inspected;
    if (ins?.type === 'node' && ins.node.grade === n.grade && ins.node.index === n.index) return true;
    if (ins?.type === 'grade' && ins.grade === n.grade) return true;
    return s.selGrade === n.grade;
  };
  const rr = (ctx, x, y, w, h, r) => {
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') { ctx.roundRect(x, y, w, h, r); return; }
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  };

  // ---------- dibujo: superficie integrada + bicolor esmeralda/oro + micro-nodos ----------
  const drawCanvas = (ctx, w, h, tSec, s, layout) => {
    const pal = s.isDark ? PAL.dark : PAL.light;
    // el fondo vive en el CSS de la tarjeta (degradado botánico); el canvas queda transparente
    ctx.clearRect(0, 0, w, h);

    // rejilla botánica sutil en el piso
    ctx.lineWidth = 1;
    for (const r of [40, 90, 140, 190, layout.maxR]) {
      ctx.beginPath();
      for (let k = 0; k <= 64; k += 1) {
        const a = (k / 64) * Math.PI * 2;
        const p = layout.project({ x: r * Math.cos(a), y: -26, z: r * Math.sin(a) });
        if (k === 0) ctx.moveTo(p.sx, p.sy); else ctx.lineTo(p.sx, p.sy);
      }
      ctx.closePath();
      ctx.strokeStyle = pal.grid;
      ctx.stroke();
    }
    ctx.strokeStyle = pal.spoke;
    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * Math.PI * 2;
      const p0 = layout.project({ x: 0, y: -26, z: 0 });
      const p1 = layout.project({ x: layout.maxR * Math.cos(a), y: -26, z: layout.maxR * Math.sin(a) });
      ctx.beginPath(); ctx.moveTo(p0.sx, p0.sy); ctx.lineTo(p1.sx, p1.sy); ctx.stroke();
    }

    // 4 anillos: órbita latente fina (1 px, jade alpha 0.24); activa en color del grado, halo ≤ 8
    RINGS.forEach((ring, gi) => {
      const col = GRADE_COLORS[gi];
      const selected = s.selGrade === ring.grade || (s.inspected?.type === 'grade' && s.inspected.grade === ring.grade);
      const pts = layout.ringPts[gi].pts;
      ctx.beginPath();
      pts.forEach((p, i) => { if (i === 0) ctx.moveTo(p.sx, p.sy); else ctx.lineTo(p.sx, p.sy); });
      ctx.closePath();
      if (selected) {
        ctx.save();
        ctx.shadowColor = col; ctx.shadowBlur = 6;
        ctx.strokeStyle = hexA(col, 0.9); ctx.lineWidth = 1.6;
        ctx.stroke();
        // arco activo del anillo seleccionado
        ctx.strokeStyle = hexA(col, 0.95); ctx.lineWidth = 2; ctx.lineCap = 'round';
        for (let a = 0; a < 3; a += 1) {
          const startF = ((tSec * ring.speed * ring.dir * 2.4 + a * 0.33) % 1 + 1) % 1;
          const i0 = Math.floor(startF * 72);
          ctx.beginPath();
          for (let k = 0; k <= 10; k += 1) {
            const p = pts[(i0 + k) % 72];
            if (k === 0) ctx.moveTo(p.sx, p.sy); else ctx.lineTo(p.sx, p.sy);
          }
          ctx.stroke();
        }
        ctx.restore();
      } else {
        ctx.strokeStyle = hexA(JADE_LATENT, 0.24);
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      // etiqueta de grado
      const lp = layout.project({
        x: ring.r * Math.cos(-Math.PI / 2 + layout.ringAng[gi]),
        y: ring.h + 12,
        z: ring.r * Math.sin(-Math.PI / 2 + layout.ringAng[gi]),
      });
      ctx.fillStyle = hexA(col, 0.85);
      ctx.font = '700 10px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`G${ring.grade}`, lp.sx, lp.sy);
    });

    // hifas Bézier finas (1.2 px) nodo → núcleo + pulsos de luz delicados
    const coreWorld = { x: 0, y: 10, z: 0 };
    for (const np of layout.nodePts) {
      const n = np.node;
      const col = GRADE_COLORS[n.grade - 1];
      const c = hyphaCtrl(np.world);
      const hl = isHighlighted(n, s);
      const steps = 24;
      ctx.beginPath();
      for (let k = 0; k <= steps; k += 1) {
        const p = layout.project(quad(np.world, c, coreWorld, k / steps));
        if (k === 0) ctx.moveTo(p.sx, p.sy); else ctx.lineTo(p.sx, p.sy);
      }
      if (n.active) {
        ctx.save();
        if (hl) { ctx.shadowColor = col; ctx.shadowBlur = 6; }
        ctx.strokeStyle = hexA(col, hl ? 0.95 : 0.5);
        ctx.lineWidth = hl ? 1.8 : 1.2;
        ctx.setLineDash([]);
        ctx.stroke();
        ctx.restore();
        const phase = (n.index * 0.37 + n.grade * 0.21) % 1;
        const u = (tSec * 0.45 + phase) % 1;
        for (let k = 0; k < 2; k += 1) {
          const uu = Math.max(0, u - k * 0.06);
          const p = layout.project(quad(np.world, c, coreWorld, uu));
          ctx.fillStyle = hexA(col, 0.85 - k * 0.3);
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, Math.max(0.8, 1.6 - k * 0.4), 0, 7);
          ctx.fill();
        }
      } else {
        ctx.strokeStyle = hexA(col, hl ? 0.4 : 0.16);
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 6]);
        ctx.lineDashOffset = -tSec * 10;
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // micro-nodos de precisión pintados en el canvas (sin burbujas grandes con iconos)
    const sortedNodes = [...layout.nodePts].sort((a, b) => b.z - a.z);
    for (const np of sortedNodes) {
      const n = np.node;
      const col = GRADE_COLORS[n.grade - 1];
      const hl = isHighlighted(n, s);
      if (n.active) {
        // núcleo luminoso 9–11 px con halo fino
        ctx.save();
        ctx.shadowColor = col; ctx.shadowBlur = hl ? 8 : 5;
        ctx.fillStyle = hexA(col, hl ? 1 : 0.92);
        ctx.beginPath(); ctx.arc(np.sx, np.sy, hl ? 5.5 : 4.5, 0, 7); ctx.fill();
        ctx.restore();
        ctx.strokeStyle = hexA(s.isDark ? '#F4F1EA' : '#063127', 0.45);
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(np.sx, np.sy, (hl ? 5.5 : 4.5) + 2.5, 0, 7); ctx.stroke();
      } else {
        // slot disponible: anillo hueco 5–6 px
        ctx.strokeStyle = hexA(col, hl ? 0.55 : 0.3);
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(np.sx, np.sy, 2.75, 0, 7); ctx.stroke();
      }
    }

    // motas ambientales de un solo tono jade (puntitos 1–1.8 px)
    for (const sp of spores) {
      const y = -24 + ((sp.y0 + tSec * sp.sp) % 58);
      const a = sp.a + tSec * 0.1;
      const p = layout.project({ x: sp.r * Math.cos(a), y, z: sp.r * Math.sin(a) });
      const tw = 0.18 + 0.4 * Math.abs(Math.sin(tSec * 2 + sp.ph));
      ctx.fillStyle = hexA(pal.mote, tw);
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, 0.8 + 1.0, 0, 7);
      ctx.fill();
    }

    // onda del botón Emitir Pulso (oro champagne, halo contenido ≤ 8)
    const age = (performance.now() - s.pulseAt) / 1000;
    if (s.pulseAt && age < 1.5) {
      const u = age / 1.5;
      const R = easeOut(u) * (layout.maxR + 30);
      ctx.save();
      ctx.shadowColor = '#e5b94c'; ctx.shadowBlur = 8;
      ctx.strokeStyle = hexA('#e5b94c', (1 - u) * 0.8);
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let k = 0; k <= 72; k += 1) {
        const a = (k / 72) * Math.PI * 2;
        const p = layout.project({ x: R * Math.cos(a), y: -26, z: R * Math.sin(a) });
        if (k === 0) ctx.moveTo(p.sx, p.sy); else ctx.lineTo(p.sx, p.sy);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }

    // núcleo limpio: @nickname + Nivel
    const c = layout.corePt;
    const aura = ctx.createRadialGradient(c.sx, c.sy, 2, c.sx, c.sy, 52 * (0.7 + s.perm * 0.7));
    aura.addColorStop(0, hexA('#34d399', 0.22));
    aura.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = aura;
    ctx.beginPath(); ctx.arc(c.sx, c.sy, 52 * (0.7 + s.perm * 0.7), 0, 7); ctx.fill();

    const coreGrad = ctx.createRadialGradient(c.sx, c.sy - 8, 2, c.sx, c.sy, 26);
    coreGrad.addColorStop(0, pal.coreFillA);
    coreGrad.addColorStop(1, pal.coreFillB);
    ctx.save();
    ctx.shadowColor = '#10b981'; ctx.shadowBlur = 8;
    ctx.fillStyle = coreGrad;
    ctx.beginPath(); ctx.arc(c.sx, c.sy, 24, 0, 7); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = hexA('#d4a843', 0.8); ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(c.sx, c.sy, 24, 0, 7); ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = pal.coreText;
    ctx.font = '800 11px Inter, sans-serif';
    ctx.fillText(`@${s.nickname || 'miembro'}`, c.sx, c.sy - 1);
    ctx.font = '700 8px Inter, sans-serif';
    ctx.fillStyle = hexA('#d4a843', 1);
    ctx.fillText(s.levelText || `Nivel ${s.xpLevel}`, c.sx, c.sy + 11);

    // única píldora flotante minimalista sobre el nodo en hover/selección
    if (s.inspected?.type === 'node') {
      const np = layout.nodePts.find(
        (p) => p.node.grade === s.inspected.node.grade && p.node.index === s.inspected.node.index,
      );
      if (np) {
        const col = GRADE_COLORS[np.node.grade - 1];
        const label = np.node.handle
          ? `@${np.node.handle} · G${np.node.grade}`
          : `${s.slotText || 'Slot disponible'} · G${np.node.grade}`;
        ctx.font = '700 9px Inter, sans-serif';
        const tw = ctx.measureText(label).width;
        const px = 8; const ph = 16; const pw = tw + px * 2;
        const bx = Math.max(4, Math.min(w - pw - 4, np.sx - pw / 2));
        const by = Math.max(4, np.sy - 36);
        ctx.save();
        ctx.shadowColor = col; ctx.shadowBlur = 6;
        ctx.fillStyle = pal.pillBg;
        rr(ctx, bx, by, pw, ph, 8);
        ctx.fill();
        ctx.restore();
        ctx.strokeStyle = hexA(col, 0.7); ctx.lineWidth = 1;
        rr(ctx, bx, by, pw, ph, 8);
        ctx.stroke();
        ctx.fillStyle = pal.pillText;
        ctx.textAlign = 'left';
        ctx.fillText(label, bx + px, by + 11.5);
      }
    }
  };

  const renderScene = useCallback((tSec) => {
    const size = sizeRef.current;
    if (!size.w || !size.h) return;
    const s = sceneRef.current;
    const layout = computeLayout(size.w, size.h, tSec);
    layoutRef.current = layout;
    const ctx = ctxRef.current;
    if (ctx) drawCanvas(ctx, size.w, size.h, tSec, s, layout);
  }, [computeLayout]);

  // bucle 60 FPS (o frame estático único si prefers-reduced-motion)
  useEffect(() => {
    const arena = arenaRef.current;
    const canvas = canvasRef.current;
    if (!arena || !canvas) return undefined;
    let ctx = null;
    try { ctx = canvas.getContext ? canvas.getContext('2d') : null; } catch (err) { ctx = null; }
    ctxRef.current = ctx;
    const resize = () => {
      const w = arena.clientWidth || 720;
      const h = arena.clientHeight || 560;
      const dpr = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      sizeRef.current = { w, h };
    };
    resize();
    let ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      try { ro = new ResizeObserver(resize); ro.observe(arena); } catch (err) { ro = null; }
    }
    window.addEventListener('resize', resize);
    let raf = 0;
    if (shouldReduceMotion) {
      renderScene(6.5);
    } else {
      const start = performance.now();
      const loop = (now) => {
        renderScene((now - start) / 1000);
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    }
    return () => {
      cancelAnimationFrame(raf);
      if (ro) ro.disconnect();
      window.removeEventListener('resize', resize);
      ctxRef.current = null;
    };
  }, [shouldReduceMotion, renderScene]);

  // frame estático cuando hay reduced motion y cambian los datos
  useEffect(() => {
    if (shouldReduceMotion) renderScene(6.5);
  });

  // ---------- interacción ----------
  const hitKey = (hit) => (hit
    ? `${hit.type}:${hit.type === 'node' ? `${hit.node.grade}:${hit.node.index}:${hit.node.handle || ''}` : hit.grade}`
    : null);

  const hitTest = (clientX, clientY) => {
    const arena = arenaRef.current;
    if (!arena) return null;
    const rect = arena.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let best = null;
    let bd = 30 * 30;
    for (const np of layoutRef.current.nodePts || []) {
      const d = (np.sx - x) ** 2 + (np.sy - y) ** 2;
      if (d < bd) { bd = d; best = { type: 'node', node: np.node }; }
    }
    if (best) return best;
    let br = null;
    let brd = 18 * 18;
    for (const ring of layoutRef.current.ringPts || []) {
      for (const p of ring.pts) {
        const d = (p.sx - x) ** 2 + (p.sy - y) ** 2;
        if (d < brd) { brd = d; br = { type: 'grade', grade: ring.grade }; }
      }
    }
    return br;
  };

  const applyHit = (hit) => {
    const key = hitKey(hit);
    if (key === lastHitKey.current) return;
    lastHitKey.current = key;
    setInspected(hit);
  };

  const handlePointerMove = (e) => {
    if (!shouldReduceMotion && view === '2.5d') {
      const rect = e.currentTarget.getBoundingClientRect();
      const px = (e.clientX - rect.left) / rect.width - 0.5;
      const py = (e.clientY - rect.top) / rect.height - 0.5;
      tiltRef.current = { rx: -py * 0.20, ry: px * 0.24 };
    }
    applyHit(hitTest(e.clientX, e.clientY));
  };

  const handlePointerLeave = () => {
    tiltRef.current = { rx: 0, ry: 0 };
  };

  const handleClick = (e) => {
    const hit = hitTest(e.clientX, e.clientY);
    if (hit?.type === 'node') {
      applyHit(hit);
    } else if (hit?.type === 'grade') {
      setSel(hit.grade);
      applyHit(hit);
    }
  };

  const inspectNode = (n) => {
    const hit = { type: 'node', node: n };
    lastHitKey.current = hitKey(hit);
    setInspected(hit);
  };

  const selectGrade = (n) => {
    setSel(n);
    const hit = { type: 'grade', grade: n };
    lastHitKey.current = hitKey(hit);
    setInspected(hit);
  };

  const emitPulse = () => {
    const now = performance.now();
    pulseRef.current = now;
    setPulseAt(now);
  };

  const copyShare = async () => {
    const url = `https://www.reforest.al/${nickname}`;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      }
    } catch (err) { /* portapapeles no disponible: el enlace sigue visible abajo */ }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const tabCls = (active) => cn(
    'rounded-full px-3 py-1.5 text-[11px] font-black transition-colors',
    active ? 'bg-[#2E4F3E] text-[#F4F1EA] dark:bg-[#A3C9A8] dark:text-[#1A1612]' : 'text-muted-foreground hover:bg-muted',
  );

  const ins = inspected;
  const insGrade = ins ? (ins.type === 'node' ? ins.node.grade : ins.grade) : null;
  const insCount = insGrade ? (simulating ? 4 : counts[insGrade]) : totalPeers;
  const insCap = insGrade === 1 ? (maxG1 || 5) : (insGrade ? (GRADE_CAPS[insGrade] || 10) : 40);
  const insProgress = Math.max(0, Math.min(100, Math.round((insCount / Math.max(1, insCap)) * 100)));
  const insStatus = !ins
    ? null
    : ins.type === 'node'
      ? (ins.node.handle ? (ins.node.simulated ? t('myzel3d.status.simulated', 'Simulado') : t('myzel3d.status.active', 'Activo')) : t('myzel3d.status.slot', 'Slot disponible'))
      : (insCount > 0 ? t('myzel3d.status.active', 'Activo') : t('myzel3d.status.latent', 'Latente'));
  const InsIcon = ins?.type === 'node' ? ins.node.icon : Layers;
  const ringPal = GRADE_COLORS;

  const hudCard = 'pointer-events-auto rounded-xl border border-border bg-card/80 px-3 py-2 shadow-lg backdrop-blur-md';

  return (
    <section aria-labelledby="myz3d-title" className="overflow-hidden rounded-2xl border border-border bg-card p-4 shadow-sm md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.25em] text-[#5b8370] dark:text-[#A3C9A8]">
            <Network size={13} /> {t('myzel3d.overline', 'Red Micelio · 4 grados')}
          </p>
          <h2 id="myz3d-title" className="text-xl font-extrabold text-[#1A1612] dark:text-[#F4F1EA]">
            {t('myzel3d.title', 'Tu micelio en órbita')}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t('myzel3d.subtitle', 'Hifas vivas desde cada grado hacia tu núcleo')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-[10px] font-black text-foreground">
            <Gauge size={11} className="text-[#10b981] dark:text-[#34d399]" />
            {t('myzel3d.core.perm', 'Permeabilidad {{pct}} %', { pct: permPct })}
          </span>
          <div className="flex gap-1 rounded-full border border-border p-0.5" role="group" aria-label={t('myzel3d.aria.view', 'Cambiar vista')}>
            <button type="button" onClick={() => setView('2.5d')} aria-pressed={view === '2.5d'} className={tabCls(view === '2.5d')}>
              {t('myzel3d.view.25d', 'Vista 2.5D')}
            </button>
            <button type="button" onClick={() => setView('2d')} aria-pressed={view === '2d'} className={tabCls(view === '2d')}>
              {t('myzel3d.view.2d', 'Vista 2D')}
            </button>
          </div>
        </div>
      </div>

      {/* Barra de mandos */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-pressed={simulating}
          onClick={() => setSimulating((v) => !v)}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-black transition-colors',
            simulating
              ? 'border-[#d4a843] bg-[#d4a843]/15 text-[#8f6b19] dark:text-[#e5b94c]'
              : 'border-border bg-muted/40 text-muted-foreground hover:bg-muted',
          )}
        >
          <Zap size={12} /> {t('myzel3d.cmd.sim', 'Simular red viva')}
        </button>
        <button
          type="button"
          onClick={emitPulse}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#cf9c2a]/60 bg-[#D4AF37]/15 px-3 py-1.5 text-[11px] font-black text-[#8F6B19] transition-colors hover:bg-[#D4AF37]/25 dark:text-[#FEF1A7]"
        >
          <Activity size={12} /> {t('myzel3d.cmd.pulse', 'Emitir pulso')}
        </button>
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[9px] font-black uppercase tracking-wider',
            simulating
              ? 'border-[#d4a843]/60 bg-[#d4a843]/15 text-[#8f6b19] dark:text-[#e5b94c]'
              : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
          )}
        >
          <span className={cn('h-1.5 w-1.5 rounded-full', simulating ? 'bg-[#d4a843]' : 'bg-emerald-500', !shouldReduceMotion && 'animate-pulse')} />
          {simulating ? t('myzel3d.cmd.mode_sim', 'MODO SIMULACIÓN') : t('myzel3d.cmd.mode_live', 'TU RED EN VIVO')}
        </span>

        {/* selector Todos / Grado 1..4 */}
        <div className="ml-auto flex flex-wrap items-center gap-1.5" role="tablist" aria-label={t('myzel3d.aria.tabs', 'Elegir grado del micelio')}>
          <button type="button" role="tab" aria-selected={sel === 'all'} onClick={() => { setSel('all'); lastHitKey.current = null; setInspected(null); }} className={tabCls(sel === 'all')}>
            {t('myzel3d.tab.all', 'Todos')}
          </button>
          {gradeTabs.map((tab) => (
            <button key={tab.n} type="button" role="tab" aria-selected={sel === tab.n} onClick={() => selectGrade(tab.n)} className={tabCls(sel === tab.n)}>
              {tab.label} · {formatNumber(simulating ? 4 : counts[tab.n])}
            </button>
          ))}
        </div>
      </div>

      {/* Arena 2.5D/2D a ancho completo — superficie integrada a la tarjeta (sin caja negra) */}
      <div
        ref={arenaRef}
        data-myz3d-scene
        data-view={view}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        onClick={handleClick}
        className={cn(
          'relative mt-3 min-h-[560px] w-full select-none overflow-hidden rounded-xl border',
          isDark ? 'border-[#0b3a2c]/70' : 'border-[#d8e7dd]',
        )}
        style={{
          background: isDark
            ? 'radial-gradient(ellipse at 50% 42%, #062920 0%, #041d17 82%)'
            : 'radial-gradient(ellipse at 50% 42%, #f4f9f6 0%, #e7f0eb 84%)',
        }}
        role="img"
        aria-label={t('myzel3d.aria.scene', 'Visualizador orbital del micelio de 4 grados')}
      >
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />

        {/* 4 tarjetas KPI superiores */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-20 grid grid-cols-2 gap-2 p-3 md:grid-cols-4">
          <div className={hudCard}>
            <p className="flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-muted-foreground">
              <Users size={11} className="text-[#10b981] dark:text-[#34d399]" /> {t('myzel3d.hud.allies', 'Aliados activos')}
            </p>
            <p className="mt-0.5 text-lg font-black tabular-nums text-foreground">{formatNumber(simulating ? 16 : totalPeers)}</p>
          </div>
          <div className={hudCard}>
            <p className="flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-muted-foreground">
              <Gauge size={11} className="text-[#c9962e] dark:text-[#e5b94c]" /> {t('myzel3d.hud.perm', 'Permeabilidad')}
            </p>
            <p className="mt-0.5 text-lg font-black tabular-nums text-foreground">{permPct} %</p>
            <div className="mt-1 flex gap-0.5" aria-hidden="true">
              {Array.from({ length: 10 }, (_, i) => (
                <span
                  key={i}
                  className={cn('h-1 flex-1 rounded-full', i < Math.round(perm * 10) ? 'bg-gradient-to-r from-[#10b981] via-[#34d399] to-[#d4a843]' : 'bg-border/70')}
                />
              ))}
            </div>
          </div>
          <div className={hudCard}>
            <p className="flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-muted-foreground">
              <Sparkles size={11} className="text-[#c9962e] dark:text-[#d4a843]" /> {t('myzel3d.hud.mult', 'Multiplicador XP')}
            </p>
            <p className="mt-0.5 text-lg font-black tabular-nums text-foreground">{multXp}</p>
          </div>
          <div className={hudCard}>
            <p className="flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-muted-foreground">
              <Layers size={11} className="text-[#10b981] dark:text-[#34d399]" /> {t('myzel3d.hud.range', 'Rango de red')}
            </p>
            <p className="mt-0.5 text-lg font-black tabular-nums" style={{ color: ringPal[topGrade - 1] }}>G{topGrade}</p>
          </div>
        </div>

        {/* Tarjeta inspectora inferior (ícono Lucide + progreso + copiar enlace) */}
        {ins && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex justify-center p-3"
          >
            <div className="pointer-events-auto w-full max-w-md rounded-xl border border-border bg-card/90 p-3 shadow-xl backdrop-blur-md">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="inline-flex items-center gap-1.5 text-xs font-black text-foreground">
                  <InsIcon size={13} style={{ color: ringPal[(insGrade || 1) - 1] }} />
                  {ins.type === 'node'
                    ? (ins.node.handle ? `@${ins.node.handle}` : `${t('myzel3d.status.slot', 'Slot disponible')} · G${ins.node.grade}`)
                    : `${gradeTabs[(insGrade || 1) - 1].label}`}
                </p>
                {insStatus && (
                  <span className={cn(
                    'rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider',
                    insStatus === t('myzel3d.status.active', 'Activo')
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : insStatus === t('myzel3d.status.simulated', 'Simulado')
                        ? 'bg-[#d4a843]/15 text-[#8f6b19] dark:text-[#e5b94c]'
                        : 'bg-muted text-muted-foreground',
                  )}>
                    {insStatus}
                  </span>
                )}
              </div>

              {insGrade && (
                <>
                  <div className="mt-2">
                    <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      <span>{t('myzel3d.progress', 'Progreso del grado')}</span>
                      <span className="tabular-nums">{insProgress} %</span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-border/60">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${insProgress}%`, background: `linear-gradient(to right, ${ringPal[0]}, ${ringPal[insGrade - 1]})` }}
                      />
                    </div>
                  </div>
                  {ins.type === 'grade' && peersByGrade[insGrade]?.length > 0 && (
                    <ul className="mt-1.5 flex flex-wrap gap-1">
                      {peersByGrade[insGrade].slice(0, 8).map((p, i) => (
                        <li key={i} className="rounded-full border border-border bg-background/70 px-2 py-0.5 text-[10px] font-bold text-foreground">
                          @{p.handle}
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
                    <Sparkles size={11} className="mr-1 inline text-[#D4AF37]" />
                    <strong className="text-foreground">{t('myzel3d.guide.title', 'Cómo expandir de grado')}:</strong>{' '}
                    {guides[insGrade]}
                  </p>
                </>
              )}

              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={copyShare}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#cf9c2a]/60 bg-[#D4AF37]/15 px-3 py-1.5 text-[11px] font-black text-[#8F6B19] transition-colors hover:bg-[#D4AF37]/25 dark:text-[#FEF1A7]"
                >
                  {copied ? <Check size={12} /> : <Copy size={12} />}
                  {t('phygital.card.copy', 'Copiar enlace')}
                </button>
                <span className="truncate text-[10px] font-bold text-muted-foreground">www.reforest.al/{nickname}</span>
              </div>
            </div>
          </motion.div>
        )}
      </div>
    </section>
  );
}
