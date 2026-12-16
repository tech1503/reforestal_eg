import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Medal } from 'lucide-react';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { fetchUserCosmeticBadges } from '@/utils/userBadges';
import { cn } from '@/lib/utils';

/**
 * SYNC-3 — Vitrina «Mis Insignias»: insignias cosméticas compradas en la
 * Tienda Digital, con diseño dorado/esmeralda. variant="card" (Perfil) muestra
 * también el estado vacío; variant="inline" (Panel de Control) solo se ve
 * cuando hay insignias.
 */
const BadgesShowcase = ({ variant = 'card' }) => {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const [badges, setBadges] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    if (!user?.id) { setLoading(false); return undefined; }
    const lang = (i18n.language || 'es').split('-')[0];
    fetchUserCosmeticBadges(user.id, lang)
      .then((b) => { if (alive) setBadges(Array.isArray(b) ? b : []); })
      .catch(() => { if (alive) setBadges([]); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [user?.id, i18n.language]);

  if (loading) return null;
  if (badges.length === 0 && variant !== 'card') return null;

  const chips = badges.map((b) => (
    <span
      key={b.id}
      title={b.description || t('profile.badges.cosmetic_desc', 'Insignia cosmética activa en tu perfil')}
      className="inline-flex items-center gap-1.5 rounded-full border border-gold/50 bg-gradient-to-r from-amber-300/25 via-gold/15 to-emerald-300/20 px-3 py-1 text-[11px] font-black text-gold shadow-[0_0_12px_-2px_rgba(207,156,42,0.55)]"
    >
      <Medal className="h-3.5 w-3.5" aria-hidden="true" />
      🏅 {b.title}
    </span>
  ));

  if (variant === 'inline') {
    return badges.length === 0 ? null : <div className="flex flex-wrap gap-2 mt-3">{chips}</div>;
  }

  return (
    <div className={cn('rounded-xl border border-gold/25 bg-black/20 p-4')}>
      <p className="text-[10px] font-black uppercase tracking-widest text-gold mb-2 flex items-center gap-1.5">
        <Medal className="h-3.5 w-3.5" aria-hidden="true" /> {t('profile.badges.title', 'Mis Insignias')}
      </p>
      {badges.length === 0 ? (
        <p className="text-xs text-[#F4F1EA]/50">{t('profile.badges.empty', 'Aún no has canjeado insignias en la Tienda Digital.')}</p>
      ) : (
        <div className="flex flex-wrap gap-2">{chips}</div>
      )}
    </div>
  );
};

export default BadgesShowcase;
