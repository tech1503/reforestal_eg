-- ============================================================
-- 20261124110000_phase95_db_driven_rules_and_day1_fix.sql
-- FASE 9.5 — 100% DATABASE-DRIVEN + control total desde /admin
-- + calibración exacta de Día 1 en submit_genesis_quest.
--
-- Reglas: idempotente (CREATE TABLE IF NOT EXISTS / ADD COLUMN IF NOT
-- EXISTS / DO $$ guards / ON CONFLICT DO NOTHING / CREATE OR REPLACE),
-- sin BOM, sin BEGIN/COMMIT (Supabase envuelve la migración), CERO DROP TABLE.
-- Ninguna firma de RPC cambia: solo se reemplazan cuerpos.
--
-- Single Source of Truth en BD:
--   · system_rules_config      (tokenomics, legal, red, anastomose, sybil)
--   · subscription_plans       (catálogo oficial de suscripciones)
--   · xp_level_thresholds      (niveles 1-10 + bonos, RLS público en lectura)
--   · campaigns_and_events     (+ default_sponsor_email) — campañas QR
--   · admin_config_audit_log   (trazabilidad GenG de cada cambio admin)
-- ============================================================

-- ------------------------------------------------------------
-- 1) system_rules_config — parámetros globales gobernables
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.system_rules_config (
  rule_key TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('economy','day1','myzel','anastomose','lifo_legal','sybil_entropy')),
  numeric_value NUMERIC,
  json_value JSONB,
  label_es TEXT,
  label_de TEXT,
  description_es TEXT,
  description_de TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by UUID REFERENCES public.profiles(id)
);

ALTER TABLE public.system_rules_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.system_rules_config FROM anon, authenticated;
GRANT SELECT ON public.system_rules_config TO anon, authenticated;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='system_rules_config' AND policyname='rules_public_read') THEN
    EXECUTE 'CREATE POLICY "rules_public_read" ON public.system_rules_config FOR SELECT TO anon, authenticated USING (true)';
  END IF;
END $$;
-- Escritura bloqueada a clientes: solo vía RPC admin_update_system_rule (SECURITY DEFINER).

-- Siembra idempotente (respeta ediciones futuras del Admin: DO NOTHING)
INSERT INTO public.system_rules_config (rule_key, category, numeric_value, json_value, label_es, label_de, description_es, description_de) VALUES
  ('points_per_dm2', 'economy', 100, NULL,
   'Puntos por dm²', 'Punkte pro dm²',
   '100 P = 1 dm² = 0,01 € nominal', '100 P = 1 dm² = 0,01 € Nennwert'),
  ('dm2_per_m2', 'economy', 100, NULL,
   'dm² por m²', 'dm² pro m²',
   '100 dm² = 1 m² (10.000 P = 1 m²)', '100 dm² = 1 m² (10.000 P = 1 m²)'),
  ('monthly_effort_points_cap', 'economy', 300, NULL,
   'Tope mensual de esfuerzo gratuito (P)', 'Monatliches Gratis-Leistungslimit (P)',
   'Tope mensual de puntos de esfuerzo gratuito', 'Monatliches Limit für Gratis-Aufwandspunkte'),
  ('counter_financing_net_pct', 'economy', 80, NULL,
   '% de cuotas netas que respaldan puntos', '% der Nettobeiträge, die Punkte decken',
   '80 % de las cuotas netas respaldan puntos', '80 % der Nettobeiträge decken Punkte'),
  ('day1_initial_reserved_dm2', 'day1', 1, NULL,
   'dm² reservados al escanear el Land-Dollar', 'dm² reserviert beim Scannen des Land-Dollars',
   'El billete inicial reserva exclusivamente 1 dm² (SEEDLING_PROSPECT)', 'Der Start-Schein reserviert ausschließlich 1 dm² (SEEDLING_PROSPECT)'),
  ('day1_genesis_quest_points', 'day1', 15, NULL,
   'Puntos aparcados por completar /genesis-quest', 'Parkierte Punkte nach /genesis-quest',
   '+15 P aparcados en Genesis Quest (liberados al enraizar)', '+15 P geparkt im Genesis Quest (Freigabe beim Wurzeln)'),
  ('day1_genesis_base_xp_a', 'day1', 20, NULL,
   'XP base pilar A en Genesis Quest', 'Basis-XP Säule A im Genesis Quest',
   '+20 XP base en pilar A', '+20 XP Basis in Säule A'),
  ('day1_genesis_choice_xp', 'day1', 5, NULL,
   'XP por cada pilar elegido en las 3 preguntas', 'XP pro gewählter Säule in den 3 Fragen',
   '+5 XP por cada pilar elegido (A/D/C)', '+5 XP pro gewählter Säule (A/D/C)'),
  ('day1_step3_rooting_points', 'day1', 10, NULL,
   'Puntos al asegurar la cuenta en el Paso 3', 'Punkte beim Sichern des Kontos in Schritt 3',
   '+10 P al enraizar en el Paso 3', '+10 P beim Wurzeln in Schritt 3'),
  ('day1_step3_rooting_xp_c', 'day1', 20, NULL,
   'XP pilar C en el Paso 3', 'XP Säule C in Schritt 3',
   '+20 XP en pilar C en el Paso 3', '+20 XP in Säule C in Schritt 3'),
  ('day1_sponsor_echo_points', 'day1', 25, NULL,
   'Eco de puntos al padrino por ahijado (Día 1)', 'Punkte-Echo an den Paten pro Patensohn (Tag 1)',
   '+25 P al padrino por cada ahijado enraizado', '+25 P an den Paten pro gewurzeltem Patensohn'),
  ('myzel_activity_splits', 'myzel', NULL, '{"actor": 0.50, "g1": 0.25, "g2": 0.125, "g3": 0.0625, "g4": 0.0625}'::jsonb,
   'Reparto de actividad (actor + 4 grados)', 'Aktivitäts-Verteilung (Akteur + 4 Grade)',
   '50 % actor; red 50 % → G1 25 / G2 12,5 / G3 6,25 / G4 6,25 %', '50 % Akteur; Netz 50 % → G1 25 / G2 12,5 / G3 6,25 / G4 6,25 %'),
  ('myzel_cashflow_pool_pct', 'myzel', 90, NULL,
   '% del cashflow al fondo comunitario (Topf B)', '% des Cashflows in den Gemeinschaftsfonds',
   '90 % a fondo comunitario, 10 % a la red de 4 grados', '90 % in den Gemeinschaftsfonds, 10 % ins 4-Grad-Netz'),
  ('myzel_cashflow_splits', 'myzel', NULL, '{"g1": 0.50, "g2": 0.25, "g3": 0.125, "g4": 0.125}'::jsonb,
   'Reparto del 10 % de red en cashflow', 'Verteilung der 10 % Netz am Cashflow',
   'G1 50 / G2 25 / G3 12,5 / G4 12,5 % del neto de red', 'G1 50 / G2 25 / G3 12,5 / G4 12,5 % des Netz-Nettos'),
  ('myzel_cashflow_xp_per_pillar', 'myzel', 50, NULL,
   'XP por pilar (A/D/C) en cada cashflow', 'XP pro Säule (A/D/C) pro Cashflow',
   '+50 XP A/D/C por suscripción pagada', '+50 XP A/D/C pro bezahltem Abo'),
  ('grade_unlock_prices', 'myzel', NULL, '{"g2": {"lvl": 3, "base": 125, "sub": 100}, "g3": {"lvl": 5, "base": 190, "sub": 150}, "g4": {"lvl": 7, "base": 250, "sub": 200}, "days": 30, "min_guarantee_mult": 1.5, "hard_cap_mult": 5.0}'::jsonb,
   'Precios Dual-Unlocking grados 2-4 + garantía 1,5x + tope 5x', 'Dual-Unlocking-Preise Grade 2-4 + Garantie 1,5x + Cap 5x',
   'Pase temporal de 30 días; garantía anti-frustración 1,5x; tope de volumen 5x', 'Temporärer Pass 30 Tage; Anti-Frustrations-Garantie 1,5x; Volumen-Cap 5x'),
  ('anastomose_rules', 'anastomose', NULL, '{"min_lvl_c": 4, "totp_window_sec": 60, "pair_cooldown_days": 30, "tier1_count": 3, "tier1_points": 10, "tier1_xp_c": 25, "tier2_max": 30, "tier2_points": 2, "tier2_xp_c": 10, "tier3_xp_c": 5}'::jsonb,
   'Reglas de Anastomose (ventana TOTP, cooldown, escala 3+27)', 'Anastomose-Regeln (TOTP-Fenster, Cooldown, Skala 3+27)',
   'Nivel C>=4, ventana 60 s, cooldown 30 d, escala 3+27 apretones/mes', 'Säule C>=4, Fenster 60 s, Cooldown 30 d, Skala 3+27 Händedruck/Monat'),
  ('yearly_network_bounty_eur_cap', 'lifo_legal', 255, NULL,
   'Escudo fiscal alemán anual (EUR)', 'Deutscher Jahressteuerfreibetrag (EUR)',
   'Tope anual NETWORK_BOUNTY: 255,00 € (§ 22 Nr. 3 EStG)', 'Jahrescap NETWORK_BOUNTY: 255,00 € (§ 22 Nr. 3 EStG)'),
  ('lifo_maturation_days', 'lifo_legal', 90, NULL,
   'Días de maduración biológica LIFO', 'Biologische LIFO-Reifetage',
   'Los puntos maduran a los 90 días', 'Punkte reifen nach 90 Tagen'),
  ('pioneer_corridor_dm2_limit', 'lifo_legal', 100, NULL,
   'Corredor Pionero (dm² sin espera de 90 días)', 'Pionier-Korridor (dm² ohne 90-Tage-Wartezeit)',
   '100 dm² = 1 m² cosechables de inmediato', '100 dm² = 1 m² sofort erntbar'),
  ('subscription_cancel_unripe_keep_pct', 'lifo_legal', 50, NULL,
   '% de puntos inmaduros conservados al cancelar', '% der unreifen Punkte, die bei Kündigung bleiben',
   'Freno de cancelación: 50 % de los inmaduros se conservan', 'Kündigungsbremse: 50 % der unreifen Punkte bleiben'),
  ('sybil_and_entropy_rules', 'sybil_entropy', NULL, '{"max_roots_per_ip_24h": 3, "weekly_instant_echo_limit": 2, "seedling_rollback_days": 90, "seedling_grace_days": 14, "entropy_monthly_drop_pct": 10, "entropy_floor_pct": 20, "verified_autoconvert_days": 180, "serendipity_ticket_points": 50, "serendipity_min_dm2": 2, "serendipity_pioneer_monthly_cap": 2}'::jsonb,
   'Reglas Sybil, entropía y lotería Serendipity', 'Sybil-, Entropie- und Serendipity-Regeln',
   'Rate-limits, roll-back 90d+14d, entropía -10 %/mes (piso 20 %), autoconversión 180 d, boleto 50 P / >=2 dm² / máx 2-mes', 'Rate-Limits, Rollback 90d+14d, Entropie -10 %/Monat (Boden 20 %), Autokonversion 180 d, Los 50 P / >=2 dm² / max 2-Monat')
ON CONFLICT (rule_key) DO NOTHING;

-- ------------------------------------------------------------
-- 2) subscription_plans — catálogo oficial de suscripciones
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.subscription_plans (
  plan_code TEXT PRIMARY KEY CHECK (plan_code IN ('explorador','guardian','campeon','paladin')),
  display_name TEXT NOT NULL,               -- debe coincidir con subscription_plan_type ('Explorador/a', ...)
  price_eur_monthly NUMERIC(10,2) NOT NULL CHECK (price_eur_monthly >= 0),
  direct_m2_monthly INT NOT NULL CHECK (direct_m2_monthly >= 0),
  unlocked_myzel_grades INT NOT NULL CHECK (unlocked_myzel_grades BETWEEN 1 AND 4),
  included_physical_ld INT NOT NULL CHECK (included_physical_ld >= 0),
  ld_delivery_cadence TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.subscription_plans FROM anon, authenticated;
GRANT SELECT ON public.subscription_plans TO anon, authenticated;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='subscription_plans' AND policyname='plans_public_read') THEN
    EXECUTE 'CREATE POLICY "plans_public_read" ON public.subscription_plans FOR SELECT TO anon, authenticated USING (true)';
  END IF;
END $$;
-- Edición solo vía RPC admin_upsert_subscription_plan.

INSERT INTO public.subscription_plans (plan_code, display_name, price_eur_monthly, direct_m2_monthly, unlocked_myzel_grades, included_physical_ld, ld_delivery_cadence, sort_order, is_active) VALUES
  ('explorador', 'Explorador/a', 4.99, 1, 1, 3, 'inicial', 1, TRUE),
  ('guardian',   'Guardián/a',   14.99, 4, 2, 3, 'trimestre', 2, TRUE),
  ('campeon',    'Campeón/a',    49.99, 15, 3, 3, 'mes', 3, TRUE),
  ('paladin',    'Paladín/a',    97.99, 30, 4, 5, 'mes', 4, TRUE)
ON CONFLICT (plan_code) DO NOTHING;

-- ------------------------------------------------------------
-- 3) xp_level_thresholds — RLS público en lectura, escritura solo RPC admin
-- ------------------------------------------------------------
ALTER TABLE public.xp_level_thresholds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.xp_level_thresholds FROM anon, authenticated;
GRANT SELECT ON public.xp_level_thresholds TO anon, authenticated;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='xp_level_thresholds' AND policyname='xp_thresholds_public_read') THEN
    EXECUTE 'CREATE POLICY "xp_thresholds_public_read" ON public.xp_level_thresholds FOR SELECT TO anon, authenticated USING (true)';
  END IF;
END $$;
-- (niveles 1-10 sembrados en 20261124050000; bonos editables vía admin_upsert_xp_threshold)

-- ------------------------------------------------------------
-- 4) campaigns_and_events — añadir padrino por defecto (email)
-- ------------------------------------------------------------
ALTER TABLE public.campaigns_and_events ADD COLUMN IF NOT EXISTS default_sponsor_email TEXT;

-- ------------------------------------------------------------
-- 5) admin_config_audit_log — trazabilidad cooperativa GenG
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admin_config_audit_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_user_id UUID REFERENCES public.profiles(id),
  entity_type TEXT NOT NULL,               -- 'system_rule' | 'subscription_plan' | 'xp_threshold' | 'campaign'
  entity_key TEXT NOT NULL,
  old_value JSONB,
  new_value JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.admin_config_audit_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_config_audit_log FROM anon, authenticated;
GRANT SELECT ON public.admin_config_audit_log TO authenticated;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='admin_config_audit_log' AND policyname='config_audit_admin_read') THEN
    EXECUTE 'CREATE POLICY "config_audit_admin_read" ON public.admin_config_audit_log FOR SELECT TO authenticated USING (public.is_admin_safe())';
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_admin_config_audit_created ON public.admin_config_audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_config_audit_entity ON public.admin_config_audit_log (entity_type, entity_key);

-- ------------------------------------------------------------
-- 6) Realtime — publicación de las tablas de configuración
--    (el frontend se suscribe y propaga cambios en vivo)
-- ------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['system_rules_config','subscription_plans','xp_level_thresholds','campaigns_and_events','admin_config_audit_log']
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables pt
      WHERE pt.pubname = 'supabase_realtime' AND pt.schemaname = 'public' AND pt.tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END $$;

-- ============================================================
-- 7) HELPERS — lectura de reglas (STABLE SECURITY DEFINER)
-- ============================================================
CREATE OR REPLACE FUNCTION public.get_rule_num(p_key text)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT numeric_value FROM public.system_rules_config WHERE rule_key = p_key;
$$;
GRANT EXECUTE ON FUNCTION public.get_rule_num(text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_rule_json(p_key text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT json_value FROM public.system_rules_config WHERE rule_key = p_key;
$$;
GRANT EXECUTE ON FUNCTION public.get_rule_json(text) TO anon, authenticated, service_role;

-- Config pública completa en UNA llamada (frontend: useSystemConfig)
CREATE OR REPLACE FUNCTION public.get_public_system_config()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_rules jsonb; v_plans jsonb; v_xp jsonb; v_campaigns jsonb;
BEGIN
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'rule_key', rule_key, 'category', category, 'numeric_value', numeric_value, 'json_value', json_value,
            'label_es', label_es, 'label_de', label_de,
            'description_es', description_es, 'description_de', description_de,
            'updated_at', updated_at, 'updated_by', updated_by
          ) ORDER BY category, rule_key), '[]'::jsonb)
  INTO v_rules FROM public.system_rules_config;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'plan_code', plan_code, 'display_name', display_name, 'price_eur_monthly', price_eur_monthly,
            'direct_m2_monthly', direct_m2_monthly, 'unlocked_myzel_grades', unlocked_myzel_grades,
            'included_physical_ld', included_physical_ld, 'ld_delivery_cadence', ld_delivery_cadence,
            'sort_order', sort_order, 'is_active', is_active
          ) ORDER BY sort_order), '[]'::jsonb)
  INTO v_plans FROM public.subscription_plans WHERE is_active = TRUE;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'level', level, 'xp_required', xp_required, 'level_up_bonus_points', level_up_bonus_points
          ) ORDER BY level), '[]'::jsonb)
  INTO v_xp FROM public.xp_level_thresholds;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'campaign_slug', campaign_slug, 'headline', custom_headline, 'subline', custom_subline,
            'hero_url', custom_hero_image_url, 'show_manual_sponsor_input', show_manual_sponsor_input,
            'default_sponsor_user_id', default_sponsor_user_id, 'default_sponsor_email', default_sponsor_email,
            'is_active', is_active
          ) ORDER BY campaign_slug), '[]'::jsonb)
  INTO v_campaigns FROM public.campaigns_and_events WHERE is_active = TRUE;

  RETURN jsonb_build_object(
    'rules', COALESCE(v_rules, '[]'::jsonb),
    'plans', COALESCE(v_plans, '[]'::jsonb),
    'xp_thresholds', COALESCE(v_xp, '[]'::jsonb),
    'campaigns', COALESCE(v_campaigns, '[]'::jsonb),
    'fetched_at', NOW()
  );
END $$;
GRANT EXECUTE ON FUNCTION public.get_public_system_config() TO anon, authenticated, service_role;

-- ============================================================
-- 8) RPCs ADMIN (SECURITY DEFINER + require_admin + auditoría)
--    Devuelven SQLSTATE 42501 a cualquier no-admin.
-- ============================================================

-- 8.1) Editar una regla del sistema (numérica y/o JSON)
CREATE OR REPLACE FUNCTION public.admin_update_system_rule(p_key text, p_numeric numeric, p_json jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_key text := btrim(COALESCE(p_key, ''));
  v_old jsonb; v_new jsonb; v_category text;
BEGIN
  PERFORM public.require_admin();
  IF v_key = '' THEN RAISE EXCEPTION 'RULE_KEY_REQUIRED'; END IF;
  SELECT category, jsonb_build_object('numeric_value', numeric_value, 'json_value', json_value)
  INTO v_category, v_old FROM public.system_rules_config WHERE rule_key = v_key;

  INSERT INTO public.system_rules_config (rule_key, category, numeric_value, json_value, updated_at, updated_by)
  VALUES (v_key, COALESCE(v_category, 'economy'), p_numeric, p_json, NOW(), auth.uid())
  ON CONFLICT (rule_key) DO UPDATE SET
    numeric_value = EXCLUDED.numeric_value,
    json_value = EXCLUDED.json_value,
    updated_at = NOW(),
    updated_by = auth.uid();

  v_new := jsonb_build_object('numeric_value', p_numeric, 'json_value', p_json);
  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'system_rule', v_key, v_old, v_new);

  RETURN jsonb_build_object('ok', true, 'rule_key', v_key, 'old_value', v_old, 'new_value', v_new);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_update_system_rule(text, numeric, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_system_rule(text, numeric, jsonb) TO authenticated, service_role;

-- 8.2) Crear/editar un plan de suscripción cooperativa
CREATE OR REPLACE FUNCTION public.admin_upsert_subscription_plan(
  p_plan_code text,
  p_display_name text,
  p_price_eur_monthly numeric,
  p_direct_m2_monthly int,
  p_unlocked_myzel_grades int,
  p_included_physical_ld int,
  p_ld_delivery_cadence text,
  p_sort_order int DEFAULT 0,
  p_is_active boolean DEFAULT true
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_code text := lower(btrim(COALESCE(p_plan_code, '')));
  v_old jsonb;
BEGIN
  PERFORM public.require_admin();
  IF v_code NOT IN ('explorador','guardian','campeon','paladin') THEN RAISE EXCEPTION 'INVALID_PLAN_CODE: %', v_code; END IF;
  IF p_display_name IS NULL OR btrim(p_display_name) = '' THEN RAISE EXCEPTION 'DISPLAY_NAME_REQUIRED'; END IF;
  IF p_price_eur_monthly IS NULL OR p_price_eur_monthly < 0 THEN RAISE EXCEPTION 'INVALID_PRICE'; END IF;
  IF p_direct_m2_monthly IS NULL OR p_direct_m2_monthly < 0 THEN RAISE EXCEPTION 'INVALID_M2'; END IF;
  IF p_unlocked_myzel_grades IS NULL OR p_unlocked_myzel_grades NOT BETWEEN 1 AND 4 THEN RAISE EXCEPTION 'INVALID_GRADES: 1-4'; END IF;

  SELECT to_jsonb(p.*) INTO v_old FROM public.subscription_plans p WHERE plan_code = v_code;

  INSERT INTO public.subscription_plans
    (plan_code, display_name, price_eur_monthly, direct_m2_monthly, unlocked_myzel_grades,
     included_physical_ld, ld_delivery_cadence, sort_order, is_active, updated_at)
  VALUES
    (v_code, btrim(p_display_name), p_price_eur_monthly, p_direct_m2_monthly, p_unlocked_myzel_grades,
     COALESCE(p_included_physical_ld, 0), COALESCE(NULLIF(btrim(p_ld_delivery_cadence), ''), 'mes'),
     COALESCE(p_sort_order, 0), COALESCE(p_is_active, true), NOW())
  ON CONFLICT (plan_code) DO UPDATE SET
    display_name = EXCLUDED.display_name,
    price_eur_monthly = EXCLUDED.price_eur_monthly,
    direct_m2_monthly = EXCLUDED.direct_m2_monthly,
    unlocked_myzel_grades = EXCLUDED.unlocked_myzel_grades,
    included_physical_ld = EXCLUDED.included_physical_ld,
    ld_delivery_cadence = EXCLUDED.ld_delivery_cadence,
    sort_order = EXCLUDED.sort_order,
    is_active = EXCLUDED.is_active,
    updated_at = NOW();

  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'subscription_plan', v_code, v_old,
    jsonb_build_object('display_name', p_display_name, 'price_eur_monthly', p_price_eur_monthly,
      'direct_m2_monthly', p_direct_m2_monthly, 'unlocked_myzel_grades', p_unlocked_myzel_grades,
      'included_physical_ld', p_included_physical_ld, 'ld_delivery_cadence', p_ld_delivery_cadence,
      'sort_order', p_sort_order, 'is_active', p_is_active));

  RETURN jsonb_build_object('ok', true, 'plan_code', v_code);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_upsert_subscription_plan(text,text,numeric,int,int,int,text,int,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_upsert_subscription_plan(text,text,numeric,int,int,int,text,int,boolean) TO authenticated, service_role;

-- 8.3) Crear/editar un nivel XP + su bono de subida
CREATE OR REPLACE FUNCTION public.admin_upsert_xp_threshold(p_level int, p_xp_required int, p_bonus_points int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_old jsonb;
BEGIN
  PERFORM public.require_admin();
  IF p_level IS NULL OR p_level < 1 OR p_level > 10 THEN RAISE EXCEPTION 'INVALID_LEVEL: 1-10'; END IF;
  IF p_xp_required IS NULL OR p_xp_required < 0 THEN RAISE EXCEPTION 'INVALID_XP_REQUIRED'; END IF;
  IF p_bonus_points IS NULL OR p_bonus_points < 0 THEN RAISE EXCEPTION 'INVALID_BONUS'; END IF;

  SELECT to_jsonb(t.*) INTO v_old FROM public.xp_level_thresholds t WHERE level = p_level;

  INSERT INTO public.xp_level_thresholds (level, xp_required, level_up_bonus_points)
  VALUES (p_level, p_xp_required, p_bonus_points)
  ON CONFLICT (level) DO UPDATE SET
    xp_required = EXCLUDED.xp_required,
    level_up_bonus_points = EXCLUDED.level_up_bonus_points;

  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'xp_threshold', p_level::text, v_old,
    jsonb_build_object('level', p_level, 'xp_required', p_xp_required, 'level_up_bonus_points', p_bonus_points));

  RETURN jsonb_build_object('ok', true, 'level', p_level, 'xp_required', p_xp_required, 'level_up_bonus_points', p_bonus_points);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_upsert_xp_threshold(int,int,int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_upsert_xp_threshold(int,int,int) TO authenticated, service_role;

-- 8.4) Crear/editar una campaña QR (rfr.st/[slug])
CREATE OR REPLACE FUNCTION public.admin_upsert_campaign_event(
  p_slug text,
  p_headline text,
  p_subline text,
  p_hero_url text,
  p_manual_sponsor boolean,
  p_default_sponsor_email text,
  p_is_active boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_slug text := lower(btrim(COALESCE(p_slug, '')));
  v_old jsonb;
BEGIN
  PERFORM public.require_admin();
  IF v_slug = '' OR v_slug !~ '^[a-z0-9][a-z0-9_-]{0,31}$' THEN RAISE EXCEPTION 'INVALID_SLUG: a-z0-9_- máx 32'; END IF;

  SELECT to_jsonb(c.*) INTO v_old FROM public.campaigns_and_events c WHERE campaign_slug = v_slug;

  INSERT INTO public.campaigns_and_events
    (campaign_slug, custom_headline, custom_subline, custom_hero_image_url,
     show_manual_sponsor_input, default_sponsor_email, is_active)
  VALUES
    (v_slug, p_headline, p_subline, p_hero_url,
     COALESCE(p_manual_sponsor, false), NULLIF(btrim(COALESCE(p_default_sponsor_email, '')), ''),
     COALESCE(p_is_active, true))
  ON CONFLICT (campaign_slug) DO UPDATE SET
    custom_headline = EXCLUDED.custom_headline,
    custom_subline = EXCLUDED.custom_subline,
    custom_hero_image_url = EXCLUDED.custom_hero_image_url,
    show_manual_sponsor_input = EXCLUDED.show_manual_sponsor_input,
    default_sponsor_email = EXCLUDED.default_sponsor_email,
    is_active = EXCLUDED.is_active,
    updated_at = NOW();

  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'campaign', v_slug, v_old,
    jsonb_build_object('slug', v_slug, 'headline', p_headline, 'subline', p_subline, 'hero_url', p_hero_url,
      'manual_sponsor', p_manual_sponsor, 'default_sponsor_email', p_default_sponsor_email, 'is_active', p_is_active));

  RETURN jsonb_build_object('ok', true, 'campaign_slug', v_slug);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_upsert_campaign_event(text,text,text,text,boolean,text,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_upsert_campaign_event(text,text,text,text,boolean,text,boolean) TO authenticated, service_role;

-- ============================================================
-- 9) FIX DÍA 1 + REFACTOR — TODOS los RPCs leen 100% de BD
-- ============================================================

-- 9.0) emit_ic — el tope fiscal anual (escudo 255 €) sale de system_rules_config
CREATE OR REPLACE FUNCTION public.emit_ic(
    p_user_id UUID,
    p_amount INTEGER,
    p_source TEXT DEFAULT 'contribution',
    p_metadata JSONB DEFAULT '{}'::JSONB,
    p_idempotency_key TEXT DEFAULT NULL,
    p_tax_origin TEXT DEFAULT 'SELF_REBATE'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
    v_new_balance INTEGER;
    v_ledger_id BIGINT;
    v_idem_id UUID;
    v_existing_ledger_id BIGINT;
    v_existing_balance INTEGER;
    v_role TEXT := COALESCE(auth.role(), '');
    v_year_total INTEGER;
    v_cap INTEGER;
BEGIN
    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'USER_ID_REQUIRED';
    END IF;

    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'INVALID_AMOUNT: %', p_amount;
    END IF;

    IF p_source IS NULL OR btrim(p_source) = '' THEN
        RAISE EXCEPTION 'SOURCE_REQUIRED';
    END IF;

    IF p_tax_origin NOT IN ('SELF_REBATE', 'NETWORK_BOUNTY') THEN
        RAISE EXCEPTION 'INVALID_TAX_ORIGIN: %', p_tax_origin;
    END IF;

    IF v_role <> 'service_role' AND auth.uid() IS NULL THEN
        RAISE EXCEPTION 'AUTH_REQUIRED';
    END IF;

    IF v_role <> 'service_role'
       AND auth.uid() <> p_user_id
       AND NOT public.is_admin_safe() THEN
        RAISE EXCEPTION 'FORBIDDEN: cannot emit IC to another user';
    END IF;

    -- Escudo fiscal anual en P = tope EUR (regla) × P/€ (reglas) — antes hardcodeado (25500)
    IF p_tax_origin = 'NETWORK_BOUNTY' THEN
        v_cap := ROUND(COALESCE(public.get_rule_num('yearly_network_bounty_eur_cap'), 255)
                       * COALESCE(public.get_rule_num('points_per_dm2'), 100)
                       * COALESCE(public.get_rule_num('dm2_per_m2'), 100))::INTEGER;
        SELECT COALESCE(SUM(amount), 0)
        INTO v_year_total
        FROM public.ic_ledger
        WHERE user_id = p_user_id
          AND tax_origin = 'NETWORK_BOUNTY'
          AND created_at >= date_trunc('year', now())
          AND created_at < date_trunc('year', now()) + interval '1 year';

        IF v_year_total + p_amount > v_cap THEN
            RAISE EXCEPTION 'NETWORK_BOUNTY_CAP_EXCEEDED: % + % > %', v_year_total, p_amount, v_cap;
        END IF;
    END IF;

    IF p_idempotency_key IS NOT NULL THEN
        INSERT INTO public.ic_emission_idempotency (user_id, idempotency_key)
        VALUES (p_user_id, p_idempotency_key)
        ON CONFLICT (user_id, idempotency_key) DO NOTHING
        RETURNING id INTO v_idem_id;

        IF v_idem_id IS NULL THEN
            SELECT e.ledger_id, COALESCE(ic.balance, 0)
            INTO v_existing_ledger_id, v_existing_balance
            FROM public.ic_emission_idempotency e
            LEFT JOIN public.impact_credits ic ON ic.user_id = e.user_id
            WHERE e.user_id = p_user_id
              AND e.idempotency_key = p_idempotency_key;

            RETURN jsonb_build_object(
                'status', 'duplicate',
                'idempotency_key', p_idempotency_key,
                'ledger_id', v_existing_ledger_id,
                'balance', v_existing_balance
            );
        END IF;
    END IF;

    INSERT INTO public.impact_credits (user_id, balance, updated_at)
    VALUES (p_user_id, p_amount, now())
    ON CONFLICT (user_id) DO UPDATE
    SET balance = public.impact_credits.balance + EXCLUDED.balance,
        updated_at = now()
    RETURNING balance INTO v_new_balance;

    INSERT INTO public.ic_ledger (user_id, amount, source, metadata, tax_origin, created_at)
    VALUES (p_user_id, p_amount, p_source, COALESCE(p_metadata, '{}'::JSONB), p_tax_origin, now())
    RETURNING id INTO v_ledger_id;

    IF p_idempotency_key IS NOT NULL THEN
        UPDATE public.ic_emission_idempotency
        SET ledger_id = v_ledger_id
        WHERE id = v_idem_id;
    END IF;

    RETURN jsonb_build_object(
        'status', 'ok',
        'user_id', p_user_id,
        'amount', p_amount,
        'balance', v_new_balance,
        'tax_origin', p_tax_origin,
        'ledger_id', v_ledger_id
    );
END;
$function$;
GRANT EXECUTE ON FUNCTION public.emit_ic(UUID, INTEGER, TEXT, JSONB, TEXT, TEXT) TO authenticated, service_role;

-- 9.1) complete_onboarding — el billete inicial (Land-Dollar) ya NO otorga
--      +100 P gastables: reserva exclusivamente day1_initial_reserved_dm2
--      (1 dm², SEEDLING_PROSPECT) vía get_rule_num.
CREATE OR REPLACE FUNCTION public.complete_onboarding(
    p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $onboarding$
DECLARE
    v_uid uuid := auth.uid();
    v_idem_key text;
    v_idem_id uuid;
    v_ledger_id bigint;
    v_new_balance integer;
    v_reserved_dm2 int;
    v_points_per_dm2 int;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'AUTH_REQUIRED';
    END IF;

    v_idem_key := COALESCE(NULLIF(btrim(COALESCE(p_idempotency_key, '')), ''), 'golden_hour_endowment:' || v_uid::text);

    INSERT INTO public.ic_emission_idempotency (user_id, idempotency_key)
    VALUES (v_uid, v_idem_key)
    ON CONFLICT (user_id, idempotency_key) DO NOTHING
    RETURNING id INTO v_idem_id;

    IF v_idem_id IS NULL THEN
        SELECT e.ledger_id
        INTO v_ledger_id
        FROM public.ic_emission_idempotency e
        WHERE e.user_id = v_uid
          AND e.idempotency_key = v_idem_key;

        RETURN jsonb_build_object(
            'status', 'duplicate',
            'idempotency_key', v_idem_key,
            'ledger_id', v_ledger_id,
            'reserved_dm2', COALESCE(public.get_rule_num('day1_initial_reserved_dm2'), 1)::int,
            'balance', COALESCE((SELECT balance FROM public.impact_credits WHERE user_id = v_uid), 0)
        );
    END IF;

    -- FASE 9.5: CERO puntos gastables aquí. El billete inicial reserva suelo.
    v_reserved_dm2 := GREATEST(0, COALESCE(public.get_rule_num('day1_initial_reserved_dm2'), 1)::int);
    v_points_per_dm2 := GREATEST(1, COALESCE(public.get_rule_num('points_per_dm2'), 100)::int);

    INSERT INTO public.pool_counter_financing_ledger (pool, amount_points, reason, related_user_id)
    VALUES ('TOPF_B', v_reserved_dm2 * v_points_per_dm2, 'seedling_reserve_' || v_reserved_dm2 || 'dm2', v_uid);

    -- Etapa fiduciaria del prospecto (server-only; el default ya es SEEDLING_PROSPECT)
    PERFORM set_config('app.bypass_profile_guard', 'on', true);
    UPDATE public.profiles
    SET membership_stage = CASE WHEN membership_stage IS NULL OR btrim(membership_stage) = ''
                                THEN 'SEEDLING_PROSPECT' ELSE membership_stage END,
        last_active_at = NOW()
    WHERE id = v_uid;
    PERFORM set_config('app.bypass_profile_guard', 'off', true);

    SELECT balance INTO v_new_balance FROM public.impact_credits WHERE user_id = v_uid;

    RETURN jsonb_build_object(
        'status', 'ok',
        'user_id', v_uid,
        'amount', 0,
        'reserved_dm2', v_reserved_dm2,
        'points_reserved', v_reserved_dm2 * v_points_per_dm2,
        'balance', COALESCE(v_new_balance, 0),
        'tax_origin', 'SELF_REBATE',
        'idempotency_key', v_idem_key
    );
END;
$onboarding$;

REVOKE ALL ON FUNCTION public.complete_onboarding(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_onboarding(text) TO authenticated, service_role;

-- 9.2) submit_genesis_quest — CALIBRACIÓN EXACTA DÍA 1:
--      elimina el +100 P gastable heredado. Solo acredita los puntos
--      aparcados leídos de system_rules_config (day1_genesis_quest_points = +15 P)
--      y XP (day1_genesis_base_xp_a = +20 XP A, day1_genesis_choice_xp = +5 XP/pilar).
--      Además asegura la reserva de day1_initial_reserved_dm2 (1 dm²).
CREATE OR REPLACE FUNCTION public.submit_genesis_quest(
    p_user_id uuid,
    p_profile_result text,
    p_session_id text,
    p_idempotency_key text DEFAULT NULL,
    p_answers jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $genesis$
DECLARE
    v_uid uuid := auth.uid();
    v_idem_key text;
    v_idem_id uuid;
    v_ledger_id bigint;
    v_new_balance integer;
    v_parked integer;
    v_base_xp_a integer;
    v_choice_xp integer;
    v_reserved_dm2 integer;
    v_points_per_dm2 integer;
    v_pillars text[] := ARRAY[]::text[];
    v_key text;
    v_val text;
    v_pillar text;
    v_i integer;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
    IF p_user_id <> v_uid THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
    IF p_profile_result IS NULL OR p_profile_result NOT IN ('Ambiente','Colaboracion','Datos_solidos') THEN
        RAISE EXCEPTION 'INVALID_PROFILE_RESULT';
    END IF;

    -- Valores 100% desde BD (editables desde /admin sin tocar código)
    v_parked    := GREATEST(0, COALESCE(public.get_rule_num('day1_genesis_quest_points'), 15)::int);
    v_base_xp_a := GREATEST(0, COALESCE(public.get_rule_num('day1_genesis_base_xp_a'), 20)::int);
    v_choice_xp := GREATEST(0, COALESCE(public.get_rule_num('day1_genesis_choice_xp'), 5)::int);
    v_reserved_dm2 := GREATEST(0, COALESCE(public.get_rule_num('day1_initial_reserved_dm2'), 1)::int);
    v_points_per_dm2 := GREATEST(1, COALESCE(public.get_rule_num('points_per_dm2'), 100)::int);

    v_idem_key := COALESCE(NULLIF(btrim(COALESCE(p_idempotency_key, '')), ''), 'genesis_quest:' || p_user_id::text);

    INSERT INTO public.ic_emission_idempotency (user_id, idempotency_key)
    VALUES (p_user_id, v_idem_key)
    ON CONFLICT (user_id, idempotency_key) DO NOTHING
    RETURNING id INTO v_idem_id;

    IF v_idem_id IS NULL THEN
        SELECT e.ledger_id INTO v_ledger_id
        FROM public.ic_emission_idempotency e
        WHERE e.user_id = p_user_id AND e.idempotency_key = v_idem_key;

        RETURN jsonb_build_object(
            'status','duplicate',
            'idempotency_key', v_idem_key,
            'ledger_id', v_ledger_id,
            'amount', 0,
            'parked_points', v_parked,
            'reserved_dm2', v_reserved_dm2,
            'balance', COALESCE((SELECT balance FROM public.impact_credits WHERE user_id = p_user_id),0)
        );
    END IF;

    INSERT INTO public.genesis_quest_attempts (user_id, profile_result, session_id)
    VALUES (p_user_id, p_profile_result, p_session_id);

    -- FASE 9.5: SOLO los puntos aparcados (sin +100 P gastable heredado)
    IF v_parked > 0 THEN
        INSERT INTO public.impact_credits (user_id, balance, updated_at)
        VALUES (p_user_id, v_parked, now())
        ON CONFLICT (user_id) DO UPDATE
            SET balance = public.impact_credits.balance + EXCLUDED.balance,
                updated_at = now()
        RETURNING balance INTO v_new_balance;

        INSERT INTO public.ic_ledger (user_id, amount, source, metadata, tax_origin, created_at)
        VALUES (p_user_id, v_parked, 'genesis_quest_parked', jsonb_build_object('user_id', p_user_id::text, 'idempotency_key', v_idem_key, 'parked', true, 'profile_result', p_profile_result), 'SELF_REBATE', now())
        RETURNING id INTO v_ledger_id;

        UPDATE public.ic_emission_idempotency SET ledger_id = v_ledger_id WHERE id = v_idem_id;
    END IF;

    -- Reserva fiduciaria del dm² inicial (idempotente por usuario)
    IF v_reserved_dm2 > 0 AND NOT EXISTS (
        SELECT 1 FROM public.pool_counter_financing_ledger
        WHERE related_user_id = p_user_id AND reason LIKE 'seedling_reserve_%'
    ) THEN
        INSERT INTO public.pool_counter_financing_ledger (pool, amount_points, reason, related_user_id)
        VALUES ('TOPF_B', v_reserved_dm2 * v_points_per_dm2, 'seedling_reserve_' || v_reserved_dm2 || 'dm2', p_user_id);
    END IF;

    INSERT INTO public.founding_pioneer_metrics (user_id, reputation_score, total_impact_credits_earned, genesis_quest_completed, genesis_quest_completion_date, updated_at)
    VALUES (p_user_id, 0, v_parked, true, now(), now())
    ON CONFLICT (user_id) DO UPDATE SET
        reputation_score = COALESCE(public.founding_pioneer_metrics.reputation_score,0) + 0,
        total_impact_credits_earned = COALESCE(public.founding_pioneer_metrics.total_impact_credits_earned,0) + v_parked,
        genesis_quest_completed = true,
        genesis_quest_completion_date = now(),
        updated_at = now();

    -- XP: base A + por cada pilar elegido (valores desde system_rules_config)
    IF v_base_xp_a > 0 THEN
        PERFORM public.internal_award_pillar_xp(p_user_id, 'environment', v_base_xp_a, 'genesis_quest', 'genesis_xp_base:' || p_user_id::text);
    END IF;

    IF p_answers IS NOT NULL AND jsonb_typeof(p_answers) = 'object' THEN
        FOR v_key IN SELECT jsonb_object_keys(p_answers) LOOP
            v_val := lower(btrim(COALESCE(p_answers ->> v_key, '')));
            v_pillar := CASE v_val
                WHEN 'ambiente' THEN 'environment'
                WHEN 'colaboracion' THEN 'community'
                WHEN 'datos_solidos' THEN 'data'
                WHEN 'environment' THEN 'environment'
                WHEN 'community' THEN 'community'
                WHEN 'data' THEN 'data'
                ELSE NULL
            END;
            IF v_pillar IS NOT NULL AND NOT (v_pillar = ANY(v_pillars)) THEN
                v_pillars := array_append(v_pillars, v_pillar);
            END IF;
        END LOOP;
    END IF;

    IF array_length(v_pillars, 1) IS NULL THEN
        v_pillar := CASE p_profile_result
            WHEN 'Ambiente' THEN 'environment'
            WHEN 'Colaboracion' THEN 'community'
            WHEN 'Datos_solidos' THEN 'data'
            ELSE 'environment'
        END;
        v_pillars := ARRAY[v_pillar];
    END IF;

    FOR v_i IN 1..array_length(v_pillars, 1) LOOP
        IF v_choice_xp > 0 THEN
            PERFORM public.internal_award_pillar_xp(p_user_id, v_pillars[v_i], v_choice_xp, 'genesis_quest', 'genesis_xp_pillar:' || p_user_id::text || ':' || v_pillars[v_i]);
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'status','ok',
        'user_id',p_user_id,
        'amount',0,
        'parked_points',v_parked,
        'reserved_dm2',v_reserved_dm2,
        'base_xp_a',v_base_xp_a,
        'choice_xp',v_choice_xp,
        'balance',COALESCE(v_new_balance, COALESCE((SELECT balance FROM public.impact_credits WHERE user_id = p_user_id),0)),
        'tax_origin','SELF_REBATE',
        'ledger_id',v_ledger_id,
        'idempotency_key',v_idem_key
    );
END;
$genesis$;

REVOKE ALL ON FUNCTION public.submit_genesis_quest(uuid,text,text,text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_genesis_quest(uuid,text,text,text,jsonb) TO authenticated, service_role;

-- 9.3) complete_step3_rooting — umbrales Sybil, reserva, cascada Stop-Loss,
--      eco del padrino y recompensas del Paso 3 leídos de system_rules_config
CREATE OR REPLACE FUNCTION public.complete_step3_rooting(
  p_sponsor_code text DEFAULT NULL, p_email text DEFAULT NULL,
  p_fingerprint text DEFAULT NULL, p_idempotency_key text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_sponsor uuid; v_stage text;
  v_rooted_24h int; v_whitelisted boolean := false; v_key text;
  v_prepaid int; v_cap int; v_wallet int; v_mode text; v_batch uuid; v_week_children int;
  v_sybil jsonb; v_max_roots int; v_echo_limit int;
  v_reserved_dm2 int; v_ppdm2 int; v_echo_points int; v_step3_points int; v_step3_xp_c int; v_release_xp int; v_cap_xp int;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  v_key := COALESCE(p_idempotency_key, 'step3:' || v_uid::text);
  IF EXISTS (SELECT 1 FROM public.ic_ledger WHERE user_id = v_uid AND source = 'step3_rooted' AND metadata->>'idem' = v_key) THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true);
  END IF;

  -- Reglas (BD)
  v_sybil := COALESCE(public.get_rule_json('sybil_and_entropy_rules'), '{}'::jsonb);
  v_max_roots := COALESCE((v_sybil->>'max_roots_per_ip_24h')::int, 3);
  v_echo_limit := COALESCE((v_sybil->>'weekly_instant_echo_limit')::int, 2);
  v_reserved_dm2 := GREATEST(0, COALESCE(public.get_rule_num('day1_initial_reserved_dm2'), 1)::int);
  v_ppdm2 := GREATEST(1, COALESCE(public.get_rule_num('points_per_dm2'), 100)::int);
  v_echo_points := GREATEST(0, COALESCE(public.get_rule_num('day1_sponsor_echo_points'), 25)::int);
  v_step3_points := GREATEST(0, COALESCE(public.get_rule_num('day1_step3_rooting_points'), 10)::int);
  v_step3_xp_c := GREATEST(0, COALESCE(public.get_rule_num('day1_step3_rooting_xp_c'), 20)::int);
  v_release_xp := GREATEST(0, COALESCE(public.get_rule_num('day1_genesis_quest_points'), 15)::int);
  v_cap_xp := GREATEST(0, COALESCE((COALESCE(public.get_rule_json('anastomose_rules'), '{}'::jsonb)->>'tier1_xp_c')::int, 25)::int);

  -- Nivel 1 Sybil: trash-mail + rate-limit (máx. desde reglas) salvo whitelist de evento
  IF p_email IS NOT NULL AND p_email ~* '@(mailinator|trashmail|guerrillamail|10minutemail|tempmail)\.' THEN
    RAISE EXCEPTION 'TRASH_MAIL_DOMAIN_BLOCKED';
  END IF;
  IF p_fingerprint IS NOT NULL AND btrim(p_fingerprint) <> '' THEN
    SELECT EXISTS (SELECT 1 FROM public.event_ip_whitelists w WHERE w.fingerprint = p_fingerprint AND w.expires_at > NOW())
    INTO v_whitelisted;
    IF NOT v_whitelisted THEN
      SELECT COUNT(*) INTO v_rooted_24h FROM public.sybil_rate_limits
      WHERE fingerprint = p_fingerprint AND window_start > NOW() - INTERVAL '24 hours';
      IF v_rooted_24h >= v_max_roots THEN RAISE EXCEPTION 'SYBIL_RATE_LIMIT: max % rootings per 24h per fingerprint', v_max_roots; END IF;
      INSERT INTO public.sybil_rate_limits (fingerprint, rooted_count, window_start) VALUES (p_fingerprint, 1, NOW());
    END IF;
  END IF;

  -- Fijar padrino (inmutable) resolviendo código
  IF p_sponsor_code IS NOT NULL AND btrim(p_sponsor_code) <> '' THEN
    SELECT id INTO v_sponsor FROM public.profiles
    WHERE lower(nickname) = lower(btrim(p_sponsor_code)) OR lower(referral_code) = lower(btrim(p_sponsor_code))
    LIMIT 1;
    IF v_sponsor IS NULL OR v_sponsor = v_uid THEN RAISE EXCEPTION 'SPONSOR_NOT_FOUND'; END IF;
    PERFORM set_config('app.bypass_profile_guard', 'on', true);
    UPDATE public.profiles SET referrer_id = v_sponsor WHERE id = v_uid AND referrer_id IS NULL;
    PERFORM set_config('app.bypass_profile_guard', 'off', true);
  END IF;
  IF v_sponsor IS NULL THEN SELECT referrer_id INTO v_sponsor FROM public.profiles WHERE id = v_uid; END IF;
  SELECT membership_stage INTO v_stage FROM public.profiles WHERE id = v_uid;

  -- Reserva fiduciaria del dm² del prospecto (valor desde reglas)
  INSERT INTO public.pool_counter_financing_ledger (pool, amount_points, reason, related_user_id)
  VALUES ('TOPF_B', v_reserved_dm2 * v_ppdm2, 'seedling_reserve_' || v_reserved_dm2 || 'dm2', v_uid);

  -- ===== Cascada Stop-Loss del padrino (1 dm² = points_per_dm2 P) =====
  v_mode := NULL;
  IF v_sponsor IS NOT NULL THEN
    SELECT prepaid_ld_credits, personal_ld_points_cap INTO v_prepaid, v_cap FROM public.profiles WHERE id = v_sponsor;
    IF v_prepaid > 0 THEN
      v_mode := 'prepaid';
      PERFORM set_config('app.bypass_profile_guard', 'on', true);
      UPDATE public.profiles SET prepaid_ld_credits = prepaid_ld_credits - 1 WHERE id = v_sponsor;
      PERFORM set_config('app.bypass_profile_guard', 'off', true);
    ELSIF v_cap >= v_ppdm2 THEN
      SELECT COALESCE(green_basket_points, 0) INTO v_wallet FROM public.financial_context_view WHERE user_id = v_sponsor;
      IF v_wallet >= v_ppdm2 THEN
        v_mode := 'points_cap';
        PERFORM public.internal_lifo_deduct(v_sponsor, v_ppdm2, 'sponsor_ld_points_cap', jsonb_build_object('child', v_uid));
        PERFORM set_config('app.bypass_profile_guard', 'on', true);
        UPDATE public.profiles SET personal_ld_points_cap = personal_ld_points_cap - v_ppdm2 WHERE id = v_sponsor;
        PERFORM set_config('app.bypass_profile_guard', 'off', true);
        PERFORM public.internal_award_pillar_xp(v_sponsor, 'C', v_cap_xp, 'ld_cap_spend', 'ldcap:' || v_sponsor || ':' || v_uid);
      ELSE
        v_mode := 'fifo';
      END IF;
    ELSE
      v_mode := 'fifo';
    END IF;
    IF v_mode = 'fifo' THEN
      -- Zero-Dead-End: 1 acción del lote más antiguo FIFO
      UPDATE public.sponsor_pool_queue SET shares_remaining = shares_remaining - 1
      WHERE batch_id = (SELECT batch_id FROM public.sponsor_pool_queue WHERE shares_remaining > 0 ORDER BY created_at ASC LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING batch_id INTO v_batch;
      IF NOT FOUND THEN RAISE EXCEPTION 'SPONSOR_POOL_EMPTY'; END IF;
    END IF;
    -- Eco al padrino; superados los ecos instantáneos semanales → PENDING_GERMINATION
    SELECT COUNT(*) INTO v_week_children FROM public.profiles WHERE referrer_id = v_sponsor AND created_at > NOW() - INTERVAL '7 days';
    IF v_week_children > v_echo_limit THEN
      INSERT INTO public.pending_sponsor_echoes (sponsor_id, child_id, amount, status)
      VALUES (v_sponsor, v_uid, v_echo_points, 'PENDING_GERMINATION');
    ELSE
      PERFORM public.emit_ic(v_sponsor, v_echo_points, 'sponsor_echo_day1', jsonb_build_object('child', v_uid, 'idem', v_key), v_key || ':echo', 'NETWORK_BOUNTY');
    END IF;
  END IF;

  -- Acreditación Paso 3 (valores desde reglas): puntos actor + XP C (+ liberación aparcados)
  IF v_step3_points > 0 THEN
    PERFORM public.emit_ic(v_uid, v_step3_points, 'step3_rooted', jsonb_build_object('idem', v_key, 'sponsor', v_sponsor), v_key, 'SELF_REBATE');
  END IF;
  IF v_step3_xp_c > 0 THEN
    PERFORM public.internal_award_pillar_xp(v_uid, 'C', v_step3_xp_c, 'step3_rooting', 'step3xp:' || v_uid);
  END IF;
  IF v_release_xp > 0 THEN
    PERFORM public.internal_award_pillar_xp(v_uid, 'C', v_release_xp, 'genesis_parked_release', 'genesisparked:' || v_uid);
  END IF;
  UPDATE public.profiles SET last_active_at = NOW() WHERE id = v_uid;

  RETURN jsonb_build_object('ok', true, 'user_id', v_uid, 'sponsor_id', v_sponsor, 'stage', v_stage, 'stop_loss_mode', v_mode,
    'reserved_dm2', v_reserved_dm2, 'step3_points', v_step3_points, 'step3_xp_c', v_step3_xp_c);
END $fn$;
GRANT EXECUTE ON FUNCTION public.complete_step3_rooting(text, text, text, text) TO authenticated;

-- 9.4) myzel_open_grades — grados del plan leídos de subscription_plans
CREATE OR REPLACE FUNCTION public.myzel_open_grades(p_user_id uuid)
RETURNS integer LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_plan_grades int := 1; v_max int := 1;
BEGIN
  SELECT COALESCE(sp.unlocked_myzel_grades, 1)
  INTO v_plan_grades
  FROM public.subscriptions s
  JOIN public.subscription_plans sp ON sp.display_name = s.plan_type::text AND sp.is_active = TRUE
  WHERE s.user_id = p_user_id AND s.status::text = 'active'
  ORDER BY s.start_date DESC LIMIT 1;
  v_max := GREATEST(1, COALESCE(v_plan_grades, 1));
  SELECT GREATEST(v_max, COALESCE(MAX(grade), 1)) INTO v_max
  FROM public.myzel_grade_unlocks
  WHERE user_id = p_user_id AND status = 'ACTIVE' AND expires_at > NOW();
  RETURN v_max;
END $$;

-- 9.5) internal_lifo_deduct / wallet_lifo_deduct — maduración desde reglas
CREATE OR REPLACE FUNCTION public.internal_lifo_deduct(
  p_user_id uuid, p_amount integer, p_source text DEFAULT 'lifo_digital_spend', p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_spend_id bigint; v_remaining integer := p_amount; v_lot record; v_take integer; v_maturity int;
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'AMOUNT_MUST_BE_POSITIVE'; END IF;
  v_maturity := GREATEST(1, COALESCE(public.get_rule_num('lifo_maturation_days'), 90)::int);
  PERFORM pg_advisory_xact_lock(hashtext('lifo:' || p_user_id::text));
  INSERT INTO public.ic_ledger (user_id, amount, source, metadata, tax_origin)
  VALUES (p_user_id, -p_amount, p_source, p_metadata, 'NETWORK_BOUNTY')
  RETURNING id INTO v_spend_id;
  FOR v_lot IN
    SELECT lot_id, remaining_amount FROM public.wallet_lifo_distributed_lots(p_user_id, v_maturity, v_spend_id)
    WHERE remaining_amount > 0 ORDER BY created_at DESC, lot_id DESC
  LOOP
    EXIT WHEN v_remaining <= 0;
    v_take := LEAST(v_remaining, v_lot.remaining_amount);
    INSERT INTO public.ic_ledger_lifo_allocations (spend_ledger_id, source_ledger_id)
    VALUES (v_spend_id, v_lot.lot_id);
    v_remaining := v_remaining - v_take;
  END LOOP;
  IF v_remaining > 0 THEN RAISE EXCEPTION 'INSUFFICIENT_UNRIPE_POINTS'; END IF;
  RETURN jsonb_build_object('ok', true, 'spend_ledger_id', v_spend_id, 'amount', p_amount);
END $$;
REVOKE EXECUTE ON FUNCTION public.internal_lifo_deduct(uuid, integer, text, jsonb) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_lifo_deduct(uuid, integer, text, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.wallet_lifo_deduct(
  p_user_id uuid, p_amount integer, p_source text DEFAULT 'lifo_digital_spend',
  p_metadata jsonb DEFAULT '{}'::jsonb, p_maturity_days integer DEFAULT 90
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_maturity int;
BEGIN
  IF p_user_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'FORBIDDEN: can only deduct own wallet'; END IF;
  v_maturity := GREATEST(1, COALESCE(public.get_rule_num('lifo_maturation_days'), 90)::int);
  IF p_maturity_days <> v_maturity THEN RAISE EXCEPTION 'ONLY_RULE_MATURITY_SUPPORTED: % days', v_maturity; END IF;
  RETURN public.internal_lifo_deduct(p_user_id, p_amount, p_source, p_metadata);
END $$;
GRANT EXECUTE ON FUNCTION public.wallet_lifo_deduct(uuid, integer, text, jsonb, integer) TO authenticated, service_role;

-- 9.6) myzel_distribute_activity — splits actor/4 grados desde myzel_activity_splits
--      y grados abiertos de cada par desde subscription_plans
CREATE OR REPLACE FUNCTION public.myzel_distribute_activity(
    p_user_id UUID,
    p_budget INTEGER,
    p_source TEXT DEFAULT 'myzel_activity',
    p_metadata JSONB DEFAULT '{}'::jsonb,
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $dispersion$
DECLARE
    v_uid UUID := auth.uid();
    v_source TEXT := COALESCE(NULLIF(btrim(p_source), ''), 'myzel_activity');
    v_idem TEXT := NULLIF(btrim(COALESCE(p_idempotency_key, '')), '');
    v_idem_id UUID;
    v_actor_ledger_id BIGINT;
    v_new_balance INTEGER;

    v_actor_share INTEGER;
    v_splits JSONB;
    v_frac NUMERIC[];
    v_pool INTEGER[];
    v_rem NUMERIC[];
    v_residual INTEGER;
    v_best INTEGER;
    v_k INTEGER;
    v_i INTEGER;

    v_zero_1 INTEGER := 0; v_zero_2 INTEGER := 0; v_zero_3 INTEGER := 0; v_zero_4 INTEGER := 0;
    v_zero_total INTEGER := 0;
    v_credited_total INTEGER := 0;

    v_deg INTEGER;
    v_count INTEGER;
    v_base INTEGER;
    v_rem_alloc INTEGER;
    v_alloc INTEGER;
    v_open_grade INTEGER;
    v_peer RECORD;

    v_credits JSONB := '[]'::jsonb;
BEGIN
    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'USER_ID_REQUIRED';
    END IF;

    IF p_user_id IS DISTINCT FROM v_uid
       AND COALESCE(auth.role(), '') <> 'service_role'
       AND NOT public.is_admin_safe() THEN
        RAISE EXCEPTION 'FRAUD_BLOCKED: cannot distribute activity points for another user';
    END IF;

    IF p_budget IS NULL OR p_budget <= 0 THEN
        RAISE EXCEPTION 'INVALID_BUDGET: p_budget must be a positive integer';
    END IF;

    IF char_length(v_source) > 64 THEN
        RAISE EXCEPTION 'INVALID_SOURCE: p_source exceeds 64 characters';
    END IF;

    IF v_idem IS NOT NULL AND char_length(v_idem) > 128 THEN
        RAISE EXCEPTION 'INVALID_IDEMPOTENCY_KEY: exceeds 128 characters';
    END IF;

    -- Serializa emisiones por actor (anti doble abono concurrente).
    PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 72614));

    -- Idempotencia (misma tabla que emit_ic, namespace por actor).
    IF v_idem IS NOT NULL THEN
        INSERT INTO public.ic_emission_idempotency (user_id, idempotency_key)
        VALUES (p_user_id, v_idem)
        ON CONFLICT (user_id, idempotency_key) DO NOTHING
        RETURNING id INTO v_idem_id;

        IF v_idem_id IS NULL THEN
            RETURN jsonb_build_object('status', 'duplicate', 'idempotency_key', v_idem);
        END IF;
    END IF;

    -- Materializar la vecindad 4 grados una sola vez (transaccional).
    CREATE TEMP TABLE IF NOT EXISTS _myzel_reach (
        peer_id UUID PRIMARY KEY,
        depth INTEGER NOT NULL,
        via TEXT NOT NULL
    ) ON COMMIT DROP;
    DELETE FROM _myzel_reach;

    INSERT INTO _myzel_reach (peer_id, depth, via)
    WITH RECURSIVE edges AS (
        SELECT p.referrer_id AS a, p.id AS b, 'referral'::TEXT AS via
        FROM public.profiles p
        WHERE p.referrer_id IS NOT NULL
        UNION
        SELECT al.user_a_id, al.user_b_id, 'anastomosis'::TEXT
        FROM public.anastomosis_log al
        WHERE al.status = 'COMPLETED'
    ),
    norm AS (
        SELECT e.a AS src, e.b AS dst, e.via FROM edges e
        UNION ALL
        SELECT e.b AS src, e.a AS dst, e.via FROM edges e
    ),
    reach(peer_id, depth, via, path) AS (
        SELECT n.dst, 1, n.via, ARRAY[p_user_id, n.dst]
        FROM norm n
        WHERE n.src = p_user_id
        UNION ALL
        SELECT n.dst, r.depth + 1, n.via, r.path || n.dst
        FROM reach r
        JOIN norm n ON n.src = r.peer_id
        WHERE r.depth < 4
          AND NOT (n.dst = ANY(r.path))
    )
    SELECT DISTINCT ON (peer_id) peer_id, depth, via
    FROM reach
    ORDER BY peer_id, depth ASC;

    -- Budget desde myzel_activity_splits: actor + g1..g4 (fracciones del total)
    v_splits := COALESCE(public.get_rule_json('myzel_activity_splits'),
                         '{"actor":0.50,"g1":0.25,"g2":0.125,"g3":0.0625,"g4":0.0625}'::jsonb);
    v_actor_share := ROUND(p_budget * COALESCE((v_splits->>'actor')::numeric, 0.50))::INTEGER;
    v_frac := ARRAY[
        COALESCE((v_splits->>'g1')::numeric, 0.25),
        COALESCE((v_splits->>'g2')::numeric, 0.125),
        COALESCE((v_splits->>'g3')::numeric, 0.0625),
        COALESCE((v_splits->>'g4')::numeric, 0.0625)
    ];
    FOR v_i IN 1..4 LOOP
        v_pool[v_i] := FLOOR(p_budget * v_frac[v_i]);
        v_rem[v_i] := p_budget * v_frac[v_i] - v_pool[v_i];
    END LOOP;
    v_residual := p_budget - v_actor_share - (v_pool[1] + v_pool[2] + v_pool[3] + v_pool[4]);
    -- Resto mayor (desempate: grado menor primero), igual que splitIntegerShares() en JS
    FOR v_k IN 1..GREATEST(v_residual, 0) LOOP
        v_best := 1;
        FOR v_i IN 2..4 LOOP
            IF v_rem[v_i] > v_rem[v_best] THEN v_best := v_i; END IF;
        END LOOP;
        v_pool[v_best] := v_pool[v_best] + 1;
        v_rem[v_best] := v_rem[v_best] - 1;
    END LOOP;

    -- Abono al actor (SELF_REBATE).
    INSERT INTO public.ic_ledger (user_id, amount, source, metadata, tax_origin, created_at)
    VALUES (
        p_user_id,
        v_actor_share,
        v_source,
        COALESCE(p_metadata, '{}'::jsonb)
            || jsonb_build_object('role', 'actor', 'actor_id', p_user_id, 'budget', p_budget)
            || CASE WHEN v_idem IS NOT NULL THEN jsonb_build_object('idempotency_key', v_idem) ELSE '{}'::jsonb END,
        'SELF_REBATE',
        NOW()
    )
    RETURNING id INTO v_actor_ledger_id;

    INSERT INTO public.impact_credits (user_id, balance, updated_at)
    VALUES (p_user_id, v_actor_share, NOW())
    ON CONFLICT (user_id)
    DO UPDATE SET balance = impact_credits.balance + EXCLUDED.balance, updated_at = NOW()
    RETURNING balance INTO v_new_balance;

    v_credited_total := v_actor_share;
    v_credits := v_credits || jsonb_build_object('user_id', p_user_id, 'degree', 'actor', 'amount', v_actor_share);

    -- Abono a la red, grado a grado.
    FOR v_deg IN 1..4 LOOP
        CONTINUE WHEN v_pool[v_deg] <= 0;

        SELECT COUNT(*) INTO v_count FROM _myzel_reach WHERE depth = v_deg;

        IF v_count = 0 THEN
            IF v_deg = 1 THEN v_zero_1 := v_zero_1 + v_pool[v_deg];
            ELSIF v_deg = 2 THEN v_zero_2 := v_zero_2 + v_pool[v_deg];
            ELSIF v_deg = 3 THEN v_zero_3 := v_zero_3 + v_pool[v_deg];
            ELSE v_zero_4 := v_zero_4 + v_pool[v_deg]; END IF;
            v_zero_total := v_zero_total + v_pool[v_deg];
            CONTINUE;
        END IF;

        v_base := v_pool[v_deg] / v_count;
        v_rem_alloc := v_pool[v_deg] % v_count;

        FOR v_peer IN SELECT peer_id FROM _myzel_reach WHERE depth = v_deg ORDER BY peer_id ASC LOOP
            v_alloc := v_base + CASE WHEN v_rem_alloc > 0 THEN 1 ELSE 0 END;
            IF v_rem_alloc > 0 THEN v_rem_alloc := v_rem_alloc - 1; END IF;

            -- Grado 1 siempre abierto; grados 2-4 según subscription_plans del par
            IF v_deg = 1 THEN
                v_open_grade := 1;
            ELSE
                SELECT COALESCE(sp.unlocked_myzel_grades, 1) INTO v_open_grade
                FROM public.subscriptions s
                LEFT JOIN public.subscription_plans sp ON sp.display_name = s.plan_type::text AND sp.is_active = TRUE
                WHERE s.user_id = v_peer.peer_id
                  AND s.status::text = 'active'
                  AND (s.end_date IS NULL OR s.end_date > NOW())
                ORDER BY s.start_date DESC NULLS LAST
                LIMIT 1;
                v_open_grade := GREATEST(1, COALESCE(v_open_grade, 1));
            END IF;

            IF v_open_grade >= v_deg THEN
                INSERT INTO public.ic_ledger (user_id, amount, source, metadata, tax_origin, created_at)
                VALUES (
                    v_peer.peer_id,
                    v_alloc,
                    v_source,
                    COALESCE(p_metadata, '{}'::jsonb)
                        || jsonb_build_object('role', 'network', 'actor_id', p_user_id, 'degree', v_deg, 'budget', p_budget)
                        || CASE WHEN v_idem IS NOT NULL THEN jsonb_build_object('idempotency_key', v_idem) ELSE '{}'::jsonb END,
                    'NETWORK_BOUNTY',
                    NOW()
                );

                INSERT INTO public.impact_credits (user_id, balance, updated_at)
                VALUES (v_peer.peer_id, v_alloc, NOW())
                ON CONFLICT (user_id)
                DO UPDATE SET balance = impact_credits.balance + EXCLUDED.balance, updated_at = NOW();

                v_credited_total := v_credited_total + v_alloc;
                v_credits := v_credits || jsonb_build_object('user_id', v_peer.peer_id, 'degree', v_deg, 'amount', v_alloc);
            ELSE
                IF v_deg = 2 THEN v_zero_2 := v_zero_2 + v_alloc;
                ELSIF v_deg = 3 THEN v_zero_3 := v_zero_3 + v_alloc;
                ELSE v_zero_4 := v_zero_4 + v_alloc; END IF;
                v_zero_total := v_zero_total + v_alloc;
            END IF;
        END LOOP;
    END LOOP;

    -- Enlazar el asiento de idempotencia con el ledger del actor.
    IF v_idem_id IS NOT NULL THEN
        UPDATE public.ic_emission_idempotency
        SET ledger_id = v_actor_ledger_id
        WHERE id = v_idem_id;
    END IF;

    RETURN jsonb_build_object(
        'status', 'ok',
        'budget', p_budget,
        'actor_share', v_actor_share,
        'network_budget', p_budget - v_actor_share,
        'degree_pools', jsonb_build_object('1', v_pool[1], '2', v_pool[2], '3', v_pool[3], '4', v_pool[4]),
        'credits', v_credits,
        'credited_total', v_credited_total,
        'zero_waste', jsonb_build_object('1', v_zero_1, '2', v_zero_2, '3', v_zero_3, '4', v_zero_4, 'total', v_zero_total),
        'idempotency_key', v_idem,
        'actor_balance', v_new_balance,
        'actor_ledger_id', v_actor_ledger_id
    );
END;
$dispersion$;

ALTER FUNCTION public.myzel_distribute_activity(uuid, integer, text, jsonb, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.myzel_distribute_activity(uuid, integer, text, jsonb, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.myzel_distribute_activity(uuid, integer, text, jsonb, text) TO service_role;

-- 9.7) myzel_distribute_cashflow — 90/10, splits de red, P/€ y XP desde reglas
CREATE OR REPLACE FUNCTION public.myzel_distribute_cashflow(
  p_payer_id uuid, p_amount_eur_net numeric, p_source text DEFAULT 'subscription', p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_total int; v_pool int; v_net int; v_open int; g record; v_deg int; v_share int; v_bright numeric;
  v_knocked int := 0; v_disbursed int := 0;
  v_points_per_eur numeric; v_pool_pct numeric; v_splits jsonb; v_xp int;
BEGIN
  IF p_amount_eur_net <= 0 THEN RAISE EXCEPTION 'AMOUNT_MUST_BE_POSITIVE'; END IF;
  -- 1 € = 1 m² = dm2_per_m2 × points_per_dm2 P (reglas)
  v_points_per_eur := COALESCE(public.get_rule_num('points_per_dm2'), 100) * COALESCE(public.get_rule_num('dm2_per_m2'), 100);
  v_pool_pct := COALESCE(public.get_rule_num('myzel_cashflow_pool_pct'), 90);
  v_splits := COALESCE(public.get_rule_json('myzel_cashflow_splits'), '{"g1":0.50,"g2":0.25,"g3":0.125,"g4":0.125}'::jsonb);
  v_xp := GREATEST(0, COALESCE(public.get_rule_num('myzel_cashflow_xp_per_pillar'), 50)::int);

  v_total := ROUND(p_amount_eur_net * v_points_per_eur)::int;
  v_pool := ROUND(v_total * v_pool_pct / 100)::int;
  v_net  := v_total - v_pool;                       -- resto a la red 4 grados
  v_open := public.myzel_open_grades(p_payer_id);
  INSERT INTO public.pool_counter_financing_ledger (pool, amount_points, reason, related_user_id)
  VALUES ('TOPF_B', v_pool, 'cashflow_' || ROUND(v_pool_pct)::int || 'pct:' || p_source, p_payer_id);
  FOR v_deg IN 1..4 LOOP
    v_share := ROUND(v_net * COALESCE((v_splits->>('g' || v_deg))::numeric, CASE v_deg WHEN 1 THEN 0.50 WHEN 2 THEN 0.25 ELSE 0.125 END))::int;
    IF v_share <= 0 THEN CONTINUE; END IF;
    IF v_deg > v_open THEN
      -- Zero-Waste: vuelve 100% a Topf B y deja "llamada a la puerta" (knocking)
      INSERT INTO public.pool_counter_financing_ledger (pool, amount_points, reason, related_user_id)
      VALUES ('TOPF_B', v_share, 'zero_waste_grade_locked:g' || v_deg, p_payer_id);
      FOR g IN SELECT peer_id FROM public.myzel_grade_peers(p_payer_id, v_deg) WHERE degree = v_deg LOOP
        INSERT INTO public.myzel_knocking_impulses (from_user_id, to_user_id, grade, amount)
        VALUES (p_payer_id, g.peer_id, v_deg, v_share);
      END LOOP;
      v_knocked := v_knocked + v_share;
      CONTINUE;
    END IF;
    FOR g IN SELECT peer_id FROM public.myzel_grade_peers(p_payer_id, v_deg) WHERE degree = v_deg LOOP
      SELECT COALESCE(luminosity,1) INTO v_bright FROM public.node_brightness WHERE node_id = g.peer_id::text;
      PERFORM public.emit_ic(g.peer_id, ROUND(v_share * v_bright)::int, 'network_bounty',
                             jsonb_build_object('from', p_payer_id, 'grade', v_deg, 'source', p_source) || p_metadata,
                             'cashflow:' || p_payer_id || ':' || g.peer_id || ':' || v_deg || ':' || p_source, 'NETWORK_BOUNTY');
      v_disbursed := v_disbursed + ROUND(v_share * v_bright)::int;
    END LOOP;
  END LOOP;
  IF v_xp > 0 THEN
    PERFORM public.internal_award_pillar_xp(p_payer_id, 'A', v_xp, 'cashflow', 'cf-xp-a:' || p_payer_id || ':' || p_source);
    PERFORM public.internal_award_pillar_xp(p_payer_id, 'D', v_xp, 'cashflow', 'cf-xp-d:' || p_payer_id || ':' || p_source);
    PERFORM public.internal_award_pillar_xp(p_payer_id, 'C', v_xp, 'cashflow', 'cf-xp-c:' || p_payer_id || ':' || p_source);
  END IF;
  RETURN jsonb_build_object('ok', true, 'total_points', v_total, 'topf_b', v_pool, 'disbursed', v_disbursed, 'zero_waste', v_knocked);
END $$;
REVOKE EXECUTE ON FUNCTION public.myzel_distribute_cashflow(uuid, numeric, text, jsonb) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.myzel_distribute_cashflow(uuid, numeric, text, jsonb) TO service_role;

-- 9.8) Anastomose — ventana TOTP, nivel C, cooldown y escala 3+27 desde anastomose_rules
CREATE OR REPLACE FUNCTION public.initiate_anastomosis(p_partner_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_a uuid; v_b uuid; v_mine int; v_theirs int; v_chal jsonb;
  v_rules jsonb; v_min_lvl int; v_window int;
BEGIN
  IF v_uid IS NULL OR p_partner_id IS NULL OR p_partner_id = v_uid THEN RAISE EXCEPTION 'INVALID_PARTNER'; END IF;
  v_rules := COALESCE(public.get_rule_json('anastomose_rules'), '{}'::jsonb);
  v_min_lvl := COALESCE((v_rules->>'min_lvl_c')::int, 4);
  v_window := COALESCE((v_rules->>'totp_window_sec')::int, 60);
  v_mine := public.myzel_pillar_level(v_uid, 'C'); v_theirs := public.myzel_pillar_level(p_partner_id, 'C');
  IF v_mine < v_min_lvl OR v_theirs < v_min_lvl THEN RAISE EXCEPTION 'NEED_LEVEL_C_%: ambos socios requieren el nivel % en Community', v_min_lvl, v_min_lvl; END IF;
  v_a := LEAST(v_uid, p_partner_id); v_b := GREATEST(v_uid, p_partner_id);
  v_chal := public.internal_anastomosis_challenge(v_uid, v_a::text || ':' || v_b::text);
  INSERT INTO public.anastomosis_log (user_a_id, user_b_id, initiated_by_user_id, status, scan_initiated_at,
                                      challenge_question, challenge_options, challenge_answer_hash)
  VALUES (v_a, v_b, v_uid, 'PENDING_CONFIRMATION', NOW(),
          v_chal ->> 'question', v_chal -> 'options', v_chal ->> 'answer_hash')
  ON CONFLICT (user_a_id, user_b_id) DO UPDATE SET
    status = 'PENDING_CONFIRMATION', scan_initiated_at = NOW(), initiated_by_user_id = v_uid,
    challenge_question = EXCLUDED.challenge_question, challenge_options = EXCLUDED.challenge_options,
    challenge_answer_hash = EXCLUDED.challenge_answer_hash;
  RETURN jsonb_build_object('ok', true, 'pair', jsonb_build_object('a', v_a, 'b', v_b), 'window_s', v_window, 'challenge_armed', true);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.initiate_anastomosis(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.initiate_anastomosis(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_anastomosis_challenge(p_partner_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_a uuid; v_b uuid; v_pair record; v_elapsed numeric; v_window int;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  v_window := COALESCE((COALESCE(public.get_rule_json('anastomose_rules'), '{}'::jsonb)->>'totp_window_sec')::int, 60);
  v_a := LEAST(v_uid, p_partner_id); v_b := GREATEST(v_uid, p_partner_id);
  SELECT * INTO v_pair FROM public.anastomosis_log WHERE user_a_id = v_a AND user_b_id = v_b;
  IF NOT FOUND OR v_pair.status <> 'PENDING_CONFIRMATION' THEN RAISE EXCEPTION 'NO_PENDING_PAIR'; END IF;
  v_elapsed := EXTRACT(EPOCH FROM (NOW() - v_pair.scan_initiated_at));
  IF v_elapsed <= v_window THEN
    RETURN jsonb_build_object('ok', true, 'challenge_required', false, 'window_s', v_window, 'elapsed_s', ROUND(v_elapsed)::int);
  END IF;
  RETURN jsonb_build_object(
    'ok', true, 'challenge_required', true, 'window_s', v_window, 'elapsed_s', ROUND(v_elapsed)::int,
    'question', v_pair.challenge_question, 'options', v_pair.challenge_options
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.get_anastomosis_challenge(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_anastomosis_challenge(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.confirm_anastomosis(p_partner_id uuid, p_answer text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_a uuid; v_b uuid; v_pair record; v_elapsed numeric; v_month_count int;
  v_actor_pts int; v_net_pts int; v_xp int; v_cooldown_active boolean := false;
  v_rules jsonb; v_window int; v_cooldown_days int; v_t1_count int; v_t1_pts int; v_t1_xp int;
  v_t2_max int; v_t2_pts int; v_t2_xp int; v_t3_xp int;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  v_rules := COALESCE(public.get_rule_json('anastomose_rules'), '{}'::jsonb);
  v_window := COALESCE((v_rules->>'totp_window_sec')::int, 60);
  v_cooldown_days := COALESCE((v_rules->>'pair_cooldown_days')::int, 30);
  v_t1_count := COALESCE((v_rules->>'tier1_count')::int, 3);
  v_t1_pts := COALESCE((v_rules->>'tier1_points')::int, 10);
  v_t1_xp := COALESCE((v_rules->>'tier1_xp_c')::int, 25);
  v_t2_max := COALESCE((v_rules->>'tier2_max')::int, 30);
  v_t2_pts := COALESCE((v_rules->>'tier2_points')::int, 2);
  v_t2_xp := COALESCE((v_rules->>'tier2_xp_c')::int, 10);
  v_t3_xp := COALESCE((v_rules->>'tier3_xp_c')::int, 5);

  v_a := LEAST(v_uid, p_partner_id); v_b := GREATEST(v_uid, p_partner_id);
  SELECT * INTO v_pair FROM public.anastomosis_log WHERE user_a_id = v_a AND user_b_id = v_b;
  IF NOT FOUND OR v_pair.status <> 'PENDING_CONFIRMATION' THEN RAISE EXCEPTION 'NO_PENDING_PAIR'; END IF;
  v_elapsed := EXTRACT(EPOCH FROM (NOW() - v_pair.scan_initiated_at));
  IF v_elapsed > v_window AND (p_answer IS NULL OR encode(digest(lower(btrim(p_answer)), 'sha256'), 'hex') <> COALESCE(v_pair.challenge_answer_hash, '')) THEN
    RAISE EXCEPTION 'CHALLENGE_REQUIRED_OR_WRONG';
  END IF;
  IF v_pair.last_handshake_at IS NOT NULL AND v_pair.last_handshake_at > NOW() - (v_cooldown_days || ' days')::interval THEN
    v_cooldown_active := true;
  END IF;
  SELECT COUNT(*) INTO v_month_count FROM public.anastomosis_log
  WHERE (user_a_id = v_uid OR user_b_id = v_uid) AND date_trunc('month', last_handshake_at) = date_trunc('month', NOW());
  IF v_month_count < v_t1_count THEN v_actor_pts := v_t1_pts; v_net_pts := v_t1_pts; v_xp := v_t1_xp;
  ELSIF v_month_count < v_t2_max THEN v_actor_pts := v_t2_pts; v_net_pts := v_t2_pts; v_xp := v_t2_xp;
  ELSE v_actor_pts := 0; v_net_pts := 0; v_xp := v_t3_xp; END IF;

  UPDATE public.anastomosis_log SET status = 'COMPLETED', last_handshake_at = NOW(),
    handshake_count_total = handshake_count_total + 1 WHERE user_a_id = v_a AND user_b_id = v_b;

  IF v_actor_pts > 0 AND NOT v_cooldown_active THEN
    PERFORM public.emit_ic(v_uid, v_actor_pts, 'anastomosis', jsonb_build_object('partner', p_partner_id), 'ana:' || v_a || ':' || v_b || ':' || NOW()::date, 'SELF_REBATE');
    PERFORM public.emit_ic(p_partner_id, v_net_pts, 'anastomosis', jsonb_build_object('partner', v_uid), 'ana-net:' || v_a || ':' || v_b || ':' || NOW()::date, 'NETWORK_BOUNTY');
  END IF;
  IF v_xp > 0 THEN
    PERFORM public.internal_award_pillar_xp(v_uid, 'C', v_xp, 'anastomosis', 'anaxp:' || v_uid || ':' || v_a || ':' || v_b || ':' || NOW()::date);
  END IF;
  INSERT INTO public.node_brightness (node_id, luminosity) VALUES (v_uid::text, 1.0), (p_partner_id::text, 1.0)
  ON CONFLICT (node_id) DO UPDATE SET luminosity = 1.0, updated_at = NOW();
  UPDATE public.profiles SET last_active_at = NOW() WHERE id IN (v_uid, p_partner_id);
  RETURN jsonb_build_object('ok', true, 'completed', true, 'actor_points', v_actor_pts, 'network_points', v_net_pts, 'xp_c', v_xp, 'cooldown_active', v_cooldown_active, 'elapsed_s', ROUND(v_elapsed)::int);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.confirm_anastomosis(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_anastomosis(uuid, text) TO authenticated, service_role;

-- 9.9) unlock_myzel_grade_lifo — precios/niveles/días/multiplicadores desde grade_unlock_prices
CREATE OR REPLACE FUNCTION public.unlock_myzel_grade_lifo(p_grade int, p_idempotency_key text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_level int; v_cost int; v_has_sub boolean; v_key text;
  v_prices jsonb; v_g jsonb; v_lvl int; v_base int; v_sub int; v_days int;
  v_gmult numeric; v_hmult numeric;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  IF p_grade NOT IN (2,3,4) THEN RAISE EXCEPTION 'GRADE_MUST_BE_2_3_4'; END IF;
  v_prices := COALESCE(public.get_rule_json('grade_unlock_prices'), '{}'::jsonb);
  v_g := COALESCE(v_prices -> ('g' || p_grade), '{}'::jsonb);
  v_lvl := COALESCE((v_g->>'lvl')::int, CASE p_grade WHEN 2 THEN 3 WHEN 3 THEN 5 ELSE 7 END);
  v_base := COALESCE((v_g->>'base')::int, CASE p_grade WHEN 2 THEN 125 WHEN 3 THEN 190 ELSE 250 END);
  v_sub := COALESCE((v_g->>'sub')::int, CASE p_grade WHEN 2 THEN 100 WHEN 3 THEN 150 ELSE 200 END);
  v_days := COALESCE((v_prices->>'days')::int, 30);
  v_gmult := COALESCE((v_prices->>'min_guarantee_mult')::numeric, 1.5);
  v_hmult := COALESCE((v_prices->>'hard_cap_mult')::numeric, 5.0);

  v_level := public.myzel_pillar_level(v_uid, 'C');
  IF v_level < v_lvl OR (p_grade >= 3 AND public.myzel_open_grades(v_uid) < p_grade - 1) THEN
    RAISE EXCEPTION 'LEVEL_REQUIREMENT_NOT_MET';
  END IF;
  IF EXISTS (SELECT 1 FROM public.myzel_grade_unlocks WHERE user_id = v_uid AND grade = p_grade AND status = 'ACTIVE' AND expires_at > NOW()) THEN
    RETURN jsonb_build_object('ok', true, 'already_active', true);
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.subscriptions WHERE user_id = v_uid AND status::text = 'active') INTO v_has_sub;
  v_cost := CASE WHEN v_has_sub THEN v_sub ELSE v_base END;
  v_key := COALESCE(p_idempotency_key, 'unlock-g' || p_grade || ':' || v_uid);
  PERFORM public.internal_lifo_deduct(v_uid, v_cost, 'myzel_grade_unlock', jsonb_build_object('grade', p_grade, 'idem', v_key));
  INSERT INTO public.pool_counter_financing_ledger (pool, amount_points, reason, related_user_id)
  VALUES ('TOPF_B', v_cost, 'grade_unlock_recycle:g' || p_grade, v_uid);
  INSERT INTO public.myzel_grade_unlocks (user_id, grade, points_spent, min_guarantee_target, hard_cap_target, expires_at)
  VALUES (v_uid, p_grade, v_cost, ROUND(v_cost * v_gmult)::int, ROUND(v_cost * v_hmult)::int, NOW() + (v_days || ' days')::interval);
  RETURN jsonb_build_object('ok', true, 'grade', p_grade, 'points_spent', v_cost, 'expires_at', NOW() + (v_days || ' days')::interval,
    'min_guarantee_target', ROUND(v_cost * v_gmult)::int, 'hard_cap_target', ROUND(v_cost * v_hmult)::int);
END $fn$;
GRANT EXECUTE ON FUNCTION public.unlock_myzel_grade_lifo(int, text) TO authenticated;

-- 9.10) harvest_mature_dm2 — 100 P/dm², Corredor Pionero y escudo 255 € desde reglas
CREATE OR REPLACE FUNCTION public.harvest_mature_dm2(p_shares_count integer, p_accept_15b_geng boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_stage text; v_harvested int; v_cost int; v_pioneer_ok boolean;
  v_mature int; v_year_eur numeric; v_quarter text; v_spend_id bigint;
  v_ppdm2 int; v_dm2_per_m2 int; v_pioneer_limit int; v_year_cap numeric; v_maturity int;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  IF p_shares_count <= 0 THEN RAISE EXCEPTION 'COUNT_MUST_BE_POSITIVE'; END IF;
  IF NOT p_accept_15b_geng THEN RAISE EXCEPTION 'ACCEPT_15B_GENG_REQUIRED'; END IF;
  v_ppdm2 := GREATEST(1, COALESCE(public.get_rule_num('points_per_dm2'), 100)::int);
  v_dm2_per_m2 := GREATEST(1, COALESCE(public.get_rule_num('dm2_per_m2'), 100)::int);
  v_pioneer_limit := COALESCE(public.get_rule_num('pioneer_corridor_dm2_limit'), 100)::int;
  v_year_cap := COALESCE(public.get_rule_num('yearly_network_bounty_eur_cap'), 255);
  v_maturity := GREATEST(1, COALESCE(public.get_rule_num('lifo_maturation_days'), 90)::int);

  SELECT membership_stage, pioneer_harvested_dm2 INTO v_stage, v_harvested FROM public.profiles WHERE id = v_uid;
  IF v_stage <> 'VERIFIED_MEMBER_15GENG' THEN RAISE EXCEPTION 'VERIFIED_MEMBER_15GENG_REQUIRED'; END IF;
  v_cost := p_shares_count * v_ppdm2; -- points_per_dm2 P = 1 dm² (regla)
  v_pioneer_ok := v_harvested < v_pioneer_limit; -- Corredor Pionero: sin espera
  -- Tope fiscal anual: escudo EUR (regla); 1 dm² = 1/dm2_per_m2 €
  SELECT COALESCE(SUM(shares_converted),0) / v_dm2_per_m2 INTO v_year_eur FROM public.share_conversions
  WHERE user_id = v_uid AND created_at >= date_trunc('year', NOW());
  IF COALESCE(v_year_eur,0) + p_shares_count / v_dm2_per_m2 > v_year_cap THEN RAISE EXCEPTION 'TAX_SHIELD_255EUR_YEAR_CAP_REACHED'; END IF;

  IF v_pioneer_ok THEN
    -- Corredor Pionero: cualquier punto (incluye inmaduros) vía LIFO
    PERFORM public.internal_lifo_deduct(v_uid, v_cost, 'harvest_pioneer_dm2', jsonb_build_object('dm2', p_shares_count));
  ELSE
    -- Fuera del corredor: solo lotes maduros (>= lifo_maturation_days), FIFO de maduración
    SELECT COALESCE(SUM(remaining_amount),0) INTO v_mature FROM public.wallet_lifo_lots(v_uid, v_maturity) WHERE is_mature;
    IF v_mature < v_cost THEN RAISE EXCEPTION 'INSUFFICIENT_MATURE_POINTS: need %P maduros (>=%d días), have %P', v_cost, v_maturity, v_mature; END IF;
    INSERT INTO public.ic_ledger (user_id, amount, source, metadata, tax_origin)
    VALUES (v_uid, -v_cost, 'harvest_mature_dm2', jsonb_build_object('dm2', p_shares_count, 'mature_only', true), 'SELF_REBATE')
    RETURNING id INTO v_spend_id;
  END IF;

  v_quarter := to_char(NOW(), 'YYYY-"Q"Q');
  INSERT INTO public.share_conversions (user_id, shares_converted, mature_points_spent) VALUES (v_uid, p_shares_count, v_cost);
  INSERT INTO public.quarterly_share_claims (user_id, dm2_claimed, skr04_account, status, quarter)
  VALUES (v_uid, p_shares_count, '3510', 'RESERVED_QUARTERLY', v_quarter);
  PERFORM set_config('app.bypass_profile_guard', 'on', true);
  UPDATE public.profiles SET pioneer_harvested_dm2 = pioneer_harvested_dm2 + p_shares_count, last_active_at = NOW() WHERE id = v_uid;
  PERFORM set_config('app.bypass_profile_guard', 'off', true);
  RETURN jsonb_build_object('ok', true, 'dm2_claimed', p_shares_count, 'points_spent', v_cost, 'pioneer', v_pioneer_ok, 'quarter', v_quarter, 'skr04', '3510 RESERVED_QUARTERLY');
END $fn$;
GRANT EXECUTE ON FUNCTION public.harvest_mature_dm2(integer, boolean) TO authenticated, service_role;

-- 9.11) cancel_subscription_with_brake — % de conservación desde subscription_cancel_unripe_keep_pct
CREATE OR REPLACE FUNCTION public.cancel_subscription_with_brake(p_subscription_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_sub record; v_unripe int; v_recycled int; v_keep_pct numeric;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  v_keep_pct := LEAST(100, GREATEST(0, COALESCE(public.get_rule_num('subscription_cancel_unripe_keep_pct'), 50)));
  SELECT * INTO v_sub FROM public.subscriptions WHERE user_id = v_uid AND status::text = 'active'
    AND (p_subscription_id IS NULL OR id = p_subscription_id) ORDER BY start_date DESC LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'NO_ACTIVE_SUBSCRIPTION'; END IF;
  UPDATE public.subscriptions SET status = 'cancelled', end_date = NOW() WHERE id = v_sub.id;
  SELECT COALESCE(green_basket_points, 0) INTO v_unripe FROM public.financial_context_view WHERE user_id = v_uid;
  v_recycled := FLOOR(v_unripe * (100 - v_keep_pct) / 100)::int;
  IF v_recycled > 0 THEN
    PERFORM public.internal_lifo_deduct(v_uid, v_recycled, 'kuendigungsbremse_recycle', jsonb_build_object('sub', v_sub.id, 'keep_pct', v_keep_pct));
    INSERT INTO public.pool_counter_financing_ledger (pool, amount_points, reason, related_user_id)
    VALUES ('TOPF_B', v_recycled, 'kuendigungsbremse_recycle', v_uid);
  END IF;
  -- Conserva 100% dm², 100% maduros, 100% XP, keep_pct % de inmaduros
  RETURN jsonb_build_object('ok', true, 'subscription_id', v_sub.id, 'keep_pct', v_keep_pct,
    'unripe_kept', v_unripe - v_recycled, 'unripe_recycled_to_topf_b', v_recycled);
END $fn$;
GRANT EXECUTE ON FUNCTION public.cancel_subscription_with_brake(uuid) TO authenticated;

-- 9.12) buy_serendipity_ticket — boleto, Boden-First y cap mensual desde sybil_and_entropy_rules
CREATE OR REPLACE FUNCTION public.buy_serendipity_ticket(p_idempotency_key text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_dm2 int; v_stage text; v_month_count int; v_pioneer boolean; v_key text;
  v_sybil jsonb; v_price int; v_min_dm2 int; v_cap int; v_pioneer_limit int;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  v_sybil := COALESCE(public.get_rule_json('sybil_and_entropy_rules'), '{}'::jsonb);
  v_price := GREATEST(1, COALESCE((v_sybil->>'serendipity_ticket_points')::int, 50));
  v_min_dm2 := COALESCE((v_sybil->>'serendipity_min_dm2')::int, 2);
  v_cap := COALESCE((v_sybil->>'serendipity_pioneer_monthly_cap')::int, 2);
  v_pioneer_limit := COALESCE(public.get_rule_num('pioneer_corridor_dm2_limit'), 100)::int;

  SELECT membership_stage INTO v_stage FROM public.profiles WHERE id = v_uid;
  IF v_stage <> 'VERIFIED_MEMBER_15GENG' THEN RAISE EXCEPTION 'VERIFIED_MEMBER_15GENG_REQUIRED'; END IF;
  SELECT COALESCE(SUM(shares_converted),0) INTO v_dm2 FROM public.share_conversions WHERE user_id = v_uid;
  IF v_dm2 < v_min_dm2 THEN RAISE EXCEPTION 'BODEN_FIRST: need >= % dm2 consolidated', v_min_dm2; END IF;
  SELECT pioneer_harvested_dm2 < v_pioneer_limit INTO v_pioneer FROM public.profiles WHERE id = v_uid;
  IF v_pioneer THEN
    SELECT COUNT(*) INTO v_month_count FROM public.serendipity_tickets WHERE user_id = v_uid AND month = to_char(NOW(), 'YYYY-MM');
    IF v_month_count >= v_cap THEN RAISE EXCEPTION 'MAX_%_TICKETS_PER_MONTH_IN_PIONEER_CORRIDOR', v_cap; END IF;
  END IF;
  v_key := COALESCE(p_idempotency_key, 'serendipity:' || v_uid || ':' || to_char(NOW(), 'YYYY-MM'));
  PERFORM public.internal_lifo_deduct(v_uid, v_price, 'serendipity_ticket', jsonb_build_object('idem', v_key));
  INSERT INTO public.serendipity_tickets (user_id, month, points_spent) VALUES (v_uid, to_char(NOW(), 'YYYY-MM'), v_price);
  RETURN jsonb_build_object('ok', true, 'dm2_consolidated', v_dm2, 'points_spent', v_price);
END $fn$;
GRANT EXECUTE ON FUNCTION public.buy_serendipity_ticket(text) TO authenticated;

-- 9.13) run_monthly_soft_entropy — entropía -10 %/mes (piso 20 %), autoconversión 180 d, escudo 255 €
CREATE OR REPLACE FUNCTION public.run_monthly_soft_entropy()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_started timestamptz := NOW();
  r record;
  v_days int; v_months int; v_new_pct int;
  v_entropy_affected int := 0;
  v_auto_affected int := 0; v_dm2_total int := 0; v_skipped int := 0;
  v_balance int; v_multiples int; v_quarter text; v_year_eur numeric;
  v_sybil jsonb; v_drop int; v_floor int; v_autoconvert_days int;
  v_ppdm2 int; v_dm2_per_m2 int; v_year_cap numeric;
BEGIN
  v_sybil := COALESCE(public.get_rule_json('sybil_and_entropy_rules'), '{}'::jsonb);
  v_drop := COALESCE((v_sybil->>'entropy_monthly_drop_pct')::int, 10);
  v_floor := COALESCE((v_sybil->>'entropy_floor_pct')::int, 20);
  v_autoconvert_days := COALESCE((v_sybil->>'verified_autoconvert_days')::int, 180);
  v_ppdm2 := GREATEST(1, COALESCE(public.get_rule_num('points_per_dm2'), 100)::int);
  v_dm2_per_m2 := GREATEST(1, COALESCE(public.get_rule_num('dm2_per_m2'), 100)::int);
  v_year_cap := COALESCE(public.get_rule_num('yearly_network_bounty_eur_cap'), 255);

  -- 1) Entropía suave: socios SIN suscripción activa e inactividad > 30 días (cadencia mensual del cron)
  FOR r IN
    SELECT p.id, p.last_active_at, COALESCE(nb.brightness_pct, 100) AS pct
    FROM public.profiles p
    LEFT JOIN public.node_brightness nb ON nb.node_id = p.id::text
    WHERE p.rollback_completed_at IS NULL
      AND NOT public.has_active_subscription(p.id)
      AND p.last_active_at < NOW() - INTERVAL '30 days'
  LOOP
    v_days := FLOOR(EXTRACT(EPOCH FROM (NOW() - r.last_active_at)) / 86400)::int;
    v_months := v_days / 30;
    -- nunca muere el nodo (piso desde reglas) y nunca se sube el brillo: solo se reduce
    v_new_pct := GREATEST(v_floor, LEAST(r.pct, 100 - v_drop * v_months));
    IF v_new_pct < r.pct THEN
      INSERT INTO public.node_brightness (node_id, luminosity, brightness_pct)
      VALUES (r.id::text, v_new_pct / 100.0, v_new_pct)
      ON CONFLICT (node_id) DO UPDATE SET luminosity = EXCLUDED.luminosity, brightness_pct = EXCLUDED.brightness_pct, updated_at = NOW();
      v_entropy_affected := v_entropy_affected + 1;
    END IF;
  END LOOP;

  -- 2) Autoconversión por abandono prolongado (> regla días, verificado, sin suscripción)
  FOR r IN
    SELECT p.id, p.last_active_at
    FROM public.profiles p
    WHERE p.membership_stage = 'VERIFIED_MEMBER_15GENG'
      AND p.rollback_completed_at IS NULL
      AND NOT public.has_active_subscription(p.id)
      AND p.last_active_at < NOW() - (v_autoconvert_days || ' days')::interval
  LOOP
    SELECT COALESCE(SUM(amount), 0)::int INTO v_balance FROM public.ic_ledger WHERE user_id = r.id;
    v_multiples := v_balance / v_ppdm2; -- múltiplos completos de points_per_dm2 P = 1 dm²
    IF v_multiples >= 1 THEN
      SELECT COALESCE(SUM(shares_converted), 0) / v_dm2_per_m2 INTO v_year_eur
      FROM public.share_conversions WHERE user_id = r.id AND created_at >= date_trunc('year', NOW());
      IF COALESCE(v_year_eur, 0) + v_multiples / v_dm2_per_m2 <= v_year_cap THEN
        BEGIN
          PERFORM public.internal_lifo_deduct(r.id, v_multiples * v_ppdm2, 'soft_entropy_autoconversion',
            jsonb_build_object('dm2', v_multiples, 'reason', 'abandon_prolonged_' || v_autoconvert_days || 'd'));
          v_quarter := to_char(NOW(), 'YYYY-"Q"Q');
          INSERT INTO public.quarterly_share_claims (user_id, dm2_claimed, skr04_account, status, quarter)
          VALUES (r.id, v_multiples, '3510', 'RESERVED_QUARTERLY', v_quarter);
          INSERT INTO public.share_conversions (user_id, shares_converted, mature_points_spent)
          VALUES (r.id, v_multiples, v_multiples * v_ppdm2);
          PERFORM set_config('app.bypass_profile_guard', 'on', true);
          UPDATE public.profiles SET pioneer_harvested_dm2 = pioneer_harvested_dm2 + v_multiples WHERE id = r.id;
          PERFORM set_config('app.bypass_profile_guard', 'off', true);
          v_auto_affected := v_auto_affected + 1;
          v_dm2_total := v_dm2_total + v_multiples;
        EXCEPTION WHEN OTHERS THEN
          v_skipped := v_skipped + 1; -- p. ej. puntos insuficientes en lotes LIFO
        END;
      END IF;
    END IF;
  END LOOP;

  INSERT INTO public.admin_cron_runs (cron_name, started_at, finished_at, affected, details)
  VALUES ('run_monthly_soft_entropy', v_started, NOW(), v_entropy_affected + v_auto_affected,
          jsonb_build_object('entropy_affected', v_entropy_affected, 'autoconverted', v_auto_affected,
                             'dm2_autoconverted', v_dm2_total, 'skipped', v_skipped));
  RETURN jsonb_build_object('ok', true, 'entropy_affected', v_entropy_affected,
                            'autoconverted', v_auto_affected, 'dm2_autoconverted', v_dm2_total, 'skipped', v_skipped);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.run_monthly_soft_entropy() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_monthly_soft_entropy() TO service_role;

-- 9.14) run_seedling_90d_rollback — días de rollback/gracia desde sybil_and_entropy_rules
CREATE OR REPLACE FUNCTION public.run_seedling_90d_rollback()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_started timestamptz := NOW();
  r record;
  v_notified int := 0; v_rolled int := 0; v_batch uuid;
  v_sybil jsonb; v_rollback_days int; v_grace_days int; v_recycle int; v_ppdm2 int;
BEGIN
  v_sybil := COALESCE(public.get_rule_json('sybil_and_entropy_rules'), '{}'::jsonb);
  v_rollback_days := COALESCE((v_sybil->>'seedling_rollback_days')::int, 90);
  v_grace_days := COALESCE((v_sybil->>'seedling_grace_days')::int, 14);
  v_ppdm2 := GREATEST(1, COALESCE(public.get_rule_num('points_per_dm2'), 100)::int);
  v_recycle := GREATEST(0, COALESCE(public.get_rule_num('day1_initial_reserved_dm2'), 1)::int) * v_ppdm2;

  FOR r IN
    SELECT p.id, p.referrer_id, p.rollback_notified_at, p.last_active_at
    FROM public.profiles p
    WHERE p.membership_stage = 'SEEDLING_PROSPECT'
      AND p.rollback_completed_at IS NULL
      AND p.last_active_at < NOW() - (v_rollback_days || ' days')::interval
  LOOP
    IF r.rollback_notified_at IS NULL THEN
      -- primer aviso: días de gracia desde reglas
      PERFORM set_config('app.bypass_profile_guard', 'on', true);
      UPDATE public.profiles SET rollback_notified_at = NOW(), last_active_at = last_active_at WHERE id = r.id;
      PERFORM set_config('app.bypass_profile_guard', 'off', true);
      v_notified := v_notified + 1;
    ELSIF r.rollback_notified_at < NOW() - (v_grace_days || ' days')::interval THEN
      -- roll-back completo: devolver el dm² provisional al lote del padrino original
      IF r.referrer_id IS NOT NULL THEN
        SELECT batch_id INTO v_batch
        FROM public.sponsor_pool_queue
        WHERE sponsor_user_id = r.referrer_id AND shares_remaining < shares_total
        ORDER BY created_at ASC
        LIMIT 1;
        IF v_batch IS NOT NULL THEN
          UPDATE public.sponsor_pool_queue SET shares_remaining = shares_remaining + 1 WHERE batch_id = v_batch;
        END IF;
      END IF;
      -- reciclar los puntos de onboarding no cosechados a TOPF_B (reserva inicial desde reglas)
      INSERT INTO public.pool_counter_financing_ledger (pool, amount_points, reason, related_user_id)
      VALUES ('TOPF_B', v_recycle, 'seedling_rollback_recycle_dm2', r.id);
      PERFORM set_config('app.bypass_profile_guard', 'on', true);
      UPDATE public.profiles SET rollback_completed_at = NOW() WHERE id = r.id;
      PERFORM set_config('app.bypass_profile_guard', 'off', true);
      v_rolled := v_rolled + 1;
    END IF;
  END LOOP;

  INSERT INTO public.admin_cron_runs (cron_name, started_at, finished_at, affected, details)
  VALUES ('run_seedling_90d_rollback', v_started, NOW(), v_notified + v_rolled,
          jsonb_build_object('notified_' || v_rollback_days || 'd', v_notified, 'rollback_completed', v_rolled));
  RETURN jsonb_build_object('ok', true, 'notified_' || v_rollback_days || 'd', v_notified, 'rollback_completed', v_rolled);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.run_seedling_90d_rollback() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_seedling_90d_rollback() TO service_role;

-- 9.15) get_financial_context — topes leídos de system_rules_config
CREATE OR REPLACE FUNCTION public.get_financial_context(p_user_id uuid DEFAULT auth.uid())
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := COALESCE(p_user_id, auth.uid());
  v_view record; v_profile record; v_dm2 int := 0; v_month_effort int := 0; v_year_eur numeric := 0; v_bright numeric := 1;
  v_month_cap int; v_year_cap numeric; v_pioneer_limit int; v_dm2_per_m2 int;
BEGIN
  IF v_uid IS DISTINCT FROM auth.uid() AND auth.role() <> 'service_role' THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  v_month_cap := COALESCE(public.get_rule_num('monthly_effort_points_cap'), 300)::int;
  v_year_cap := COALESCE(public.get_rule_num('yearly_network_bounty_eur_cap'), 255);
  v_pioneer_limit := COALESCE(public.get_rule_num('pioneer_corridor_dm2_limit'), 100)::int;
  v_dm2_per_m2 := GREATEST(1, COALESCE(public.get_rule_num('dm2_per_m2'), 100)::int);

  SELECT * INTO v_view FROM public.financial_context_view WHERE user_id = v_uid;
  SELECT membership_stage, pioneer_harvested_dm2, prepaid_ld_credits, personal_ld_points_cap, wallet_display_name_mode, nickname
  INTO v_profile FROM public.profiles WHERE id = v_uid;
  SELECT COALESCE(SUM(shares_converted),0) INTO v_dm2 FROM public.share_conversions WHERE user_id = v_uid;
  -- Tope mensual de esfuerzo (regla) — sources de etapa 2/3, mes actual
  SELECT COALESCE(SUM(amount),0) INTO v_month_effort FROM public.ic_ledger
  WHERE user_id = v_uid AND amount > 0 AND created_at >= date_trunc('month', NOW())
    AND source IN ('mission','checkin','vote','anastomosis','co_creation','onboarding');
  -- Escudo fiscal anual en EUR (regla): 1 dm² = 1/dm2_per_m2 €
  SELECT COALESCE(SUM(shares_converted),0) / v_dm2_per_m2 INTO v_year_eur FROM public.share_conversions
  WHERE user_id = v_uid AND created_at >= date_trunc('year', NOW());
  SELECT COALESCE(luminosity, 1) INTO v_bright FROM public.node_brightness WHERE node_id = v_uid::text;
  RETURN jsonb_build_object(
    'user_id', v_uid,
    'fixed_dm2', v_dm2,
    'unripe_points_lifo', COALESCE(v_view.green_basket_points, 0),
    'mature_points', COALESCE(v_view.gold_basket_points, 0),
    'total_points', COALESCE(v_view.total_ic_ledger_balance, 0),
    'pioneer_harvested_dm2', COALESCE(v_profile.pioneer_harvested_dm2, 0),
    'pioneer_corridor_remaining_dm2', GREATEST(0, v_pioneer_limit - COALESCE(v_profile.pioneer_harvested_dm2, 0)),
    'monthly_effort_points_used', v_month_effort,
    'monthly_effort_cap', v_month_cap,
    'yearly_conversion_eur_used', ROUND(COALESCE(v_year_eur, 0), 2),
    'yearly_conversion_cap_eur', v_year_cap,
    'brightness_pct', ROUND(v_bright * 100),
    'membership_stage', v_profile.membership_stage,
    'prepaid_ld_credits', COALESCE(v_profile.prepaid_ld_credits, 0),
    'personal_ld_points_cap', COALESCE(v_profile.personal_ld_points_cap, 0),
    'wallet_display_name_mode', v_profile.wallet_display_name_mode,
    'nickname', v_profile.nickname
  );
END $$;
GRANT EXECUTE ON FUNCTION public.get_financial_context(uuid) TO authenticated, service_role;

-- 9.16) get_myzel_2d_graph — grados del plan desde subscription_plans
CREATE OR REPLACE FUNCTION public.get_myzel_2d_graph()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_nodes jsonb; v_edges jsonb; v_grades jsonb; v_knocking jsonb; v_self jsonb;
  v_open int; v_plan_grades int := 1; v_level_c int; v_bright numeric; v_handle text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;

  -- Nodos: grados 1-4 vía BFS omnidireccional
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'peer_id', g.peer_id,
           'handle', COALESCE(NULLIF(p.nickname, ''), NULLIF(p.name, ''), 'miembro'),
           'grade', g.degree,
           'brightness_pct', ROUND(COALESCE(nb.luminosity, 1) * 100),
           'membership_stage', p.membership_stage,
           'active', COALESCE(p.last_active_at > NOW() - INTERVAL '90 days', false)
         ) ORDER BY g.degree, g.peer_id), '[]'::jsonb)
  INTO v_nodes
  FROM public.myzel_grade_peers(v_uid, 4) g
  JOIN public.profiles p ON p.id = g.peer_id
  LEFT JOIN public.node_brightness nb ON nb.node_id = g.peer_id::text;

  -- Aristas entre nodos del grafo: referrer (hijo → padrino) + anastomosis COMPLETED
  WITH node_ids AS (SELECT peer_id AS id FROM public.myzel_grade_peers(v_uid, 4))
  SELECT COALESCE(jsonb_agg(jsonb_build_object('from', e.a, 'to', e.b, 'kind', e.kind) ORDER BY e.kind, e.a), '[]'::jsonb)
  INTO v_edges
  FROM (
    SELECT p.id AS a, p.referrer_id AS b, 'referrer' AS kind
    FROM public.profiles p JOIN node_ids n ON n.id = p.id
    WHERE p.referrer_id IS NOT NULL AND p.referrer_id IN (SELECT id FROM node_ids)
    UNION ALL
    SELECT CASE WHEN a.user_a_id IN (SELECT id FROM node_ids) THEN a.user_a_id ELSE a.user_b_id END,
           CASE WHEN a.user_a_id IN (SELECT id FROM node_ids) THEN a.user_b_id ELSE a.user_a_id END,
           'anastomosis'
    FROM public.anastomosis_log a
    WHERE a.status = 'COMPLETED'
      AND a.user_a_id IN (SELECT id FROM node_ids) AND a.user_b_id IN (SELECT id FROM node_ids)
  ) e;

  -- Grados abiertos por suscripción: desde subscription_plans (display_name = plan_type)
  SELECT COALESCE(sp.unlocked_myzel_grades, 1)
  INTO v_plan_grades
  FROM public.subscriptions s
  JOIN public.subscription_plans sp ON sp.display_name = s.plan_type::text AND sp.is_active = TRUE
  WHERE s.user_id = v_uid AND s.status::text = 'active'
  ORDER BY s.start_date DESC LIMIT 1;
  v_plan_grades := GREATEST(1, COALESCE(v_plan_grades, 1));
  v_open := public.myzel_open_grades(v_uid);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'grade', g,
           'open', g <= v_open,
           'via', CASE WHEN g = 1 THEN 'open'
                        WHEN g <= v_plan_grades THEN 'subscription'
                        WHEN u.grade IS NOT NULL THEN 'points' ELSE NULL END,
           'expires_at', u.expires_at,
           'points_spent', u.points_spent,
           'points_received', u.points_received,
           'min_guarantee_target', u.min_guarantee_target,
           'hard_cap_target', u.hard_cap_target,
           'guarantee_progress_pct', CASE WHEN u.min_guarantee_target > 0
             THEN LEAST(100, ROUND(u.points_received * 100.0 / u.min_guarantee_target)) ELSE NULL END
         ) ORDER BY g), '[]'::jsonb)
  INTO v_grades
  FROM generate_series(1, 4) g
  LEFT JOIN public.myzel_grade_unlocks u
    ON u.user_id = v_uid AND u.grade = g AND u.status = 'ACTIVE' AND u.expires_at > NOW();

  -- Impulsos pendientes (knocking) por grado cerrado 2/3/4
  SELECT COALESCE(jsonb_agg(jsonb_build_object('grade', k.grade, 'impulses', k.n, 'points', k.pts) ORDER BY k.grade), '[]'::jsonb)
  INTO v_knocking
  FROM (
    SELECT grade, COUNT(*)::int AS n, COALESCE(SUM(amount), 0)::int AS pts
    FROM public.myzel_knocking_impulses
    WHERE to_user_id = v_uid AND grade IN (2, 3, 4)
    GROUP BY grade
  ) k;

  -- Nodo propio
  SELECT COALESCE(NULLIF(nickname, ''), NULLIF(name, ''), 'miembro') INTO v_handle FROM public.profiles WHERE id = v_uid;
  SELECT COALESCE(luminosity, 1) INTO v_bright FROM public.node_brightness WHERE node_id = v_uid::text;
  v_level_c := public.myzel_pillar_level(v_uid, 'C');
  v_self := jsonb_build_object(
    'user_id', v_uid,
    'handle', COALESCE(v_handle, 'miembro'),
    'brightness_pct', ROUND(COALESCE(v_bright, 1) * 100),
    'level_c', v_level_c,
    'open_grades', v_open
  );

  RETURN jsonb_build_object(
    'ok', true,
    'self', v_self,
    'nodes', COALESCE(v_nodes, '[]'::jsonb),
    'edges', COALESCE(v_edges, '[]'::jsonb),
    'grades', COALESCE(v_grades, '[]'::jsonb),
    'knocking_impulses', COALESCE(v_knocking, '[]'::jsonb)
  );
END $fn$;
GRANT EXECUTE ON FUNCTION public.get_myzel_2d_graph() TO authenticated;

-- 9.17) activate_subscription — valida el plan contra subscription_plans (activos)
CREATE OR REPLACE FUNCTION public.activate_subscription(p_plan text, p_idempotency_key text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_stage text; v_plan subscription_plan_type; v_existing record; v_code text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT membership_stage INTO v_stage FROM public.profiles WHERE id = v_uid;
  IF v_stage <> 'VERIFIED_MEMBER_15GENG' THEN
    RAISE EXCEPTION 'LEGAL_VERIFICATION_15_15B_GENG_REQUIRED: completa el formulario §§ 15/15b GenG antes de una suscripción de pago';
  END IF;
  -- El plan debe existir y estar activo en subscription_plans (display_name = label del enum)
  SELECT sp.plan_code, sp.display_name::subscription_plan_type
  INTO v_code, v_plan
  FROM public.subscription_plans sp
  WHERE sp.is_active = TRUE
    AND (lower(sp.display_name) = lower(btrim(COALESCE(p_plan, ''))) OR sp.plan_code = lower(btrim(COALESCE(p_plan, ''))))
  ORDER BY sp.sort_order LIMIT 1;
  IF v_plan IS NULL THEN RAISE EXCEPTION 'INVALID_PLAN: plan no activo en subscription_plans'; END IF;

  SELECT * INTO v_existing FROM public.subscriptions
  WHERE user_id = v_uid AND status::text = 'active' ORDER BY start_date DESC LIMIT 1;
  IF FOUND AND v_existing.plan_type = v_plan THEN
    RETURN jsonb_build_object('ok', true, 'already_active', true, 'plan', v_plan::text, 'plan_code', v_code, 'open_grades', public.myzel_open_grades(v_uid));
  END IF;
  IF FOUND THEN
    UPDATE public.subscriptions SET status = 'cancelled', end_date = NOW() WHERE id = v_existing.id;
  END IF;
  INSERT INTO public.subscriptions (user_id, plan_type, status, start_date)
  VALUES (v_uid, v_plan, 'active', NOW());
  UPDATE public.profiles SET last_active_at = NOW() WHERE id = v_uid;
  RETURN jsonb_build_object('ok', true, 'plan', v_plan::text, 'plan_code', v_code, 'open_grades', public.myzel_open_grades(v_uid));
END $fn$;
GRANT EXECUTE ON FUNCTION public.activate_subscription(text, text) TO authenticated;

-- 9.18) stripe_internal_activate_subscription — m² directos del plan desde subscription_plans
CREATE OR REPLACE FUNCTION public.stripe_internal_activate_subscription(
  p_user_id uuid, p_plan text, p_idempotency_key text DEFAULT NULL,
  p_amount_eur_net numeric DEFAULT 0, p_stripe_session_id text DEFAULT NULL,
  p_stripe_subscription_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_dm2 int; v_plan subscription_plan_type; v_sub record; v_code text; v_dm2_per_m2 int;
BEGIN
  IF p_user_id IS NULL OR p_plan IS NULL THEN RAISE EXCEPTION 'USER_AND_PLAN_REQUIRED'; END IF;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_user_id::text, 'role', 'authenticated')::text, true);

  -- Activa el plan vía el RPC existente (exige VERIFIED_MEMBER_15GENG)
  PERFORM public.activate_subscription(p_plan, COALESCE(p_idempotency_key, 'stripe:' || p_user_id::text || ':' || p_stripe_session_id));

  SELECT sp.plan_code, sp.display_name::subscription_plan_type, sp.direct_m2_monthly
  INTO v_code, v_plan, v_dm2
  FROM public.subscription_plans sp
  WHERE sp.is_active = TRUE
    AND (lower(sp.display_name) = lower(btrim(p_plan)) OR sp.plan_code = lower(btrim(p_plan)))
  ORDER BY sp.sort_order LIMIT 1;
  IF v_plan IS NULL THEN RAISE EXCEPTION 'INVALID_PLAN: plan no activo en subscription_plans'; END IF;
  -- m² directos del plan (regla) → dm²
  v_dm2_per_m2 := GREATEST(1, COALESCE(public.get_rule_num('dm2_per_m2'), 100)::int);
  v_dm2 := v_dm2 * v_dm2_per_m2;

  SELECT * INTO v_sub FROM public.subscriptions
  WHERE user_id = p_user_id AND status::text = 'active' ORDER BY start_date DESC LIMIT 1;

  IF v_sub.id IS NOT NULL THEN
    UPDATE public.subscriptions
    SET stripe_checkout_session_id = COALESCE(p_stripe_session_id, stripe_checkout_session_id),
        stripe_subscription_id = COALESCE(p_stripe_subscription_id, stripe_subscription_id),
        last_payment_net_eur = CASE WHEN p_amount_eur_net > 0 THEN p_amount_eur_net ELSE last_payment_net_eur END,
        last_payment_at = CASE WHEN p_amount_eur_net > 0 THEN NOW() ELSE last_payment_at END
    WHERE id = v_sub.id;
  END IF;

  -- Dispersa los m² directos del plan como dm² consolidados
  IF v_dm2 > 0 THEN
    INSERT INTO public.share_conversions (user_id, shares_converted, mature_points_spent)
    VALUES (p_user_id, v_dm2 / v_dm2_per_m2, 0);
  END IF;

  -- Cashflow con el importe NETO real (pool % y splits desde reglas)
  IF p_amount_eur_net > 0 THEN
    PERFORM public.myzel_distribute_cashflow(p_user_id, p_amount_eur_net, 'stripe_subscription',
      jsonb_build_object('stripe_session', p_stripe_session_id, 'stripe_subscription', p_stripe_subscription_id, 'plan', v_plan::text));
  END IF;

  RETURN jsonb_build_object('ok', true, 'user_id', p_user_id, 'plan', v_plan::text, 'plan_code', v_code, 'dm2', v_dm2, 'net_eur', p_amount_eur_net);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.stripe_internal_activate_subscription(uuid, text, text, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stripe_internal_activate_subscription(uuid, text, text, numeric, text, text) TO service_role;
