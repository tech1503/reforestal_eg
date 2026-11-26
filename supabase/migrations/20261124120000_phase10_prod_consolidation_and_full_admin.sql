-- ============================================================
-- 20261124120000_phase10_prod_consolidation_and_full_admin.sql
-- FASE 10 — Consolidación P0 + producción www.reforest.al +
--           control total admin (usuarios/regalos/misiones/
--           suscripciones) + bloqueo no destructivo «Próximamente».
--
-- Reglas: idempotente (IF NOT EXISTS / OR REPLACE / DO $$ guards),
-- sin BOM, sin BEGIN/COMMIT (el runner de Supabase envuelve la migración),
-- CERO DROP TABLE y cero borrado de estructuras: todo queda conectado
-- a la BD y gobernado por interruptores dinámicos (ui_feature_flags).
-- ============================================================

-- ------------------------------------------------------------
-- 1) CONSOLIDACIÓN P0 — funciones que vivían solo en scripts/sql/
--    (firmas exactas de Staging, SECURITY DEFINER, search_path = public)
-- ------------------------------------------------------------

-- 1.1) is_admin_safe()
CREATE OR REPLACE FUNCTION public.is_admin_safe()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $is_admin$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = auth.uid()
          AND p.role = 'admin'
    );
$is_admin$;
ALTER FUNCTION public.is_admin_safe() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_admin_safe() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_admin_safe() TO authenticated, service_role;

-- 1.2) is_username_available(username_to_check text)
CREATE OR REPLACE FUNCTION public.is_username_available(username_to_check text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
BEGIN
  RETURN NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE lower(referral_code) = lower(btrim(COALESCE(username_to_check, '')))
  );
END;
$fn$;
ALTER FUNCTION public.is_username_available(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_username_available(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_username_available(text) TO anon, authenticated, service_role;

-- 1.3) set_google_nickname(new_nickname text)
CREATE OR REPLACE FUNCTION public.set_google_nickname(new_nickname text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
BEGIN
  UPDATE public.profiles
  SET referral_code = btrim(new_nickname), updated_at = NOW()
  WHERE id = auth.uid() AND (referral_code IS NULL OR referral_code = '');
END;
$fn$;
ALTER FUNCTION public.set_google_nickname(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_google_nickname(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_google_nickname(text) TO authenticated, service_role;

-- 1.4) myzel_network(p_user_id uuid DEFAULT auth.uid(), p_max_depth integer DEFAULT 4)
CREATE OR REPLACE FUNCTION public.myzel_network(
    p_user_id UUID DEFAULT auth.uid(),
    p_max_depth INTEGER DEFAULT 4
)
RETURNS TABLE(
    degree INTEGER,
    peer_id UUID,
    public_handle TEXT,
    via TEXT,
    luminosity NUMERIC,
    membership_stage TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $network$
BEGIN
    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'USER_ID_REQUIRED';
    END IF;

    IF p_user_id IS DISTINCT FROM auth.uid()
       AND COALESCE(auth.role(), '') <> 'service_role'
       AND NOT public.is_admin_safe() THEN
        RAISE EXCEPTION 'FRAUD_BLOCKED: cannot read the network of another user';
    END IF;

    IF p_max_depth IS NULL OR p_max_depth < 1 OR p_max_depth > 4 THEN
        RAISE EXCEPTION 'INVALID_DEPTH: p_max_depth must be between 1 and 4';
    END IF;

    RETURN QUERY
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
        WHERE r.depth < p_max_depth
          AND NOT (n.dst = ANY(r.path))
    ),
    dedup AS (
        SELECT DISTINCT ON (r.peer_id)
            r.peer_id, r.depth, r.via
        FROM reach r
        ORDER BY r.peer_id, r.depth ASC
    )
    SELECT
        d.depth AS degree,
        d.peer_id,
        p.referral_code AS public_handle,
        d.via,
        COALESCE(nb.luminosity, 1.0)::NUMERIC AS luminosity,
        p.membership_stage
    FROM dedup d
    JOIN public.profiles p ON p.id = d.peer_id
    LEFT JOIN public.node_brightness nb ON nb.node_id = d.peer_id::TEXT
    ORDER BY d.depth, p.referral_code NULLS LAST;
END;
$network$;
ALTER FUNCTION public.myzel_network(uuid, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.myzel_network(uuid, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.myzel_network(uuid, integer) TO authenticated, service_role;

-- 1.5) create_notification(p_user_id, p_title, p_message, p_metadata, p_type)
CREATE OR REPLACE FUNCTION public.create_notification(
    p_user_id uuid,
    p_title text,
    p_message text,
    p_metadata jsonb DEFAULT '{}'::jsonb,
    p_type text DEFAULT 'system'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $notif$
DECLARE
    v_id uuid;
    v_uid uuid := auth.uid();
    v_role text := COALESCE(auth.role(), '');
    v_type text := COALESCE(NULLIF(btrim(p_type), ''), 'system');
    v_related_action_id uuid;
    v_related_user_id uuid;
BEGIN
    IF p_title IS NULL OR btrim(p_title) = '' THEN
        RAISE EXCEPTION 'TITLE_REQUIRED';
    END IF;

    IF p_message IS NULL OR btrim(p_message) = '' THEN
        RAISE EXCEPTION 'MESSAGE_REQUIRED';
    END IF;

    IF p_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN
        RAISE EXCEPTION 'USER_NOT_FOUND';
    END IF;

    IF v_role <> 'service_role' AND NOT public.is_admin_safe() THEN
        IF v_uid IS NULL THEN
            IF v_type <> 'admin_alert' OR p_user_id IS NOT NULL THEN
                RAISE EXCEPTION 'FORBIDDEN: anonymous notifications are limited to admin alerts';
            END IF;
        ELSIF p_user_id IS NOT NULL AND p_user_id <> v_uid THEN
            RAISE EXCEPTION 'FORBIDDEN: cannot send notifications to other users';
        ELSIF p_user_id IS NULL AND v_type <> 'admin_alert' THEN
            RAISE EXCEPTION 'USER_ID_REQUIRED';
        END IF;
    END IF;

    IF p_metadata IS NOT NULL AND jsonb_typeof(p_metadata) = 'object' THEN
        v_related_action_id := NULLIF(p_metadata->>'related_action_id', '')::uuid;
        v_related_user_id := NULLIF(p_metadata->>'related_user_id', '')::uuid;
    END IF;

    IF v_related_action_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.gamification_actions WHERE id = v_related_action_id) THEN
        v_related_action_id := NULL;
    END IF;

    IF v_related_user_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_related_user_id) THEN
        v_related_user_id := NULL;
    END IF;

    INSERT INTO public.notifications (
        user_id,
        title,
        message,
        notification_type,
        metadata,
        related_action_id,
        related_user_id
    ) VALUES (
        p_user_id,
        p_title,
        p_message,
        v_type,
        COALESCE(p_metadata, '{}'::jsonb),
        v_related_action_id,
        v_related_user_id
    )
    RETURNING id INTO v_id;

    RETURN jsonb_build_object(
        'status', 'ok',
        'id', v_id,
        'user_id', p_user_id,
        'type', v_type
    );
END;
$notif$;
ALTER FUNCTION public.create_notification(uuid, text, text, jsonb, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_notification(uuid, text, text, jsonb, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_notification(uuid, text, text, jsonb, text) TO anon, authenticated, service_role;

-- 1.6) increment_link_visits(link_slug text)
CREATE OR REPLACE FUNCTION public.increment_link_visits(link_slug text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $visits$
BEGIN
    IF link_slug IS NULL OR btrim(link_slug) = '' THEN
        RAISE EXCEPTION 'SLUG_REQUIRED';
    END IF;

    UPDATE public.dynamic_links
    SET visits = COALESCE(visits, 0) + 1
    WHERE slug = lower(btrim(link_slug))
      AND is_active = true;
END;
$visits$;
ALTER FUNCTION public.increment_link_visits(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.increment_link_visits(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.increment_link_visits(text) TO anon, authenticated, service_role;

-- ------------------------------------------------------------
-- 2) ENDURECIMIENTO ACL P0
-- ------------------------------------------------------------

-- 2.1) log_admin_action: solo service_role / require_admin()
--      (el frontend ya no puede llamarlo directamente; los RPCs admin
--       auditan solos en admin_config_audit_log)
CREATE OR REPLACE FUNCTION public.log_admin_action(
    p_action_type  text,
    p_target_table text,
    p_target_id    text,
    p_details      jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $audit$
DECLARE
    v_uid         uuid := auth.uid();
    v_target_uuid uuid;
    v_id          uuid;
BEGIN
    PERFORM public.require_admin();

    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'AUTH_REQUIRED';
    END IF;

    IF p_target_id IS NOT NULL AND p_target_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        v_target_uuid := p_target_id::uuid;
    END IF;

    INSERT INTO public.admin_audit_logs (admin_id, action_type, target_table, target_id, details, created_at)
    VALUES (
        v_uid,
        p_action_type,
        p_target_table,
        v_target_uuid,
        COALESCE(p_details, '{}'::jsonb) || jsonb_build_object('raw_target_id', p_target_id),
        now()
    )
    RETURNING id INTO v_id;

    RETURN jsonb_build_object('success', true, 'id', v_id);
END;
$audit$;
ALTER FUNCTION public.log_admin_action(text, text, text, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.log_admin_action(text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_admin_action(text, text, text, jsonb) TO service_role;

-- 2.2) purchase_trueque_item: revocar anon (deja authenticated + service_role)
REVOKE ALL ON FUNCTION public.purchase_trueque_item(uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.purchase_trueque_item(uuid, int) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 3) profiles.is_suspended (bloqueo operativo sin borrar nada)
--    + protección server-only en check_profile_escalation
-- ------------------------------------------------------------
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS is_suspended BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS idx_profiles_is_suspended ON public.profiles (is_suspended) WHERE is_suspended;

CREATE OR REPLACE FUNCTION public.check_profile_escalation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_bypass boolean := COALESCE(current_setting('app.bypass_profile_guard', true), '') = 'on';
BEGIN
  IF v_bypass OR auth.role() = 'service_role' THEN
    RETURN NEW;
  END IF;
  IF NEW.referrer_id IS DISTINCT FROM OLD.referrer_id AND OLD.referrer_id IS NOT NULL THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: referrer_id is immutable';
  END IF;
  IF NEW.membership_stage IS DISTINCT FROM OLD.membership_stage THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: membership_stage cannot be changed directly';
  END IF;
  IF NEW.prepaid_ld_credits IS DISTINCT FROM OLD.prepaid_ld_credits THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: prepaid_ld_credits is server-only';
  END IF;
  IF NEW.pioneer_harvested_dm2 IS DISTINCT FROM OLD.pioneer_harvested_dm2 THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: pioneer_harvested_dm2 is server-only';
  END IF;
  IF NEW.identity_dedup_hash IS DISTINCT FROM OLD.identity_dedup_hash THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: identity_dedup_hash is server-only';
  END IF;
  IF NEW.field_pioneer_certified IS DISTINCT FROM OLD.field_pioneer_certified THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: field_pioneer_certified is server-only';
  END IF;
  IF NEW.field_pioneer_certified_at IS DISTINCT FROM OLD.field_pioneer_certified_at THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: field_pioneer_certified_at is server-only';
  END IF;
  IF NEW.wax_seal_privilege_tier IS DISTINCT FROM OLD.wax_seal_privilege_tier THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: wax_seal_privilege_tier is server-only';
  END IF;
  IF NEW.rollback_notified_at IS DISTINCT FROM OLD.rollback_notified_at THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: rollback_notified_at is server-only';
  END IF;
  IF NEW.rollback_completed_at IS DISTINCT FROM OLD.rollback_completed_at THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: rollback_completed_at is server-only';
  END IF;
  IF NEW.pioneer_badge_months IS DISTINCT FROM OLD.pioneer_badge_months THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: pioneer_badge_months is server-only';
  END IF;
  -- Fase 10: suspensión solo vía RPC admin (service_role / bypass)
  IF NEW.is_suspended IS DISTINCT FROM OLD.is_suspended THEN
    RAISE EXCEPTION 'PROFILE_ESCALATION_BLOCKED: is_suspended is server-only';
  END IF;
  RETURN NEW;
END $$;

-- ------------------------------------------------------------
-- 4) resolve_qr_code — limpieza de prefijos www.reforest.al /
--    rfr.st y comparación por IGUALDAD EXACTA (sin LIKE/ILIKE),
--    protegiendo los slugs '$' y '_'
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.resolve_qr_code(p_code text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_code text := lower(btrim(COALESCE(p_code, '')));
  v_uid uuid := auth.uid();
  r jsonb;
BEGIN
  IF v_code = '' THEN RAISE EXCEPTION 'CODE_REQUIRED'; END IF;
  -- Fase 10: limpiar prefijos de dominio (www.reforest.al / reforest.al / rfr.st)
  v_code := regexp_replace(v_code, '^https?://', '');
  v_code := regexp_replace(v_code, '^www\.', '');
  v_code := regexp_replace(v_code, '^(reforest\.al|rfr\.st)/', '');
  v_code := btrim(v_code, '/');
  IF v_code = '' THEN RAISE EXCEPTION 'CODE_REQUIRED'; END IF;

  -- 1) nickname personal (igualdad exacta, case-insensitive)
  SELECT jsonb_build_object('type','nickname','code',v_code,'user_id',p.id,'membership_stage',p.membership_stage,
                            'viewer','authenticated','can_anastomose', public.myzel_pillar_level(p.id,'C') >= 4)
  INTO r FROM public.profiles p
  WHERE lower(btrim(p.nickname)) = v_code OR lower(btrim(p.referral_code)) = v_code
  LIMIT 1;
  IF r IS NOT NULL THEN RETURN r; END IF;

  -- 2) campaña (igualdad exacta lower(trim()) = lower(trim()), sin LIKE — protege '$' y '_')
  SELECT jsonb_build_object('type','campaign','code',v_code,'campaign_slug',c.campaign_slug,
                            'headline',c.custom_headline,'subline',c.custom_subline,
                            'show_manual_sponsor_input',c.show_manual_sponsor_input,
                            'default_sponsor_user_id',c.default_sponsor_user_id,
                            'default_sponsor_email',c.default_sponsor_email,
                            'viewer', CASE WHEN v_uid IS NULL THEN 'anonymous' ELSE 'authenticated' END)
  INTO r FROM public.campaigns_and_events c
  WHERE lower(btrim(c.campaign_slug)) = lower(btrim(v_code)) AND c.is_active
  LIMIT 1;
  IF r IS NOT NULL THEN RETURN r; END IF;

  -- 3) short_code Land-Dollar (Base62 4-5)
  IF v_code ~ '^[a-z0-9]{4,5}$' THEN
    SELECT jsonb_build_object('type','land_dollar','code',v_code,'token_status',t.status,
                              'assigned_sponsor_id',t.assigned_sponsor_id,'first_claimed_by_user_id',t.first_claimed_by_user_id,
                              'viewer', CASE WHEN v_uid IS NULL THEN 'anonymous' ELSE 'authenticated' END)
    INTO r FROM public.land_dollar_tokens t WHERE lower(t.short_code) = v_code LIMIT 1;
    IF r IS NOT NULL THEN RETURN r; END IF;
  END IF;

  -- 4) token anastomose an_...
  IF v_code LIKE 'an\_%' ESCAPE '\' THEN
    RETURN jsonb_build_object('type','anastomosis','code',v_code,'viewer', CASE WHEN v_uid IS NULL THEN 'anonymous' ELSE 'authenticated' END);
  END IF;

  RETURN jsonb_build_object('type','unknown','code',v_code);
END $$;
GRANT EXECUTE ON FUNCTION public.resolve_qr_code(text) TO anon, authenticated, service_role;

-- ------------------------------------------------------------
-- 5) Semillas de campañas oficiales www.reforest.al/[slug]
-- ------------------------------------------------------------
INSERT INTO public.campaigns_and_events (campaign_slug, custom_headline, custom_subline, show_manual_sponsor_input, is_active)
VALUES ('$', 'Land-Dollar — la moneda del bosque vivo', 'Escaneaste un billete físico de 1 dm². Únete al micelio y enraíza tu suelo en Napo/Pastaza (Ecuador).', true, true)
ON CONFLICT (campaign_slug) DO UPDATE SET show_manual_sponsor_input = TRUE, is_active = TRUE;

INSERT INTO public.campaigns_and_events (campaign_slug, custom_headline, custom_subline, show_manual_sponsor_input, is_active)
VALUES ('_', 'Página secreta del micelio', 'Has encontrado el código oculto. Bienvenido/a a la red horizontal Myzel.', true, true)
ON CONFLICT (campaign_slug) DO UPDATE SET show_manual_sponsor_input = TRUE, is_active = TRUE;

INSERT INTO public.campaigns_and_events (campaign_slug, custom_headline, custom_subline, show_manual_sponsor_input, is_active)
SELECT 'peter', 'Willkommen Peter', 'Persönliche Einladung von Peter — willkommen im Myzel.', false, true
WHERE NOT EXISTS (SELECT 1 FROM public.campaigns_and_events WHERE campaign_slug = 'peter');

INSERT INTO public.campaigns_and_events (campaign_slug, custom_headline, custom_subline, show_manual_sponsor_input, is_active)
SELECT 'streik', 'Streik fürs Klima — Kampagnenbillete', 'Billete físico de la campaña climática. Enraíza 1 dm² desde el Fondo Comunitario.', false, true
WHERE NOT EXISTS (SELECT 1 FROM public.campaigns_and_events WHERE campaign_slug = 'streik');

INSERT INTO public.campaigns_and_events (campaign_slug, custom_headline, custom_subline, show_manual_sponsor_input, is_active)
SELECT 'pruef', 'Prüf-Billete — Audit & Transparenz', 'Billete físico de auditoría/prueba. Enraíza 1 dm² de suelo vivo verificado.', false, true
WHERE NOT EXISTS (SELECT 1 FROM public.campaigns_and_events WHERE campaign_slug = 'pruef');

-- ------------------------------------------------------------
-- 6) Regla ui_feature_flags (bloqueo no destructivo «Próximamente»)
--    + ampliar categoría permitida 'ui_visibility'
-- ------------------------------------------------------------
ALTER TABLE public.system_rules_config DROP CONSTRAINT IF EXISTS system_rules_config_category_check;
ALTER TABLE public.system_rules_config ADD CONSTRAINT system_rules_config_category_check
  CHECK (category IN ('economy','day1','myzel','anastomose','lifo_legal','sybil_entropy','ui_visibility'));

INSERT INTO public.system_rules_config (rule_key, category, json_value, label_es, label_de, description_es, description_de)
VALUES (
  'ui_feature_flags',
  'ui_visibility',
  '{"sorteos_comunitarios": false, "field_pioneer_d2d": false, "governance_voting": false, "anastomose_in_person": false, "trueque_physical_shipping": false}'::jsonb,
  'Interruptores de secciones (Próximamente)',
  'Sektions-Schalter (Coming Soon)',
  'Banderas de visibilidad de secciones futuras. Con false, la sección muestra candado «Próximamente» sin romper la base de datos ni el núcleo de puntos/misiones.',
  'Sichtbarkeits-Flags für zukünftige Sektionen. Bei false zeigt die Sektion ein «Coming Soon»-Schloss, ohne Datenbank oder Punkte-/Missions-Kern zu beschädigen.'
)
ON CONFLICT (rule_key) DO NOTHING;

-- ------------------------------------------------------------
-- 7) Limpieza NO destructiva de datos basura de Staging
--    (0 DROP: solo is_active = false / renombres)
-- ------------------------------------------------------------
-- 7.1) Productos de prueba sin precio ("Soon") → desactivar
UPDATE public.exchange_products
SET is_active = false
WHERE name = 'Soon' AND price_points IS NULL AND is_active = true;

-- 7.2) Misiones legacy duplicadas en inglés (nivel 0, título sin caracteres españoles) → desactivar
UPDATE public.genesis_missions
SET status = 'inactive'
WHERE level = 0
  AND status = 'active'
  AND title !~ '[áéíóúñ¿¡]';

-- 7.3) Nombre comercial limpio para el cortafuegos
UPDATE public.exchange_products
SET name = 'Edición Embajador · Paquete Certificado Nivel 3'
WHERE name = 'Cortafuegos Sybil Nivel 3';

-- ============================================================
-- 8) RPCs ADMIN FASE 10 — control total auditado
--    (SECURITY DEFINER + require_admin + admin_config_audit_log)
-- ============================================================

-- 8.1) admin_toggle_campaign_event(p_slug, p_is_active)
CREATE OR REPLACE FUNCTION public.admin_toggle_campaign_event(p_slug text, p_is_active boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_slug text := lower(btrim(COALESCE(p_slug, '')));
  v_old record;
BEGIN
  PERFORM public.require_admin();
  IF v_slug = '' THEN RAISE EXCEPTION 'SLUG_REQUIRED'; END IF;
  IF p_is_active IS NULL THEN RAISE EXCEPTION 'IS_ACTIVE_REQUIRED'; END IF;

  SELECT * INTO v_old FROM public.campaigns_and_events WHERE campaign_slug = v_slug;
  IF NOT FOUND THEN RAISE EXCEPTION 'CAMPAIGN_NOT_FOUND: %', v_slug; END IF;

  UPDATE public.campaigns_and_events
  SET is_active = p_is_active, updated_at = NOW()
  WHERE campaign_slug = v_slug;

  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'campaign', v_slug,
          jsonb_build_object('is_active', v_old.is_active),
          jsonb_build_object('is_active', p_is_active, 'url', 'https://www.reforest.al/' || v_slug));

  RETURN jsonb_build_object('ok', true, 'campaign_slug', v_slug, 'is_active', p_is_active,
                            'url', 'https://www.reforest.al/' || v_slug);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_toggle_campaign_event(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_toggle_campaign_event(text, boolean) TO authenticated, service_role;

-- 8.2) admin_manage_short_token(p_action, p_short_code, p_sponsor_email, p_is_active, p_batch_count)
--      acciones: CREATE | CREATE_BATCH | ASSIGN | ACTIVATE | DEACTIVATE
CREATE OR REPLACE FUNCTION public.admin_manage_short_token(
  p_action text,
  p_short_code text DEFAULT NULL,
  p_sponsor_email text DEFAULT NULL,
  p_is_active boolean DEFAULT true,
  p_batch_count int DEFAULT 1
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_action text := lower(btrim(COALESCE(p_action, '')));
  v_code text := upper(btrim(COALESCE(p_short_code, '')));
  v_sponsor uuid;
  v_admin uuid := auth.uid();
  v_codes text[] := ARRAY[]::text[];
  v_new text;
  v_i int; v_j int; v_tries int;
  v_alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  v_old record;
BEGIN
  PERFORM public.require_admin();

  IF v_action NOT IN ('create', 'create_batch', 'assign', 'activate', 'deactivate') THEN
    RAISE EXCEPTION 'INVALID_ACTION: %', v_action;
  END IF;

  -- Resolver padrino por email (opcional)
  IF p_sponsor_email IS NOT NULL AND btrim(p_sponsor_email) <> '' THEN
    SELECT id INTO v_sponsor FROM public.profiles WHERE lower(email) = lower(btrim(p_sponsor_email)) LIMIT 1;
    IF v_sponsor IS NULL THEN RAISE EXCEPTION 'SPONSOR_NOT_FOUND: %', p_sponsor_email; END IF;
  END IF;

  IF v_action = 'create' THEN
    IF v_code !~ '^[A-Z0-9]{4,5}$' THEN RAISE EXCEPTION 'INVALID_SHORT_CODE: Base62 4-5'; END IF;
    INSERT INTO public.land_dollar_tokens (user_id, amount, short_code, status, is_active, assigned_sponsor_id, issued_date, created_at, notes)
    VALUES (COALESCE(v_sponsor, v_admin), 0, v_code, 'POOL', COALESCE(p_is_active, true), v_sponsor, NOW(), NOW(), 'admin_phase10')
    ON CONFLICT (short_code) DO NOTHING;
    IF NOT FOUND THEN RAISE EXCEPTION 'SHORT_CODE_EXISTS: %', v_code; END IF;
    v_codes := ARRAY[v_code];

  ELSIF v_action = 'create_batch' THEN
    IF COALESCE(p_batch_count, 1) < 1 OR p_batch_count > 500 THEN RAISE EXCEPTION 'BATCH_OUT_OF_RANGE: 1-500'; END IF;
    FOR v_i IN 1..p_batch_count LOOP
      v_tries := 0;
      LOOP
        v_tries := v_tries + 1;
        v_new := '';
        FOR v_j IN 1..5 LOOP
          v_new := v_new || substr(v_alphabet, 1 + floor(random() * 62)::int, 1);
        END LOOP;
        INSERT INTO public.land_dollar_tokens (user_id, amount, short_code, status, is_active, assigned_sponsor_id, issued_date, created_at, notes)
        VALUES (COALESCE(v_sponsor, v_admin), 0, v_new, 'POOL', COALESCE(p_is_active, true), v_sponsor, NOW(), NOW(), 'admin_phase10_batch')
        ON CONFLICT (short_code) DO NOTHING
        RETURNING short_code INTO v_code;
        IF v_code IS NOT NULL THEN
          v_codes := array_append(v_codes, v_code);
          EXIT;
        END IF;
        EXIT WHEN v_tries >= 5;
      END LOOP;
    END LOOP;
    -- limpiar variable de loop reutilizada
    v_code := NULL;

  ELSE
    -- assign / activate / deactivate operan sobre un código existente
    IF v_code = '' THEN RAISE EXCEPTION 'SHORT_CODE_REQUIRED'; END IF;
    SELECT * INTO v_old FROM public.land_dollar_tokens WHERE short_code = v_code;
    IF NOT FOUND THEN RAISE EXCEPTION 'SHORT_CODE_NOT_FOUND: %', v_code; END IF;

    IF v_action = 'assign' THEN
      IF v_sponsor IS NULL THEN RAISE EXCEPTION 'SPONSOR_EMAIL_REQUIRED_FOR_ASSIGN'; END IF;
      UPDATE public.land_dollar_tokens SET assigned_sponsor_id = v_sponsor WHERE short_code = v_code;
    ELSIF v_action = 'activate' THEN
      UPDATE public.land_dollar_tokens SET is_active = true WHERE short_code = v_code;
    ELSIF v_action = 'deactivate' THEN
      UPDATE public.land_dollar_tokens SET is_active = false WHERE short_code = v_code;
    END IF;
    v_codes := ARRAY[v_code];
  END IF;

  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (v_admin, 'short_token', COALESCE(v_codes[1], 'batch'),
          CASE WHEN v_action IN ('activate','deactivate','assign') THEN to_jsonb(v_old) ELSE NULL END,
          jsonb_build_object('action', v_action, 'codes', to_jsonb(v_codes),
                             'sponsor_email', p_sponsor_email, 'is_active', p_is_active,
                             'urls', (SELECT jsonb_agg('https://www.reforest.al/' || c) FROM unnest(v_codes) c)));

  RETURN jsonb_build_object('ok', true, 'action', v_action, 'codes', to_jsonb(v_codes),
                            'count', array_length(v_codes, 1),
                            'urls', (SELECT jsonb_agg('https://www.reforest.al/' || c) FROM unnest(v_codes) c));
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_manage_short_token(text, text, text, boolean, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_manage_short_token(text, text, text, boolean, int) TO authenticated, service_role;

-- 8.3) admin_set_user_status(p_target_user_id, p_action, p_reason)
--      acciones: SUSPEND | ENABLE | SOFT_DELETE (anonimiza PII DSGVO, 0 borrados)
CREATE OR REPLACE FUNCTION public.admin_set_user_status(
  p_target_user_id uuid,
  p_action text,
  p_reason text DEFAULT ''
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_action text := upper(btrim(COALESCE(p_action, '')));
  v_old record;
BEGIN
  PERFORM public.require_admin();
  IF p_target_user_id IS NULL THEN RAISE EXCEPTION 'TARGET_USER_ID_REQUIRED'; END IF;
  IF v_action NOT IN ('SUSPEND', 'ENABLE', 'SOFT_DELETE') THEN RAISE EXCEPTION 'INVALID_ACTION: %', v_action; END IF;
  IF p_target_user_id = auth.uid() THEN RAISE EXCEPTION 'CANNOT_SELF_MODIFY'; END IF;

  SELECT to_jsonb(p.*) INTO v_old FROM public.profiles p WHERE p.id = p_target_user_id;
  IF v_old IS NULL THEN RAISE EXCEPTION 'USER_NOT_FOUND'; END IF;

  PERFORM set_config('app.bypass_profile_guard', 'on', true);

  IF v_action = 'SUSPEND' THEN
    UPDATE public.profiles SET is_suspended = true, last_active_at = NOW(), updated_at = NOW() WHERE id = p_target_user_id;
  ELSIF v_action = 'ENABLE' THEN
    UPDATE public.profiles SET is_suspended = false, last_active_at = NOW(), updated_at = NOW() WHERE id = p_target_user_id;
  ELSIF v_action = 'SOFT_DELETE' THEN
    -- Anonimización DSGVO/GDPR: PII a null/anon, contabilidad intacta (FKs sin romper)
    UPDATE public.profiles SET
      is_suspended = true,
      email = 'deleted-' || p_target_user_id::text || '@anon.reforest.al',
      name = 'Miembro eliminado',
      nickname = NULL,
      referral_code = 'deleted-' || left(p_target_user_id::text, 8),
      phone = NULL,
      city = NULL,
      country = NULL,
      avatar_url = NULL,
      bio = NULL,
      updated_at = NOW()
    WHERE id = p_target_user_id;
  END IF;

  PERFORM set_config('app.bypass_profile_guard', 'off', true);

  -- Bloqueo de login best-effort (auth.users solo accesible como owner postgres)
  BEGIN
    IF v_action IN ('SUSPEND', 'SOFT_DELETE') THEN
      UPDATE auth.users SET banned_until = NOW() + INTERVAL '100 years' WHERE id = p_target_user_id AND banned_until IS NULL;
    ELSIF v_action = 'ENABLE' THEN
      UPDATE auth.users SET banned_until = NULL WHERE id = p_target_user_id;
    END IF;
  EXCEPTION WHEN others THEN
    NULL; -- si auth schema no es accesible, is_suspended ya bloquea la operativa
  END;

  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'user_status', p_target_user_id::text, v_old,
          jsonb_build_object('action', v_action, 'reason', COALESCE(p_reason, ''), 'at', NOW()));

  RETURN jsonb_build_object('ok', true, 'user_id', p_target_user_id, 'action', v_action);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_set_user_status(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_user_status(uuid, text, text) TO authenticated, service_role;

-- 8.4) admin_grant_user_gift(p_target_user_id, p_gift_type, p_amount, p_reason)
--      gift_type: POINTS_SELF_REBATE | POINTS_NETWORK_BOUNTY | LAND_DOLLAR_CREDITS | RESERVED_DM2
CREATE OR REPLACE FUNCTION public.admin_grant_user_gift(
  p_target_user_id uuid,
  p_gift_type text,
  p_amount numeric,
  p_reason text
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_type text := upper(btrim(COALESCE(p_gift_type, '')));
  v_amount int;
  v_key text := 'admingift:' || p_target_user_id::text || ':' || gen_random_uuid()::text;
BEGIN
  PERFORM public.require_admin();
  IF p_target_user_id IS NULL THEN RAISE EXCEPTION 'TARGET_USER_ID_REQUIRED'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_target_user_id) THEN RAISE EXCEPTION 'USER_NOT_FOUND'; END IF;
  IF v_type NOT IN ('POINTS_SELF_REBATE', 'POINTS_NETWORK_BOUNTY', 'LAND_DOLLAR_CREDITS', 'RESERVED_DM2') THEN
    RAISE EXCEPTION 'INVALID_GIFT_TYPE: %', v_type;
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'AMOUNT_MUST_BE_POSITIVE'; END IF;
  v_amount := floor(p_amount)::int;

  IF v_type IN ('POINTS_SELF_REBATE', 'POINTS_NETWORK_BOUNTY') THEN
    -- Acredita en ic_ledger (lote LIFO positivo) + actualiza balance vía emit_ic oficial
    PERFORM public.emit_ic(
      p_target_user_id,
      v_amount,
      'admin_gift',
      jsonb_build_object('reason', COALESCE(p_reason, ''), 'granted_by', auth.uid(), 'gift_type', v_type),
      v_key,
      v_type
    );
  ELSIF v_type = 'LAND_DOLLAR_CREDITS' THEN
    PERFORM set_config('app.bypass_profile_guard', 'on', true);
    UPDATE public.profiles SET prepaid_ld_credits = prepaid_ld_credits + v_amount, last_active_at = NOW(), updated_at = NOW()
    WHERE id = p_target_user_id;
    PERFORM set_config('app.bypass_profile_guard', 'off', true);
  ELSIF v_type = 'RESERVED_DM2' THEN
    INSERT INTO public.quarterly_share_claims (user_id, dm2_claimed, quarter, status)
    VALUES (p_target_user_id, v_amount, to_char(NOW(), 'YYYY-"Q"Q'), 'RESERVED_QUARTERLY')
    ON CONFLICT DO NOTHING;
  END IF;

  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'user_gift', p_target_user_id::text, NULL,
          jsonb_build_object('gift_type', v_type, 'amount', v_amount, 'reason', COALESCE(p_reason, ''), 'at', NOW()));

  RETURN jsonb_build_object('ok', true, 'user_id', p_target_user_id, 'gift_type', v_type, 'amount', v_amount);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_grant_user_gift(uuid, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_grant_user_gift(uuid, text, numeric, text) TO authenticated, service_role;

-- 8.5) admin_grant_user_mission(p_target_user_id, p_mission_id, p_mode)
--      modo: UNLOCK | COMPLETE_AND_REWARD
CREATE OR REPLACE FUNCTION public.admin_grant_user_mission(
  p_target_user_id uuid,
  p_mission_id uuid,
  p_mode text
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_mode text := upper(btrim(COALESCE(p_mode, '')));
  v_m record;
  v_referrer uuid;
  v_reward int;
  v_key text := 'adminmission:' || p_target_user_id::text || ':' || p_mission_id::text || ':' || gen_random_uuid()::text;
BEGIN
  PERFORM public.require_admin();
  IF p_target_user_id IS NULL OR p_mission_id IS NULL THEN RAISE EXCEPTION 'USER_AND_MISSION_REQUIRED'; END IF;
  IF v_mode NOT IN ('UNLOCK', 'COMPLETE_AND_REWARD') THEN RAISE EXCEPTION 'INVALID_MODE: %', v_mode; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_target_user_id) THEN RAISE EXCEPTION 'USER_NOT_FOUND'; END IF;

  SELECT * INTO v_m FROM public.genesis_missions WHERE id = p_mission_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'MISSION_NOT_FOUND'; END IF;

  IF v_mode = 'UNLOCK' THEN
    -- Desbloqueo gratuito de misión avanzada para ese usuario
    INSERT INTO public.mission_unlock_log (user_id, mission_id, method, paid_points)
    VALUES (p_target_user_id, p_mission_id, 'FREE', 0)
    ON CONFLICT DO NOTHING;
  ELSE
    -- Marca completada (trigger XP auto_approved) + acredita puntos oficiales + eco al padrino
    v_reward := COALESCE(v_m.impact_credit_reward, 0)::int;
    INSERT INTO public.user_quest_responses (user_id, mission_id, response_data, is_correct, credits_awarded, review_status, earned_reputation)
    VALUES (p_target_user_id, p_mission_id, jsonb_build_object('admin_granted', true, 'by', auth.uid()), true,
            v_reward, 'auto_approved', COALESCE(v_m.reputation_reward, 0))
    ON CONFLICT DO NOTHING;

    IF v_reward > 0 THEN
      PERFORM public.emit_ic(p_target_user_id, v_reward, 'mission', 
        jsonb_build_object('mission_id', p_mission_id, 'title', v_m.title, 'via', 'admin_grant_user_mission', 'reason', ''),
        v_key, 'SELF_REBATE');
      SELECT referrer_id INTO v_referrer FROM public.profiles WHERE id = p_target_user_id;
      IF v_referrer IS NOT NULL AND COALESCE(v_m.referrer_reward, 0) > 0 THEN
        PERFORM public.emit_ic(v_referrer, COALESCE(v_m.referrer_reward, 0)::int, 'mission_referrer',
          jsonb_build_object('mission_id', p_mission_id, 'ahijado', p_target_user_id, 'via', 'admin_grant_user_mission'),
          v_key || '-ref', 'NETWORK_BOUNTY');
      END IF;
    END IF;
  END IF;

  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'user_mission', p_target_user_id::text || ':' || p_mission_id::text, NULL,
          jsonb_build_object('mode', v_mode, 'mission_title', v_m.title, 'reward', v_reward, 'at', NOW()));

  RETURN jsonb_build_object('ok', true, 'user_id', p_target_user_id, 'mission_id', p_mission_id, 'mode', v_mode, 'reward', v_reward);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_grant_user_mission(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_grant_user_mission(uuid, uuid, text) TO authenticated, service_role;

-- 8.6) admin_manage_user_subscription(p_target_user_id, p_action, p_plan_code, p_reason)
--      acción: ACTIVATE (plan explorador|guardian|campeon|paladin) | DEACTIVATE (reglas vigentes)
CREATE OR REPLACE FUNCTION public.admin_manage_user_subscription(
  p_target_user_id uuid,
  p_action text,
  p_plan_code text DEFAULT NULL,
  p_reason text DEFAULT ''
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_action text := upper(btrim(COALESCE(p_action, '')));
  v_plan_code text := lower(btrim(COALESCE(p_plan_code, '')));
  v_plan subscription_plan_type;
  v_plan_row record;
  v_sub record;
  v_unripe int;
  v_recycled int;
  v_keep_pct numeric;
BEGIN
  PERFORM public.require_admin();
  IF p_target_user_id IS NULL THEN RAISE EXCEPTION 'TARGET_USER_ID_REQUIRED'; END IF;
  IF v_action NOT IN ('ACTIVATE', 'DEACTIVATE') THEN RAISE EXCEPTION 'INVALID_ACTION: %', v_action; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_target_user_id) THEN RAISE EXCEPTION 'USER_NOT_FOUND'; END IF;

  IF v_action = 'ACTIVATE' THEN
    IF v_plan_code NOT IN ('explorador', 'guardian', 'campeon', 'paladin') THEN
      RAISE EXCEPTION 'INVALID_PLAN_CODE: explorador|guardian|campeon|paladin';
    END IF;
    SELECT * INTO v_plan_row FROM public.subscription_plans WHERE plan_code = v_plan_code AND is_active = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'PLAN_NOT_ACTIVE: %', v_plan_code; END IF;
    v_plan := v_plan_row.display_name::subscription_plan_type;

    -- Cancelar la activa previa del usuario (si la hay) y activar el nuevo plan
    SELECT * INTO v_sub FROM public.subscriptions
    WHERE user_id = p_target_user_id AND status::text = 'active'
      AND (end_date IS NULL OR end_date > NOW())
    ORDER BY start_date DESC LIMIT 1;
    IF FOUND THEN
      UPDATE public.subscriptions SET status = 'cancelled', end_date = NOW() WHERE id = v_sub.id;
    END IF;
    INSERT INTO public.subscriptions (user_id, plan_type, status, start_date)
    VALUES (p_target_user_id, v_plan, 'active', NOW());

    INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
    VALUES (auth.uid(), 'user_subscription', p_target_user_id::text,
            CASE WHEN FOUND THEN to_jsonb(v_sub) ELSE NULL END,
            jsonb_build_object('action', 'ACTIVATE', 'plan_code', v_plan_code, 'plan', v_plan::text,
                               'reason', COALESCE(p_reason, ''), 'at', NOW()));

    RETURN jsonb_build_object('ok', true, 'user_id', p_target_user_id, 'action', 'ACTIVATE',
                              'plan_code', v_plan_code, 'plan', v_plan::text);
  END IF;

  -- DEACTIVATE: aplica la Kündigungsbremse vigente (keep_pct de reglas) y cancela
  v_keep_pct := LEAST(100, GREATEST(0, COALESCE(public.get_rule_num('subscription_cancel_unripe_keep_pct'), 50)));
  SELECT * INTO v_sub FROM public.subscriptions
  WHERE user_id = p_target_user_id AND status::text = 'active'
    AND (end_date IS NULL OR end_date > NOW())
  ORDER BY start_date DESC LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'NO_ACTIVE_SUBSCRIPTION'; END IF;

  UPDATE public.subscriptions SET status = 'cancelled', end_date = NOW() WHERE id = v_sub.id;

  SELECT COALESCE(green_basket_points, 0) INTO v_unripe FROM public.financial_context_view WHERE user_id = p_target_user_id;
  v_recycled := FLOOR(COALESCE(v_unripe, 0) * (100 - v_keep_pct) / 100)::int;
  IF v_recycled > 0 THEN
    PERFORM public.internal_lifo_deduct(p_target_user_id, v_recycled, 'kuendigungsbremse_recycle',
      jsonb_build_object('sub', v_sub.id, 'keep_pct', v_keep_pct, 'via', 'admin_manage_user_subscription'));
    INSERT INTO public.pool_counter_financing_ledger (pool, amount_points, reason, related_user_id)
    VALUES ('TOPF_B', v_recycled, 'kuendigungsbremse_recycle_admin', p_target_user_id);
  END IF;

  INSERT INTO public.admin_config_audit_log (admin_user_id, entity_type, entity_key, old_value, new_value)
  VALUES (auth.uid(), 'user_subscription', p_target_user_id::text, to_jsonb(v_sub),
          jsonb_build_object('action', 'DEACTIVATE', 'keep_pct', v_keep_pct,
                             'unripe_recycled_to_topf_b', v_recycled, 'reason', COALESCE(p_reason, ''), 'at', NOW()));

  RETURN jsonb_build_object('ok', true, 'user_id', p_target_user_id, 'action', 'DEACTIVATE',
                            'subscription_id', v_sub.id, 'keep_pct', v_keep_pct, 'unripe_recycled', v_recycled);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_manage_user_subscription(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_manage_user_subscription(uuid, text, text, text) TO authenticated, service_role;
