/**
 * ADMIN-SYNC — formateador ÚNICO de Puntos (P) en todo /admin.
 *
 * Contabilidad: 1 P = 1.000 micro-P (micro_p en PostgreSQL, ya cuadrada).
 * Reglas de oro de formato:
 *  · micro_p / 1000 cuando la fuente sea micro_p.
 *  · minimumFractionDigits: 0, maximumFractionDigits: 2 → NUNCA 3 decimales
 *    (prohibido "245,625 P") y NUNCA redondeo a entero ("5,625 P" jamas "6 P").
 *  · Sufijo legible " P". Locale-aware vía Intl.NumberFormat:
 *    15000 micro-P → "15 P" · 200000 → "200 P" · 5625 → "5,63 P" (es) /
 *    "5.63 P" (en) · 9375 → "9,38 P" · 30625 → "30,63 P" · 245625 → "245,63 P".
 */

const KNOWN = ['es', 'de', 'en', 'fr'];

const normLocale = (locale) => {
  const l = String(locale || '').toLowerCase().split('-')[0];
  return KNOWN.includes(l) ? l : undefined; // undefined → locale del runtime
};

const num = (value, locale, maxFrac) =>
  new Intl.NumberFormat(normLocale(locale), {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxFrac,
  }).format(Number(value) || 0);

/** micro_p (1 P = 1.000 micro-P) → "245,63 P" (0–2 decimales, sufijo P). */
export const formatMicroP = (microP, locale) => `${num((Number(microP) || 0) / 1000, locale, 2)} P`;

/** Puntos ya en unidades P → "15 P" / "5,63 P" (0–2 decimales, sufijo P). */
export const formatP = (points, locale) => `${num(points, locale, 2)} P`;

/** Valor exacto en micro-P como subtítulo tenue: 245625 → "245.625 micro-P". */
export const formatMicroPExact = (microP, locale) => `${num(microP, locale, 0)} micro-P`;

/** Delta con signo legible: +5,63 P / −10 P (usa U+2212 para el menos). */
export const formatDeltaP = (points, locale) =>
  `${Number(points) >= 0 ? '+' : '−'}${formatP(Math.abs(Number(points) || 0), locale)}`;
