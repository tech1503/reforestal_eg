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
import { FALLBACK_CONFIG, normalizeSystemConfig, uiFeatureFlags } from '@/utils/phase95SystemConfig';

const SystemConfigContext = createContext(undefined);

export const CONFIG_REALTIME_TABLES = [
  'system_rules_config',
  'subscription_plans',
  'xp_level_thresholds',
  'campaigns_and_events',
];

// ---------------------------------------------------------------
// FASE EA1 — Early Access: valores derivados reactivos desde
// system_rules_config (phase_mode, section_locks,
// terra_utopia_donate_url, early_access_roadmap).
// Fallback seguro si aún no cargó la config viva: fase
// 'early_access' con TODOS los candados activos.
// ---------------------------------------------------------------
export const EA1_DEFAULT_SECTION_LOCKS = {
  tranches: true,
  trueque: true,
  governance: true,
  serendipity: true,
  field_pioneer: true,
  wallet_monetary: true,
};
export const EA1_DEFAULT_ROADMAP = {
  target_cofounders: 30,
  min_cofounders: 20,
  target_hectares: 10,
  secured_hectares: 0,
  stage: 1,
};
export const EA1_DEFAULT_DONATE_URL = 'https://terrautopia.org';
export const EA1_DEFAULT_PHASE_MODE = 'early_access';

// FASE EA2 — esclusa triple externa (editable en /admin vía
// terra_utopia_links; terra_utopia_donate_url se conserva por compatibilidad EA1)
export const EA2_DEFAULT_TERRA_UTOPIA_LINKS = {
  website_url: 'https://terra-utopia.com/',
  paypal_url: 'https://www.paypal.com/donate/?hosted_button_id=YJ8JA9UAC36NN',
  betterplace_url: 'https://www.betterplace.org/de/projects/88748',
};

const ea1Rule = (config, key) =>
  (Array.isArray(config?.rules) ? config.rules : []).find((r) => r && r.rule_key === key);

export const readPhaseMode = (config) => {
  const v = ea1Rule(config, 'phase_mode')?.json_value;
  const mode = typeof v === 'string' ? v : (v && typeof v === 'object' && !Array.isArray(v) ? v.mode : null);
  return mode === 'production' ? 'production' : EA1_DEFAULT_PHASE_MODE;
};

export const readSectionLocks = (config) => {
  const out = { ...EA1_DEFAULT_SECTION_LOCKS };
  const v = ea1Rule(config, 'section_locks')?.json_value;
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const k of Object.keys(EA1_DEFAULT_SECTION_LOCKS)) {
      if (v[k] === true || v[k] === false) out[k] = v[k] === true;
    }
  }
  return out;
};

export const readEarlyAccessRoadmap = (config) => {
  const out = { ...EA1_DEFAULT_ROADMAP };
  const v = ea1Rule(config, 'early_access_roadmap')?.json_value;
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const k of Object.keys(EA1_DEFAULT_ROADMAP)) {
      if (v[k] !== null && v[k] !== undefined && !Number.isNaN(Number(v[k]))) out[k] = Number(v[k]);
    }
  }
  return out;
};

export const readTerraUtopiaDonateUrl = (config) => {
  const v = ea1Rule(config, 'terra_utopia_donate_url')?.json_value;
  return typeof v === 'string' && v.trim() ? v.trim() : EA1_DEFAULT_DONATE_URL;
};

export const readTerraUtopiaLinks = (config) => {
  const out = { ...EA2_DEFAULT_TERRA_UTOPIA_LINKS };
  const v = ea1Rule(config, 'terra_utopia_links')?.json_value;
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const k of Object.keys(EA2_DEFAULT_TERRA_UTOPIA_LINKS)) {
      if (typeof v[k] === 'string') out[k] = v[k];
    }
  }
  return out;
};

// ---------------------------------------------------------------
// FASE EA4 — Interruptor 1-clic real: un solo cambio de phase_mode a
// 'production' desbloquea TODA la plataforma. isSectionLocked solo
// aplica durante early_access; en production devuelve false siempre.
// ---------------------------------------------------------------
export const makeIsSectionLocked = (isEarlyAccess, sectionLocks) => (key) =>
  Boolean(isEarlyAccess && sectionLocks?.[key] === true);

// EA4 — sincroniza las flags derivadas en el propio config expuesto, así
// todos los consumidores legacy de uiFeatureFlags(config) (App, Dashboard,
// Header, Sidebar, TruequeSection, ConceptRoadmapWidget) respetan el flujo
// único de candados sin tocar sus llamadas.
export const withSyncedUiFlags = (config, flags) => {
  const rules = (Array.isArray(config?.rules) ? config.rules : []).map((r) =>
    r && r.rule_key === 'ui_feature_flags' ? { ...r, json_value: { ...flags } } : r);
  if (!rules.some((r) => r && r.rule_key === 'ui_feature_flags')) {
    rules.push({ rule_key: 'ui_feature_flags', category: 'ui_visibility', numeric_value: null, json_value: { ...flags } });
  }
  return { ...(config || {}), rules };
};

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

  const value = useMemo(() => {
    const base = normalizeSystemConfig(raw) || FALLBACK_CONFIG;
    const phaseMode = readPhaseMode(base);
    const isEarlyAccess = phaseMode === 'early_access';
    const sectionLocks = readSectionLocks(base);
    // EA4 — interruptor 1-clic: en production isSectionLocked siempre false
    const isSectionLocked = makeIsSectionLocked(isEarlyAccess, sectionLocks);
    // EA4 — flujo único: flags derivadas sincronizadas dentro del config
    const uiFlags = uiFeatureFlags(base, { isEarlyAccess, sectionLocks });
    const config = withSyncedUiFlags(base, uiFlags);
    return {
      config,
      raw,
      loaded,
      refresh: load,
      // EA1 — reactivo vía realtime sobre system_rules_config
      phaseMode,
      isEarlyAccess,
      sectionLocks,
      isSectionLocked,
      // EA4 — helper limpio con las flags ya derivadas (flujo único)
      uiFlags,
      terraUtopiaDonateUrl: readTerraUtopiaDonateUrl(base),
      terraUtopiaLinks: readTerraUtopiaLinks(base),
      earlyAccessRoadmap: readEarlyAccessRoadmap(base),
    };
  }, [raw, loaded, load]);

  return <SystemConfigContext.Provider value={value}>{children}</SystemConfigContext.Provider>;
};

export const useSystemConfig = () => {
  const ctx = useContext(SystemConfigContext);
  if (ctx === undefined) {
    // Sin provider (tests unitarios sin red): fallback aislado, nunca rompe
    const sectionLocks = { ...EA1_DEFAULT_SECTION_LOCKS };
    const uiFlags = uiFeatureFlags(FALLBACK_CONFIG, { isEarlyAccess: true, sectionLocks });
    return {
      config: withSyncedUiFlags(FALLBACK_CONFIG, uiFlags),
      raw: null,
      loaded: false,
      refresh: async () => {},
      phaseMode: EA1_DEFAULT_PHASE_MODE,
      isEarlyAccess: true,
      sectionLocks,
      isSectionLocked: makeIsSectionLocked(true, sectionLocks),
      uiFlags,
      terraUtopiaDonateUrl: EA1_DEFAULT_DONATE_URL,
      terraUtopiaLinks: { ...EA2_DEFAULT_TERRA_UTOPIA_LINKS },
      earlyAccessRoadmap: { ...EA1_DEFAULT_ROADMAP },
    };
  }
  return ctx;
};

export default SystemConfigProvider;
