import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { OpenAI } from 'openai';
import process from 'process';
import 'dotenv/config';

// Configuración de rutas e idiomas soportados
const localesPath = path.resolve('./src/locales');
const hashesPath = path.resolve('./scripts/.i18n-hashes.json');
const supportedLangs = ['es', 'en', 'de', 'fr'];

// Obtener el idioma origen desde la consola (Por defecto es 'es')
const baseLang = process.argv[2] || 'es';

if (!supportedLangs.includes(baseLang)) {
  console.error(`❌ Idioma base '${baseLang}' no soportado. Usa uno de: ${supportedLangs.join(', ')}`);
  process.exit(1);
}

// Los idiomas destino son todos los demás menos el origen
const targetLangs = supportedLangs.filter(lang => lang !== baseLang);

const langNames = {
  'es': 'Spanish',
  'en': 'English',
  'de': 'German',
  'fr': 'French'
};

// 4. EL CEREBRO: reglas obligatorias de docs/BRAND_SEO_I18N_RULES.md (fuente única de verdad)
const getSystemPrompt = (sourceLang, targetLang) => `
You are the official expert copywriter and translator for 'Reforestal', a regenerative economic cooperative.
Translate the JSON object below from ${langNames[sourceLang]} to ${langNames[targetLang]}.

MANDATORY RULES (docs/BRAND_SEO_I18N_RULES.md):
1. FORBIDDEN in visible text (NEVER output): the symbol § and legal citations (GenG, BGB, UWG, VermAnlG, EStG, KStG, SKR 04, GoBD, Abs., Art.); internal jargon (LIFO, FIFO, UNMATURED, STAGE_A, STAGE_B, Weg A/B/X, Micro-P, table/RPC names); SEO-prohibited terms (invertir, inversión, inversor, investieren, Investment, Geldanlage, Rendite, plantar árboles, plántulas, plantones, Bäume pflanzen, renaturalización, protección de la naturaleza, protección de la selva virgen, regenerar el bosque, moneda de impacto, donación/expropiación/impuesto for land transfer, banco/banco central, hacer el bien, pity/guilt/fear, NGO clichés, competitor names like ForestFinance, The Generation Forest, Miller Forest, Wir machen Wald, Slow Finance, un árbol a la vez) and any trading/bourse language for memberships.
2. CONDITIONAL WORDS: "explotar" only in contrast ("una Amazonía viva vale más que una explotada"); "sostenible" only with justification; prefer "fortalecer, acompañar, respaldar, trabajar junto a" over salvar/ayudar; "donación" only dismantling it ("no solo una donación"); "árbol" narrative only, NEVER a unit of measure; "rentabilidad" only the word, no figures or yield promises.
3. OFFICIAL VOCABULARY: Aliado Guardián / socio cooperativo; participación cooperativa; oportunidad; m² de ecosistema creado (always the symbol "m²", never write out "square meter"); Amazonía viva; chakra; Buen Vivir; sistemas agroforestales; transición al bien común; Points = "Puntos" (ES), "Punkte" (DE), "Points" (EN/FR) — NEVER Credits/Coins/Tokens; brand names "Reforestal" and "terra utopia" NEVER translated, "terra utopia" ALWAYS all lowercase.
4. TONE: warm, close and authoritative. No charity begging, no bank attitude in words.
5. LANGUAGE SPECIFICS:
   * German (de): ALWAYS capitalized informal "Du" (Du, Dein, Dir, Euch).
   * French (fr): informal "tu/ton".
   * Spanish (es): accessible professional "tú".
   * English (en): premium, welcoming, authoritative.
   * Language codes are pure ISO 639-1 (es, de, en, fr) — never es-419.

OUTPUT RULES & ANTI-HALLUCINATION (CRITICAL):
- Return ONLY a valid JSON object with the SAME keys and structure; translate ONLY the string values.
- Keep every interpolation placeholder EXACTLY as-is ({{name}}, {{count}}…), keep numbers, symbols (m², €, P, %), emojis and punctuation structure.
- Do NOT add, remove or rename keys. Do NOT add comments or explanations.
- If a value is empty (""), keep it empty. If it is only a number/code, return it unchanged.
- Do NOT invent context that is not in the source. Do NOT translate the rules above.
`;

const readJson = (filePath) => {
  if (fs.existsSync(filePath)) {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  }
  return {};
};

const writeJson = (filePath, data) => {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
};

// Función para pausar la ejecución (Sleep)
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// Aplana un objeto a mapa plano "a.b.c" → valor string
const flatten = (obj, prefix = '', out = new Map()) => {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else out.set(key, v);
  }
  return out;
};

const hashOf = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

// Reconstruye un objeto anidado desde un mapa plano
const unflattenInto = (target, flat) => {
  for (const [key, value] of flat) {
    const parts = key.split('.');
    let node = target;
    for (let i = 0; i < parts.length - 1; i++) {
      if (!node[parts[i]] || typeof node[parts[i]] !== 'object') node[parts[i]] = {};
      node = node[parts[i]];
    }
    node[parts[parts.length - 1]] = value;
  }
  return target;
};

// Agrupa claves planas por sección de primer nivel para traducir POR LOTES de sección JSON
const groupBySection = (keys) => {
  const groups = new Map();
  for (const key of keys) {
    const section = key.split('.')[0];
    if (!groups.has(section)) groups.set(section, []);
    groups.get(section).push(key);
  }
  return groups;
};

const autoTranslate = async () => {
  if (!process.env.MISTRAL_API_KEY) {
    console.error("\n❌ ERROR CRÍTICO: No se encontró tu MISTRAL_API_KEY en los archivos .env");
    process.exit(1);
  }

  const openai = new OpenAI({
    apiKey: process.env.MISTRAL_API_KEY,
    baseURL: 'https://api.mistral.ai/v1',
  });

  console.log(`🌍 Iniciando Traducción (Mistral Large)`);
  console.log(`➡️ Origen: [${baseLang.toUpperCase()}]`);
  console.log(`🔄 Destinos: [${targetLangs.join(', ').toUpperCase()}]`);

  const baseData = readJson(path.join(localesPath, `${baseLang}.json`));
  const baseFlat = flatten(baseData);
  const prevHashes = readJson(hashesPath);

  // Claves nuevas o modificadas según hash de es.json (re-traducción automática selectiva)
  const changedKeys = [...baseFlat.keys()].filter((key) => prevHashes[key] !== hashOf(baseFlat.get(key)));
  console.log(`🔍 Claves nuevas/modificadas en ${baseLang}.json: ${changedKeys.length}`);

  const newHashes = { ...prevHashes };
  for (const [key, value] of baseFlat) newHashes[key] = hashOf(value);

  if (changedKeys.length === 0) {
    console.log('✨ Todo sincronizado: ninguna clave nueva o modificada.');
  }

  // Lotes por sección JSON (ahorro de tokens y contexto completo por sección)
  const sectionGroups = groupBySection(changedKeys);

  for (const lang of targetLangs) {
    const targetFilePath = path.join(localesPath, `${lang}.json`);
    const targetData = readJson(targetFilePath);
    let updatedCount = 0;

    console.log(`\nRevisando idioma: [${lang}]...`);

    for (const [section, keys] of sectionGroups) {
      // Sub-objeto de la sección con solo las claves cambiadas (estructura anidada preservada)
      const batch = new Map();
      for (const key of keys) {
        const value = baseFlat.get(key);
        if (typeof value === 'string' && value.trim() === '') {
          // Barrera: textos vacíos se copian tal cual sin llamar a la IA
          batch.set(key, '');
          continue;
        }
        batch.set(key, value);
      }
      const nonEmpty = [...batch.entries()].filter(([, v]) => v !== '');
      if (nonEmpty.length === 0) {
        for (const [key, v] of batch) setDeep(targetData, key, v);
        updatedCount += batch.size;
        continue;
      }

      const sectionObj = unflattenInto({}, new Map(nonEmpty.map(([k, v]) => [k, v])));
      let success = false;
      let retries = 0;
      const maxRetries = 3;

      while (!success && retries < maxRetries) {
        try {
          const response = await openai.chat.completions.create({
            model: "mistral-large-latest",
            messages: [
              { role: "system", content: getSystemPrompt(baseLang, lang) },
              { role: "user", content: JSON.stringify(sectionObj) }
            ],
            temperature: 0.1, // Temperatura súper baja para que sea 100% estricto y no alucine
            response_format: { type: "json_object" },
          });

          // Blindaje R5-B: la respuesta puede venir como (a) string, (b) array de
          // bloques [{type:'text'|'thinking', text|thinking:...}] con bloques
          // markdown ```json ... ``` interpuestos, o (c) objeto ya parseado.
          // Se extrae el texto, se limpian las cercas y se recorta el primer
          // objeto JSON encontrado antes de JSON.parse.
          const rawContent = response.choices[0].message.content;
          let translatedRaw;
          if (typeof rawContent === 'string') translatedRaw = rawContent;
          else if (Array.isArray(rawContent)) {
            translatedRaw = rawContent
              .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
              .map((b) => b.text)
              .join('\n');
          } else translatedRaw = JSON.stringify(rawContent ?? {});
          const translatedClean = translatedRaw
            .replace(/```(?:json)?/gi, '')
            .trim();
          const start = translatedClean.indexOf('{');
          const end = translatedClean.lastIndexOf('}');
          const translatedObj = JSON.parse(start >= 0 && end > start ? translatedClean.slice(start, end + 1) : translatedClean);
          const translatedFlat = flatten(translatedObj);
          for (const [key] of nonEmpty) {
            const translated = translatedFlat.get(key);
            if (typeof translated === 'string') {
              setDeep(targetData, key, translated);
              updatedCount++;
            } else {
              console.warn(` ⚠️ [${key}] la traducción no devolvió string; se conserva la anterior.`);
            }
          }
          // Vacíos copiados tal cual
          for (const [key, v] of batch) if (v === '') setDeep(targetData, key, v);
          success = true;
          console.log(` ✅ Sección [${section}] → ${nonEmpty.length} claves traducidas a ${lang}.`);
          await sleep(800);
        } catch (error) {
          if (error.status === 429 || error.message.includes('429')) {
            retries++;
            console.warn(` ⚠️ Saturación de API (429) en sección [${section}]. Reintentando en ${retries * 2} segundos... (Intento ${retries}/${maxRetries})`);
            await sleep(retries * 2000);
          } else {
            console.error(` ❌ Error en sección [${section}]:`, error.message);
            break; // Si es otro error distinto a 429, cancela el intento para esta sección
          }
        }
      }
    }

    if (updatedCount > 0) {
      writeJson(targetFilePath, targetData);
      console.log(`💾 Archivo ${lang}.json guardado con ${updatedCount} traducciones.`);
    } else {
      console.log(`✨ El idioma ${lang} ya está sincronizado con ${baseLang}.`);
    }
  }

  // Guarda los hashes del origen para la siguiente ejecución (re-traducción selectiva)
  writeJson(hashesPath, newHashes);
  console.log(`🔐 Hashes guardados en scripts/.i18n-hashes.json (${Object.keys(newHashes).length} claves).`);

  console.log('\n🎉 ¡Proceso finalizado con éxito!');
};

// setDeep: asigna "a.b.c" → valor en un objeto anidado
const setDeep = (obj, key, value) => {
  const parts = key.split('.');
  let node = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!node[parts[i]] || typeof node[parts[i]] !== 'object') node[parts[i]] = {};
    node = node[parts[i]];
  }
  node[parts[parts.length - 1]] = value;
};

autoTranslate();
