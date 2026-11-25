/**
 * Generador de supabase/migrations/20261124050000_phase5_missions_skilltree_d2d.sql
 * Uso: node tools/gen-phase5-migration.cjs > supabase/migrations/20261124050000_phase5_missions_skilltree_d2d.sql
 *
 * Emite una migración idempotente (0 DROP TABLE, 0 BEGIN/COMMIT, sin BOM):
 *  1) genesis_missions: metadatos ola/nivel (wave_number, mission_code, ...)
 *  2) profiles: extensión D2D (field_pioneer_*, wax_seal_privilege_tier) + guard
 *  3) Tablas nuevas: mission_unlock_log, weekly_field_checkins (RLS estricto)
 *  4) Gate de olas >= 3 (trigger sobre user_quest_responses) + helpers
 *  5) RPCs: unlock_mission_lifo_buyin, update_mission_opinion,
 *     submit_weekly_field_checkin, certify_field_pioneer
 *  6) Umbrales XP canónicos (10 niveles) idempotentes
 *  7) Catálogo semilla 30 días (Olas 2–4 + complementarias + D2D) con
 *     traducciones de/es/en/fr — ON CONFLICT DO UPDATE
 */
'use strict';

const L = (de, es, en, fr) => ({ de, es, en, fr });

// ---------------------------------------------------------------
// Catálogo semilla (30 días). steps: ui + textos por idioma.
// ui: single_choice | multiple_choice | percent_regulator |
//     circular_slider | star_barometer | two_phase_text | free_text | content
// ---------------------------------------------------------------
const MISSIONS = [
  // ---------------- OLA 2 — Nivel 2 (rodillo "siempre 2 abiertas") ----------------
  {
    id: 'f5e50000-0000-4000-8000-000000000201', code: '2.1', wave: 2, level: 2, cat: 'D', pillar: 'D',
    points: 15, referrer: 5, xp: { D: 30 }, buyIn: 0, cooldown: 0, sort: 1,
    title: L('2.1 Der Weg zur eG — die Genossenschafts-Stärke', '2.1 El camino a la eG — la fortaleza cooperativa', '2.1 The path to the eG — cooperative strength', '2.1 Le chemin vers l’eG — la force coopérative'),
    subtitle: L('Welle 2 · Mission 1', 'Ola 2 · Misión 1', 'Wave 2 · Mission 1', 'Vague 2 · Mission 1'),
    desc: L('Was macht eine Genossenschaft stark? +15 P für dich, +15 P fürs Myzel, +30 XP Daten & Fakten.', '¿Qué hace fuerte a una cooperativa? +15 P para ti, +15 P micelio, +30 XP Datos.', 'What makes a cooperative strong? +15 P for you, +15 P mycelium, +30 XP Data.', 'Qu’est-ce qui rend une coopérative forte ? +15 P pour toi, +15 P mycélium, +30 XP Données.'),
    extra: L('Aha-Impuls: Genossenschaften bündeln Einzelkräfte zu gemeinsamer Wirkung.', 'Aha: las cooperativas agrupan fuerzas individuales en impacto común.', 'Aha: cooperatives pool individual forces into shared impact.', 'Aha : les coopératives mutualisent les forces individuelles.'),
    success: L('Stark! +15 P und +30 XP D freigeschaltet.', '¡Fuerte! +15 P y +30 XP D.', 'Strong! +15 P and +30 XP D unlocked.', 'Fort ! +15 P et +30 XP D débloqués.'),
    steps: [
      { ui: 'single_choice', t: L('Was ist der Kern einer eG?', '¿Cuál es el núcleo de una eG?', 'What is the core of a cooperative?', 'Quel est le cœur d’une coopérative ?'), c: L('Wähle die beste Antwort.', 'Elige la mejor respuesta.', 'Choose the best answer.', 'Choisis la meilleure réponse.'), options: [L('Gemeinsames Eigentum mit demokratischer Kontrolle', 'Propiedad común con control democrático', 'Common ownership with democratic control', 'Propriété commune et contrôle démocratique'), L('Einzelgewinnmaximierung', 'Maximización de ganancia individual', 'Individual profit maximization', 'Maximisation du profit individuel'), L('Zentrale Macht einer einzelnen Person', 'Poder central de una sola persona', 'Central power of one person', 'Pouvoir central d’une seule personne')] },
      { ui: 'percent_regulator', t: L('Verteile 100% auf die 3 Pfeiler der eG', 'Distribuye 100% entre los 3 pilares de la eG', 'Distribute 100% across the 3 pillars of the eG', 'Répartis 100 % entre les 3 piliers de l’eG'), c: L('Umweltschutz, Daten & Fakten, Community — die Summe muss genau 100% sein.', 'Umwelt, Datos, Comunidad: la suma debe ser exactamente 100%.', 'Environment, Data, Community — the sum must be exactly 100%.', 'Environnement, Données, Communauté — la somme doit faire exactement 100 %.'), poles: [L('Umweltschutz & Impact [A]', 'Medioambiente e impacto [A]', 'Environment & Impact [A]', 'Environnement & Impact [A]'), L('Daten & Fakten [D]', 'Datos y hechos [D]', 'Data & Facts [D]', 'Données & Faits [D]'), L('Community & Myzel [C]', 'Comunidad y micelio [C]', 'Community & Myzelium [C]', 'Communauté & Mycélium [C]')] },
      { ui: 'two_phase_text', t: L('Co-Kreation: deine Idee für die eG', 'Co-creación: tu idea para la eG', 'Co-creation: your idea for the eG', 'Co-création : ton idée pour l’eG'), c: L('Phase 1: Beobachtung. Phase 2: Vorschlag. Mindestens 15 Zeichen.', 'Fase 1: observación. Fase 2: propuesta.mín. 15 caracteres.', 'Phase 1: observation. Phase 2: proposal. Min. 15 characters.', 'Phase 1 : observation. Phase 2 : proposition. 15 caractères min.'), min: 15 },
      { ui: 'star_barometer', t: L('Wie sehr inspiriert dich das Genossenschaftsmodell? (1–5)', '¿Cuánto te inspira el modelo cooperativo? (1–5)', 'How much does the cooperative model inspire you? (1–5)', 'À quel point le modèle coopératif t’inspire-t-il ? (1–5)'), c: L('1 = wenig, 5 = sehr.', '1 = poco, 5 = mucho.', '1 = little, 5 = very much.', '1 = peu, 5 = beaucoup.') },
    ],
  },
  {
    id: 'f5e50000-0000-4000-8000-000000000202', code: '2.2', wave: 2, level: 2, cat: 'A', pillar: 'A',
    points: 15, referrer: 5, xp: { A: 20, D: 10 }, buyIn: 0, cooldown: 0, sort: 2,
    title: L('2.2 Ecuador 101 — Epizentrum der Regeneration', '2.2 Ecuador 101 — epicentro de la regeneración', '2.2 Ecuador 101 — epicentre of regeneration', '2.2 Ecuador 101 — épicentre de la régénération'),
    subtitle: L('Welle 2 · Mission 2', 'Ola 2 · Misión 2', 'Wave 2 · Mission 2', 'Vague 2 · Mission 2'),
    desc: L('Napo & Pastaza: Wo Regenwald auf Genossenschaft trifft. +15 P (+15 P Myzel), +20 XP A, +10 XP D.', 'Napo y Pastaza: donde el bosque se encuentra con la cooperativa. +15 P (+15 P micelio), +20 XP A, +10 XP D.', 'Napo & Pastaza: where rainforest meets the cooperative. +15 P (+15 P mycelium), +20 XP A, +10 XP D.', 'Napo et Pastaza : où la forêt rencontre la coopérative. +15 P (+15 P mycélium), +20 XP A, +10 XP D.'),
    extra: L('Aha-Impuls: Ecuador hat eine der höchsten Biodiversitätsdichten der Welt.', 'Aha: Ecuador concentra una de las biodiversidades más altas del mundo.', 'Aha: Ecuador holds one of the world’s highest biodiversity densities.', 'Aha : l’Équateur concentre l’une des biodiversités les plus élevées au monde.'),
    success: L('Ecuador verstanden! +15 P, +20 XP A, +10 XP D.', '¡Ecuador entendido! +15 P, +20 XP A, +10 XP D.', 'Ecuador understood! +15 P, +20 XP A, +10 XP D.', 'Équateur compris ! +15 P, +20 XP A, +10 XP D.'),
    steps: [
      { ui: 'single_choice', t: L('Welche Region ist das Herz von Reforestal?', '¿Qué región es el corazón de Reforestal?', 'Which region is the heart of Reforestal?', 'Quelle région est le cœur de Reforestal ?'), c: L('Wähle eine.', 'Elige una.', 'Choose one.', 'Choisis-en une.'), options: [L('Pastaza (Amazonas)', 'Pastaza (Amazonía)', 'Pastaza (Amazon)', 'Pastaza (Amazonie)'), L('Quito', 'Quito', 'Quito', 'Quito'), L('Galápagos', 'Galápagos', 'Galápagos', 'Galápagos')] },
      { ui: 'star_barometer', t: L('Wie wichtig ist dir der Amazonas-Regenwald? (1–5)', '¿Qué importancia tiene para ti la Amazonía? (1–5)', 'How important is the Amazon rainforest to you? (1–5)', 'Quelle importance a l’Amazonie pour toi ? (1–5)'), c: L('1 = wenig, 5 = sehr.', '1 = poca, 5 = mucha.', '1 = little, 5 = very.', '1 = peu, 5 = beaucoup.') },
      { ui: 'circular_slider', t: L('Regler-Kreis: 100% auf Land, Wasser, Biodiversität', 'Círculo de reguladores: 100% entre suelo, agua, biodiversidad', 'Circular regulator: 100% across land, water, biodiversity', 'Régulateurs circulaires : 100 % entre sol, eau, biodiversité'), c: L('Die Ringe müssen zusammen exakt 100% ergeben.', 'Los anillos deben sumar exactamente 100%.', 'The rings must add up to exactly 100%.', 'Les anneaux doivent totaliser exactement 100 %.') , poles: [L('Boden & Biochar', 'Suelo y biochar', 'Soil & biochar', 'Sol & biochar'), L('Wasser & Flüsse', 'Agua y ríos', 'Water & rivers', 'Eau & rivières'), L('Biodiversität & Chakra', 'Biodiversidad y chakra', 'Biodiversity & chakra', 'Biodiversité & chakra')] },
      { ui: 'free_text', t: L('Ein Satz über Ecuador (mind. 15 Zeichen)', 'Una frase sobre Ecuador (mín. 15 caracteres)', 'One sentence about Ecuador (min. 15 characters)', 'Une phrase sur l’Équateur (15 caractères min)'), c: L('Freier Text.', 'Texto libre.', 'Free text.', 'Texte libre.'), min: 15 },
    ],
  },
  {
    id: 'f5e50000-0000-4000-8000-000000000203', code: '2.3', wave: 2, level: 2, cat: 'C', pillar: 'C',
    points: 15, referrer: 5, xp: { C: 30 }, buyIn: 0, cooldown: 0, sort: 3,
    title: L('2.3 Gründergeschichte — von Eco-Anxiety zu Eco-Agency', '2.3 Historia de fundadores — de eco-ansiedad a eco-agencia', '2.3 Founders’ story — from eco-anxiety to eco-agency', '2.3 Histoire des fondateurs — de l’éco-anxiété à l’éco-action'),
    subtitle: L('Welle 2 · Mission 3', 'Ola 2 · Misión 3', 'Wave 2 · Mission 3', 'Vague 2 · Mission 3'),
    desc: L('Warum wurde Reforestal gegründet? +15 P (+15 P Myzel), +30 XP Community.', '¿Por qué nació Reforestal? +15 P (+15 P micelio), +30 XP Comunidad.', 'Why was Reforestal founded? +15 P (+15 P mycelium), +30 XP Community.', 'Pourquoi Reforestal a-t-elle été fondée ? +15 P (+15 P mycélium), +30 XP Communauté.'),
    extra: L('Aha-Impuls: Angst wird zu Handlung, wenn Menschen gemeinsam handeln.', 'Aha: la ansiedad se convierte en acción cuando actuamos juntos.', 'Aha: anxiety becomes action when people act together.', 'Aha : l’anxiété devient action quand on agit ensemble.'),
    success: L('Geschichte verstanden! +15 P, +30 XP C.', '¡Historia comprendida! +15 P, +30 XP C.', 'Story understood! +15 P, +30 XP C.', 'Histoire comprise ! +15 P, +30 XP C.'),
    steps: [
      { ui: 'single_choice', t: L('Was verwandelt Eco-Anxiety in Eco-Agency?', '¿Qué transforma la eco-ansiedad en eco-agencia?', 'What turns eco-anxiety into eco-agency?', 'Qu’est-ce qui transforme l’éco-anxiété en éco-action ?'), c: L('Impuls: Geschichte hören/lesen, dann wählen.', 'Impulso: escucha la historia y elige.', 'Impulse: listen to the story, then choose.', 'Impulsion : écoute l’histoire, puis choisis.'), options: [L('Gemeinsames Handeln in der Community', 'Acción colectiva en comunidad', 'Collective action in community', 'Action collective dans la communauté'), L('Alleine surfen', 'Navegar solo', 'Surfing alone', 'Surfer seul'), L('Nichts tun', 'No hacer nada', 'Do nothing', 'Ne rien faire')] },
      { ui: 'star_barometer', t: L('Wie sehr fühlst du dich handlungsfähig? (1–5)', '¿Cuánta capacidad de acción sientes? (1–5)', 'How empowered do you feel? (1–5)', 'À quel point te sens-tu capable d’agir ? (1–5)'), c: L('1 = wenig, 5 = sehr.', '1 = poca, 5 = mucha.', '1 = little, 5 = a lot.', '1 = peu, 5 = beaucoup.') },
      { ui: 'two_phase_text', t: L('Co-Kreation: deine Geschichte mit Reforestal', 'Co-creación: tu historia con Reforestal', 'Co-creation: your story with Reforestal', 'Co-création : ton histoire avec Reforestal'), c: L('Phase 1: ¿qué te llevó aquí? Fase 2: ¿qué quieres construir? (mín. 15 caracteres en total).', 'Phase 1: observation. Phase 2: commitment. Min. 15 chars.', 'Phase 1: observation. Phase 2: commitment. Min. 15 chars.', 'Phase 1 : observation. Phase 2 : engagement. 15 caractères min.'), min: 15 },
      { ui: 'percent_regulator', t: L('100% zwischen Eigen- und Gemeinschaftsaktion', '100% entre acción propia y comunitaria', '100% between self and community action', '100 % entre action perso et communautaire'), c: L('Summe exakt 100%.', 'Suma exacta 100%.', 'Sum exactly 100%.', 'Total exactement 100 %.'), poles: [L('Eigene Aktion', 'Acción propia', 'Own action', 'Action perso'), L('Gemeinschaft', 'Comunidad', 'Community', 'Communauté'), L('Inspiration teilen', 'Compartir inspiración', 'Share inspiration', 'Partager l’inspiration')] },
    ],
  },
  {
    id: 'f5e50000-0000-4000-8000-000000000204', code: '2.4', wave: 2, level: 2, cat: 'A', pillar: 'A',
    points: 15, referrer: 5, xp: { A: 20, D: 10 }, buyIn: 0, cooldown: 0, sort: 4,
    title: L('2.4 Böden & Biochar — unsichtbare Schätze', '2.4 Suelos y biochar — tesoros invisibles', '2.4 Soils & biochar — invisible treasures', '2.4 Sols & biochar — trésors invisibles'),
    subtitle: L('Welle 2 · Mission 4', 'Ola 2 · Misión 4', 'Wave 2 · Mission 4', 'Vague 2 · Mission 4'),
    desc: L('Biochar speichert Kohlenstoff jahrhundertelang im Boden. +15 P (+15 P Myzel), +20 XP A, +10 XP D.', 'El biochar almacena carbono durante siglos. +15 P (+15 P micelio), +20 XP A, +10 XP D.', 'Biochar stores carbon in soil for centuries. +15 P (+15 P mycelium), +20 XP A, +10 XP D.', 'Le biochar stocke le carbone des siècles. +15 P (+15 P mycélium), +20 XP A, +10 XP D.'),
    extra: L('Aha-Impuls: 1 t Biochar bindet ca. 3 t CO₂ dauerhaft.', 'Aha: 1 t de biochar fija ~3 t de CO₂ de forma duradera.', 'Aha: 1 t of biochar permanently binds ~3 t CO₂.', 'Aha : 1 t de biochar fixe ~3 t de CO₂ durablement.'),
    success: L('Boden-Schatz erkannt! +15 P, +20 XP A, +10 XP D.', '¡Tesoro del suelo! +15 P, +20 XP A, +10 XP D.', 'Soil treasure spotted! +15 P, +20 XP A, +10 XP D.', 'Trésor du sol ! +15 P, +20 XP A, +10 XP D.'),
    steps: [
      { ui: 'multiple_choice', t: L('Was leistet Biochar im Boden? (alle zutreffenden)', '¿Qué hace el biochar en el suelo? (todas las correctas)', 'What does biochar do in soil? (all that apply)', 'Que fait le biochar dans le sol ? (toutes les bonnes réponses)'), c: L('Mehrere Antworten möglich.', 'Varias respuestas posibles.', 'Multiple answers possible.', 'Plusieurs réponses possibles.'), options: [L('CO₂ dauerhaft binden', 'Fijar CO₂ de forma duradera', 'Bind CO₂ permanently', 'Fixer le CO₂ durablement'), L('Wasser speichern', 'Retener agua', 'Retain water', 'Retenir l’eau'), L('Nährstoffe anreichern', 'Enriquecer nutrientes', 'Enrich nutrients', 'Enrichir les nutriments'), L('Boden kühlen', 'Enfriar el suelo', 'Cool the soil', 'Refroidir le sol')] },
      { ui: 'star_barometer', t: L('Wie wertvoll findest du „unsichtbare“ Schätze? (1–5)', '¿Qué valor das a los tesoros "invisibles"? (1–5)', 'How valuable do you find "invisible" treasures? (1–5)', 'Quelle valeur donnes-tu aux trésors « invisibles » ? (1–5)'), c: L('1 = wenig, 5 = sehr.', '1 = poco, 5 = mucho.', '1 = little, 5 = very.', '1 = peu, 5 = beaucoup.') },
      { ui: 'circular_slider', t: L('Regler-Kreis: 100% Bodenleben', 'Círculo: 100% vida del suelo', 'Circular: 100% soil life', 'Circulaire : 100 % vie du sol'), c: L('Anneaux = 100%.', 'Anillos = 100%.', 'Rings = 100%.', 'Anneaux = 100 %.'), poles: [L('Mikroben', 'Microbios', 'Microbes', 'Microbes'), L('Pilze & Myzel', 'Hongos y micelio', 'Fungi & mycelium', 'Champignons & mycélium'), L('Biochar', 'Biochar', 'Biochar', 'Biochar'), L('Humus', 'Humus', 'Humus', 'Humus')] },
      { ui: 'free_text', t: L('Video-/Fakten-Impuls: eine Idee fürs Feld (mín. 15 Zeichen)', 'Impulso video/datos: una idea para el campo (mín. 15 car.)', 'Video/fact impulse: an idea for the field (min. 15 chars)', 'Impulsion vidéo/faits : une idée pour le champ (15 car. min)'), c: L('Freier Text.', 'Texto libre.', 'Free text.', 'Texte libre.'), min: 15 },
    ],
  },
  {
    id: 'f5e50000-0000-4000-8000-000000000205', code: '2.5', wave: 2, level: 2, cat: 'C', pillar: 'C',
    points: 0, referrer: 0, xp: {}, buyIn: 0, cooldown: 0, sort: 5,
    title: L('2.5 Meilenstein: 100 Punkte — die 3 Wege deiner Energie', '2.5 Hito de los 100 puntos — los 3 caminos de tu energía', '2.5 Milestone: 100 points — the 3 paths of your energy', '2.5 Jalon : 100 points — les 3 voies de ton énergie'),
    subtitle: L('Spezial-Knoten nach 2.1–2.4', 'Nodo especial tras 2.1–2.4', 'Special node after 2.1–2.4', 'Nœud spécial après 2.1–2.4'),
    desc: L('Über 100 Punkte! Wähle einen Weg — ohne Druck, du kannst später wechseln.', '¡Más de 100 puntos! Elige un camino, sin presión.', 'Over 100 points! Choose a path — no pressure.', 'Plus de 100 points ! Choisis une voie — sans pression.'),
    extra: L('🌱 1 dm² jetzt ernten · 🎁 Land-Dollar verschenken (100 P) · 🔓 Energie für Level 3 sparen', '🌱 Cosechar 1 dm² ahora · 🎁 Regalar Land-Dollar (100 P) · 🔓 Guardar energía para el Nivel 3', '🌱 Harvest 1 dm² now · 🎁 Gift a Land-Dollar (100 P) · 🔓 Save energy for Level 3', '🌱 Récolter 1 dm² maintenant · 🎁 Offrir un Land-Dollar (100 P) · 🔓 Garder l’énergie pour le niveau 3'),
    success: L('Weg gewählt — du bestimmst das Tempo.', 'Camino elegido: tú marcas el ritmo.', 'Path chosen: you set the pace.', 'Voie choisie : tu fixes le rythme.'),
    steps: [
      { ui: 'single_choice', t: L('Die 3 Wege deiner Energie', 'Los 3 caminos de tu energía', 'The 3 paths of your energy', 'Les 3 voies de ton énergie'), c: L('Wähle einen Weg (kein Muss).', 'Elige un camino (sin obligación).', 'Choose a path (optional).', 'Choisis une voie (facultatif).'), options: [L('🌱 1 dm² jetzt ernten', '🌱 Cosechar 1 dm² ahora', '🌱 Harvest 1 dm² now', '🌱 Récolter 1 dm² maintenant'), L('🎁 Land-Dollar verschenken (100 P)', '🎁 Regalar Land-Dollar (100 P)', '🎁 Gift a Land-Dollar (100 P)', '🎁 Offrir un Land-Dollar (100 P)'), L('🔓 Energie für Level 3 sparen', '🔓 Guardar energía para Nivel 3', '🔓 Save energy for Level 3', '🔓 Garder l’énergie pour le niveau 3')] },
    ],
  },
  // ---------------- OLA 3 — Nivel 3 (Cooldown 3 días vs. Buy-In 8 P LIFO) ----------------
  {
    id: 'f5e50000-0000-4000-8000-000000000301', code: '3.1', wave: 3, level: 3, cat: 'A', pillar: 'A',
    points: 16, referrer: 8, xp: { A: 15, D: 15 }, buyIn: 8, cooldown: 72, sort: 11,
    title: L('3.1 Biodiversität & Chakra vs. Monokulturen', '3.1 Biodiversidad y chakra vs. monocultivos', '3.1 Biodiversity & chakra vs. monocultures', '3.1 Biodiversité & chakra vs. monocultures'),
    subtitle: L('Welle 3 · Niveau 3', 'Ola 3 · Nivel 3', 'Wave 3 · Level 3', 'Vague 3 · Niveau 3'),
    desc: L('Ein Chakra ist vielfältiger als eine Monokultur. 16 P brutto, Buy-in 8 P → +8 P netto + 30 XP (A/D).', 'Un chakra es más diverso que un monocultivo. 16 P brutos, buy-in 8 P → +8 P netos + 30 XP (A/D).', 'A chakra is more diverse than a monoculture. 16 P gross, 8 P buy-in → +8 P net + 30 XP (A/D).', 'Un chakra est plus divers qu’une monoculture. 16 P bruts, buy-in 8 P → +8 P nets + 30 XP (A/D).'),
    extra: L('Cooldown 3 Tage — oder sofort freischalten für 8 P (LIFO), 100% geht in Topf B.', 'Cooldown 3 días — o desbloquear ya por 8 P (LIFO), 100% va al Topf B.', 'Cooldown 3 days — or unlock now for 8 P (LIFO), 100% goes to pot B.', 'Cooldown 3 jours — ou débloquer maintenant pour 8 P (LIFO), 100 % va au pot B.'),
    success: L('Biodiversität gefeiert! +30 XP (A/D).', '¡Biodiversidad celebrada! +30 XP (A/D).', 'Biodiversity celebrated! +30 XP (A/D).', 'Biodiversité célébrée ! +30 XP (A/D).'),
    steps: [
      { ui: 'single_choice', t: L('Warum ist ein Chakra artenreicher als eine Monokultur?', '¿Por qué un chakra es más biodiverso que un monocultivo?', 'Why is a chakra richer in species than a monoculture?', 'Pourquoi un chakra est-il plus riche en espèces qu’une monoculture ?'), c: L('Wähle eine.', 'Elige una.', 'Choose one.', 'Choisis-en une.'), options: [L('Verschiedene Schichten und Arten teilen sich den Raum', 'Capas y especies diversas comparten el espacio', 'Different layers and species share the space', 'Différentes strates et espèces partagent l’espace'), L('Monokulturen sind effizienter', 'Los monocultivos son más eficientes', 'Monocultures are more efficient', 'Les monocultures sont plus efficaces'), L('Chakras brauchen mehr Pestizide', 'Los chakras necesitan más pesticidas', 'Chakras need more pesticides', 'Les chakras ont besoin de plus de pesticides')] },
      { ui: 'percent_regulator', t: L('100% Biodiversität: Kronen, Unterholz, Boden', '100% biodiversidad: dosel, sotobosque, suelo', '100% biodiversity: canopy, understory, soil', '100 % biodiversité : canopée, sous-bois, sol'), c: L('Summe exakt 100%.', 'Suma exacta 100%.', 'Sum exactly 100%.', 'Total exactement 100 %.'), poles: [L('Kronendach', 'Dosel', 'Canopy', 'Canopée'), L('Unterholz & Lianen', 'Sotobosque y lianas', 'Understory & vines', 'Sous-bois & lianes'), L('Bodenleben', 'Vida del suelo', 'Soil life', 'Vie du sol')] },
      { ui: 'star_barometer', t: L('Wie lebendig fühlst du den Chakra? (1–5)', '¿Qué tan vivo sientes el chakra? (1–5)', 'How alive does the chakra feel to you? (1–5)', 'À quel point le chakra te semble-t-il vivant ? (1–5)'), c: L('1–5 Sterne.', '1–5 estrellas.', '1–5 stars.', '1–5 étoiles.') },
      { ui: 'two_phase_text', t: L('Co-Kreation: Arten, die du schützen willst', 'Co-creación: especies que quieres proteger', 'Co-creation: species you want to protect', 'Co-création : espèces que tu veux protéger'), c: L('Phase 1 + Phase 2, mind. 15 Zeichen.', 'Fase 1 + Fase 2, mín. 15 caracteres.', 'Phase 1 + Phase 2, min. 15 chars.', 'Phase 1 + Phase 2, 15 caractères min.'), min: 15 },
    ],
  },
  {
    id: 'f5e50000-0000-4000-8000-000000000302', code: '3.2', wave: 3, level: 3, cat: 'D', pillar: 'D',
    points: 16, referrer: 8, xp: { D: 20, A: 10 }, buyIn: 8, cooldown: 72, sort: 12,
    title: L('3.2 Pacht von m² & Land-Grabbing-Prävention', '3.2 Arrendamiento de m² y prevención de acaparamiento', '3.2 Leasing m² & land-grabbing prevention', '3.2 Location de m² et prévention d’accaparement'),
    subtitle: L('Welle 3 · Niveau 3', 'Ola 3 · Nivel 3', 'Wave 3 · Level 3', 'Vague 3 · Niveau 3'),
    desc: L('Pacht sichert Land gegen Spekulation. 16 P brutto, Buy-in 8 P → +8 P netto + 30 XP (D/A).', 'El arrendamiento asegura la tierra contra la especulación. +8 P netos + 30 XP (D/A).', 'Leasing secures land against speculation. +8 P net + 30 XP (D/A).', 'La location protège la terre contre la spéculation. +8 P nets + 30 XP (D/A).'),
    extra: L('Ohne Pacht können Flächen aufgekauft und gerodet werden.', 'Sin arrendamiento, las tierras pueden ser acaparadas y deforestadas.', 'Without leasing, land can be bought up and cleared.', 'Sans location, les terres peuvent être accaparées et défrichées.'),
    success: L('Land gesichert! +30 XP (D/A).', '¡Tierra asegurada! +30 XP (D/A).', 'Land secured! +30 XP (D/A).', 'Terre sécurisée ! +30 XP (D/A).'),
    steps: [
      { ui: 'single_choice', t: L('Was verhindert Land-Grabbing am wirksamsten?', '¿Qué previene mejor el acaparamiento de tierras?', 'What most effectively prevents land grabbing?', 'Qu’est-ce qui prévient le mieux l’accaparement des terres ?'), c: L('Wähle eine.', 'Elige una.', 'Choose one.', 'Choisis-en une.'), options: [L('Langfristige Pacht durch die Genossenschaft', 'Arrendamiento a largo plazo por la cooperativa', 'Long-term lease by the cooperative', 'Location à long terme par la coopérative'), L('Schneller Weiterverkauf', 'Reventa rápida', 'Quick resale', 'Revente rapide'), L('Unklare Besitzverhältnisse', 'Títulos de propiedad confusos', 'Unclear property titles', 'Titres de propriété flous')] },
      { ui: 'circular_slider', t: L('Regler-Kreis: 100% Flächenschutz', 'Círculo: 100% protección de la superficie', 'Circular: 100% land protection', 'Circulaire : 100 % protection des terres'), c: L('Anillos = 100%.', 'Anillos = 100%.', 'Rings = 100%.', 'Anneaux = 100 %.'), poles: [L('Pachtvertrag', 'Contrato de arrendamiento', 'Lease contract', 'Contrat de location'), L('Chakra-Pflege', 'Cuidado del chakra', 'Chakra care', 'Entretien du chakra'), L('Monitoring', 'Monitoreo', 'Monitoring', 'Surveillance')] },
      { ui: 'star_barometer', t: L('Wie sicher fühlst du den Boden in Pastaza? (1–5)', '¿Qué tan seguro sientes el suelo en Pastaza? (1–5)', 'How secure do you feel the land in Pastaza is? (1–5)', 'À quel point le sol de Pastaza te semble-t-il sûr ? (1–5)'), c: L('1–5 Sterne.', '1–5 estrellas.', '1–5 stars.', '1–5 étoiles.') },
      { ui: 'free_text', t: L('Warum zählt m² statt „Bäume“? (mín. 15 Zeichen)', '¿Por qué cuentan los m² y no los "árboles"? (mín. 15 car.)', 'Why do m² count instead of "trees"? (min. 15 chars)', 'Pourquoi compter des m² et pas des « arbres » ? (15 car. min)'), c: L('Freier Text.', 'Texto libre.', 'Free text.', 'Texte libre.'), min: 15 },
    ],
  },
  {
    id: 'f5e50000-0000-4000-8000-000000000303', code: '3.3', wave: 3, level: 3, cat: 'D', pillar: 'D',
    points: 16, referrer: 8, xp: { D: 30 }, buyIn: 8, cooldown: 72, sort: 13,
    title: L('3.3 Transparenz-Check: Wohin fließt dein erster Euro?', '3.3 Chequeo de transparencia: ¿a dónde va tu primer euro?', '3.3 Transparency check: where does your first euro go?', '3.3 Contrôle de transparence : où va ton premier euro ?'),
    subtitle: L('Welle 3 · Niveau 3', 'Ola 3 · Nivel 3', 'Wave 3 · Level 3', 'Vague 3 · Niveau 3'),
    desc: L('Jeder Euro hat ein Ziel im Topf-System. 16 P brutto, Buy-in 8 P → +8 P netto + 30 XP D.', 'Cada euro tiene un destino en el sistema de pozos. +8 P netos + 30 XP D.', 'Every euro has a destination in the pool system. +8 P net + 30 XP D.', 'Chaque euro a une destination dans le système de pots. +8 P nets + 30 XP D.'),
    extra: L('Topf A = direkte Wirkung, Topf B = Gegenfinanzierung.', 'Topf A = impacto directo, Topf B = cofinanciación.', 'Pot A = direct impact, pot B = counter-financing.', 'Pot A = impact direct, pot B = cofinancement.'),
    success: L('Transparenz bestätigt! +30 XP D.', '¡Transparencia confirmada! +30 XP D.', 'Transparency confirmed! +30 XP D.', 'Transparence confirmée ! +30 XP D.'),
    steps: [
      { ui: 'multiple_choice', t: L('Welche Töpfe gibt es? (alle zutreffenden)', '¿Qué pozos existen? (todas las correctas)', 'Which pots exist? (all that apply)', 'Quels pots existent ? (toutes les bonnes réponses)'), c: L('Mehrere Antworten.', 'Varias respuestas.', 'Multiple answers.', 'Plusieurs réponses.'), options: [L('Topf A — direkte ökologische Wirkung', 'Topf A — impacto ecológico directo', 'Pot A — direct ecological impact', 'Pot A — impact écologique direct'), L('Topf B — Gegenfinanzierung', 'Topf B — cofinanciación', 'Pot B — counter-financing', 'Pot B — cofinancement'), L('Topf C — Marketing', 'Topf C — marketing', 'Pot C — marketing', 'Pot C — marketing')] },
      { ui: 'percent_regulator', t: L('100% deines ersten Euros', '100% de tu primer euro', '100% of your first euro', '100 % de ton premier euro'), c: L('Summe exakt 100%.', 'Suma exacta 100%.', 'Sum exactly 100%.', 'Total exactement 100 %.'), poles: [L('Topf A Wirkung', 'Topf A impacto', 'Pot A impact', 'Pot A impact'), L('Topf B Gegenfinanzierung', 'Topf B cofinanciación', 'Pot B counter-financing', 'Pot B cofinancement'), L('Verwaltung', 'Administración', 'Administration', 'Administration')] },
      { ui: 'star_barometer', t: L('Wie transparent findest du das System? (1–5)', '¿Qué tan transparente es el sistema? (1–5)', 'How transparent do you find the system? (1–5)', 'À quel point le système te paraît-il transparent ? (1–5)'), c: L('1–5 Sterne.', '1–5 estrellas.', '1–5 stars.', '1–5 étoiles.') },
      { ui: 'two_phase_text', t: L('Co-Kreation: Transparenz, die du dir wünschst', 'Co-creación: la transparencia que deseas', 'Co-creation: the transparency you wish for', 'Co-création : la transparence que tu souhaites'), c: L('Phase 1 + Phase 2, mind. 15 Zeichen.', 'Fase 1 + Fase 2, mín. 15 caracteres.', 'Phase 1 + Phase 2, min. 15 chars.', 'Phase 1 + Phase 2, 15 caractères min.'), min: 15 },
    ],
  },
  {
    id: 'f5e50000-0000-4000-8000-000000000304', code: '3.4', wave: 3, level: 3, cat: 'A', pillar: 'A',
    points: 16, referrer: 8, xp: { A: 30 }, buyIn: 8, cooldown: 72, sort: 14,
    title: L('3.4 Klimabindung & „fliegende Flüsse"', '3.4 Vínculo climático y ríos voladores', '3.4 Climate bond & "flying rivers"', '3.4 Lien climatique et « rivières volantes »'),
    subtitle: L('Welle 3 · Niveau 3', 'Ola 3 · Nivel 3', 'Wave 3 · Level 3', 'Vague 3 · Niveau 3'),
    desc: L('Der Amazonas „regnet“ Feuchtigkeit ins Landesinnere. 16 P brutto, Buy-in 8 P → +8 P netto + 30 XP A.', 'El Amazonas "llueve" humedad hacia el interior. +8 P netos + 30 XP A.', 'The Amazon “rains” moisture inland. +8 P net + 30 XP A.', 'L’Amazonie « pleut » de l’humidité vers l’intérieur. +8 P nets + 30 XP A.'),
    extra: L('Aha-Impuls: Abholzung stört die fliegenden Flüsse — lokal spürbar.', 'Aha: la deforestación altera los ríos voladores — se siente localmente.', 'Aha: deforestation disrupts the flying rivers — felt locally.', 'Aha : la déforestation perturbe les rivières volantes — ressenti localement.'),
    success: L('Klima-Wissen verankert! +30 XP A.', '¡Conocimiento climático anclado! +30 XP A.', 'Climate knowledge anchored! +30 XP A.', 'Savoir climatique ancré ! +30 XP A.'),
    steps: [
      { ui: 'single_choice', t: L('Was sind „fliegende Flüsse"?', '¿Qué son los "ríos voladores"?', 'What are "flying rivers"?', 'Que sont les « rivières volantes » ?'), c: L('Wähle eine.', 'Elige una.', 'Choose one.', 'Choisis-en une.'), options: [L('Wasserdampf, den der Regenwald in die Region transportiert', 'Vapor de agua que el bosque transporta al interior', 'Water vapor the rainforest transports inland', 'Vapeur d’eau que la forêt transporte vers l’intérieur'), L('Flüsse, die fliegen können', 'Ríos que pueden volar', 'Rivers that can fly', 'Des rivières qui volent'), L('Wolken aus dem Meer', 'Nubes del mar', 'Clouds from the sea', 'Des nuages venus de la mer')] },
      { ui: 'circular_slider', t: L('Regler-Kreis: 100% Klimaschutz', 'Círculo: 100% acción climática', 'Circular: 100% climate action', 'Circulaire : 100 % action climatique'), c: L('Anillos = 100%.', 'Anillos = 100%.', 'Rings = 100%.', 'Anneaux = 100 %.'), poles: [L('Aufforstung', 'Reforestación', 'Reforestation', 'Reforestation'), L('Biochar', 'Biochar', 'Biochar', 'Biochar'), L('Schutz bestehender Wälder', 'Protección de bosques existentes', 'Protecting existing forests', 'Protection des forêts existantes')] },
      { ui: 'star_barometer', t: L('Wie stark ist dein Klimabild? (1–5)', '¿Qué tan fuerte es tu conexión climática? (1–5)', 'How strong is your climate connection? (1–5)', 'À quel point ton lien climatique est-il fort ? (1–5)'), c: L('1–5 Sterne.', '1–5 estrellas.', '1–5 stars.', '1–5 étoiles.') },
      { ui: 'free_text', t: L('Ein locally spürbarer Klimaeffekt (mín. 15 Zeichen)', 'Un efecto climático visible localmente (mín. 15 car.)', 'A locally felt climate effect (min. 15 chars)', 'Un effet climatique ressenti localement (15 car. min)'), c: L('Freier Text.', 'Texto libre.', 'Free text.', 'Texte libre.'), min: 15 },
    ],
  },
  {
    id: 'f5e50000-0000-4000-8000-000000000305', code: '3.5', wave: 3, level: 3, cat: 'C', pillar: 'C',
    points: 16, referrer: 8, xp: { C: 20, D: 10 }, buyIn: 8, cooldown: 72, sort: 15,
    title: L('3.5 Myzel-Metapher & Randi Randi', '3.5 Metáfora del micelio y Randi Randi', '3.5 The mycelium metaphor & Randi Randi', '3.5 La métaphore du mycélium & Randi Randi'),
    subtitle: L('Welle 3 · Niveau 3', 'Ola 3 · Nivel 3', 'Wave 3 · Level 3', 'Vague 3 · Niveau 3'),
    desc: L('Das Myzel verbindet, was oberirdisch getrennt scheint. 16 P brutto, Buy-in 8 P → +8 P netto + 30 XP (C/D).', 'El micelio conecta lo que en la superficie parece separado. +8 P netos + 30 XP (C/D).', 'The mycelium connects what seems separate above ground. +8 P net + 30 XP (C/D).', 'Le mycélium relie ce qui semble séparé en surface. +8 P nets + 30 XP (C/D).'),
    extra: L('Randi Randi = „wechselseitig": geben und nehmen im Gleichgewicht.', 'Randi Randi = "recíproco": dar y recibir en equilibrio.', 'Randi Randi = "reciprocal": giving and receiving in balance.', 'Randi Randi = « réciproque » : donner et recevoir en équilibre.'),
    success: L('Netzwerk-Verständnis! +30 XP (C/D).', '¡Comprensión de red! +30 XP (C/D).', 'Network insight! +30 XP (C/D).', 'Compréhension du réseau ! +30 XP (C/D).'),
    steps: [
      { ui: 'single_choice', t: L('Was beschreibt das Myzel am besten?', '¿Qué describe mejor al micelio?', 'What best describes the mycelium?', 'Que décrit le mieux le mycélium ?'), c: L('Wähle eine.', 'Elige una.', 'Choose one.', 'Choisis-en une.'), options: [L('Ein unterirdisches Netzwerk, das Nährstoffe teilt', 'Una red subterránea que comparte nutrientes', 'An underground network sharing nutrients', 'Un réseau souterrain qui partage les nutriments'), L('Ein einzelner Pilz', 'Un solo hongo', 'A single fungus', 'Un seul champignon'), L('Nur tote Materie', 'Solo materia muerta', 'Only dead matter', 'Seulement de la matière morte')] },
      { ui: 'percent_regulator', t: L('100% zwischen Geben und Nehmen (Randi Randi)', '100% entre dar y recibir (Randi Randi)', '100% between giving and receiving (Randi Randi)', '100 % entre donner et recevoir (Randi Randi)'), c: L('Summe exakt 100%.', 'Suma exacta 100%.', 'Sum exactly 100%.', 'Total exactement 100 %.'), poles: [L('Geben', 'Dar', 'Giving', 'Donner'), L('Nehmen', 'Recibir', 'Receiving', 'Recevoir'), L('Teilen', 'Compartir', 'Sharing', 'Partager')] },
      { ui: 'star_barometer', t: L('Wie verbunden fühlst du dich mit dem Myzel? (1–5)', '¿Qué tan conectado te sientes al micelio? (1–5)', 'How connected do you feel to the mycelium? (1–5)', 'À quel point te sens-tu connecté au mycélium ? (1–5)'), c: L('1–5 Sterne.', '1–5 estrellas.', '1–5 stars.', '1–5 étoiles.') },
      { ui: 'two_phase_text', t: L('Co-Kreation: eine Verbindung, die du stärken willst', 'Co-creación: un vínculo que quieres fortalecer', 'Co-creation: a bond you want to strengthen', 'Co-création : un lien que tu veux renforcer'), c: L('Phase 1 + Phase 2, mind. 15 Zeichen.', 'Fase 1 + Fase 2, mín. 15 caracteres.', 'Phase 1 + Phase 2, min. 15 chars.', 'Phase 1 + Phase 2, 15 caractères min.'), min: 15 },
    ],
  },
  {
    id: 'f5e50000-0000-4000-8000-000000000306', code: '3.6', wave: 3, level: 3, cat: 'D', pillar: 'D',
    points: 16, referrer: 8, xp: { D: 30 }, buyIn: 8, cooldown: 72, sort: 16,
    title: L('3.6 Datensicherheit & digitale Souveränität', '3.6 Seguridad de datos y soberanía digital', '3.6 Data security & digital sovereignty', '3.6 Sécurité des données & souveraineté numérique'),
    subtitle: L('Welle 3 · Niveau 3', 'Ola 3 · Nivel 3', 'Wave 3 · Level 3', 'Vague 3 · Niveau 3'),
    desc: L('Deine Daten gehören dir — nie Rohstoff von Konzernen. 16 P brutto, Buy-in 8 P → +8 P netto + 30 XP D.', 'Tus datos son tuyos. +8 P netos + 30 XP D.', 'Your data is yours. +8 P net + 30 XP D.', 'Tes données t’appartiennent. +8 P nets + 30 XP D.'),
    extra: L('Reforestal verkauft keine Nutzerdaten — technisch abgesichert (RLS).', 'Reforestal no vende datos — asegurado técnicamente (RLS).', 'Reforestal sells no user data — technically enforced (RLS).', 'Reforestal ne vend aucune donnée — garanti techniquement (RLS).'),
    success: L('Souveränität verstanden! +30 XP D.', '¡Soberanía comprendida! +30 XP D.', 'Sovereignty understood! +30 XP D.', 'Souveraineté comprise ! +30 XP D.'),
    steps: [
      { ui: 'multiple_choice', t: L('Was bedeutet digitale Souveränität? (alle zutreffenden)', '¿Qué significa soberanía digital? (todas las correctas)', 'What does digital sovereignty mean? (all that apply)', 'Que signifie la souveraineté numérique ? (toutes les bonnes réponses)'), c: L('Mehrere Antworten.', 'Varias respuestas.', 'Multiple answers.', 'Plusieurs réponses.'), options: [L('Selbstbestimmung über eigene Daten', 'Autodeterminación sobre tus datos', 'Self-determination over your data', 'Autodétermination sur tes données'), L('Keine Weitergabe an Konzerne', 'Sin cesión a corporaciones', 'No handing over to corporations', 'Aucune cession aux entreprises'), L('Datenverkauf ist Geschäftsmodell', 'Vender datos es el modelo de negocio', 'Selling data is the business model', 'Vendre les données est le modèle')] },
      { ui: 'star_barometer', t: L('Wie sicher fühlst du deine Daten bei uns? (1–5)', '¿Qué tan seguros sientes tus datos con nosotros? (1–5)', 'How safe do you feel your data is with us? (1–5)', 'À quel point tes données te semblent-elles en sécurité chez nous ? (1–5)'), c: L('1–5 Sterne.', '1–5 estrellas.', '1–5 stars.', '1–5 étoiles.') },
      { ui: 'circular_slider', t: L('Regler-Kreis: 100% Datenschutz', 'Círculo: 100% protección de datos', 'Circular: 100% data protection', 'Circulaire : 100 % protection des données'), c: L('Anillos = 100%.', 'Anillos = 100%.', 'Rings = 100%.', 'Anneaux = 100 %.'), poles: [L('Verschlüsselung', 'Cifrado', 'Encryption', 'Chiffrement'), L('RLS (Row Level Security)', 'RLS (seguridad por fila)', 'RLS (row level security)', 'RLS (sécurité par ligne)'), L('Kein Tracking', 'Sin rastreo', 'No tracking', 'Pas de pistage')] },
      { ui: 'free_text', t: L('Welche Daten sind dir besonders wichtig? (mín. 15 Zeichen)', '¿Qué datos te importan más? (mín. 15 car.)', 'Which data matters most to you? (min. 15 chars)', 'Quelles données comptent le plus pour toi ? (15 car. min)'), c: L('Freier Text.', 'Texto libre.', 'Free text.', 'Texte libre.'), min: 15 },
    ],
  },
  // ---------------- OLA 4 — Nivel 4 (Buy-In 5–10 P → 25 P brutos / +50 XP) ----------------
  {
    id: 'f5e50000-0000-4000-8000-000000000401', code: '4.1', wave: 4, level: 4, cat: 'D', pillar: 'D',
    points: 25, referrer: 10, xp: { D: 25, C: 25 }, buyIn: 10, cooldown: 96, sort: 21,
    title: L('4.1 Vertiefungs-Quest I: Das Flywheel & dein erster offizieller Vote', '4.1 Quest de profundización I: el flywheel y tu primer voto oficial', '4.1 Deepening Quest I: the flywheel & your first official vote', '4.1 Quête approfondie I : le volant d’inertie et ton premier vote officiel'),
    subtitle: L('Welle 4 · Niveau 4 · inkl. Governance-Aktion', 'Ola 4 · Nivel 4 · incl. acción de gobernanza', 'Wave 4 · Level 4 · incl. governance action', 'Vague 4 · Niveau 4 · incl. action de gouvernance'),
    desc: L('Das Flywheel dreht sich, wenn alle mitmachen. 25 P brutto, Buy-in 10 P → +15 P netto + 50 XP (D/C). Enthält eine Governance-Abstimmung.', 'La rueda gira cuando todos participan. 25 P brutos, buy-in 10 P → +15 P netos + 50 XP (D/C). Incluye voto de gobernanza.', 'The flywheel turns when everyone joins. 25 P gross, 10 P buy-in → +15 P net + 50 XP (D/C). Includes a governance vote.', 'La roue tourne quand tout le monde participe. 25 P bruts, buy-in 10 P → +15 P nets + 50 XP (D/C). Inclut un vote de gouvernance.'),
    extra: L('Cooldown 4 Tage — oder Buy-in 10 P (LIFO, 100% → Topf B). Mit Abo ab 4,99 €/Monat alles sofort offen.', 'Cooldown 4 días — o buy-in 10 P. Con suscripción desde 4,99 €/mes, todo abierto.', 'Cooldown 4 days — or 10 P buy-in. With subscription from €4.99/mo, everything open.', 'Cooldown 4 jours — ou buy-in 10 P. Avec abonnement dès 4,99 €/mois, tout est ouvert.'),
    success: L('Flywheel verstanden + Vote abgegeben! +50 XP (D/C).', '¡Flywheel entendido y voto emitido! +50 XP (D/C).', 'Flywheel understood + vote cast! +50 XP (D/C).', 'Flywheel compris + vote émis ! +50 XP (D/C).'),
    steps: [
      { ui: 'single_choice', t: L('Was treibt das Reforestal-Flywheel an?', '¿Qué impulsa el flywheel de Reforestal?', 'What drives the Reforestal flywheel?', 'Qu’est-ce qui entraîne le volant de Reforestal ?'), c: L('Wähle eine.', 'Elige una.', 'Choose one.', 'Choisis-en une.'), options: [L('Viele kleine Beiträge, die sich gegenseitig verstärken', 'Muchas pequeñas contribuciones que se refuerzan', 'Many small contributions reinforcing each other', 'Beaucoup de petites contributions qui se renforcent'), L('Ein einzelner Großspender', 'Un único gran donante', 'A single big donor', 'Un seul grand donateur'), L('Werbung allein', 'Solo publicidad', 'Advertising alone', 'La publicité seule')] },
      { ui: 'percent_regulator', t: L('100% Flywheel: Geben, Impact, Community', '100% flywheel: dar, impacto, comunidad', '100% flywheel: give, impact, community', '100 % volant : donner, impact, communauté'), c: L('Summe exakt 100%.', 'Suma exacta 100%.', 'Sum exactly 100%.', 'Total exactement 100 %.'), poles: [L('Geben', 'Dar', 'Giving', 'Donner'), L('Impact', 'Impacto', 'Impact', 'Impact'), L('Community', 'Comunidad', 'Community', 'Communauté')] },
      { ui: 'star_barometer', t: L('Wie bereit bist du für deinen offiziellen Vote? (1–5)', '¿Qué tan listo estás para tu voto oficial? (1–5)', 'How ready are you for your official vote? (1–5)', 'À quel point es-tu prêt pour ton vote officiel ? (1–5)'), c: L('1–5 Sterne.', '1–5 estrellas.', '1–5 stars.', '1–5 étoiles.') },
      { ui: 'two_phase_text', t: L('Co-Kreation + Governance: dein Votum-Begründung (mín. 15 Zeichen)', 'Co-creación + gobernanza: motivo de tu voto (mín. 15 car.)', 'Co-creation + governance: your vote rationale (min. 15 chars)', 'Co-création + gouvernance : motivation de ton vote (15 car. min)'), c: L('Phase 1 + Phase 2, mind. 15 Zeichen. Schließt die Governance-Aktion ab.', 'Fase 1 + Fase 2, mín. 15 caracteres. Completa la acción de gobernanza.', 'Phase 1 + Phase 2, min. 15 chars. Completes the governance action.', 'Phase 1 + Phase 2, 15 caractères min. Conclut l’action de gouvernance.'), min: 15 },
    ],
  },
  {
    id: 'f5e50000-0000-4000-8000-000000000402', code: '4.2', wave: 4, level: 4, cat: 'D', pillar: 'D',
    points: 25, referrer: 10, xp: { D: 30, A: 20 }, buyIn: 8, cooldown: 96, sort: 22,
    title: L('4.2 Vertiefungs-Quest II: Von der Kakaobohne in Pastaza zur feinen Schokolade', '4.2 Quest de profundización II: del grano de cacao en Pastaza al chocolate fino', '4.2 Deepening Quest II: from the cacao bean in Pastaza to fine chocolate', '4.2 Quête approfondie II : de la fève de cacao de Pastaza au chocolat fin'),
    subtitle: L('Welle 4 · Niveau 4', 'Ola 4 · Nivel 4', 'Wave 4 · Level 4', 'Vague 4 · Niveau 4'),
    desc: L('Vom Baum bis zur Tafel: faire Wertschöpfung in der Genossenschaft. 25 P brutto, Buy-in 8 P → +17 P netto + 50 XP (D/A).', 'Del árbol a la tableta: valor justo en la cooperativa. 25 P brutos, buy-in 8 P → +17 P netos + 50 XP (D/A).', 'From tree to bar: fair value in the cooperative. 25 P gross, 8 P buy-in → +17 P net + 50 XP (D/A).', 'De l’arbre à la tablette : valeur juste dans la coopérative. 25 P bruts, buy-in 8 P → +17 P nets + 50 XP (D/A).'),
    extra: L('Aha-Impuls: Kakao aus Agroforst statt Monokultur schmeckt anders — und ist ökologisch.', 'Aha: el cacao agroforestal sabe diferente — y es ecológico.', 'Aha: agroforestry cacao tastes different — and is ecological.', 'Aha : le cacao agroforestier a un autre goût — et est écologique.'),
    success: L('Wertschöpfungskette verstanden! +50 XP (D/A).', '¡Cadena de valor comprendida! +50 XP (D/A).', 'Value chain understood! +50 XP (D/A).', 'Chaîne de valeur comprise ! +50 XP (D/A).'),
    steps: [
      { ui: 'single_choice', t: L('Was macht Kakao aus dem Chakra anders?', '¿Qué hace diferente al cacao del chakra?', 'What makes chakra cacao different?', 'Qu’est-ce qui rend le cacao du chakra différent ?'), c: L('Wähle eine.', 'Elige una.', 'Choose one.', 'Choisis-en une.'), options: [L('Agroforst: Schattenbäume schützen Boden und Arten', 'Agroforestal: los árboles de sombra protegen suelo y especies', 'Agroforestry: shade trees protect soil and species', 'Agroforesterie : les arbres d’ombra protègent sol et espèces'), L('Monokultur für Maximalertrag', 'Monocultivo para máximo rendimiento', 'Monoculture for max yield', 'Monoculture pour le rendement max'), L('Chemischer Dünger', 'Fertilizante químico', 'Chemical fertilizer', 'Engrais chimique')] },
      { ui: 'circular_slider', t: L('Regler-Kreis: 100% faire Wertschöpfung', 'Círculo: 100% valor justo', 'Circular: 100% fair value', 'Circulaire : 100 % valeur équitable'), c: L('Anillos = 100%.', 'Anillos = 100%.', 'Rings = 100%.', 'Anneaux = 100 %.'), poles: [L('Bauernpreis', 'Precio al productor', 'Farmer price', 'Prix au producteur'), L('Verarbeitung vor Ort', 'Procesamiento local', 'Local processing', 'Transformation locale'), L('Direkthandel', 'Comercio directo', 'Direct trade', 'Commerce direct')] },
      { ui: 'star_barometer', t: L('Wie fair findest du die Kette? (1–5)', '¿Qué tan justa es la cadena? (1–5)', 'How fair is the chain? (1–5)', 'À quel point la chaîne est-elle équitable ? (1–5)'), c: L('1–5 Sterne.', '1–5 estrellas.', '1–5 stars.', '1–5 étoiles.') },
      { ui: 'free_text', t: L('Ein Produkt aus Pastaza, das du probieren willst (mín. 15 Zeichen)', 'Un producto de Pastaza que quieres probar (mín. 15 car.)', 'A Pastaza product you want to try (min. 15 chars)', 'Un produit de Pastaza que tu veux goûter (15 car. min)'), c: L('Freier Text.', 'Texto libre.', 'Free text.', 'Texte libre.'), min: 15 },
    ],
  },
  {
    id: 'f5e50000-0000-4000-8000-000000000403', code: '4.3', wave: 4, level: 4, cat: 'C', pillar: 'C',
    points: 25, referrer: 10, xp: { C: 35, D: 15 }, buyIn: 5, cooldown: 96, sort: 23,
    title: L('4.3 Vertiefungs-Quest III: Werte-Kompass + echter Land-Dollar-Impuls', '4.3 Quest de profundización III: brújula de valores + impulso real de Land-Dollar', '4.3 Deepening Quest III: values compass + real Land-Dollar impulse', '4.3 Quête approfondie III : boussole de valeurs + impulsion réelle de Land-Dollar'),
    subtitle: L('Welle 4 · Niveau 4 · wird bei persönlichem Link/Billete abgeschlossen', 'Ola 4 · Nivel 4 · se completa al generar/compartir enlace o vincular billete', 'Wave 4 · Level 4 · completes when sharing a personal link or linking a note', 'Vague 4 · Niveau 4 · se termine en partageant un lien ou en liant un billet'),
    desc: L('Teile einen Land-Dollar oder erstelle deinen persönlichen Link. 25 P brutto, Buy-in 5 P → +20 P netto + 50 XP (C/D).', 'Comparte un Land-Dollar o genera tu enlace personal. 25 P brutos, buy-in 5 P → +20 P netos + 50 XP (C/D).', 'Share a Land-Dollar or create your personal link. 25 P gross, 5 P buy-in → +20 P net + 50 XP (C/D).', 'Partage un Land-Dollar ou crée ton lien personnel. 25 P bruts, buy-in 5 P → +20 P nets + 50 XP (C/D).'),
    extra: L('Der Land-Dollar ist ein physisches Boden-Zertifikat — kein „Preis" im rechtlichen Sinn.', 'El Land-Dollar es un certificado físico de suelo — no un "precio" en sentido legal.', 'The Land-Dollar is a physical soil certificate — not a legal "price".', 'Le Land-Dollar est un certificat physique de sol — pas un « prix » au sens légal.'),
    success: L('Impuls geteilt! +50 XP (C/D).', '¡Impulso compartido! +50 XP (C/D).', 'Impulse shared! +50 XP (C/D).', 'Impulsion partagée ! +50 XP (C/D).'),
    steps: [
      { ui: 'percent_regulator', t: L('100% Werte-Kompass', '100% brújula de valores', '100% values compass', '100 % boussole de valeurs'), c: L('Summe exakt 100%.', 'Suma exacta 100%.', 'Sum exactly 100%.', 'Total exactement 100 %.'), poles: [L('Ökologie', 'Ecología', 'Ecology', 'Écologie'), L('Gemeinschaft', 'Comunidad', 'Community', 'Communauté'), L('Transparenz', 'Transparencia', 'Transparency', 'Transparence'), L('Langfristigkeit', 'Largo plazo', 'Long term', 'Long terme')] },
      { ui: 'single_choice', t: L('Aktion: Teile jetzt einen Land-Dollar / deinen Link', 'Acción: comparte ahora un Land-Dollar / tu enlace', 'Action: share a Land-Dollar / your link now', 'Action : partage maintenant un Land-Dollar / ton lien'), c: L('Bestätige die Aktion.', 'Confirma la acción.', 'Confirm the action.', 'Confirme l’action.'), options: [L('Ja, Link/Billete generiert oder geteilt', 'Sí, enlace/billete generado o compartido', 'Yes, link/note generated or shared', 'Oui, lien/billet généré ou partagé'), L('Noch nicht', 'Aún no', 'Not yet', 'Pas encore')] },
      { ui: 'star_barometer', t: L('Wie gut passt der Land-Dollar zu dir? (1–5)', '¿Qué tanto te representa el Land-Dollar? (1–5)', 'How well does the Land-Dollar represent you? (1–5)', 'À quel point le Land-Dollar te représente-t-il ? (1–5)'), c: L('1–5 Sterne.', '1–5 estrellas.', '1–5 stars.', '1–5 étoiles.') },
      { ui: 'two_phase_text', t: L('Co-Kreation: wen würdest du einladen? (mín. 15 Zeichen)', 'Co-creación: ¿a quién invitarías? (mín. 15 car.)', 'Co-creation: who would you invite? (min. 15 chars)', 'Co-création : qui inviterais-tu ? (15 car. min)'), c: L('Phase 1 + Phase 2, mind. 15 Zeichen.', 'Fase 1 + Fase 2, mín. 15 caracteres.', 'Phase 1 + Phase 2, min. 15 chars.', 'Phase 1 + Phase 2, 15 caractères min.'), min: 15 },
    ],
  },
  {
    id: 'f5e50000-0000-4000-8000-000000000404', code: '4.4', wave: 4, level: 4, cat: 'A', pillar: 'A',
    points: 25, referrer: 10, xp: { A: 35, C: 15 }, buyIn: 7, cooldown: 96, sort: 24,
    title: L('4.4 Vertiefungs-Quest IV: Was wächst auf meinem m²? Agroforst-Konfigurator', '4.4 Quest de profundización IV: ¿qué crece en mi m²? Configurador agroforestal', '4.4 Deepening Quest IV: what grows on my m²? Agroforestry configurator', '4.4 Quête approfondie IV : que pousse sur mon m² ? Configurateur agroforestier'),
    subtitle: L('Welle 4 · Niveau 4', 'Ola 4 · Nivel 4', 'Wave 4 · Level 4', 'Vague 4 · Niveau 4'),
    desc: L('Konfiguriere deinen Quadratmeter: Kakao, Banane, Yuca, Schattenbäume. 25 P brutto, Buy-in 7 P → +18 P netto + 50 XP (A/C).', 'Configura tu metro cuadrado: cacao, plátano, yuca, árboles de sombra. 25 P brutos, buy-in 7 P → +18 P netos + 50 XP (A/C).', 'Configure your square meter: cacao, banana, cassava, shade trees. 25 P gross, 7 P buy-in → +18 P net + 50 XP (A/C).', 'Configure ton mètre carré : cacao, banane, manioc, arbres d’ombrage. 25 P bruts, buy-in 7 P → +18 P nets + 50 XP (A/C).'),
    extra: L('Jeder m² ist ein eigener kleiner Chakra-Entwurf.', 'Cada m² es un pequeño diseño de chakra.', 'Each m² is its own small chakra design.', 'Chaque m² est son propre petit design de chakra.'),
    success: L('Agroforst konfiguriert! +50 XP (A/C).', '¡Agroforestería configurada! +50 XP (A/C).', 'Agroforestry configured! +50 XP (A/C).', 'Agroforesterie configurée ! +50 XP (A/C).'),
    steps: [
      { ui: 'multiple_choice', t: L('Welche Pflanzen passen in einen Chakra? (alle zutreffenden)', '¿Qué plantas caben en un chakra? (todas las correctas)', 'Which plants fit in a chakra? (all that apply)', 'Quelles plantes entrent dans un chakra ? (toutes les bonnes réponses)'), c: L('Mehrere Antworten.', 'Varias respuestas.', 'Multiple answers.', 'Plusieurs réponses.'), options: [L('Kakao (Schatten liebend)', 'Cacao (amante de la sombra)', 'Cacao (shade loving)', 'Cacao (amateur d’ombre)'), L('Banane / Plátano', 'Plátano', 'Banana / plantain', 'Banane / plantain'), L('Yuca / Maniok', 'Yuca / mandioca', 'Cassava', 'Manioc'), L('Alleinige Rasenfläche', 'Césped solo', 'Lone lawn', 'Pelouse seule')] },
      { ui: 'circular_slider', t: L('Regler-Kreis: 100% dein m²', 'Círculo: 100% tu m²', 'Circular: 100% your m²', 'Circulaire : 100 % ton m²'), c: L('Anillos = 100%.', 'Anillos = 100%.', 'Rings = 100%.', 'Anneaux = 100 %.'), poles: [L('Kakao', 'Cacao', 'Cacao', 'Cacao'), L('Obstbäume', 'Árboles frutales', 'Fruit trees', 'Arbres fruitiers'), L('Yuca & Kräuter', 'Yuca y hierbas', 'Cassava & herbs', 'Manioc & herbes'), L('Schattenbäume', 'Árboles de sombra', 'Shade trees', 'Arbres d’ombrage')] },
      { ui: 'star_barometer', t: L('Wie Vorfreude auf deinen m²? (1–5)', '¿Cuánta ilusión por tu m²? (1–5)', 'How excited are you about your m²? (1–5)', 'À quel point ton m² t’enthousiasme-t-il ? (1–5)'), c: L('1–5 Sterne.', '1–5 estrellas.', '1–5 stars.', '1–5 étoiles.') },
      { ui: 'two_phase_text', t: L('Co-Kreation: dein Traum-Chakra (mín. 15 Zeichen)', 'Co-creación: tu chakra soñado (mín. 15 car.)', 'Co-creation: your dream chakra (min. 15 chars)', 'Co-création : ton chakra rêvé (15 car. min)'), c: L('Phase 1 + Phase 2, mind. 15 Zeichen.', 'Fase 1 + Fase 2, mín. 15 caracteres.', 'Phase 1 + Phase 2, min. 15 chars.', 'Phase 1 + Phase 2, 15 caractères min.'), min: 15 },
    ],
  },
  // ---------------- Catálogo complementario ----------------
  {
    id: 'f5e50000-0000-4000-8000-000000000013', code: 'CAT.13', wave: 2, level: 3, cat: 'C', pillar: 'C',
    points: 10, referrer: 5, xp: { C: 25 }, buyIn: 0, cooldown: 0, sort: 31,
    title: L('13 Gilden & Zünfte — Handwerk in der Community', '13 Gremios y oficios — artesanía en la comunidad', '13 Guilds & crafts — artisanry in the community', '13 Guildes & métiers — artisanat dans la communauté'),
    subtitle: L('Katalog-Mission', 'Misión de catálogo', 'Catalog mission', 'Mission de catalogue'),
    desc: L('Gremien organisieren Handwerk und Wissen. +10 P, +25 XP C.', 'Los gremios organizan oficio y saber. +10 P, +25 XP C.', 'Guilds organize craft and knowledge. +10 P, +25 XP C.', 'Les guildes organisent métier et savoir. +10 P, +25 XP C.'),
    extra: L('Vom Schreiner bis zur Hebamme — alle haben Platz.', 'Del carpintero a la partera — todos caben.', 'From carpenter to midwife — everyone fits.', 'Du menuisier à la sage-femme — tout le monde a sa place.'),
    success: L('Gilde erkannt! +25 XP C.', '¡Gremio reconocido! +25 XP C.', 'Guild recognized! +25 XP C.', 'Guilde reconnue ! +25 XP C.'),
    steps: [
      { ui: 'single_choice', t: L('Was ist ein Gilde-Ziel?', '¿Cuál es la meta de un gremio?', 'What is a guild’s goal?', 'Quel est le but d’une guilde ?'), c: L('Wähle eine.', 'Elige una.', 'Choose one.', 'Choisis-en une.'), options: [L('Wissen und Handwerk gemeinsam teilen', 'Compartir saber y oficio', 'Share knowledge and craft', 'Partager savoir et métier'), L('Wettbewerb untereinander', 'Competir entre ellos', 'Compete with each other', 'Se concurrencer'), L('Geheimnisse bewahren', 'Guardar secretos', 'Keep secrets', 'Garder des secrets')] },
      { ui: 'star_barometer', t: L('Wie wichtig ist Handwerk für dich? (1–5)', '¿Qué importancia tiene la artesanía para ti? (1–5)', 'How important is craftsmanship to you? (1–5)', 'Quelle importance a l’artisanat pour toi ? (1–5)'), c: L('1–5 Sterne.', '1–5 estrellas.', '1–5 stars.', '1–5 étoiles.') },
      { ui: 'percent_regulator', t: L('100% Community-Handwerk', '100% oficio comunitario', '100% community craft', '100 % artisanat communautaire'), c: L('Summe 100%.', 'Suma 100%.', 'Sum 100%.', 'Total 100 %.'), poles: [L('Lehren', 'Enseñar', 'Teaching', 'Enseigner'), L('Lernen', 'Aprender', 'Learning', 'Apprendre'), L('Tauschen', 'Trueque', 'Barter', 'Troquer')] },
      { ui: 'free_text', t: L('Ein Handwerk, das du lernen willst (mín. 15 Zeichen)', 'Un oficio que quieras aprender (mín. 15 car.)', 'A craft you want to learn (min. 15 chars)', 'Un métier que tu veux apprendre (15 car. min)'), c: L('Freier Text.', 'Texto libre.', 'Free text.', 'Texte libre.'), min: 15 },
    ],
  },
  {
    id: 'f5e50000-0000-4000-8000-000000000018', code: 'CAT.18', wave: 2, level: 3, cat: 'A', pillar: 'A',
    points: 10, referrer: 5, xp: { A: 25 }, buyIn: 0, cooldown: 0, sort: 32,
    title: L('18 CO₂ & Biochar — messbarer Klimaschutz', '18 CO₂ y biochar — clima medible', '18 CO₂ & biochar — measurable climate action', '18 CO₂ & biochar — climat mesurable'),
    subtitle: L('Katalog-Mission', 'Misión de catálogo', 'Catalog mission', 'Mission de catalogue'),
    desc: L('Biochar macht CO₂-Bindung sichtbar und dauerhaft. +10 P, +25 XP A.', 'El biochar hace visible y durable el CO₂ fijado. +10 P, +25 XP A.', 'Biochar makes CO₂ binding visible and durable. +10 P, +25 XP A.', 'Le biochar rend la fixation de CO₂ visible et durable. +10 P, +25 XP A.'),
    extra: L('1 dm² gesunder Boden kann über Jahrzehnte Kohlenstoff speichern.', '1 dm² de suelo sano puede almacenar carbono durante décadas.', '1 dm² of healthy soil can store carbon for decades.', '1 dm² de sol sain peut stocker du carbone pendant des décennies.'),
    success: L('CO₂-Blick geschärft! +25 XP A.', '¡Mira del CO₂ afinada! +25 XP A.', 'CO₂ vision sharpened! +25 XP A.', 'Vision du CO₂ aiguisée ! +25 XP A.'),
    steps: [
      { ui: 'single_choice', t: L('Wie lange bleibt Biochar-Kohlenstoff im Boden?', '¿Cuánto dura el carbono del biochar en el suelo?', 'How long does biochar carbon stay in soil?', 'Combien de temps le carbone du biochar reste-t-il dans le sol ?'), c: L('Wähle eine.', 'Elige una.', 'Choose one.', 'Choisis-en une.'), options: [L('Jahrhunderte', 'Siglos', 'Centuries', 'Des siècles'), L('Ein paar Wochen', 'Unas semanas', 'A few weeks', 'Quelques semaines'), L('Nur Tage', 'Solo días', 'Only days', 'Seulement des jours')] },
      { ui: 'circular_slider', t: L('Regler-Kreis: 100% Klimaschutz-Mix', 'Círculo: 100% mix climático', 'Circular: 100% climate mix', 'Circulaire : 100 % mix climatique'), c: L('Anillos = 100%.', 'Anillos = 100%.', 'Rings = 100%.', 'Anneaux = 100 %.'), poles: [L('Biochar', 'Biochar', 'Biochar', 'Biochar'), L('Bäume', 'Árboles', 'Trees', 'Arbres'), L('Moorschutz', 'Protección de turberas', 'Peatland protection', 'Protection des tourbières')] },
      { ui: 'star_barometer', t: L('Wie motiviert bist du vom CO₂-Fortschritt? (1–5)', '¿Cuánto te motiva el avance de CO₂? (1–5)', 'How motivated are you by CO₂ progress? (1–5)', 'À quel point es-tu motivé par les progrès de CO₂ ? (1–5)'), c: L('1–5 Sterne.', '1–5 estrellas.', '1–5 stars.', '1–5 étoiles.') },
      { ui: 'free_text', t: L('Dein CO₂-Vorhaben (mín. 15 Zeichen)', 'Tu propósito de CO₂ (mín. 15 car.)', 'Your CO₂ intention (min. 15 chars)', 'Ton intention CO₂ (15 car. min)'), c: L('Freier Text.', 'Texto libre.', 'Free text.', 'Texte libre.'), min: 15 },
    ],
  },
  {
    id: 'f5e50000-0000-4000-8000-000000000019', code: 'CAT.19', wave: 2, level: 3, cat: 'D', pillar: 'D',
    points: 10, referrer: 5, xp: { D: 25 }, buyIn: 0, cooldown: 0, sort: 33,
    title: L('19 Prüfungsverband — Qualität, der du vertraust', '19 Asociación de verificación — calidad en la que confías', '19 Audit association — quality you can trust', '19 Association de vérification — une qualité de confiance'),
    subtitle: L('Katalog-Mission', 'Misión de catálogo', 'Catalog mission', 'Mission de catalogue'),
    desc: L('Externe Prüfung macht Versprechen überprüfbar. +10 P, +25 XP D.', 'La auditoría externa hace verificables las promesas. +10 P, +25 XP D.', 'External audit makes promises verifiable. +10 P, +25 XP D.', 'L’audit externe rend les promesses vérifiables. +10 P, +25 XP D.'),
    extra: L('Transparenz ohne Prüfung bleibt Behauptung.', 'La transparencia sin auditoría es una afirmación.', 'Transparency without audit remains a claim.', 'La transparence sans audit reste une affirmation.'),
    success: L('Prüfblick geschärft! +25 XP D.', '¡Ojo de auditoría afinado! +25 XP D.', 'Audit eye sharpened! +25 XP D.', 'Œil d’audit aiguisé ! +25 XP D.'),
    steps: [
      { ui: 'single_choice', t: L('Warum externe Prüfung?', '¿Por qué auditoría externa?', 'Why external audit?', 'Pourquoi un audit externe ?'), c: L('Wähle eine.', 'Elige una.', 'Choose one.', 'Choisis-en une.'), options: [L('Unabhängige Kontrolle der Versprechen', 'Control independiente de las promesas', 'Independent check of promises', 'Contrôle indépendant des promesses'), L('Nur Marketing', 'Solo marketing', 'Marketing only', 'Seulement du marketing'), L('Um Kosten zu sparen', 'Para ahorrar costes', 'To save costs', 'Pour économiser des coûts')] },
      { ui: 'star_barometer', t: L('Wie wichtig ist dir unabhängige Prüfung? (1–5)', '¿Qué importancia tiene la auditoría independiente? (1–5)', 'How important is independent audit to you? (1–5)', 'Quelle importance a l’audit indépendant pour toi ? (1–5)'), c: L('1–5 Sterne.', '1–5 estrellas.', '1–5 stars.', '1–5 étoiles.') },
      { ui: 'percent_regulator', t: L('100% Vertrauen', '100% confianza', '100% trust', '100 % confiance'), c: L('Summe 100%.', 'Suma 100%.', 'Sum 100%.', 'Total 100 %.'), poles: [L('Transparenz', 'Transparencia', 'Transparency', 'Transparence'), L('Prüfung', 'Auditoría', 'Audit', 'Audit'), L('Community-Feedback', 'Opinión comunitaria', 'Community feedback', 'Avis de la communauté')] },
      { ui: 'two_phase_text', t: L('Co-Kreation: was sollte geprüft werden? (mín. 15 Zeichen)', 'Co-creación: ¿qué debería auditarse? (mín. 15 car.)', 'Co-creation: what should be audited? (min. 15 chars)', 'Co-création : que faudrait-il auditer ? (15 car. min)'), c: L('Phase 1 + Phase 2, mind. 15 Zeichen.', 'Fase 1 + Fase 2, mín. 15 caracteres.', 'Phase 1 + Phase 2, min. 15 chars.', 'Phase 1 + Phase 2, 15 caractères min.'), min: 15 },
    ],
  },
  {
    id: 'f5e50000-0000-4000-8000-000000000020', code: 'CAT.20', wave: 2, level: 2, cat: 'D', pillar: 'D',
    points: 10, referrer: 5, xp: { D: 15, C: 10 }, buyIn: 0, cooldown: 0, sort: 34,
    title: L('20 Nachhaltiger Konsum — Shop der Genossenschaft', '20 Consumo sostenible — tienda de la cooperativa', '20 Sustainable consumption — the cooperative shop', '20 Consommation durable — la boutique de la coopérative'),
    subtitle: L('Katalog-Mission', 'Misión de catálogo', 'Catalog mission', 'Mission de catalogue'),
    desc: L('Jeder Kauf im Shop stärkt regionale Kreisläufe. +10 P, +15 XP D, +10 XP C.', 'Cada compra en la tienda fortalece los circuitos regionales. +10 P, +15 XP D, +10 XP C.', 'Every shop purchase strengthens regional cycles. +10 P, +15 XP D, +10 XP C.', 'Chaque achat à la boutique renforce les circuits régionaux. +10 P, +15 XP D, +10 XP C.'),
    extra: L('Bewusster Konsum ist aktive Klima- und Sozialpolitik.', 'Consumir con conciencia es política climática y social activa.', 'Mindful consumption is active climate and social policy.', 'Consommer en conscience est un acte politique climatique et social.'),
    success: L('Konsum-Bewusstsein! +25 XP (D/C).', '¡Conciencia de consumo! +25 XP (D/C).', 'Consumption awareness! +25 XP (D/C).', 'Conscience de consommation ! +25 XP (D/C).'),
    steps: [
      { ui: 'single_choice', t: L('Was zeichnet nachhaltigen Konsum aus?', '¿Qué caracteriza el consumo sostenible?', 'What defines sustainable consumption?', 'Qu’est-ce qui caractérise la consommation durable ?'), c: L('Wähle eine.', 'Elige una.', 'Choose one.', 'Choisis-en une.'), options: [L('Regionale, faire Produkte mit kurzer Kette', 'Productos regionales, justos y de cadena corta', 'Regional, fair products with short chains', 'Produits régionaux, équitables, à chaîne courte'), L('Das Billigste, egal woher', 'Lo más barato, venga de donde venga', 'The cheapest, no matter where from', 'Le moins cher, d’où que ce soit'), L('Nur Online-Marktplätze', 'Solo mercados en línea', 'Online marketplaces only', 'Seulement les places en ligne')] },
      { ui: 'star_barometer', t: L('Wie bewusst kaufst du ein? (1–5)', '¿Qué tan consciente compras? (1–5)', 'How mindfully do you shop? (1–5)', 'À quel point fais-tu tes achats en conscience ? (1–5)'), c: L('1–5 Sterne.', '1–5 estrellas.', '1–5 stars.', '1–5 étoiles.') },
      { ui: 'circular_slider', t: L('Regler-Kreis: 100% dein Konsum', 'Círculo: 100% tu consumo', 'Circular: 100% your shopping', 'Circulaire : 100 % tes achats'), c: L('Anillos = 100%.', 'Anillos = 100%.', 'Rings = 100%.', 'Anneaux = 100 %.'), poles: [L('Regional', 'Regional', 'Regional', 'Régional'), L('Fair', 'Justo', 'Fair', 'Équitable'), L('Saisonal', 'De temporada', 'Seasonal', 'De saison')] },
      { ui: 'free_text', t: L('Ein Produkt, das du bewusst kaufst (mín. 15 Zeichen)', 'Un producto que compras con conciencia (mín. 15 car.)', 'A product you buy mindfully (min. 15 chars)', 'Un produit que tu achètes en conscience (15 car. min)'), c: L('Freier Text.', 'Texto libre.', 'Free text.', 'Texte libre.'), min: 15 },
    ],
  },
  {
    id: 'f5e50000-0000-4000-8000-000000000022', code: 'CAT.22', wave: 2, level: 2, cat: 'A', pillar: 'A',
    points: 15, referrer: 5, xp: { A: 30 }, buyIn: 0, cooldown: 0, sort: 35,
    title: L('22 Der erste volle m²', '22 El primer m² completo', '22 The first full m²', '22 Le premier m² complet'),
    subtitle: L('Katalog-Mission', 'Misión de catálogo', 'Catalog mission', 'Mission de catalogue'),
    desc: L('Ein kompletter m² ist mehr als 100 dm² — er ist ein Versprechen. +15 P, +30 XP A.', 'Un m² completo es más que 100 dm²: es una promesa. +15 P, +30 XP A.', 'A full m² is more than 100 dm² — it is a promise. +15 P, +30 XP A.', 'Un m² complet, c’est plus que 100 dm² : c’est une promesse. +15 P, +30 XP A.'),
    extra: L('Jeder m² wird im Kataster sichtbar — dein Boden-Zertifikat.', 'Cada m² es visible en el catastro — tu certificado de suelo.', 'Every m² is visible in the cadastre — your soil certificate.', 'Chaque m² est visible au cadastre — ton certificat de sol.'),
    success: L('Erster m² gemeistert! +30 XP A.', '¡Primer m² logrado! +30 XP A.', 'First m² mastered! +30 XP A.', 'Premier m² réussi ! +30 XP A.'),
    steps: [
      { ui: 'single_choice', t: L('Was macht einen „vollen m²" aus?', '¿Qué hace "completo" a un m²?', 'What makes a "full m²"?', 'Qu’est-ce qui rend un m² « complet » ?'), c: L('Wähle eine.', 'Elige una.', 'Choose one.', 'Choisis-en une.'), options: [L('Gesichertes, vermessenes, bepflanztes Land', 'Tierra asegurada, medida y plantada', 'Secured, measured, planted land', 'Terre sécurisée, mesurée et plantée'), L('Nur ein Kaufbeleg', 'Solo un recibo de compra', 'Just a purchase receipt', 'Seulement un reçu d’achat'), L('Ein Foto', 'Una foto', 'A photo', 'Une photo')] },
      { ui: 'percent_regulator', t: L('100% deines m²', '100% de tu m²', '100% of your m²', '100 % de ton m²'), c: L('Summe 100%.', 'Suma 100%.', 'Sum 100%.', 'Total 100 %.'), poles: [L('Bepflanzt', 'Plantado', 'Planted', 'Planté'), L('Geschützt', 'Protegido', 'Protected', 'Protégé'), L('Dokumentiert', 'Documentado', 'Documented', 'Documenté')] },
      { ui: 'star_barometer', t: L('Wie stolz bist du auf deinen m²? (1–5)', '¿Qué tan orgulloso estás de tu m²? (1–5)', 'How proud are you of your m²? (1–5)', 'À quel point es-tu fier de ton m² ? (1–5)'), c: L('1–5 Sterne.', '1–5 estrellas.', '1–5 stars.', '1–5 étoiles.') },
      { ui: 'two_phase_text', t: L('Co-Kreation: Plan für deinen m² (mín. 15 Zeichen)', 'Co-creación: plan para tu m² (mín. 15 car.)', 'Co-creation: plan for your m² (min. 15 chars)', 'Co-création : plan pour ton m² (15 car. min)'), c: L('Phase 1 + Phase 2, mind. 15 Zeichen.', 'Fase 1 + Fase 2, mín. 15 caracteres.', 'Phase 1 + Phase 2, min. 15 chars.', 'Phase 1 + Phase 2, 15 caractères min.'), min: 15 },
    ],
  },
  {
    id: 'f5e50000-0000-4000-8000-000000000023', code: 'CAT.23', wave: 2, level: 2, cat: 'C', pillar: 'C',
    points: 10, referrer: 5, xp: { C: 20, D: 5 }, buyIn: 0, cooldown: 0, sort: 36,
    title: L('23 Feedback-Kultur & Anastomose', '23 Cultura de feedback y anastomosis', '23 Feedback culture & anastomosis', '23 Culture du feedback & anastomose'),
    subtitle: L('Katalog-Mission', 'Misión de catálogo', 'Catalog mission', 'Mission de catalogue'),
    desc: L('Ehrliches Feedback und der digitale Handschlag (Anastomose) halten das Myzel gesund. +10 P, +20 XP C, +5 XP D.', 'El feedback honesto y el apretón digital (anastomosis) mantienen sano el micelio. +10 P, +20 XP C, +5 XP D.', 'Honest feedback and the digital handshake (anastomosis) keep the mycelium healthy. +10 P, +20 XP C, +5 XP D.', 'Un feedback honnête et la poignée de main numérique (anastomose) gardent le mycélium en bonne santé. +10 P, +20 XP C, +5 XP D.'),
    extra: L('Anastomose = 60 s Scan + Sicherheitsfrage nach 60 s, ab Community-Level 4.', 'Anastomosis = escaneo de 60 s + pregunta de seguridad, desde Nivel C 4.', 'Anastomosis = 60 s scan + security challenge, from Community level 4.', 'Anastomose = scan de 60 s + question de sécurité, dès le niveau C 4.'),
    success: L('Feedback-Kultur gelebt! +25 XP (C/D).', '¡Cultura de feedback vivida! +25 XP (C/D).', 'Feedback culture lived! +25 XP (C/D).', 'Culture du feedback vécue ! +25 XP (C/D).'),
    steps: [
      { ui: 'single_choice', t: L('Was ist die Anastomose?', '¿Qué es la anastomosis?', 'What is anastomosis?', 'Qu’est-ce que l’anastomose ?'), c: L('Wähle eine.', 'Elige una.', 'Choose one.', 'Choisis-en une.'), options: [L('Digitaler Handschlag per QR-Scan (60 s) zwischen Mitgliedern', 'Apretón de manos digital por QR (60 s) entre socios', 'Digital handshake via QR scan (60 s) between members', 'Poignée de main numérique par scan QR (60 s) entre membres'), L('Ein normales Like', 'Un like normal', 'A normal like', 'Un simple like'), L('Ein E-Mail-Newsletter', 'Un boletín por correo', 'An email newsletter', 'Une newsletter par e-mail')] },
      { ui: 'star_barometer', t: L('Wie offen bist du für ehrliches Feedback? (1–5)', '¿Qué tan abierto estás al feedback honesto? (1–5)', 'How open are you to honest feedback? (1–5)', 'À quel point es-tu ouvert aux retours honnêtes ? (1–5)'), c: L('1–5 Sterne.', '1–5 estrellas.', '1–5 stars.', '1–5 étoiles.') },
      { ui: 'percent_regulator', t: L('100% Feedback-Kultur', '100% cultura de feedback', '100% feedback culture', '100 % culture du feedback'), c: L('Summe 100%.', 'Suma 100%.', 'Sum 100%.', 'Total 100 %.'), poles: [L('Geben', 'Dar', 'Giving', 'Donner'), L('Annehmen', 'Recibir', 'Receiving', 'Recevoir'), L('Weitergeben', 'Pasar', 'Passing on', 'Transmettre')] },
      { ui: 'free_text', t: L('Feedback, das du zuletzt bekommen hast (mín. 15 Zeichen)', 'Un feedback que recibiste (mín. 15 car.)', 'Feedback you last received (min. 15 chars)', 'Un feedback que tu as reçu (15 car. min)'), c: L('Freier Text.', 'Texto libre.', 'Free text.', 'Texte libre.'), min: 15 },
    ],
  },
  // ---------------- D2D — Der Ehrenkodex-Quest ----------------
  {
    id: 'd2d00000-0000-4000-8000-000000000001', code: 'D2D.0', wave: 2, level: 3, cat: 'C', pillar: 'C',
    points: 15, referrer: 0, xp: { C: 30 }, buyIn: 0, cooldown: 0, sort: 40,
    title: L('Der Ehrenkodex-Quest — Feld-Pionier D2D', 'La Quest del Código de Honor — Pionero de campo D2D', 'The Code of Honour Quest — D2D field pioneer', 'La Quête du Code d’honneur — pionnier de champ D2D'),
    subtitle: L('Deutsche Naturwertberatung · Micro-Zertifizierung', 'Deutsche Naturwertberatung · Micro-certificación', 'Deutsche Naturwertberatung · micro-certification', 'Deutsche Naturwertberatung · micro-certification'),
    desc: L('Regeln §§ 55/56 GewO, striktes Verbot von „Preis/Gewinn“ (stattdessen „versiegeltes Boden-Zertifikat / Bürger-Kontingent“) und der 30-Sekunden-Filter mit 2 Ja/Nein-Fragen. Abschluss: freier Text ≥ 15 Zeichen → +15 P + 30 XP C.', 'Reglas §§ 55/56 GewO, prohibición estricta de "precio/ganancia" (en su lugar "certificado de suelo sellado / contingente ciudadano") y filtro de 30 s con 2 preguntas sí/no. Cierre: texto libre ≥ 15 caracteres → +15 P + 30 XP C.', 'Rules §§ 55/56 GewO, strict ban on "price/profit" (use "sealed soil certificate / citizen quota") and the 30-second filter with 2 yes/no questions. Finish: free text ≥ 15 chars → +15 P + 30 XP C.', 'Règles §§ 55/56 GewO, interdiction stricte de « prix/profit » (utiliser « certificat de sol scellé / contingent citoyen ») et filtre de 30 s à 2 questions oui/non. Fin : texte libre ≥ 15 caractères → +15 P + 30 XP C.'),
    extra: L('⚖️ Rechtshinweis: Nach §§ 55/56 GewO darf im D2D-Vertrieb nicht von „Preis" oder „Gewinn“ gesprochen werden.', '⚖️ Aviso legal: según §§ 55/56 GewO no se puede hablar de "precio" ni "ganancia" en la venta D2D.', '⚖️ Legal note: under §§ 55/56 GewO you must not speak of "price" or "profit" in D2D sales.', '⚖️ Mention légale : selon les §§ 55/56 GewO, il est interdit de parler de « prix » ou « profit » dans la vente D2D.'),
    success: L('Ehrenkodex bestanden! +15 P, +30 XP C. Jetzt certify_field_pioneer möglich.', '¡Código de honor superado! +15 P, +30 XP C. Ya puedes certificarte.', 'Code of honour passed! +15 P, +30 XP C. You can now certify.', 'Code d’honneur réussi ! +15 P, +30 XP C. Tu peux maintenant te certifier.'),
    steps: [
      { ui: 'single_choice', t: L('§§ 55/56 GewO — worum geht es beim Strukturvertrieb?', '§§ 55/56 GewO — ¿de qué trata la venta directa estructurada?', '§§ 55/56 GewO — what is structured direct sales about?', '§§ 55/56 GewO — de quoi parle la vente directe structurée ?'), c: L('Wähle die korrekte Regel.', 'Elige la norma correcta.', 'Choose the correct rule.', 'Choisis la bonne règle.'), options: [L('Verbot irreführender Versprechen; klare Regeln für Heimvertrieb', 'Prohibición de promesas engañosas; reglas claras de venta a domicilio', 'Ban on misleading promises; clear rules for doorstep sales', 'Interdiction des promesses trompeuses ; règles claires de vente à domicile'), L('Alles ist erlaubt, Hauptsache Umsatz', 'Todo vale con tal de vender', 'Anything goes as long as you sell', 'Tout est permis tant qu’on vend'), L('Nur Online-Verkauf ist erlaubt', 'Solo se permite la venta en línea', 'Only online sales allowed', 'Seule la vente en ligne est autorisée')] },
      { ui: 'single_choice', t: L('Welche Begriffe sind im D2D-Vertrieb STRENG VERBOTEN?', '¿Qué términos están ESTRICTAMENTE PROHIBIDOS en la venta D2D?', 'Which terms are STRICTLY FORBIDDEN in D2D sales?', 'Quels termes sont STRICTEMENT INTERDITS dans la vente D2D ?'), c: L('Ersetze sie durch „versiegeltes Boden-Zertifikat / Bürger-Kontingent“.', 'Sustitúyelos por "certificado de suelo sellado / contingente ciudadano".', 'Replace them with "sealed soil certificate / citizen quota".', 'Remplace-les par « certificat de sol scellé / contingent citoyen ».'), options: [L('„Preis“ und „Gewinn“', '"Precio" y "ganancia"', '"Price" and "profit"', '« Prix » et « profit »'), L('„Boden“ und „Zertifikat“', '"Suelo" y "certificado"', '"Soil" and "certificate"', '« Sol » et « certificat »'), L('„Mitglied“ und „Community“', '"Socio" y "comunidad"', '"Member" and "community"', '« Membre » et « communauté »')] },
      { ui: 'single_choice', t: L('30-Sekunden-Filter: Frage 1 — „Darf ich von „Preis/Gewinn“ sprechen?“ (Ja/Nein) · Frage 2 — „Ist das Boden-Zertifikat ein Bürger-Kontingent?“ (Ja/Nein)', 'Filtro de 30 s: Pregunta 1 — "¿Puedo hablar de "precio/ganancia"?" (Sí/No) · Pregunta 2 — "¿El certificado de suelo es un contingente ciudadano?" (Sí/No)', '30-second filter: Q1 — "May I speak of "price/profit"?" (Yes/No) · Q2 — "Is the soil certificate a citizen quota?" (Yes/No)', 'Filtre de 30 s : Q1 — « Puis-je parler de « prix/profit » ? » (Oui/Non) · Q2 — « Le certificat de sol est-il un contingent citoyen ? » (Oui/Non)'), c: L('Richtige Antworten: Nein, Ja.', 'Respuestas correctas: No, Sí.', 'Correct answers: No, Yes.', 'Bonnes réponses : Non, Oui.'), options: [L('Frage 1: Nein · Frage 2: Ja', 'Pregunta 1: No · Pregunta 2: Sí', 'Q1: No · Q2: Yes', 'Q1 : Non · Q2 : Oui'), L('Frage 1: Ja · Frage 2: Nein', 'Pregunta 1: Sí · Pregunta 2: No', 'Q1: Yes · Q2: No', 'Q1 : Oui · Q2 : Non'), L('Beides Ja', 'Ambas Sí', 'Both Yes', 'Toutes deux Oui')] },
      { ui: 'free_text', t: L('Dein 30-Sekunden-Filter-Skript in eigenen Worten (mín. 15 Zeichen)', 'Tu guion de filtro de 30 segundos con tus palabras (mín. 15 car.)', 'Your 30-second filter script in your own words (min. 15 chars)', 'Ton script de filtre de 30 s avec tes mots (15 car. min)'), c: L('Freier Text, mind. 15 Zeichen — damit schließt du den Ehrenkodex ab.', 'Texto libre, mín. 15 caracteres — con esto cierras el Código de Honor.', 'Free text, min. 15 chars — this completes the Code of Honour.', 'Texte libre, 15 caractères min — cela conclut le Code d’honneur.'), min: 15 },
    ],
  },
];

// ---------------------------------------------------------------
// Emisión SQL
// ---------------------------------------------------------------
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const jb = (v) => `${q(JSON.stringify(v))}::jsonb`;

const out = [];
out.push(`-- ============================================================`);
out.push(`-- 20261124050000_phase5_missions_skilltree_d2d.sql`);
out.push(`-- FASE 5 — Motor de Misiones 4 bloques (Olas 2-4), Skill-Tree 3 pilares`);
out.push(`-- y extensión D2D (Feld-Pionier / Deutsche Naturwertberatung).`);
out.push(`--`);
out.push(`-- Reglas: idempotente, sin BOM, sin BEGIN/COMMIT, CERO DROP TABLE.`);
out.push(`-- Solo DROP FUNCTION/TRIGGER IF EXISTS sobre firmas propias reemplazadas.`);
out.push(`-- Generado por tools/gen-phase5-migration.cjs (fuente canónica del seed).`);
out.push(`-- ============================================================`);
out.push(``);
out.push(`-- ------------------------------------------------------------`);
out.push(`-- 1) genesis_missions: metadatos de ola/nivel (ADD COLUMN IF NOT EXISTS)`);
out.push(`-- ------------------------------------------------------------`);
out.push(`ALTER TABLE public.genesis_missions ADD COLUMN IF NOT EXISTS wave_number INTEGER;`);
out.push(`ALTER TABLE public.genesis_missions ADD COLUMN IF NOT EXISTS mission_code TEXT;`);
out.push(`ALTER TABLE public.genesis_missions ADD COLUMN IF NOT EXISTS pillar_primary TEXT;`);
out.push(`ALTER TABLE public.genesis_missions ADD COLUMN IF NOT EXISTS xp_rewards JSONB;`);
out.push(`ALTER TABLE public.genesis_missions ADD COLUMN IF NOT EXISTS buy_in_points INTEGER NOT NULL DEFAULT 0;`);
out.push(`ALTER TABLE public.genesis_missions ADD COLUMN IF NOT EXISTS cooldown_hours INTEGER NOT NULL DEFAULT 0;`);
out.push(`ALTER TABLE public.genesis_missions ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;`);
out.push(`CREATE UNIQUE INDEX IF NOT EXISTS idx_genesis_missions_code ON public.genesis_missions (mission_code) WHERE mission_code IS NOT NULL;`);
out.push(`CREATE INDEX IF NOT EXISTS idx_genesis_missions_wave ON public.genesis_missions (wave_number, sort_order);`);
out.push(``);
out.push(`-- ------------------------------------------------------------`);
out.push(`-- 2) profiles: extensión D2D (protegida en el trigger de seguridad)`);
out.push(`-- ------------------------------------------------------------`);
out.push(`ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS field_pioneer_certified BOOLEAN NOT NULL DEFAULT FALSE;`);
out.push(`ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS field_pioneer_certified_at TIMESTAMPTZ;`);
out.push(`ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS wax_seal_privilege_tier TEXT NOT NULL DEFAULT 'NONE';`);
out.push(`DO $$ BEGIN`);
out.push(`  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_wax_seal_tier_check') THEN`);
out.push(`    ALTER TABLE public.profiles ADD CONSTRAINT profiles_wax_seal_tier_check`);
out.push(`      CHECK (wax_seal_privilege_tier IN ('NONE','TRIAL_LVL3','FULL_PRIVILEGE'));`);
out.push(`  END IF;`);
out.push(`END $$;`);
out.push(``);
out.push(`-- Trigger protector ampliado: las 3 columnas D2D son server-only`);
out.push(`CREATE OR REPLACE FUNCTION public.check_profile_escalation()`);
out.push(`RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$`);
out.push(`DECLARE v_bypass boolean := COALESCE(current_setting('app.bypass_profile_guard', true), '') = 'on';`);
out.push(`BEGIN`);
out.push(`  IF v_bypass OR auth.role() = 'service_role' THEN`);
out.push(`    RETURN NEW;`);
out.push(`  END IF;`);
out.push(`  IF NEW.referrer_id IS DISTINCT FROM OLD.referrer_id AND OLD.referrer_id IS NOT NULL THEN`);
out.push(`    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: referrer_id is immutable';`);
out.push(`  END IF;`);
out.push(`  IF NEW.membership_stage IS DISTINCT FROM OLD.membership_stage THEN`);
out.push(`    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: membership_stage cannot be changed directly';`);
out.push(`  END IF;`);
out.push(`  IF NEW.prepaid_ld_credits IS DISTINCT FROM OLD.prepaid_ld_credits THEN`);
out.push(`    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: prepaid_ld_credits is server-only';`);
out.push(`  END IF;`);
out.push(`  IF NEW.pioneer_harvested_dm2 IS DISTINCT FROM OLD.pioneer_harvested_dm2 THEN`);
out.push(`    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: pioneer_harvested_dm2 is server-only';`);
out.push(`  END IF;`);
out.push(`  IF NEW.identity_dedup_hash IS DISTINCT FROM OLD.identity_dedup_hash THEN`);
out.push(`    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: identity_dedup_hash is server-only';`);
out.push(`  END IF;`);
out.push(`  IF NEW.field_pioneer_certified IS DISTINCT FROM OLD.field_pioneer_certified THEN`);
out.push(`    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: field_pioneer_certified is server-only';`);
out.push(`  END IF;`);
out.push(`  IF NEW.field_pioneer_certified_at IS DISTINCT FROM OLD.field_pioneer_certified_at THEN`);
out.push(`    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: field_pioneer_certified_at is server-only';`);
out.push(`  END IF;`);
out.push(`  IF NEW.wax_seal_privilege_tier IS DISTINCT FROM OLD.wax_seal_privilege_tier THEN`);
out.push(`    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: wax_seal_privilege_tier is server-only';`);
out.push(`  END IF;`);
out.push(`  RETURN NEW;`);
out.push(`END $$;`);
out.push(``);
out.push(`-- ------------------------------------------------------------`);
out.push(`-- 3) Tablas nuevas Fase 5 (RLS estricto: solo lectura propia)`);
out.push(`-- ------------------------------------------------------------`);
out.push(`CREATE TABLE IF NOT EXISTS public.mission_unlock_log (`);
out.push(`  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,`);
out.push(`  user_id UUID NOT NULL REFERENCES public.profiles(id),`);
out.push(`  mission_id UUID NOT NULL REFERENCES public.genesis_missions(id),`);
out.push(`  method TEXT NOT NULL CHECK (method IN ('FREE','SUBSCRIPTION','LIFO_BUYIN')),`);
out.push(`  paid_points INTEGER NOT NULL DEFAULT 0 CHECK (paid_points >= 0),`);
out.push(`  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),`);
out.push(`  UNIQUE (user_id, mission_id, method)`);
out.push(`);`);
out.push(`CREATE TABLE IF NOT EXISTS public.weekly_field_checkins (`);
out.push(`  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,`);
out.push(`  user_id UUID NOT NULL REFERENCES public.profiles(id),`);
out.push(`  checked_in_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`);
out.push(`);`);
out.push(`CREATE INDEX IF NOT EXISTS idx_field_checkins_user ON public.weekly_field_checkins (user_id, checked_in_at DESC);`);
out.push(`CREATE INDEX IF NOT EXISTS idx_mission_unlock_user ON public.mission_unlock_log (user_id, mission_id);`);
out.push(`DO $$`);
out.push(`DECLARE t text;`);
out.push(`BEGIN`);
out.push(`  FOREACH t IN ARRAY ARRAY['mission_unlock_log','weekly_field_checkins'] LOOP`);
out.push(`    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);`);
out.push(`    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);`);
out.push(`    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);`);
out.push(`  END LOOP;`);
out.push(`END $$;`);
out.push(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='mission_unlock_log' AND policyname='mul_read_own') THEN EXECUTE 'CREATE POLICY "mul_read_own" ON public.mission_unlock_log FOR SELECT TO authenticated USING (user_id = auth.uid())'; END IF; END $$;`);
out.push(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='weekly_field_checkins' AND policyname='wfc_read_own') THEN EXECUTE 'CREATE POLICY "wfc_read_own" ON public.weekly_field_checkins FOR SELECT TO authenticated USING (user_id = auth.uid())'; END IF; END $$;`);
out.push(``);
out.push(`-- ------------------------------------------------------------`);
out.push(`-- 4) Helpers de acceso y gate de olas >= 3`);
out.push(`-- ------------------------------------------------------------`);
out.push(`CREATE OR REPLACE FUNCTION public.has_active_subscription(p_user_id uuid)`);
out.push(`RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$`);
out.push(`  SELECT EXISTS (`);
out.push(`    SELECT 1 FROM public.subscriptions s`);
out.push(`    WHERE s.user_id = p_user_id AND s.status::text = 'active'`);
out.push(`      AND (s.end_date IS NULL OR s.end_date > NOW())`);
out.push(`  );`);
out.push(`$$;`);
out.push(`REVOKE EXECUTE ON FUNCTION public.has_active_subscription(uuid) FROM PUBLIC, anon;`);
out.push(`GRANT EXECUTE ON FUNCTION public.has_active_subscription(uuid) TO authenticated, service_role;`);
out.push(``);
out.push(`CREATE OR REPLACE FUNCTION public.myzel_total_xp(p_user_id uuid)`);
out.push(`RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$`);
out.push(`  SELECT COALESCE(SUM(xp), 0)::integer FROM public.user_xp WHERE user_id = p_user_id;`);
out.push(`$$;`);
out.push(`REVOKE EXECUTE ON FUNCTION public.myzel_total_xp(uuid) FROM PUBLIC, anon;`);
out.push(`GRANT EXECUTE ON FUNCTION public.myzel_total_xp(uuid) TO authenticated, service_role;`);
out.push(``);
out.push(`CREATE OR REPLACE FUNCTION public.myzel_total_level(p_user_id uuid)`);
out.push(`RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$`);
out.push(`  SELECT public.get_xp_level(public.myzel_total_xp(p_user_id));`);
out.push(`$$;`);
out.push(`REVOKE EXECUTE ON FUNCTION public.myzel_total_level(uuid) FROM PUBLIC, anon;`);
out.push(`GRANT EXECUTE ON FUNCTION public.myzel_total_level(uuid) TO authenticated, service_role;`);
out.push(``);
out.push(`-- Estado de acceso de una misión (olas >= 3 con cooldown vs buy-in LIFO)`);
out.push(`CREATE OR REPLACE FUNCTION public.internal_mission_access(p_user_id uuid, p_mission_id uuid)`);
out.push(`RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$`);
out.push(`DECLARE`);
out.push(`  v_m record; v_last timestamptz; v_cd int; v_elapsed numeric; v_paid boolean;`);
out.push(`BEGIN`);
out.push(`  SELECT * INTO v_m FROM public.genesis_missions WHERE id = p_mission_id;`);
out.push(`  IF NOT FOUND THEN RETURN jsonb_build_object('allowed', false, 'reason', 'MISSION_NOT_FOUND'); END IF;`);
out.push(`  IF COALESCE(v_m.wave_number, 0) < 3 THEN`);
out.push(`    RETURN jsonb_build_object('allowed', true, 'method', 'FREE', 'wave', v_m.wave_number, 'buy_in_points', COALESCE(v_m.buy_in_points,0), 'cooldown_hours', COALESCE(v_m.cooldown_hours,0));`);
out.push(`  END IF;`);
out.push(`  IF public.has_active_subscription(p_user_id) THEN`);
out.push(`    RETURN jsonb_build_object('allowed', true, 'method', 'SUBSCRIPTION', 'wave', v_m.wave_number, 'buy_in_points', 0, 'cooldown_hours', 0);`);
out.push(`  END IF;`);
out.push(`  SELECT EXISTS (SELECT 1 FROM public.mission_unlock_log u WHERE u.user_id = p_user_id AND u.mission_id = p_mission_id AND u.method = 'LIFO_BUYIN')`);
out.push(`  INTO v_paid;`);
out.push(`  IF v_paid THEN`);
out.push(`    RETURN jsonb_build_object('allowed', true, 'method', 'LIFO_BUYIN', 'wave', v_m.wave_number, 'buy_in_points', COALESCE(v_m.buy_in_points,0), 'cooldown_hours', 0);`);
out.push(`  END IF;`);
out.push(`  SELECT MAX(r.created_at) INTO v_last`);
out.push(`  FROM public.user_quest_responses r`);
out.push(`  JOIN public.genesis_missions m ON m.id = r.mission_id`);
out.push(`  WHERE r.user_id = p_user_id AND r.review_status IN ('auto_approved','approved') AND COALESCE(m.wave_number,0) >= 3;`);
out.push(`  v_cd := COALESCE(v_m.cooldown_hours, 72);`);
out.push(`  IF v_last IS NOT NULL THEN`);
out.push(`    v_elapsed := EXTRACT(EPOCH FROM (NOW() - v_last)) / 3600.0;`);
out.push(`    IF v_elapsed < v_cd THEN`);
out.push(`      RETURN jsonb_build_object('allowed', false, 'reason', 'COOLDOWN', 'wave', v_m.wave_number,`);
out.push(`        'buy_in_points', COALESCE(v_m.buy_in_points, GREATEST(1, CEIL(COALESCE(v_m.impact_credit_reward,0) / 2.0)::int)),`);
out.push(`        'cooldown_hours', v_cd, 'remaining_hours', ROUND((v_cd - v_elapsed)::numeric, 2));`);
out.push(`    END IF;`);
out.push(`  END IF;`);
out.push(`  RETURN jsonb_build_object('allowed', true, 'method', 'FREE', 'wave', v_m.wave_number,`);
out.push(`    'buy_in_points', COALESCE(v_m.buy_in_points, GREATEST(1, CEIL(COALESCE(v_m.impact_credit_reward,0) / 2.0)::int)), 'cooldown_hours', v_cd);`);
out.push(`END $$;`);
out.push(`REVOKE EXECUTE ON FUNCTION public.internal_mission_access(uuid, uuid) FROM PUBLIC, anon, authenticated;`);
out.push(`GRANT EXECUTE ON FUNCTION public.internal_mission_access(uuid, uuid) TO service_role;`);
out.push(``);
out.push(`-- Gate server-side: olas >= 3 exigen suscripción, buy-in LIFO o cooldown cumplido`);
out.push(`CREATE OR REPLACE FUNCTION public.trg_mission_wave_gate()`);
out.push(`RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$`);
out.push(`DECLARE v_acc jsonb;`);
out.push(`BEGIN`);
out.push(`  v_acc := public.internal_mission_access(NEW.user_id, NEW.mission_id);`);
out.push(`  IF NOT COALESCE((v_acc ->> 'allowed')::boolean, false) THEN`);
out.push(`    RAISE EXCEPTION 'MISSION_COOLDOWN_ACTIVE: quedan % h; desbloquea con buy-in LIFO de % P', v_acc ->> 'remaining_hours', v_acc ->> 'buy_in_points';`);
out.push(`  END IF;`);
out.push(`  RETURN NEW;`);
out.push(`END $$;`);
out.push(`DROP TRIGGER IF EXISTS trg_mission_wave_gate ON public.user_quest_responses;`);
out.push(`CREATE TRIGGER trg_mission_wave_gate`);
out.push(`  BEFORE INSERT ON public.user_quest_responses`);
out.push(`  FOR EACH ROW EXECUTE FUNCTION public.trg_mission_wave_gate();`);
out.push(``);
out.push(`-- ------------------------------------------------------------`);
out.push(`-- 5) RPCs Fase 5`);
out.push(`-- ------------------------------------------------------------`);
out.push(`-- 5.1) unlock_mission_lifo_buyin: Nivel 3/4 sin suscripción — paga el 50%`);
out.push(`--       de la recompensa bruta vía wallet_lifo_deduct; 100% se recicla en Topf B.`);
out.push(`CREATE OR REPLACE FUNCTION public.unlock_mission_lifo_buyin(p_mission_id uuid)`);
out.push(`RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$`);
out.push(`DECLARE`);
out.push(`  v_uid uuid := auth.uid(); v_m record; v_cost int; v_level int; v_req_level int; v_done boolean; v_paid boolean;`);
out.push(`BEGIN`);
out.push(`  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;`);
out.push(`  SELECT * INTO v_m FROM public.genesis_missions WHERE id = p_mission_id;`);
out.push(`  IF NOT FOUND THEN RAISE EXCEPTION 'MISSION_NOT_FOUND'; END IF;`);
out.push(`  IF COALESCE(v_m.wave_number, 0) < 3 THEN RAISE EXCEPTION 'BUYIN_NOT_AVAILABLE: solo olas 3-4'; END IF;`);
out.push(`  IF public.has_active_subscription(v_uid) THEN`);
out.push(`    RETURN jsonb_build_object('status', 'subscription_free', 'mission_id', p_mission_id, 'paid_points', 0);`);
out.push(`  END IF;`);
out.push(`  SELECT EXISTS (SELECT 1 FROM public.user_quest_responses r WHERE r.user_id = v_uid AND r.mission_id = p_mission_id`);
out.push(`                 AND r.review_status IN ('auto_approved','approved','pending')) INTO v_done;`);
out.push(`  IF v_done THEN RAISE EXCEPTION 'ALREADY_COMPLETED'; END IF;`);
out.push(`  SELECT EXISTS (SELECT 1 FROM public.mission_unlock_log u WHERE u.user_id = v_uid AND u.mission_id = p_mission_id AND u.method = 'LIFO_BUYIN') INTO v_paid;`);
out.push(`  IF v_paid THEN RETURN jsonb_build_object('status', 'already_unlocked', 'mission_id', p_mission_id, 'paid_points', 0); END IF;`);
out.push(`  v_level := public.myzel_total_level(v_uid);`);
out.push(`  v_req_level := CASE WHEN COALESCE(v_m.wave_number, 0) >= 4 THEN 4 ELSE 3 END; -- ola 4 exige Nivel 4 (250 XP); ola 3 exige Nivel 3 (120 XP)`);
out.push(`  IF v_level < v_req_level THEN RAISE EXCEPTION 'LEVEL_REQUIRED: nivel % necesario (tienes %)', v_req_level, v_level; END IF;`);
out.push(`  v_cost := CASE WHEN COALESCE(v_m.buy_in_points, 0) > 0 THEN v_m.buy_in_points`);
out.push(`                 ELSE GREATEST(1, CEIL(COALESCE(v_m.impact_credit_reward, 0) / 2.0)::int) END; -- 50% de la recompensa bruta`);
out.push(`  PERFORM public.wallet_lifo_deduct(v_uid, v_cost, 'mission_buyin_lifo', jsonb_build_object('mission_id', p_mission_id, 'mission_code', v_m.mission_code, 'wave', v_m.wave_number));`);
out.push(`  INSERT INTO public.pool_counter_financing_ledger (pool, amount_points, reason, related_user_id)`);
out.push(`  VALUES ('TOPF_B', v_cost, 'mission_lifo_buyin:' || COALESCE(v_m.mission_code, p_mission_id::text), v_uid);`);
out.push(`  INSERT INTO public.mission_unlock_log (user_id, mission_id, method, paid_points)`);
out.push(`  VALUES (v_uid, p_mission_id, 'LIFO_BUYIN', v_cost)`);
out.push(`  ON CONFLICT (user_id, mission_id, method) DO NOTHING;`);
out.push(`  RETURN jsonb_build_object(`);
out.push(`    'status', 'unlocked', 'mission_id', p_mission_id, 'mission_code', v_m.mission_code,`);
out.push(`    'paid_points', v_cost, 'gross_reward', COALESCE(v_m.impact_credit_reward, 0)::int,`);
out.push(`    'net_reward', (COALESCE(v_m.impact_credit_reward, 0) - v_cost)::int,`);
out.push(`    'xp_rewards', COALESCE(v_m.xp_rewards, '{}'::jsonb), 'recycled_to', 'TOPF_B', 'wave', v_m.wave_number`);
out.push(`  );`);
out.push(`END $fn$;`);
out.push(`REVOKE EXECUTE ON FUNCTION public.unlock_mission_lifo_buyin(uuid) FROM PUBLIC, anon;`);
out.push(`GRANT EXECUTE ON FUNCTION public.unlock_mission_lifo_buyin(uuid) TO authenticated, service_role;`);
out.push(``);
out.push(`-- 5.2) update_mission_opinion: Archivo Vivo — actualiza sliders/estrellas de una`);
out.push(`--       misión ya completada; registra old/new en opinion_shift_log SIN dar puntos ni XP.`);
out.push(`CREATE OR REPLACE FUNCTION public.update_mission_opinion(p_mission_id uuid, p_new_response jsonb)`);
out.push(`RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$`);
out.push(`DECLARE`);
out.push(`  v_uid uuid := auth.uid(); v_r record; v_steps jsonb; v_n int; v_idx int; v_old jsonb; v_new jsonb; v_changed int := 0;`);
out.push(`BEGIN`);
out.push(`  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;`);
out.push(`  IF p_new_response IS NULL OR jsonb_typeof(p_new_response) <> 'object' THEN RAISE EXCEPTION 'INVALID_RESPONSES'; END IF;`);
out.push(`  SELECT r.* INTO v_r FROM public.user_quest_responses r`);
out.push(`  WHERE r.user_id = v_uid AND r.mission_id = p_mission_id`);
out.push(`    AND r.review_status IN ('auto_approved','approved')`);
out.push(`  ORDER BY r.created_at DESC LIMIT 1;`);
out.push(`  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_COMPLETED: primero completa la misión'; END IF;`);
out.push(`  PERFORM pg_advisory_xact_lock(hashtext(v_uid::text || ':opinion:' || p_mission_id::text));`);
out.push(`  SELECT COALESCE(steps, '[]'::jsonb) INTO v_steps FROM public.genesis_missions WHERE id = p_mission_id;`);
out.push(`  v_n := CASE WHEN jsonb_typeof(v_steps) = 'array' THEN jsonb_array_length(v_steps) ELSE 0 END;`);
out.push(`  FOR v_idx IN 0..(GREATEST(v_n, 1) - 1) LOOP`);
out.push(`    EXIT WHEN v_idx >= v_n;`);
out.push(`    v_old := v_r.response_data -> (v_idx::text);`);
out.push(`    v_new := p_new_response -> (v_idx::text);`);
out.push(`    IF v_new IS NOT NULL AND v_new IS DISTINCT FROM v_old THEN`);
out.push(`      INSERT INTO public.opinion_shift_log (user_id, mission_id, step_index, old_value, new_value)`);
out.push(`      VALUES (v_uid, p_mission_id, v_idx, v_old, v_new);`);
out.push(`      v_changed := v_changed + 1;`);
out.push(`    END IF;`);
out.push(`  END LOOP;`);
out.push(`  UPDATE public.user_quest_responses SET response_data = p_new_response, updated_at = NOW() WHERE id = v_r.id;`);
out.push(`  RETURN jsonb_build_object('status', 'ok', 'mission_id', p_mission_id, 'updated_steps', v_changed,`);
out.push(`    'points_awarded', 0, 'xp_awarded', 0, 'note', 'opinion profile updated; no double-award');`);
out.push(`END $fn$;`);
out.push(`REVOKE EXECUTE ON FUNCTION public.update_mission_opinion(uuid, jsonb) FROM PUBLIC, anon;`);
out.push(`GRANT EXECUTE ON FUNCTION public.update_mission_opinion(uuid, jsonb) TO authenticated, service_role;`);
out.push(``);
out.push(`-- 5.3) submit_weekly_field_checkin: 1× cada 7 días — +5 P actor, +5 P micelio,`);
out.push(`--       +10 XP A (Umweltschutz) y cura node_brightness al 100%.`);
out.push(`CREATE OR REPLACE FUNCTION public.submit_weekly_field_checkin()`);
out.push(`RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$`);
out.push(`DECLARE`);
out.push(`  v_uid uuid := auth.uid(); v_last timestamptz; v_week date;`);
out.push(`BEGIN`);
out.push(`  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;`);
out.push(`  PERFORM pg_advisory_xact_lock(hashtextextended(v_uid::text, 99173));`);
out.push(`  SELECT MAX(checked_in_at) INTO v_last FROM public.weekly_field_checkins WHERE user_id = v_uid;`);
out.push(`  IF v_last IS NOT NULL AND v_last > NOW() - INTERVAL '7 days' THEN`);
out.push(`    RAISE EXCEPTION 'CHECKIN_COOLDOWN: próximo check-in en %', TO_CHAR(v_last + INTERVAL '7 days', 'YYYY-MM-DD HH24:MI');`);
out.push(`  END IF;`);
out.push(`  INSERT INTO public.weekly_field_checkins (user_id, checked_in_at) VALUES (v_uid, NOW());`);
out.push(`  v_week := date_trunc('week', NOW())::date;`);
out.push(`  PERFORM public.myzel_distribute_activity(v_uid, 10, 'weekly_field_checkin', jsonb_build_object('type', 'field_checkin', 'parcel', 'Pastaza'), 'field_checkin:' || v_uid::text || ':' || v_week::text);`);
out.push(`  PERFORM public.internal_award_pillar_xp(v_uid, 'environment', 10, 'weekly_field_checkin', 'field_xp:' || v_uid::text || ':' || v_week::text);`);
out.push(`  INSERT INTO public.node_brightness (node_id, luminosity) VALUES (v_uid::text, 1.0)`);
out.push(`  ON CONFLICT (node_id) DO UPDATE SET luminosity = 1.0, updated_at = NOW();`);
out.push(`  PERFORM set_config('app.bypass_profile_guard', 'on', true);`);
out.push(`  UPDATE public.profiles SET last_active_at = NOW() WHERE id = v_uid;`);
out.push(`  PERFORM set_config('app.bypass_profile_guard', 'off', true);`);
out.push(`  RETURN jsonb_build_object('status', 'ok', 'actor_points', 5, 'myzel_points', 5, 'xp_a', 10,`);
out.push(`    'node_brightness', 1.0, 'next_checkin_at', NOW() + INTERVAL '7 days');`);
out.push(`END $fn$;`);
out.push(`REVOKE EXECUTE ON FUNCTION public.submit_weekly_field_checkin() FROM PUBLIC, anon;`);
out.push(`GRANT EXECUTE ON FUNCTION public.submit_weekly_field_checkin() TO authenticated, service_role;`);
out.push(``);
out.push(`-- 5.4) certify_field_pioneer: Nivel >= 3 (120 XP) + Ehrenkodex-Quest (D2D.0)`);
out.push(`--       activa field_pioneer_certified y asigna el tier del Wachssiegel.`);
out.push(`CREATE OR REPLACE FUNCTION public.certify_field_pioneer()`);
out.push(`RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$`);
out.push(`DECLARE`);
out.push(`  v_uid uuid := auth.uid(); v_level int; v_xp int; v_kodex boolean; v_tier text;`);
out.push(`  v_initiated int; v_completed int; v_scan_rate numeric; v_cert boolean;`);
out.push(`BEGIN`);
out.push(`  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;`);
out.push(`  SELECT COALESCE(field_pioneer_certified, false) INTO v_cert FROM public.profiles WHERE id = v_uid;`);
out.push(`  IF v_cert THEN`);
out.push(`    SELECT COALESCE(wax_seal_privilege_tier, 'NONE') INTO v_tier FROM public.profiles WHERE id = v_uid;`);
out.push(`    RETURN jsonb_build_object('status', 'already_certified', 'tier', v_tier);`);
out.push(`  END IF;`);
out.push(`  v_xp := public.myzel_total_xp(v_uid);`);
out.push(`  v_level := public.get_xp_level(v_xp);`);
out.push(`  IF v_level < 3 THEN RAISE EXCEPTION 'LEVEL_3_REQUIRED: necesitas 120 XP totales (tienes % XP, nivel %)', v_xp, v_level; END IF;`);
out.push(`  SELECT EXISTS (`);
out.push(`    SELECT 1 FROM public.user_quest_responses r`);
out.push(`    JOIN public.genesis_missions m ON m.id = r.mission_id`);
out.push(`    WHERE r.user_id = v_uid AND m.mission_code = 'D2D.0' AND r.review_status IN ('auto_approved','approved')`);
out.push(`  ) INTO v_kodex;`);
out.push(`  IF NOT v_kodex THEN RAISE EXCEPTION 'EHRENKODEX_REQUIRED: completa primero la misión D2D.0'; END IF;`);
out.push(`  SELECT COUNT(*) INTO v_initiated FROM public.anastomosis_log a WHERE a.user_a_id = v_uid OR a.user_b_id = v_uid;`);
out.push(`  SELECT COUNT(*) INTO v_completed FROM public.anastomosis_log a WHERE (a.user_a_id = v_uid OR a.user_b_id = v_uid) AND a.status = 'COMPLETED';`);
out.push(`  v_scan_rate := CASE WHEN v_initiated > 0 THEN v_completed::numeric / v_initiated ELSE 0 END;`);
out.push(`  IF v_level >= 6 OR (v_level >= 4 AND v_scan_rate >= 0.4) THEN v_tier := 'FULL_PRIVILEGE'; ELSE v_tier := 'TRIAL_LVL3'; END IF;`);
out.push(`  PERFORM set_config('app.bypass_profile_guard', 'on', true);`);
out.push(`  UPDATE public.profiles SET field_pioneer_certified = true, field_pioneer_certified_at = NOW(), wax_seal_privilege_tier = v_tier WHERE id = v_uid;`);
out.push(`  PERFORM set_config('app.bypass_profile_guard', 'off', true);`);
out.push(`  RETURN jsonb_build_object(`);
out.push(`    'status', 'certified', 'tier', v_tier, 'total_xp', v_xp, 'level', v_level, 'scan_rate', ROUND(v_scan_rate, 3),`);
out.push(`    'credential', jsonb_build_object(`);
out.push(`      'type', 'DIGITAL_CREDENTIAL',`);
out.push(`      'title', 'Naturwertberater/in (im Auftrag der Reforestal eG)',`);
out.push(`      'initiative', 'Eine Initiative der Reforestal eG',`);
out.push(`      'd2d', 'Deutsche Naturwertberatung',`);
out.push(`      'wax_seal_privilege_tier', v_tier,`);
out.push(`      'issued_at', NOW(), 'user_id', v_uid`);
out.push(`    )`);
out.push(`  );`);
out.push(`END $fn$;`);
out.push(`REVOKE EXECUTE ON FUNCTION public.certify_field_pioneer() FROM PUBLIC, anon;`);
out.push(`GRANT EXECUTE ON FUNCTION public.certify_field_pioneer() TO authenticated, service_role;`);
out.push(``);
out.push(`-- ------------------------------------------------------------`);
out.push(`-- 6) Umbrales XP canónicos: 10 niveles (0 .. 3.300 XP) + bono por nivel`);
out.push(`-- ------------------------------------------------------------`);
out.push(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'xp_level_thresholds_pkey') THEN`);
out.push(`  BEGIN ALTER TABLE public.xp_level_thresholds ADD PRIMARY KEY (level); EXCEPTION WHEN duplicate_object THEN NULL; END;`);
out.push(`END IF; END $$;`);
const thresholds = [[1,0,0],[2,40,15],[3,120,20],[4,250,25],[5,450,35],[6,750,45],[7,1150,55],[8,1700,65],[9,2400,80],[10,3300,100]];
for (const [level, xp, bonus] of thresholds) {
  out.push(`INSERT INTO public.xp_level_thresholds (level, xp_required, level_up_bonus_points) VALUES (${level}, ${xp}, ${bonus})`);
  out.push(`ON CONFLICT (level) DO UPDATE SET xp_required = EXCLUDED.xp_required, level_up_bonus_points = EXCLUDED.level_up_bonus_points;`);
}
out.push(``);
out.push(`-- ------------------------------------------------------------`);
out.push(`-- 7) Catálogo semilla 30 días — idempotente (ON CONFLICT DO UPDATE)`);
out.push(`-- ------------------------------------------------------------`);

// 7a) misiones
for (const m of MISSIONS) {
  const steps = m.steps.map((s) => ({
    type: s.ui === 'content' ? 'content' : 'question',
    ui_type: s.ui,
    is_required: true,
    question: s.t.en,
    title: s.t.en,
    content: s.c.en,
    options: s.options ? s.options.map((o) => o.en) : undefined,
    poles: s.poles ? s.poles.map((p) => ({ pole: p.en })) : undefined,
    min_chars: s.min || undefined,
  }));
  // Constraint legacy: genesis_missions_level_check admite level 0..3.
  // La "ola 4" se expresa con wave_number = 4 (level se topa en 3).
  const level = Math.min(m.level, 3);
  const cols = `id, title, subtitle, description, extra_info, response_type, response_options, correct_answers, status, category, level, grade_unlock, points_cost, skill_category, auto_approve, impact_credit_reward, referrer_reward, reputation_reward, xp_rewards, steps, start_date, end_date, version, allow_skip, skip_penalty, global_penalty_percentage, target_role, wave_number, mission_code, pillar_primary, buy_in_points, cooldown_hours, sort_order`;
  const vals = [
    q(m.id), q(m.title.en), q(m.subtitle.en), q(m.desc.en), q(m.extra.en),
    q('multi_step'), jb({}), jb({}), q('active'), q(m.cat), String(level), '1', '0',
    q(m.pillar === 'A' ? 'environment' : m.pillar === 'D' ? 'data' : 'community'),
    'true', String(m.points), String(m.referrer), '0', jb(m.xp), jb(steps),
    `NOW() - INTERVAL '1 day'`, `NOW() + INTERVAL '10 years'`, '1', 'false', '0', '0', q('all'),
    String(m.wave), q(m.code), q(m.pillar), String(m.buyIn), String(m.cooldown), String(m.sort),
  ];
  const upd = `title = EXCLUDED.title, subtitle = EXCLUDED.subtitle, description = EXCLUDED.description, extra_info = EXCLUDED.extra_info, status = 'active', category = EXCLUDED.category, level = EXCLUDED.level, skill_category = EXCLUDED.skill_category, impact_credit_reward = EXCLUDED.impact_credit_reward, referrer_reward = EXCLUDED.referrer_reward, xp_rewards = EXCLUDED.xp_rewards, steps = EXCLUDED.steps, wave_number = EXCLUDED.wave_number, mission_code = EXCLUDED.mission_code, pillar_primary = EXCLUDED.pillar_primary, buy_in_points = EXCLUDED.buy_in_points, cooldown_hours = EXCLUDED.cooldown_hours, sort_order = EXCLUDED.sort_order, points_cost = 0, grade_unlock = 1, auto_approve = true, allow_skip = false, updated_at = NOW()`;
  out.push(`INSERT INTO public.genesis_missions (${cols})`);
  out.push(`VALUES (${vals.join(', ')})`);
  out.push(`ON CONFLICT (id) DO UPDATE SET ${upd};`);
  out.push(``);
}

// 7b) traducciones de/es/en/fr
out.push(`-- Traducciones: limpieza de duplicados + índice único + upsert idempotente`);
out.push(`DELETE FROM public.genesis_mission_translations t`);
out.push(`USING public.genesis_mission_translations o`);
out.push(`WHERE t.genesis_mission_id = o.genesis_mission_id AND t.language_code = o.language_code AND t.id > o.id;`);
out.push(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='uq_gmt_mission_lang') THEN`);
out.push(`  CREATE UNIQUE INDEX uq_gmt_mission_lang ON public.genesis_mission_translations (genesis_mission_id, language_code);`);
out.push(`END IF; END $$;`);
out.push(``);
for (const m of MISSIONS) {
  for (const lang of ['de', 'es', 'en', 'fr']) {
    const stepsTr = m.steps.map((s) => ({
      title: s.t[lang],
      content: s.c[lang],
      ...(s.options ? { options: s.options.map((o) => o[lang]) } : {}),
      ...(s.poles ? { poles: s.poles.map((p) => ({ pole: p[lang] })) } : {}),
    }));
    const vals = [q(m.id), q(lang), q(m.title[lang]), q(m.desc[lang]), q(m.subtitle[lang]), q(m.extra[lang]), q(m.success[lang]), jb([]), jb(stepsTr)];
    const upd = `title = EXCLUDED.title, description = EXCLUDED.description, subtitle = EXCLUDED.subtitle, extra_info = EXCLUDED.extra_info, success_message = EXCLUDED.success_message, steps_translation = EXCLUDED.steps_translation`;
    out.push(`INSERT INTO public.genesis_mission_translations (genesis_mission_id, language_code, title, description, subtitle, extra_info, success_message, response_options, steps_translation)`);
    out.push(`VALUES (${vals.join(', ')})`);
    out.push(`ON CONFLICT (genesis_mission_id, language_code) DO UPDATE SET ${upd};`);
  }
  out.push(``);
}

out.push(`-- ============================================================`);
out.push(`-- FIN Fase 5`);
out.push(`-- ============================================================`);

process.stdout.write(out.join('\n') + '\n');
