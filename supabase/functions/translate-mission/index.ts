// SYNC-3 — Edge Function `translate-mission`
//
// Traduce una misión (title, subtitle, description y cada bloque de steps)
// desde el idioma fuente indicado a los otros 3 de es/de/en/fr.
// Solo admin (profiles.role = 'admin' vía is_admin_safe()).
//
// Proveedor: si existe TRANSLATION_PROVIDER_KEY se usa DeepL
// (https://api-free.deepl.com/v2/translate). Sin key responde 501
// NO_TRANSLATION_PROVIDER y el cliente cae al fallback online (MyMemory).
//
// Protección de glosario: términos propios y códigos (1.1) se enmascaran
// antes de traducir y se restauran después.
import { corsHeaders, json, requireUser, serviceClient } from '../_shared/edgeUtils.ts';

const TRANSLATION_PROVIDER_KEY = Deno.env.get('TRANSLATION_PROVIDER_KEY') ?? '';

const LANGS = ['es', 'de', 'en', 'fr'];
const DEEPL_TARGET: Record<string, string> = { es: 'ES', de: 'DE', en: 'EN', fr: 'FR' };

const GLOSSARY = [
  'Reforestal', 'terra utopia e.V.', 'Pastaza', 'Chakra', 'Myzel',
  'Land-Dollar', 'XP', '+15 P', '50/50', 'm²', 'dm²',
];
const CODE_RE = /\b\d+\.\d+\b/g;

const protect = (text: string) => {
  const tokens: string[] = [];
  let masked = String(text ?? '');
  for (const term of [...GLOSSARY].sort((a, b) => b.length - a.length)) {
    const ph = `[[G${tokens.length}]]`;
    tokens.push(term);
    masked = masked.split(term).join(ph);
  }
  masked = masked.replace(CODE_RE, (m) => {
    const ph = `[[C${tokens.length}]]`;
    tokens.push(m);
    return ph;
  });
  return { masked, tokens };
};

const restore = (text: string, tokens: string[]) =>
  String(text ?? '').replace(/\[\[[GC](\d+)\]\]/g, (m, i) => tokens[Number(i)] ?? m);

const collectTexts = (steps: unknown[]): string[] => {
  const out: string[] = [];
  for (const s of Array.isArray(steps) ? steps : []) {
    const st = s as Record<string, unknown>;
    if (typeof st.title === 'string') out.push(st.title);
    if (typeof st.question === 'string') out.push(st.question);
    if (Array.isArray(st.options)) out.push(...st.options.map(String));
    if (Array.isArray(st.poles)) {
      for (const p of st.poles) out.push(typeof p === 'string' ? p : String((p as { pole?: string })?.pole ?? ''));
    }
  }
  return out.filter(Boolean);
};

const deeplTranslate = async (texts: string[], target: string): Promise<string[]> => {
  const res = await fetch('https://api-free.deepl.com/v2/translate', {
    method: 'POST',
    headers: { 'Authorization': `DeepL-Auth-Key ${TRANSLATION_PROVIDER_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: texts, target_lang: DEEPL_TARGET[target] ?? target.toUpperCase() }),
  });
  if (!res.ok) throw new Error(`deepl_${res.status}`);
  const data = await res.json();
  const arr = (data?.translations || []).map((t: { text: string }) => t.text);
  return texts.map((_, i) => arr[i] ?? texts[i]);
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, 405);

  try {
    const user = await requireUser(req);
    const svc = serviceClient();
    const { data: isAdmin } = await svc.rpc('is_admin_safe');
    if (!isAdmin) return json({ error: 'ADMIN_REQUIRED' }, 403);

    const body = await req.json();
    const sourceLang = String(body?.source_lang || 'es');
    if (!LANGS.includes(sourceLang)) return json({ error: 'INVALID_SOURCE_LANG' }, 400);
    if (!TRANSLATION_PROVIDER_KEY) return json({ error: 'NO_TRANSLATION_PROVIDER' }, 501);

    const title = String(body?.title || '');
    const subtitle = String(body?.subtitle || '');
    const description = String(body?.description || '');
    const steps = Array.isArray(body?.steps) ? body.steps : [];

    const translations: Record<string, unknown> = {};
    for (const lang of LANGS) {
      if (lang === sourceLang) {
        translations[lang] = { title: title || null, subtitle: subtitle || null, description: description || null, steps_translation: steps };
        continue;
      }
      // Traduce todo el texto plano junto (DeepL admite lotes) con glosario protegido
      const fields = [title, subtitle, description].filter(Boolean);
      const stepTexts = collectTexts(steps);
      const all = [...fields, ...stepTexts];
      const protectedAll = all.map((t) => protect(t));
      const masked = protectedAll.map((p) => p.masked);
      const translated = await deeplTranslate(masked, lang);
      const restored = translated.map((t, i) => restore(t, protectedAll[i].tokens));
      const [trTitle, trSubtitle, trDescription] = [restored[0] ?? null, restored[1] ?? null, restored[2] ?? null];
      let idx = fields.length;
      const stepsTr = steps.map((s) => {
        const st = { ...(s as Record<string, unknown>) };
        if (typeof st.title === 'string') { st.title = restored[idx++]; }
        if (typeof st.question === 'string') { st.question = restored[idx++]; }
        if (Array.isArray(st.options)) { st.options = st.options.map(() => restored[idx++]); }
        if (Array.isArray(st.poles)) {
          st.poles = st.poles.map((p: unknown) => (typeof p === 'string' ? restored[idx++] : { ...(p as object), pole: restored[idx++] }));
        }
        return st;
      });
      translations[lang] = {
        title: fields.length > 0 ? trTitle : null,
        subtitle: fields.length > 1 ? trSubtitle : null,
        description: fields.length > 2 ? trDescription : null,
        steps_translation: stepsTr,
      };
    }
    void user;
    return json({ ok: true, provider: 'deepl', translations });
  } catch (e) {
    const res = e instanceof Response ? e : json({ error: 'TRANSLATE_FAILED', detail: String(e) }, 500);
    return res;
  }
});
