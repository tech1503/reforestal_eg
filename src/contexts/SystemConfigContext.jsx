/**
 * FASE 9.5 — SystemConfigContext: configuración viva 100% desde Supabase.
 *
 * Carga `get_public_system_config()` al arrancar la app y se suscribe vía
 * Supabase Realtime a `system_rules_config`, `subscription_plans`,
 * `xp_level_thresholds` y `campaigns_and_events`: cualquier cambio guardado
 * desde /admin se propaga al instante a toda la app sin recargar.
 *
 * Sin red (tests unitarios) se usa FALLBACK_CONFIG (valores de referencia
 * aislados en src/utils/phase95SystemConfig.js).
 */
import React, { createContext, useContext, useEffect, useMemo, useCallback, useState } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { FALLBACK_CONFIG, normalizeSystemConfig } from '@/utils/phase95SystemConfig';

const SystemConfigContext = createContext(undefined);

export const CONFIG_REALTIME_TABLES = [
  'system_rules_config',
  'subscription_plans',
  'xp_level_thresholds',
  'campaigns_and_events',
];

export const SystemConfigProvider = ({ children }) => {
  const [raw, setRaw] = useState(null);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data, error } = await supabase.rpc('get_public_system_config');
      if (error) throw error;
      if (data) {
        setRaw(data);
        setLoaded(true);
      }
    } catch (err) {
      // Fallback aislado: la app sigue funcionando con los valores de referencia
      console.warn('[SystemConfig] get_public_system_config no disponible, uso fallback:', err?.message || err);
    }
  }, []);

  useEffect(() => {
    load();
    const channel = supabase.channel('system_config_realtime');
    for (const table of CONFIG_REALTIME_TABLES) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, () => { load(); });
    }
    channel.subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [load]);

  const value = useMemo(() => ({
    config: normalizeSystemConfig(raw) || FALLBACK_CONFIG,
    raw,
    loaded,
    refresh: load,
  }), [raw, loaded, load]);

  return <SystemConfigContext.Provider value={value}>{children}</SystemConfigContext.Provider>;
};

export const useSystemConfig = () => {
  const ctx = useContext(SystemConfigContext);
  if (ctx === undefined) {
    // Sin provider (tests unitarios sin red): fallback aislado, nunca rompe
    return { config: FALLBACK_CONFIG, raw: null, loaded: false, refresh: async () => {} };
  }
  return ctx;
};

export default SystemConfigProvider;
