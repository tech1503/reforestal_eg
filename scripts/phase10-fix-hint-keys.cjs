#!/usr/bin/env node
// Añade las 2 claves que faltaban (phase10.visibility.hint, phase10.users.search_hint)
const fs = require('fs');
const add = {
  de: {
    hint: 'Jeder Schalter speichert den kompletten ui_feature_flags-Zustand über admin_update_system_rule (nur Admin, auditiert). Es wird nichts gelöscht: Der Bereich bekommt ein «Coming Soon»-Schloss und kann jederzeit wieder aktiviert werden.',
    search_hint: 'Sucht in profiles nach E-Mail, Name, Spitzname oder Weiterempfehlungscode (nur Admin über RLS).',
  },
  es: {
    hint: 'Cada interruptor guarda el estado completo de ui_feature_flags vía admin_update_system_rule (solo admin, auditado). Nada se borra: la sección queda con candado «Próximamente» y se reactiva cuando quieras.',
    search_hint: 'Busca en profiles por email, nombre, apodo o código de referido (solo admin vía RLS).',
  },
  en: {
    hint: 'Each switch saves the full ui_feature_flags state via admin_update_system_rule (admin only, audited). Nothing is deleted: the section gets a “Coming soon” lock and can be re-enabled anytime.',
    search_hint: 'Searches profiles by email, name, nickname or referral code (admin only via RLS).',
  },
  fr: {
    hint: 'Chaque interrupteur enregistre l’état complet de ui_feature_flags via admin_update_system_rule (admin uniquement, audité). Rien n’est supprimé : la section reçoit un verrou « Bientôt » et peut être réactivée à tout moment.',
    search_hint: 'Recherche dans profiles par email, nom, surnom ou code de parrainage (admin uniquement via RLS).',
  },
};
for (const l of ['de', 'es', 'en', 'fr']) {
  const f = `src/locales/${l}.json`;
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  j.phase10.visibility.hint = add[l].hint;
  j.phase10.users.search_hint = add[l].search_hint;
  fs.writeFileSync(f, JSON.stringify(j, null, 2) + '\n', 'utf8');
  console.log('ok', l);
}
