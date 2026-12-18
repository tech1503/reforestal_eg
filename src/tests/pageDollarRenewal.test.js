/**
 * PageDollar — renovación de la landing Land-Dollar (EN/ES/DE/FR):
 * nuevos titulares en 4 idiomas, CTA a /auth preservando parámetros de
 * referido/QR, y ausencia de la columna tachada ("Why tree-based
 * structures?") y de "Distributes dividends".
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('PageDollar — renovación Land-Dollar (4 idiomas)', () => {
  const page = read('src/pages/PageDollar.jsx');

  it('mantiene la lógica de atribución QR', () => {
    expect(page).toContain("useQrAttribution('$')");
  });

  it('define los nuevos titulares/CTA en los 4 idiomas', () => {
    for (const lang of ['en', 'es', 'de', 'fr']) {
      const j = JSON.parse(read(`src/locales/${lang}.json`));
      for (const k of ['hero.title', 'hero.subtitle', 'hero.cta', 'section1.title', 'section1.subtitle', 'section1.p1', 'section1.closing', 'section3.card1.subtitle', 'section3.card2.subtitle', 'cta.title', 'cta.subtitle', 'cta.btn']) {
        const v = k.split('.').reduce((o, p) => (o == null ? o : o[p]), j.pageDe);
        expect(typeof v, `${lang}:${k}`).toBe('string');
      }
    }
    const en = JSON.parse(read('src/locales/en.json'));
    expect(en.pageDe.hero.title).toBe('A New Measure of Value. Rooted in the Land.');
    expect(en.pageDe.cta.title).toBe('Your Land Dollar. See It in Action.');
    expect(en.pageDe.cta.btn).toBe('See How It Works');
  });

  it('elimina la sección de columnas tachada y los dividendos', () => {
    expect(page).not.toContain('Why tree-based structures?');
    expect(page).not.toContain('pageDe.section4');
    expect(page).not.toContain('pageDe.section5');
    for (const lang of ['en', 'es', 'de', 'fr']) {
      const raw = read(`src/locales/${lang}.json`);
      expect(raw, lang).not.toContain('Distributes dividends');
      expect(raw, lang).not.toContain('Why tree-based structures?');
    }
  });

  it('el CTA dorado navega a /auth preservando parámetros de referido/QR', () => {
    expect(page).toContain('btn-gold-gradient');
    expect(page).toContain("navigate(`/auth${location.search || ''}`)");
  });
});
