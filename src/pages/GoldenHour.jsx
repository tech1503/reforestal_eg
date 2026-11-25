/**
 * FASE 4 — La "Golden Hour" completa (Pantallas 1–13), conectada end-to-end
 * a los RPCs de Staging: resolve_qr_code, search_sponsor_nicknames,
 * submit_genesis_quest, complete_step3_rooting, submit_pioneer_legacy_claim,
 * submit_mission_response.
 *
 * Paleta bio-digital: #1A1612 humus · #2E4F3E bosque · #A3C9A8 brote · #F4F1EA hueso.
 * Progressive Disclosure: Pantalla 1 sin navegación, sin contador de puntos
 * ni barras de XP. Geometría del billete 2,34:1 (15 × 6,4 cm).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { ArrowRight, CheckCircle2, Loader2, Sparkles, Star, Leaf, HeartHandshake, LandPlot, Coins, Share2, Mail } from 'lucide-react';
import { supabase } from '@/lib/customSupabaseClient';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useToast } from '@/components/ui/use-toast';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  resolveQrCode, searchSponsorNicknames, submitGenesisQuest, completeStep3Rooting,
  submitPioneerLegacyClaim, submitMissionResponse, fetchDayOneMissions,
} from '@/services/phygitalService';
import {
  PHYGITAL_COLORS, LAND_DOLLAR_ASPECT, GENESIS_PAIRWISE, goldenHourBalance, genesisAnswersPayload,
  normalizeQrCode, readAttribution, persistAttribution,
} from '@/utils/phase4Phygital';
import landDollarBaseImg from '@/assets/land-dolar-base1.webp';
import soilImg from '@/assets/vegetacion-ref-arbol.webp';

const TOTAL_SCREENS = 13;

// Animación CSS pura de la Pantalla 1 (arte 1,2 s → crossfade 1,8 s hacia suelo vivo)
const SCREEN1_CSS = `
@keyframes ghCrossfade {
  0%   { opacity: 1; transform: scale(1); }
  100% { opacity: 0; transform: scale(1.03); }
}
@keyframes ghSoilIn {
  0%   { opacity: 0; transform: scale(1.03); }
  100% { opacity: 1; transform: scale(1); }
}
.gh-art { animation: ghCrossfade 1.8s ease-in-out 1.2s forwards; }
.gh-soil { animation: ghSoilIn 1.8s ease-in-out 1.2s both; }
@media (prefers-reduced-motion: reduce) {
  .gh-art { animation-duration: 0.2s; animation-delay: 0.2s; }
  .gh-soil { animation-duration: 0.2s; animation-delay: 0.2s; }
}
`;

const AHA_PHRASES = {
  A: 'Cada m² que aseguras es suelo vivo que nadie puede quitarte.',
  D: 'La transparencia es el sistema inmunológico de una economía sana.',
  C: 'Una red viva crece cuando cada nodo se siente visto.',
};

const PROFILE_RESULT_BY_PILLAR = { A: 'Ambiente', C: 'Colaboracion', D: 'Datos_solidos' };

const Spotlight = ({ index, title, body, onSkip }) => (
  <motion.div
    key={`spot-${index}`}
    initial={{ opacity: 0, scale: 0.96 }}
    animate={{ opacity: 1, scale: 1 }}
    exit={{ opacity: 0, scale: 1.02 }}
    transition={{ duration: 0.4 }}
    className="flex flex-col items-center text-center px-4"
  >
    <div className="flex h-16 w-16 items-center justify-center rounded-full border border-[#A3C9A8]/50 bg-[#2E4F3E]/50 shadow-[0_0_40px_-8px_rgba(163,201,168,0.6)]">
      {index === 0 ? <LandPlot className="w-8 h-8 text-[#A3C9A8]" /> : index === 1 ? <Coins className="w-8 h-8 text-[#A3C9A8]" /> : <HeartHandshake className="w-8 h-8 text-[#A3C9A8]" />}
    </div>
    <h2 className="mt-5 max-w-lg text-2xl sm:text-3xl font-black tracking-tight text-[#F4F1EA]">{title}</h2>
    <p className="mt-3 max-w-md text-sm leading-relaxed text-[#F4F1EA]/70">{body}</p>
    <button type="button" onClick={onSkip} className="mt-6 text-[11px] font-bold uppercase tracking-[0.2em] text-[#A3C9A8]/80 hover:text-[#A3C9A8]">
      {index < 2 ? 'Siguiente →' : 'Continuar →'}
    </button>
  </motion.div>
);

// Renderiza un paso de misión según ui_type (engine submit_mission_response)
const MissionStep = ({ step, value, onChange, t }) => {
  if (!step) return null;
  const ui = step.ui_type || 'free_text';

  if (ui === 'single_choice' || ui === 'multiple_choice') {
    return (
      <div className="grid gap-2.5">
        {(step.options || []).map((opt, i) => {
          const selected = ui === 'single_choice' ? String(value) === String(i) : Array.isArray(value) && value.includes(String(i));
          return (
            <button
              key={i}
              type="button"
              onClick={() => onChange(ui === 'single_choice' ? String(i) : selected ? (value || []).filter((v) => v !== String(i)) : [...(value || []), String(i)])}
              className={`rounded-xl border p-3.5 text-left text-sm font-semibold transition-all ${selected ? 'border-[#A3C9A8] bg-[#2E4F3E]/60 text-[#F4F1EA] shadow-[0_0_20px_-6px_rgba(163,201,168,0.7)]' : 'border-white/15 bg-black/25 text-[#F4F1EA]/75 hover:border-[#A3C9A8]/50'}`}
            >
              {String(opt)}
            </button>
          );
        })}
      </div>
    );
  }

  if (ui === 'star_barometer' || ui === 'scale_5') {
    return (
      <div className="flex items-center justify-center gap-2">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" aria-label={`${n}/5`} onClick={() => onChange(n)}>
            <Star className={`w-9 h-9 transition-colors ${Number(value) >= n ? 'fill-[#A3C9A8] text-[#A3C9A8]' : 'text-[#F4F1EA]/30 hover:text-[#A3C9A8]/60'}`} />
          </button>
        ))}
      </div>
    );
  }

  if (ui === 'percent_regulator' || ui === 'circular_slider') {
    const poles = step.poles || [];
    const vals = value || {};
    const sum = poles.reduce((s, p) => s + (Number(vals[p.pole]) || 0), 0);
    return (
      <div className="space-y-3">
        {poles.map((p) => (
          <div key={p.pole}>
            <div className="flex justify-between text-xs font-bold text-[#F4F1EA]/80">
              <span>{p.pole}</span>
              <span className="tabular-nums">{Number(vals[p.pole]) || 0}%</span>
            </div>
            <input
              type="range" min={0} max={100} step={5}
              value={Number(vals[p.pole]) || 0}
              onChange={(e) => onChange({ ...vals, [p.pole]: Number(e.target.value) })}
              className="w-full accent-[#A3C9A8]"
              aria-label={p.pole}
            />
          </div>
        ))}
        <p className={`text-xs font-black tabular-nums ${sum === 100 ? 'text-[#A3C9A8]' : 'text-amber-300'}`}>Σ {sum} / 100</p>
      </div>
    );
  }

  // free_text / two_phase_text
  return (
    <textarea
      value={typeof value === 'string' ? value : ''}
      onChange={(e) => onChange(e.target.value)}
      rows={4}
      placeholder={step.placeholder || ''}
      className="w-full rounded-xl border border-white/15 bg-black/25 p-3.5 text-sm text-[#F4F1EA] placeholder:text-[#F4F1EA]/30 focus:border-[#A3C9A8] focus:outline-none"
    />
  );
};

const GoldenHour = () => {
  const { t } = useTranslation();
  const { slug } = useParams();
  const navigate = useNavigate();
  const { user, signUp, fetchProfile } = useAuth();
  const { toast } = useToast();

  const code = useMemo(() => normalizeQrCode(slug || ''), [slug]);
  const [resolved, setResolved] = useState(() => readAttribution()?.resolved || null);
  const [screen, setScreen] = useState(1);
  const [phase, setPhase] = useState('art'); // Pantalla 1: art -> soil
  const [answers, setAnswers] = useState([]); // pilares A/D/C elegidos en pantallas 2-4
  const [aha, setAha] = useState(null);
  const [missions, setMissions] = useState({ mission1b: null, mission1c: null });
  const [missionKey, setMissionKey] = useState('mission1b'); // 'mission1b' | 'mission1c'
  const [missionStep, setMissionStep] = useState(0);
  const [missionAnswers, setMissionAnswers] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [symbiose, setSymbiose] = useState(false);
  // Fase 5 — Paso 3: aviso elegante inline cuando el entorno exige verificación de email
  const [emailPending, setEmailPending] = useState(false);

  // Pantalla 5 — formulario de cuenta
  const [form, setForm] = useState({ name: '', nickname: '', email: '', password: '', magicLink: false });
  const [sponsorQuery, setSponsorQuery] = useState('');
  const [sponsorOptions, setSponsorOptions] = useState([]);
  const [sponsorPick, setSponsorPick] = useState(null);
  const [pioneerOpen, setPioneerOpen] = useState(false);
  const [pioneer, setPioneer] = useState({ platform: 'terra_utopia', legacyEmail: '', amount: '', date: '', proof: '' });

  const timerRef = useRef(null);
  const prefersReducedMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Resolver el código (y attribution) al entrar
  useEffect(() => {
    if (!code) return;
    persistAttribution(code, readAttribution()?.resolved || null);
    resolveQrCode(code).then((r) => {
      setResolved(r);
      persistAttribution(code, r);
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  // Cargar misiones Día 1 reales desde BD
  useEffect(() => {
    fetchDayOneMissions().then(setMissions).catch((err) => console.warn('[GoldenHour] missions:', err?.message || err));
  }, []);

  // Pantalla 1: animación CSS 1,2 s arte -> 1,8 s crossfade a suelo vivo + vibrate(40)
  useEffect(() => {
    if (screen !== 1) return undefined;
    const id = window.setTimeout(() => {
      setPhase('soil');
      try { navigator.vibrate?.(40); } catch { /* no soportado */ }
    }, prefersReducedMotion ? 400 : 1200);
    return () => window.clearTimeout(id);
  }, [screen, prefersReducedMotion]);

  // Autocompletado de padrino (search_sponsor_nicknames, ejecutable por anon)
  useEffect(() => {
    if (!sponsorQuery || sponsorQuery.trim().length < 2) { setSponsorOptions([]); return undefined; }
    const id = window.setTimeout(async () => {
      try {
        const rows = await searchSponsorNicknames(sponsorQuery.trim());
        setSponsorOptions(Array.isArray(rows) ? rows : []);
      } catch { setSponsorOptions([]); }
    }, 250);
    return () => window.clearTimeout(id);
  }, [sponsorQuery]);

  // Micro-copy dinámica Pantalla 1
  const welcome = useMemo(() => {
    const r = resolved;
    if (r?.type === 'nickname') {
      return {
        variant: 'A',
        title: t('goldenHour.welcome_sponsor', 'Bienvenido al Micelio – invitado por {{name}}', { name: sponsorOptions[0]?.display_name || code }),
      };
    }
    if (r?.type === 'campaign' && (r.headline || r.custom_headline)) {
      return { variant: 'B', title: r.headline || r.custom_headline, sub: r.subline || r.custom_subline || '' };
    }
    return { variant: 'B', title: t('goldenHour.welcome_community', 'Bienvenido al Micelio – tu primer pedazo de tierra viva'), sub: '' };
  }, [resolved, code, sponsorOptions, t]);

  const showManualSponsor = resolved?.type === 'campaign' && resolved?.show_manual_sponsor_input === true;

  // --- Acciones -----------------------------------------------------------
  const handleGenesisChoice = (pillar) => {
    if (answers.length >= GENESIS_PAIRWISE.length) return;
    const next = [...answers, pillar];
    setAnswers(next);
    setAha(pillar);
    timerRef.current = window.setTimeout(() => {
      setAha(null);
      setScreen((s) => Math.min(s + 1, 5));
    }, prefersReducedMotion ? 300 : 1600);
  };

  const fingerprint = useMemo(() => {
    try {
      const raw = `${navigator.userAgent || ''}|${navigator.language || ''}|${screen?.width || ''}x${screen?.height || ''}`;
      let h = 0;
      for (let i = 0; i < raw.length; i++) h = (h * 31 + raw.charCodeAt(i)) | 0;
      return `fp_${Math.abs(h)}`;
    } catch { return null; }
  }, []);

  const handleAccountSubmit = async (e) => {
    e?.preventDefault?.();
    if (submitting) return;
    setSubmitting(true);
    try {
      let uid = user?.id || null;

      if (!uid) {
        if (form.magicLink) {
          const { error } = await supabase.auth.signInWithOtp({ email: form.email, options: { emailRedirectTo: `${window.location.origin}/golden-hour/${encodeURIComponent(code)}` } });
          if (error) throw error;
          toast({
            title: t('goldenHour.magic_sent', '🌱 Enlace mágico enviado — revisa tu email'),
            description: t('goldenHour.magic_sent_desc', 'Al confirmar el enlace, tu suelo quedará enraizado automáticamente.'),
            className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
          });
          setSubmitting(false);
          return;
        }
        if (!form.email || !form.password || form.password.length < 8) {
          throw new Error(t('goldenHour.form_invalid', 'Email y contraseña (mín. 8 caracteres) son obligatorios'));
        }
        const signUpRes = await signUp(form.email, form.password, form.name, form.nickname);
        uid = signUpRes?.user?.id || signUpRes?.session?.user?.id || null;
        // Si staging exige verificación de email, no hay sesión todavía: transparente
        if (!uid) {
          setEmailPending(true);
          toast({
            title: t('goldenHour.verify_email', '🌱 Casi listo — confirma tu email'),
            description: t('goldenHour.verify_email_desc', 'Te enviamos un enlace de verificación. Al confirmarlo, enraizamos tu 1 dm².'),
            className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
          });
          try { localStorage.setItem('pending_golden_hour', JSON.stringify({ code, answers })); } catch { /* noop */ }
          setSubmitting(false);
          return;
        }
      }

      // 1) Genesis Quest (pantallas 2-4): +20 XP A base + 3×5 XP pilares elegidos
      const pillarCounts = answers.reduce((acc, p) => { acc[p] = (acc[p] || 0) + 1; return acc; }, {});
      const dominantPillar = Object.entries(pillarCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'A';
      const profileResult = PROFILE_RESULT_BY_PILLAR[dominantPillar];
      try {
        await submitGenesisQuest({
          userId: uid,
          profileResult,
          sessionId: `gh_${Date.now()}`,
          idempotencyKey: `genesis_quest:${uid}`,
          answers: genesisAnswersPayload(answers),
        });
      } catch (err) { console.warn('[GoldenHour] genesis:', err?.message || err); }

      // 2) Pionier-Weiche (acordeón)
      if (pioneerOpen && (pioneer.legacyEmail || pioneer.amount)) {
        try {
          await submitPioneerLegacyClaim({
            platform: pioneer.platform,
            legacyEmail: pioneer.legacyEmail || null,
            legacyAmount: pioneer.amount ? Number(pioneer.amount) : null,
            legacyProof: pioneer.proof || null,
            notes: pioneer.date ? `fecha aprox.: ${pioneer.date}` : null,
          });
        } catch (err) { console.warn('[GoldenHour] pioneer claim:', err?.message || err); }
      }

      // 3) Paso 3 — enraizamiento con cascada Stop-Loss del padrino
      const sponsorCode = sponsorPick?.nickname || (resolved?.type === 'nickname' ? code : null) || null;
      try {
        await completeStep3Rooting({
          sponsorCode,
          email: form.email || user?.email || null,
          fingerprint,
          idempotencyKey: `step3:${uid}`,
        });
        setSymbiose(true);
        try { navigator.vibrate?.([40, 60, 40]); } catch { /* noop */ }
        toast({
          title: t('goldenHour.symbiose_title', '🌱 ¡Symbiose! 1 dm² asegurado'),
          description: t('goldenHour.symbiose_desc', '+12,5 Puntos enviados a tu padrino. Tu suelo ya está en el micelio.'),
          className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
        });
      } catch (err) {
        console.warn('[GoldenHour] step3:', err?.message || err);
        toast({ variant: 'destructive', title: t('goldenHour.step3_error', 'Enraizamiento pendiente'), description: err?.message || String(err) });
      }

      if (typeof fetchProfile === 'function' && uid) await fetchProfile(uid).catch(() => null);
      setScreen(6);
    } catch (err) {
      toast({ variant: 'destructive', title: t('goldenHour.account_error', 'No se pudo crear la cuenta'), description: err?.message || String(err) });
    } finally {
      setSubmitting(false);
    }
  };

  const currentMission = missionKey ? missions[missionKey] : null;
  const missionSteps = useMemo(() => (Array.isArray(currentMission?.steps) ? currentMission.steps : []), [currentMission]);

  const handleMissionNext = async () => {
    const step = missionSteps[missionStep];
    const ui = step?.ui_type || 'free_text';
    const val = missionAnswers[missionStep];
    // Validación cliente (el servidor vuelve a validar)
    if (step?.is_required) {
      if (ui === 'percent_regulator' || ui === 'circular_slider') {
        const sum = Object.values(val || {}).reduce((s, n) => s + (Number(n) || 0), 0);
        if (sum !== 100) { toast({ variant: 'destructive', title: '100%', description: t('goldenHour.mission_sum100', 'Los sliders deben sumar exactamente 100%.') }); return; }
      } else if (ui === 'free_text' || ui === 'two_phase_text') {
        if (!val || String(val).trim().length < (step.min_chars || 15)) { toast({ variant: 'destructive', title: t('goldenHour.mission_minchars', 'Mínimo 15 caracteres') }); return; }
      } else if (val === undefined || val === null || val === '') {
        toast({ variant: 'destructive', title: t('goldenHour.mission_required', 'Esta pregunta es obligatoria') });
        return;
      }
    }

    if (missionStep < missionSteps.length - 1) {
      setMissionStep(missionStep + 1);
      return;
    }

    // Último slide: enviar a submit_mission_response
    if (!user?.id || !currentMission?.id) {
      toast({ variant: 'destructive', title: t('goldenHour.mission_auth', 'Inicia sesión para guardar la misión') });
      navigate('/auth', { replace: true });
      return;
    }
    setSubmitting(true);
    try {
      await submitMissionResponse(currentMission.id, missionAnswers, `gh:${currentMission.id}:${user.id}`);
      if (missionKey === 'mission1b') {
        setMissionKey('mission1c');
        setMissionStep(0);
        setMissionAnswers({});
        setScreen(10);
      } else {
        setScreen(13);
      }
    } catch (err) {
      // duplicate = ya enviada: seguir igualmente
      if (/duplicate/i.test(err?.message || '')) {
        if (missionKey === 'mission1b') { setMissionKey('mission1c'); setMissionStep(0); setMissionAnswers({}); setScreen(10); }
        else setScreen(13);
      } else {
        toast({ variant: 'destructive', title: t('goldenHour.mission_error', 'No se pudo enviar la misión'), description: err?.message || String(err) });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const balance = useMemo(() => goldenHourBalance(answers), [answers]);

  // --- Render ---------------------------------------------------------------
  const bg = PHYGITAL_COLORS.humus;

  const renderScreen = () => {
    // Pantalla 1 — Escaneo y transformación (cero distracciones)
    if (screen === 1) {
      return (
        <div className="flex min-h-[100dvh] flex-col items-center justify-center px-5 py-8" style={{ backgroundColor: bg }}>
          <style>{SCREEN1_CSS}</style>
          <div className="w-full max-w-2xl text-center">
            <p className="text-[10px] font-black uppercase tracking-[0.3em] text-[#A3C9A8]">Golden Hour · Land-Dollar</p>
            <h1 className="mt-3 text-2xl sm:text-4xl font-black leading-tight tracking-tight text-[#F4F1EA]">{welcome.title}</h1>
            {welcome.sub && <p className="mt-2 text-sm text-[#F4F1EA]/60">{welcome.sub}</p>}

            {/* Contenedor 2,34:1 fiel al billete 15 x 6,4 cm */}
            <div className="relative mx-auto mt-7 w-full overflow-hidden rounded-2xl border border-[#A3C9A8]/40 shadow-[0_30px_90px_rgba(0,0,0,0.6)]" style={{ aspectRatio: `${LAND_DOLLAR_ASPECT} / 1` }}>
              <img src={landDollarBaseImg} alt="IN SOIL WE TRUST · Land-Dollar" className={`gh-art absolute inset-0 h-full w-full object-cover ${phase === 'soil' ? '' : ''}`} />
              <img src={soilImg} alt="Suelo vivo de Chakra amazónica" className={`gh-soil absolute inset-0 h-full w-full object-cover ${phase === 'art' ? 'opacity-0' : ''}`} />
              <div className="absolute inset-0 bg-gradient-to-t from-[#1A1612]/70 via-transparent to-[#1A1612]/30 pointer-events-none" />
              <span className="absolute left-3 top-3 rounded-full border border-[#F4F1EA]/25 bg-black/35 px-2.5 py-1 text-[9px] font-black uppercase tracking-[0.2em] text-[#F4F1EA]/85 backdrop-blur">IN SOIL WE TRUST</span>
              <span className="absolute right-3 top-3 rounded-full border border-[#A3C9A8]/40 bg-[#1A1612]/55 px-2.5 py-1 text-[9px] font-black uppercase tracking-[0.2em] text-[#A3C9A8] backdrop-blur">1 dm²</span>
            </div>

            <Button
              size="lg"
              onClick={() => setScreen(2)}
              className="mt-7 w-full sm:w-auto rounded-full bg-[#A3C9A8] px-8 text-base font-black text-[#1A1612] hover:bg-[#F4F1EA]"
            >
              🌱 {t('goldenHour.cta_root', 'Enraizar mi suelo en 60 segundos')}
              <ArrowRight className="ml-2 h-5 w-5" />
            </Button>
          </div>
        </div>
      );
    }

    // Pantallas 2-4 — Nivel 0: Genesis Quest (comparación por pares)
    if (screen >= 2 && screen <= 4) {
      const q = GENESIS_PAIRWISE[screen - 2];
      const rootLevel = answers.length; // borde de raíces: 3 niveles
      return (
        <div className="flex min-h-[100dvh] flex-col items-center justify-center px-5 py-8" style={{ backgroundColor: bg }}>
          <div className="w-full max-w-xl">
            {/* Marco del billete cuyo borde de raíces crece en 3 niveles */}
            <div
              className="mx-auto mb-8 w-full max-w-md rounded-xl border transition-all duration-700"
              style={{
                aspectRatio: `${LAND_DOLLAR_ASPECT} / 1`,
                borderColor: '#A3C9A8',
                borderWidth: `${1 + rootLevel}px`,
                boxShadow: `0 0 ${8 + rootLevel * 14}px rgba(163,201,168,${0.25 + rootLevel * 0.2})`,
              }}
            />
            <p className="text-center text-[10px] font-black uppercase tracking-[0.3em] text-[#A3C9A8]">
              {t('goldenHour.genesis_overline', 'Nivel 0 · Genesis Quest — {{n}}/3', { n: answers.length })}
            </p>
            <h2 className="mt-2 text-center text-xl sm:text-2xl font-black text-[#F4F1EA]">
              {t('goldenHour.genesis_axis', '¿Qué fundamento guía tu impacto? ({{axis}})', { axis: q.axis })}
            </h2>
            <div className="mt-6 grid gap-3">
              {q.options.map((opt) => (
                <button
                  key={opt.pillar}
                  type="button"
                  onClick={() => handleGenesisChoice(opt.pillar)}
                  className="rounded-2xl border border-white/15 bg-[#2E4F3E]/40 p-4 text-left transition-all hover:border-[#A3C9A8] hover:bg-[#2E4F3E]/70"
                >
                  <span className="block text-sm font-black text-[#F4F1EA]">{opt.main}</span>
                  <span className="mt-1 block text-xs text-[#F4F1EA]/65">{opt.hint}</span>
                  <span className="mt-1.5 inline-block rounded-full bg-[#A3C9A8]/15 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#A3C9A8]">+{opt.xp} XP {opt.pillar}</span>
                </button>
              ))}
            </div>
            <AnimatePresence>
              {aha && (
                <motion.p
                  key="aha"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="mt-5 rounded-xl border border-[#A3C9A8]/40 bg-[#2E4F3E]/50 px-4 py-3 text-center text-sm font-semibold text-[#A3C9A8]"
                >
                  <Sparkles className="mr-1 inline h-4 w-4" /> {AHA_PHRASES[aha]}
                </motion.p>
              )}
            </AnimatePresence>
          </div>
        </div>
      );
    }

    // Pantalla 5 — Nivel 1a: cuenta, Pionier-Weiche y Symbiose-Toast
    if (screen === 5) {
      return (
        <div className="flex min-h-[100dvh] items-center justify-center px-4 py-8" style={{ backgroundColor: bg }}>
          <div className="w-full max-w-md rounded-3xl border border-[#2E4F3E] bg-[#1A1612]/90 p-6 sm:p-8 shadow-[0_30px_80px_rgba(0,0,0,0.6)]">
            <p className="text-[10px] font-black uppercase tracking-[0.3em] text-[#A3C9A8]">{t('goldenHour.account_overline', 'Nivel 1a · Asegura tu cuenta')}</p>
            <h2 className="mt-2 text-2xl font-black text-[#F4F1EA]">{t('goldenHour.account_title', 'Enraiza tu 1 dm²')}</h2>

            <form onSubmit={handleAccountSubmit} className="mt-5 space-y-3">
              {!user && (
                <>
                  <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={t('goldenHour.f_name', 'Nombre')} className="w-full rounded-xl border border-white/15 bg-black/30 px-4 py-3 text-sm text-[#F4F1EA] placeholder:text-[#F4F1EA]/35 focus:border-[#A3C9A8] focus:outline-none" />
                  <input required value={form.nickname} onChange={(e) => setForm({ ...form, nickname: e.target.value.replace(/[^a-z0-9]/gi, '').toLowerCase() })} placeholder={t('goldenHour.f_nickname', 'Apodo en el micelio (tu rfr.st/apodo)')} className="w-full rounded-xl border border-white/15 bg-black/30 px-4 py-3 font-mono text-sm text-[#F4F1EA] placeholder:text-[#F4F1EA]/35 focus:border-[#A3C9A8] focus:outline-none" />
                  <input required type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder={t('goldenHour.f_email', 'Email')} className="w-full rounded-xl border border-white/15 bg-black/30 px-4 py-3 text-sm text-[#F4F1EA] placeholder:text-[#F4F1EA]/35 focus:border-[#A3C9A8] focus:outline-none" />
                  {!form.magicLink ? (
                    <input required type="password" minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder={t('goldenHour.f_password', 'Contraseña (mín. 8 caracteres)')} className="w-full rounded-xl border border-white/15 bg-black/30 px-4 py-3 text-sm text-[#F4F1EA] placeholder:text-[#F4F1EA]/35 focus:border-[#A3C9A8] focus:outline-none" />
                  ) : (
                    <p className="rounded-xl border border-[#A3C9A8]/30 bg-[#2E4F3E]/40 px-4 py-3 text-xs text-[#A3C9A8]">{t('goldenHour.magic_hint', 'Te enviaremos un enlace mágico por email (sin contraseña).')}</p>
                  )}
                  <label className="flex items-center gap-2 text-xs text-[#F4F1EA]/70">
                    <Checkbox checked={form.magicLink} onCheckedChange={(v) => setForm({ ...form, magicLink: !!v })} />
                    {t('goldenHour.magic_toggle', 'Prefiero enlace mágico por email')}
                  </label>
                </>
              )}

              {showManualSponsor && (
                <div>
                  <label className="text-[11px] font-bold uppercase tracking-widest text-[#A3C9A8]">
                    {t('goldenHour.sponsor_label', '¿Aparece en tu billete el nombre de quien te invitó?')}
                  </label>
                  <input
                    value={sponsorQuery}
                    onChange={(e) => { setSponsorQuery(e.target.value); setSponsorPick(null); }}
                    placeholder={t('goldenHour.sponsor_ph', 'Escribe al menos 2 letras…')}
                    className="mt-2 w-full rounded-xl border border-white/15 bg-black/30 px-4 py-3 text-sm text-[#F4F1EA] placeholder:text-[#F4F1EA]/35 focus:border-[#A3C9A8] focus:outline-none"
                  />
                  {sponsorOptions.length > 0 && (
                    <div className="mt-1 overflow-hidden rounded-xl border border-[#A3C9A8]/30 bg-[#1A1612]">
                      {sponsorOptions.map((o) => (
                        <button key={o.nickname} type="button" onClick={() => { setSponsorPick(o); setSponsorQuery(o.display_name); setSponsorOptions([]); }} className="flex w-full items-center justify-between px-4 py-2.5 text-left text-sm hover:bg-[#2E4F3E]/50">
                          <span className="font-bold text-[#F4F1EA]">@{o.nickname}</span>
                          <span className="text-xs text-[#F4F1EA]/60">{o.display_name}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Pionier-Weiche (acordeón) */}
              <div className="rounded-xl border border-white/10">
                <label className="flex cursor-pointer items-center gap-2 px-4 py-3 text-xs font-bold text-[#F4F1EA]/80">
                  <Checkbox checked={pioneerOpen} onCheckedChange={(v) => setPioneerOpen(!!v)} />
                  🌿 {t('goldenHour.pioneer_toggle', 'Ya doné anteriormente a terra utopia o apoyé el crowdfunding en Startnext')}
                </label>
                {pioneerOpen && (
                  <div className="space-y-2 border-t border-white/10 p-4">
                    <input value={pioneer.legacyEmail} onChange={(e) => setPioneer({ ...pioneer, legacyEmail: e.target.value })} placeholder={t('goldenHour.pioneer_email', 'Nombre y email de entonces')} className="w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2.5 text-xs text-[#F4F1EA] placeholder:text-[#F4F1EA]/35 focus:border-[#A3C9A8] focus:outline-none" />
                    <select value={pioneer.platform} onChange={(e) => setPioneer({ ...pioneer, platform: e.target.value })} className="w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2.5 text-xs text-[#F4F1EA] focus:border-[#A3C9A8] focus:outline-none">
                      <option value="terra_utopia">terra utopia</option>
                      <option value="startnext">Startnext</option>
                    </select>
                    <div className="grid grid-cols-2 gap-2">
                      <input value={pioneer.amount} onChange={(e) => setPioneer({ ...pioneer, amount: e.target.value })} placeholder={t('goldenHour.pioneer_amount', 'Importe')} type="number" min="0" className="w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2.5 text-xs text-[#F4F1EA] placeholder:text-[#F4F1EA]/35 focus:border-[#A3C9A8] focus:outline-none" />
                      <input value={pioneer.date} onChange={(e) => setPioneer({ ...pioneer, date: e.target.value })} placeholder={t('goldenHour.pioneer_date', 'Fecha aprox.')} type="date" className="w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2.5 text-xs text-[#F4F1EA] focus:border-[#A3C9A8] focus:outline-none" />
                    </div>
                    <input value={pioneer.proof} onChange={(e) => setPioneer({ ...pioneer, proof: e.target.value })} placeholder={t('goldenHour.pioneer_proof', 'ID / comentario opcional')} className="w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2.5 text-xs text-[#F4F1EA] placeholder:text-[#F4F1EA]/35 focus:border-[#A3C9A8] focus:outline-none" />
                  </div>
                )}
              </div>

              <Button type="submit" disabled={submitting} className="w-full rounded-full bg-[#A3C9A8] py-6 text-base font-black text-[#1A1612] hover:bg-[#F4F1EA]">
                {submitting ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <Leaf className="mr-2 h-5 w-5" />}
                {t('goldenHour.account_cta', 'Asegurar mi cuenta y enraizar 1 dm²')}
              </Button>
            </form>

            {/* Fase 5 — Paso 3: aviso claro y elegante de verificación de correo antes de liberar puntos */}
            {emailPending && (
              <motion.div
                initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
                role="status"
                className="mt-4 flex items-start gap-3 rounded-2xl border border-gold/40 bg-gradient-gold-brand/15 p-4"
              >
                <Mail className="h-6 w-6 shrink-0 text-gold mt-0.5" />
                <div>
                  <p className="text-sm font-black text-[#FEF1A7]">{t('goldenHour.verify_email', '🌱 Casi listo — confirma tu email')}</p>
                  <p className="text-xs text-[#F4F1EA]/75 mt-0.5 leading-relaxed">
                    {t('goldenHour.verify_email_inline', 'Este entorno requiere verificación de correo antes de liberar los primeros puntos. Revisa tu bandeja: al confirmar el enlace, enraizamos tu 1 dm² automáticamente (sin repetir el paso).')}
                  </p>
                </div>
              </motion.div>
            )}

            {symbiose && (
              <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mt-4 flex items-center gap-3 rounded-2xl border border-[#A3C9A8]/50 bg-[#2E4F3E]/50 p-4">
                <CheckCircle2 className="h-7 w-7 shrink-0 text-[#A3C9A8]" />
                <p className="text-sm font-bold text-[#F4F1EA]">
                  {t('goldenHour.symbiose_inline', '🌱 Symbiose: 1 dm² asegurado · +12,5 P para tu padrino')}
                </p>
              </motion.div>
            )}
          </div>
        </div>
      );
    }

    // Pantallas 6-8 — Spotlights (Gran Reveal, ~10 s cada uno, saltables)
    if (screen >= 6 && screen <= 8) {
      const spots = [
        { title: t('goldenHour.spot1_title', '1 dm² de suelo firme + tus primeros 25 Puntos'), body: t('goldenHour.spot1_body', 'Tu reserva fiduciaria ya es real: un decímetro cuadrado de selva amazónica a tu nombre, y puntos que maduran en tu cartera.') },
        { title: t('goldenHour.spot2_title', 'Corredor Pionero + Trueque'), body: t('goldenHour.spot2_body', 'Hasta 1 m² puedes cosechar de inmediato (sin esperar 90 días) y cambiar puntos dentro de la comunidad.') },
        { title: t('goldenHour.spot3_title', 'Las 3 columnas de XP: A · D · C'), body: t('goldenHour.spot3_body', 'Ambiente, Datos y Comunidad: cada acción suma XP en un pilar y desbloquea nuevas capacidades.') },
      ];
      return (
        <div className="flex min-h-[100dvh] flex-col items-center justify-center px-4" style={{ backgroundColor: bg }}>
          <AnimatePresence mode="wait">
            <Spotlight key={screen} index={screen - 6} title={spots[screen - 6].title} body={spots[screen - 6].body} onSkip={() => setScreen((s) => Math.min(s + 1, 9))} />
          </AnimatePresence>
        </div>
      );
    }

    // Pantalla 9 — Misión 1b (4 slides); Pantallas 10-12 — Misión 1c (3 slides)
    if ((screen === 9 && missionKey !== 'mission1c') || (screen >= 10 && screen <= 12)) {
      const m = currentMission;
      const step = missionSteps[missionStep] || {};
      const isLast = missionStep >= missionSteps.length - 1;
      return (
        <div className="flex min-h-[100dvh] items-center justify-center px-4 py-8" style={{ backgroundColor: bg }}>
          <div className="w-full max-w-lg">
            <p className="text-center text-[10px] font-black uppercase tracking-[0.3em] text-[#A3C9A8]">
              {missionKey === 'mission1b' ? t('goldenHour.m1b_overline', 'Nivel 1b · Puntos & Trueque') : t('goldenHour.m1c_overline', 'Nivel 1c · m² vs. Árboles')} · {missionStep + 1}/{missionSteps.length}
            </p>
            <h2 className="mt-2 text-center text-xl sm:text-2xl font-black text-[#F4F1EA]">{step.question || m?.title}</h2>
            <div className="mt-6">
              <MissionStep step={step} value={missionAnswers[missionStep]} onChange={(v) => setMissionAnswers({ ...missionAnswers, [missionStep]: v })} t={t} />
            </div>
            <Button onClick={handleMissionNext} disabled={submitting} className="mt-6 w-full rounded-full bg-[#A3C9A8] py-5 text-sm font-black text-[#1A1612] hover:bg-[#F4F1EA]">
              {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {isLast ? t('goldenHour.mission_send', 'Enviar misión') : t('goldenHour.next', 'Siguiente')}
              <ArrowRight className="ml-2 h-4 w-4" />
            </Button>
          </div>
        </div>
      );
    }

    // Pantalla 13 — Final Día 1: Triple Level-Up
    if (screen === 13) {
      const caps = [
        { icon: <Leaf className="h-5 w-5" />, label: t('goldenHour.cap_a', 'Detalle botánico Chakra') },
        { icon: <LandPlot className="h-5 w-5" />, label: t('goldenHour.cap_d', 'Acceso formal de cosecha GenG') },
        { icon: <Share2 className="h-5 w-5" />, label: t('goldenHour.cap_c', 'Land-Dollar Digital Personal') },
      ];
      return (
        <div className="flex min-h-[100dvh] flex-col items-center justify-center px-4 py-10 text-center" style={{ backgroundColor: bg }}>
          <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 180, damping: 16 }}>
            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full border border-[#A3C9A8]/60 bg-[#2E4F3E]/60 shadow-[0_0_60px_-10px_rgba(163,201,168,0.8)]">
              <Sparkles className="h-10 w-10 text-[#A3C9A8]" />
            </div>
            <h1 className="mt-5 text-3xl sm:text-4xl font-black tracking-tight text-[#F4F1EA]">
              {t('goldenHour.final_title', '🌱 Día 1 completado — Triple Level-Up')}
            </h1>
            <div className="mx-auto mt-6 grid max-w-md grid-cols-2 gap-3 text-left">
              <div className="rounded-2xl border border-[#A3C9A8]/40 bg-[#2E4F3E]/40 p-4">
                <p className="text-3xl font-black tabular-nums text-[#F4F1EA]">{balance.initialDm2} dm²</p>
                <p className="mt-1 text-[11px] font-bold uppercase tracking-widest text-[#A3C9A8]">{t('goldenHour.final_soil', 'Suelo inicial')}</p>
              </div>
              <div className="rounded-2xl border border-[#A3C9A8]/40 bg-[#2E4F3E]/40 p-4">
                <p className="text-3xl font-black tabular-nums text-[#F4F1EA]">{balance.actorPoints} P</p>
                <p className="mt-1 text-[11px] font-bold uppercase tracking-widest text-[#A3C9A8]">
                  {t('goldenHour.final_wallet', 'en tu wallet (+{{n}} P padrino)', { n: balance.sponsorPoints })}
                </p>
              </div>
            </div>
            <div className="mx-auto mt-4 flex max-w-md flex-wrap justify-center gap-2">
              {['A', 'D', 'C'].map((p) => (
                <span key={p} className="inline-flex items-center gap-1.5 rounded-full border border-[#A3C9A8]/50 bg-[#A3C9A8]/10 px-3.5 py-1.5 text-xs font-black text-[#A3C9A8]">
                  <CheckCircle2 className="h-3.5 w-3.5" /> {p}: {t('goldenHour.final_level', 'Nivel {{lvl}}', { lvl: balance.levels[p] })} · {balance.xp[p]} XP
                </span>
              ))}
            </div>
            <div className="mx-auto mt-5 max-w-md space-y-2">
              {caps.map((c) => (
                <div key={c.label} className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-black/25 px-4 py-2.5 text-left">
                  <span className="text-[#A3C9A8]">{c.icon}</span>
                  <span className="text-sm font-bold text-[#F4F1EA]/85">{c.label}</span>
                </div>
              ))}
            </div>
            <Button onClick={() => navigate(user ? '/dashboard' : '/auth', { replace: true })} className="mt-7 rounded-full bg-[#A3C9A8] px-8 py-5 text-sm font-black text-[#1A1612] hover:bg-[#F4F1EA]">
              {t('goldenHour.final_cta', 'Ir a mi micelio')}
              <ArrowRight className="ml-2 h-4 w-4" />
            </Button>
          </motion.div>
        </div>
      );
    }

    return null;
  };

  return (
    <div className="min-h-[100dvh] text-[#F4F1EA]" style={{ backgroundColor: bg }}>
      {/* Progressive disclosure: sin barras superiores en la Pantalla 1 */}
      {screen > 1 && (
        <div className="fixed top-3 left-1/2 z-50 flex -translate-x-1/2 gap-1.5 rounded-full border border-white/10 bg-black/40 px-3 py-2 backdrop-blur">
          {Array.from({ length: TOTAL_SCREENS }, (_, i) => i + 1).map((n) => (
            <span key={n} className={`h-1.5 w-1.5 rounded-full transition-colors ${n === screen ? 'bg-[#A3C9A8]' : n < screen ? 'bg-[#A3C9A8]/50' : 'bg-white/20'}`} />
          ))}
        </div>
      )}
      <AnimatePresence mode="wait">
        <motion.div key={screen} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}>
          {renderScreen()}
        </motion.div>
      </AnimatePresence>
    </div>
  );
};

export default GoldenHour;
