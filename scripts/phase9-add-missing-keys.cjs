#!/usr/bin/env node
/**
 * FASE 9 — Añade a los 4 locales las claves que usa src/ pero faltaban
 * (audit:i18n → 0 claves rotas). Incluye los perfiles genesis por slug.
 * Las claves goldenHour.pioneer_* NO se añaden: el formulario de reclamo
 * se elimina en la reescritura de GoldenHour (purga terra utopia/Startnext).
 */
const fs = require('fs');
const path = require('path');

const LANGS = ['de', 'es', 'en', 'fr'];
const LOCALES_DIR = path.join(__dirname, '..', 'src', 'locales');

const K = {
  'navigation.home': { de: 'Startseite', es: 'Inicio', en: 'Home', fr: 'Accueil' },
  'navigation.menu': { de: 'Menü öffnen', es: 'Abrir menú', en: 'Open menu', fr: 'Ouvrir le menu' },
  'navigation.brand': { de: 'Reforestal eG', es: 'Reforestal eG', en: 'Reforestal eG', fr: 'Reforestal eG' },
  'common.edit': { de: 'Bearbeiten', es: 'Editar', en: 'Edit', fr: 'Modifier' },
  'common.delete': { de: 'Löschen', es: 'Eliminar', en: 'Delete', fr: 'Supprimer' },
  'common.login': { de: 'Anmelden', es: 'Iniciar sesión', en: 'Log in', fr: 'Se connecter' },
  'common.understood': { de: 'Verstanden', es: 'Entendido', en: 'Got it', fr: 'Compris' },
  'auth.account_created': { de: 'Konto erstellt! Bitte bestätige deine E-Mail.', es: '¡Cuenta creada! Revisa tu email para confirmarla.', en: 'Account created! Please check your email to confirm.', fr: 'Compte créé ! Vérifie ton e-mail pour le confirmer.' },
  'auth.check_email': { de: 'E-Mail zur Bestätigung gesendet.', es: 'Te enviamos un email de confirmación.', en: 'Confirmation email sent.', fr: 'E-mail de confirmation envoyé.' },
  'dashboard.subtitle': { de: 'Dein Stück lebendiger Regenwald — alles an einem Ort.', es: 'Tu pedazo de selva viva — todo en un mismo lugar.', en: 'Your piece of living rainforest — all in one place.', fr: 'Ton morceau de forêt vivante — tout au même endroit.' },
  'dashboard.status.verified': { de: 'Verifiziertes Mitglied', es: 'Socio verificado', en: 'Verified member', fr: 'Membre vérifié' },
  'dashboard.status.active': { de: 'Aktiv', es: 'Activo', en: 'Active', fr: 'Actif' },
  'dashboard.status.pending': { de: 'Ausstehend', es: 'Pendiente', en: 'Pending', fr: 'En attente' },
  'dashboard.quests.button': { de: 'Missionen entdecken', es: 'Descubrir misiones', en: 'Discover missions', fr: 'Découvrir les missions' },
  'dashboard.wallet.manage': { de: 'Wallet verwalten', es: 'Gestionar cartera', en: 'Manage wallet', fr: 'Gérer le portefeuille' },
  'dashboard.pioneer': { de: 'Pionier', es: 'Pionero', en: 'Pioneer', fr: 'Pionnier' },
  'dashboard.processing': { de: 'Wird verarbeitet…', es: 'Procesando…', en: 'Processing…', fr: 'Traitement…' },
  'dashboard.assets.land_title': { de: 'Deine Land-Dollars', es: 'Tus Land-Dollars', en: 'Your Land-Dollars', fr: 'Tes Land-Dollars' },
  'dashboard.land_dollar.title.simple': { de: 'Dein Land-Dollar', es: 'Tu Land-Dollar', en: 'Your Land-Dollar', fr: 'Ton Land-Dollar' },
  'dashboard.land_dollar.linked': { de: 'Mit deinem Konto verknüpft', es: 'Vinculado a tu cuenta', en: 'Linked to your account', fr: 'Lié à ton compte' },
  'dashboard.land_dollar.needs_verification': { de: 'Zur Verknüpfung bitte verifizieren', es: 'Verifícate para vincularlo', en: 'Please verify to link it', fr: 'Veuillez vérifier pour le lier' },
  'dashboard.vision.skill_tree': { de: 'Skill-Tree ansehen', es: 'Ver árbol de habilidades', en: 'View skill tree', fr: 'Voir l’arbre de compétences' },
  'dashboard.vision.skill_subtitle': { de: 'XP in drei Säulen sammeln und Fähigkeiten freischalten.', es: 'Gana XP en tres pilares y desbloquea habilidades.', en: 'Earn XP across three pillars and unlock abilities.', fr: 'Gagne de l’XP sur trois piliers et débloque des capacités.' },
  'dashboard.vesting.title': { de: 'Punkte-Reifung (90 Tage)', es: 'Maduración de puntos (90 días)', en: 'Points ripening (90 days)', fr: 'Maturation des points (90 jours)' },
  'dashboard.vesting.subtitle': { de: 'Energie in Reifung und Energie bereit zur Ernte.', es: 'Energía en maduración y energía lista para cosechar.', en: 'Ripening energy and energy ready to harvest.', fr: 'Énergie en maturation et énergie prête à récolter.' },
  'dashboard.vesting.immature_label': { de: 'Energie in Reifung', es: 'Energía en maduración', en: 'Ripening energy', fr: 'Énergie en maturation' },
  'dashboard.vesting.immature': { de: 'in Reifung', es: 'en maduración', en: 'ripening', fr: 'en maturation' },
  'dashboard.vesting.mature': { de: 'erntebereit', es: 'lista para cosechar', en: 'ready to harvest', fr: 'prête à récolter' },
  'dashboard.myzel.network': { de: 'Mein Myzel-Netzwerk', es: 'Mi red Myzel', en: 'My Myzel network', fr: 'Mon réseau Myzel' },
  'dashboard.myzel.luminosity': { de: 'Leuchtkraft', es: 'Luminosidad', en: 'Luminosity', fr: 'Luminosité' },
  'skills.ambiente': { de: 'Umwelt & Impact [A]', es: 'Medioambiente e impacto [A]', en: 'Environment & impact [A]', fr: 'Environnement & impact [A]' },
  'skills.colaboracion': { de: 'Community & Myzel [C]', es: 'Comunidad y micelio [C]', en: 'Community & myzelium [C]', fr: 'Communauté & mycélium [C]' },
  'skills.datos_solidos': { de: 'Daten & Fakten [D]', es: 'Datos y hechos [D]', en: 'Data & facts [D]', fr: 'Données & faits [D]' },
  'pillars.title': { de: 'Deine Säulen', es: 'Tus pilares', en: 'Your pillars', fr: 'Tes piliers' },
  'pillars.environment': { de: 'Umwelt & Impact', es: 'Medioambiente e impacto', en: 'Environment & impact', fr: 'Environnement & impact' },
  'pillars.data': { de: 'Daten & Fakten', es: 'Datos y hechos', en: 'Data & facts', fr: 'Données & faits' },
  'pillars.community': { de: 'Community & Myzel', es: 'Comunidad y micelio', en: 'Community & myzelium', fr: 'Communauté & mycélium' },
  'pillars.level': { de: 'Stufe {{level}}', es: 'Nivel {{level}}', en: 'Level {{level}}', fr: 'Niveau {{level}}' },
  'pillars.xp_per_level': { de: '{{xp}} XP pro Stufe', es: '{{xp}} XP por nivel', en: '{{xp}} XP per level', fr: '{{xp}} XP par niveau' },
  'pillars.level_up_title': { de: 'Stufe aufgestiegen!', es: '¡Nivel superado!', en: 'Level up!', fr: 'Niveau supérieur !' },
  'pillars.level_up_desc': { de: 'Neue Fähigkeit freigeschaltet.', es: 'Nueva capacidad desbloqueada.', en: 'New ability unlocked.', fr: 'Nouvelle capacité débloquée.' },
  'genesis.profile_synced_success': { de: 'Profil synchronisiert', es: 'Perfil sincronizado', en: 'Profile synced', fr: 'Profil synchronisé' },
  'genesis.sync_error': { de: 'Profil konnte nicht synchronisiert werden', es: 'No se pudo sincronizar el perfil', en: 'Could not sync profile', fr: 'Impossible de synchroniser le profil' },
  'genesisQuest.start_btn': { de: 'Quest starten', es: 'Empezar el quest', en: 'Start the quest', fr: 'Commencer la quête' },
  'genesisQuest.already_member': { de: 'Bereits Mitglied? Anmelden', es: '¿Ya eres miembro? Inicia sesión', en: 'Already a member? Log in', fr: 'Déjà membre ? Connecte-toi' },
  'genesisQuest.result.title': { de: 'Dein Impact-Profil', es: 'Tu perfil de impacto', en: 'Your impact profile', fr: 'Ton profil d’impact' },
  'genesisQuest.result.desc': { de: 'Basierend auf deinen Antworten. Du erhältst +20 XP Umwelt plus +5 XP pro gewähltem Pilar und 15 Punkte werden für dich aparkt.', es: 'Según tus respuestas. Recibes +20 XP Medioambiente base + 5 XP por pilar elegido y 15 Puntos aparcados para ti.', en: 'Based on your answers. You get +20 XP Environment base + 5 XP per chosen pillar and 15 Points parked for you.', fr: 'D’après tes réponses. +20 XP Environnement de base + 5 XP par pilier choisi et 15 Points mis de côté pour toi.' },
  'mission.reward_split_title': { de: 'Belohnungs-Aufteilung', es: 'Reparto de recompensa', en: 'Reward split', fr: 'Répartition de la récompense' },
  'mission.split_you': { de: 'Du', es: 'Tú', en: 'You', fr: 'Toi' },
  'mission.split_myzel': { de: 'Myzel', es: 'Micelio', en: 'Myzelium', fr: 'Mycélium' },
  'mission.split_core': { de: 'Kern', es: 'Núcleo', en: 'Core', fr: 'Cœur' },
  'mission.split_you_bar': { de: 'Dein Anteil', es: 'Tu parte', en: 'Your share', fr: 'Ta part' },
  'mission.split_myzel_bar': { de: 'Myzel-Anteil', es: 'Parte del micelio', en: 'Myzelium share', fr: 'Part du mycélium' },
  'mission.myzel_split': { de: 'Aufteilung mit dem Myzel', es: 'Reparto con el micelio', en: 'Split with the myzelium', fr: 'Répartition avec le mycélium' },
  'mission.phase_1': { de: 'Phase 1 · Beobachtung', es: 'Fase 1 · Observación', en: 'Phase 1 · Observation', fr: 'Phase 1 · Observation' },
  'mission.phase_2': { de: 'Phase 2 · Vorschlag', es: 'Fase 2 · Propuesta', en: 'Phase 2 · Proposal', fr: 'Phase 2 · Proposition' },
  'mission.phase1_placeholder': { de: 'Was beobachtest du? (mind. 15 Zeichen)', es: '¿Qué observas? (mín. 15 caracteres)', en: 'What do you observe? (min. 15 chars)', fr: 'Que observes-tu ? (15 car. min.)' },
  'mission.phase2_placeholder': { de: 'Dein Vorschlag… (mind. 15 Zeichen)', es: 'Tu propuesta… (mín. 15 caracteres)', en: 'Your proposal… (min. 15 chars)', fr: 'Ta proposition… (15 car. min.)' },
  'myzel_graph.title': { de: 'Myzel-Netzwerk (2D)', es: 'Red Myzel (2D)', en: 'Myzel network (2D)', fr: 'Réseau Myzel (2D)' },
  'myzel_graph.subtitle': { de: 'Deine 4 Grade im horizontalen Netzwerk.', es: 'Tus 4 grados en la red horizontal.', en: 'Your 4 grades in the horizontal network.', fr: 'Tes 4 degrés dans le réseau horizontal.' },
  'myzel_graph.verified': { de: 'Verifiziertes Mitglied', es: 'Socio verificado', en: 'Verified member', fr: 'Membre vérifié' },
  'myzel_graph.luminosity': { de: 'Leuchtkraft', es: 'Luminosidad', en: 'Luminosity', fr: 'Luminosité' },
  'myzel_graph.luminosity_hint': { de: 'Je aktiver dein Netzwerk, desto höher die Leuchtkraft.', es: 'Cuanto más activa esté tu red, mayor luminosidad.', en: 'The more active your network, the higher the luminosity.', fr: 'Plus ton réseau est actif, plus la luminosité est élevée.' },
  'myzel_graph.live_network': { de: 'Live-Netzwerk', es: 'Red en vivo', en: 'Live network', fr: 'Réseau en direct' },
  'myzel_graph.preview': { de: 'Vorschau', es: 'Vista previa', en: 'Preview', fr: 'Aperçu' },
  'myzel_graph.soon': { de: 'Demnächst', es: 'Próximamente', en: 'Coming soon', fr: 'Bientôt' },
  'myzel_graph.detail_entropy': { de: 'Entropie', es: 'Entropía', en: 'Entropy', fr: 'Entropie' },
  'myzel_graph.detail_hint': { de: 'Mehr Details nach dem Öffnen des Grades.', es: 'Más detalles al abrir el grado.', en: 'More details once the grade is open.', fr: 'Plus de détails après ouverture du degré.' },
  'myzel_graph.detail_preview': { de: 'Vorschau', es: 'Vista previa', en: 'Preview', fr: 'Aperçu' },
  'myzel_graph.detail_real': { de: 'Echt', es: 'Real', en: 'Real', fr: 'Réel' },
  'myzel_graph.detail_socket': { de: 'Verbindungspunkt', es: 'Punto de conexión', en: 'Connection point', fr: 'Point de connexion' },
  'myzel_graph.dispersion_title': { de: 'Dispersion', es: 'Dispersión', en: 'Dispersion', fr: 'Dispersion' },
  'myzel_graph.dispersion_detail': { de: 'Wie breit sich dein Einfluss über die Grade verteilt.', es: 'Cómo se distribuye tu influencia entre grados.', en: 'How your influence spreads across grades.', fr: 'Comment ton influence se répartit entre les degrés.' },
  'myzel_graph.legend_active': { de: 'aktiv', es: 'activo', en: 'active', fr: 'actif' },
  'myzel_graph.legend_locked': { de: 'gesperrt', es: 'bloqueado', en: 'locked', fr: 'verrouillé' },
  'myzel_graph.legend_entropy': { de: 'Entropie', es: 'entropía', en: 'entropy', fr: 'entropie' },
  'myzel_graph.unlock_title': { de: 'Grad freischalten', es: 'Abrir grado', en: 'Unlock grade', fr: 'Déverrouiller le degré' },
  'myzel_graph.unlock_desc': { de: 'Wähle, wie du den nächsten Grad öffnen möchtest.', es: 'Elige cómo abrir el siguiente grado.', en: 'Choose how to open the next grade.', fr: 'Choisis comment déverrouiller le degré suivant.' },
  'myzel_graph.unlock_map_title': { de: 'Im Netzwerk', es: 'En la red', en: 'In the network', fr: 'Dans le réseau' },
  'myzel_graph.unlock_opt_sub_title': { de: 'Mit Abo', es: 'Con suscripción', en: 'With subscription', fr: 'Avec abonnement' },
  'myzel_graph.unlock_opt_sub_desc': { de: '−{{pct}} % mit aktivem Abo.', es: '−{{pct}} % con suscripción activa.', en: '−{{pct}} % with active subscription.', fr: '−{{pct}} % avec abonnement actif.' },
  'myzel_graph.unlock_opt_lifo_title': { de: 'Mit Punkten (Reife)', es: 'Con puntos (maduración)', en: 'With points (ripening)', fr: 'Avec des points (maturation)' },
  'myzel_graph.unlock_opt_lifo_desc': { de: 'Punkte aus der Energie in Reifung.', es: 'Puntos de la energía en maduración.', en: 'Points from ripening energy.', fr: 'Points de l’énergie en maturation.' },
  'myzel_graph.unlock_zero_waste': { de: 'Kein Verlust: alles fließt ins Myzel.', es: 'Sin pérdidas: todo vuelve al micelio.', en: 'Zero waste: everything flows back to the myzelium.', fr: 'Zéro perte : tout retourne au mycélium.' },
  'myzel_graph.xp_community': { de: 'XP Community', es: 'XP Comunidad', en: 'Community XP', fr: 'XP Communauté' },
  'phase6.myzel.open_suffix': { de: 'offen', es: 'abierto', en: 'open', fr: 'ouvert' },
  'phygital.ana.partner_placeholder': { de: 'Spitzname des Partners…', es: 'Apodo del compañero…', en: 'Partner nickname…', fr: 'Surnom du partenaire…' },
  'pioneer.new_vote_cast': { de: 'Ein Pionier hat gerade abgestimmt!', es: '¡Un pionero acaba de votar!', en: 'A pioneer just cast a vote!', fr: 'Un pionnier vient de voter !' },
  'pioneer.scale_vote.results': { de: 'Ergebnisse der Skalen-Abstimmung', es: 'Resultados de la votación de escala', en: 'Scale vote results', fr: 'Résultats du vote d’échelle' },
  'quest.tabs': { de: 'Tabs', es: 'Pestañas', en: 'Tabs', fr: 'Onglets' },
  'quest.badges.premium': { de: 'Premium', es: 'Premium', en: 'Premium', fr: 'Premium' },
  'quest.badges.pioneer': { de: 'Pionier', es: 'Pionero', en: 'Pioneer', fr: 'Pionnier' },
  'wallet.maturity_monitor.title': { de: 'Reife-Monitor', es: 'Monitor de maduración', en: 'Ripening monitor', fr: 'Moniteur de maturation' },
  'wallet.maturity_monitor.unripe': { de: 'Energie in Reifung (90 Tage)', es: 'Energía en maduración (90 días)', en: 'Ripening energy (90 days)', fr: 'Énergie en maturation (90 jours)' },
  'wallet.maturity_monitor.mature': { de: 'Energie bereit zur Ernte', es: 'Energía lista para cosechar', en: 'Energy ready to harvest', fr: 'Énergie prête à récolter' },
  'wallet.maturity_monitor.pioneer_corridor': { de: 'Pionier-Korridor: bis 1 m² sofort ernten', es: 'Corredor Pionero: hasta 1 m² cosecha inmediata', en: 'Pioneer Corridor: up to 1 m² instant harvest', fr: 'Couloir Pionnier : jusqu’à 1 m² de récolte immédiate' },
  'admin.evaluation': { de: 'Bewertung', es: 'Evaluación', en: 'Evaluation', fr: 'Évaluation' },
  'admin.ranking': { de: 'Rangliste', es: 'Ranking', en: 'Ranking', fr: 'Classement' },
  'admin.scoring': { de: 'Scoring', es: 'Puntuación', en: 'Scoring', fr: 'Score' },
  'admin.schema_mapping': { de: 'Schema-Mapping', es: 'Mapeo de esquema', en: 'Schema mapping', fr: 'Mappage de schéma' },
  'admin.schema_audit': { de: 'Schema-Audit', es: 'Auditoría de esquema', en: 'Schema audit', fr: 'Audit de schéma' },
  'admin.final_validation': { de: 'Abschließende Prüfung', es: 'Validación final', en: 'Final validation', fr: 'Validation finale' },
  'admin.system_health': { de: 'Systemzustand', es: 'Salud del sistema', en: 'System health', fr: 'Santé du système' },
  'admin.community.scale_5_note': { de: 'Skala 1–5 Sterne', es: 'Escala 1–5 estrellas', en: 'Scale 1–5 stars', fr: 'Échelle 1–5 étoiles' },
  'admin.quest_review.modal.phase_1': { de: 'Phase 1', es: 'Fase 1', en: 'Phase 1', fr: 'Phase 1' },
  'admin.quest_review.modal.phase_2': { de: 'Phase 2', es: 'Fase 2', en: 'Phase 2', fr: 'Phase 2' },
  'admin.quest_review.table.status': { de: 'Status', es: 'Estado', en: 'Status', fr: 'Statut' },
  'gamification_admin.history_log.table.system_binding': { de: 'System-Bindung', es: 'Vinculación del sistema', en: 'System binding', fr: 'Liaison système' },
};

// Perfiles genesis por slug (bajo la clave plana "profiles.genesis")
const GENESIS_PROFILES = {
  ambiente: {
    title: { de: 'Umwelt-Profil [A]', es: 'Perfil Medioambiente [A]', en: 'Environment profile [A]', fr: 'Profil Environnement [A]' },
    description: { de: 'Du denkst in Ökosystemen: jeder m² zählt und bleibt.', es: 'Piensas en ecosistemas: cada m² cuenta y permanece.', en: 'You think in ecosystems: every m² counts and lasts.', fr: 'Tu penses en écosystèmes : chaque m² compte et dure.' },
  },
  colaboracion: {
    title: { de: 'Community-Profil [C]', es: 'Perfil Comunidad [C]', en: 'Community profile [C]', fr: 'Profil Communauté [C]' },
    description: { de: 'Du baust Netzwerke: gemeinsam wächst der Wald schneller.', es: 'Construyes redes: juntos el bosque crece más rápido.', en: 'You build networks: together the forest grows faster.', fr: 'Tu construis des réseaux : ensemble la forêt grandit plus vite.' },
  },
  datos_solidos: {
    title: { de: 'Daten-Profil [D]', es: 'Perfil Datos [D]', en: 'Data profile [D]', fr: 'Profil Données [D]' },
    description: { de: 'Du vertraust auf Fakten: transparente Daten schaffen Vertrauen.', es: 'Confías en los hechos: los datos transparentes generan confianza.', en: 'You trust facts: transparent data builds trust.', fr: 'Tu fais confiance aux faits : des données transparentes créent la confiance.' },
  },
};

const setPath = (obj, keyPath, value) => {
  const parts = keyPath.split('.');
  let o = obj;
  for (let i = 0; i < parts.length - 1; i++) { if (typeof o[parts[i]] !== 'object' || o[parts[i]] === null) o[parts[i]] = {}; o = o[parts[i]]; }
  o[parts[parts.length - 1]] = value;
};

for (const lang of LANGS) {
  const file = path.join(LOCALES_DIR, `${lang}.json`);
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  let added = 0;
  for (const [key, perLang] of Object.entries(K)) {
    setPath(json, key, perLang[lang]);
    added++;
  }
  // perfiles genesis por slug bajo la clave plana existente "profiles.genesis"
  const pg = (json.genesisQuest && json.genesisQuest['profiles.genesis']) || {};
  for (const slug of Object.keys(GENESIS_PROFILES)) {
    pg[slug] = { title: GENESIS_PROFILES[slug].title[lang], description: GENESIS_PROFILES[slug].description[lang] };
  }
  if (!json.genesisQuest) json.genesisQuest = {};
  json.genesisQuest['profiles.genesis'] = pg;
  fs.writeFileSync(file, JSON.stringify(json, null, 2) + '\n');
  console.log(`${lang}.json: ${added} claves nuevas añadidas`);
}
console.log('OK');
