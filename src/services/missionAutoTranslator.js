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
  'Reforestal', 'terra\u0020utopia e.V.', 'Pastaza', 'Chakra', 'Myzel',
  'Land-Dollar', 'XP', '+15 P', '50/50', 'm²', 'dm²',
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
const MYMEMORY_PAIR = { es: 'es|', de: 'de|', en: 'en|', fr: 'fr|' };

/** Traduce un lote de textos vía MyMemory (gratuito, CORS abierto). */
export const myMemoryTranslateBatch = async (texts, from, to) => {
  const pair = `${MYMEMORY_PAIR[from] ?? from + '|'}${to.toUpperCase()}`;
  const results = await Promise.all(
    (texts || []).map(async (q) => {
      if (!q) return '';
      try {
        const url = `${MYMEMORY}?q=${encodeURIComponent(q)}&langpair=${encodeURIComponent(pair)}`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`mymemory_${res.status}`);
        const data = await res.json();
        const out = data?.responseData?.translatedText;
        return typeof out === 'string' ? out : String(q);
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

  // 1) Edge Function opcional (rol admin validado en el servidor)
  try {
    if (supabaseClient?.functions?.invoke) {
      const { data, error } = await supabaseClient.functions.invoke('translate-mission', {
        body: { source_lang: sourceLang, title, subtitle, description, steps },
      });
      if (!error && data?.translations && typeof data.translations === 'object') {
        return { translations: data.translations, provider: 'edge' };
      }
    }
  } catch {
    // sin desplegar o sin key → fallback
  }

  // 2) Fallback online MyMemory (por frases, con glosario protegido)
  const cache = new Map();
  const translateText = async (text, from, to) => {
    const key = `${to}::${text}`;
    if (cache.has(key)) return cache.get(key);
    const [out] = await myMemoryTranslateBatch([text], from, to);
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
