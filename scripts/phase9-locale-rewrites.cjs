#!/usr/bin/env node
/**
 * FASE 9 — Reescritura de locales (de/es/en/fr):
 *  1) Purga total de "startnext" en valores (interfaz, formularios, admin, legal).
 *  2) Aislamiento de "terra utopia": solo se mantiene en pageDe.* (página
 *     informativa Ecuador) y en la prompt de marca terms.contact.company.
 *     Se eliminan las claves de reclamo del onboarding (goldenHour.pioneer_*)
 *     y se neutralizan las pestañas admin de reclamos antiguos.
 *  3) Lenguaje claro: fuera de phase7 / admin / phase9 se sustituye la jerga interna
 *     (LIFO, FIFO, Topf A/B, SKR 04, 3510, SELF_REBATE, NETWORK_BOUNTY,
 *     RESERVED_QUARTERLY, SEEDLING_PROSPECT, VERIFIED_MEMBER_15GENG, Paten-Pool).
 *  4) Nuevas claves Fase 9: navigation.trueque (Mercado Comunitario),
 *     phase6.trueque.kind_label, sectionIntro.*, goldenHour.explain*,
 *     phase7.tabs.{governance,trueque}, phase9.* (panel admin).
 */
const fs = require('fs');
const path = require('path');

const LANGS = ['de', 'es', 'en', 'fr'];
const LOCALES_DIR = path.join(__dirname, '..', 'src', 'locales');

// Reglas ordenadas [regex, reemplazo] aplicadas a TODOS los valores (purga startnext)
const SN_RULES = {
  es: [
    [/en Startnext/g, 'en nuestra campaña de crowdfunding'],
    [/de Startnext/g, 'de nuestra campaña de crowdfunding'],
    [/Startnext/g, 'nuestra campaña de crowdfunding'],
    [/startnext/g, 'nuestra campaña de crowdfunding'],
  ],
  de: [
    [/Startnext-Gründungsphase/g, 'Gründungsphase'],
    [/Startnext-Vorteile/g, 'Mitglieder-Vorteile'],
    [/Startnext Explorer Stufen/g, 'Explorer-Stufen'],
    [/Startnext-Beitrag/g, 'Verifizierter Beitrag'],
    [/bei Startnext/g, 'bei unserer Crowdfunding-Kampagne'],
    [/auf Startnext/g, 'über unsere Crowdfunding-Kampagne'],
    [/Startnext/g, 'unserer Crowdfunding-Kampagne'],
    [/startnext/g, 'unserer Crowdfunding-Kampagne'],
  ],
  en: [
    [/on Startnext/g, 'in our crowdfunding campaign'],
    [/from Startnext/g, 'from our crowdfunding campaign'],
    [/via Startnext/g, 'via our crowdfunding campaign'],
    [/Startnext/g, 'our crowdfunding campaign'],
    [/startnext/g, 'our crowdfunding campaign'],
  ],
  fr: [
    [/sur Startnext/g, 'via notre campagne de financement participatif'],
    [/de Startnext/g, 'de notre campagne de financement participatif'],
    [/Startnext/g, 'notre campagne de financement participatif'],
    [/startnext/g, 'notre campagne de financement participatif'],
  ],
};

// Jerga interna → lenguaje claro (SOLO fuera de phase7.* y admin.*)
const JARGON_RULES = {
  es: [
    [/Stop-Loss FIFO/g, 'Stop-Loss en cascada'],
    [/FIFO-Stop-Loss/g, 'Stop-Loss en cascada'],
    [/puntos LIFO/g, 'puntos en maduración'],
    [/en maduración LIFO/g, 'en maduración (90 días)'],
    [/del LIFO/g, 'de la energía en maduración'],
    [/vía LIFO/g, 'vía energía en maduración'],
    [/· LIFO/g, '· en maduración'],
    [/\(LIFO\)/g, '(en maduración)'],
    [/LIFO/g, 'en maduración'],
    [/FIFO/g, 'en cascada'],
    [/al Topf B/g, 'al fondo comunitario'],
    [/en Topf B/g, 'en el fondo comunitario'],
    [/Topf B/g, 'fondo comunitario'],
    [/Topf A/g, 'fondo de reserva'],
    [/SKR 04 3510 → 2900/g, 'reserva trimestral → capital social'],
    [/SKR 04 · 3510/g, 'reserva trimestral'],
    [/SKR 04/g, 'cuenta interna'],
    [/\b3510\b/g, 'reserva trimestral'],
    [/\b2900\b/g, 'capital social'],
    [/RESERVED_QUARTERLY/g, 'participaciones reservadas para inscripción trimestral'],
    [/SELF_REBATE/g, 'reembolso personal'],
    [/NETWORK_BOUNTY/g, 'bono de red'],
    [/SEEDLING_PROSPECT/g, 'Semilla en crecimiento'],
    [/VERIFIED_MEMBER_15GENG/g, 'Socio verificado de la cooperativa'],
    [/Paten-?Pool/gi, 'Fondo Comunitario de Bienvenida'],
  ],
  de: [
    [/LIFO-Reifung/g, 'Reifung'],
    [/LIFO-Punkte/g, 'Reife-Punkte'],
    [/vom LIFO/g, 'von der Reife'],
    [/per LIFO/g, 'per Reife'],
    [/· LIFO/g, '· Reife'],
    [/\(LIFO\)/g, '(Reife)'],
    [/LIFO/g, 'Reife'],
    [/Stop-Loss FIFO/g, 'Stop-Loss per Kaskade'],
    [/FIFO-Stop-Loss/g, 'Stop-Loss per Kaskade'],
    [/FIFO/g, 'per Kaskade'],
    [/an Topf B/g, 'in den Gemeinschaftsfonds'],
    [/in Topf B/g, 'in den Gemeinschaftsfonds'],
    [/Topf B/g, 'Gemeinschaftsfonds'],
    [/Topf A/g, 'Reservefonds'],
    [/SKR 04 3510 → 2900/g, 'Quartalsreserve → Geschäftskapital'],
    [/SKR 04 · 3510/g, 'Quartalsreserve'],
    [/SKR 04/g, 'internes Konto'],
    [/\b3510\b/g, 'Quartalsreserve'],
    [/\b2900\b/g, 'Geschäftskapital'],
    [/RESERVED_QUARTERLY/g, 'für die vierteljährliche Eintragung reservierte Anteile'],
    [/SELF_REBATE/g, 'Eigenvergütung'],
    [/NETWORK_BOUNTY/g, 'Netzwerk-Bonus'],
    [/SEEDLING_PROSPECT/g, 'Samen im Wachstum'],
    [/VERIFIED_MEMBER_15GENG/g, 'Verifiziertes Genossenschaftsmitglied'],
    [/Paten-?Pool/gi, 'Gemeinschaftlicher Willkommensfonds'],
  ],
  en: [
    [/LIFO ripening/g, 'ripening'],
    [/LIFO points/g, 'ripening points'],
    [/from LIFO/g, 'from ripening energy'],
    [/via LIFO/g, 'via ripening energy'],
    [/· LIFO/g, '· ripening'],
    [/\(LIFO\)/g, '(ripening)'],
    [/LIFO/g, 'ripening'],
    [/Stop-Loss FIFO/g, 'cascade stop-loss'],
    [/FIFO-Stop-Loss/g, 'cascade stop-loss'],
    [/FIFO/g, 'cascade'],
    [/Topf B/g, 'community fund'],
    [/Topf A/g, 'reserve fund'],
    [/SKR 04 3510 → 2900/g, 'quarterly reserve → share capital'],
    [/SKR 04 · 3510/g, 'quarterly reserve'],
    [/SKR 04/g, 'internal account'],
    [/\b3510\b/g, 'quarterly reserve'],
    [/\b2900\b/g, 'share capital'],
    [/RESERVED_QUARTERLY/g, 'shares reserved for quarterly registration'],
    [/SELF_REBATE/g, 'personal rebate'],
    [/NETWORK_BOUNTY/g, 'network bonus'],
    [/SEEDLING_PROSPECT/g, 'Seedling in growth'],
    [/VERIFIED_MEMBER_15GENG/g, 'Verified cooperative member'],
    [/Paten-?Pool/gi, 'Community Welcome Fund'],
  ],
  fr: [
    [/en maturation LIFO/g, 'en maturation (90 jours)'],
    [/points LIFO/g, 'points en maturation'],
    [/du LIFO/g, "de l'énergie en maturation"],
    [/via LIFO/g, 'via énergie en maturation'],
    [/· LIFO/g, '· maturation'],
    [/\(LIFO\)/g, '(maturation)'],
    [/LIFO/g, 'maturation'],
    [/FIFO/g, 'en cascade'],
    [/Topf B/g, 'fonds communautaire'],
    [/Topf A/g, 'fonds de réserve'],
    [/SKR 04 3510 → 2900/g, 'réserve trimestrielle → capital social'],
    [/SKR 04 · 3510/g, 'réserve trimestrielle'],
    [/SKR 04/g, 'compte interne'],
    [/\b3510\b/g, 'réserve trimestrielle'],
    [/\b2900\b/g, 'capital social'],
    [/RESERVED_QUARTERLY/g, "parts réservées à l'inscription trimestrielle"],
    [/SELF_REBATE/g, 'remboursement personnel'],
    [/NETWORK_BOUNTY/g, 'prime de réseau'],
    [/SEEDLING_PROSPECT/g, 'Graine en croissance'],
    [/VERIFIED_MEMBER_15GENG/g, 'Membre vérifié de la coopérative'],
    [/Paten-?Pool/gi, 'Fonds communautaire de bienvenue'],
  ],
};

// Valores curados (sobrescriben tras las reglas)
const OVERRIDES = {
  'admin.financials.tabs.contributions': { de: 'Beiträge', es: 'Aportaciones', en: 'Contributions', fr: 'Contributions' },
  'home.widget.badge': { de: 'Crowdfunding', es: 'Crowdfunding', en: 'Crowdfunding', fr: 'Financement participatif' },
  'dashboard.benefits.title': { de: 'Deine Vorteile als Mitglied', es: 'Tus ventajas como socio', en: 'Your member benefits', fr: 'Tes avantages membre' },
  'dashboard.benefits.locked_title': { de: 'Mitglieder-Vorteile', es: 'Ventajas de socio', en: 'Member benefits', fr: 'Avantages membre' },
  'dashboard.explorer.title': { de: 'Explorer-Stufen', es: 'Niveles Explorer', en: 'Explorer Tiers', fr: 'Niveaux Explorateur' },
  'dashboard.pioneer_status.verified_msg': { de: 'Verifizierter Beitrag. Regeneration eingeleitet.', es: 'Aportación verificada. Regeneración iniciada.', en: 'Contribution verified. Regeneration initiated.', fr: 'Contribution vérifiée. Régénération lancée.' },
  'phase7.tabs.pioneers': { de: 'Gründungspioniere', es: 'Pioneros fundadores', en: 'Founding pioneers', fr: 'Pionniers fondateurs' },
  'phase7.pioneers.title': { de: 'Vererbte Pionier-Ansprüche', es: 'Reclamos heredados de pioneros', en: 'Legacy pioneer claims', fr: 'Réclamations de pionniers' },
  'navigation.trueque': { de: 'Gemeinschaftsmarkt', es: 'Mercado Comunitario', en: 'Community Market', fr: 'Marché communautaire' },
  'phase6.trueque.title': {
    de: 'Gemeinschaftsmarkt — amazonische Chakras, physische Land-Dollar und Gemeinschaftsfonds',
    es: 'Mercado Comunitario — chakras amazónicas, Land-Dollars físicos y Fondo Comunitario',
    en: 'Community Market — Amazon chakras, physical Land-Dollars and Community Fund',
    fr: 'Marché communautaire — chakras amazoniens, Land-Dollars physiques et Fonds communautaire',
  },
  'phase6.trueque.badge': { de: 'Markplatz · Mercado comunitario', es: 'Mercado Comunitario', en: 'Community Market', fr: 'Marché communautaire' },
  'goldenHour.cta_root': { de: 'Mein Impact-Profil entdecken', es: 'Descubrir mi perfil de impacto', en: 'Discover my impact profile', fr: 'Découvrir mon profil d’impact' },
};

// Claves eliminadas (reclamo de donaciones terra utopia / crowdfunding en onboarding)
const DELETES = [
  'goldenHour.pioneer_toggle',
  'goldenHour.pioneer_email',
  'goldenHour.pioneer_amount',
  'goldenHour.pioneer_date',
  'goldenHour.pioneer_proof',
];

const getPath = (obj, keyPath) => keyPath.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
const setPath = (obj, keyPath, value) => {
  const parts = keyPath.split('.');
  let o = obj;
  for (let i = 0; i < parts.length - 1; i++) { if (typeof o[parts[i]] !== 'object' || o[parts[i]] === null) o[parts[i]] = {}; o = o[parts[i]]; }
  o[parts[parts.length - 1]] = value;
};
const deletePath = (obj, keyPath) => {
  const parts = keyPath.split('.');
  let o = obj;
  for (let i = 0; i < parts.length - 1; i++) { o = o?.[parts[i]]; if (o == null) return; }
  delete o[parts[parts.length - 1]];
};
const deepMerge = (target, src) => {
  for (const k of Object.keys(src)) {
    if (typeof src[k] === 'object' && src[k] !== null && !Array.isArray(src[k]) && typeof target[k] === 'object' && target[k] !== null) {
      deepMerge(target[k], src[k]);
    } else {
      target[k] = src[k];
    }
  }
};

// ---------------------------------------------------------------- additions
const ADD = {
  es: {
    'phase6.trueque.kind_label': 'Tipo',
    'phase7.tabs.governance': 'Votaciones',
    'phase7.tabs.trueque': 'Mercado Comunitario',
    sectionIntro: {
      how: '¿Cómo funciona esta sección?',
      dashboard: { title: 'Tu panel principal', body: 'Aquí ves tu suelo consolidado (m²), tus Puntos en maduración y tu progreso en los tres pilares. Cada acción en la plataforma suma Puntos y XP.' },
      wallet: { title: 'Tu cartera', body: '1 Punto = 1 cm² de selva. 100 Puntos = 1 dm² (1 participación) y 10.000 Puntos = 1 m². Tus Puntos maduran 90 días y luego están listos para cosechar.' },
      myzel: { title: 'Tu red Myzel', body: 'Invita a tus contactos y expande tu red en 4 grados. Cada grado que se abre multiplica tu impacto y apoya a tu padrino en la red horizontal.' },
      quests: { title: 'Misiones', body: 'Completa misiones de las olas 1–4 para ganar Puntos y XP. Algunas requieren un aporte (Buy-In) en Puntos que vuelve al fondo comunitario.' },
      skilltree: { title: 'Árbol de habilidades', body: 'Gana XP en los pilares A (Medioambiente), D (Datos) y C (Comunidad) y desbloquea nuevas capacidades en tu árbol.' },
      field_pioneer: { title: 'Pionero de campo', body: 'Certifícate como Pionero de Campo (venta directa) para obtener el sello de cera y acceder a ediciones exclusivas del mercado comunitario.' },
      trueque: { title: 'Mercado Comunitario', body: 'Canjea tus Puntos por productos reales de las chakras amazónicas (cacao, vainilla), paquetes de Land-Dollars físicos o merch. Algunos artículos requieren verificación legal.' },
      subscription: { title: 'Suscripciones', body: 'Elige un plan mensual en € y recibe Land-Dollars cada período. Puedes cancelar con el freno de cancelación (el 50% vuelve al fondo comunitario).' },
      governance: { title: 'Gobernanza', body: 'Vota las propuestas de la cooperativa. Según tu nivel en el pilar D puedes votar y proponer decisiones colectivas.' },
      serendipity: { title: 'Serendipity', body: 'Sorteo mensual de la comunidad: compra boletos con Puntos (antes consolida tu suelo y verifica tu membresía) y participa en la lotería.' },
    },
    goldenHour: {
      cta_quest: 'Comenzar el Genesis Quest →',
      explain1_title: '¿Qué es un Land-Dollar?',
      explain1_body: 'Un regalo real: 1 dm² de bosque productivo en Ecuador, registrado a tu nombre y sin ningún compromiso. El billete físico (15 × 6,4 cm) es tu certificado tangible de ese decímetro cuadrado de selva viva.',
      explain2_title: 'La escala física, simple',
      explain2_body: '1 Punto = 1 cm² → 100 Puntos = 1 dm² (1 participación cooperativa) → 10.000 Puntos = 100 dm² = 1 m² de selva amazónica que crece contigo.',
      explain3_title: 'Cómo crece tu bosque',
      explain3_body: 'Tu aprendizaje y tu participación hacen crecer tu bosque y nutren a tus contactos en la red horizontal Myzel: lo que tú cultivas se multiplica en la comunidad.',
      explain4_title: 'Qué ganas al unirte',
      explain4_body: 'Puntos que maduran en 90 días, XP en tres pilares (Medioambiente, Datos y Comunidad) y el Corredor Pionero: hasta tu primer m² puedes cosechar de inmediato, sin esperar.',
      final_cta: 'Ir al Genesis Quest',
    },
  },
  de: {
    'phase6.trueque.kind_label': 'Art',
    'phase7.tabs.governance': 'Abstimmungen',
    'phase7.tabs.trueque': 'Gemeinschaftsmarkt',
    sectionIntro: {
      how: 'Wie funktioniert dieser Bereich?',
      dashboard: { title: 'Dein Hauptpanel', body: 'Hier siehst du deinen konsolidierten Boden (m²), deine Punkte in Reife und deinen Fortschritt in den drei Säulen. Jede Aktion in der Plattform bringt Punkte und XP.' },
      wallet: { title: 'Deine Wallet', body: '1 Punkt = 1 cm² Regenwald. 100 Punkte = 1 dm² (1 Genossenschaftsanteil) und 10.000 Punkte = 1 m². Deine Punkte reifen 90 Tage und sind dann erntebereit.' },
      myzel: { title: 'Dein Myzel-Netzwerk', body: 'Lade Kontakte ein und erweitere dein Netzwerk über 4 Grade. Jeder geöffnete Grad vervielfacht deine Wirkung und stärkt deinen Paten im horizontalen Netzwerk.' },
      quests: { title: 'Missionen', body: 'Schließe Missionen der Wellen 1–4 ab und verdiene Punkte und XP. Einige erfordern einen Buy-in in Punkten, der in den Gemeinschaftsfonds zurückfließt.' },
      skilltree: { title: 'Skill-Tree', body: 'Sammle XP in den Säulen A (Umwelt), D (Daten) und C (Community) und schalte neue Fähigkeiten in deinem Baum frei.' },
      field_pioneer: { title: 'Feld-Pionier', body: 'Zertifiziere dich als Feld-Pionier (D2D-Direktvertrieb), erhalte das Wachssiegel und Zugang zu exklusiven Editionen des Gemeinschaftsmarkts.' },
      trueque: { title: 'Gemeinschaftsmarkt', body: 'Tausche Punkte gegen echte Produkte der amazonischen Chakras (Kakao, Vanille), physische Land-Dollar-Pakete oder Merch. Manche Artikel erfordern eine rechtliche Verifizierung.' },
      subscription: { title: 'Abonnements', body: 'Wähle einen monatlichen Plan in € und erhalte Land-Dollars pro Periode. Kündigung über die Kündigungsbremse (50 % fließt in den Gemeinschaftsfonds).' },
      governance: { title: 'Governance', body: 'Stimme über Anträge der Genossenschaft ab. Je nach Stufe in Säule D kannst du abstimmen und eigene Anträge einbringen.' },
      serendipity: { title: 'Serendipity', body: 'Monatliche Verlosung der Community: Kaufe Lose mit Punkten (zuvor Boden konsolidieren und Mitgliedschaft verifizieren) und nimm teil.' },
    },
    goldenHour: {
      cta_quest: 'Zum Genesis Quest →',
      explain1_title: 'Was ist ein Land-Dollar?',
      explain1_body: 'Ein echtes Geschenk: 1 dm² produktiver Wald in Ecuador, auf deinen Namen registriert und ohne Verpflichtung. Der physische Schein (15 × 6,4 cm) ist dein greifbarer Nachweis dieses Quadratdezimeters lebendigen Regenwalds.',
      explain2_title: 'Die physische Skala, einfach',
      explain2_body: '1 Punkt = 1 cm² → 100 Punkte = 1 dm² (1 Genossenschaftsanteil) → 10.000 Punkte = 100 dm² = 1 m² amazonischer Regenwald, der mit dir wächst.',
      explain3_title: 'So wächst dein Wald',
      explain3_body: 'Dein Lernen und deine Teilnahme lassen deinen Wald wachsen und nähren deine Kontakte im horizontalen Myzel-Netzwerk: Was du kultivierst, vervielfacht sich in der Community.',
      explain4_title: 'Was du gewinnst',
      explain4_body: 'Punkte, die 90 Tage reifen, XP in drei Säulen (Umwelt, Daten, Community) und den Pionier-Korridor: bis zu deinem ersten m² kannst du sofort ernten, ohne zu warten.',
      final_cta: 'Zum Genesis Quest',
    },
  },
  en: {
    'phase6.trueque.kind_label': 'Type',
    'phase7.tabs.governance': 'Voting',
    'phase7.tabs.trueque': 'Community Market',
    sectionIntro: {
      how: 'How does this section work?',
      dashboard: { title: 'Your main panel', body: 'Here you see your consolidated soil (m²), your ripening Points and your progress across the three pillars. Every action on the platform earns Points and XP.' },
      wallet: { title: 'Your wallet', body: '1 Point = 1 cm² of rainforest. 100 Points = 1 dm² (1 cooperative share) and 10,000 Points = 1 m². Your Points ripen for 90 days and are then ready to harvest.' },
      myzel: { title: 'Your Myzel network', body: 'Invite your contacts and expand your network across 4 grades. Every grade opened multiplies your impact and supports your sponsor in the horizontal network.' },
      quests: { title: 'Missions', body: 'Complete missions across waves 1–4 to earn Points and XP. Some require a Buy-In in Points that flows back into the community fund.' },
      skilltree: { title: 'Skill tree', body: 'Earn XP in pillars A (Environment), D (Data) and C (Community) and unlock new abilities in your tree.' },
      field_pioneer: { title: 'Field Pioneer', body: 'Get certified as a Field Pioneer (D2D direct sales) to earn the wax seal and access exclusive editions of the community market.' },
      trueque: { title: 'Community Market', body: 'Exchange your Points for real products from the Amazon chakras (cocoa, vanilla), physical Land-Dollar packs or merch. Some items require legal verification.' },
      subscription: { title: 'Subscriptions', body: 'Pick a monthly plan in € and receive Land-Dollars every period. You can cancel via the cancellation brake (50% returns to the community fund).' },
      governance: { title: 'Governance', body: 'Vote on cooperative proposals. Depending on your pillar D level you can vote and submit collective decisions.' },
      serendipity: { title: 'Serendipity', body: 'Monthly community raffle: buy tickets with Points (first consolidate your soil and verify your membership) and take part.' },
    },
    goldenHour: {
      cta_quest: 'Start the Genesis Quest →',
      explain1_title: 'What is a Land-Dollar?',
      explain1_body: 'A real gift: 1 dm² of productive forest in Ecuador, registered in your name with no commitment. The physical bill (15 × 6.4 cm) is your tangible certificate of that square decimetre of living rainforest.',
      explain2_title: 'The physical scale, simply',
      explain2_body: '1 Point = 1 cm² → 100 Points = 1 dm² (1 cooperative share) → 10,000 Points = 100 dm² = 1 m² of Amazon rainforest growing with you.',
      explain3_title: 'How your forest grows',
      explain3_body: 'Your learning and participation grow your forest and nourish your contacts in the horizontal Myzel network: what you cultivate multiplies across the community.',
      explain4_title: 'What you gain',
      explain4_body: 'Points that ripen for 90 days, XP across three pillars (Environment, Data, Community) and the Pioneer Corridor: up to your first m² you can harvest immediately, no waiting.',
      final_cta: 'Go to the Genesis Quest',
    },
  },
  fr: {
    'phase6.trueque.kind_label': 'Type',
    'phase7.tabs.governance': 'Votes',
    'phase7.tabs.trueque': 'Marché communautaire',
    sectionIntro: {
      how: 'Comment fonctionne cette section ?',
      dashboard: { title: 'Ton panneau principal', body: 'Tu vois ici ton sol consolidé (m²), tes Points en maturation et ta progression sur les trois piliers. Chaque action rapporte des Points et de l’XP.' },
      wallet: { title: 'Ton portefeuille', body: '1 Point = 1 cm² de forêt. 100 Points = 1 dm² (1 part coopérative) et 10 000 Points = 1 m². Tes Points mûrissent 90 jours puis sont prêts à récolter.' },
      myzel: { title: 'Ton réseau Myzel', body: 'Invite tes contacts et développe ton réseau sur 4 degrés. Chaque degré ouvert multiplie ton impact et soutient ton parrain dans le réseau horizontal.' },
      quests: { title: 'Missions', body: 'Accomplis les missions des vagues 1–4 pour gagner des Points et de l’XP. Certaines exigent un Buy-In en Points qui retourne au fonds communautaire.' },
      skilltree: { title: 'Arbre de compétences', body: 'Gagne de l’XP sur les piliers A (Environnement), D (Données) et C (Communauté) et débloque de nouvelles capacités.' },
      field_pioneer: { title: 'Pionnier de terrain', body: 'Certifie-toi Pionnier de terrain (vente directe) pour obtenir le sceau de cire et accéder aux éditions exclusives du marché communautaire.' },
      trueque: { title: 'Marché communautaire', body: 'Échange tes Points contre de vrais produits des chakras amazoniens (cacao, vanille), des paquets de Land-Dollars physiques ou du merch. Certains articles exigent une vérification légale.' },
      subscription: { title: 'Abonnements', body: 'Choisis un plan mensuel en € et reçois des Land-Dollars à chaque période. Résiliation via le frein de résiliation (50 % retourne au fonds communautaire).' },
      governance: { title: 'Gouvernance', body: 'Vote les propositions de la coopérative. Selon ton niveau au pilier D, tu peux voter et proposer des décisions collectives.' },
      serendipity: { title: 'Serendipity', body: 'Tirage au sort mensuel : achète des billets avec des Points (consolide d’abord ton sol et vérifie ton adhésion) et participe.' },
    },
    goldenHour: {
      cta_quest: 'Commencer le Genesis Quest →',
      explain1_title: 'Qu’est-ce qu’un Land-Dollar ?',
      explain1_body: 'Un vrai cadeau : 1 dm² de forêt productive en Équateur, enregistré à ton nom et sans engagement. Le billet physique (15 × 6,4 cm) est ton certificat tangible de ce décimètre carré de forêt vivante.',
      explain2_title: 'L’échelle physique, simplement',
      explain2_body: '1 Point = 1 cm² → 100 Points = 1 dm² (1 part coopérative) → 10 000 Points = 100 dm² = 1 m² de forêt amazonienne qui grandit avec toi.',
      explain3_title: 'Comment ta forêt grandit',
      explain3_body: 'Ton apprentissage et ta participation font grandir ta forêt et nourrissent tes contacts dans le réseau horizontal Myzel : ce que tu cultives se multiplie dans la communauté.',
      explain4_title: 'Ce que tu gagnes',
      explain4_body: 'Des Points qui mûrissent en 90 jours, de l’XP sur trois piliers (Environnement, Données, Communauté) et le Couloir Pionnier : jusqu’à ton premier m², tu récoltes immédiatement, sans attendre.',
      final_cta: 'Aller au Genesis Quest',
    },
  },
};

// Panel admin Fase 9 (phase9.*) — claves usadas por los nuevos componentes admin
const PHASE9 = {
  es: {
    common: { refresh: 'Actualizar', loading: 'Cargando…', error: 'Error', success: 'OK', save: 'Guardar', cancel: 'Cancelar', close: 'Cerrar', confirm: 'Confirmar', create: 'Crear', edit: 'Editar', active: 'Activo', inactive: 'Pausado', empty: 'Sin entradas', saved: 'Guardado correctamente', toggle_on: 'Activar', toggle_off: 'Pausar' },
    missions: {
      title: 'Editor de Misiones y Quests', desc: 'Crea y edita misiones reales (se publican al instante en Misiones de los socios).',
      new: 'Nueva misión', list: 'Misiones existentes', code: 'Código (ej. W2_M1)', title_f: 'Título', desc_f: 'Descripción', subtitle_f: 'Subtítulo',
      wave: 'Ola (1–4)', category: 'Pilar (A/D/C)', reward: 'Recompensa en Puntos', xp_a: 'XP A (Medioambiente)', xp_d: 'XP D (Datos)', xp_c: 'XP C (Comunidad)',
      buyin: 'Buy-In en Puntos', sort: 'Orden', active: 'Activa', blocks: 'Bloques de la misión',
      block_multiple: 'Opción múltiple', block_sliders: 'Sliders 100%', block_stars: 'Barómetro 1–5 estrellas', block_open: 'Pregunta abierta',
      add_block: 'Añadir bloque', question: 'Pregunta', options: 'Opciones (una por línea)', poles: 'Ejes del slider (uno por línea)',
      min_chars: 'Mín. caracteres', required: 'Obligatorio', remove: 'Quitar', translations: 'Traducciones (vacío = texto base)',
      bonus_hint: 'El bono de Co-Creación (+50 a +100 P) se otorga desde la pestaña Co-Creación.',
    },
    gov: {
      title: 'Votaciones y Gobernanza', desc: 'Crea propuestas, publícalas para los socios y ciérralas con auditoría de resultados.',
      new: 'Nueva propuesta', title_f: 'Título', desc_f: 'Contexto', options_f: 'Opciones de voto (una por línea, mín. 2)',
      start_f: 'Inicio', end_f: 'Cierre', pillar_f: 'Pilar requerido (A/D/C, opcional)', level_f: 'Nivel mínimo (opcional)',
      publish: 'Publicar (visible para socios)', close: 'Cerrar votación', closed: 'Cerrada', open: 'Abierta', draft: 'Borrador',
      results: 'Resultados', total_votes: 'Votos totales', confirm_close: '¿Cerrar la votación y archivar los resultados?',
    },
    trueque: {
      title: 'Catálogo del Mercado Comunitario', desc: 'Crea, edita y activa/pausa productos con imagen. Aparecen al instante en el Trueque del socio.',
      new: 'Nuevo producto', list: 'Productos', name: 'Nombre', desc_f: 'Descripción', category: 'Categoría', kind: 'Tipo',
      price_points: 'Precio en Puntos', eur_fee: 'Tasa EUR (envío/impresión)', requires_verified: 'Requiere verificación legal',
      wax_seal: 'Edición Wachssiegel', ld_bills: 'Land-Dollars físicos por unidad', image_url: 'URL de imagen',
      image_hint: 'Pega una URL o usa /images/trueque/… (si falla, fallback botánico automático)', stock: 'Stock (-1 = ilimitado)', active: 'Activo en vivo',
      kinds: { amazon: 'Chakra amazónica', ld_physical: 'Paquete Land-Dollars físicos', ld_wax: 'Edición Wachssiegel', physical: 'Artículo físico' },
      cats: { amazonas: 'Chakras amazónicas', merch: 'Merch', land_dollar: 'Land-Dollar físico', seguridad: 'Físico/verificado', all: 'Todos' },
    },
  },
  de: {
    common: { refresh: 'Aktualisieren', loading: 'Laden…', error: 'Fehler', success: 'OK', save: 'Speichern', cancel: 'Abbrechen', close: 'Schließen', confirm: 'Bestätigen', create: 'Erstellen', edit: 'Bearbeiten', active: 'Aktiv', inactive: 'Pausiert', empty: 'Keine Einträge', saved: 'Erfolgreich gespeichert', toggle_on: 'Aktivieren', toggle_off: 'Pausieren' },
    missions: {
      title: 'Missions- & Quest-Editor', desc: 'Erstelle und bearbeite echte Missionen (sofort live im Missions-Bereich der Mitglieder).',
      new: 'Neue Mission', list: 'Bestehende Missionen', code: 'Code (z. B. W2_M1)', title_f: 'Titel', desc_f: 'Beschreibung', subtitle_f: 'Untertitel',
      wave: 'Welle (1–4)', category: 'Säule (A/D/C)', reward: 'Belohnung in Punkten', xp_a: 'XP A (Umwelt)', xp_d: 'XP D (Daten)', xp_c: 'XP C (Community)',
      buyin: 'Buy-in in Punkten', sort: 'Reihenfolge', active: 'Aktiv', blocks: 'Missions-Blöcke',
      block_multiple: 'Multiple Choice', block_sliders: 'Regler 100%', block_stars: 'Barometer 1–5 Sterne', block_open: 'Offene Frage',
      add_block: 'Block hinzufügen', question: 'Frage', options: 'Optionen (eine pro Zeile)', poles: 'Regler-Achsen (eine pro Zeile)',
      min_chars: 'Min. Zeichen', required: 'Pflicht', remove: 'Entfernen', translations: 'Übersetzungen (leer = Basistext)',
      bonus_hint: 'Co-Creation-Bonus (+50 bis +100 P) wird im Tab Co-Creation vergeben.',
    },
    gov: {
      title: 'Abstimmungen & Governance', desc: 'Erstelle Anträge, veröffentliche sie für Mitglieder und schließe sie mit Ergebnis-Audit.',
      new: 'Neuer Antrag', title_f: 'Titel', desc_f: 'Kontext', options_f: 'Wahloptionen (eine pro Zeile, mind. 2)',
      start_f: 'Beginn', end_f: 'Ende', pillar_f: 'Erforderliche Säule (A/D/C, optional)', level_f: 'Mindeststufe (optional)',
      publish: 'Veröffentlichen (sichtbar für Mitglieder)', close: 'Abstimmung schließen', closed: 'Geschlossen', open: 'Offen', draft: 'Entwurf',
      results: 'Ergebnisse', total_votes: 'Stimmen gesamt', confirm_close: 'Abstimmung schließen und Ergebnisse archivieren?',
    },
    trueque: {
      title: 'Katalog Gemeinschaftsmarkt', desc: 'Produkte mit Bild erstellen, bearbeiten und live schalten/pausieren. Erscheinen sofort im Tausch-Bereich des Mitglieds.',
      new: 'Neues Produkt', list: 'Produkte', name: 'Name', desc_f: 'Beschreibung', category: 'Kategorie', kind: 'Art',
      price_points: 'Preis in Punkten', eur_fee: 'EUR-Gebühr (Versand/Druck)', requires_verified: 'Rechtliche Verifizierung erforderlich',
      wax_seal: 'Wachssiegel-Edition', ld_bills: 'Physische Land-Dollar pro Einheit', image_url: 'Bild-URL',
      image_hint: 'URL einfügen oder /images/trueque/… nutzen (bei Fehler automatischer botanischer Fallback)', stock: 'Lager (-1 = unbegrenzt)', active: 'Live aktiv',
      kinds: { amazon: 'Amazon-Chakra', ld_physical: 'Land-Dollar-Paket physisch', ld_wax: 'Wachssiegel-Edition', physical: 'Physischer Artikel' },
      cats: { amazonas: 'Amazon-Chakras', merch: 'Merch', land_dollar: 'Land-Dollar physisch', seguridad: 'Physisch/verifiziert', all: 'Alle' },
    },
  },
  en: {
    common: { refresh: 'Refresh', loading: 'Loading…', error: 'Error', success: 'OK', save: 'Save', cancel: 'Cancel', close: 'Close', confirm: 'Confirm', create: 'Create', edit: 'Edit', active: 'Active', inactive: 'Paused', empty: 'No entries', saved: 'Saved successfully', toggle_on: 'Activate', toggle_off: 'Pause' },
    missions: {
      title: 'Mission & Quest Editor', desc: 'Create and edit real missions (they go live instantly in the members’ Missions section).',
      new: 'New mission', list: 'Existing missions', code: 'Code (e.g. W2_M1)', title_f: 'Title', desc_f: 'Description', subtitle_f: 'Subtitle',
      wave: 'Wave (1–4)', category: 'Pillar (A/D/C)', reward: 'Reward in Points', xp_a: 'XP A (Environment)', xp_d: 'XP D (Data)', xp_c: 'XP C (Community)',
      buyin: 'Buy-in in Points', sort: 'Order', active: 'Active', blocks: 'Mission blocks',
      block_multiple: 'Multiple choice', block_sliders: 'Sliders 100%', block_stars: 'Barometer 1–5 stars', block_open: 'Open question',
      add_block: 'Add block', question: 'Question', options: 'Options (one per line)', poles: 'Slider axes (one per line)',
      min_chars: 'Min. characters', required: 'Required', remove: 'Remove', translations: 'Translations (empty = base text)',
      bonus_hint: 'Co-Creation bonus (+50 to +100 P) is granted from the Co-Creation tab.',
    },
    gov: {
      title: 'Voting & Governance', desc: 'Create proposals, publish them to members and close them with a results audit.',
      new: 'New proposal', title_f: 'Title', desc_f: 'Context', options_f: 'Vote options (one per line, min. 2)',
      start_f: 'Start', end_f: 'End', pillar_f: 'Required pillar (A/D/C, optional)', level_f: 'Minimum level (optional)',
      publish: 'Publish (visible to members)', close: 'Close voting', closed: 'Closed', open: 'Open', draft: 'Draft',
      results: 'Results', total_votes: 'Total votes', confirm_close: 'Close the vote and archive results?',
    },
    trueque: {
      title: 'Community Market Catalog', desc: 'Create, edit and activate/pause products with images. They appear instantly in the member’s barter section.',
      new: 'New product', list: 'Products', name: 'Name', desc_f: 'Description', category: 'Category', kind: 'Type',
      price_points: 'Price in Points', eur_fee: 'EUR fee (shipping/printing)', requires_verified: 'Requires legal verification',
      wax_seal: 'Wax seal edition', ld_bills: 'Physical Land-Dollars per unit', image_url: 'Image URL',
      image_hint: 'Paste a URL or use /images/trueque/… (on failure, automatic botanical fallback)', stock: 'Stock (-1 = unlimited)', active: 'Live active',
      kinds: { amazon: 'Amazon chakra', ld_physical: 'Physical Land-Dollar pack', ld_wax: 'Wax seal edition', physical: 'Physical item' },
      cats: { amazonas: 'Amazon chakras', merch: 'Merch', land_dollar: 'Physical Land-Dollar', seguridad: 'Physical/verified', all: 'All' },
    },
  },
  fr: {
    common: { refresh: 'Actualiser', loading: 'Chargement…', error: 'Erreur', success: 'OK', save: 'Enregistrer', cancel: 'Annuler', close: 'Fermer', confirm: 'Confirmer', create: 'Créer', edit: 'Modifier', active: 'Actif', inactive: 'En pause', empty: 'Aucune entrée', saved: 'Enregistré', toggle_on: 'Activer', toggle_off: 'Mettre en pause' },
    missions: {
      title: 'Éditeur de missions et quêtes', desc: 'Crée et modifie des missions réelles (publiées instantanément dans la section Missions des membres).',
      new: 'Nouvelle mission', list: 'Missions existantes', code: 'Code (ex. W2_M1)', title_f: 'Titre', desc_f: 'Description', subtitle_f: 'Sous-titre',
      wave: 'Vague (1–4)', category: 'Pilier (A/D/C)', reward: 'Récompense en Points', xp_a: 'XP A (Environnement)', xp_d: 'XP D (Données)', xp_c: 'XP C (Communauté)',
      buyin: 'Buy-in en Points', sort: 'Ordre', active: 'Active', blocks: 'Blocs de la mission',
      block_multiple: 'Choix multiple', block_sliders: 'Curseurs 100%', block_stars: 'Baromètre 1–5 étoiles', block_open: 'Question ouverte',
      add_block: 'Ajouter un bloc', question: 'Question', options: 'Options (une par ligne)', poles: 'Axes des curseurs (un par ligne)',
      min_chars: 'Min. caractères', required: 'Obligatoire', remove: 'Supprimer', translations: 'Traductions (vide = texte de base)',
      bonus_hint: 'Le bonus de co-création (+50 à +100 P) est attribué depuis l’onglet Co-création.',
    },
    gov: {
      title: 'Votes et gouvernance', desc: 'Crée des propositions, publie-les pour les membres et clôture-les avec audit des résultats.',
      new: 'Nouvelle proposition', title_f: 'Titre', desc_f: 'Contexte', options_f: 'Options de vote (une par ligne, min. 2)',
      start_f: 'Début', end_f: 'Clôture', pillar_f: 'Pilier requis (A/D/C, optionnel)', level_f: 'Niveau minimum (optionnel)',
      publish: 'Publier (visible des membres)', close: 'Clôturer le vote', closed: 'Clôturée', open: 'Ouverte', draft: 'Brouillon',
      results: 'Résultats', total_votes: 'Total des votes', confirm_close: 'Clôturer le vote et archiver les résultats ?',
    },
    trueque: {
      title: 'Catalogue du marché communautaire', desc: 'Crée, modifie et active/met en pause des produits avec image. Ils apparaissent aussitôt dans le troc du membre.',
      new: 'Nouveau produit', list: 'Produits', name: 'Nom', desc_f: 'Description', category: 'Catégorie', kind: 'Type',
      price_points: 'Prix en Points', eur_fee: 'Frais EUR (envoi/impression)', requires_verified: 'Vérification légale requise',
      wax_seal: 'Édition sceau de cire', ld_bills: 'Land-Dollars physiques par unité', image_url: 'URL de l’image',
      image_hint: 'Colle une URL ou utilise /images/trueque/… (sinon, repli botanique automatique)', stock: 'Stock (-1 = illimité)', active: 'Actif en ligne',
      kinds: { amazon: 'Chakra amazonien', ld_physical: 'Paquet Land-Dollars physiques', ld_wax: 'Édition sceau de cire', physical: 'Article physique' },
      cats: { amazonas: 'Chakras amazoniens', merch: 'Merch', land_dollar: 'Land-Dollar physique', seguridad: 'Physique/vérifié', all: 'Tous' },
    },
  },
};

const ADMIN_PREFIX = /^(phase7|admin|phase9)\./;
const TU_ALLOW = (key) => key.startsWith('pageDe.') || key === 'terms.contact.company';

let changed = 0;
for (const lang of LANGS) {
  const file = path.join(LOCALES_DIR, `${lang}.json`);
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  const flat = [];
  const walk = (o, p) => {
    for (const k of Object.keys(o)) {
      const key = p ? `${p}.${k}` : k;
      const v = o[k];
      if (typeof v === 'object' && v !== null) walk(v, key);
      else flat.push([key, v]);
    }
  };
  walk(json, '');

  for (const [key, value] of flat) {
    if (typeof value !== 'string') continue;
    let v = value;
    for (const [re, rep] of SN_RULES[lang]) v = v.replace(re, rep);
    if (!ADMIN_PREFIX.test(key)) {
      for (const [re, rep] of JARGON_RULES[lang]) v = v.replace(re, rep);
    }
    if (v !== value) { setPath(json, key, v); changed++; }
  }

  for (const key of DELETES) deletePath(json, key);
  for (const [key, perLang] of Object.entries(OVERRIDES)) {
    if (perLang[lang] !== undefined && getPath(json, key) !== undefined) { setPath(json, key, perLang[lang]); changed++; }
  }
  // limpia claves planas erroneas con puntos en la raíz (artefacto de ejecuciones previas)
  for (const k of Object.keys(json)) {
    if (k.includes('.') && typeof json[k] !== 'object') { delete json[k]; changed++; }
  }
  for (const [key, value] of Object.entries(ADD[lang])) {
    if (key.includes('.')) setPath(json, key, value);
    else deepMerge(json, { [key]: value });
  }
  deepMerge(json, { phase9: PHASE9[lang] });

  fs.writeFileSync(file, JSON.stringify(json, null, 2) + '\n');
  console.log(`${lang}.json actualizado`);
}
console.log(`Total de valores modificados: ${changed}`);
