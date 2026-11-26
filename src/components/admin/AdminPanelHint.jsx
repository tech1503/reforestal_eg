import React from 'react';
import { Info, ScrollText } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/**
 * FASE 10 — Bloque de guía explicativa para los paneles admin.
 * Explica qué ejecuta el panel y recuerda que cada acción queda auditada.
 */
const AdminPanelHint = ({ text }) => {
  const { t } = useTranslation();
  return (
    <div className="rounded-xl border border-[#A3C9A8]/30 bg-[#2E4F3E]/5 dark:bg-white/5 p-3 flex items-start gap-2.5">
      <Info className="w-4 h-4 mt-0.5 shrink-0 text-[#2E4F3E] dark:text-[#A3C9A8]" />
      <p className="text-xs leading-relaxed text-muted-foreground">
        {text}
        <span className="ml-1.5 inline-flex items-center gap-1 font-bold text-[10px] uppercase tracking-wider text-[#2E4F3E] dark:text-[#A3C9A8]">
          <ScrollText className="w-3 h-3" />
          {t('phase10.common.audited', 'Cada acción queda registrada en la auditoría (admin_config_audit_log)')}
        </span>
      </p>
    </div>
  );
};

export default AdminPanelHint;
