/**
 * Fase 5 — Sistema de diseño: tokens de marca y lógica de tema Dark/Light.
 *
 * Los valores hex de BRAND_TOKENS son la fuente canónica de la identidad
 * cromática de Reforestal eG (los mismos que tailwind.config.js / index.css)
 * y NUNCA se reemplazan: el modo claro y el oscuro se construyen SOBRE ellos.
 *
 * Módulo puro (sin DOM obligatorio) para poder testearlo en Vitest.
 */

export const BRAND_TOKENS = {
  // Verdes corporativos (superficies oscuras / texto sobre claro)
  primary: '#022402',        // darkBg — texto primario sobre claro / fondo deep
  primaryDeep: '#011101',    // darkBgDeep
  forest: '#243524',         // reforestal.dark
  pine: '#063127',           // verde profundo UI (botones, sidebar)
  moss: '#5b8370',           // verde medio (acentos sobre oscuro)
  olive: '#4E614E',          // reforestal.textSecondary / bordes
  // Dorados corporativos (degradado-gold, acentos premium)
  gold: '#C59B27',           // accentPrimary
  goldLight: '#FEF1A7',      // highlight del degradado dorado
  goldMid: '#cf9c2a',
  goldDark: '#8F6B19',
  goldDeep: '#734b07',
  goldShadow: '#5B3B04',
  // Verdes bosque (paleta emerald redirigida: 0 verde agua/esmeralda)
  emerald: '#4E614E',
  mint: '#8fa898',
  sage: '#e4ebe2',
  // Neutros cálidos
  light: '#EDEDED',          // reforestal.light / fondo claro cálido
  mist: '#c4d1c0',           // texto secundario sobre oscuro
  white: '#FFFFFF',
};

/** Degradados corporativos (idénticos a tailwind.config.js backgroundImage). */
export const BRAND_GRADIENTS = {
  gold: 'linear-gradient(135deg, #734b07 0%, #cf9c2a 25%, #fef1a7 50%, #cf9c2a 75%, #734b07 100%)',
  goldRadial: 'radial-gradient(circle at center, #fef1a7 0%, #cf9c2a 40%, #734b07 100%)',
  hero: 'linear-gradient(135deg, #022402 0%, #243524 45%, #4E614E 100%)',
  heroDark: 'linear-gradient(160deg, #011101 0%, #063127 60%, #243524 100%)',
};

export const THEME_STORAGE_KEY = 'reforestal-theme';
export const THEMES = ['light', 'dark'];

/**
 * Resuelve el tema inicial: localStorage primero, si no prefers-color-scheme.
 * @param {{storage?: {getItem:(k:string)=>string|null}, prefersDark?: boolean}} ctx
 */
export const resolveInitialTheme = (ctx = {}) => {
  const { storage, prefersDark } = ctx || {};
  try {
    const saved = storage?.getItem?.(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch { /* storage no disponible */ }
  return prefersDark ? 'dark' : 'light';
};

/** Aplica la clase de tema al elemento raíz (darkMode: 'class' en Tailwind). */
export const applyThemeClass = (root, theme) => {
  if (!root?.classList) return;
  root.classList.remove('light', 'dark');
  root.classList.add(theme === 'dark' ? 'dark' : 'light');
};

/** Persiste la preferencia en localStorage. */
export const persistTheme = (storage, theme) => {
  try { storage?.setItem?.(THEME_STORAGE_KEY, theme); } catch { /* noop */ }
};

/** Alterna light <-> dark. */
export const nextTheme = (theme) => (theme === 'dark' ? 'light' : 'dark');
