-- ============================================================
-- EA5 — Ciclo de vida de notificaciones (usuario + admin) y
--       broadcast admin a la campana. Idempotente y no invasiva:
--       0 DROP destructivos; no se tocan los 6 RPCs monetarios.
--       Trigger functions SECURITY DEFINER con SET search_path = public
--       que leen phase_mode en vivo desde system_rules_config.
--       Deduplicación segura vía metadata.dedupe_key (ventana 10 min).
-- ============================================================

-- ------------------------------------------------------------
-- 1) Helper de fase (server-only)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ea5_phase_mode()
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    (SELECT json_value #>> '{}' FROM public.system_rules_config WHERE rule_key = 'phase_mode'),
    'early_access'
  );
$$;
REVOKE ALL ON FUNCTION public.ea5_phase_mode() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ea5_phase_mode() TO service_role;

-- ------------------------------------------------------------
-- 2) Inserción deduplicada en public.notifications (server-only)
--    Columnas reales de notifications: id, user_id, title, message,
--    notification_type, metadata, related_action_id, related_user_id,
--    is_read, created_at.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ea5_notify(
  p_user_id uuid,
  p_title text,
  p_message text,
  p_type text,
  p_metadata jsonb
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_dedupe text := COALESCE(p_metadata ->> 'dedupe_key', '');
  v_type text := COALESCE(NULLIF(btrim(COALESCE(p_type, '')), ''), 'system');
BEGIN
  IF v_dedupe <> '' AND EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.user_id = p_user_id
      AND n.notification_type = v_type
      AND n.metadata ->> 'dedupe_key' = v_dedupe
      AND n.created_at > NOW() - INTERVAL '10 minutes'
  ) THEN
    RETURN;
  END IF;
  INSERT INTO public.notifications (user_id, title, message, notification_type, metadata)
  VALUES (p_user_id, p_title, p_message, v_type, COALESCE(p_metadata, '{}'::jsonb));
END;
$fn$;
REVOKE ALL ON FUNCTION public.ea5_notify(uuid, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ea5_notify(uuid, text, text, text, jsonb) TO service_role;

-- ------------------------------------------------------------
-- 3) Trigger functions
-- ------------------------------------------------------------

-- 3.1) profiles INSERT: bienvenida al registro (copy EA vs. producción)
--      + nuevo aliado en Red Micelio G1–G4 (padrino y ancestros vía
--      profiles.referrer_id, que es la arista que alimenta myzel_network)
CREATE OR REPLACE FUNCTION public.ea5_trg_fn_profile_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_ea boolean := public.ea5_phase_mode() = 'early_access';
  v_anc uuid;
  v_deg int := 1;
  v_handle text;
BEGIN
  IF v_ea THEN
    PERFORM public.ea5_notify(NEW.id, 'notifications.ea5.welcome.title', 'notifications.ea5.welcome.msg_ea', 'welcome',
      jsonb_build_object('route', '/dashboard/quests', 'dedupe_key', 'welcome:' || NEW.id::text));
  ELSE
    PERFORM public.ea5_notify(NEW.id, 'notifications.ea5.welcome.title', 'notifications.ea5.welcome.msg_prod', 'welcome',
      jsonb_build_object('route', '/dashboard/quests', 'dedupe_key', 'welcome:' || NEW.id::text));
  END IF;

  IF NEW.referrer_id IS NOT NULL THEN
    v_anc := NEW.referrer_id;
    v_handle := COALESCE(NULLIF(btrim(COALESCE(NEW.referral_code, '')), ''), 'miembro');
    WHILE v_anc IS NOT NULL AND v_deg <= 4 LOOP
      PERFORM public.ea5_notify(v_anc, 'notifications.ea5.ally.title', 'notifications.ea5.ally.msg', 'myzel',
        jsonb_build_object('route', '/dashboard/myzel', 'degree', v_deg, 'handle', v_handle, 'peer', NEW.id,
          'dedupe_key', 'ally:' || v_anc::text || ':' || NEW.id::text));
      SELECT p.referrer_id INTO v_anc FROM public.profiles p WHERE p.id = v_anc;
      v_deg := v_deg + 1;
    END LOOP;
  END IF;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.ea5_trg_fn_profile_insert() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ea5_trg_fn_profile_insert() TO service_role;

-- 3.2) profiles UPDATE: subida de Nivel XP (profiles.xp es la fuente única;
--      nivel vía xp_level_thresholds, igual que el motor existente)
CREATE OR REPLACE FUNCTION public.ea5_trg_fn_profile_xp_update()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_old int;
  v_new int;
BEGIN
  IF OLD.xp IS DISTINCT FROM NEW.xp THEN
    SELECT COALESCE((SELECT level FROM public.xp_level_thresholds WHERE xp_required <= COALESCE(OLD.xp, 0) ORDER BY xp_required DESC LIMIT 1), 1) INTO v_old;
    SELECT COALESCE((SELECT level FROM public.xp_level_thresholds WHERE xp_required <= COALESCE(NEW.xp, 0) ORDER BY xp_required DESC LIMIT 1), 1) INTO v_new;
    IF v_new > v_old THEN
      PERFORM public.ea5_notify(NEW.id, 'notifications.ea5.levelup.title', 'notifications.ea5.levelup.msg', 'level_up',
        jsonb_build_object('route', '/dashboard/skilltree', 'level', v_new,
          'dedupe_key', 'level_up:' || NEW.id::text || ':' || v_new::text));
    END IF;
  END IF;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.ea5_trg_fn_profile_xp_update() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ea5_trg_fn_profile_xp_update() TO service_role;

-- 3.3) cofounder_waitlist INSERT: confirmación al usuario + alerta admin_alert
CREATE OR REPLACE FUNCTION public.ea5_trg_fn_cofounder_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
  PERFORM public.ea5_notify(NEW.user_id, 'notifications.ea5.cofounder.title', 'notifications.ea5.cofounder.msg', 'cofounder',
    jsonb_build_object('route', '/dashboard/cofounders', 'dedupe_key', 'cofounder:' || NEW.user_id::text));
  INSERT INTO public.notifications (user_id, title, message, notification_type, metadata)
  SELECT p.id, 'notifications.ea5.admin.new_cofounder.title', 'notifications.ea5.admin.new_cofounder.msg', 'admin_alert',
         jsonb_build_object('route', '/admin', 'waitlist_id', NEW.id, 'dedupe_key', 'admin_cofounder:' || NEW.id::text)
  FROM public.profiles p
  WHERE p.role = 'admin'
    AND NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.user_id = p.id
        AND n.notification_type = 'admin_alert'
        AND n.metadata ->> 'dedupe_key' = 'admin_cofounder:' || NEW.id::text
    );
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.ea5_trg_fn_cofounder_insert() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ea5_trg_fn_cofounder_insert() TO service_role;

-- 3.4) Producción 1-clic ready: tramos / cuotas (retiros SEPA) / estados de P
--      Solo notifican cuando phase_mode = 'production' (en EA los cobros están
--      bloqueados por internal_assert_production_payments y no hay filas nuevas)
CREATE OR REPLACE FUNCTION public.ea5_trg_fn_tranche_status()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
  IF public.ea5_phase_mode() <> 'production' THEN RETURN NEW; END IF;
  IF NEW.status IN ('SUBSCRIBED_PENDING_PAYMENT', 'ACTIVE', 'PAUSED', 'IN_DEFAULT', 'PAID_IN_FULL') THEN
    PERFORM public.ea5_notify(NEW.user_id, 'notifications.ea5.tranche.title', 'notifications.ea5.tranche.msg', 'tranche',
      jsonb_build_object('route', '/dashboard/tranches', 'status', NEW.status,
        'dedupe_key', 'tranche:' || NEW.id::text || ':' || NEW.status));
  END IF;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.ea5_trg_fn_tranche_status() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ea5_trg_fn_tranche_status() TO service_role;

CREATE OR REPLACE FUNCTION public.ea5_trg_fn_installment_paid()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid;
BEGIN
  IF public.ea5_phase_mode() <> 'production' THEN RETURN NEW; END IF;
  IF NEW.status = 'PAID' AND OLD.status IS DISTINCT FROM NEW.status THEN
    SELECT t.user_id INTO v_uid FROM public.participation_tranches t WHERE t.id = NEW.tranche_id;
    IF v_uid IS NOT NULL THEN
      PERFORM public.ea5_notify(v_uid, 'notifications.ea5.tranche.title', 'notifications.ea5.tranche.msg', 'tranche',
        jsonb_build_object('route', '/dashboard/tranches', 'status', NEW.status,
          'dedupe_key', 'installment:' || NEW.id::text));
    END IF;
  END IF;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.ea5_trg_fn_installment_paid() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ea5_trg_fn_installment_paid() TO service_role;

CREATE OR REPLACE FUNCTION public.ea5_trg_fn_plot_state()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
  IF public.ea5_phase_mode() <> 'production' THEN RETURN NEW; END IF;
  IF OLD.state IS DISTINCT FROM NEW.state THEN
    PERFORM public.ea5_notify(NEW.user_id, 'notifications.ea5.tranche.title', 'notifications.ea5.tranche.msg', 'wallet',
      jsonb_build_object('route', '/dashboard/wallet', 'status', NEW.state,
        'dedupe_key', 'plot:' || NEW.id::text || ':' || NEW.state));
  END IF;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.ea5_trg_fn_plot_state() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ea5_trg_fn_plot_state() TO service_role;

-- ------------------------------------------------------------
-- 4) Creación idempotente de triggers (guardada por existencia
--    de tabla y de trigger; 0 DROP)
-- ------------------------------------------------------------
DO $$ BEGIN
  IF to_regclass('public.profiles') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ea5_profile_insert_notify') THEN
      EXECUTE 'CREATE TRIGGER ea5_profile_insert_notify AFTER INSERT ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.ea5_trg_fn_profile_insert()';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ea5_profile_xp_level_notify') THEN
      EXECUTE 'CREATE TRIGGER ea5_profile_xp_level_notify AFTER UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.ea5_trg_fn_profile_xp_update()';
    END IF;
  END IF;
  IF to_regclass('public.cofounder_waitlist') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ea5_cofounder_insert_notify') THEN
      EXECUTE 'CREATE TRIGGER ea5_cofounder_insert_notify AFTER INSERT ON public.cofounder_waitlist FOR EACH ROW EXECUTE FUNCTION public.ea5_trg_fn_cofounder_insert()';
    END IF;
  END IF;
  IF to_regclass('public.participation_tranches') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ea5_tranche_status_notify') THEN
      EXECUTE 'CREATE TRIGGER ea5_tranche_status_notify AFTER INSERT OR UPDATE OF status ON public.participation_tranches FOR EACH ROW EXECUTE FUNCTION public.ea5_trg_fn_tranche_status()';
    END IF;
  END IF;
  IF to_regclass('public.tranche_installments') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ea5_installment_paid_notify') THEN
      EXECUTE 'CREATE TRIGGER ea5_installment_paid_notify AFTER UPDATE OF status ON public.tranche_installments FOR EACH ROW EXECUTE FUNCTION public.ea5_trg_fn_installment_paid()';
    END IF;
  END IF;
  IF to_regclass('public.p_lots') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ea5_plot_state_notify') THEN
      EXECUTE 'CREATE TRIGGER ea5_plot_state_notify AFTER UPDATE OF state ON public.p_lots FOR EACH ROW EXECUTE FUNCTION public.ea5_trg_fn_plot_state()';
    END IF;
  END IF;
END $$;

-- ------------------------------------------------------------
-- 5) Realtime de notificaciones + lectura admin (RLS, guarded)
-- ------------------------------------------------------------
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables pt
    WHERE pt.pubname = 'supabase_realtime' AND pt.schemaname = 'public' AND pt.tablename = 'notifications'
  ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications';
  END IF;
END $$;

DO $$ BEGIN
  IF to_regclass('public.notifications') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'notifications' AND policyname = 'notifications_admin_select') THEN
    EXECUTE 'CREATE POLICY "notifications_admin_select" ON public.notifications FOR SELECT TO authenticated USING (public.is_admin())';
  END IF;
END $$;

-- ------------------------------------------------------------
-- 6) RPC admin: broadcast a la campana de todos los usuarios o
--    solo a los inscritos en cofounder_waitlist.
--    Estrictamente admin (profiles.role = 'admin' vía is_admin()).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_broadcast_notification(
  p_title text,
  p_message text,
  p_audience text DEFAULT 'all',
  p_route text DEFAULT '/dashboard'
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_count int := 0;
  v_aud text := COALESCE(NULLIF(btrim(COALESCE(p_audience, '')), ''), 'all');
  v_route text := COALESCE(NULLIF(btrim(COALESCE(p_route, '')), ''), '/dashboard');
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'INSUFFICIENT_PRIVILEGE: admin role required' USING ERRCODE = '42501';
  END IF;
  IF p_title IS NULL OR btrim(p_title) = '' OR p_message IS NULL OR btrim(p_message) = '' THEN
    RAISE EXCEPTION 'TITLE_MESSAGE_REQUIRED';
  END IF;
  IF v_aud = 'cofounders' THEN
    INSERT INTO public.notifications (user_id, title, message, notification_type, metadata)
    SELECT cw.user_id, p_title, p_message, 'admin_broadcast', jsonb_build_object('route', v_route, 'audience', v_aud)
    FROM public.cofounder_waitlist cw;
  ELSE
    INSERT INTO public.notifications (user_id, title, message, notification_type, metadata)
    SELECT p.id, p_title, p_message, 'admin_broadcast', jsonb_build_object('route', v_route, 'audience', 'all')
    FROM public.profiles p;
  END IF;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN jsonb_build_object('status', 'ok', 'inserted', v_count, 'audience', v_aud, 'route', v_route);
END;
$fn$;
REVOKE ALL ON FUNCTION public.admin_broadcast_notification(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_broadcast_notification(text, text, text, text) TO authenticated, service_role;
