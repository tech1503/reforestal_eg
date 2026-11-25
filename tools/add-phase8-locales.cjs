#!/usr/bin/env node
/* Fase 8 — añade la sección `phase8` a los 4 locales (de/es/en/fr) con paridad de claves. */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

const phase8 = {
  de: {
    checkout_success_title: 'Zahlung von Stripe bestätigt',
    checkout_success_desc: 'Der verifizierte Webhook hat die Zahlung bestätigt: Plan aktiviert, m² verteilt und Cashflow 90/10 mit dem realen Nettobetrag ausgeführt.',
    checkout_cancel_title: 'Checkout abgebrochen',
    checkout_cancel_desc: 'Es wurde keine Zahlung vorgenommen. Du kannst es jederzeit erneut versuchen.',
    trueque_success_desc: 'Der Webhook hat die LIFO-Punkte und die EUR-Zahlung liquidiert (Netto-Cashflow 90/10).',
    stripe_not_configured: 'Stripe-Zahlungsweg in dieser Umgebung noch nicht konfiguriert',
    stripe_not_configured_desc: 'Bitte STRIPE_SECRET_KEY und STRIPE_WEBHOOK_SECRET in den Supabase-Edge-Functions hinterlegen, um reale Zahlungen zu ermöglichen.',
    trueque: { pay_eur_stripe: 'Tausch · {{points}} P + {{eur}} mit Stripe' },
    subs: { pay_stripe: 'Mit Stripe zahlen · {{plan}}' },
    stripe_guide_title: 'Stripe-Gateway in dieser Umgebung noch nicht konfiguriert',
    stripe_guide_desc: 'Aus Sicherheitsgründen wird ohne verifizierten Stripe-Webhook kein Zahlungsplan aktiviert. Konfiguriere die Schlüssel — dann ist die Zahlung real und idempotent (80 % netto).',
    pass_apple_cta: 'Zu Apple Wallet hinzufügen',
    pass_google_cta: 'Zu Google Wallet hinzufügen',
    pass_not_configured: 'Die nativen Zertifikate (APPLE_PASS_CERT_PEM / GOOGLE_WALLET_SERVICE_ACCOUNT) sind noch nicht geladen: Nutze den PNG-Download 15×6,4 cm unten.',
    pass_manifest_only: 'Pass im Manifest-Modus',
    pass_manifest_only_desc: 'Das signierte Manifest wurde erzeugt; die hochauflösende PNG-Karte steht unten zum Download bereit.',
    pass_apple_ok: '.pkpass heruntergeladen — öffnen, um ihn zu Apple Wallet hinzuzufügen.',
    pass_google_ok: 'Google Wallet wird geöffnet — Karte auf dem Handy speichern.',
    pass_provider_unavailable: 'Für diesen Anbieter ist noch kein Zertifikat konfiguriert; probiere den anderen oder lade das PNG herunter.',
    pass_error: 'Pass konnte nicht erstellt werden',
  },
  es: {
    checkout_success_title: 'Pago confirmado por Stripe',
    checkout_success_desc: 'El webhook verificado confirmó el pago: plan activado, m² dispersados y cashflow 90/10 ejecutado con el neto real.',
    checkout_cancel_title: 'Checkout cancelado',
    checkout_cancel_desc: 'No se realizó ningún cobro. Puedes reintentar cuando quieras.',
    trueque_success_desc: 'El webhook liquidó los puntos LIFO y el pago EUR (cashflow neto 90/10).',
    stripe_not_configured: 'Pasarela Stripe aún no configurada en este entorno',
    stripe_not_configured_desc: 'Configura STRIPE_SECRET_KEY y STRIPE_WEBHOOK_SECRET en las Edge Functions de Supabase para habilitar cobros reales.',
    trueque: { pay_eur_stripe: 'Truequear · {{points}} P + {{eur}} con Stripe' },
    subs: { pay_stripe: 'Pagar con Stripe · {{plan}}' },
    stripe_guide_title: 'Pasarela Stripe aún no configurada en este entorno',
    stripe_guide_desc: 'Por seguridad, ningún plan de pago se activa sin un webhook verificado de Stripe. Configura las claves y el pago será real e idempotente (80 % neto).',
    pass_apple_cta: 'Añadir a Apple Wallet',
    pass_google_cta: 'Añadir a Google Wallet',
    pass_not_configured: 'Los certificados nativos (APPLE_PASS_CERT_PEM / GOOGLE_WALLET_SERVICE_ACCOUNT) aún no están cargados: usa la descarga PNG 15×6,4 cm de abajo.',
    pass_manifest_only: 'Pase en modo manifiesto',
    pass_manifest_only_desc: 'Se generó el manifiesto firmado; la tarjeta PNG de alta resolución está lista para descargar abajo.',
    pass_apple_ok: '.pkpass descargado — ábrelo para añadirlo a Apple Wallet.',
    pass_google_ok: 'Abriendo Google Wallet — guarda la tarjeta en tu móvil.',
    pass_provider_unavailable: 'Este proveedor aún no tiene certificado configurado; prueba el otro o descarga el PNG.',
    pass_error: 'No se pudo generar el pase',
  },
  en: {
    checkout_success_title: 'Payment confirmed by Stripe',
    checkout_success_desc: 'The verified webhook confirmed the payment: plan activated, m² distributed and 90/10 cashflow executed with the real net amount.',
    checkout_cancel_title: 'Checkout cancelled',
    checkout_cancel_desc: 'No charge was made. You can retry anytime.',
    trueque_success_desc: 'The webhook settled the LIFO points and the EUR payment (net 90/10 cashflow).',
    stripe_not_configured: 'Stripe gateway not yet configured in this environment',
    stripe_not_configured_desc: 'Set STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET in the Supabase Edge Functions to enable real payments.',
    trueque: { pay_eur_stripe: 'Barter · {{points}} P + {{eur}} with Stripe' },
    subs: { pay_stripe: 'Pay with Stripe · {{plan}}' },
    stripe_guide_title: 'Stripe gateway not yet configured in this environment',
    stripe_guide_desc: 'For security, no payment plan is activated without a verified Stripe webhook. Configure the keys and payment will be real and idempotent (80 % net).',
    pass_apple_cta: 'Add to Apple Wallet',
    pass_google_cta: 'Add to Google Wallet',
    pass_not_configured: 'Native certificates (APPLE_PASS_CERT_PEM / GOOGLE_WALLET_SERVICE_ACCOUNT) are not loaded yet: use the 15×6.4 cm PNG download below.',
    pass_manifest_only: 'Pass in manifest mode',
    pass_manifest_only_desc: 'The signed manifest was generated; the high-resolution PNG card is ready to download below.',
    pass_apple_ok: '.pkpass downloaded — open it to add it to Apple Wallet.',
    pass_google_ok: 'Opening Google Wallet — save the card on your phone.',
    pass_provider_unavailable: 'This provider has no certificate configured yet; try the other one or download the PNG.',
    pass_error: 'Could not generate the pass',
  },
  fr: {
    checkout_success_title: 'Paiement confirmé par Stripe',
    checkout_success_desc: 'Le webhook vérifié a confirmé le paiement : plan activé, m² distribués et cashflow 90/10 exécuté avec le montant net réel.',
    checkout_cancel_title: 'Checkout annulé',
    checkout_cancel_desc: 'Aucun prélèvement effectué. Vous pouvez réessayer à tout moment.',
    trueque_success_desc: 'Le webhook a liquidé les points LIFO et le paiement EUR (cashflow net 90/10).',
    stripe_not_configured: 'Passerelle Stripe pas encore configurée dans cet environnement',
    stripe_not_configured_desc: 'Définissez STRIPE_SECRET_KEY et STRIPE_WEBHOOK_SECRET dans les Edge Functions Supabase pour activer les paiements réels.',
    trueque: { pay_eur_stripe: 'Troquer · {{points}} P + {{eur}} avec Stripe' },
    subs: { pay_stripe: 'Payer avec Stripe · {{plan}}' },
    stripe_guide_title: 'Passerelle Stripe pas encore configurée dans cet environnement',
    stripe_guide_desc: 'Par sécurité, aucun plan de paiement n’est activé sans webhook Stripe vérifié. Configurez les clés : le paiement sera réel et idempotent (80 % net).',
    pass_apple_cta: 'Ajouter à Apple Wallet',
    pass_google_cta: 'Ajouter à Google Wallet',
    pass_not_configured: 'Les certificats natifs (APPLE_PASS_CERT_PEM / GOOGLE_WALLET_SERVICE_ACCOUNT) ne sont pas encore chargés : utilisez le téléchargement PNG 15×6,4 cm ci-dessous.',
    pass_manifest_only: 'Pass en mode manifeste',
    pass_manifest_only_desc: 'Le manifeste signé a été généré ; la carte PNG haute résolution est prête à télécharger ci-dessous.',
    pass_apple_ok: '.pkpass téléchargé — ouvrez-le pour l’ajouter à Apple Wallet.',
    pass_google_ok: 'Ouverture de Google Wallet — enregistrez la carte sur votre téléphone.',
    pass_provider_unavailable: 'Ce fournisseur n’a pas encore de certificat configuré ; essayez l’autre ou téléchargez le PNG.',
    pass_error: 'Impossible de générer le pass',
  },
};

for (const [locale, section] of Object.entries(phase8)) {
  const file = path.join(ROOT, 'src', 'locales', `${locale}.json`);
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  json.phase8 = section;
  fs.writeFileSync(file, JSON.stringify(json, null, 2) + '\n');
  console.log(`[phase8-locales] ${locale}.json actualizado (${Object.keys(section).length} claves)`);
}
