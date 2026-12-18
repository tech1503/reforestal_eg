import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const cfg = readFileSync(new URL('../../tailwind.config.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8');

describe('THEME-UNIFY: paleta centralizada verde oscuro + dorado gradiente', () => {
  it('tailwind.config.js no contiene verde agua/esmeralda (#82c6ba, #17a277, #055b4f)', () => {
    expect(cfg).not.toMatch(/#82c6ba/i);
    expect(cfg).not.toMatch(/#17a277/i);
    expect(cfg).not.toMatch(/#055b4f/i);
  });

  it('tailwind.config.js expone gradientes gradient-gold, gradient-gold-soft y gradient-forest', () => {
    expect(cfg).toContain("'gradient-gold'");
    expect(cfg).toContain("'gradient-gold-soft'");
    expect(cfg).toContain("'gradient-forest'");
  });

  it('index.css define utilidades maestras y texto metálico legible en Claro/Oscuro', () => {
    expect(css).toContain('.btn-gold-gradient');
    expect(css).toContain('.btn-forest-gradient');
    expect(css).toContain('.badge-gold-gradient');
    expect(css).toContain('.text-gradient-gold');
    expect(css).not.toMatch(/#17a277/i);
    expect(css).not.toMatch(/#82c6ba/i);
  });
});
