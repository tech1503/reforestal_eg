import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { supabase } from '@/lib/customSupabaseClient';
import { useFinancial } from '@/contexts/FinancialContext';
import { useToast } from '@/components/ui/use-toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Card } from '@/components/ui/card';
import { Loader2, User, Save, Sparkles, MapPin, Phone, Mail, Camera, Upload } from 'lucide-react';
//import { useNavigate } from 'react-router-dom';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
//import ImpactProfileProgress from '@/components/ui/ImpactProfileProgress';
import ThemeSwitcher from '@/components/ThemeSwitcher';
import { cn, formatNumber } from '@/lib/utils';
import PillarXpBars from '../ui/PillarXpBars';
import { pEventLabelKey } from '@/utils/pLedgerLabels';
import BadgesShowcase from '@/components/BadgesShowcase';

const staggerContainer = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.07, delayChildren: 0.1 } },
};

const staggerItem = {
  hidden: { opacity: 0, y: 18 },
  visible: { opacity: 1, y: 0, transition: { type: 'spring', stiffness: 320, damping: 26 } },
};

/* Campo con etiqueta flotante: estado React (isFocused/hasValue) + motion.label.
   Sin variantes peer; 100% predecible. Asociación <label htmlFor> → accesible. */
const FloatingField = ({ id, name, label, value, onChange, icon: Icon, required = false, type = 'text', autoComplete }) => {
  const [focused, setFocused] = useState(false);
  const lifted = focused || String(value ?? '').length > 0;

  return (
    <motion.div variants={staggerItem} className="relative">
      <Input
        id={id}
        name={name}
        type={type}
        value={value}
        onChange={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder=" "
        autoComplete={autoComplete}
        required={required}
        spellCheck={type === 'text'}
        className={cn(
          'h-12 pt-5 pb-1 bg-black/25 text-[#F4F1EA] placeholder:text-transparent transition-all duration-200',
          focused
            ? 'border-[#A3C9A8] shadow-[0_0_0_3px_rgba(163,201,168,0.28),0_0_42px_-8px_rgba(163,201,168,0.8)]'
            : 'border-[#A3C9A8]/15 hover:border-[#A3C9A8]/35',
          Icon && 'pl-10'
        )}
      />
      {Icon && (
        <Icon
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute left-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 transition-colors duration-200',
            focused ? 'text-[#A3C9A8]' : 'text-[#F4F1EA]/40'
          )}
        />
      )}
      <motion.label
        htmlFor={id}
        animate={lifted ? { y: -10, scale: 0.75, opacity: 1 } : { y: 0, scale: 1, opacity: 0.72 }}
        transition={{ type: 'spring', stiffness: 420, damping: 28 }}
        style={{ transformOrigin: 'left center' }}
        className={cn(
          'pointer-events-none absolute top-[14px] text-sm transition-colors duration-200',
          Icon ? 'left-10' : 'left-3',
          focused ? 'text-[#A3C9A8]' : 'text-[#F4F1EA]/60'
        )}
      >
        {label}{required && <span className="text-red-500"> *</span>}
      </motion.label>
    </motion.div>
  );
};

const ProfileSettings = () => {
    const { t } = useTranslation();
    const { profile, user, fetchProfile } = useAuth();
    const { refreshFinancials, nickname, prepaidLdCredits } = useFinancial();
    const MICRO_P_PER_P = 1000; // 1 P = 1.000 Micro-P (regla fgo_micro_p_per_p)
    const { toast } = useToast();
    const shouldReduceMotion = useReducedMotion();
    //const navigate = useNavigate();
    const [loading, setLoading] = useState(false);
    
    const [avatarFile, setAvatarFile] = useState(null);
    const [avatarPreview, setAvatarPreview] = useState('');
    
    const [rewardClaimed, setRewardClaimed] = useState(false);

    const [formData, setFormData] = useState({
        full_name: user?.user_metadata?.name ?? profile?.name ?? '',
        bio: '',
        email: '', 
        phone: '',
        city: '',
        country: ''
    });

    useEffect(() => {
        if (profile) {
            setFormData({
                full_name: user?.user_metadata?.name ?? profile?.name ?? '',
                bio: profile.bio || '',
                email: profile.email || user?.email || '',
                phone: profile.phone || '',
                city: profile.city || '',
                country: profile.country || ''
            });

            setAvatarPreview(profile.avatar_url || '');
            // C4 — estado real del bono de perfil desde profiles (0 gamification_history legacy)
            setRewardClaimed(!!profile.profile_bonus_claimed);
        }
    }, [profile, user]);

    // C4 — historial limpio de Puntos desde p_ledger_events (etiquetas vía pLedgerLabels)
    const [pEvents, setPEvents] = useState([]);
    useEffect(() => {
        if (!user?.id) return;
        const fetchEvents = async () => {
            const { data, error } = await supabase
                .from('p_ledger_events')
                .select('id, delta_micro_p, event_type, created_at')
                .eq('user_id', user.id)
                .order('created_at', { ascending: false })
                .limit(12);
            if (!error) setPEvents(data || []);
        };
        fetchEvents();
        const ch = supabase
            .channel('c4_profile_p_ledger')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'p_ledger_events', filter: `user_id=eq.${user.id}` }, fetchEvents)
            .subscribe();
        return () => { supabase.removeChannel(ch); };
    }, [user?.id]);

    const handleChange = (e) => {
        const { name, value } = e.target;
        setFormData(prev => ({ ...prev, [name]: value }));
    };

    const handleImageChange = (e) => {
        const file = e.target.files[0];
        if (file) {
            if (file.size > 2 * 1024 * 1024) {
                toast({ 
                    variant: "destructive", 
                    title: t('common.error'), 
                    description: "Image must be less than 5MB." 
                });
                return;
            }
            if (!file.type.startsWith('image/')) {
                toast({ 
                    variant: "destructive", 
                    title: t('common.error'), 
                    description: "File must be a valid image." 
                });
                return;
            }

            setAvatarFile(file);
            const objectUrl = URL.createObjectURL(file);
            setAvatarPreview(objectUrl);
        }
    };

    const getInitials = (name) => {
        return name ? name.substring(0, 2).toUpperCase() : 'US';
    };

    const uploadAvatar = async (file) => {
        try {
            const fileExt = file.name.split('.').pop();
            const fileName = `${user.id}-${Date.now()}.${fileExt}`;
            const filePath = `${fileName}`;

            const { error: uploadError } = await supabase.storage
                .from('avatars')
                .upload(filePath, file, {
                    cacheControl: '3600',
                    upsert: false
                });

            if (uploadError) throw uploadError;

            const { data } = supabase.storage
                .from('avatars')
                .getPublicUrl(filePath);

            return data.publicUrl;
        } catch (error) {
            console.error('Error uploading avatar:', error);
            throw error;
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!user) return;
        setLoading(true);
        
        try {
            let finalAvatarUrl = avatarPreview;

            if (avatarFile) {
                finalAvatarUrl = await uploadAvatar(avatarFile);
            }

            const updates = {
                name: formData.full_name, 
                avatar_url: finalAvatarUrl, 
                bio: formData.bio,
                phone: formData.phone,
                city: formData.city,
                country: formData.country,
                updated_at: new Date().toISOString()
            };

            const { error } = await supabase.from('profiles').update(updates).eq('id', user.id);

            if (error) throw error;

            await fetchProfile(user.id);

            if (!rewardClaimed) {
            // EA12 — bono REAL de perfil vía claim_profile_completion (la alta gratuita
            // vía complete_onboarding ya corre sola al registrarse y emite 0 P / 0 XP):
            // lote PROFILE_COMPLETION + XP a 'community' vía internal_award_pillar_xp
            const { data: claimResult, error: claimError } = await supabase.rpc('claim_profile_completion', {
                p_idempotency_key: `profile_completion:${user.id}`
            });
            if (claimError) throw claimError;

            if (claimResult?.status === 'ok') {
                setRewardClaimed(true);
                await refreshFinancials();
                try { await supabase.rpc('get_user_xp_and_progression_summary'); } catch (e) { /* noop */ }
                const rewardP = Number(claimResult?.reward_p ?? 0);
                const xpAwarded = Number(claimResult?.xp_awarded ?? 0);
                const fEff = Number(claimResult?.f_eff ?? 1);
                toast({
                    title: t('common.success'),
                    description: `${t('s2.reward_p', '+{{p}} Puntos (P) acreditados (en maduración 30 días)', { p: rewardP })} · ${t('s2.reward_xp', '+{{xp}} XP acreditados (×{{f}} solo sobre XP)', { xp: xpAwarded, f: fEff })}`,
                    className: "bg-gradient-to-br from-[#0d4030] via-[#063127] to-[#04241c] text-[#F4F1EA] border-[#A3C9A8]/30"
                });
            } else if (claimResult?.status === 'duplicate') {
                setRewardClaimed(true);
                await refreshFinancials();
                toast({
                    title: t('common.success'),
                    description: t('profile.toasts.success_desc', 'Profile updated successfully.'),
                    className: "bg-gradient-to-br from-[#0d4030] via-[#063127] to-[#04241c] text-[#F4F1EA] border-[#A3C9A8]/30"
                });
            } else {
                // incomplete_profile: el bono se reclama cuando haya al menos un dato real
                toast({
                    title: t('common.success'),
                    description: t('profile.toasts.success_desc', 'Profile updated successfully.'),
                    className: "bg-gradient-to-br from-[#0d4030] via-[#063127] to-[#04241c] text-[#F4F1EA] border-[#A3C9A8]/30"
                });
            }
        } else {
            toast({
                    title: t('common.success'),
                    description: t('profile.toasts.success_desc', 'Profile updated successfully.'),
                    className: "bg-gradient-to-br from-[#0d4030] via-[#063127] to-[#04241c] text-[#F4F1EA] border-[#A3C9A8]/30"
                });
            }

        } catch (err) {
            console.error(err);
            toast({ variant: "destructive", title: t('common.error'), description: err.message });
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="w-full pb-20 min-h-screen relative overflow-hidden">
          {/* Veladuras orgánicas sobre el fondo sage de la app */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <div className="absolute -top-24 -right-24 h-80 w-80 rounded-full bg-[#5b8370]/15 blur-3xl" />
            <div className="absolute bottom-0 -left-24 h-80 w-80 rounded-full bg-[#cf9c2a]/10 blur-3xl" />
          </div>

            {/* HERO BANNER */}
            <motion.div
                initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 24 }}
                animate={{ opacity: 1, y: 0 }}
                transition={shouldReduceMotion ? { duration: 0.15 } : { duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
                className="relative w-full bg-gradient-to-br from-[#0d4030] via-[#063127] to-[#04241c] pb-32 pt-10 px-6 rounded-3xl shadow-[0_25px_60px_-20px_rgba(6,49,39,0.6)] border border-[#A3C9A8]/25 mb-[-5rem] overflow-hidden"
            >
                <motion.div
                    aria-hidden="true"
                    className="absolute top-0 right-0 -mt-10 -mr-10 h-64 w-64 rounded-full bg-[#A3C9A8]/10 blur-3xl pointer-events-none"
                    animate={shouldReduceMotion ? undefined : { scale: [1, 1.12, 1], opacity: [0.35, 0.65, 0.35] }}
                    transition={shouldReduceMotion ? undefined : { duration: 4.6, repeat: Infinity, ease: 'easeInOut' }}
                />
                <div className="absolute bottom-0 left-0 -mb-10 -ml-10 h-40 w-40 rounded-full bg-white/5 blur-2xl pointer-events-none" />

                <div className="relative z-10 max-w-7xl mx-auto">
                    <motion.div
                        className="flex flex-col gap-2"
                        variants={staggerContainer}
                        initial={shouldReduceMotion ? false : 'hidden'}
                        animate="visible"
                    >
                        {/*<Button
                            variant="ghost"
                            size="sm"
                            className="w-fit text-card-foreground/70 hover:text-gold hover:bg-white/10 mb-2 pl-0 transition-colors"
                            onClick={() => navigate(-1)}
                        >
                            <ArrowLeft className="w-4 h-4 mr-2" /> {t('common.back', 'Back')}
                        </Button> */}

                        <motion.div variants={staggerItem} className="flex items-center gap-3">
                            <Badge className="bg-gradient-gold text-[#063127] border-none px-2 py-0.5 font-black text-xs shadow-glow">
                                {t('navigation.settings', 'Settings')}
                            </Badge>
                        </motion.div>
                        <motion.h1 variants={staggerItem} className="text-3xl md:text-4xl font-black text-white tracking-tight drop-shadow-md">
                            {t('profile.title', 'Profile Settings')}
                        </motion.h1>
                    </motion.div>
                </div>
            </motion.div>

            {/* TARJETA PRINCIPAL — entra con spring */}
            <div className="max-w-7xl mx-auto px-2 relative z-20">
                <motion.div
                    initial={shouldReduceMotion ? { opacity: 0 } : { y: 34, opacity: 0, scale: 0.97 }}
                    animate={{ y: 0, opacity: 1, scale: 1 }}
                    transition={shouldReduceMotion ? { duration: 0.15 } : { type: 'spring', stiffness: 200, damping: 26, delay: 0.12 }}
                >
                    <Card className="bg-gradient-to-br from-[#0d4030] via-[#063127] to-[#04241c] shadow-[0_28px_65px_-22px_rgba(6,49,39,0.65)] border border-[#A3C9A8]/25 rounded-2xl overflow-hidden min-h-[500px]">

                        <div className="grid grid-cols-1 md:grid-cols-12 gap-0">

                            {/* COLUMNA IZQUIERDA (FOTO Y RESUMEN) */}
                            <motion.div
                                variants={staggerContainer}
                                initial={shouldReduceMotion ? false : 'hidden'}
                                animate="visible"
                                className="md:col-span-5 lg:col-span-4 bg-black/25 p-8 flex flex-col items-center text-center border-b md:border-b-0 md:border-r border-[#A3C9A8]/15 rounded-2xl md:rounded-r-none"
                            >

                                {/* COMPONENTE DE SUBIDA DE FOTO — glow verde respirante detrás del avatar */}
                                <motion.div variants={staggerItem} className="relative group mt-4">
                                    <label htmlFor="avatar-upload" className="cursor-pointer block relative rounded-full focus-within:outline-none focus-within:ring-2 focus-within:ring-[#A3C9A8] focus-within:ring-offset-2 focus-within:ring-offset-[#04241c]">
                                        {/* Aura viva: energía respirando en dos capas + anillos de energía orbitando */}
                                        <motion.div
                                            aria-hidden="true"
                                            className="absolute -inset-6 rounded-full pointer-events-none"
                                            style={{ background: 'radial-gradient(circle at 50% 45%, rgba(163,201,168,0.42) 0%, rgba(163,201,168,0.18) 45%, transparent 72%)', filter: 'blur(6px)' }}
                                            animate={shouldReduceMotion ? { opacity: 0.9 } : { opacity: [0.5, 1, 0.5], scale: [0.94, 1.1, 0.94] }}
                                            transition={shouldReduceMotion ? undefined : { duration: 3.6, repeat: Infinity, ease: 'easeInOut' }}
                                        />
                                        <motion.div
                                            aria-hidden="true"
                                            className="absolute -inset-3 rounded-full border-2 border-dashed border-[#A3C9A8]/35 pointer-events-none"
                                            animate={shouldReduceMotion ? undefined : { rotate: 360 }}
                                            transition={shouldReduceMotion ? undefined : { duration: 22, repeat: Infinity, ease: 'linear' }}
                                        />
                                        <motion.div
                                            aria-hidden="true"
                                            className="absolute -inset-1.5 rounded-full border border-[#cf9c2a]/45 pointer-events-none"
                                            animate={shouldReduceMotion ? undefined : { rotate: -360 }}
                                            transition={shouldReduceMotion ? undefined : { duration: 14, repeat: Infinity, ease: 'linear' }}
                                            style={{ borderTopColor: 'rgba(254,241,167,0.95)', borderRightColor: 'transparent', borderBottomColor: 'transparent' }}
                                        />
                                        {/* Glow interior solicitado (respira con animate-pulse) */}
                                        <div className="absolute inset-0 rounded-full bg-[#A3C9A8]/20 shadow-[0_0_30px_rgba(163,201,168,0.5)] animate-pulse pointer-events-none" />
                                        <AnimatePresence mode="wait" initial={false}>
                                            <motion.div
                                                key={avatarPreview || 'fallback'}
                                                initial={{ opacity: 0, scale: 0.9 }}
                                                animate={{ opacity: 1, scale: 1 }}
                                                transition={{ type: 'spring', stiffness: 320, damping: 22 }}
                                            >
                                                <motion.div
                                                    animate={shouldReduceMotion ? undefined : { y: [0, -6, 0] }}
                                                    transition={shouldReduceMotion ? undefined : { duration: 4.6, repeat: Infinity, ease: 'easeInOut' }}
                                                >
                                                    <Avatar className="w-40 h-40 border-[6px] border-[#04241c] shadow-[0_0_45px_-4px_rgba(163,201,168,0.6)] bg-black/30">
                                                        <AvatarImage src={avatarPreview} className="object-cover" />
                                                        <AvatarFallback className="bg-black/30 text-[#F4F1EA]/60 text-5xl font-bold">
                                                            {getInitials(formData.full_name)}
                                                        </AvatarFallback>
                                                    </Avatar>
                                                </motion.div>
                                            </motion.div>
                                        </AnimatePresence>

                                        <div className="absolute inset-0 rounded-full bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-300">
                                            <Camera className="w-10 h-10 text-white drop-shadow-md" />
                                        </div>

                                        <div className="absolute bottom-2 right-2 bg-gradient-gold text-[#063127] p-2.5 rounded-full shadow-glow border-2 border-card transition-transform group-hover:scale-110">
                                            <Upload className="w-4 h-4" />
                                        </div>
                                    </label>
                                    
                                    {/* Input oculto */}
                                    <input
                                        id="avatar-upload"
                                        type="file"
                                        accept="image/*"
                                        className="hidden"
                                        onChange={handleImageChange}
                                        disabled={loading}
                                    />
                                </motion.div>

                                <motion.p variants={staggerItem} className="text-xs text-[#F4F1EA]/55 mt-4 font-medium">
                                    {t('profile.change_image_hint', 'Click image to change (Max 5MB)')}
                                </motion.p>

                                <motion.h2 variants={staggerItem} className="text-xl font-bold text-[#F4F1EA] mt-6 mb-1">
                                    {formData.full_name || t('profile.placeholders.name', 'Your Name')}
                                </motion.h2>
                                <motion.p variants={staggerItem} className="text-[#F4F1EA]/65 text-sm mb-6 flex items-center justify-center gap-1">
                                    <Mail className="w-3 h-3" /> {formData.email}
                                </motion.p>

                                <div className="flex flex-wrap gap-2 justify-center mb-6">
                                    {/*
                                    <Badge variant="secondary" className="bg-white/10 text-card-foreground border-white/20 capitalize">
                                        {profile?.role?.replace('_', ' ') || 'User'}
                                    </Badge>
                                    
                                     SE COMENTA EL BADGE DEL PERFIL ESTÁTICO (LENA/MARKUS/DAVID) PARA DAR LUGAR A LOS PORCENTAJES
                                    {profile?.genesis_profile && (() => {
                                        const slug = profile.genesis_profile.toLowerCase();
                                        const pData = getInvestorProfileBySlug(slug);
                                        const label = t(`genesisQuest.profiles.genesis.${slug}.title`, pData?.title || `${profile.genesis_profile} Profile`);
                                        
                                        return (
                                            <Badge className="bg-gold/10 text-gold border border-gold/30 capitalize">
                                                {label}
                                            </Badge>
                                        );
                                    })()}
                                    */}
                                </div>

                                {/* AQUI ESTÁ EL NUEVO COMPONENTE DE BARRAS DE PROGRESO */}
                                <motion.div variants={staggerItem} className="w-full mb-4 text-left">
                                    <PillarXpBars profile={profile} />
                                </motion.div>

                                
                                {/* C4 — Estado real FGO del socio (nickname, Land-Dollar activo, XP, estado cooperativo) 
                                <motion.div variants={staggerItem} className="w-full mb-4 rounded-xl border border-[#A3C9A8]/20 bg-black/20 p-4 text-left space-y-1.5">
                                    <p className="text-[10px] font-black uppercase tracking-widest text-gold mb-1">{t('profile.fgo.title', 'Tu estado cooperativo')}</p>
                                    <p className="text-xs text-[#F4F1EA]/85">{t('profile.fgo.nickname', 'Apodo')}: <b className="font-mono text-gold">@{nickname || '—'}</b></p>
                                    <p className="text-xs text-[#F4F1EA]/85">{t('profile.fgo.land_dollar', 'Land-Dollars activos')}: <b className="tabular-nums">{prepaidLdCredits ?? 0} LD</b></p>
                                    <p className="text-xs text-[#F4F1EA]/85">{t('profile.fgo.xp', 'XP total')}: <b className="tabular-nums">{Number(profile?.xp) || 0} XP</b></p>
                                    <p className="text-xs text-[#F4F1EA]/85">{t('profile.fgo.coop', 'Estado cooperativo')}: <b>{profile?.coop_membership_status || 'PROSPECT'}</b></p>
                                </motion.div>
                                */}


                                {/* SYNC-3 — Vitrina «Mis Insignias» (compras cosméticas de la Tienda Digital) */}
                                <motion.div variants={staggerItem} className="w-full mb-4 text-left">
                                    <BadgesShowcase variant="card" />
                                </motion.div>

                                {/* C4 — Historial limpio de Puntos desde p_ledger_events (pLedgerLabels) */}
                                <motion.div variants={staggerItem} className="w-full mb-8 text-left">
                                    <p className="text-[10px] font-black uppercase tracking-widest text-[#F4F1EA]/60 mb-2">{t('profile.history.title', 'Movimientos recientes de Puntos')}</p>
                                    {pEvents.length === 0 ? (
                                        <p className="text-xs text-[#F4F1EA]/50">{t('profile.history.empty', 'Aún no hay movimientos.')}</p>
                                    ) : (
                                        <ul className="space-y-1 max-h-40 overflow-y-auto custom-scrollbar">
                                            {pEvents.map((ev) => {
                                                const p = Number(ev.delta_micro_p || 0) / MICRO_P_PER_P;
                                                return (
                                                    <li key={ev.id} className="flex items-center justify-between gap-2 text-[11px] border-b border-[#A3C9A8]/10 pb-1">
                                                        <span className="text-[#F4F1EA]/80">{t(pEventLabelKey(ev.event_type))}</span>
                                                        <span className={`font-black tabular-nums ${p >= 0 ? 'text-[#A3C9A8]' : 'text-amber-400'}`}>{p >= 0 ? '+' : ''}{formatNumber(p)} P</span>
                                                        <span className="text-[#F4F1EA]/40 tabular-nums">{new Date(ev.created_at).toLocaleDateString()}</span>
                                                    </li>
                                                );
                                            })}
                                        </ul>
                                    )}
                                </motion.div>

                                {/* CONDICIONAL DEL PREMIO (se anima al reclamarse) */}
                                <AnimatePresence>
                                {!rewardClaimed && (
                                    <motion.div
                                        variants={staggerItem}
                                        exit={{ opacity: 0, scale: 0.94, y: 10, transition: { duration: 0.28, ease: [0.4, 0, 1, 1] } }}
                                        className="mt-auto w-full bg-gold/5 border border-gold/20 rounded-xl p-4 text-left shadow-inner"
                                    >
                                        <div className="flex items-center gap-2 mb-2">
                                            <Sparkles className="w-4 h-4 text-gold" />
                                            <span className="text-xs font-bold text-gold uppercase tracking-wide">
                                                {t('profile.gamification_card.tip_label', 'Reward')}
                                            </span>
                                        </div>
                                        <p className="text-xs text-[#F4F1EA]/80 leading-relaxed">
                                            {t('profile.gamification_card.reward_text', 'Update your profile details to earn bonus credits.')}
                                        </p>
                                    </motion.div>
                                )}
                                </AnimatePresence>
                            </motion.div>

                            {/* COLUMNA DERECHA: FORMULARIO — etiqueta flotante + foco luminoso */}
                            <motion.div
                                variants={staggerContainer}
                                initial={shouldReduceMotion ? false : 'hidden'}
                                animate="visible"
                                className="md:col-span-7 lg:col-span-8 p-8 md:p-12 bg-white/[0.04]"
                            >
                                <motion.div variants={staggerItem} className="flex items-center justify-between mb-8">
                                    <h3 className="text-xl font-bold text-[#F4F1EA] flex items-center gap-2">
                                        <User className="w-5 h-5 text-gold" />
                                        {t('profile.labels.edit_details', 'Edit Details')}
                                    </h3>
                                </motion.div>

                                <form onSubmit={handleSubmit} className="space-y-6" aria-label={t('profile.labels.edit_details', 'Edit Details')}>

                                    {/* 1. INFORMACIÓN PERSONAL */}
                                    <div className="grid gap-6 md:grid-cols-2">
                                        <FloatingField
                                            id="profile-full-name"
                                            name="full_name"
                                            label={t('profile.labels.full_name', 'Full Name')}
                                            required
                                            value={formData.full_name}
                                            onChange={handleChange}
                                            autoComplete="name"
                                        />
                                        <FloatingField
                                            id="profile-phone"
                                            name="phone"
                                            type="tel"
                                            label={t('profile.labels.phone', 'Phone Number')}
                                            icon={Phone}
                                            value={formData.phone}
                                            onChange={handleChange}
                                            autoComplete="tel"
                                        />
                                    </div>

                                    {/* 2. UBICACIÓN */}
                                    <div className="grid gap-6 md:grid-cols-2">
                                        <FloatingField
                                            id="profile-city"
                                            name="city"
                                            label={t('profile.labels.city', 'City')}
                                            icon={MapPin}
                                            value={formData.city}
                                            onChange={handleChange}
                                            autoComplete="address-level2"
                                        />
                                        <FloatingField
                                            id="profile-country"
                                            name="country"
                                            label={t('profile.labels.country', 'Country')}
                                            value={formData.country}
                                            onChange={handleChange}
                                            autoComplete="country-name"
                                        />
                                    </div>

                                    {/* 3. BIOGRAFÍA */}
                                    <motion.div variants={staggerItem} className="space-y-2">
                                        <label htmlFor="profile-bio" className="text-sm font-semibold text-[#F4F1EA]">
                                            {t('profile.labels.bio', 'Bio')}
                                        </label>
                                        <Textarea
                                            id="profile-bio"
                                            name="bio"
                                            value={formData.bio}
                                            onChange={handleChange}
                                            className="resize-none min-h-[100px] bg-black/25 text-[#F4F1EA] p-4 leading-relaxed border-[#A3C9A8]/15 placeholder:text-[#F4F1EA]/35 focus-visible:outline-none focus-visible:border-[#A3C9A8] focus-visible:ring-0 focus-visible:shadow-[0_0_0_3px_rgba(163,201,168,0.28),0_0_42px_-8px_rgba(163,201,168,0.8)]"
                                            placeholder={t('profile.placeholders.bio', 'Tell us about yourself...')}
                                            maxLength={500}
                                        />
                                        <div className="flex justify-end">
                                            <span className="text-xs text-[#F4F1EA]/45 font-medium tabular-nums">
                                                {formData.bio.length}/500 {t('profile.character_count', 'characters')}
                                            </span>
                                        </div>
                                    </motion.div>

                                    {/* 4. APARIENCIA — selector Dark/Light (Fase 5) */}
                                    <motion.div variants={staggerItem} className="flex items-center justify-between gap-3 pt-4 border-t border-[#A3C9A8]/12">
                                        <div>
                                            <p className="text-sm font-semibold text-[#F4F1EA]">{t('phase5.theme.appearance', 'Apariencia')}</p>
                                            <p className="text-xs text-[#F4F1EA]/50">{t('phase5.theme.appearance_desc', 'Modo claro u oscuro — se guarda en este dispositivo.')}</p>
                                        </div>
                                        <ThemeSwitcher showLabel className="border border-[#A3C9A8]/25 bg-black/25 text-[#F4F1EA] rounded-xl h-10 px-3" />
                                    </motion.div>

                                    <motion.div variants={staggerItem} className="flex justify-end pt-4 border-t border-[#A3C9A8]/12">
                                        <motion.div
                                            whileHover={shouldReduceMotion ? undefined : { scale: 1.04 }}
                                            whileTap={shouldReduceMotion ? undefined : { scale: 0.96 }}
                                            transition={{ type: 'spring', stiffness: 420, damping: 20 }}
                                        >
                                            <Button
                                                type="submit"
                                                disabled={loading}
                                                aria-busy={loading}
                                                className="px-8 h-12 text-base font-black bg-gradient-gold text-white shadow-glow transition-all rounded-xl border-none"
                                            >
                                                {loading ? <Loader2 className="w-5 h-5 animate-spin mr-2" /> : <Save className="w-5 h-5 mr-2" />}
                                                {loading ? t('profile.buttons.saving', 'Saving...') : t('profile.buttons.save', 'Save Changes')}
                                            </Button>
                                        </motion.div>
                                    </motion.div>
                                </form>
                            </motion.div>

                        </div>
                    </Card>
                </motion.div>
            </div>
        </div>
    );
};

export default ProfileSettings;