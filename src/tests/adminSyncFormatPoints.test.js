/**
 * ADMIN-SYNC — tests del formateador único de Puntos (P) en /admin, lectura
 * legible de Co-Creación (0 llaves crudas) y ausencia de localhost:3000 /
 * demande en Phase7NetworkLedger.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatMicroP, formatP, formatDeltaP, formatMicroPExact } from '../utils/formatPoints.js';
import { formatCocreationResponse } from '../utils/cocreationReadable.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('formatMicroP / formatP (1 P = 1000 micro-P, 0–2 decimales, nunca 3)', () => {
  it('ejemplos exactos del brief', () => {
    expect(formatMicroP(15000, 'es')).toBe('15 P');
    expect(formatMicroP(200000, 'es')).toBe('200 P');
    expect(formatMicroP(5625, 'es')).toBe('5,63 P');
    expect(formatMicroP(5625, 'en')).toBe('5.63 P');
    expect(formatMicroP(9375, 'es')).toBe('9,38 P');
    expect(formatMicroP(30625, 'es')).toBe('30,63 P');
    expect(formatMicroP(245625, 'es')).toBe('245,63 P');
    expect(formatP(245.625, 'es')).toBe('245,63 P');
    expect(formatP(15, 'en')).toBe('15 P');
  });

  it('nunca 3 decimales ni redondeo a entero', () => {
    for (const v of [5625, 9375, 30625, 245625]) {
      expect(formatMicroP(v, 'es')).not.toMatch(/,\d{3} P$/);
      expect(formatMicroP(v, 'en')).not.toMatch(/\.\d{3} P$/);
    }
    expect(formatMicroP(5625, 'es')).not.toBe('6 P');
  });

  it('delta con signo y micro-P exacto como subtítulo', () => {
    expect(formatDeltaP(5.625, 'es')).toBe('+5,63 P');
    expect(formatDeltaP(-10, 'es')).toBe('−10 P');
    expect(formatMicroPExact(245625, 'es')).toBe('245.625 micro-P');
    expect(formatMicroPExact(9375, 'en')).toBe('9,375 micro-P');
  });
});

describe('Co-Creación legible (Phase7Cocreation) — 0 llaves { } crudas', () => {
  const steps = [
    { ui_type: 'single_choice', question: '¿Te unes?', options: ['Si', 'No'] },
    { ui_type: 'sliders', question: 'Pesos' },
    { ui_type: 'star_barometer', question: 'Valoración' },
    { ui_type: 'free_text', question: 'Tu idea' },
  ];
  const data = { 0: ['Si'], 1: { 2: 100 }, 2: 5, 3: 'Quiero plantar un corredor verde junto al río.' };

  it('extrae el texto libre primero y las píldoras sin JSON crudo', () => {
    const { texts, pills } = formatCocreationResponse(data, steps);
    expect(texts).toEqual(['Quiero plantar un corredor verde junto al río.']);
    expect(pills.join(' ')).toContain('¿Te unes?: Si');
    expect(pills.join(' ')).toContain('Valoración: 5');
    const all = [...texts, ...pills].join(' ');
    expect(all).not.toMatch(/[{}\[\]]/);
  });

  it('string plano y null seguros', () => {
    expect(formatCocreationResponse('idea suelta', null).texts).toEqual(['idea suelta']);
    expect(formatCocreationResponse(null, steps)).toEqual({ texts: [], pills: [] });
  });

  it('el componente usa el helper y añade columna Socio (@nickname)', () => {
    const src = read('src/components/admin/phase7/Phase7Cocreation.jsx');
    expect(src).toContain("from '@/utils/cocreationReadable'");
    expect(src).not.toContain('JSON.stringify(d)');
    expect(src).toContain('phase7.cocreation.socio');
    expect(src).toContain('profiles:user_id(referral_code, name, email)');
  });
});

describe('Phase7NetworkLedger — @nickname, sin UUID truncado, sin host local ni francés', () => {
  const src = read('src/components/admin/phase7/Phase7NetworkLedger.jsx');

  it('ausencia de localhost:3000 y de demande en el fuente', () => {
    expect(src).not.toContain('localhost:3000');
    expect(src).not.toContain('demande');
  });

  it('resuelve ambos extremos de mycelium_edges y URL de campaña pública', () => {
    expect(src).toContain('user_low_id');
    expect(src).toContain('user_high_id');
    expect(src).toContain('↔');
    expect(src).toContain('VITE_PUBLIC_SITE_URL');
    expect(src).toContain('https://www.reforest.al');
    expect(src).not.toMatch(/String\(e\.id\)\.slice/);
  });
});

describe('formateador único aplicado en todas las vistas Admin', () => {
  it.each([
    'src/components/admin/AdminOverview.jsx',
    'src/components/admin/UserManagement.jsx',
    'src/components/admin/AnalyticsLandDollarsIC.jsx',
    'src/components/admin/phase7/Phase7NetworkLedger.jsx',
    'src/components/admin/phase7/Phase7FinancialMonitor.jsx',
    'src/components/admin/R5BoardGovernanceAdmin.jsx',
  ])('%s importa @/utils/formatPoints', (f) => {
    expect(read(f)).toContain("@/utils/formatPoints");
  });

  it('guardia € en Early Access en Resumen, Monitor y Contabilidad', () => {
    for (const f of [
      'src/components/admin/AdminOverview.jsx',
      'src/components/admin/phase7/Phase7FinancialMonitor.jsx',
      'src/components/admin/R5BoardGovernanceAdmin.jsx',
    ]) {
      expect(read(f)).toContain('isEarlyAccess');
    }
    // badge «Bloqueado en Early Access» donde se atenúan en vez de ocultar
    for (const f of [
      'src/components/admin/phase7/Phase7FinancialMonitor.jsx',
      'src/components/admin/R5BoardGovernanceAdmin.jsx',
    ]) {
      expect(read(f)).toContain('admin.common.eur_locked');
    }
  });

  it('paridad es/de/en/fr de las claves nuevas de Admin', () => {
    const keys = [
      'phase7.network.origin_invite', 'phase7.network.origin_peer', 'phase7.cocreation.socio',
      'admin.analytics.total_issued', 'admin.analytics.active_assets', 'admin.analytics.inactive_pending',
      'admin.analytics.ctx_shop', 'admin.analytics.ctx_myzel', 'admin.analytics.ctx_mission', 'admin.analytics.ctx_legacy',
      'admin.c1.puntos_sub', 'admin.common.eur_locked', 'admin.r5.accounting.col_puntos', 'admin.r5.accounting.state_pool',
    ];
    const get = (lang, path) => path.split('.').reduce((o, k) => (o || {})[k], JSON.parse(read(`src/locales/${lang}.json`)));
    for (const lang of ['es', 'de', 'en', 'fr']) {
      for (const k of keys) expect(typeof get(lang, k), `${lang}:${k}`).toBe('string');
    }
    // es ya no muestra la palabra francesa en origin_peer
    expect(get('es', 'phase7.network.origin_peer')).toBe('Conexión entre socios');
  });
});
