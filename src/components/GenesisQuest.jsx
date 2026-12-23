import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Loader, ArrowRight, Leaf, LogIn, CheckCircle2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { supabase } from '@/lib/customSupabaseClient';
import { useToast } from '@/components/ui/use-toast';
import { 
  Dialog, 
  DialogContent, 
  DialogHeader, 
  DialogTitle, 
  DialogDescription 
} from "@/components/ui/dialog";
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/SupabaseAuthContext';

// EA12 — mapeo de respuestas del cuestionario a pilares DB (para p_answers)
const PILLAR_MAP = {
  ambiente: 'environment', Ambiente: 'environment',
  colaboracion: 'community', Colaboracion: 'community',
  datos_solidos: 'data', Datos_solidos: 'data',
};
const toPillarAnswers = (answersObj) => Object.fromEntries(
  Object.entries(answersObj || {}).map(([k, v]) => [k, PILLAR_MAP[v] || v])
);
import { useFinancial } from '@/contexts/FinancialContext';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { ruleNum } from '@/utils/phase95SystemConfig';
import LanguageSwitcher from '@/components/ui/LanguageSwitcher';

const shuffleArray = (array) => {
  if (!array || !Array.isArray(array)) return [];
  const shuffled = [...array];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
};

const FALLBACK_QUESTIONS = [
  {
    id: 1,
    question: '¿Qué motiva tu impacto?',
    options: [
      { type: "ambiente", main: "Ambiente", dropdown: "Protección de ecosistemas y biodiversidad." },
      { type: "colaboracion", main: "Colaboración", dropdown: "Construcción de comunidad y red." },
      { type: "datos_solidos", main: "Datos Sólidos", dropdown: "Transparencia, evidencia y gobernanza." }
    ]
  }
];

// Componente para inyectar el gradiente SVG para los iconos de Lucide
const GoldGradientSVG = () => (
  <svg width="0" height="0" className="absolute pointer-events-none">
    <linearGradient id="icon-gold-gradient" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop stopColor="#734b07" offset="0%" />
      <stop stopColor="#cf9c2a" offset="25%" />
      <stop stopColor="#fef1a7" offset="50%" />
      <stop stopColor="#cf9c2a" offset="75%" />
      <stop stopColor="#734b07" offset="100%" />
    </linearGradient>
  </svg>
);

const Question = ({ questionData, onSelect, selectedOptionType }) => {
  const optionsString = JSON.stringify(questionData?.options || []);
  
  const randomizedOptions = useMemo(() => {
    const optsToShuffle = JSON.parse(optionsString);
    return shuffleArray(optsToShuffle);
  }, [optionsString]); 
  
  if (!questionData || !questionData.options) return null;

  return (
    <motion.div
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -20 }}
      transition={{ duration: 0.3 }}
      className="w-full max-w-2xl mx-auto flex flex-col justify-center px-2 shrink-0"
    >
      <h2 className="text-lg sm:text-2xl md:text-3xl font-bold text-center mb-3 sm:mb-6 text-white leading-tight drop-shadow-md">
        {questionData.question}
      </h2>
      
      <div className="grid gap-2.5 sm:gap-4 w-full">
        {randomizedOptions.map((option, index) => {
          const visualLabel = String.fromCharCode(65 + index); 
          const isSelected = selectedOptionType === option.type;

          return (
            <motion.button
              key={option.type}
              whileHover={{ scale: 1.01 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => onSelect(option.type)}
              className={`
                w-full text-left p-3 sm:p-5 rounded-2xl border transition-all duration-200 relative overflow-hidden group
                ${isSelected 
                  ? 'bg-[#5b8370]/40 border-[#cf9c2a] shadow-glow' 
                  : 'bg-[#063127]/60 border-[#5b8370]/50 hover:bg-transparent hover:border-white'
                }
              `}
            >
              {isSelected && (
                 <div className="absolute inset-0 bg-gradient-to-r from-[#cf9c2a]/10 to-transparent pointer-events-none" />
              )}

              <div className="relative z-10 flex gap-3 sm:gap-4 items-center">
                <div className={`
                    shrink-0 flex items-center justify-center w-8 h-8 sm:w-10 sm:h-10 rounded-full font-bold text-sm sm:text-base border transition-colors duration-300
                    ${isSelected 
                        ? 'bg-gradient-gold text-[#063127] border-transparent' 
                        : 'bg-transparent text-[#c4d1c0] border-foreground group-hover:border-white group-hover:text-white'
                    }
                `}>
                  {isSelected ? <CheckCircle2 className="w-4 h-4 sm:w-5 sm:h-5 text-[#063127]" /> : visualLabel}
                </div>

                <div className="flex flex-col flex-1 min-w-0">
                    <span className={`text-sm sm:text-lg font-bold leading-tight transition-colors duration-300 whitespace-normal break-words ${isSelected ? 'text-white' : 'text-[#c4d1c0] group-hover:text-white'}`}>
                      {option.main}
                    </span>
                    <p className={`text-[10px] sm:text-sm leading-tight sm:leading-relaxed transition-colors duration-300 whitespace-normal break-words mt-0.5 sm:mt-1 ${isSelected ? 'text-white/90' : 'text-[#5b8370] group-hover:text-[#c4d1c0]'}`}>
                      {option.dropdown}
                    </p>
                </div>
              </div>
            </motion.button>
          );
        })}
      </div>
    </motion.div>
  );
};

const GenesisResultModal = ({ isOpen, onClose }) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { user } = useAuth();

    const handleContinue = () => {
        onClose();
        if (!user) {
            navigate('/auth');
        } else {
            navigate('/dashboard');
        }
    };

    return (
        <Dialog open={isOpen} onOpenChange={onClose}>
            {isOpen && <div className="fixed inset-0 z-[9998] bg-[#063127]/90 backdrop-blur-sm" />}
            
            <DialogContent className="fixed left-[50%] top-[50%] z-[9999] w-[95vw] sm:w-full max-w-md translate-x-[-50%] translate-y-[-50%] border border-[#5b8370]/50 bg-[#063127] shadow-2xl p-0 outline-none sm:max-w-lg rounded-3xl">
                <DialogHeader className="sr-only">
                    <DialogTitle>{t('genesisQuest.result.title', 'Skills Quest Result')}</DialogTitle>
                    <DialogDescription>{t('genesisQuest.result.desc', 'Your assigned skills.')}</DialogDescription>
                </DialogHeader>
                <motion.div
                    initial={{ opacity: 0, scale: 0.8, y: 30 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    transition={{ duration: 0.4, type: "spring", bounce: 0.4 }}
                    className="relative overflow-hidden rounded-3xl p-6 sm:p-8 text-white"
                >
                    <div className="absolute -top-20 -left-20 w-48 sm:w-60 h-48 sm:h-60 bg-[#cf9c2a]/10 rounded-full blur-[80px] pointer-events-none" />
                    
                    <div className="relative z-10 flex flex-col items-center text-center">
                        <div className="mb-4 sm:mb-6 rounded-full bg-[#5b8370]/20 px-3 sm:px-4 py-1.5 text-[10px] sm:text-xs font-bold uppercase tracking-widest text-gradient-gold border border-[#cf9c2a]/30">
                            {t('impactQuest.profile_unlocked', 'Skills Unlocked')}
                        </div>
                        <motion.div
                            initial={{ scale: 0, rotate: -180 }}
                            animate={{ scale: 1, rotate: 0 }}
                            transition={{ delay: 0.1, type: 'spring', stiffness: 200 }}
                            className={`w-24 h-24 sm:w-32 sm:h-32 rounded-full bg-gradient-gold p-1 mb-4 sm:mb-6 shadow-glow`}
                        >
                            <div className="w-full h-full bg-background rounded-full flex items-center justify-center border-4 border-[#063127]">
                                <Leaf 
                                  className="w-10 h-10 sm:w-14 sm:h-14 drop-shadow-md" 
                                  style={{ stroke: 'url(#icon-gold-gradient)' }} 
                                />
                            </div>
                        </motion.div>
                        <div className="mb-4 sm:mb-6 space-y-2">
                            <motion.h2 
                                initial={{ opacity: 0, y: 10 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ delay: 0.2 }}
                                className="text-xl sm:text-2xl md:text-3xl font-black tracking-tight text-white leading-tight"
                            >
                                {t('impactQuest.discovery_complete', '¡Descubrimiento completado!')}
                            </motion.h2>
                            <div className="h-1.5 w-16 sm:w-20 bg-gradient-gold rounded-full mx-auto shadow-glow" />
                        </div>
                        <motion.p 
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            transition={{ delay: 0.3 }}
                            className="text-[#c4d1c0] mb-6 sm:mb-8 text-sm sm:text-base leading-relaxed font-medium"
                        >
                            {t('impactQuest.generic_description', 'Tus respuestas nos ayudan a personalizar tu experience y alinear tus intereses con nuestros proyectos de impacto.')}
                        </motion.p>
                        <div className="w-full space-y-3 sm:space-y-4">
                             <Button 
                                onClick={handleContinue} 
                                size="lg" 
                                className="w-full h-12 sm:h-14 bg-gradient-gold text-white font-bold text-sm sm:text-base rounded-xl shadow-glow border-none transition-all hover:scale-[1.02] hover:brightness-110 active:scale-95"
                             >
                                <span className="drop-shadow-sm flex items-center justify-center gap-2">
                                    {user ? t('genesis.continue_dashboard', 'Continue to Dashboard') : t('genesis.create_account', 'Claim Skills & Register')}
                                    <ArrowRight className="w-4 h-4 sm:w-5 sm:h-5" />
                                </span>
                             </Button>
                             {!user && (
                                <p className="text-[10px] sm:text-xs text-foreground mt-2 font-medium">
                                    {t('genesis.save_profile_hint', 'Save your skills to secure your status.')}
                                </p>
                             )}
                        </div>
                    </div>
                </motion.div>
            </DialogContent>
        </Dialog>
    );
};

const GenesisQuest = ({ forceShowResult = false }) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { user, profile, fetchProfile } = useAuth();
  const navigate = useNavigate();
  // S2 — recarga de saldos (P) tras submit_genesis_quest
  const financialCtx = useFinancial();
  // Fase 9.5 — recompensas del Día 1 leídas en vivo desde system_rules_config
  const { config } = useSystemConfig();

  const tData = t('genesisQuest.questions', { returnObjects: true });
  const questData = Array.isArray(tData) ? tData : FALLBACK_QUESTIONS;

  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [answers, setAnswers] = useState({});
  const [loading, setLoading] = useState(false);
  const [showResultModal, setShowResultModal] = useState(false);
  const [finalProfileSlug, setFinalProfileSlug] = useState(null);

  // EA12 — corte de raíz del bucle: si el perfil ya completó la Genesis Quest
  // (flag en BD), no se repite el cuestionario: se marca onboarding y a /dashboard
  useEffect(() => {
    if (profile?.genesis_quest_completed === true) {
      try { localStorage.setItem('onboarding_completed', 'true'); } catch (e) { /* noop */ }
      if (typeof fetchProfile === 'function' && user?.id) fetchProfile(user.id);
      navigate('/dashboard', { replace: true });
    }
  }, [profile?.genesis_quest_completed, user?.id, fetchProfile, navigate]);

  useEffect(() => {
    if (forceShowResult) {
        const savedProfile = localStorage.getItem('pending_genesis_profile');
        if (savedProfile) {
            setFinalProfileSlug(savedProfile);
            setShowResultModal(true);
        }
    }
  }, [forceShowResult]);

  // Selección automática sin botón de envío
  const handleSelectOption = (optionType) => {
    if (loading) return; 
    
    const newAnswers = { ...answers, [currentQuestionIndex]: optionType };
    setAnswers(newAnswers);
    
    setTimeout(() => {
      if (currentQuestionIndex < questData.length - 1) {
        setCurrentQuestionIndex(currentQuestionIndex + 1);
      } else {
        handleQuizComplete(newAnswers);
      }
    }, 450); 
  };
  
  const calculateProfile = (currentAnswers) => {
    const counts = Object.values(currentAnswers).reduce((acc, type) => {
      acc[type] = (acc[type] || 0) + 1;
      return acc;
    }, {});
    
    let maxCount = 0;
    let winner = 'ambiente';

    for (const slug in counts) {
        if (counts[slug] > maxCount) {
            maxCount = counts[slug];
            winner = slug;
        }
    }
    return winner;
  };

  const handleQuizComplete = async (finalAnswers) => {
    const answersToProcess = finalAnswers || answers;
    setLoading(true);

    const totalAnswers = Object.keys(answersToProcess).length;
    const counts = Object.values(answersToProcess).reduce((acc, type) => {
      acc[type] = (acc[type] || 0) + 1;
      return acc;
    }, {});
    
    let rawPercentages = {
      ambiente: totalAnswers > 0 ? Math.round(((counts['ambiente'] || 0) / totalAnswers) * 100) : 0,
      colaboracion: totalAnswers > 0 ? Math.round(((counts['colaboracion'] || 0) / totalAnswers) * 100) : 0,
      datos_solidos: totalAnswers > 0 ? Math.round(((counts['datos_solidos'] || 0) / totalAnswers) * 100) : 0,
    };

    // --- REGLA: Ninguna habilidad en 0% ---
    const keys = ['ambiente', 'colaboracion', 'datos_solidos'];
    
    keys.forEach(k => {
        if (rawPercentages[k] === 0) {
            rawPercentages[k] = 10;
        }
    });

    const percentages = rawPercentages;
    // -------------------------------------------

    const resultSlug = calculateProfile(answersToProcess);
    setFinalProfileSlug(resultSlug);
    
    const sessionId = `anon_${Date.now()}_${Math.random().toString(36).substring(2, 15)}`;
    localStorage.setItem('genesisQuestSessionId', sessionId);

    // EA12 — respuestas mapeadas a pilares DB para el sync pre-registro
    const genesisAnswersPayload = toPillarAnswers(answersToProcess);

    if (!user) {
        localStorage.setItem('pending_genesis_profile', resultSlug);
        localStorage.setItem('pending_profile_percentages', JSON.stringify(percentages));
        localStorage.setItem('pending_genesis_answers', JSON.stringify(genesisAnswersPayload));
        toast({
            title: t('genesis.profile_saved_locally', 'Skills Saved Locally'),
            description: t('genesis.redirect_to_register', 'Please register to save your progress.'),
            className: "bg-[#063127] border-[#5b8370] text-white"
        });
        setLoading(false);
        setShowResultModal(true); 
    } else {
        try {
            const { error: profileError } = await supabase
                .from('profiles')
                .update({ 
                    genesis_profile: resultSlug,
                    profile_percentages: percentages
                })
                .eq('id', user.id);

            if (profileError) throw profileError;

            const capitalizedProfile = resultSlug.charAt(0).toUpperCase() + resultSlug.slice(1);
            
            const { data: genesisResult, error: genesisError } = await supabase.rpc('submit_genesis_quest', {
                p_user_id: user.id,
                p_profile_result: capitalizedProfile,
                p_session_id: sessionId,
                p_idempotency_key: `genesis_quest:${user.id}`,
                // EA12 — enviar las respuestas YA mapeadas a pilares (no el estado atrasado answers)
                p_answers: genesisAnswersPayload
            });

            if (genesisError) throw genesisError;

            // EA12 — guard anti-bucle: si el servidor responde duplicate, cortar y a /dashboard
            if (genesisResult?.status === 'duplicate') {
                try { localStorage.setItem('onboarding_completed', 'true'); } catch (e) { /* noop */ }
                if (typeof fetchProfile === 'function') await fetchProfile(user.id);
                navigate('/dashboard', { replace: true });
                return;
            }

            // S2 — recompensas reales devueltas por submit_genesis_quest (S1): P en el ledger de 4 estados + XP con F_eff
            const rewardP = Number(genesisResult?.reward_p ?? 0);
            const xpAwarded = Number(genesisResult?.xp_awarded ?? 0);
            const fEff = Number(genesisResult?.f_eff ?? 1);
            const rewardMsg = genesisResult?.status === 'ok'
                ? ` · ${t('s2.reward_p', '+{{p}} Puntos (P) acreditados (en maduración 30 días)', { p: rewardP })} · ${t('s2.reward_xp', '+{{xp}} XP acreditados (×{{f}} solo sobre XP)', { xp: xpAwarded, f: fEff })}`
                : '';

            toast({
                title: t('genesis.profile_assigned', 'Skills Assigned'),
                description: `${t('common.success')}${rewardMsg}`,
                className: "bg-gold-50 border-gold-200"
            });

            if (typeof fetchProfile === 'function') {
                await fetchProfile(user.id);
            }

            // S2 — recarga inmediata de FinancialContext (get_p_wallet_summary) y del resumen XP
            try {
                const { refreshFinancials } = financialCtx;
                if (typeof refreshFinancials === 'function') await refreshFinancials();
            } catch (e) { /* noop */ }
            try {
                await supabase.rpc('get_user_xp_and_progression_summary');
            } catch (e) { /* noop */ }

            try { localStorage.setItem('onboarding_completed', 'true'); } catch (e) {}

            setLoading(false);
            setShowResultModal(true);

        } catch (error) {
            console.error("Save failed:", error);
            toast({ 
                variant: "destructive", 
                title: t('genesis.error', 'Error Saving Skills'), 
                description: error.message 
            });
            setLoading(false);
        }
    }
  };

  const handleCloseResultModal = () => {
    setShowResultModal(false);
  };

  const allQuestionsAnswered = Object.keys(answers).length === questData.length;

  if (forceShowResult && !finalProfileSlug && !showResultModal) {
    return (
        <div className="h-[100dvh] w-full bg-[#063127] flex flex-col items-center justify-center text-white p-4 overflow-hidden">
            <GoldGradientSVG />
            <Loader className="w-8 h-8 animate-spin mb-4" style={{ stroke: 'url(#icon-gold-gradient)' }} />
            <p>{t('genesisQuest.analyzing_answers', 'Checking for results...')}</p>
            <Button variant="link" onClick={() => window.location.href = '/genesis-quest'} className="mt-4 text-gradient-gold">
                {t('genesisQuest.start_btn', 'Start Quest')}
            </Button>
        </div>
    );
  }

  return (
    <>
      <GoldGradientSVG />
      <div className="h-[100dvh] w-full flex flex-col items-center justify-start sm:justify-center bg-[#063127] p-3 sm:p-6 relative overflow-hidden font-sans">
        {/* Background Effects */}
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-[#063127] via-[#063127] to-black"></div>
        <div className="absolute top-[-10%] left-[-10%] w-[300px] sm:w-[500px] h-[300px] sm:h-[500px] bg-[#5b8370]/10 rounded-full blur-[100px] animate-pulse pointer-events-none"></div>
        <div className="absolute bottom-[-10%] right-[-10%] w-[300px] sm:w-[500px] h-[300px] sm:h-[500px] bg-[#5b8370]/10 rounded-full blur-[100px] animate-pulse pointer-events-none" style={{ animationDelay: '2s' }}></div>
        <div className="absolute inset-0 bg-[url('https://www.transparenttextures.com/patterns/stardust.png')] opacity-10 mix-blend-overlay pointer-events-none"></div>

        {/* Top Navbar items */}
        <div className="absolute top-2 left-2 z-50">
            <LanguageSwitcher className="text-[#c4d1c0] hover:text-white hover:bg-white/10 rounded-full bg-black/20 backdrop-blur-sm border border-white/5 h-8 px-2" />
        </div>

        {!user && (
            <div className="absolute top-2 right-2 z-50">
                <Link to="/auth" className="flex items-center gap-1 text-[#c4d1c0] hover:text-white transition-colors text-[10px] sm:text-xs font-bold px-2 py-1 rounded-full bg-black/20 backdrop-blur-sm border border-white/5 hover:bg-white/10">
                    <span className="hidden sm:inline">{t('genesisQuest.already_member', 'Already a member?')}</span>
                    <span className="sm:hidden">{t('common.login', 'Login')}</span>
                    <LogIn size={12} />
                </Link>
            </div>
        )}

        {/* Main Content Wrapper */}
        <div className="relative z-10 w-full max-w-3xl flex flex-col items-center shrink-0 pt-12 sm:pt-4 pb-2">
            
            {/* TOP SECTION: Progress & Title */}
            <div className="flex flex-col items-center shrink-0 w-full">
                <div className="w-full max-w-[120px] sm:max-w-[200px] h-1.5 bg-[#063127] rounded-full mt-1 mb-2 sm:mb-6 overflow-hidden border border-[#5b8370]/40">
                    <motion.div 
                        className="h-full bg-gradient-gold shadow-glow"
                        initial={{ width: 0 }}
                        animate={{ width: `${((currentQuestionIndex + (allQuestionsAnswered ? 1 : 0)) / questData.length) * 100}%` }}
                        transition={{ duration: 0.3 }}
                    />
                </div>

                <motion.div
                    initial={{ opacity: 0, y: -10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.3 }}
                    className="text-center mb-1 sm:mb-8 px-1"
                >
                    <span className="text-gradient-gold font-bold tracking-widest text-[9px] sm:text-[10px] uppercase mb-0.5 sm:mb-1 block">
                        {t('genesisQuest.onboarding_label', 'Impact Quest')}
                    </span>
                    <h1 className="text-xl sm:text-3xl md:text-4xl font-extrabold text-white drop-shadow-lg leading-tight">
                       {t('genesisQuest.title', 'Discover Your Skills')}
                    </h1>
                </motion.div>
            </div>

            {/* MIDDLE SECTION: Question o Loading Spinner */}
            <div className="w-full flex justify-center shrink py-0 sm:py-4 overflow-hidden min-h-[300px]">
                <AnimatePresence mode="wait">
                  {loading ? (
                      <motion.div
                          key="loader"
                          initial={{ opacity: 0, scale: 0.9 }}
                          animate={{ opacity: 1, scale: 1 }}
                          className="w-full flex flex-col items-center justify-center py-10"
                      >
                          <Loader className="w-10 h-10 animate-spin mb-4" style={{ stroke: 'url(#icon-gold-gradient)' }} />
                          <p className="text-gradient-gold font-bold text-lg animate-pulse">
                              {t('genesisQuest.analyzing_answers', 'Analyzing your answers...')}
                          </p>
                      </motion.div>
                  ) : (
                      <Question
                        key={currentQuestionIndex}
                        questionData={questData[currentQuestionIndex]}
                        onSelect={(optionType) => handleSelectOption(optionType)}
                        selectedOptionType={answers[currentQuestionIndex]}
                      />
                  )}
                </AnimatePresence>
            </div>

            {/* BOTTOM SECTION: Dots */}
            <div className="shrink-0 flex items-center justify-center mt-3 sm:mt-8 w-full px-2">
                {/* Dots */}
                <div className={`flex items-center space-x-1 sm:space-x-2 ${allQuestionsAnswered ? 'hidden' : 'flex'}`}>
                    {questData.map((_, index) => (
                        <button
                            key={index}
                            onClick={() => index < currentQuestionIndex ? setCurrentQuestionIndex(index) : null}
                            disabled={index > currentQuestionIndex}
                            className={`h-1 sm:h-2 rounded-full transition-all duration-300 ${
                                index === currentQuestionIndex 
                                    ? 'w-5 sm:w-8 bg-gradient-gold shadow-glow' 
                                    : index < currentQuestionIndex 
                                        ? 'w-1 sm:w-2 bg-[#5b8370] hover:bg-[#cf9c2a]/50 cursor-pointer' 
                                        : 'w-1 sm:w-2 bg-[#063127] border border-[#5b8370]/30'
                            }`}
                        />
                    ))}
                </div>
            </div>
        </div>
      </div>
      
      <GenesisResultModal 
          isOpen={showResultModal}
          profileSlug={finalProfileSlug}
          onClose={handleCloseResultModal}
      />
    </>
  );
};

export default GenesisQuest;