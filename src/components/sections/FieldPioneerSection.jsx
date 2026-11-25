import React, { useEffect, useMemo, useState } from 'react';
import SectionIntro from '@/components/sections/SectionIntro';
import { useTranslation } from 'react-i18next';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { Loader2, ShieldCheck, BadgeCheck, FileText, CheckCircle2, XCircle, ScrollText } from 'lucide-react';
import { supabase } from '@/lib/customSupabaseClient';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useToast } from '@/components/ui/use-toast';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import WaxSeal from '@/components/myzel/WaxSeal';
import {
  D2D_MIN_LEVEL, D2D_EHRENKODEX_CODE, D2D_FILTER_QUESTIONS, D2D_FILTER_WINDOW_S,
  D2D_BANNED_TERMS, D2D_APPROVED_TERMS, totalLevelFromXp, d2dCertifiable,
} from '@/utils/phase5MissionsSkillTree';

/**
 * Fase 5 — Módulo In-App "Feld-Pionier / Deutsche Naturwertberatung" (D2D).
 * Se revela en Nivel ≥ 3 (120 XP). Guía por Der Ehrenkodex-Quest (D2D.0),
 * emite la Credencial Digital con Sello de Lacre 2.5D, el guion de filtro
 * de 30 s (2 preguntas Sí/No) y el nivel de privilegio Wachssiegel-Edition.
 */
const FieldPioneerSection = () => {
  const { t } = useTranslation();
  const { user, profile } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const shouldReduceMotion = useReducedMotion();

  const [xpByPillar, setXpByPillar] = useState({ A: 0, D: 0, C: 0 });
  const [kodexMission, setKodexMission] = useState(null);
  const [kodexDone, setKodexDone] = useState(false);
  const [certified, setCertified] = useState(false);
  const [tier, setTier] = useState('NONE');
  const [certifiedAt, setCertifiedAt] = useState(null);
  const [loading, setLoading] = useState(true);
  const [certifying, setCertifying] = useState(false);
  const [filterAnswers, setFilterAnswers] = useState({});

  useEffect(() => {
    const load = async () => {
      if (!user?.id) { setLoading(false); return; }
      try {
        const [xpRes, missionRes, respRes] = await Promise.all([
          supabase.from('user_xp').select('pillar, xp').eq('user_id', user.id),
          supabase.from('genesis_missions').select('id, mission_code, title').eq('mission_code', D2D_EHRENKODEX_CODE).eq('status', 'active').maybeSingle(),
          supabase.from('user_quest_responses').select('mission_id, review_status').eq('user_id', user.id).in('review_status', ['auto_approved', 'approved']),
        ]);
        const map = { A: 0, D: 0, C: 0 };
        (xpRes.data || []).forEach(row => {
          if (row.pillar === 'environment') map.A = row.xp;
          else if (row.pillar === 'data') map.D = row.xp;
          else if (row.pillar === 'community') map.C = row.xp;
        });
        setXpByPillar(map);
        setKodexMission(missionRes.data || null);
        const doneIds = new Set((respRes.data || []).map(r => r.mission_id));
        setKodexDone(!!missionRes.data && doneIds.has(missionRes.data.id));
        setCertified(!!profile?.field_pioneer_certified);
        setTier(profile?.wax_seal_privilege_tier || 'NONE');
        setCertifiedAt(profile?.field_pioneer_certified_at || null);
      } catch (e) { console.warn('[D2D] load:', e?.message || e); }
      finally { setLoading(false); }
    };
    load();
  }, [user?.id, profile?.field_pioneer_certified, profile?.wax_seal_privilege_tier]);

  const totalLevel = useMemo(() => totalLevelFromXp(xpByPillar), [xpByPillar]);
  const revealed = totalLevel >= D2D_MIN_LEVEL;
  const canCertify = d2dCertifiable(totalLevel, kodexDone);

  const handleCertify = async () => {
    setCertifying(true);
    try {
      const { data, error } = await supabase.rpc('certify_field_pioneer');
      if (error) throw error;
      setCertified(true);
      setTier(data?.tier || 'TRIAL_LVL3');
      setCertifiedAt(new Date().toISOString());
      toast({
        title: t('phase5.d2d.certified_title', '🌿 Feld-Pionier zertifiziert'),
        description: t('phase5.d2d.certified_desc', { tier: data?.tier, defaultValue: `Credencial Naturwertberater/in aktiviert. Wachssiegel-Tier: ${data?.tier}` }),
        className: 'bg-[#063127] text-white',
      });
    } catch (err) {
      toast({ variant: 'destructive', title: t('common.error'), description: err?.message || String(err) });
    } finally {
      setCertifying(false);
    }
  };

  if (loading) return <div className="h-64 flex justify-center items-center"><Loader2 className="w-10 h-10 animate-spin text-gold" /></div>;

  if (!revealed) {
    return (
      <div className="rounded-3xl border border-dashed border-border bg-card p-8 text-center">
        <ShieldCheck className="w-10 h-10 mx-auto mb-3 text-muted-foreground opacity-40" />
        <h2 className="text-xl font-black text-foreground mb-1">{t('phase5.d2d.title', 'Feld-Pionier / Deutsche Naturwertberatung')}</h2>
        <p className="text-sm text-muted-foreground max-w-md mx-auto">
          {t('phase5.d2d.locked_desc', { level: D2D_MIN_LEVEL, defaultValue: `Se revela en Nivel ≥ ${D2D_MIN_LEVEL} (120 XP totales). Ahora: Nivel ${totalLevel}.` })}
        </p>
      </div>
    );
  }

  const filterComplete = D2D_FILTER_QUESTIONS.every(q => filterAnswers[q.id] === 'yes' || filterAnswers[q.id] === 'no');

  return (
    <div className="relative w-full overflow-hidden rounded-3xl shadow-sm bg-card border border-border">
      <div className="p-5 md:p-8 space-y-6">
        <SectionIntro id="field_pioneer" />
        {/* Cabecera */}
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-gradient-gold-brand shadow-glow-brand rounded-xl text-[#063127]">
            <ShieldCheck className="w-5 h-5 md:w-6 md:h-6" />
          </div>
          <div>
            <h2 className="text-xl md:text-2xl font-bold text-foreground">{t('phase5.d2d.title', 'Feld-Pionier / Deutsche Naturwertberatung')}</h2>
            <p className="text-xs md:text-sm text-muted-foreground">{t('phase5.d2d.subtitle', 'Micro-certificación D2D · Credencial digital · Sello de lacre · Filtro de 30 s')}</p>
          </div>
          <div className="ml-auto">
            <Badge variant="outline" className="text-[10px] uppercase font-black text-gold border-gold/30 bg-gold/10">Nivel {totalLevel}</Badge>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Columna izquierda: Ehrenkodex-Quest + certificación */}
          <div className="glass-card p-5 space-y-4">
            <h3 className="font-black text-foreground flex items-center gap-2">
              <ScrollText className="w-4 h-4 text-gold" /> {t('phase5.d2d.kodex_title', 'Der Ehrenkodex-Quest')}
            </h3>
            <div className="text-xs text-muted-foreground space-y-1.5 leading-relaxed">
              <p>⚖️ §§ 55/56 GewO — {t('phase5.d2d.kodex_55', 'Reglas del Vertrieb')}</p>
              <p>
                🚫 {t('phase5.d2d.banned', 'Prohibido')}:
                {' '}<span className="font-black text-red-500">{D2D_BANNED_TERMS.join(' / ')}</span>
                {' '}→ ✅ <span className="font-black text-[#17a277]">{D2D_APPROVED_TERMS.join(' / ')}</span>
              </p>
              <p>⏱️ {t('phase5.d2d.filter_hint', { s: D2D_FILTER_WINDOW_S, defaultValue: `Guion de filtro de ${D2D_FILTER_WINDOW_S} segundos con 2 preguntas Sí/No.` })}</p>
            </div>

            {kodexDone ? (
              <div className="flex items-center gap-2 p-3 rounded-xl bg-[#17a277]/10 border border-[#17a277]/30 text-[#17a277] text-xs font-black">
                <CheckCircle2 className="w-4 h-4" /> {t('phase5.d2d.kodex_done', 'Ehrenkodex completado (+15 P, +30 XP C)')}
              </div>
            ) : kodexMission ? (
              <Button
                onClick={() => navigate(`/dashboard/mission/${kodexMission.id}`)}
                className="w-full bg-[#063127] hover:bg-[#5b8370] text-white font-bold rounded-xl h-11"
              >
                <FileText className="w-4 h-4 mr-2" /> {t('phase5.d2d.kodex_start', 'Comenzar Der Ehrenkodex-Quest (D2D.0)')}
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">{t('phase5.d2d.kodex_missing', 'La misión D2D.0 aún no está sembrada en el catálogo.')}</p>
            )}

            {/* Botón de certificación */}
            {certified ? (
              <div className="flex items-center gap-2 p-3 rounded-xl bg-gradient-gold-brand text-[#063127] text-xs font-black">
                <BadgeCheck className="w-4 h-4" /> {t('phase5.d2d.certified', 'Certificado')} · {tier}
                {certifiedAt && <span className="opacity-70 font-bold">{new Date(certifiedAt).toLocaleDateString()}</span>}
              </div>
            ) : (
              <Button
                onClick={handleCertify}
                disabled={!canCertify || certifying}
                className="w-full bg-gradient-gold-brand text-[#063127] font-black rounded-xl h-11 shadow-glow-brand hover:brightness-110 disabled:opacity-50"
              >
                {certifying ? <Loader2 className="w-4 h-4 animate-spin" /> : (
                  <span className="flex items-center justify-center gap-2">
                    <BadgeCheck className="w-4 h-4" />
                    {canCertify ? t('phase5.d2d.certify_button', 'Certificarme como Feld-Pionier') : t('phase5.d2d.certify_locked', { level: D2D_MIN_LEVEL, defaultValue: `Requiere Nivel ≥ ${D2D_MIN_LEVEL} + Ehrenkodex` })}
                  </span>
                )}
              </Button>
            )}

            {/* Privilegio de Sello de Lacre */}
            <div className="p-3 rounded-xl border border-border bg-muted/40">
              <p className="text-[10px] uppercase font-black text-muted-foreground mb-1">{t('phase5.d2d.wax_tier', 'Privilegio de Sello de Lacre (Wachssiegel-Edition)')}</p>
              <Badge className={cn(
                'font-black text-[10px]',
                tier === 'FULL_PRIVILEGE' ? 'bg-gradient-gold-brand text-[#063127]' : tier === 'TRIAL_LVL3' ? 'bg-[#5b8370]/20 text-[#5b8370] border border-[#5b8370]/40' : 'bg-muted text-muted-foreground'
              )}>
                {tier === 'FULL_PRIVILEGE' ? t('phase5.d2d.tier_full', 'FULL_PRIVILEGE') : tier === 'TRIAL_LVL3' ? t('phase5.d2d.tier_trial', 'TRIAL_LVL3') : 'NONE'}
              </Badge>
              <p className="text-[10px] text-muted-foreground mt-1.5 leading-snug">
                {t('phase5.d2d.tier_hint', 'FULL_PRIVILEGE con Nivel ≥ 4 y tasa de escaneo ≥ 40%, o Nivel ≥ 6.')}
              </p>
            </div>
          </div>

          {/* Columna derecha: Credencial 2.5D con Wachssiegel + filtro 30 s */}
          <div className="glass-card p-5 flex flex-col items-center text-center space-y-4">
            <h3 className="font-black text-foreground self-start w-full">{t('phase5.d2d.credential_title', 'Credencial Digital Oficial')}</h3>

            {/* Tarjeta credencial 2.5D */}
            <motion.div
              whileHover={shouldReduceMotion || !certified ? undefined : { rotateX: -8, rotateY: 10, scale: 1.03 }}
              transition={{ type: 'spring', stiffness: 200, damping: 18 }}
              className={cn(
                'tilt-scene w-full max-w-sm rounded-2xl border p-5 relative overflow-hidden',
                certified ? 'bg-gradient-hero-brand border-gold/50 shadow-glow-brand' : 'bg-muted/40 border-dashed border-border'
              )}
            >
              <div className="tilt-layer flex flex-col items-center gap-3">
                <WaxSeal size={certified ? 96 : 80} label={certified ? 'D2D' : '···'} />
                <div>
                  <p className={cn('font-black text-base', certified ? 'text-white' : 'text-muted-foreground')}>
                    {certified ? 'Naturwertberater/in' : t('phase5.d2d.credential_locked', 'Credencial bloqueada')}
                  </p>
                  <p className={cn('text-[11px] font-bold', certified ? 'text-gold' : 'text-muted-foreground')}>
                    {certified ? 'im Auftrag der Reforestal eG' : t('phase5.d2d.credential_hint', 'Se emite al certificarte (Nivel ≥ 3 + Ehrenkodex)')}
                  </p>
                  <p className={cn('text-[10px] mt-1 italic', certified ? 'text-[#c4d1c0]' : 'text-muted-foreground')}>
                    „Eine Initiative der Reforestal eG“ · D2D · Deutsche Naturwertberatung
                  </p>
                </div>
              </div>
            </motion.div>

            {/* Guion interactivo de filtro de 30 segundos */}
            <div className="w-full text-left space-y-2">
              <p className="text-[11px] font-black text-foreground flex items-center gap-1.5">
                ⏱️ {t('phase5.d2d.filter_title', { s: D2D_FILTER_WINDOW_S, defaultValue: `Guion de filtro de ${D2D_FILTER_WINDOW_S} segundos` })}
              </p>
              {D2D_FILTER_QUESTIONS.map((q, i) => (
                <div key={q.id} className="p-2.5 rounded-lg border border-border bg-muted/40">
                  <p className="text-[11px] font-bold text-foreground mb-1.5">{i + 1}. {t(q.labelKey, q.id)}</p>
                  <div className="flex gap-2">
                    {['yes', 'no'].map(opt => (
                      <button
                        key={opt}
                        type="button"
                        aria-pressed={filterAnswers[q.id] === opt}
                        onClick={() => setFilterAnswers(prev => ({ ...prev, [q.id]: opt }))}
                        className={cn(
                          'flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-black border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5b8370]',
                          filterAnswers[q.id] === opt
                            ? opt === 'yes' ? 'bg-[#17a277]/15 border-[#17a277]/50 text-[#17a277]' : 'bg-red-500/10 border-red-500/40 text-red-500'
                            : 'bg-background border-border text-muted-foreground hover:border-[#5b8370]/40'
                        )}
                      >
                        {opt === 'yes' ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                        {opt === 'yes' ? t('common.yes', 'Sí') : t('common.no', 'No')}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              <AnimatePresence>
                {filterComplete && (
                  <motion.p
                    initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
                    className="text-[11px] font-bold text-[#17a277] text-center"
                  >
                    ✅ {t('phase5.d2d.filter_ok', 'Filtro completado: nunca "Preis/Gewinn", siempre "versiegeltes Boden-Zertifikat / Bürger-Kontingent".')}
                  </motion.p>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default FieldPioneerSection;
