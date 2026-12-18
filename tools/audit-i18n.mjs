#!/usr/bin/env node
/**
 * FASE 9 — Auditoría total de i18n (npm run audit:i18n).
 *
 * Comprueba, sobre src/locales/{de,es,en,fr}.json:
 *  1) Toda llamada t('clave literal') en src (js/jsx) existe en los
 *     4 idiomas y resuelve a STRING (nunca a un objeto → evita el bug
 *     "key ... returned an object").
 *  2) Las claves dinámicas t(`prefijo.${var}`) tienen un nodo objeto `prefijo`
 *     existente en los 4 idiomas.
 *  3) Los mapas locales tipo t(MAPA[var]) cuyas valores son literales
 *     (KIND_LABEL, CATEGORY_META, PILLARS.labelKey, translationKey, labelKey…)
 *     apuntan a claves string existentes en los 4 idiomas.
 *  4) Ningún valor de locale de USUARIO (fuera de phase7./admin./phase9.)
 *     contiene jerga interna (LIFO, FIFO, TOPF_A/B, SKR 04, 3510, 2900,
 *     SELF_REBATE, NETWORK_BOUNTY, RESERVED_QUARTERLY, SEEDLING_PROSPECT,
 *     VERIFIED_MEMBER_15GENG, Paten-Pool), ni citas legales/§ (docs/
 *     BRAND_SEO_I18N_RULES.md §1): §, Abs., GenG, BGB, EStG, KStG, UWG,
 *     VermAnlG, SKR 04, GoBD, ni estados internos (UNMATURED, STAGE_A/B,
 *     Weg A/B/X), ni los términos SEO prohibidos (invertir, inversión,
 *     inversor, investieren, Investment, Geldanlage, Rendite, plantar
 *     árboles, plántulas, plantones, Bäume pflanzen, renaturalización,
 *     protección de la naturaleza/selva virgen, regenerar el bosque,
 *     moneda de impacto, donación/expropiación para tierra, banco central,
 *     hacer el bien, ForestFinance, The Generation Forest, Miller Forest,
 *     Wir machen Wald, Slow Finance, un árbol a la vez) ni "startnext".
 *  5) "terra utopia" solo aparece en pageDe.* (página informativa Ecuador)
 *     y en la prompt de marca terms.contact.company.
 *
 * Las llamadas con { returnObjects: true } se excluyen de la regla 1
 * (usan el objeto a propósito, p. ej. genesisQuest.questions).
 *
 * Exit 0 = 0 issues fatales. Las advertencias de paridad de claves entre
 * idiomas se informan pero no rompen el gate (hay claves legacy solo-es
 * que ya no usa ningún componente).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LANGS = ['de', 'es', 'en', 'fr'];
const SRC_DIR = path.join(ROOT, 'src');
const LOCALES_DIR = path.join(SRC_DIR, 'locales');

const JARGON_RE = /\bLIFO\b|\bFIFO\b|\bTOPF_[AB]\b|\bTOPF\b|\bSKR\s?04\b|\b3510\b|\b2900\b|SELF_REBATE|NETWORK_BOUNTY|RESERVED_QUARTERLY|SEEDLING_PROSPECT|VERIFIED_MEMBER_15GENG|Paten-?Pool/i;
// R3-B — docs/BRAND_SEO_I18N_RULES.md §1: citas legales y estados internos prohibidos en claves de usuario
const LEGAL_RE = /§|\bAbs\.\s|\bGenG\b|\bBGB\b|\bEStG\b|\bKStG\b|\bUWG\b|\bVermAnlG\b|\bSKR\s?04\b|\bGoBD\b|\bUNMATURED\b|\bSTAGE_[AB]\b|\bWeg [ABX]\b/i;
// R3-B — términos SEO prohibidos en texto visible (de/es/en/fr)
const SEO_RE = /invertir|inversi|investieren|investment|geldanlage|rendite|plantar árboles|plántulas|plantones|bäume pflanzen|renaturalizaci|protecci[oó]n de la naturaleza|protecci[oó]n de la selva|selva virgen|regenerar el bosque|moneda de impacto|donaci[oó]n|expropiaci|banco central|hacer el bien|forestfinance|generation forest|miller forest|wir machen wald|slow finance|árbol a la vez/i;
const STARTNEXT_RE = /startnext/i;
const TERRA_RE = /terra utopia/i;
const ADMIN_NS_RE = /^(phase7|admin|phase9)\./;
// SYNC-4: la sección Land-Dollar de InfoSections (info.symbol_section.*) puede
// nombrar "Terra Utopia" (proyecto matriz) igual que pageDe.* y terms.contact.company.
// SYNC-5: ajustes manuales del usuario nombran "terra utopia e.V." en estas claves exactas.
const TERRA_ALLOW = (key) => key.startsWith('pageDe.') || key === 'terms.contact.company' || key.startsWith('info.symbol_section.') || key === 'conceptRoadmap.ea.n2.title' || key === 'ea2.airlock.website';
// SYNC-5: pageDe.* puede contener el literal EN "planting trees" (cierre de sección
// Land-Dollar); faq_pioneers.faq_q1 fue ajustado manualmente por el usuario.
const SEO_ALLOW = (key) => key.startsWith('pageDe.') || key === 'faq_pioneers.faq_q1';

function listFiles(dir, exts, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) listFiles(p, exts, out);
    else if (exts.includes(path.extname(e.name))) out.push(p);
  }
  return out;
}

function flatten(obj, prefix = '', out = new Map()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'object' && v !== null) flatten(v, key, out);
    else out.set(key, v);
  }
  return out;
}

function loadLocales() {
  const locales = {};
  for (const lang of LANGS) {
    const raw = JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, `${lang}.json`), 'utf8'));
    locales[lang] = { tree: raw, flat: flatten(raw) };
  }
  return locales;
}

const resolve = (tree, key) => key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), tree);
const isString = (v) => typeof v === 'string';

/** Extrae llamadas t(...) de un archivo fuente con regex tolerante. */
function extractTCalls(src) {
  const calls = [];
  // t('literal' ...) / t("literal" ...) / t(`tpl${x}` ...)
  const re = /\bt\(\s*(?:('|"|`)([\s\S]*?)\1)/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    const quote = m[1];
    const raw = m[2];
    const line = src.slice(0, m.index).split('\n').length;
    if (quote === '`') {
      const idx = raw.indexOf('${');
      calls.push({ kind: 'template', prefix: idx >= 0 ? raw.slice(0, idx) : raw, line, raw });
    } else {
      calls.push({ kind: 'literal', key: raw, line, raw });
    }
  }
  // ¿usa returnObjects? (busca en los siguientes 120 caracteres)
  for (const c of calls) {
    const after = src.slice(src.indexOf(c.raw) + c.raw.length, src.indexOf(c.raw) + c.raw.length + 160);
    c.returnObjects = /returnObjects\s*:\s*true/.test(after);
  }
  // t(IDENT[...]) con mapas const locales
  const mapRe = /\bt\(\s*([A-Z][A-Z0-9_]*)\s*\[/g;
  while ((m = mapRe.exec(src)) !== null) {
    const name = m[1];
    const line = src.slice(0, m.index).split('\n').length;
    // definición del mapa en el mismo archivo: const NAME = { ... }
    const defRe = new RegExp(`const\\s+${name}\\s*=\\s*\\{([\\s\\S]*?)\\};`);
    const def = defRe.exec(src);
    if (def) {
      const valRe = /:\s*'([^']+)'/g;
      let vm;
      const values = [];
      while ((vm = valRe.exec(def[1])) !== null) values.push(vm[1]);
      calls.push({ kind: 'map', name, values, line });
    }
  }
  // literales en propiedades labelKey / translationKey (cualquier archivo src)
  const propRe = /\b(?:labelKey|translationKey)\s*:\s*'([^']+)'/g;
  while ((m = propRe.exec(src)) !== null) {
    const line = src.slice(0, m.index).split('\n').length;
    calls.push({ kind: 'literal', key: m[1], line, prop: true });
  }
  return calls;
}

export function runI18nAudit(rootDir = ROOT) {
  const issues = [];
  const warnings = [];
  const locales = loadLocales();

  // ---- 4) y 5) valores de locale: purga y jerga -------------------------
  for (const lang of LANGS) {
    for (const [key, value] of locales[lang].flat) {
      if (typeof value !== 'string') continue;
      if (STARTNEXT_RE.test(value)) issues.push(`[${lang}] ${key}: contiene "startnext" → ${JSON.stringify(value.slice(0, 90))}`);
      if (TERRA_RE.test(value) && !TERRA_ALLOW(key)) issues.push(`[${lang}] ${key}: contiene "terra utopia" fuera de pageDe.* → ${JSON.stringify(value.slice(0, 90))}`);
      if (!ADMIN_NS_RE.test(key) && JARGON_RE.test(value)) issues.push(`[${lang}] ${key}: jerga interna visible → ${JSON.stringify(value.slice(0, 90))}`);
      if (!ADMIN_NS_RE.test(key) && LEGAL_RE.test(value)) issues.push(`[${lang}] ${key}: cita legal/§ o estado interno prohibido en texto de usuario (BRAND_SEO_I18N_RULES §1) → ${JSON.stringify(value.slice(0, 90))}`);
      if (!ADMIN_NS_RE.test(key) && !SEO_ALLOW(key) && SEO_RE.test(value)) issues.push(`[${lang}] ${key}: término SEO prohibido en texto de usuario (BRAND_SEO_I18N_RULES §1.3) → ${JSON.stringify(value.slice(0, 90))}`);
    }
  }

  // ---- paridad entre idiomas (solo advertencia) --------------------------
  const base = new Set(locales.de.flat.keys());
  for (const lang of ['es', 'en', 'fr']) {
    const keys = new Set(locales[lang].flat.keys());
    for (const k of keys) if (!base.has(k)) warnings.push(`paridad: ${k} solo existe en ${lang}`);
    for (const k of base) if (!keys.has(k)) warnings.push(`paridad: ${k} falta en ${lang}`);
  }

  // ---- 1) 2) 3) llamadas t(...) en src -----------------------------------
  const files = listFiles(SRC_DIR, ['.js', '.jsx', '.mjs']).filter((f) => !f.includes(`${path.sep}tests${path.sep}`));
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    const rel = path.relative(rootDir, file);
    for (const call of extractTCalls(src)) {
      if (call.kind === 'template') {
        const prefix = call.prefix;
        if (!prefix || !prefix.includes('.')) continue;
        const nodeKey = prefix.endsWith('.') ? prefix.slice(0, -1) : prefix;
        for (const lang of LANGS) {
          const node = resolve(locales[lang].tree, nodeKey);
          const hasNode = node !== undefined && typeof node === 'object' && node !== null;
          // también vale si existe alguna clave plana que empiece por el prefijo
          // (p. ej. claves con puntos en el nombre como "profiles.genesis", o sufijos numéricos faq_q1…)
          const hasFlat = [...locales[lang].flat.keys()].some((k) => k.startsWith(prefix));
          if (!hasNode && !hasFlat) issues.push(`${rel}:${call.line}: prefijo dinámico '${prefix}' no existe en ${lang}`);
          else if (node !== undefined && typeof node !== 'object') issues.push(`${rel}:${call.line}: prefijo dinámico '${prefix}' no es un objeto en ${lang}`);
        }
        continue;
      }
      if (call.kind === 'map') {
        for (const v of call.values) {
          for (const lang of LANGS) {
            const node = resolve(locales[lang].tree, v);
            if (node === undefined) issues.push(`${rel}:${call.line}: ${call.name} → '${v}' no existe en ${lang}`);
            else if (!isString(node)) issues.push(`${rel}:${call.line}: ${call.name} → '${v}' es un OBJETO en ${lang} (returned an object)`);
          }
        }
        continue;
      }
      // literal
      if (call.returnObjects) continue; // uso intencional de objeto
      for (const lang of LANGS) {
        const node = resolve(locales[lang].tree, call.key);
        if (node === undefined) issues.push(`${rel}:${call.line}: t('${call.key}') no existe en ${lang}`);
        else if (!isString(node)) issues.push(`${rel}:${call.line}: t('${call.key}') resuelve a OBJETO en ${lang} → "returned an object"`);
      }
    }
  }

  return { issues, warnings, langs: LANGS };
}

// ---- CLI ----------------------------------------------------------------
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { issues, warnings } = runI18nAudit();
  for (const w of warnings) console.log(`WARN  ${w}`);
  if (issues.length === 0) {
    console.log(`audit:i18n OK — 0 claves rotas, 0 nodos objeto en t(), 0 startnext/jerga/legal/SEO-prohibido en valores de locale de usuario (${warnings.length} avisos de paridad legacy).`);
    process.exit(0);
  } else {
    console.error(`audit:i18n FALLÓ — ${issues.length} issue(s):`);
    for (const i of issues) console.error(`  ✗ ${i}`);
    process.exit(1);
  }
}
