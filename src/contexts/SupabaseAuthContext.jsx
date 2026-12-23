// @refresh reset
import React, { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { useNavigate } from 'react-router-dom';
import { processReferralOnSignup } from '@/services/referralService';
import { readAttribution, clearAttribution } from '@/utils/phase4Phygital';

const AuthContext = createContext(undefined);

// Normaliza roles SaaS: legacy (rol antiguo de la plataforma de crowdfunding y
// el antiguo `user_premium` de suscripciones, ya deprecado en R2) → user_basic
// Roles validos: user_basic, admin, vorstand
export const normalizeRole = (rawRole) => {
  if (!rawRole) return 'user_basic';
  const normalized = rawRole.toLowerCase().trim();
  if (normalized === 'startnext_user' || normalized === 'user' || normalized === 'user_premium') return 'user_basic';
  if (normalized === 'admin') return 'admin';
  if (normalized === 'vorstand') return 'vorstand';
  return normalized || 'user_basic';
};

// Fires the referral claim only on the very first sign-in of a freshly created
// account (created_at ~= last_sign_in_at). Subsequent SIGNED_IN events for an
// already-registered user never trigger it again.
export const isFreshRegistration = (user) => {
  if (!user?.created_at || !user?.last_sign_in_at) return false;
  const created = Date.parse(user.created_at);
  const lastSignIn = Date.parse(user.last_sign_in_at);
  if (Number.isNaN(created) || Number.isNaN(lastSignIn)) return false;
  return Math.abs(lastSignIn - created) <= 5 * 60 * 1000;
};

const profileNeedsNickname = (profileData) => {
  if (!profileData) return false;
  const role = normalizeRole(profileData.role);
  if (role === 'admin' || role === 'vorstand') return false;
  return !String(profileData.referral_code || '').trim();
};

export const AuthProvider = ({ children }) => {
  const navigate = useNavigate();

  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);
  const [needsNickname, setNeedsNickname] = useState(false);
  const [isOnboardingCompleted, setIsOnboardingCompleted] = useState(false);
  
  const mounted = useRef(true);

  const fetchProfile = useCallback(async (userId) => {
    if (!userId) return null;
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select(`
          *,
          users_roles (role_id, roles ( name ))
        `)
        .eq('id', userId)
        .maybeSingle();

      if (error) throw error;
      if (!data) return null;

      // Normalizar rol legacy de crowdfunding → user_basic, mantener roles SaaS
      let rawRole = data.role || 'user';
      if (data.users_roles?.[0]?.roles) {
          rawRole = data.users_roles[0].roles.name;
      }

      const effectiveRole = normalizeRole(rawRole);
      const fullProfile = {
        ...data,
        role: effectiveRole,
        legacyRole: rawRole !== effectiveRole ? rawRole : null,
      };
      
      if (mounted.current) {
        setProfile(fullProfile);
      }
      return fullProfile;
    } catch (error) {
      console.error('Error fetching profile:', error);
      return null;
    }
  }, []);

  const signIn = async (email, password) => {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return data;
  };

  const signOut = useCallback(async () => {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    setProfile(null);
    setSession(null);
    setNeedsNickname(false);
    navigate('/auth');
  }, [navigate]);

  const handleAuthRedirect = useCallback((userRole) => {
    const normalized = normalizeRole(userRole);
    if (normalized === 'admin' || normalized === 'vorstand') navigate('/admin');
    else navigate('/dashboard');
  }, [navigate]);

  const completeOnboarding = useCallback(async (userId) => {
    // C6 — código de invitación dinámico (/:code → Golden Hour → Genesis → alta):
    // se lee de readAttribution() y se entrega al RPC de onboarding como
    // p_invite_code; el storage solo se limpia tras confirmación del backend.
    // EA12 — complete_onboarding SOLO inicializa la cuenta gratuita (0 P / 0 XP,
    // sin profile_bonus_claimed); el bono real vive en claim_profile_completion.
    const inviteCode = readAttribution()?.code || null;
    const { data, error } = await supabase.rpc('complete_onboarding', {
      p_idempotency_key: `golden_hour_endowment:${userId}`,
      p_invite_code: inviteCode,
    });
    if (error) throw error;
    if (data) clearAttribution();
    return data;
  }, []);

  useEffect(() => {
    const checkSession = async () => {
      const { data: { session: currentSession } } = await supabase.auth.getSession();
      if (mounted.current) {
        setSession(currentSession);
        if (currentSession?.user) {
          const currentProfile = await fetchProfile(currentSession.user.id);
          if (mounted.current) {
            setNeedsNickname(profileNeedsNickname(currentProfile));
            setIsOnboardingCompleted(false);
          }
        } else {
          setNeedsNickname(false);
        }
        setLoading(false);
      }
    };

    checkSession();

    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, currentSession) => {
      if (mounted.current) {
        setSession(currentSession);
        
        if (event === 'PASSWORD_RECOVERY') {
          setIsPasswordRecovery(true);
        }

        if (event === 'SIGNED_IN' && currentSession) {

          // LÓGICA DE REFERIDOS BLINDADA — solo en el primer registro.
          // C6: la atribución se lee de readAttribution() (ruta /:code) y el
          // storage se limpia SOLO tras confirmación exitosa del backend
          // (dentro de processReferralOnSignup, vía clearAttribution).
          const storedRef = localStorage.getItem('reforestal_ref') || readAttribution()?.code || null;
          if (storedRef && isFreshRegistration(currentSession.user)) {
              processReferralOnSignup(currentSession.user.id, storedRef)
                  .catch(err => console.error("Referral error:", err));
          }

          const metaNickname = currentSession.user.user_metadata?.referral_code;
          const pendingGoogleNickname = localStorage.getItem('pending_google_nickname');

          let refreshedProfile = await fetchProfile(currentSession.user.id);
          const hasStoredNickname = Boolean(String(refreshedProfile?.referral_code || '').trim());
          const nicknameToSet = pendingGoogleNickname || (hasStoredNickname ? null : metaNickname);

          if (nicknameToSet) {
              localStorage.removeItem('pending_google_nickname');
              try {
                  const cleanNickname = nicknameToSet.replace(/[^a-z0-9]/g, '').toLowerCase();
                  if (cleanNickname.length >= 3) {
                      await supabase.rpc('set_google_nickname', { new_nickname: cleanNickname });
                      refreshedProfile = await fetchProfile(currentSession.user.id);
                  }
              } catch(e) {
                  console.error("Error setting nickname", e);
              }
          }

          if (isFreshRegistration(currentSession.user)) {
            try {
              await completeOnboarding(currentSession.user.id);
              if (mounted.current) {
                setIsOnboardingCompleted(true);
              }
            } catch (error) {
              console.error('Onboarding error:', error);
            }
          }

          if (mounted.current) {
            setNeedsNickname(profileNeedsNickname(refreshedProfile));
          }
        }
        
        if (event === 'SIGNED_OUT') {
          setProfile(null);
          setIsPasswordRecovery(false);
          setNeedsNickname(false);
          setIsOnboardingCompleted(false);
        }
      }
    });

    return () => {
      mounted.current = false;
      subscription.unsubscribe();
    };
  }, [fetchProfile, completeOnboarding]); 

  const signUp = useCallback(async (email, password, displayName, nickname, inviteCode = null) => {
    const cleanNickname = (nickname || '').replace(/[^a-z0-9]/g, '').toLowerCase();
    // C6 — atribución dinámica extremo a extremo: el código guardado por
    // persistAttribution (/:code → Golden Hour) viaja en la metadata del alta
    // como referrer_code/invite_code (el nickname propio sigue en referral_code).
    const referrerCode = inviteCode || readAttribution()?.code || null;

    const { data, error } = await supabase.auth.signUp({
      email: email,
      password: password,
      options: {
        data: {
          name: displayName,
          referral_code: cleanNickname,
          ...(referrerCode ? { referrer_code: referrerCode, invite_code: referrerCode } : {}),
        },
        emailRedirectTo: `${window.location.origin}/auth`
      }
    });
    if (error) throw error;
    return data;
  }, []);

  const updateNickname = useCallback(async (newNickname) => {
    if (!session?.user?.id) throw new Error('NOT_AUTHENTICATED');

    const cleanNickname = (newNickname || '').replace(/[^a-z0-9]/g, '').toLowerCase();
    if (cleanNickname.length < 3) throw new Error('INVALID_NICKNAME');

    const { data: isAvailable, error: availabilityError } = await supabase.rpc(
      'is_username_available',
      { username_to_check: cleanNickname }
    );
    if (availabilityError) {
      console.warn('Nickname availability check failed:', availabilityError);
    } else if (!isAvailable) {
      throw new Error('NICKNAME_TAKEN');
    }

    const { error: updateError } = await supabase.rpc('set_google_nickname', {
      new_nickname: cleanNickname
    });
    if (updateError) throw updateError;

    const updatedProfile = await fetchProfile(session.user.id);
    if (updatedProfile) {
      if (profileNeedsNickname(updatedProfile)) {
        setNeedsNickname(true);
        throw new Error('NICKNAME_NOT_PERSISTED');
      }
      setNeedsNickname(false);
      return updatedProfile;
    }

    setProfile(prev => prev ? { ...prev, referral_code: cleanNickname } : prev);
    setNeedsNickname(false);
    return null;
  }, [session, fetchProfile]);

  const value = useMemo(() => ({
    user: session?.user ?? null,
    session,
    profile,
    loading,
    isPasswordRecovery,
    needsNickname,
    isOnboardingCompleted,
    completeOnboarding,
    signIn,
    signOut,
    handleAuthRedirect,
    fetchProfile, 
    signUp, 
    updateNickname,
    signInWithGoogle: () => supabase.auth.signInWithOAuth({ 
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/auth` }
    }),
    updatePassword: (p) => supabase.auth.updateUser({ password: p }),
    sendPasswordResetEmail: (e) => supabase.auth.resetPasswordForEmail(e, { 
      redirectTo: `${window.location.origin}/update-password` 
    })
  }), [session, profile, loading, isPasswordRecovery, needsNickname, isOnboardingCompleted, completeOnboarding, signOut, handleAuthRedirect, fetchProfile, signUp, updateNickname]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};