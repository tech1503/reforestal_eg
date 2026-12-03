-- ============================================================
-- 20261201080000_c1_clean_new_user_signup_and_invite_edge.sql
-- FASE C1 — Alta 100 % FGO para usuarios nuevos:
--   1) handle_new_user: profiles.nickname SIEMPRE poblado y
--      sincronizado con profiles.referral_code y con el short_code
--      activo de land_dollar_tokens desde la creación de la cuenta.
--   2) Arista simétrica P2P automática en mycelium_edges cuando el
--      registro trae código de invitación válido (referrer_id):
--      LEAST/GREATEST, origin 'INVITE', status ACTIVE/PENDING según
--      tope G1 del invitador, ON CONFLICT DO NOTHING y 0 P por
--      invitación (estricto cumplimiento FGO).
--   3) complete_onboarding: re-sincroniza nickname/referral_code/
--      short_code y asegura la arista INVITE (idempotente).
--   4) Trigger AFTER en profiles (referrer_id) cubre el flujo
--      complete_step3_rooting del primer inicio de sesión.
--   5) Lectura admin (is_admin) de las Dos Cajas para el overview.
--
-- Reglas: idempotente (IF NOT EXISTS / OR REPLACE / ON CONFLICT /
--   guards), sin BOM, sin BEGIN/COMMIT (el runner envuelve la
--   migración), CERO DROP TABLE. PROHIBIDO puentear desde ic_ledger
--   o user_xp: el sistema opera 100 % sobre tablas FGO nuevas.
--   Intocables: resolve_qr_code, generate-wallet-pass, rutas QR
--   https://www.reforest.al.
-- ============================================================

-- ------------------------------------------------------------
-- 1) HELPERS INTERNOS (service_role / definer; 0 P por invitación)
-- ------------------------------------------------------------

-- 1.1) Arista INVITE simétrica idempotente. Jamás emite P: no toca
--      p_lots ni p_ledger_events (línea roja FGO).
CREATE OR REPLACE FUNCTION public.internal_insert_invite_edge(p_user_id uuid, p_inviter_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_lo uuid;
  v_hi uuid;
  v_status text;
BEGIN
  IF p_user_id IS NULL OR p_inviter_id IS NULL OR p_user_id = p_inviter_id THEN
    RETURN jsonb_build_object('ok', true, 'skipped', true, 'points_emitted', 0);
  END IF;
  v_lo := LEAST(p_user_id, p_inviter_id);
  v_hi := GREATEST(p_user_id, p_inviter_id);
  v_status := CASE WHEN public.internal_degree1_count(p_inviter_id) < public.get_max_degree1_contacts(p_inviter_id)
                   THEN 'ACTIVE' ELSE 'PENDING' END;
  INSERT INTO public.mycelium_edges (user_low_id, user_high_id, origin, status, activated_at)
  VALUES (v_lo, v_hi, 'INVITE', v_status, CASE WHEN v_status = 'ACTIVE' THEN NOW() ELSE NULL END)
  ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('ok', true, 'user_id', p_user_id, 'inviter_id', p_inviter_id,
    'user_low_id', v_lo, 'user_high_id', v_hi, 'origin', 'INVITE', 'status', v_status,
    'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.internal_insert_invite_edge(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_insert_invite_edge(uuid, uuid) TO service_role;

-- 1.2) Sincroniza el short_code ACTIVO del Land-Dollar con el código
--      del socio (nickname/referral_code). Idempotente; amount siempre 0.
CREATE OR REPLACE FUNCTION public.internal_sync_land_dollar_short_code(p_user_id uuid, p_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_code text := btrim(COALESCE(p_code, ''));
  v_action text := 'skipped';
BEGIN
  IF p_user_id IS NULL OR v_code = '' THEN
    RETURN jsonb_build_object('ok', true, 'action', 'skipped', 'points_emitted', 0);
  END IF;
  IF EXISTS (SELECT 1 FROM public.land_dollar_tokens WHERE user_id = p_user_id AND short_code = v_code) THEN
    RETURN jsonb_build_object('ok', true, 'action', 'already_synced', 'short_code', v_code, 'points_emitted', 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.land_dollar_tokens WHERE user_id = p_user_id)
     AND NOT EXISTS (SELECT 1 FROM public.land_dollar_tokens WHERE short_code = v_code) THEN
    INSERT INTO public.land_dollar_tokens (user_id, amount, short_code, status, is_active, issued_date, created_at)
    VALUES (p_user_id, 0, v_code, 'active', true, NOW(), NOW())
    ON CONFLICT DO NOTHING;
    v_action := 'created';
  ELSIF EXISTS (SELECT 1 FROM public.land_dollar_tokens WHERE user_id = p_user_id AND is_active = true)
     AND NOT EXISTS (SELECT 1 FROM public.land_dollar_tokens WHERE short_code = v_code) THEN
    -- best-effort: el guard de escritura puede fijar short_code = OLD para roles no privilegiados
    UPDATE public.land_dollar_tokens SET short_code = v_code, status = 'active', is_active = true
    WHERE user_id = p_user_id AND is_active = true AND short_code <> v_code;
    v_action := 'renamed';
  END IF;
  RETURN jsonb_build_object('ok', true, 'action', v_action, 'user_id', p_user_id, 'short_code', v_code, 'points_emitted', 0);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.internal_sync_land_dollar_short_code(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_sync_land_dollar_short_code(uuid, text) TO service_role;

-- ------------------------------------------------------------
-- 2) TRIGGER EN profiles: arista INVITE cuando referrer_id se fija
--    (cubre complete_step3_rooting en el primer inicio de sesión)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_profile_referrer_edge()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
  IF NEW.referrer_id IS NOT NULL AND NEW.referrer_id <> NEW.id
     AND (TG_OP = 'INSERT' OR NEW.referrer_id IS DISTINCT FROM OLD.referrer_id) THEN
    PERFORM public.internal_insert_invite_edge(NEW.id, NEW.referrer_id);
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.handle_profile_referrer_edge() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_profiles_mycelium_invite_edge ON public.profiles;
CREATE TRIGGER trg_profiles_mycelium_invite_edge
  AFTER INSERT OR UPDATE OF referrer_id ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.handle_profile_referrer_edge();

-- ------------------------------------------------------------
-- 3) handle_new_user — alta 100 % conectada (nickname siempre poblado)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_nick text;
  v_invite text;
  v_inviter uuid;
  v_code text;
  v_attempts int := 0;
BEGIN
  -- nickname desde metadata (referral_code / nickname); si falta o está
  -- cogido, se genera uno único (lower alnum, índice único en lower(nickname))
  v_nick := lower(regexp_replace(COALESCE(NULLIF(btrim(COALESCE(new.raw_user_meta_data->>'referral_code', new.raw_user_meta_data->>'nickname')), '')), '[^a-z0-9]', '', 'g'));
  WHILE (v_nick = '' OR length(v_nick) < 3 OR EXISTS (SELECT 1 FROM public.profiles p WHERE lower(p.nickname) = v_nick AND p.id <> new.id))
        AND v_attempts < 5 LOOP
    v_nick := 'socio' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
    v_attempts := v_attempts + 1;
  END LOOP;

  -- código de invitación válido (nickname/QR/uuid de otro socio) en metadata
  v_invite := btrim(COALESCE(
    new.raw_user_meta_data->>'invite_code',
    new.raw_user_meta_data->>'referrer_code',
    new.raw_user_meta_data->>'sponsor_code',
    new.raw_user_meta_data->>'ref',
    ''
  ));
  IF v_invite <> '' THEN
    IF v_invite ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      SELECT p.id INTO v_inviter FROM public.profiles p WHERE p.id = v_invite::uuid;
    ELSE
      SELECT p.id INTO v_inviter FROM public.profiles p
      WHERE lower(btrim(p.nickname)) = lower(v_invite) OR lower(btrim(p.referral_code)) = lower(v_invite)
      ORDER BY (lower(btrim(p.nickname)) = lower(v_invite)) DESC, p.created_at ASC
      LIMIT 1;
    END IF;
    IF v_inviter = new.id THEN v_inviter := NULL; END IF;
  END IF;

  INSERT INTO public.profiles (id, email, name, role, referral_code, nickname, referrer_id, created_at, updated_at)
  VALUES (
    new.id,
    new.email,
    COALESCE(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', new.email),
    'user',
    v_nick,
    v_nick,
    v_inviter,
    NOW(),
    NOW()
  )
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    name = EXCLUDED.name,
    nickname = COALESCE(NULLIF(profiles.nickname, ''), NULLIF(profiles.referral_code, ''), EXCLUDED.nickname),
    referral_code = COALESCE(NULLIF(profiles.referral_code, ''), NULLIF(profiles.nickname, ''), EXCLUDED.referral_code),
    referrer_id = COALESCE(profiles.referrer_id, EXCLUDED.referrer_id),
    updated_at = NOW();

  -- short_code activo del Land-Dollar sincronizado con el nickname
  -- (best-effort aquí: el guard de land_dollar_tokens puede exigir
  --  contexto autenticado; complete_onboarding lo reintenta sí o sí)
  SELECT COALESCE(NULLIF(btrim(nickname), ''), NULLIF(btrim(referral_code), '')) INTO v_code
  FROM public.profiles WHERE id = new.id;
  BEGIN
    PERFORM public.internal_sync_land_dollar_short_code(new.id, v_code);
  EXCEPTION WHEN others THEN
    NULL;
  END;

  -- arista INVITE simétrica automática si hay invitación válida (0 P);
  -- el trigger AFTER de profiles también la asegura vía referrer_id
  IF v_inviter IS NOT NULL THEN
    PERFORM public.internal_insert_invite_edge(new.id, v_inviter);
  END IF;

  RETURN new;
END $fn$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ------------------------------------------------------------
-- 4) complete_onboarding — misma firma; re-sincroniza identidad FGO
--    y asegura la arista INVITE (idempotente, 1 sola recompensa)
-- ------------------------------------------------------------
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
    v_claimed boolean;
    v_reserved_dm2 int;
    v_points_per_dm2 int;
    v_reward_p numeric;
    v_reward_xp numeric;
    v_mpp bigint;
    v_micro_p bigint;
    v_f numeric;
    v_xp int;
    v_lot jsonb;
    v_code text;
    v_referrer uuid;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'AUTH_REQUIRED';
    END IF;

    -- C1: nickname siempre poblado y sincronizado con referral_code
    -- (solo rellena vacíos; jamás pisa valores existentes)
    SELECT COALESCE(NULLIF(btrim(nickname), ''), NULLIF(btrim(referral_code), '')) INTO v_code
    FROM public.profiles WHERE id = v_uid;
    v_code := lower(regexp_replace(COALESCE(v_code, ''), '[^a-z0-9]', '', 'g'));
    IF v_code = '' OR length(v_code) < 3 THEN
        v_code := 'socio' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
    END IF;
    PERFORM set_config('app.bypass_profile_guard', 'on', true);
    UPDATE public.profiles
    SET nickname = COALESCE(NULLIF(btrim(nickname), ''), v_code),
        referral_code = COALESCE(NULLIF(btrim(referral_code), ''), v_code),
        updated_at = NOW()
    WHERE id = v_uid
      AND (COALESCE(NULLIF(btrim(nickname), ''), '') = '' OR COALESCE(btrim(referral_code), '') = '');
    PERFORM set_config('app.bypass_profile_guard', 'off', true);

    -- C1: short_code activo del Land-Dollar sincronizado con el nickname
    SELECT COALESCE(NULLIF(btrim(nickname), ''), NULLIF(btrim(referral_code), '')) INTO v_code
    FROM public.profiles WHERE id = v_uid;
    PERFORM public.internal_sync_land_dollar_short_code(v_uid, v_code);

    -- C1: arista INVITE simétrica automática si el registro trae código
    -- de invitación válido (referrer_id fijado por complete_step3_rooting);
    -- 0 P por invitación (estricto cumplimiento FGO)
    SELECT referrer_id INTO v_referrer FROM public.profiles WHERE id = v_uid;
    IF v_referrer IS NOT NULL AND v_referrer <> v_uid THEN
        PERFORM public.internal_insert_invite_edge(v_uid, v_referrer);
    END IF;

    -- Idempotencia FGO: 1 sola recompensa de perfil por usuario,
    -- anclada al flag de profiles y al ledger de 4 estados.
    SELECT COALESCE(p.profile_bonus_claimed, false)
        OR EXISTS (SELECT 1 FROM public.p_lots WHERE user_id = v_uid AND source_type = 'PROFILE_COMPLETION')
      INTO v_claimed
      FROM public.profiles p WHERE p.id = v_uid;
    v_claimed := COALESCE(v_claimed, false);

    IF v_claimed THEN
        RETURN jsonb_build_object(
            'status', 'duplicate',
            'user_id', v_uid,
            'source_type', 'PROFILE_COMPLETION',
            'profile_bonus_claimed', true,
            'xp', COALESCE((SELECT xp FROM public.profiles WHERE id = v_uid), 0)
        );
    END IF;

    -- Reserva fiduciaria del dm² inicial (idempotente; NO es recompensa P del usuario)
    v_reserved_dm2 := GREATEST(0, COALESCE(public.get_rule_num('day1_initial_reserved_dm2'), 1)::int);
    v_points_per_dm2 := GREATEST(1, COALESCE(public.get_rule_num('points_per_dm2'), 100)::int);
    IF v_reserved_dm2 > 0 AND NOT EXISTS (
        SELECT 1 FROM public.pool_counter_financing_ledger
        WHERE related_user_id = v_uid AND reason LIKE 'seedling_reserve_%'
    ) THEN
        INSERT INTO public.pool_counter_financing_ledger (pool, amount_points, reason, related_user_id)
        VALUES ('TOPF_B', v_reserved_dm2 * v_points_per_dm2, 'seedling_reserve_' || v_reserved_dm2 || 'dm2', v_uid);
    END IF;

    -- Etapa fiduciaria del prospecto (server-only; el default ya es SEEDLING_PROSPECT)
    PERFORM set_config('app.bypass_profile_guard', 'on', true);
    UPDATE public.profiles
    SET membership_stage = CASE WHEN membership_stage IS NULL OR btrim(membership_stage) = ''
                                 THEN 'SEEDLING_PROSPECT' ELSE membership_stage END,
        last_active_at = NOW()
    WHERE id = v_uid;
    PERFORM set_config('app.bypass_profile_guard', 'off', true);

    -- Cero hardcode: recompensas leídas de system_rules_config
    v_reward_p  := GREATEST(0, COALESCE(public.get_rule_num('fgo_profile_complete_reward_p'), 0));
    v_reward_xp := GREATEST(0, COALESCE(public.get_rule_num('fgo_profile_complete_reward_xp'), 0));
    v_mpp := COALESCE(public.get_rule_num('fgo_micro_p_per_p'), 1000)::bigint;
    v_micro_p := (v_reward_p * v_mpp)::bigint;

    -- P exclusivamente en el ledger de 4 estados: UNMATURED 30 días, sin multiplicador sobre P
    IF v_micro_p > 0 THEN
        v_lot := public.internal_issue_p_lot(v_uid, v_micro_p, 'PROFILE_COMPLETION', NULL, true);
    END IF;

    -- XP con el multiplicador aditivo vigente: ROUND(base_xp * F_eff); D_Myzel vuelve al 100 %
    SELECT COALESCE((public.get_effective_xp_multiplier(v_uid) ->> 'f_eff')::numeric, 1) INTO v_f;
    v_xp := ROUND(v_reward_xp * v_f)::int;

    PERFORM set_config('app.bypass_profile_guard', 'on', true);
    UPDATE public.profiles
    SET xp = COALESCE(xp, 0) + v_xp,
        profile_bonus_claimed = true,
        last_qualified_activity_at = NOW()
    WHERE id = v_uid;
    PERFORM set_config('app.bypass_profile_guard', 'off', true);

    RETURN jsonb_build_object(
        'status', 'ok',
        'user_id', v_uid,
        'source_type', 'PROFILE_COMPLETION',
        'idempotency_key', COALESCE(NULLIF(btrim(COALESCE(p_idempotency_key, '')), ''), 'profile_completion:' || v_uid::text),
        'reserved_dm2', v_reserved_dm2,
        'points_reserved', v_reserved_dm2 * v_points_per_dm2,
        'reward_p', v_reward_p,
        'micro_p', v_micro_p,
        'lot', v_lot,
        'base_xp', v_reward_xp,
        'f_eff', v_f,
        'xp_awarded', v_xp,
        'profile_bonus_claimed', true,
        'xp', COALESCE((SELECT xp FROM public.profiles WHERE id = v_uid), 0),
        'points_emitted', v_reward_p
    );
END;
$onboarding$;

REVOKE ALL ON FUNCTION public.complete_onboarding(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_onboarding(text) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 5) LECTURA ADMIN DE LAS DOS CAJAS (overview 100 % FGO en vivo)
-- ------------------------------------------------------------
GRANT SELECT ON public.community_pool_ledger, public.welcome_sponsorship_pool TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'community_pool_ledger' AND policyname = 'community_pool_ledger_select_admin') THEN
    EXECUTE 'CREATE POLICY "community_pool_ledger_select_admin" ON public.community_pool_ledger FOR SELECT TO authenticated USING (public.is_admin())';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'welcome_sponsorship_pool' AND policyname = 'welcome_sponsorship_pool_select_admin') THEN
    EXECUTE 'CREATE POLICY "welcome_sponsorship_pool_select_admin" ON public.welcome_sponsorship_pool FOR SELECT TO authenticated USING (public.is_admin())';
  END IF;
END $$;
