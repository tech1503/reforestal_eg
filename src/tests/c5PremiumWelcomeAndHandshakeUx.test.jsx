/**
 * FASE C5 — Gate de cierre del rediseño premium claro/oscuro en QR + Golden Hour:
 *  - UniversalQrRouter: 0 hardcodes de la paleta antigua, 0 "250 XP"/"Nivel C",
 *    tarjeta nativa (bg-background + glass-card), fondo animado ForestBackdrop,
 *    CTA dorado GoldCta («Ir a Mi Red» → /dashboard/myzel + «Volver a mi panel» → /dashboard).
 *  - Mecánica intacta: redirect 350 ms a /golden-hour/${code}, persistAttribution,
 *    resolveQrCode, claim_ld (ClaimPhysicalBundleModal) y anastomose (AnastomosePanel),
 *    XP del lector vía Number(profile?.xp ?? pillarXp?.community) || 0.
 *  - Golden Hour: ForestBackdrop + GoldCta, tema claro/oscuro, goQuest intacto,
 *    sin formularios ni cifras de XP previas al alta.
 *  - Animaciones GPU-safe: solo transform/opacity, sin blur ni spring con filter.
 *  - Paridad exacta de las claves C5 en de/es/en/fr (mismos placeholders, 0 §).
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const readJson = (rel) => JSON.parse(read(rel));
const LANGS = ['de', 'es', 'en', 'fr'];
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

const routerCode = stripComments(read('src/components/UniversalQrRouter.jsx'));
const goldenCode = stripComments(read('src/pages/GoldenHour.jsx'));

const C5_KEYS = [
  'phygital.router.gate_title',
  'phygital.router.gate_body',
  'phygital.router.gate_cta',
  'phygital.router.gate_cta_secondary',
  'goldenHour.welcome_sponsor',
  'goldenHour.welcome_community',
  'goldenHour.cta_root',
  'goldenHour.explain4_body',
  'goldenHour.final_title',
];
const get = (obj, key) => key.split('.').reduce((o, k) => o?.[k], obj);
const placeholders = (s) => (String(s).match(/\{\{\w+\}\}/g) || []).sort().join(',');

describe('C5 — UniversalQrRouter: paleta nativa + CTA dorado + mecánica intacta', () => {
  it('0 hardcodes de la paleta antigua ni menciones a 250 XP / Nivel C / Nivel 4', () => {
    for (const banned of ['#1A1612', '#F4F1EA', '#A3C9A8', '#2E4F3E', '250 XP', 'Nivel C', 'Nivel 4']) {
      expect(routerCode, banned).not.toContain(banned);
    }
  });

  it('fondo animado + tarjeta adaptable al tema del proyecto (bg-background / glass-card)', () => {
    expect(routerCode).toContain('<ForestBackdrop />');
    expect(routerCode).toContain('bg-background');
    expect(routerCode).toContain('glass-card');
    expect(read('src/components/ui/ForestBackdrop.jsx')).toContain('var(--brand-');
  });

  it('CTA dorado principal «Ir a Mi Red» (/dashboard/myzel) + secundaria «Volver a mi panel» (/dashboard)', () => {
    expect(routerCode).toContain('<GoldCta');
    expect(routerCode).toContain("'/dashboard/myzel'");
    expect(routerCode).toContain("navigate('/dashboard'");
    expect(routerCode).toContain("t('phygital.router.gate_cta'");
    expect(routerCode).toContain("t('phygital.router.gate_cta_secondary'");
    expect(read('src/components/ui/GoldCta.jsx')).toContain('bg-gradient-gold');
  });

  it('mecánica intacta: redirect 350 ms a /golden-hour, persistAttribution, resolveQrCode, claim_ld y anastomose', () => {
    expect(routerCode).toContain('}, 350);');
    expect(routerCode).toContain('navigate(`/golden-hour/${encodeURIComponent(code)}`, { replace: true })');
    expect(routerCode).toContain('persistAttribution(code, resolved)');
    expect(routerCode).toContain('resolveQrCode(code)');
    expect(routerCode).toContain('ClaimPhysicalBundleModal');
    expect(routerCode).toContain('AnastomosePanel');
    expect(routerCode).toContain("route.action === 'claim_ld'");
    expect(routerCode).toContain("route.action === 'anastomose'");
  });

  it('XP del lector vía Number(profile?.xp ?? pillarXp?.community) || 0 (useAuth)', () => {
    expect(routerCode).toContain('Number(profile?.xp ?? pillarXp?.community) || 0');
    expect(routerCode).toContain('useAuth()');
  });
});

describe('C5 — Golden Hour: tema claro/oscuro, fondo animado y CTA dorado pre-registro', () => {
  it('usa ForestBackdrop + GoldCta y 0 hardcodes de la paleta oscura antigua', () => {
    expect(goldenCode).toContain('<ForestBackdrop />');
    expect(goldenCode).toContain('<GoldCta');
    expect(goldenCode).toContain('bg-background');
    for (const banned of ['#1A1612', '#F4F1EA', '#A3C9A8', '#2E4F3E', '250 XP', 'Nivel C']) {
      expect(goldenCode, banned).not.toContain(banned);
    }
  });

  it('lógica de conversión intacta: goQuest a /genesis-quest, useSystemConfig, cero formularios', () => {
    expect(goldenCode).toContain("const goQuest = () => navigate('/genesis-quest')");
    expect(goldenCode).toContain('useSystemConfig()');
    expect(goldenCode).toContain('resolveQrCode(code)');
    expect(goldenCode).toContain('persistAttribution(code');
    expect(goldenCode).not.toMatch(/<form[\s>]/);
    expect(goldenCode).not.toMatch(/<input[\s>]/);
  });
});

describe('C5 — Animaciones GPU-safe (solo transform/opacity; sin blur ni filter)', () => {
  for (const f of ['src/components/ui/ForestBackdrop.jsx', 'src/components/ui/GoldCta.jsx']) {
    it(`${f}: sin blur, sin filter y sin spring`, () => {
      const src = stripComments(read(f));
      expect(src).not.toContain('blur');
      expect(src).not.toMatch(/filter\s*:/);
      expect(src).not.toContain("type: 'spring'");
    });
  }
});

describe('C5 — Paridad i18n exacta en las claves tocadas (de/es/en/fr, 0 §)', () => {
  it('todas las claves C5 son string en los 4 idiomas con idénticos placeholders', () => {
    for (const key of C5_KEYS) {
      const ph = new Set();
      for (const lang of LANGS) {
        const v = get(readJson(`src/locales/${lang}.json`), key);
        expect(typeof v, `${lang}:${key}`).toBe('string');
        expect(v.length, `${lang}:${key}`).toBeGreaterThan(3);
        expect(v, `${lang}:${key}`).not.toContain('§');
        ph.add(placeholders(v));
      }
      expect(ph.size, key).toBe(1);
    }
  });

  it('las claves del router no mencionan XP/niveles en ningún idioma', () => {
    for (const lang of LANGS) {
      const j = readJson(`src/locales/${lang}.json`);
      for (const k of ['gate_title', 'gate_body', 'gate_cta', 'gate_cta_secondary']) {
        expect(j.phygital.router[k], `${lang}:${k}`).not.toMatch(/250|\bXP\b|Nivel C|Level C|Stufe C|niveau C/i);
      }
    }
  });
});
