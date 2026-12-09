-- ============================================================
-- 20261209090000_ea2_terra_utopia_links_and_consent_rpc.sql
-- FASE EA2 (sobre feat/fgo-restructure) — ADITIVA:
--   1) Clave terra_utopia_links en system_rules_config (esclusa triple
--      editable en vivo desde /admin): website_url, paypal_url y
--      betterplace_url del proyecto independiente terra utopia e.V.
--      terra_utopia_donate_url se CONSERVA intacta (compatibilidad EA1).
--   2) RPC record_early_access_consent_and_source: persiste el origen
--      de adquisición (?src=...) y el consentimiento RGPD de futura
--      cesión del perfil/grafo a la eG. Emite 0 P / 0 EUR.
--
-- Reglas: idempotente (ON CONFLICT DO NOTHING / OR REPLACE), sin BOM,
-- sin BEGIN/COMMIT (el runner de Supabase envuelve la migración),
-- CERO DROP. Toda SECURITY DEFINER usa SET search_path = public y
-- valida auth.uid().
-- ============================================================

-- ------------------------------------------------------------
-- 1) system_rules_config: clave terra_utopia_links (esclusa triple)
-- ------------------------------------------------------------
INSERT INTO public.system_rules_config (rule_key, category, numeric_value, json_value, label_es, label_de, description_es, description_de) VALUES
  ('terra_utopia_links', 'early_access', NULL,
   '{"website_url":"https://terra-utopia.com/","paypal_url":"https://www.paypal.com/donate/?hosted_button_id=YJ8JA9UAC36NN","betterplace_url":"https://www.betterplace.org/de/projects/88748"}'::jsonb,
   'Enlaces externos terra utopia (esclusa triple)', 'Externe terra-utopia-Links (dreifache Schleuse)',
   'Tres enlaces editables desde /admin hacia el proyecto independiente terra utopia e.V. Un campo vacío oculta su botón en la UI. Sin relación alguna con Puntos o XP.',
   'Drei Links, live editierbar unter /admin, zum unabhängigen Projekt terra utopia e.V. Ein leeres Feld blendet den Button in der UI aus. Keinerlei Bezug zu Punkten oder XP.')
ON CONFLICT (rule_key) DO NOTHING;

-- ------------------------------------------------------------
-- 2) record_early_access_consent_and_source — sellado RGPD +
--    origen de adquisición (?src=) en profiles. Emite 0 P / 0 EUR.
--    acquisition_source solo se sobrescribe si llega no-nulo;
--    el consentimiento RGPD solo se sella una vez (COALESCE).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_early_access_consent_and_source(
  p_acquisition_source text DEFAULT NULL,
  p_gdpr_consent boolean DEFAULT false
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;

  UPDATE public.profiles
  SET acquisition_source = COALESCE(p_acquisition_source, public.profiles.acquisition_source),
      gdpr_eg_transfer_consented_at = CASE
        WHEN p_gdpr_consent IS TRUE THEN COALESCE(public.profiles.gdpr_eg_transfer_consented_at, NOW())
        ELSE public.profiles.gdpr_eg_transfer_consented_at
      END,
      updated_at = NOW()
  WHERE id = v_uid;

  RETURN jsonb_build_object(
    'ok', true,
    'user_id', v_uid,
    'points_emitted', 0,
    'eur', 0
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.record_early_access_consent_and_source(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_early_access_consent_and_source(text, boolean) TO authenticated, service_role;
