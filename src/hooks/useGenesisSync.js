import { useEffect } from 'react';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { supabase } from '@/lib/customSupabaseClient';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';

// EA12 — normaliza el slug del perfil a los valores válidos del RPC
// ('Ambiente' | 'Colaboracion' | 'Datos_solidos')
const PROFILE_RESULT_MAP = {
  ambiente: 'Ambiente',
  colaboracion: 'Colaboracion',
  datos_solidos: 'Datos_solidos',
};
const normalizeProfileResult = (slug) => {
  const key = String(slug || '').toLowerCase();
  if (PROFILE_RESULT_MAP[key]) return PROFILE_RESULT_MAP[key];
  const cap = String(slug || '').charAt(0).toUpperCase() + String(slug || '').slice(1);
  return ['Ambiente', 'Colaboracion', 'Datos_solidos'].includes(cap) ? cap : 'Ambiente';
};

const readJsonSafe = (key) => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
};

export const useGenesisSync = () => {
  const { user, fetchProfile } = useAuth();
  const { toast } = useToast();
  const { t } = useTranslation();

  useEffect(() => {
    const syncGenesisProfile = async () => {
      // 1. Verificar si hay usuario y perfil pendiente en localStorage
      if (!user?.id) return;

      const pendingProfile = localStorage.getItem('pending_genesis_profile');
      const sessionId = localStorage.getItem('genesisQuestSessionId');
      // EA12 — respuestas del cuestionario ya mapeadas a pilares DB
      const pendingAnswers = readJsonSafe('pending_genesis_answers');

      if (pendingProfile) {
        try {
          console.log(`[GenesisSync] Sincronizando perfil: ${pendingProfile}...`);

          // 2. Actualizar el Perfil en la base de datos (slug de pilar)
          const { error } = await supabase
            .from('profiles')
            .update({ genesis_profile: pendingProfile })
            .eq('id', user.id);

          if (error) throw error;

          // 3. Vincular el intento técnico (si existe session ID)
          if (sessionId) {
              await supabase
                  .from('genesis_quest_attempts')
                  .update({ user_id: user.id })
                  .eq('session_id', sessionId);
          }

          // 4. >>> PASO CLAVE: Genesis Quest real vía RPC (P en lote GENESIS_QUEST
          //    + XP por pilar vía internal_award_pillar_xp / xp_award_log) <<<
          const { data: genesisResult, error: genesisError } = await supabase.rpc('submit_genesis_quest', {
            p_user_id: user.id,
            p_profile_result: normalizeProfileResult(pendingProfile),
            p_session_id: sessionId || `anon_${Date.now()}`,
            p_idempotency_key: `genesis_quest:${user.id}`,
            p_answers: pendingAnswers,
          });
          if (genesisError) throw genesisError;

          // 5. Limpieza de claves pendientes + marca de onboarding completado
          localStorage.removeItem('pending_genesis_profile');
          localStorage.removeItem('pending_genesis_answers');
          localStorage.removeItem('pending_profile_percentages');
          localStorage.removeItem('genesisQuestSessionId');
          localStorage.setItem('onboarding_completed', 'true');

          const rewardMsg = genesisResult?.status === 'ok'
                ? ` · +${genesisResult?.reward_p ?? 0} P · +${genesisResult?.xp_awarded ?? 0} XP`
                : '';

          toast({
              title: t('genesis.profile_assigned', 'Profile Synced!'),
              description: `${t('genesis.profile_synced_success', 'Your Genesis Profile is linked.')}${rewardMsg}`,
              className: "bg-emerald-50 border-emerald-200 text-emerald-800"
          });

          // 6. Refrescar estado global (perfil del AuthContext)
          if (typeof fetchProfile === 'function') {
             await fetchProfile(user.id);
          }

        } catch (err) {
          console.error('[GenesisSync] Error syncing profile:', err);
          toast({
            variant: "destructive",
            title: t('common.error'),
            description: t('genesis.sync_error', 'Failed to sync your profile. Please try again.')
          });
        }
      }
    };

    syncGenesisProfile();
  }, [user?.id, fetchProfile, toast, t]);
};
