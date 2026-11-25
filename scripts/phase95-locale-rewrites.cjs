#!/usr/bin/env node
/**
 * FASE 9.5 — Reescritura de locales:
 *  1) Parametriza las claves existentes que tenían cifras hardcodeadas
 *     (100 P = 1 dm², 10.000 P = 1 m², 90 días, 255 €, 50 %, 60 s, 30 d…)
 *     para que reciban los valores VIVOS desde useSystemConfig().
 *  2) Añade el namespace phase9.cfg (paneles admin de gobierno) y las pestañas
 *     phase9.tabs.{rules,xplevels,plans,campaigns} en de/es/en/fr.
 *
 * Uso: node scripts/phase95-locale-rewrites.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const LANGS = ['de', 'es', 'en', 'fr'];

const P_UNIT = '(P|Punkte|Points|Puntos|points|punkte)';

// key path -> [regex, replacement]
const REWRITES = {
  'goldenHour.explain1_body': [[/\b1\s*dm²/g, '{{reservedDm2}} dm²']],
  'goldenHour.explain2_body': [
    [new RegExp(`(\\d[\\d.,]*)\\s*${P_UNIT}\\s*=\\s*1\\s*dm²`, 'g'), '{{pointsPerDm2}} $2 = 1 dm²'],
    [new RegExp(`(\\d[\\d.,]*)\\s*${P_UNIT}\\s*=\\s*(\\d[\\d.,]*)\\s*dm²`, 'g'), '{{pointsPerM2}} $2 = {{dm2PerM2}} dm²'],
  ],
  'goldenHour.explain4_body': [[/\b90\b/g, '{{maturityDays}}']],
  'phase6.subs.model_desc': [[/50\s*%/g, '{{keepPct}}%']],
  'phase6.subs.brake_keep_half': [[/50\s*%/g, '{{keepPct}}%']],
  'phase6.subs.brake_recycled': [[/50\s*%/g, '{{keepPct}}%']],
  'phase6.subs.brake_keep_all': [[/\b90\b/g, '{{maturityDays}}']],
  'phase6.wallet.panel_immature': [[/\b90\b/g, '{{maturityDays}}']],
  'phase6.wallet.panel_mature': [[/\b90\b/g, '{{maturityDays}}']],
  'phase6.wallet.mature_hint': [[/\b90\b/g, '{{maturityDays}}']],
  'phase6.wallet.mature_hint_pioneer': [[/\b90\b/g, '{{maturityDays}}']],
  'phase6.wallet.lifo_tooltip_body': [[/\b90\b/g, '{{maturityDays}}']],
  'phase6.wallet.lifo_note': [[/1\s*[–-]\s*89/g, '1–{{maturityLastDay}}']],
  'phase6.wallet.harvest_amount': [[new RegExp(`=\\s*\\d[\\d.,]*\\s*${P_UNIT}`, 'g'), `= {{pointsPerDm2}} $1`]],
  'phase6.wallet.harvest_desc': [[new RegExp(`(\\d[\\d.,]*)\\s*${P_UNIT}\\s*(por|=)`, 'g'), '{{pointsPerDm2}} $2$3']],
  'phase6.wallet.soil_geng': [[new RegExp(`(\\d[\\d.,]*)\\s*${P_UNIT}\\s*=\\s*1\\s*dm²`, 'g'), '{{pointsPerDm2}} $2 = 1 dm²']],
  'phase6.wallet.soil_reserved_hint': [[/(\d[\d.,]*)\s*dm²\s*=\s*1\s*m²/g, '{{dm2PerM2}} dm² = 1 m²']],
  'phase6.wallet.tax_shield_hint': [[/255[.,]00/g, '{{yearCapEur}}']],
  'phase6.serendipity.reason.boden': [[/(\d+)\s*dm²/gi, '{{n}} dm²']],
  'phase6.serendipity.reason.cap': [[/(\d+)(\s*(boletos|billetes|Tickets|lots))/gi, '{{cap}}$2']],
  'phase6.myzel.unlock_toast_desc': [[/1[.,]5\s*×/g, '{{mult}}×'], [/5\s*×/g, '{{capMult}}×']],
  'phase6.myzel.guarantee_progress': [[/1[.,]5\s*×/g, '{{mult}}×']],
  'phase6.myzel.cap_note': [[/5\s*×/g, '{{mult}}×']],
  'phase6.myzel.unlock_cta': [[/\b30\s*d\b/gi, '{{days}} d']],
  'phase5.skilltree.subtitle': [[/3[.,]?300/g, '{{maxXp}}']],
  'phygital.ana.initiated': [[/\b60\b/g, '{{windowS}}']],
  'phygital.ana.subtitle': [[/\b60\b/g, '{{windowS}}']],
  'phygital.ana.initiate': [[/\b60\b/g, '{{windowS}}']],
  'phygital.ana.challenge_needed_desc': [[/\b60\b/g, '{{windowS}}']],
  'phygital.ana.cooldown': [[/\b30\b/g, '{{days}}']],
  'phygital.ana.cooldown_note': [[/\b30\b/g, '{{days}}']],
};

const CFG = {
  de: {
    rules_title: 'Systemregeln (Tokenomics · Recht · Netz)',
    rules_sub: 'Single Source of Truth in Supabase: jede Änderung wird protokolliert und live in der ganzen App verteilt.',
    xp_title: 'XP-Level & Aufstiegsboni (1–10)',
    xp_sub: 'Schwellen aus xp_level_thresholds: hier editierbar und live an den Skill-Tree der ganzen App verteilt.',
    plans_title: 'Genossenschaftliche Abo-Pläne',
    plans_sub: 'Offizieller Katalog in subscription_plans: Karten und m²/€-Rechner werden live daraus gerendert.',
    campaigns_title: 'QR-Kampagnen (rfr.st/[slug])',
    campaigns_sub: 'Kampagnen aus campaigns_and_events: Titel, Untertitel, Hero, Standard-Pate und manuelles Paten-Feld.',
    cat_economy: 'Ökonomie', cat_day1: 'Tag 1', cat_myzel: 'Myzel-Netz', cat_anastomose: 'Anastomose',
    cat_lifo_legal: 'Recht/Steuer (LIFO)', cat_sybil_entropy: 'Sybil & Entropie',
    numeric_value: 'Numerischer Wert', json_value: 'JSON-Wert (optional)',
    audit_title: 'Admin-Änderungsprotokoll (GenG-Audit)', audit_empty: 'Noch keine Änderungen protokolliert.',
    level: 'Level', xp_required: 'Erforderliche XP (kumuliert)', bonus: 'Punkte-Bonus beim Aufstieg',
    actions: 'Aktionen', display_name: 'Name', price: 'Preis €/Monat', m2: 'Direkte m²/Monat',
    grades: 'Offene Grade (1-4)', ld: 'Enthaltene Land-Dollar', cadence: 'LD-Rhythmus', active: 'Aktiv',
    cadence_inicial: 'Start', cadence_trimestre: 'Quartalsweise', cadence_mes: 'Monatlich',
    slug: 'Slug (rfr.st/[slug])', headline: 'Titel', subline: 'Untertitel', hero_url: 'Hero-Bild (URL)',
    sponsor_email: 'Standard-Pate (E-Mail)', manual_sponsor: 'Manuelles Paten-Feld', state: 'Status',
  },
  es: {
    rules_title: 'Reglas del sistema (tokenomics · legal · red)',
    rules_sub: 'Single Source of Truth en Supabase: cada cambio se audita y se propaga en tiempo real a toda la app.',
    xp_title: 'Niveles XP y bonos de subida (1–10)',
    xp_sub: 'Umbrales de xp_level_thresholds: editables aquí y propagados en tiempo real al Skill-Tree de toda la app.',
    plans_title: 'Planes de suscripción cooperativos',
    plans_sub: 'Catálogo oficial en subscription_plans: la app renderiza las tarjetas y la calculadora m²/€ desde aquí, en tiempo real.',
    campaigns_title: 'Campañas QR (rfr.st/[slug])',
    campaigns_sub: 'Campañas de campaigns_and_events: titular, subtítulo, hero, patrocinador por defecto y campo manual de padrino.',
    cat_economy: 'Economía', cat_day1: 'Día 1', cat_myzel: 'Red Myzel', cat_anastomose: 'Anastomose',
    cat_lifo_legal: 'Legal/Fiscal (LIFO)', cat_sybil_entropy: 'Sybil y Entropía',
    numeric_value: 'Valor numérico', json_value: 'Valor JSON (opcional)',
    audit_title: 'Log de cambios admin (auditoría GenG)', audit_empty: 'Aún no hay cambios registrados.',
    level: 'Nivel', xp_required: 'XP acumulada requerida', bonus: 'Bono de puntos al subir',
    actions: 'Acciones', display_name: 'Nombre', price: 'Precio €/mes', m2: 'm² directos/mes',
    grades: 'Grados abiertos (1-4)', ld: 'Land-Dollars incluidos', cadence: 'Cadencia LD', active: 'Activo',
    cadence_inicial: 'Inicial', cadence_trimestre: 'Trimestral', cadence_mes: 'Mensual',
    slug: 'Slug (rfr.st/[slug])', headline: 'Titular', subline: 'Subtítulo', hero_url: 'Imagen hero (URL)',
    sponsor_email: 'Padrino por defecto (email)', manual_sponsor: 'Campo manual de padrino', state: 'Estado',
  },
  en: {
    rules_title: 'System rules (tokenomics · legal · network)',
    rules_sub: 'Single Source of Truth in Supabase: every change is audited and propagated live across the app.',
    xp_title: 'XP levels & level-up bonuses (1–10)',
    xp_sub: 'Thresholds from xp_level_thresholds: editable here and propagated live to the whole app skill tree.',
    plans_title: 'Cooperative subscription plans',
    plans_sub: 'Official catalog in subscription_plans: cards and the m²/€ calculator render live from here.',
    campaigns_title: 'QR campaigns (rfr.st/[slug])',
    campaigns_sub: 'campaigns_and_events: headline, subline, hero, default sponsor and manual sponsor field.',
    cat_economy: 'Economy', cat_day1: 'Day 1', cat_myzel: 'Myzel network', cat_anastomose: 'Anastomosis',
    cat_lifo_legal: 'Legal/Tax (LIFO)', cat_sybil_entropy: 'Sybil & entropy',
    numeric_value: 'Numeric value', json_value: 'JSON value (optional)',
    audit_title: 'Admin change log (GenG audit)', audit_empty: 'No changes recorded yet.',
    level: 'Level', xp_required: 'Cumulative XP required', bonus: 'Points bonus on level-up',
    actions: 'Actions', display_name: 'Name', price: 'Price €/month', m2: 'Direct m²/month',
    grades: 'Open grades (1-4)', ld: 'Included Land-Dollars', cadence: 'LD cadence', active: 'Active',
    cadence_inicial: 'Initial', cadence_trimestre: 'Quarterly', cadence_mes: 'Monthly',
    slug: 'Slug (rfr.st/[slug])', headline: 'Headline', subline: 'Subline', hero_url: 'Hero image (URL)',
    sponsor_email: 'Default sponsor (email)', manual_sponsor: 'Manual sponsor field', state: 'State',
  },
  fr: {
    rules_title: 'Règles système (tokenomie · légal · réseau)',
    rules_sub: 'Source unique de vérité dans Supabase : chaque changement est audité et propagé en direct dans toute l’app.',
    xp_title: 'Niveaux XP & bonus de montée (1–10)',
    xp_sub: 'Seuils de xp_level_thresholds : éditables ici et propagés en direct à l’arbre de compétences.',
    plans_title: 'Plans d’abonnement coopératifs',
    plans_sub: 'Catalogue officiel dans subscription_plans : cartes et calculateur m²/€ rendus en direct depuis ici.',
    campaigns_title: 'Campagnes QR (rfr.st/[slug])',
    campaigns_sub: 'campaigns_and_events : titre, sous-titre, hero, parrain par défaut et champ parrain manuel.',
    cat_economy: 'Économie', cat_day1: 'Jour 1', cat_myzel: 'Réseau Myzel', cat_anastomose: 'Anastomose',
    cat_lifo_legal: 'Légal/Fiscal (LIFO)', cat_sybil_entropy: 'Sybil et entropie',
    numeric_value: 'Valeur numérique', json_value: 'Valeur JSON (optionnel)',
    audit_title: 'Journal des changements admin (audit GenG)', audit_empty: 'Aucun changement enregistré pour le moment.',
    level: 'Niveau', xp_required: 'XP cumulé requis', bonus: 'Bonus de points à la montée',
    actions: 'Actions', display_name: 'Nom', price: 'Prix €/mois', m2: 'm² directs/mois',
    grades: 'Grades ouverts (1-4)', ld: 'Land-Dollars inclus', cadence: 'Cadence LD', active: 'Actif',
    cadence_inicial: 'Initial', cadence_trimestre: 'Trimestriel', cadence_mes: 'Mensuel',
    slug: 'Slug (rfr.st/[slug])', headline: 'Titre', subline: 'Sous-titre', hero_url: 'Image hero (URL)',
    sponsor_email: 'Parrain par défaut (email)', manual_sponsor: 'Champ parrain manuel', state: 'État',
  },
};

const TABS = {
  de: { rules: 'Systemregeln', xplevels: 'XP-Level', plans: 'Pläne', campaigns: 'QR-Kampagnen' },
  es: { rules: 'Reglas del sistema', xplevels: 'Niveles XP', plans: 'Planes', campaigns: 'Campañas QR' },
  en: { rules: 'System rules', xplevels: 'XP levels', plans: 'Plans', campaigns: 'QR campaigns' },
  fr: { rules: 'Règles système', xplevels: 'Niveaux XP', plans: 'Plans', campaigns: 'Campagnes QR' },
};

const get = (obj, pathStr) => pathStr.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
const set = (obj, pathStr, value) => {
  const keys = pathStr.split('.');
  let o = obj;
  for (let i = 0; i < keys.length - 1; i++) { if (typeof o[keys[i]] !== 'object' || o[keys[i]] === null) o[keys[i]] = {}; o = o[keys[i]]; }
  o[keys[keys.length - 1]] = value;
};

let changed = 0;
for (const lang of LANGS) {
  const file = path.join(ROOT, 'src', 'locales', `${lang}.json`);
  const raw = fs.readFileSync(file, 'utf8');
  const json = JSON.parse(raw);
  for (const [keyPath, rules] of Object.entries(REWRITES)) {
    const cur = get(json, keyPath);
    if (typeof cur !== 'string') { console.warn(`[${lang}] ${keyPath}: no es string o no existe`); continue; }
    let next = cur;
    for (const [re, rep] of rules) next = next.replace(re, rep);
    if (next !== cur) { set(json, keyPath, next); changed++; }
  }
  json.phase9 = json.phase9 || {};
  json.phase9.cfg = { ...(json.phase9.cfg || {}), ...CFG[lang] };
  json.phase9.tabs = { ...(json.phase9.tabs || {}), ...TABS[lang] };
  // conserva el formato existente (2 espacios, newline final)
  const out = JSON.stringify(json, null, 2) + '\n';
  fs.writeFileSync(file, out);
  console.log(`[${lang}] locale actualizado`);
}
console.log(`phase95-locale-rewrites: ${changed} claves parametrizadas, phase9.cfg + phase9.tabs añadidos en ${LANGS.length} idiomas`);
