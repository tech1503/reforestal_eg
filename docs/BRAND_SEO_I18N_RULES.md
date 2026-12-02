# Reforestal eG — Reglas obligatorias de lenguaje, marca y SEO (BRAND_SEO_I18N_RULES)

Versión R3-B. Este documento es la fuente única de verdad para **todo texto visible** de la
plataforma (locales `de/es/en/fr`) y para **todos los metadatos SEO** (títulos, descripciones,
Open Graph, `llms.txt`, datos estructurados). Lo aplican `scripts/auto-translate.js` y
`tools/audit-i18n.mjs`.

## 0. Identidad y URLs intocables

- Marca: **Reforestal** (siempre con mayúscula inicial) y **terra utopia** (siempre en minúsculas).
- Dominio canónico: `APP_URL = 'https://www.reforest.al'`. Las rutas QR (`/$`, `/peter`, `/_`,
  `/streik`, `/pruef`, `/:code`) jamás se traducen ni se renombran.
- Códigos de idioma ISO 639-1 puros: `es`, `de`, `en`, `fr`. **Nunca** `es-419` ni variantes regionales.
- Trato cercano: `tú` en ES · `Du / Dein / Dir / Euch` (con mayúscula) en DE · `tu / ton` en FR.

## 1. PROHIBIDO en texto visible (de/es/en/fr)

1. Símbolo `§` y citas de leyes: `GenG`, `BGB`, `UWG`, `VermAnlG`, `EStG`, `KStG`, `SKR 04`,
   `GoBD`, `Abs.` (tampoco `Art.`/`apdo.` en textos de marketing; los documentos legales puros de
   términos/privacidad quedan fuera del ámbito de marketing).
2. Tecnicismos internos: `LIFO`, `FIFO`, `UNMATURED`, `STAGE_A`, `STAGE_B`, `Weg A`, `Weg B`,
   `Weg X`, `PARKED`, `Micro-P`, nombres de tablas/RPC (`p_lots`, `p_ledger_events`,
   `community_pool_ledger`, `welcome_sponsorship_pool`, `harvest_mature_dm2`, etc.).
3. Términos SEO prohibidos: `invertir`, `inversión`, `inversor`, `investieren`, `Investment`,
   `Geldanlage`, `Rendite`, `plantar árboles`, `plántulas`, `plantones`, `Bäume pflanzen`,
   `renaturalización`, `protección de la naturaleza`, `protección de la selva virgen`,
   `regenerar el bosque`, `moneda de impacto`, `comercio`/`bolsa`/`trading` para membresías,
   `donación`/`expropiación`/`impuesto` para la transferencia de tierra, `banco`/`banco central`,
   `hacer el bien`, lástima/culpa/miedo, clichés de ONG, y nombres de competidores
   (`ForestFinance`, `The Generation Forest`, `Miller Forest`, `Wir machen Wald`, `Slow Finance`,
   `un árbol a la vez`).

## 2. Solo con condición

- `explotar`: únicamente en contraposición — p. ej. «una Amazonía viva vale más que una explotada».
- `sostenible`: solo justificando por qué; nunca repetirlo como eslogan vacío.
- `salvar` / `ayudar`: preferir **fortalecer, acompañar, respaldar, trabajar junto a**.
- `donación`: solo desmontándola — p. ej. «no solo una donación».
- `árbol`: narrativo/ecológico, **nunca como unidad de medida** (la medida es `m²`).
- `rentabilidad`: solo la palabra, sin cifras ni promesas de rendimiento.

## 3. Vocabulario oficial

- `Aliado Guardián` / `socio cooperativo` (ES) — no «inversor», no «cliente de inversión».
- `participación cooperativa` — no «acción», no «producto financiero».
- `oportunidad` — en lugar de inversión.
- `m²` de ecosistema creado — símbolo obligatorio `m²`; nunca escribir «metro cuadrado» en UI.
- `Amazonía viva`, `chakra`, `Buen Vivir`, `sistemas agroforestales`, `transición al bien común`.
- **Puntos**: `Puntos` (ES), `Punkte` (DE), `Points` (EN/FR). **Nunca** `Credits`, `Coins`,
  `Tokens` ni «moneda de impacto». Símbolo en UI: `P`.
- 1 Punto = 1.000 Micro-P internos; 100 Puntos = 1,00 € (interno, nunca visible como conversión de inversión).

## 4. Reglas para metadatos SEO

- Títulos y descripciones: tono cercano y autoritativo, sin las palabras prohibidas de §1.
- `terra utopia` en minúsculas también en metadatos; `Reforestal` con mayúscula.
- Idiomas declarados solo `es|de|en|fr` (`hreflang` con códigos ISO 639-1).
- Jamás promesas de rendimiento ni cifras de rentabilidad en metadatos.

## 5. Pipeline i18n

- `src/locales/es.json` es la **única fuente de edición manual**. Las claves nuevas o modificadas
  se traducen a `de/en/fr` con `node scripts/auto-translate.js es` (lotes por sección JSON,
  hashes en `scripts/.i18n-hashes.json` para re-traducir solo lo cambiado).
- `npm run audit:i18n` bloquea la build si aparece en claves de usuario (no `admin.*`,
  `phase7.*`, `phase9.*`) de `de/es/en/fr.json`: `§`, `Abs.`, `GenG`, `BGB`, `EStG`, `KStG`,
  `UWG`, `VermAnlG`, `SKR 04`, `GoBD`, jerga interna (`LIFO`, `FIFO`, `UNMATURED`, `STAGE_A/B`,
  `Weg A/B/X`) o los términos SEO prohibidos de §1.3.
