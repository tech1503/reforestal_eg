#!/usr/bin/env node
/**
 * SYNC-6 — generador de supabase/migrations/20261218120000_ea10_values_catalog_and_prelaunch_consolidation.sql
 * Genera: catálogo de 13 misiones de valores en de/es/en/fr + paso de misiones
 * previas a borrador + consolidación de notificaciones usuario/admin + phase_mode early_access.
 * Uso: node tools/gen-ea10-migration.cjs
 */
const fs = require('fs');
const path = require('path');

const LANGS = ['de', 'es', 'en', 'fr'];
const BANNED = [/\beG\b/, /startnext/i, /ante ilseigner/i, /Anteilseigner/i, /accionista/i, /dividend/i, /agio/i, /€/, /§/, /Reforestal/i];

// ---------- contenido: 13 misiones ----------
// pattern: A=[sliders,star,free] B=[mc,sliders,free] C=[star,mc,free] D=[sliders,mc,free]
const MISSIONS = [
  {
    code: '1.1', wave: 1, points: 15, xp: 50, buy: 0, cd: 0, pillar: 'regeneracion', pattern: 'A',
    title: { de: 'Der Puls des m² und deines Land-Dollar', es: 'Pulso del m² y tu Land-Dollar', en: 'The Pulse of the m² and your Land-Dollar', fr: 'Le pouls du m² et ton Land-Dollar' },
    subtitle: { de: 'Erster Kontakt: Regeneration gemessen in m² in Pastaza und das neue Wertesymbol.', es: 'Inmersión inicial en la regeneración medida en m² en Pastaza y el nuevo símbolo de valor.', en: 'First immersion into regeneration measured in m² in Pastaza and the new symbol of value.', fr: 'Première immersion dans la régénération mesurée en m² à Pastaza et le nouveau symbole de valeur.' },
    desc: { de: 'Wie viele m² wiedergewonnener Lebensraum stehen hinter deinem Land-Dollar?', es: '¿Cuántos m² de selva recuperada sustentan tu Land-Dollar?', en: 'How many m² of recovered forest stand behind your Land-Dollar?', fr: 'Combien de m² de forêt récupérée soutiennent ton Land-Dollar ?' },
    blocks: [
      { ui: 'sliders', q: { de: 'Verteile 100 %: Wohin soll der Fokus der ersten Regeneration gehen?', es: 'Reparte 100 %: ¿dónde debe centrarse la primera regeneración?', en: 'Split 100%: where should the first regeneration focus go?', fr: 'Répartis 100 % : où concentrer la première régénération ?' },
        poles: { de: ['Regenerierte Fläche (m²)', 'Umlaufende Land-Dollar', 'Pflegezeit vor Ort'], es: ['Superficie regenerada (m²)', 'Land-Dollar en circulación', 'Tiempo de cuidado en campo'], en: ['Regenerated area (m²)', 'Land-Dollar in circulation', 'On-site care time'], fr: ['Surface régénérée (m²)', 'Land-Dollar en circulation', 'Temps de soin sur place'] } },
      { ui: 'star_barometer', q: { de: 'Wie sehr fühlst du dich mit jedem einzelnen m² verbunden?', es: '¿Cuánto te sientes conectado con cada m²?', en: 'How connected do you feel to each single m²?', fr: 'À quel point te sens-tu connecté à chaque m² ?' } },
      { ui: 'free_text', q: { de: 'Was bedeutet dir ein Quadratmeter wiedergewonnener Selva persönlich?', es: '¿Qué significa para ti un m² de selva recuperado?', en: 'What does one recovered m² of forest mean to you personally?', fr: 'Que signifie pour toi un m² de forêt récupéré ?' } },
    ],
  },
  {
    code: '1.2', wave: 1, points: 15, xp: 50, buy: 0, cd: 0, pillar: 'soberania_alimentaria', pattern: 'B',
    title: { de: 'Prioritäten der Chakra', es: 'Prioridades de la Chakra', en: 'Chakra Priorities', fr: 'Priorités de la chakra' },
    subtitle: { de: 'Balance zwischen lokaler Ernährung, Heilpflanzen, Wasser und Agroforst.', es: 'Balance entre soberanía alimentaria local, plantas medicinales, agua y cultivos agroforestales como cacao y vainilla.', en: 'Balance between local food sovereignty, medicinal plants, water and agroforestry crops like cacao and vanilla.', fr: 'Équilibre entre souveraineté alimentaire locale, plantes médicinales, eau et cultures agroforestières comme cacao et vanille.' },
    desc: { de: 'Welche Versorgung deiner Chakra hat für dich Vorrang?', es: '¿Qué suministro de tu chakra priorizas?', en: 'Which chakra supply do you prioritise?', fr: 'Quelle subsistance de ta chakra privilégies-tu ?' },
    blocks: [
      { ui: 'multiple_choice', q: { de: 'Welche Versorgung der Chakra hat für dich Vorrang?', es: '¿Qué suministro de la chakra priorizas?', en: 'Which chakra supply do you prioritise?', fr: 'Quelle subsistance de la chakra privilégies-tu ?' },
        options: { de: ['Lokale Nahrungsmittelsouveränität', 'Heilpflanzen', 'Trinkwasser', 'Agroforstkulturen wie Kakao und Vanille'], es: ['Soberanía alimentaria local', 'Plantas medicinales', 'Agua', 'Cultivos agroforestales como cacao y vainilla'], en: ['Local food sovereignty', 'Medicinal plants', 'Water', 'Agroforestry crops like cacao and vanilla'], fr: ['Souveraineté alimentaire locale', 'Plantes médicinales', 'Eau', 'Cultures agroforestières (cacao, vanille)'] } },
      { ui: 'sliders', q: { de: 'Verteile 100 % über die vier Bedürfnisse der Chakra:', es: 'Reparte 100 % entre las cuatro necesidades de la chakra:', en: 'Split 100% across the four chakra needs:', fr: 'Répartis 100 % entre les quatre besoins de la chakra :' },
        poles: { de: ['Essen', 'Medizin', 'Wasser', 'Einkommen'], es: ['Alimentación', 'Medicina', 'Agua', 'Ingresos'], en: ['Food', 'Medicine', 'Water', 'Income'], fr: ['Nourriture', 'Médecine', 'Eau', 'Revenus'] } },
      { ui: 'free_text', q: { de: 'Was fehlt in deiner Chakra, das niemand sieht?', es: '¿Qué le falta a tu chakra que nadie ve?', en: 'What is missing in your chakra that nobody sees?', fr: 'Qu’est-ce qui manque dans ta chakra que personne ne voit ?' } },
    ],
  },
  {
    code: '1.3', wave: 1, points: 15, xp: 60, buy: 0, cd: 0, pillar: 'buen_vivir', pattern: 'D',
    title: { de: 'Kompass des Sumak Kawsay', es: 'Brújula Sumak Kawsay / Buen Vivir', en: 'Sumak Kawsay Compass', fr: 'Boussole du Sumak Kawsay' },
    subtitle: { de: 'Das gute Leben in vier Dimensionen denken.', es: 'Pensar el buen vivir en cuatro dimensiones.', en: 'Thinking buen vivir in four dimensions.', fr: 'Penser le buen vivir en quatre dimensions.' },
    desc: { de: 'Verteile 100 % auf die vier Dimensionen des guten Lebens.', es: 'Reparte 100 % entre las cuatro dimensiones del buen vivir.', en: 'Split 100% across the four dimensions of buen vivir.', fr: 'Répartis 100 % entre les quatre dimensions du buen vivir.' },
    blocks: [
      { ui: 'sliders', q: { de: 'Verteile 100 % auf die vier Dimensionen des guten Lebens:', es: 'Reparte 100 % entre las cuatro dimensiones del buen vivir:', en: 'Split 100% across the four dimensions of buen vivir:', fr: 'Répartis 100 % entre les quatre dimensions du buen vivir :' },
        poles: { de: ['Ökologische Vitalität', 'Soziale Verbindung', 'Lokale Resilienz im Territorium', 'Stabilität der Gemeinschaft'], es: ['Vitalidad ecológica', 'Conexión social', 'Resiliencia local en el territorio', 'Estabilidad comunitaria'], en: ['Ecological vitality', 'Social connection', 'Local resilience in the territory', 'Community stability'], fr: ['Vitalité écologique', 'Connexion sociale', 'Résilience locale sur le territoire', 'Stabilité communautaire'] } },
      { ui: 'multiple_choice', q: { de: 'Welcher Satz trifft auf dich am ehesten zu?', es: '¿Qué frase se acerca más a ti?', en: 'Which statement fits you best?', fr: 'Quelle phrase te ressemble le plus ?' },
        options: { de: ['Ich brauche Natur, um mich wohlzufühlen', 'Ich wachse in Gemeinschaft', 'Mein Ort gibt mir Halt', 'Langfristige Stabilität beruhigt mich'], es: ['Necesito la naturaleza para sentirme bien', 'Crezco en comunidad', 'Mi territorio me da arraigo', 'La estabilidad a largo plazo me tranquiliza'], en: ['I need nature to feel well', 'I grow in community', 'My territory gives me roots', 'Long-term stability reassures me'], fr: ['J’ai besoin de la nature pour me sentir bien', 'Je grandis en communauté', 'Mon territoire me donne des racines', 'La stabilité à long terme me rassure'] } },
      { ui: 'free_text', q: { de: 'Was ist dein persönliches Bild vom guten Leben?', es: '¿Cuál es tu imagen personal del buen vivir?', en: 'What is your personal image of buen vivir?', fr: 'Quelle est ton image personnelle du buen vivir ?' } },
    ],
  },
  {
    code: '1.4', wave: 1, points: 20, xp: 60, buy: 0, cd: 0, pillar: 'biodiversidad', pattern: 'C',
    title: { de: 'Ökosystem-Szenarien und Biodiversitätspuls', es: 'Escenarios de Ecosistema y Pulso de Biodiversidad', en: 'Ecosystem Scenarios and Biodiversity Pulse', fr: 'Scénarios d’écosystème et pouls de biodiversité' },
    subtitle: { de: 'Echte Dilemmata der Regeneration und Korridore wie der des Jaguars.', es: 'Dilemas reales de regeneración y corredores de fauna como el jaguar junto a ciencia de campo.', en: 'Real regeneration dilemmas and wildlife corridors like the jaguar’s, alongside field science.', fr: 'Vrais dilemmes de régénération et corridors de faune comme celui du jaguar, avec science de terrain.' },
    desc: { de: 'Welches Szenario würdest du wählen — und warum?', es: '¿Qué escenario eliges y por qué?', en: 'Which scenario do you choose, and why?', fr: 'Quel scénario choisis-tu et pourquoi ?' },
    blocks: [
      { ui: 'star_barometer', q: { de: 'Wie wichtig ist dir der Korridor für den Jaguar?', es: '¿Qué importancia tiene para ti el corredor del jaguar?', en: 'How important is the jaguar corridor to you?', fr: 'Quelle importance a le corridor du jaguar pour toi ?' } },
      { ui: 'multiple_choice', q: { de: 'Ein Feldweg bedroht einen Korridor. Was würdest du prüfen?', es: 'Un camino vecinal amenaza un corredor. ¿Qué revisarías?', en: 'A farm road threatens a corridor. What would you check?', fr: 'Un chemin menace un corridor. Que vérifierais-tu ?' },
        options: { de: ['Ob Tiere den Weg queren', 'Ob Feldforschung vor Ort war', 'Wer im Territorium entscheidet', 'Ob Umwege möglich sind'], es: ['Si la fauna cruza el camino', 'Si hubo ciencia de campo', 'Quién decide en el territorio', 'Si hay alternativas de trazado'], en: ['Whether fauna crosses the road', 'Whether field science was involved', 'Who decides in the territory', 'Whether detours exist'], fr: ['Si la faune traverse le chemin', 'Si une science de terrain a eu lieu', 'Qui décide sur le territoire', 'Si des détours existent'] } },
      { ui: 'free_text', q: { de: 'Beschreibe ein echtes Regenerations-Dilemma in deinem Umfeld.', es: 'Describe un dilema real de regeneración en tu entorno.', en: 'Describe a real regeneration dilemma in your surroundings.', fr: 'Décris un vrai dilemme de régénération dans ton environnement.' } },
    ],
  },
  {
    code: '2.1', wave: 2, points: 20, xp: 70, buy: 0, cd: 0, pillar: 'justicia', pattern: 'A',
    title: { de: 'Die Waage der Überschüsse', es: 'La Balanza de los Excedentes', en: 'The Scale of Surpluses', fr: 'La Balance des excédents' },
    subtitle: { de: 'Gerechtigkeit: zyklische Verteilung zwischen Anerkennung, Minga-Infrastruktur und Regeneration.', es: 'Justicia: reparto cíclico entre reconocimiento a miembros activos, infraestructura comunitaria Minga y regeneración de parcelas vecinas degradadas.', en: 'Justice: cyclical distribution between recognition of active members, Minga community infrastructure and regeneration of degraded neighbouring plots.', fr: 'Justice : répartition cyclique entre reconnaissance des membres actifs, infrastructure Minga et régénération de parcelles voisines dégradées.' },
    desc: { de: 'Wie verteilst du Überschüsse gerecht?', es: '¿Cómo repartes los excedentes con justicia?', en: 'How do you distribute surpluses fairly?', fr: 'Comment répartis-tu les excédents avec justice ?' },
    blocks: [
      { ui: 'sliders', q: { de: 'Verteile 100 % der Überschüsse zyklisch:', es: 'Reparte 100 % de los excedentes de forma cíclica:', en: 'Distribute 100% of surpluses cyclically:', fr: 'Répartis 100 % des excédents de façon cyclique :' },
        poles: { de: ['Anerkennung aktiver Mitglieder', 'Gemeinschaftliche Infrastruktur (Minga)', 'Regeneration degradierter Nachbarparzellen', 'Reserve für kollektive Bedürfnisse'], es: ['Reconocimiento a miembros activos', 'Infraestructura comunitaria (Minga)', 'Regeneración de parcelas vecinas degradadas', 'Reserva para necesidades colectivas'], en: ['Recognition of active members', 'Community infrastructure (Minga)', 'Regeneration of degraded neighbouring plots', 'Reserve for collective needs'], fr: ['Reconnaissance des membres actifs', 'Infrastructure communautaire (Minga)', 'Régénération de parcelles voisines dégradées', 'Réserve pour besoins collectifs'] } },
      { ui: 'star_barometer', q: { de: 'Wie gerecht empfindest du diese Verteilung?', es: '¿Qué tan justa sientes esta distribución?', en: 'How fair does this distribution feel to you?', fr: 'À quel point cette répartition te paraît-elle juste ?' } },
      { ui: 'free_text', q: { de: 'Wann hast du zuletzt etwas weitergegeben, ohne gefragt zu werden?', es: '¿Cuándo diste algo último sin que te lo pidieran?', en: 'When did you last give something without being asked?', fr: 'Quand as-tu donné quelque chose pour la dernière fois sans qu’on te le demande ?' } },
    ],
  },
  {
    code: '2.2', wave: 2, points: 20, xp: 70, buy: 0, cd: 0, pillar: 'juego_limpio', pattern: 'B',
    title: { de: 'Puls des fairen Spiels und der Solidarität', es: 'Pulso de Juego Limpio y Solidaridad', en: 'Pulse of Fair Play and Solidarity', fr: 'Pouls du jeu loyal et de la solidarité' },
    subtitle: { de: 'Akkumulation verhindern, Stimme und Vermögen trennen, Zugang für Neue erleichtern.', es: 'Prevenir la acumulación, separar la voz comunitaria de la capacidad económica y facilitar el acceso a nuevos miembros.', en: 'Preventing accumulation, separating community voice from economic capacity and easing access for new members.', fr: 'Prévenir l’accumulation, séparer la voix communautaire de la capacité économique et faciliter l’accès des nouveaux membres.' },
    desc: { de: 'Wo ziehst du die Linie des fairen Spiels?', es: '¿Dónde pones el límite del juego limpio?', en: 'Where do you draw the line of fair play?', fr: 'Où traces-tu la ligne du jeu loyal ?' },
    blocks: [
      { ui: 'multiple_choice', q: { de: 'Was stört dich am meisten an unfairem Spiel?', es: '¿Qué te molesta más del juego sucio?', en: 'What bothers you most about unfair play?', fr: 'Qu’est-ce qui te gêne le plus dans le jeu déloyal ?' },
        options: { de: ['Akkumulation ohne Grenze', 'Stimme nach Vermögen', 'Neue ohne Zugang', 'Heimliche Absprachen'], es: ['Acumulación sin límite', 'Voz proporcional al dinero', 'Nuevos miembros sin acceso', 'Acuerdos a puerta cerrada'], en: ['Limitless accumulation', 'Voice proportional to money', 'New members without access', 'Backroom deals'], fr: ['Accumulation sans limite', 'Voix proportionnelle à l’argent', 'Nouveaux membres sans accès', 'Accords en coulisses'] } },
      { ui: 'sliders', q: { de: 'Verteile 100 %: Wohin gehört die Entscheidungsmacht?', es: 'Reparte 100 %: ¿dónde debe estar el poder de decisión?', en: 'Split 100%: where should decision-making power sit?', fr: 'Répartis 100 % : où doit se trouver le pouvoir de décision ?' },
        poles: { de: ['Gemeinschaftsversammlung', 'Gewählte Vertretung', 'Technische Begleitung', 'Rotation'], es: ['Asamblea comunitaria', 'Representación elegida', 'Acompañamiento técnico', 'Rotación'], en: ['Community assembly', 'Elected representation', 'Technical support', 'Rotation'], fr: ['Assemblée communautaire', 'Représentation élue', 'Accompagnement technique', 'Rotation'] } },
      { ui: 'free_text', q: { de: 'Wie stellst du sicher, dass niemand ausgeschlossen wird?', es: '¿Cómo aseguras que nadie quede fuera?', en: 'How do you make sure nobody is left out?', fr: 'Comment fais-tu pour que personne ne soit exclu ?' } },
    ],
  },
  {
    code: '2.3', wave: 2, points: 20, xp: 75, buy: 0, cd: 0, pillar: 'solidaridad', pattern: 'C',
    title: { de: 'Minga und solidarische Resonanz', es: 'Minga y Resonancia Solidaria', en: 'Minga and Solidarity Resonance', fr: 'Minga et résonance solidaire' },
    subtitle: { de: 'Kooperation statt Konkurrenz und gegenseitige Hilfe bei kollektiven Bedürfnissen.', es: 'Acción cooperativa Minga frente a la competencia y apoyo mutuo ante necesidades colectivas.', en: 'Cooperative Minga action instead of competition, and mutual support for collective needs.', fr: 'Action coopérative Minga plutôt que compétition, et soutien mutuel face aux besoins collectifs.' },
    desc: { de: 'Wie reagierst du auf einen kollektiven Bedarf?', es: '¿Cómo respondes ante una necesidad colectiva?', en: 'How do you respond to a collective need?', fr: 'Comment réponds-tu à un besoin collectif ?' },
    blocks: [
      { ui: 'star_barometer', q: { de: 'Wie verfügbar bist du für eine Minga?', es: '¿Qué tan disponible estás para una Minga?', en: 'How available are you for a Minga?', fr: 'Es-tu disponible pour une Minga ?' } },
      { ui: 'multiple_choice', q: { de: 'Ein Mitglied hat einen Bedarf. Was ist solidarisch?', es: 'Un miembro pasa una necesidad. ¿Qué es solidario?', en: 'A member faces hardship. What is solidarity?', fr: 'Un membre traverse un besoin. Qu’est-ce que la solidarité ?' },
        options: { de: ['Den Bedarf gemeinsam tragen', 'Warten, bis er vorbei ist', 'Nur helfen, wenn es zurückkommt', 'Sich abgrenzen'], es: ['Sostener la necesidad entre todos', 'Esperar a que pase', 'Ayudar solo si hay retorno', 'Desentenderse'], en: ['Carry the need together', 'Wait for it to pass', 'Help only if it comes back', 'Look away'], fr: ['Soutenir le besoin ensemble', 'Attendre que ça passe', 'Aider seulement s’il y a retour', 'Se désintéresser'] } },
      { ui: 'free_text', q: { de: 'Erzähle von einer Minga, an der du teilgenommen hast — oder die du brauchst.', es: 'Cuéntanos una Minga en la que participaste o que necesitas.', en: 'Tell us about a Minga you joined or need.', fr: 'Parle-nous d’une Minga à laquelle tu as participé ou dont tu as besoin.' } },
    ],
  },
  {
    code: '2.4', wave: 2, points: 25, xp: 80, buy: 0, cd: 0, pillar: 'randi_randi', pattern: 'D',
    title: { de: 'Perspektivwechsel und Randi Randi', es: 'Cambio de Perspectiva y Randi Randi', en: 'Perspective Shift and Randi Randi', fr: 'Changement de perspective et Randi Randi' },
    subtitle: { de: 'Echter Austausch zwischen indigenem Wissen, lokaler Frauenführung und europäischem technischen Wissen.', es: 'Reciprocidad real entre saberes indígenas, liderazgo de mujeres locales y conocimiento técnico europeo; detectar voces subrepresentadas.', en: 'Real reciprocity between indigenous knowledge, local women’s leadership and European technical knowledge; spotting underrepresented voices.', fr: 'Réciprocité réelle entre savoirs autochtones, leadership des femmes locales et savoir technique européen ; repérer les voix sous-représentées.' },
    desc: { de: 'Welche Stimme wird in deinem Umfeld zu wenig gehört?', es: '¿Qué voz se escucha poco en tu entorno?', en: 'Which voice is heard too little around you?', fr: 'Quelle voix entend-on trop peu autour de toi ?' },
    blocks: [
      { ui: 'sliders', q: { de: 'Verteile 100 % des Wissensaustauschs:', es: 'Reparte 100 % del intercambio de saberes:', en: 'Split 100% of knowledge exchange:', fr: 'Répartis 100 % de l’échange de savoirs :' },
        poles: { de: ['Indigenes Wissen', 'Führung durch lokale Frauen', 'Europäisches technisches Wissen', 'Junge Stimmen'], es: ['Saberes indígenas', 'Liderazgo de mujeres locales', 'Conocimiento técnico europeo', 'Voces jóvenes'], en: ['Indigenous knowledge', 'Local women leadership', 'European technical knowledge', 'Young voices'], fr: ['Savoirs autochtones', 'Leadership des femmes locales', 'Savoir technique européen', 'Voix des jeunes'] } },
      { ui: 'multiple_choice', q: { de: 'Wer fehlt in den meisten Gesprächen?', es: '¿Quién falta en la mayoría de las conversaciones?', en: 'Who is missing from most conversations?', fr: 'Qui manque dans la plupart des conversations ?' },
        options: { de: ['Frauen aus ländlichen Gemeinden', 'Junge Menschen', 'Ältere Menschen', 'Neuankömmlinge'], es: ['Mujeres de comunidades rurales', 'Jóvenes', 'Adultos mayores', 'Personas recién llegadas'], en: ['Women from rural communities', 'Young people', 'Elders', 'Newcomers'], fr: ['Femmes des communautés rurales', 'Jeunes', 'Aînés', 'Nouveaux venus'] } },
      { ui: 'free_text', q: { de: 'Welches Wissen würdest du am liebsten von jemand anderem lernen?', es: '¿Qué saber te gustaría aprender de otra persona?', en: 'What knowledge would you most like to learn from someone else?', fr: 'Quel savoir aimerais-tu apprendre de quelqu’un d’autre ?' } },
    ],
  },
  {
    code: '3.1', wave: 3, points: 25, xp: 90, buy: 15, cd: 72, pillar: 'autonomia', pattern: 'B',
    title: { de: 'Offener Weg und Autonomie im Territorium', es: 'Camino Abierto y Autonomía en Territorio', en: 'Open Path and Autonomy in the Territory', fr: 'Chemin ouvert et autonomie sur le territoire' },
    subtitle: { de: '„Nichts über uns ohne uns“: lokaler Entscheidungsspielraum vor allgemeinen Leitlinien.', es: '«Nada sobre nosotros sin nosotros»: margen de decisión local frente a guías generales y foco personal de participación.', en: '“Nothing about us without us”: local decision-making margin over general guidelines and personal focus of participation.', fr: '« Rien sur nous sans nous » : marge de décision locale face aux guides généraux et participation personnelle.' },
    desc: { de: 'Wie viel Entscheidungsspielraum gehört lokal?', es: '¿Cuánto margen de decisión es local?', en: 'How much decision-making margin is local?', fr: 'Quelle marge de décision est locale ?' },
    blocks: [
      { ui: 'multiple_choice', q: { de: 'Was bedeutet „Nichts über uns ohne uns“ für dich?', es: '¿Qué significa para ti «Nada sobre nosotros sin nosotros»?', en: 'What does “nothing about us without us” mean to you?', fr: 'Que signifie pour toi « rien sur nous sans nous » ?' },
        options: { de: ['Lokale Entscheidung vor allgemeinen Leitlinien', 'Persönlicher Spielraum bei der Teilnahme', 'Zustimmung nach Information', 'Freie Ablehnung ohne Nachteile'], es: ['Decisión local antes que guías generales', 'Margen personal de participación', 'Consentimiento informado', 'Negativa libre sin castigo'], en: ['Local decision before general guidelines', 'Personal room to participate', 'Informed consent', 'Free refusal without penalty'], fr: ['Décision locale avant les guides généraux', 'Marge personnelle de participation', 'Consentement éclairé', 'Refus libre sans sanction'] } },
      { ui: 'sliders', q: { de: 'Verteile 100 %: Wie viel Autonomie gehört dem Territorium?', es: 'Reparte 100 %: ¿cuánta autonomía es del territorio?', en: 'Split 100%: how much autonomy belongs to the territory?', fr: 'Répartis 100 % : quelle autonomie appartient au territoire ?' },
        poles: { de: ['Lokale Selbstbestimmung', 'Regionale Koordination', 'Nationale Rahmen', 'Internationale Leitlinien'], es: ['Autodeterminación local', 'Coordinación regional', 'Marcos nacionales', 'Guías internacionales'], en: ['Local self-determination', 'Regional coordination', 'National frameworks', 'International guidelines'], fr: ['Autodétermination locale', 'Coordination régionale', 'Cadres nationaux', 'Lignes directrices internationales'] } },
      { ui: 'free_text', q: { de: 'Wann hast du zuletzt eine Entscheidung mitgetragen, die nicht deine war?', es: '¿Cuándo apoyaste por última vez una decisión que no era tuya?', en: 'When did you last support a decision that wasn’t yours?', fr: 'Quand as-tu soutenu pour la dernière fois une décision qui n’était pas la tienne ?' } },
    ],
  },
  {
    code: '3.2', wave: 3, points: 25, xp: 90, buy: 15, cd: 72, pillar: 'suficiencia', pattern: 'A',
    title: { de: 'Die flexible Schwelle der Genügsamkeit', es: 'El Umbral Flexible de Suficiencia', en: 'The Flexible Threshold of Sufficiency', fr: 'Le seuil flexible de la suffisance' },
    subtitle: { de: 'Freiwillige Selbstbegrenzung gegenüber unbegrenzter Akkumulation — stärkt sie den gemeinsamen Fonds?', es: 'Autolimitación voluntaria frente a la acumulación ilimitada; ¿desde qué punto los aportes fortalecen el fondo común / Allmende?', en: 'Voluntary self-limitation versus limitless accumulation; from what point do contributions strengthen the commons?', fr: 'Autolimitation volontaire face à l’accumulation illimitée ; à partir de quel point les apports renforcent-ils le commun ?' },
    desc: { de: 'Ab wann stärkt dein Beitrag die Allmende?', es: '¿Desde qué punto tu aporte fortalece la Allmende?', en: 'From what point does your contribution strengthen the Allmende?', fr: 'À partir de quel point ton apport renforce-t-il l’Allmende ?' },
    blocks: [
      { ui: 'sliders', q: { de: 'Verteile 100 % deiner Beiträge:', es: 'Reparte 100 % de tus aportes:', en: 'Split 100% of your contributions:', fr: 'Répartis 100 % de tes apports :' },
        poles: { de: ['Stärkung der Allmende', 'Persönliche Reserve', 'Familie', 'Akkumulation darüber hinaus'], es: ['Fortalecer el fondo común (Allmende)', 'Reserva personal', 'Familia', 'Acumulación más allá'], en: ['Strengthen the commons (Allmende)', 'Personal reserve', 'Family', 'Accumulation beyond that'], fr: ['Renforcer le commun (Allmende)', 'Réserve personnelle', 'Famille', 'Accumulation au-delà'] } },
      { ui: 'star_barometer', q: { de: 'Ab welchem Punkt stärkt dein Beitrag den gemeinsamen Boden?', es: '¿Desde qué punto tu aporte fortalece el fondo común?', en: 'From what point does your contribution strengthen the commons?', fr: 'À partir de quel point ton apport renforce-t-il le commun ?' } },
      { ui: 'free_text', q: { de: 'Wo ziehst du freiwillig eine Grenze?', es: '¿Dónde te autolimitas voluntariamente?', en: 'Where do you voluntarily draw a limit?', fr: 'Où poses-tu volontairement une limite ?' } },
    ],
  },
  {
    code: '3.3', wave: 3, points: 30, xp: 100, buy: 15, cd: 72, pillar: 'consenso', pattern: 'C',
    title: { de: 'Barometer des Widerstands und Konsenses', es: 'Barómetro de Resistencia y Consenso', en: 'Barometer of Resistance and Consensus', fr: 'Baromètre de la résistance et du consensus' },
    subtitle: { de: 'Systemischer Konsens: konstruktiven Widerstand messen und Positionen im Dialog prüfen.', es: 'Consenso sistémico midiendo resistencia constructiva y apertura a revisar posturas en el diálogo.', en: 'Systemic consensus measuring constructive resistance and openness to revising positions in dialogue.', fr: 'Consensus systémique mesurant la résistance constructive et l’ouverture à réviser ses positions en dialogue.' },
    desc: { de: 'Wie misst du konstruktiven Widerstand?', es: '¿Cómo mides la resistencia constructiva?', en: 'How do you measure constructive resistance?', fr: 'Comment mesures-tu la résistance constructive ?' },
    blocks: [
      { ui: 'star_barometer', q: { de: 'Wie konstruktiv kannst du Widerstand äußern?', es: '¿Qué tan constructiva es tu resistencia?', en: 'How constructively can you express resistance?', fr: 'À quel point ta résistance peut-elle être constructive ?' } },
      { ui: 'multiple_choice', q: { de: 'Was machst du, wenn du im Dialog nicht übereinstimmst?', es: '¿Qué haces cuando no coincides en el diálogo?', en: 'What do you do when you disagree in dialogue?', fr: 'Que fais-tu quand tu n’es pas d’accord dans le dialogue ?' },
        options: { de: ['Ich höre zu und prüfe meine Position', 'Ich bleibe bei meiner Meinung', 'Ich suche eine dritte Lösung', 'Ich breche das Gespräch ab'], es: ['Escucho y reviso mi postura', 'Me mantengo en mi posición', 'Busco una tercera salida', 'Cierro la conversación'], en: ['I listen and review my position', 'I stand by my position', 'I look for a third way', 'I end the conversation'], fr: ['J’écoute et je révise ma position', 'Je maintiens ma position', 'Je cherche une troisième voie', 'Je mets fin à la conversation'] } },
      { ui: 'free_text', q: { de: 'Beschreibe eine Situation, in der du deine Meinung geändert hast.', es: 'Describe una situación en la que revisaste tu postura.', en: 'Describe a situation where you changed your mind.', fr: 'Décris une situation où tu as révisé ta position.' } },
    ],
  },
  {
    code: '4.1', wave: 4, points: 30, xp: 110, buy: 20, cd: 72, pillar: 'allmende', pattern: 'D',
    title: { de: 'Allmende-Horizont in 30 Jahren', es: 'Horizonte Allmende a 30 Años', en: 'Allmende Horizon 30 Years Ahead', fr: 'Horizon Allmende à 30 ans' },
    subtitle: { de: 'Langfristiger Schutz regenerierter Flächen als Gemeingut: Bildung, Lebensraum, Obhut.', es: 'Taller de futuro sobre el resguardo a largo plazo de áreas regeneradas como bien común: espacio educativo, reserva de vida, custodia comunitaria.', en: 'Future workshop on the long-term protection of regenerated areas as commons: educational space, living reserve, community custody.', fr: 'Atelier d’avenir sur la protection à long terme des zones régénérées comme commun : espace éducatif, réserve de vie, garde communautaire.' },
    desc: { de: 'Wie stellst du dir das Gebiet in 30 Jahren vor?', es: '¿Cómo te imaginas el territorio en 30 años?', en: 'How do you picture the territory in 30 years?', fr: 'Comment vois-tu le territoire dans 30 ans ?' },
    blocks: [
      { ui: 'sliders', q: { de: 'Verteile 100 % über die Zukunft des Gebiets in 30 Jahren:', es: 'Reparte 100 % sobre el futuro del territorio a 30 años:', en: 'Split 100% on the territory’s future in 30 years:', fr: 'Répartis 100 % sur l’avenir du territoire dans 30 ans :' },
        poles: { de: ['Bildungsraum', 'Lebensraum-Reservat', 'Gemeinschaftliche Obhut', 'Regenerationszone'], es: ['Espacio educativo', 'Reserva de vida', 'Custodia comunitaria', 'Zona de regeneración'], en: ['Educational space', 'Living reserve', 'Community custody', 'Regeneration zone'], fr: ['Espace éducatif', 'Réserve de vie', 'Garde communautaire', 'Zone de régénération'] } },
      { ui: 'multiple_choice', q: { de: 'Was sollte mit regenerierten Flächen langfristig geschehen?', es: '¿Qué debería pasar a largo plazo con las áreas regeneradas?', en: 'What should happen long-term with regenerated areas?', fr: 'Que devrait-il advenir à long terme des zones régénérées ?' },
        options: { de: ['Als Allmende bewahrt', 'Bildungsort für alle', 'Lebensraum-Reservat', 'Immer öffentlich zugänglich'], es: ['Conservarlas como bien común (Allmende)', 'Espacio educativo para todos', 'Reserva de vida', 'Acceso público permanente'], en: ['Keep them as commons (Allmende)', 'Educational space for all', 'Living reserve', 'Permanent public access'], fr: ['Les conserver comme commun (Allmende)', 'Espace éducatif pour tous', 'Réserve de vie', 'Accès public permanent'] } },
      { ui: 'free_text', q: { de: 'Was möchtest du in 30 Jahren über dieses Land sagen können?', es: '¿Qué te gustaría poder decir de este territorio en 30 años?', en: 'What would you like to say about this land in 30 years?', fr: 'Que voudrais-tu pouvoir dire de ce territoire dans 30 ans ?' } },
    ],
  },
  {
    code: '4.2', wave: 4, points: 35, xp: 120, buy: 20, cd: 72, pillar: 'alianza', pattern: 'B',
    title: { de: 'Transkontinentale Resonanzbrücken', es: 'Puentes de Resonancia Transcontinental', en: 'Transcontinental Resonance Bridges', fr: 'Ponts de résonance transcontinentaux' },
    subtitle: { de: 'Horizontale Allianz Europa–Ecuador, gegenseitige Transparenz und Frieden statt anonymer Kompensation.', es: 'Alianza horizontal Europa–Ecuador, transparencia mutua y paz frente a compensaciones anónimas.', en: 'Horizontal Europe–Ecuador alliance, mutual transparency and peace over anonymous compensation.', fr: 'Alliance horizontale Europe–Équateur, transparence mutuelle et paix plutôt que compensations anonymes.' },
    desc: { de: 'Was brauchst du von der Allianz?', es: '¿Qué necesitas de la alianza?', en: 'What do you need from the alliance?', fr: 'De quoi as-tu besoin de l’alliance ?' },
    blocks: [
      { ui: 'multiple_choice', q: { de: 'Was macht eine faire Partnerschaft zwischen Europa und Ecuador aus?', es: '¿Qué hace justa una alianza entre Europa y Ecuador?', en: 'What makes an alliance between Europe and Ecuador fair?', fr: 'Qu’est-ce qui rend juste une alliance Europe–Équateur ?' },
        options: { de: ['Gegenseitige Transparenz', 'Horizontale Kooperation', 'Frieden statt anonymer Kompensation', 'Gemeinsame Entscheidungen'], es: ['Transparencia mutua', 'Cooperación horizontal', 'Paz antes que compensaciones anónimas', 'Decisiones compartidas'], en: ['Mutual transparency', 'Horizontal cooperation', 'Peace over anonymous compensation', 'Shared decisions'], fr: ['Transparence mutuelle', 'Coopération horizontale', 'La paix avant les compensations anonymes', 'Décisions partagées'] } },
      { ui: 'sliders', q: { de: 'Verteile 100 % des Vertrauens:', es: 'Reparte 100 % de la confianza:', en: 'Split 100% of trust:', fr: 'Répartis 100 % de la confiance :' },
        poles: { de: ['Transparenz', 'Gegenseitigkeit', 'Langfristigkeit', 'Respekt vor lokalem Wissen'], es: ['Transparencia', 'Reciprocidad', 'Largo plazo', 'Respeto al saber local'], en: ['Transparency', 'Reciprocity', 'Long term', 'Respect for local knowledge'], fr: ['Transparence', 'Réciprocité', 'Long terme', 'Respect du savoir local'] } },
      { ui: 'free_text', q: { de: 'Was brauchst du von einer transkontinentalen Partnerschaft?', es: '¿Qué necesitas de una alianza transcontinental?', en: 'What do you need from a transcontinental alliance?', fr: 'De quoi as-tu besoin dans une alliance transcontinentale ?' } },
    ],
  },
];

const PATTERNS = { A: ['sliders', 'star_barometer', 'free_text'], B: ['multiple_choice', 'sliders', 'free_text'], C: ['star_barometer', 'multiple_choice', 'free_text'], D: ['sliders', 'multiple_choice', 'free_text'] };

// ---------- helpers SQL ----------
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const j = (o) => `'${JSON.stringify(o).replace(/'/g, "''")}'::jsonb`;
const uuid = (i) => `a2600000-0000-4000-8000-${String(i).padStart(12, '0')}`;

function checkBanned() {
  const bad = [];
  for (const m of MISSIONS) {
    const all = [m.title, m.subtitle, m.desc, ...m.blocks.map((b) => ({ q: b.q, options: b.options, poles: b.poles }))];
    for (const node of all) {
      for (const lang of LANGS) {
        const vals = [];
        if (node.q) vals.push(node.q[lang]);
        if (node.options) vals.push(...node.options[lang]);
        if (node.poles) vals.push(...node.poles[lang]);
        if (node[lang] !== undefined && typeof node[lang] === 'string') vals.push(node[lang]);
        for (const v of vals) {
          if (v == null) continue;
          for (const re of BANNED) if (re.test(v)) bad.push(`${m.code}/${lang}: ${re} -> ${v}`);
        }
      }
    }
  }
  if (bad.length) { console.error('BANNED TOKENS:\n' + bad.join('\n')); process.exit(1); }
}

function stepJson(block, lang) {
  const ui = block.ui;
  const base = { type: 'question', ui_type: ui, question: block.q[lang], is_required: true, correct_answer: null };
  if (ui === 'sliders') base.poles = block.poles[lang].map((p) => ({ pole: p }));
  if (ui === 'star_barometer') base.scale = 5;
  if (ui === 'multiple_choice') base.options = block.options[lang];
  if (ui === 'free_text') base.min_chars = 15;
  return base;
}

function genSeeds() {
  const out = [];
  MISSIONS.forEach((m, i) => {
    const id = uuid(i + 1);
    const uis = PATTERNS[m.pattern];
    m.blocks.forEach((b, k) => { if (b.ui !== uis[k]) throw new Error(`pattern mismatch ${m.code} block ${k}`); });
    const stepsEs = m.blocks.map((b) => stepJson(b, 'es'));
    out.push(`INSERT INTO public.genesis_missions (id, title, subtitle, description, extra_info, response_type, response_options, correct_answers, status, category, level, grade_unlock, points_cost, skill_category, auto_approve, impact_credit_reward, referrer_reward, reputation_reward, xp_rewards, steps, start_date, end_date, version, allow_skip, skip_penalty, global_penalty_percentage, target_role, wave_number, mission_code, pillar_primary, buy_in_points, cooldown_hours, sort_order, is_active)
VALUES (${q(id)}, ${q(m.title.es)}, ${q(m.subtitle.es)}, ${q(m.desc.es)}, NULL, 'multi-step', '[]'::jsonb, NULL, 'active', 'A', 0, ${m.wave}, 0, 'values', true, ${m.points}, 0, 0, ${j({ community: m.xp })}, ${j(stepsEs)}, NULL, NULL, 1, false, 0, 0, 'all', ${m.wave}, ${q(m.code)}, ${q(m.pillar)}, ${m.buy}, ${m.cd}, ${i % 4 + 1}, true)
ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, subtitle = EXCLUDED.subtitle, description = EXCLUDED.description, status = 'active', is_active = true, auto_approve = true, points_cost = 0, global_penalty_percentage = 0, wave_number = EXCLUDED.wave_number, mission_code = EXCLUDED.mission_code, pillar_primary = EXCLUDED.pillar_primary, buy_in_points = EXCLUDED.buy_in_points, cooldown_hours = EXCLUDED.cooldown_hours, sort_order = EXCLUDED.sort_order, impact_credit_reward = EXCLUDED.impact_credit_reward, xp_rewards = EXCLUDED.xp_rewards, steps = EXCLUDED.steps, grade_unlock = EXCLUDED.grade_unlock, updated_at = now();`);
    for (const lang of LANGS) {
      const stepsT = m.blocks.map((b) => stepJson(b, lang));
      out.push(`INSERT INTO public.genesis_mission_translations (genesis_mission_id, language_code, title, description, subtitle, extra_info, success_message, response_options, steps_translation)
VALUES (${q(id)}, ${q(lang)}, ${q(m.title[lang])}, ${q(m.desc[lang])}, ${q(m.subtitle[lang])}, NULL, NULL, '[]'::jsonb, ${j(stepsT)})
ON CONFLICT (genesis_mission_id, language_code) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description, subtitle = EXCLUDED.subtitle, steps_translation = EXCLUDED.steps_translation;`);
    }
  });
  return out.join('\n\n');
}

checkBanned();

const NEW_IDS = MISSIONS.map((_, i) => `'${uuid(i + 1)}'`).join(', ');
const notInNew = `id NOT IN (${NEW_IDS})`;

const sql = `-- ============================================================================
-- SYNC-6 / ea10 — Catálogo de 13 misiones de valores (4 idiomas) +
-- misiones previas a borrador (0 borrados) + consolidación pre-lanzamiento
-- de notificaciones (usuario + admin) + phase_mode = 'early_access' por defecto.
-- Idempotente: 0 DELETE sobre genesis_missions, sin tocar user_quest_responses.
-- Vocabulario Early Access: sin eG / Anteilseigner / accionistas / dividendos /
-- Agio / Startnext / € / § en los textos sembrados.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1) genesis_missions.status: CHECK idempotente que admite
--    'draft','active','inactive','archived' (amplía el CHECK previo si existe)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_con text;
BEGIN
  IF to_regclass('public.genesis_missions') IS NULL THEN RETURN; END IF;
  SELECT c.conname INTO v_con
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public' AND t.relname = 'genesis_missions'
    AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%status%'
  LIMIT 1;
  IF v_con IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.genesis_missions DROP CONSTRAINT IF EXISTS %I', v_con);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public' AND t.relname = 'genesis_missions'
      AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%draft%'
  ) THEN
    ALTER TABLE public.genesis_missions ADD CONSTRAINT genesis_missions_status_check
      CHECK (status IN ('draft', 'active', 'inactive', 'archived'));
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2) Misiones previas -> borrador (0 borrados, 0 toques a user_quest_responses)
--    2a) Renombra mission_code legacy para no colisionar con '1.1'..'4.2'
-- ----------------------------------------------------------------------------
UPDATE public.genesis_missions
SET mission_code = 'LEGACY_' || mission_code, updated_at = now()
WHERE ${notInNew}
  AND mission_code IS NOT NULL
  AND mission_code NOT LIKE 'LEGACY\\_%';

--    2b) Pasa todas las misiones previas a is_active = false, status = 'draft'
UPDATE public.genesis_missions
SET is_active = false, status = 'draft', updated_at = now()
WHERE ${notInNew};

-- ----------------------------------------------------------------------------
-- 3) admin_toggle_mission: desactivar -> 'draft', activar -> 'active'
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_toggle_mission(
  p_mission_id uuid,
  p_is_active boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
  PERFORM public.require_admin();
  UPDATE public.genesis_missions
  SET is_active = p_is_active,
      status = CASE WHEN p_is_active THEN 'active' ELSE 'draft' END,
      updated_at = now()
  WHERE id = p_mission_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'MISSION_NOT_FOUND: %', p_mission_id; END IF;
  PERFORM public.log_admin_action('toggle_mission', 'genesis_missions', p_mission_id::text,
    jsonb_build_object('is_active', p_is_active));
  RETURN jsonb_build_object('ok', true, 'mission_id', p_mission_id, 'is_active', p_is_active);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_toggle_mission(uuid,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_toggle_mission(uuid,boolean) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4) Catálogo: 13 misiones del Manual de Valores (olas 1-4) en de/es/en/fr.
--    UUIDs fijos a2600000-...-000000000001..0013; is_active=true, status='active',
--    auto_approve=true, points_cost=0, global_penalty_percentage=0.
--    Cada misión: 3 bloques interactivos (sliders 100% con poles, star_barometer
--    scale 5, multiple_choice 3-4 opciones, free_text al cierre) con
--    type='question', is_required=true, correct_answer=null y steps_translation
--    alineado 1:1 en longitud y estructura con steps.
-- ----------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS idx_gmt_mission_lang
  ON public.genesis_mission_translations (genesis_mission_id, language_code);

${genSeeds()}

-- ----------------------------------------------------------------------------
-- 5) phase_mode por defecto seguro: 'early_access' (ON CONFLICT DO NOTHING:
--    no pisa una fila ya configurada; una BD de producción sin la clave
--    arranca en early_access)
-- ----------------------------------------------------------------------------
INSERT INTO public.system_rules_config (rule_key, category, numeric_value, json_value, label_es, label_de, description_es, description_de)
VALUES ('phase_mode', 'early_access', NULL, '"early_access"'::jsonb,
  'Modo de fase (early_access / production)', 'Phasenmodus (early_access / production)',
  'En early_access los cobros están desactivados en la base de datos. En production se habilita la operativa completa.',
  'Im Modus early_access sind Zahlungen in der Datenbank deaktiviert. In production wird der Vollbetrieb freigeschaltet.')
ON CONFLICT (rule_key) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 6) Consolidación de notificaciones (usuario + admin)
--    RLS + grants idempotentes para que UserNotificationCenter y
--    AdminNotificationCenter lean/marquen sin 403/400 y Realtime funcione.
-- ----------------------------------------------------------------------------
GRANT SELECT, UPDATE, DELETE ON public.notifications TO authenticated;

DO $$ BEGIN
  IF to_regclass('public.notifications') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'notifications' AND policyname = 'notifications_select_own_or_admin') THEN
    EXECUTE 'CREATE POLICY "notifications_select_own_or_admin" ON public.notifications FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin())';
  END IF;
  IF to_regclass('public.notifications') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'notifications' AND policyname = 'notifications_update_own_or_admin') THEN
    EXECUTE 'CREATE POLICY "notifications_update_own_or_admin" ON public.notifications FOR UPDATE TO authenticated USING (user_id = auth.uid() OR public.is_admin()) WITH CHECK (user_id = auth.uid() OR public.is_admin())';
  END IF;
  IF to_regclass('public.notifications') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'notifications' AND policyname = 'notifications_delete_admin') THEN
    EXECUTE 'CREATE POLICY "notifications_delete_admin" ON public.notifications FOR DELETE TO authenticated USING (public.is_admin())';
  END IF;
END $$;

-- Helper server-only de inserción (dedupe por quien llama; sin RECORD sin asignar)
CREATE OR REPLACE FUNCTION public.ea10_notify(
  p_user_id uuid,
  p_title text,
  p_message text,
  p_type text DEFAULT 'system',
  p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
  IF p_user_id IS NULL OR btrim(COALESCE(p_title, '')) = '' OR btrim(COALESCE(p_message, '')) = '' THEN
    RETURN;
  END IF;
  INSERT INTO public.notifications (user_id, title, message, notification_type, metadata)
  VALUES (p_user_id, p_title, p_message, COALESCE(NULLIF(p_type, ''), 'system'), COALESCE(p_metadata, '{}'::jsonb));
END $fn$;
REVOKE ALL ON FUNCTION public.ea10_notify(uuid, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ea10_notify(uuid, text, text, text, jsonb) TO service_role;

-- Helper server-only: alerta admin a TODOS los perfiles role = 'admin'
CREATE OR REPLACE FUNCTION public.ea10_notify_admins(
  p_title text,
  p_message text,
  p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_admin public.profiles%ROWTYPE;
BEGIN
  FOR v_admin IN SELECT * FROM public.profiles WHERE role = 'admin' LOOP
    PERFORM public.ea10_notify(v_admin.id, p_title, p_message, 'admin_alert',
      COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object('for_admin_id', v_admin.id));
  END LOOP;
END $fn$;
REVOKE ALL ON FUNCTION public.ea10_notify_admins(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ea10_notify_admins(text, text, jsonb) TO service_role;

-- 6a) Registro de nuevo usuario -> admin_alert (bienvenida al usuario ya la
--     emite el trigger ea5 sobre profiles; aquí sólo la alerta admin)
CREATE OR REPLACE FUNCTION public.ea10_trg_fn_profiles_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
  PERFORM public.ea10_notify_admins('Nuevo registro',
    '@' || COALESCE(NEW.nickname, NEW.email) || ' se ha registrado en la plataforma.',
    jsonb_build_object('tab', 'users', 'route', '/admin?tab=users', 'new_user_id', NEW.id));
  RETURN NEW;
END $fn$;

-- 6b) Emisión de Land-Dollar -> usuario + admin_alert
CREATE OR REPLACE FUNCTION public.ea10_trg_fn_landdollar_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_nick text;
BEGIN
  SELECT COALESCE(nickname, email) INTO v_nick FROM public.profiles WHERE id = NEW.user_id;
  PERFORM public.ea10_notify(NEW.user_id, 'Land-Dollar emitido',
    'Se han emitido Land-Dollar para tu cuenta (' || COALESCE(NEW.amount, 0)::text || ').',
    'wallet', jsonb_build_object('source', 'land_dollar_tokens', 'route', '/dashboard/wallet'));
  PERFORM public.ea10_notify_admins('Emisión de Land-Dollar',
    '@' || COALESCE(v_nick, 'usuario') || ': emisión de Land-Dollar en su cuenta.',
    jsonb_build_object('tab', 'users', 'route', '/admin?tab=users', 'user_id', NEW.user_id));
  RETURN NEW;
END $fn$;

-- 6c) Alta en cofounder_waitlist -> confirmación usuario (ea5) + admin_alert con @nickname/email
CREATE OR REPLACE FUNCTION public.ea10_trg_fn_cofounder_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_nick text;
BEGIN
  SELECT COALESCE(nickname, email) INTO v_nick FROM public.profiles WHERE id = NEW.user_id;
  PERFORM public.ea10_notify_admins('Nueva solicitud de cofundador',
    '@' || COALESCE(v_nick, 'usuario') || ' (' || NEW.email || ') se anotó en la lista de cofundadores.',
    jsonb_build_object('tab', 'coop_ea1', 'route', '/admin?tab=coop_ea1', 'waitlist_id', NEW.id, 'user_id', NEW.user_id));
  RETURN NEW;
END $fn$;

-- 6d) mycelium_edges: solicitud pendiente (INSERT) y conexión aceptada (UPDATE a ACTIVE)
CREATE OR REPLACE FUNCTION public.ea10_trg_fn_mycelium_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_nick_low text;
  v_nick_high text;
BEGIN
  IF NEW.status = 'PENDING' THEN
    SELECT COALESCE(nickname, email) INTO v_nick_low FROM public.profiles WHERE id = NEW.user_low_id;
    SELECT COALESCE(nickname, email) INTO v_nick_high FROM public.profiles WHERE id = NEW.user_high_id;
    PERFORM public.ea10_notify(NEW.user_high_id, 'Solicitud de conexión pendiente',
      '@' || COALESCE(v_nick_low, 'un socio') || ' te envió una solicitud de conexión.',
      'myzel', jsonb_build_object('tab', 'coop_network', 'route', '/admin?tab=coop_network', 'edge_id', NEW.id));
    PERFORM public.ea10_notify(NEW.user_low_id, 'Solicitud de conexión enviada',
      'Tu solicitud a @' || COALESCE(v_nick_high, 'un socio') || ' está pendiente de aceptación.',
      'myzel', jsonb_build_object('tab', 'coop_network', 'route', '/admin?tab=coop_network', 'edge_id', NEW.id));
  END IF;
  RETURN NEW;
END $fn$;

CREATE OR REPLACE FUNCTION public.ea10_trg_fn_mycelium_update()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_nick_low text;
  v_nick_high text;
BEGIN
  IF NEW.status = 'ACTIVE' AND OLD.status IS DISTINCT FROM 'ACTIVE' THEN
    SELECT COALESCE(nickname, email) INTO v_nick_low FROM public.profiles WHERE id = NEW.user_low_id;
    SELECT COALESCE(nickname, email) INTO v_nick_high FROM public.profiles WHERE id = NEW.user_high_id;
    PERFORM public.ea10_notify(NEW.user_high_id, 'Conexión aceptada',
      '@' || COALESCE(v_nick_low, 'un socio') || ' aceptó tu solicitud de conexión.',
      'myzel', jsonb_build_object('tab', 'coop_network', 'route', '/admin?tab=coop_network', 'edge_id', NEW.id));
    PERFORM public.ea10_notify(NEW.user_low_id, 'Conexión aceptada',
      'Aceptaste la solicitud de @' || COALESCE(v_nick_high, 'un socio') || '.',
      'myzel', jsonb_build_object('tab', 'coop_network', 'route', '/admin?tab=coop_network', 'edge_id', NEW.id));
  END IF;
  RETURN NEW;
END $fn$;

-- 6e) submit_mission_response: respuesta con texto abierto (review_status='pending')
--     -> admin_alert para revisar en Co-Creación (el +P/+XP al usuario ya lo
--     emite submit_mission_response en ea7)
CREATE OR REPLACE FUNCTION public.ea10_trg_fn_uqr_admin()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_nick text;
  v_mcode text;
BEGIN
  IF NEW.review_status = 'pending' THEN
    SELECT COALESCE(nickname, email) INTO v_nick FROM public.profiles WHERE id = NEW.user_id;
    SELECT COALESCE(mission_code, title) INTO v_mcode FROM public.genesis_missions WHERE id = NEW.mission_id;
    PERFORM public.ea10_notify_admins('Respuesta abierta para Co-Creación',
      '@' || COALESCE(v_nick, 'un socio') || ' envió una respuesta de texto libre en la misión ' || COALESCE(v_mcode, '') || '.',
      jsonb_build_object('tab', 'coop_cocreation', 'route', '/admin?tab=coop_cocreation', 'mission_id', NEW.mission_id, 'user_id', NEW.user_id));
  END IF;
  RETURN NEW;
END $fn$;

-- 6f) submit_weekly_field_checkin -> notificación al usuario (+P y +XP)
CREATE OR REPLACE FUNCTION public.ea10_trg_fn_checkin_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
  PERFORM public.ea10_notify(NEW.user_id, 'Check-in semanal registrado',
    'Tu check-in de campo semanal suma +P y +XP a tu perfil.',
    'success', jsonb_build_object('source', 'weekly_field_checkin', 'tab', 'coop_missions', 'route', '/admin?tab=coop_missions'));
  RETURN NEW;
END $fn$;

-- 6g) claim_unlock_slot (Árbol de Habilidades) -> notificación al usuario al reclamar
CREATE OR REPLACE FUNCTION public.ea10_trg_fn_unlock_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_code text;
BEGIN
  SELECT COALESCE(code, title_es) INTO v_code FROM public.unlock_nodes_catalog WHERE id = NEW.node_id;
  PERFORM public.ea10_notify(NEW.user_id, 'Desbloqueo completado',
    'Has reclamado el desbloqueo del nodo ' || COALESCE(v_code, '') || ' del árbol de habilidades.',
    'success', jsonb_build_object('tab', 'coop_r4', 'route', '/admin?tab=coop_r4', 'node_id', NEW.node_id));
  RETURN NEW;
END $fn$;

-- 6h) admin_award_cocreation_bonus ya notifica al usuario con los puntos y
--     guarda admin_feedback (ea6/ea7); purchase_digital_shop_item ya notifica
--     comprador + admin_alert con dedupe_key anti-duplicados (ea6, verificado);
--     admin_broadcast_notification entrega directa a la campana (ea5).

-- Triggers idempotentes (0 RECORD sin asignar: se usa NEW/OLD implícito)
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE t.tgname = 'ea10_profiles_insert_notify' AND n.nspname = 'public' AND c.relname = 'profiles') THEN
    CREATE TRIGGER ea10_profiles_insert_notify AFTER INSERT ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.ea10_trg_fn_profiles_insert();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE t.tgname = 'ea10_landdollar_insert_notify' AND n.nspname = 'public' AND c.relname = 'land_dollar_tokens') THEN
    CREATE TRIGGER ea10_landdollar_insert_notify AFTER INSERT ON public.land_dollar_tokens FOR EACH ROW EXECUTE FUNCTION public.ea10_trg_fn_landdollar_insert();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE t.tgname = 'ea10_cofounder_admin_notify' AND n.nspname = 'public' AND c.relname = 'cofounder_waitlist') THEN
    CREATE TRIGGER ea10_cofounder_admin_notify AFTER INSERT ON public.cofounder_waitlist FOR EACH ROW EXECUTE FUNCTION public.ea10_trg_fn_cofounder_insert();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE t.tgname = 'ea10_mycelium_insert_notify' AND n.nspname = 'public' AND c.relname = 'mycelium_edges') THEN
    CREATE TRIGGER ea10_mycelium_insert_notify AFTER INSERT ON public.mycelium_edges FOR EACH ROW EXECUTE FUNCTION public.ea10_trg_fn_mycelium_insert();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE t.tgname = 'ea10_mycelium_update_notify' AND n.nspname = 'public' AND c.relname = 'mycelium_edges') THEN
    CREATE TRIGGER ea10_mycelium_update_notify AFTER UPDATE OF status ON public.mycelium_edges FOR EACH ROW EXECUTE FUNCTION public.ea10_trg_fn_mycelium_update();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE t.tgname = 'ea10_uqr_admin_notify' AND n.nspname = 'public' AND c.relname = 'user_quest_responses') THEN
    CREATE TRIGGER ea10_uqr_admin_notify AFTER INSERT ON public.user_quest_responses FOR EACH ROW EXECUTE FUNCTION public.ea10_trg_fn_uqr_admin();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE t.tgname = 'ea10_checkin_notify' AND n.nspname = 'public' AND c.relname = 'weekly_field_checkins') THEN
    CREATE TRIGGER ea10_checkin_notify AFTER INSERT ON public.weekly_field_checkins FOR EACH ROW EXECUTE FUNCTION public.ea10_trg_fn_checkin_insert();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE t.tgname = 'ea10_unlock_notify' AND n.nspname = 'public' AND c.relname = 'user_completed_unlocks') THEN
    CREATE TRIGGER ea10_unlock_notify AFTER INSERT ON public.user_completed_unlocks FOR EACH ROW EXECUTE FUNCTION public.ea10_trg_fn_unlock_insert();
  END IF;
END $$;
`;

const out = path.resolve(__dirname, '../supabase/migrations/20261218120000_ea10_values_catalog_and_prelaunch_consolidation.sql');
fs.writeFileSync(out, sql);
console.log('OK ->', out, sql.length, 'chars,', MISSIONS.length, 'missions x', LANGS.length, 'langs');
