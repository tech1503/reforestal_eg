import React from 'react';
import { useTranslation } from 'react-i18next';
import { ExternalLink, Globe, HeartHandshake, ShieldCheck, Sparkles } from 'lucide-react';
import { useSystemConfig } from '@/contexts/SystemConfigContext';

/**
 * FASE EA2 — Esclusa triple hacia el proyecto externo independiente (enlace triple).
 *
 * Tres botones externos (target="_blank" rel="noopener noreferrer") hacia los
 * enlaces activos configurados en /admin (terra_utopia_links). Son enlaces
 * puros: 0 llamadas a la BD, 0 Puntos y 0 XP por aportar. Si un campo queda
 * vacío en /admin, su botón se oculta.
 */
const LINK_DEFS = [
  { key: 'website_url', icon: Globe, labelKey: 'ea2.airlock.website', labelDef: 'Sitio web' },
  { key: 'paypal_url', icon: HeartHandshake, labelKey: 'ea2.airlock.paypal', labelDef: 'PayPal' },
  { key: 'betterplace_url', icon: Sparkles, labelKey: 'ea2.airlock.betterplace', labelDef: 'betterplace.org' },
];

const TerraUtopiaAirlockCard = () => {
  const { t } = useTranslation();
  // EA12 — esclusa solo en Early Access: al pasar phase_mode a 'production' se auto-oculta
  const { terraUtopiaLinks, isEarlyAccess } = useSystemConfig();
  if (!isEarlyAccess) return null;
  const links = LINK_DEFS
    .map((l) => ({ ...l, url: String(terraUtopiaLinks?.[l.key] || '').trim() }))
    .filter((l) => l.url);

  return (
    <section aria-labelledby="ea2-airlock" className="rounded-2xl border border-gold/30 bg-card p-5 shadow-sm">
      <p id="ea2-airlock" className="text-[10px] font-black uppercase tracking-[0.22em] text-[#5b8370] dark:text-[#cf9c2a]">
        {t('ea2.airlock.overline', 'Eclusa de apoyo externo')}
      </p>
      <h2 className="mt-1 text-xl font-extrabold text-foreground">
        {t('ea2.airlock.title_pre', 'Proyecto externo independiente:')} <span className="text-gradient-gold">{'terra\u0020utopia e.V.'}</span>
      </h2>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        <strong className="text-foreground">{'terra\u0020utopia e.V.'}</strong>{' '}
        {t('ea2.airlock.independence', 'es un proyecto totalmente independiente de Reforestal: no compartimos datos, pagos ni usuarios.')}
      </p>
      <p className="mt-1 inline-flex items-start gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
        <ShieldCheck size={13} className="mt-0.5 shrink-0" />
        <span>{t('ea2.airlock.no_points', 'Aportar aquí no otorga Puntos ni XP en Reforestal: son proyectos separados.')}</span>
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        {links.map((l) => (
          <a
            key={l.key}
            href={l.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-full bg-gradient-gold px-5 py-2.5 text-sm font-black text-[#063127] shadow-glow transition hover:brightness-110"
          >
            <l.icon className="h-4 w-4" />
            {t(l.labelKey, l.labelDef)}
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        ))}
      </div>
    </section>
  );
};

export default TerraUtopiaAirlockCard;
