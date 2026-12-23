import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Medal, Sprout, Trophy, Users } from 'lucide-react';
import { supabase } from '@/lib/customSupabaseClient';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { useToast } from '@/components/ui/use-toast';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import GoldCta from '@/components/ui/GoldCta';
import TerraUtopiaAirlockCard from '@/components/early-access/TerraUtopiaAirlockCard';
import { Link } from 'react-router-dom';
import { formatNumber } from '@/lib/utils';
import { notifyOnce } from '@/utils/notificationUtils';

/**
 * FASE EA2 — /dashboard/cofounders: progreso e hitos hacia el primer terreno
 * y la futura eG, ranking Pionero RGPD-safe (solo @nickname: nunca emails ni
 * nombres) y formulario sin compromiso a la lista de cofundadores
 * (upsert_cofounder_waitlist, consentimiento RGPD obligatorio, 0 P / 0 €).
 */
const MEDALS = ['🥇', '🥈', '🥉'];

// ?src=... capturado en App.jsx (ej. tu_school)
const readAcquisitionSource = () => {
  try { return window.sessionStorage.getItem('ea_acquisition_source') || null; } catch { return null; }
};

const CofoundersRankingSection = () => {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { toast } = useToast();
  const { earlyAccessRoadmap } = useSystemConfig();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [gdpr, setGdpr] = useState(false);
  const [busy, setBusy] = useState(false);

  const fetchRanking = useCallback(async () => {
    if (!user?.id) return;
    setLoading(true);
    try {
      const { data: d, error } = await supabase.rpc('get_early_access_cofounder_ranking', { p_limit: 50 });
      if (error) throw error;
      setData(d || null);
    } catch (err) {
      console.warn('[EA2] ranking no disponible:', err?.message || err);
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => { fetchRanking(); }, [fetchRanking]);

  // Foco/realtime: el ranking se refresca en vivo al cambiar candidatos, P o misiones
  useEffect(() => {
    if (!user?.id) return undefined;
    const onFocus = () => fetchRanking();
    window.addEventListener('focus', onFocus);
    const ch = supabase
      .channel('ea2_cofounder_ranking_live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'cofounder_waitlist' }, fetchRanking)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'p_ledger_events' }, fetchRanking)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'user_quest_responses' }, fetchRanking)
      .subscribe();
    return () => { window.removeEventListener('focus', onFocus); supabase.removeChannel(ch); };
  }, [user?.id, fetchRanking]);

  const handleJoin = async (e) => {
    e.preventDefault();
    if (!gdpr || busy) return;
    setBusy(true);
    try {
      const { error } = await supabase.rpc('upsert_cofounder_waitlist', {
        p_full_name: fullName.trim(),
        p_email: email.trim(),
        p_notes: notes.trim() || null,
        p_gdpr_consent: gdpr,
        p_acquisition_source: readAcquisitionSource(),
      });
      if (error) throw error;
      // EA5 — aviso en campana deduplicado (puente cliente; el trigger SQL cubre el resto)
      await notifyOnce(user?.id, 'cofounder_registered', 'notifications.ea5.cofounder.title', 'notifications.ea5.cofounder.msg', { route: '/dashboard/cofounders' }, 'success');
      toast({
        title: t('ea2.cofounders.form.success', '¡Listo!'),
        description: t('ea2.cofounders.form.success_desc', 'Registro guardado: gratuito, sin compromiso y sin emisión de Puntos (0 P / 0 €).'),
      });
      await fetchRanking();
    } catch (err) {
      toast({ variant: 'destructive', title: t('ea2.common.error', 'Error'), description: err?.message || String(err) });
    } finally {
      setBusy(false);
    }
  };

  const rm = earlyAccessRoadmap || {};
  const targetCof = Number(rm.target_cofounders ?? 30);
  const minCof = Number(rm.min_cofounders ?? 20);
  const targetHa = Number(rm.target_hectares ?? 10);
  const securedHa = Number(rm.secured_hectares ?? 0);
  const stage = Number(rm.stage ?? 1);
  const count = Number(data?.summary?.total_candidates ?? 0);
  const ranking = Array.isArray(data?.ranking) ? data.ranking : [];
  const myRank = data?.summary?.my_rank ?? null;
  const cofPct = targetCof > 0 ? Math.max(0, Math.min(100, (count / targetCof) * 100)) : 0;
  const haPct = targetHa > 0 ? Math.max(0, Math.min(100, (securedHa / targetHa) * 100)) : 0;

  const cardCls = 'rounded-2xl border border-border bg-card p-5 shadow-sm';
  const overlineCls = 'text-[10px] font-black uppercase tracking-[0.22em] text-[#5b8370] dark:text-[#A3C9A8] inline-flex items-center gap-1.5';

  return (
    <div className="space-y-6 pb-10">
      {/* Encabezado */}
      <div>
        <p className={overlineCls}><Trophy size={13} /> {t('ea2.cofounders.overline', 'Early Access · Cofundadores')}</p>
        <h1 className="mt-1 text-3xl md:text-4xl font-black tracking-tight text-[#1A1612] dark:text-[#F4F1EA]">
          {t('ea2.cofounders.title', 'Cofundadores pioneros')}
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          {t('ea2.cofounders.subtitle', 'Avance hacia el primer terreno y la futura cooperativa. Ranking RGPD-safe: solo se muestran apodos, nunca emails ni nombres.')}
        </p>
        {/* EA12 — enlace discreto a Pioneros (la entrada del Sidebar queda en Cofundadores) */}
        <p className="mt-2 text-[11px]">
          <Link to="/dashboard/founding_members" className="text-muted-foreground underline decoration-dotted underline-offset-4 hover:text-gold transition-colors">
            {t('ea2.cofounders.pioneers_link', 'Ver pioneros fundadores')}
          </Link>
        </p>
      </div>

      {/* Progreso e hitos */}
      <section aria-labelledby="ea2-progress" className={cardCls}>
        <p id="ea2-progress" className={overlineCls}><Sprout size={13} /> {t('ea2.cofounders.progress.title', 'Progreso e hitos')}</p>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm font-black text-foreground tabular-nums">
                {t('ea2.cofounders.progress.cofounders', 'Cofundadores {{count}} / {{target}}', { count, target: targetCof })}
              </p>
              <Badge className="border-gold/30 bg-gold/15 text-gold">
                {t('ea2.cofounders.progress.min', 'Meta mínima: {{min}}', { min: minCof })}
              </Badge>
            </div>
            <Progress value={cofPct} className="mt-2 h-2" indicatorClassName="bg-gradient-to-r from-[#2E4F3E] to-[#A3C9A8]" />
          </div>
          <div>
            <p className="text-sm font-black text-foreground tabular-nums">
              {t('ea2.cofounders.progress.land_pre', 'Terreno vía')} <span className="text-gradient-gold">{'terra\u0020utopia'}</span>
              {': '}
              {t('ea2.cofounders.progress.ha', '{{secured}} / {{target}} ha', { secured: securedHa, target: targetHa })}
            </p>
            <Progress value={haPct} className="mt-2 h-2" indicatorClassName="bg-gradient-gold" />
          </div>
        </div>

        {/* Hoja de ruta en 3 etapas hacia la futura eG */}
        <p className="mt-5 text-[10px] font-black uppercase tracking-[0.22em] text-muted-foreground">
          {t('ea2.cofounders.progress.roadmap_title', 'Hoja de ruta hacia la futura eG')}
        </p>
        <div className="mt-2 grid gap-3 md:grid-cols-3">
          {[1, 2, 3].map((s) => (
            <div
              key={s}
              className={`rounded-xl border p-3 ${s <= stage ? 'border-gold/40 bg-gold/5' : 'border-border bg-muted/20 opacity-70'}`}
            >
              <p className="text-xs font-black text-foreground">
                {t(`ea2.cofounders.progress.stage${s}`, `Etapa ${s}`)}
              </p>
              <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
                {t(`ea2.cofounders.progress.stage${s}_desc`, '')}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Ranking Pionero (RGPD-safe: solo @nickname, métricas y flags) */}
      <section aria-labelledby="ea2-ranking" className={cardCls}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p id="ea2-ranking" className={overlineCls}><Medal size={13} /> {t('ea2.cofounders.ranking.title', 'Ranking Pionero')}</p>
          {myRank !== null && myRank !== undefined && (
            <Badge className="border-emerald-400/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300">
              {t('ea2.cofounders.ranking.my_position', 'Tu posición: #{{rank}}', { rank: myRank })}
            </Badge>
          )}
        </div>
        {loading && ranking.length === 0 ? (
          <p className="inline-flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 size={12} className="animate-spin" /> {t('ea2.cofounders.ranking.loading', 'Cargando ranking…')}
          </p>
        ) : ranking.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('ea2.cofounders.ranking.empty', 'Sé el primero en aparecer aquí.')}</p>
        ) : (
          <ul className="divide-y divide-border/60">
            {ranking.map((r) => (
              <li key={r.rank} className={`flex flex-wrap items-center gap-x-3 gap-y-1 py-2 ${r.is_current_user ? '-mx-2 rounded-lg bg-gold/5 px-2' : ''}`}>
                <span className="w-8 shrink-0 text-center text-sm font-black tabular-nums text-foreground">
                  {r.rank <= 3 ? MEDALS[r.rank - 1] : `#${r.rank}`}
                </span>
                <span className="text-sm font-bold text-foreground">@{r.nickname}</span>
                {r.is_cofounder_candidate && (
                  <Badge className="border-gold/30 bg-gold/15 text-[9px] font-black uppercase tracking-wider text-gold">
                    {t('ea2.cofounders.ranking.candidate', 'Candidato a Cofundador')}
                  </Badge>
                )}
                {r.is_current_user && (
                  <Badge variant="outline" className="text-[9px] font-bold">{t('ea2.cofounders.ranking.you', 'Tú')}</Badge>
                )}
                <span className="ml-auto text-[11px] tabular-nums text-muted-foreground">
                  {formatNumber(r.missions_completed ?? 0)} {t('ea2.cofounders.ranking.missions', 'misiones')}
                  {' · '}{formatNumber(r.total_xp ?? 0)} {t('ea2.cofounders.ranking.xp', 'XP')}
                  {' · '}{formatNumber(r.total_points ?? 0)} {t('ea2.cofounders.ranking.points', 'P')}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Formulario sin compromiso (consentimiento RGPD obligatorio) */}
      <section aria-labelledby="ea2-form" className={cardCls}>
        <p id="ea2-form" className={overlineCls}><Users size={13} /> {t('ea2.cofounders.form.title', 'Formulario sin compromiso')}</p>
        <p className="mb-4 mt-1 text-xs leading-relaxed text-muted-foreground">
          {t('ea2.cofounders.form.legal', 'Gratuito y no vinculante: tus Puntos no tienen valor monetario ni otorgan ningún derecho exigible. Ventaja pionera: prioridad no monetaria al entrar en el Tramo 1 (Agio estatutario más bajo) cuando la cooperativa quede constituida.')}
        </p>
        <form onSubmit={handleJoin} className="grid gap-3 md:grid-cols-2">
          <div className="space-y-1.5">
            <Label className="text-foreground">{t('ea2.cofounders.form.name', 'Nombre completo')}</Label>
            <Input value={fullName} onChange={(e) => setFullName(e.target.value)} required />
          </div>
          <div className="space-y-1.5">
            <Label className="text-foreground">{t('ea2.cofounders.form.email', 'Email')}</Label>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div className="space-y-1.5 md:col-span-2">
            <Label className="text-foreground">{t('ea2.cofounders.form.notes', 'Notas (opcional)')}</Label>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border bg-muted/30 p-3 text-[11px] leading-snug text-muted-foreground md:col-span-2">
            <input
              type="checkbox"
              checked={gdpr}
              onChange={(e) => setGdpr(e.target.checked)}
              required
              aria-label={t('ea2.cofounders.form.gdpr', 'Consentimiento RGPD de futura cesión a la eG')}
              className="mt-0.5 shrink-0"
            />
            <span>
              {t('ea2.cofounders.form.gdpr', 'Acepto que, en el futuro, mi perfil y mi grafo de la red se cedan a Reforestal eG en constitución (consentimiento RGPD obligatorio).')}
            </span>
          </label>
          <div className="md:col-span-2">
            <GoldCta type="submit" disabled={!gdpr || busy || !fullName.trim() || !email.trim()}>
              {busy ? <Loader2 size={14} className="animate-spin" /> : null}
              {t('ea2.cofounders.form.submit', 'Unirme a la lista de cofundadores')}
            </GoldCta>
          </div>
        </form>
      </section>

      {/* Esclusa triple de apoyo externo */}
      <TerraUtopiaAirlockCard />
    </div>
  );
};

export default CofoundersRankingSection;
