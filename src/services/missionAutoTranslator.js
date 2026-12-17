/**
 * SYNC-3 — Autotraductor online de misiones (4 idiomas: es/de/en/fr).
 *
 * Flujo: 1) intenta la Edge Function `translate-mission` (usa
 * TRANSLATION_PROVIDER_KEY DeepL/OpenAI si existe); 2) si no está desplegada
 * o no hay key, fallback online HTTPS con CORS (MyMemory) por lotes.
 *
 * Protección de glosario: los términos propios y placeholders nunca se
 * traducen (Reforestal, terra\u0020utopia e.V., Pastaza, Chakra, Myzel,
 * Land-Dollar, XP, +15 P, 50/50, m², dm² y códigos tipo 1.1).
 */

export const SUPPORTED_LANGS = ['es', 'de', 'en', 'fr'];

export const GLOSSARY = [
  'Reforestal', 'terra\u0020utopia e.V.', 'Pastaza', 'Chakra', 'Minga',
  'Sumak Kawsay', 'Randi Randi', 'Myzel', 'Land-Dollar', 'XP', '+15 P',
  '50/50', 'm²', 'dm²',
];

// Códigos tipo 1.1 / 2.5 (números de misión) tampoco se traducen.
const CODE_RE = /\b\d+\.\d+\b/g;

/**
 * Enmascara el glosario y los códigos con placeholders ASCII estables
 * ([[G0]], [[C0]]…) para que el traductor los respete literalmente.
 */
export const protectText = (text) => {
  const tokens = [];
  let masked = String(text ?? '');
  const push = (term) => {
    const ph = `[[G${tokens.length}]]`;
    tokens.push(term);
    masked = masked.split(term).join(ph);
  };
  // De mayor a menor longitud para no solapar (p. ej. "terra\u0020utopia e.V." antes que "XP").
  [...GLOSSARY].sort((a, b) => b.length - a.length).forEach(push);
  masked = masked.replace(CODE_RE, (m) => {
    const ph = `[[C${tokens.length}]]`;
    tokens.push(m);
    return ph;
  });
  return { masked, tokens };
};

/** Restaura los términos originales tras traducir. */
export const restoreText = (text, tokens = []) =>
  String(text ?? '').replace(/\[\[[GC](\d+)\]\]/g, (m, i) => {
    const t = tokens[Number(i)];
    return t === undefined ? m : t;
  });

/** Traduce un paso (bloque) preservando la estructura. */
const translateStep = async (step, translateText, from, to) => {
  const out = { ...step };
  if (step.title) out.title = await translateText(step.title, from, to);
  if (step.question) out.question = await translateText(step.question, from, to);
  if (Array.isArray(step.options)) {
    out.options = await Promise.all(step.options.map((o) => translateText(String(o), from, to)));
  }
  if (Array.isArray(step.poles)) {
    out.poles = await Promise.all(
      step.poles.map(async (p) =>
        typeof p === 'string' ? await translateText(p, from, to) : { ...p, pole: p.pole ? await translateText(String(p.pole), from, to) : p.pole }
      )
    );
  }
  return out;
};

/**
 * Construye el objeto translations { es/de/en/fr: { title, subtitle,
 * description, steps_translation } } a partir del idioma fuente.
 * `translateText(text, from, to)` es inyectable (tests offline).
 */
export const buildMissionTranslations = async ({ sourceLang, title, subtitle, description, steps = [], translateText }) => {
  const translations = {};
  for (const lang of SUPPORTED_LANGS) {
    if (lang === sourceLang) {
      translations[lang] = {
        title: title || null,
        subtitle: subtitle || null,
        description: description || null,
        steps_translation: Array.isArray(steps) ? steps.map((s) => ({ ...s })) : [],
      };
      continue;
    }
    const tr = async (text) => {
      if (!text) return null;
      const { masked, tokens } = protectText(text);
      const out = await translateText(masked, sourceLang, lang);
      return restoreText(out, tokens);
    };
    const stepsTr = await Promise.all((steps || []).map((s) => translateStep(s, tr, sourceLang, lang)));
    translations[lang] = {
      title: await tr(title),
      subtitle: await tr(subtitle),
      description: await tr(description),
      steps_translation: stepsTr,
    };
  }
  return translations;
};

// --- Fallback online (CORS habilitado) -------------------------------------
const MYMEMORY = 'https://api.mymemory.translated.net/get';
const GOOGLE_GTX = 'https://translate.googleapis.com/translate_a/single';
const MYMEMORY_PAIR = { es: 'es|', de: 'de|', en: 'en|', fr: 'fr|' };
// SYNC-5: trozos <= 380 caracteres (límite cómodo de MyMemory por query)
export const MAX_CHUNK = 380;

/** Corta un texto en trozos <= MAX_CHUNK por frases (nunca parte palabras). */
export const chunkText = (text, max = MAX_CHUNK) => {
  const t = String(text ?? '');
  if (t.length <= max) return [t];
  const parts = [];
  let rest = t;
  while (rest.length > max) {
    let cut = rest.lastIndexOf('. ', max);
    if (cut < max * 0.4) cut = rest.lastIndexOf(' ', max);
    if (cut < max * 0.4) cut = max;
    parts.push(rest.slice(0, cut + 1));
    rest = rest.slice(cut + 1);
  }
  if (rest) parts.push(rest);
  return parts;
};

/** Limpia avisos de cuota de MyMemory que a veces antepone al texto. */
const cleanMyMemory = (s) => String(s ?? '').replace(/^MYMEMORY WARNING:[^:]*:\s*/i, '').trim();

/** Traduce un texto vía MyMemory; lanza si falla (para pasar al respaldo). */
const myMemoryOne = async (q, from, to) => {
  const pair = `${MYMEMORY_PAIR[from] ?? from + '|'}${to.toUpperCase()}`;
  const url = `${MYMEMORY}?q=${encodeURIComponent(q)}&langpair=${encodeURIComponent(pair)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`mymemory_${res.status}`);
  const data = await res.json();
  const out = cleanMyMemory(data?.responseData?.translatedText);
  if (!out) throw new Error('mymemory_empty');
  return out;
};

/** Respaldo HTTPS secundario con CORS (Google gtx, sin key). */
const googleGtxOne = async (q, from, to) => {
  const url = `${GOOGLE_GTX}?client=gtx&sl=${from}&tl=${to}&dt=t&q=${encodeURIComponent(q)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`gtx_${res.status}`);
  const data = await res.json();
  const out = Array.isArray(data?.[0]) ? data[0].map((seg) => seg?.[0] || '').join('') : '';
  if (!out) throw new Error('gtx_empty');
  return out;
};

/** Traduce un texto completo en trozos <= MAX_CHUNK con respaldo secundario. */
export const translateOnlineText = async (text, from, to) => {
  const chunks = chunkText(text);
  const out = [];
  for (const c of chunks) {
    if (!c.trim()) { out.push(c); continue; }
    let piece;
    try {
      piece = await myMemoryOne(c, from, to);
    } catch {
      piece = await googleGtxOne(c, from, to); // MyMemory caído o sin cuota → gtx
    }
    out.push(piece);
  }
  return out.join(' ').replace(/\s+([.?!,;:])/, '$1');
};

/** Traduce un lote de textos vía MyMemory (gratuito, CORS abierto). */
export const myMemoryTranslateBatch = async (texts, from, to) => {
  const results = await Promise.all(
    (texts || []).map(async (q) => {
      if (!q) return '';
      try {
        return await translateOnlineText(q, from, to);
      } catch {
        return String(q); // degradado graceful: sin bloquear
      }
    })
  );
  return results;
};

/**
 * Orquestador principal usado por el Admin (Phase7Missions):
 * 1) Edge Function `translate-mission` (DeepL/OpenAI server-side con
 *    TRANSLATION_PROVIDER_KEY) si está desplegada; 2) fallback MyMemory.
 * Devuelve { translations, provider }.
 */
export const autoTranslateMission = async ({ supabaseClient, sourceLang, title, subtitle, description, steps = [] }) => {
  const targets = SUPPORTED_LANGS.filter((l) => l !== sourceLang);

  // 1) Edge Function opcional (rol admin validado en el servidor) con timeout
  //    corto: ante cualquier { error }, 404/CORS o timeout → fallback cliente.
  try {
    if (supabaseClient?.functions?.invoke) {
      const invoke = supabaseClient.functions.invoke('translate-mission', {
        body: { source_lang: sourceLang, title, subtitle, description, steps },
      });
      const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('translate-mission timeout')), 3000));
      const { data, error } = await Promise.race([invoke, timeout]);
      if (!error && data?.translations && typeof data.translations === 'object') {
        return { translations: data.translations, provider: 'edge' };
      }
    }
  } catch {
    // sin desplegar, sin key, 404/CORS o timeout → fallback HTTPS en cliente
  }

  // 2) Fallback online en cliente: MyMemory por trozos <= 380 con respaldo
  //    Google gtx, glosario protegido y caché por (destino, texto).
  const cache = new Map();
  const translateText = async (text, from, to) => {
    const key = `${to}::${text}`;
    if (cache.has(key)) return cache.get(key);
    let out;
    try {
      out = await translateOnlineText(text, from, to);
    } catch {
      out = String(text); // ambos proveedores caídos: texto sin cambios
    }
    cache.set(key, out);
    return out;
  };
  const translations = await buildMissionTranslations({
    sourceLang, title, subtitle, description, steps, translateText,
  });
  // Asegura que el idioma fuente quede intacto aunque el fallback falle
  translations[sourceLang] = {
    title: title || null,
    subtitle: subtitle || null,
    description: description || null,
    steps_translation: Array.isArray(steps) ? steps.map((s) => ({ ...s })) : [],
  };
  void targets;
  return { translations, provider: 'mymemory' };
};
