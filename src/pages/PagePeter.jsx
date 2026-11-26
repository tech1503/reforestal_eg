import React from 'react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Sprout } from 'lucide-react';
import LanguageSwitcher from '@/components/ui/LanguageSwitcher';
import { Button } from '@/components/ui/button';
import { useQrAttribution } from '@/hooks/useQrAttribution';
import { appUrlFor } from '@/utils/phase4Phygital';

const PagePeter = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // Fase 10: conexión real con campaigns_and_events (campaign_slug = 'peter')
  // + atribución persistente → /golden-hour/peter → /genesis-quest → Paso 3
  useQrAttribution('peter');

  return (
    <div className="min-h-screen bg-gradient-to-br from-background to-emerald-900 flex items-center justify-center p-6 text-white text-center">
      <header className="absolute top-0 left-0 w-full z-50 p-6 lg:px-12 flex justify-end">
        <LanguageSwitcher />
      </header>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="max-w-2xl bg-white/5 backdrop-blur-md p-10 rounded-3xl border border-emerald-500/30 shadow-lg"
      >
        <h1 className="text-5xl font-black text-emerald-400 mb-6">Willkommen Peter</h1>
        <p className="text-lg text-white/80 leading-relaxed">
          Schön, dass du hier bist.
        </p>
        <Button
          onClick={() => navigate('/golden-hour/peter')}
          className="mt-8 rounded-full bg-emerald-400 px-7 font-black text-emerald-950 hover:bg-emerald-300"
        >
          <Sprout className="mr-2 h-4 w-4" />
          {t('pageQr.cta_root', 'Enraizar mi 1 dm² ahora')}
          <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
        <p className="mt-4 text-[10px] font-bold uppercase tracking-[0.2em] text-emerald-200/60">
          {t('pageQr.url_note', 'Enlace canónico: {{url}}', { url: appUrlFor('peter') })}
        </p>
      </motion.div>
    </div>
  );
};

export default PagePeter;
