-- ============================================================
-- 20261201110000_c6_dynamic_invite_attribution_handoff.sql
-- FASE C6 — Vinculación dinámica de invitación extremo a extremo
-- (/:code → Golden Hour → Genesis → alta → mycelium_edges):
--   1) internal_resolve_invite_host: resuelve el anfitrión de forma
--      case-insensitive por profiles.nickname, profiles.referral_code
--      o land_dollar_tokens.short_code (status = 'active'); también por UUID.
--   2) handle_new_user: la metadata del alta (invite_code / referrer_code /
--      sponsor_code / ref) se resuelve con el helper (incluye short_code).
--   3) complete_onboarding(p_idempotency_key, p_invite_code): parámetro
--      opcional nuevo; fija referrer_id (inmutable, sin auto-conexión) y
--      asegura la arista INVITE simétrica (0 P).
--   4) complete_step3_rooting(..., p_invite_code): overload opcional que
--      resuelve el código, fija referrer_id + arista y delega en la firma
--      de 4 parámetros ya desplegada.
--   5) Backfills 100 % genéricos (sin usernames/emails/UUIDs concretos):
--      nickname = referral_code donde nickname IS NULL; aristas INVITE
--      (LEAST/GREATEST, origin 'INVITE', estado dinámico según
--      get_max_degree1_contacts, 0 P) para usuarios con referrer_id o con
--      código de invitación en auth.users.raw_user_meta_data que aún no
--      tengan arista en mycelium_edges.
--
-- Reglas: idempotente, sin BOM, sin BEGIN/COMMIT, sin DROP TABLE, 0 P por
-- invitación, 0 tablas legacy (ic_ledger / user_xp / subscriptions),
-- SECURITY DEFINER con SET search_path = public, identidad vía auth.uid(),
-- sin auto-conexión (inviter_id <> uid), RLS estricto en mycelium_edges.
-- ============================================================

-- ------------------------------------------------------------
-- 0) RLS estricto reafirmado (idempotente)
-- ------------------------------------------------------------
ALTER TABLE public.mycelium_edges ENABLE ROW LEVEL SECURITY;

-- ------------------------------------------------------------
-- 1) Helper interno: resolver anfitrión de un código de invitación
--    (case-insensitive: nickname / referral_code / short_code activo)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.internal_resolve_invite_host(p_code text)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_code text := btrim(COALESCE(p_code, ''));
  v_host uuid;
BEGIN
  IF v_code = '' THEN RETURN NULL; END IF;

  -- UUID directo de socio
  IF v_code ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT p.id INTO v_host FROM public.profiles p WHERE p.id = v_code::uuid;
    RETURN v_host;
  END IF;

  -- nickname / referral_code (case-insensitive)
  SELECT p.id INTO v_host
  FROM public.profiles p
  WHERE lower(btrim(p.nickname)) = lower(v_code)
     OR lower(btrim(p.referral_code)) = lower(v_code)
  ORDER BY (lower(btrim(p.nickname)) = lower(v_code)) DESC, p.created_at ASC
  LIMIT 1;

  -- short_code activo del Land-Dollar (billete físico / QR)
  IF v_host IS NULL THEN
    SELECT t.user_id INTO v_host
    FROM public.land_dollar_tokens t
    WHERE t.status = 'active'
      AND lower(btrim(t.short_code)) = lower(v_code)
    ORDER BY t.created_at ASC
    LIMIT 1;
  END IF;

  RETURN v_host;
END $fn$;
REVOKE EXECUTE ON FUNCTION public.internal_resolve_invite_host(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_resolve_invite_host(text) TO service_role;

-- ------------------------------------------------------------
-- 2) handle_new_user — alta 100 % FGO; la invitación de la metadata
--    se resuelve también por short_code activo (C6)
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

  -- código de invitación (nickname / QR / short_code / uuid de otro socio)
  -- en metadata; resolución case-insensitive vía helper (C6)
  v_invite := btrim(COALESCE(
    new.raw_user_meta_data->>'invite_code',
    new.raw_user_meta_data->>'referrer_code',
    new.raw_user_meta_data->>'sponsor_code',
    new.raw_user_meta_data->>'ref',
    ''
  ));
  IF v_invite <> '' THEN
    v_inviter := public.internal_resolve_invite_host(v_invite);
    IF v_inviter = new.id THEN v_inviter := NULL; END IF; -- sin auto-conexión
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

-- ------------------------------------------------------------
-- 3) complete_onboarding — firma ampliada con p_invite_code opcional.
--    La firma antigua (text) se retira para evitar overloads ambiguos
--    en PostgREST; las llamadas con solo p_idempotency_key siguen
--    funcionando por el DEFAULT del nuevo parámetro.
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS public.complete_onboarding(text);

CREATE OR REPLACE FUNCTION public.complete_onboarding(
    p_idempotency_key text DEFAULT NULL,
    p_invite_code text DEFAULT NULL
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
    v_invite text;
    v_host uuid;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'AUTH_REQUIRED';
    END IF;

    -- C6: código de invitación dinámico (p_invite_code) → anfitrión
    -- (nickname / referral_code / short_code activo), referrer_id inmutable
    -- sin auto-conexión y arista INVITE simétrica con 0 P
    v_invite := btrim(COALESCE(p_invite_code, ''));
    IF v_invite <> '' THEN
        v_host := public.internal_resolve_invite_host(v_invite);
        IF v_host IS NOT NULL AND v_host <> v_uid THEN
            PERFORM set_config('app.bypass_profile_guard', 'on', true);
            UPDATE public.profiles
               SET referrer_id = v_host, updated_at = NOW()
             WHERE id = v_uid AND referrer_id IS NULL;
            PERFORM set_config('app.bypass_profile_guard', 'off', true);
            PERFORM public.internal_insert_invite_edge(v_uid, v_host);
        END IF;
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

    -- C1/C6: arista INVITE simétrica automática si hay padrino fijado
    -- (referrer_id), 0 P por invitación (estricto cumplimiento FGO)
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
            'invite_code', NULLIF(v_invite, ''),
            'inviter_id', v_host,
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
        'invite_code', NULLIF(v_invite, ''),
        'inviter_id', v_host,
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

REVOKE ALL ON FUNCTION public.complete_onboarding(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_onboarding(text, text) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 4) complete_step3_rooting — overload con p_invite_code opcional (C6).
--    Resuelve el anfitrión (incluye short_code activo), fija referrer_id
--    sin auto-conexión, asegura la arista INVITE (0 P) y delega el resto
--    en la firma de 4 parámetros ya desplegada.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.complete_step3_rooting(
  p_sponsor_code text DEFAULT NULL, p_email text DEFAULT NULL,
  p_fingerprint text DEFAULT NULL, p_idempotency_key text DEFAULT NULL,
  p_invite_code text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_code text;
  v_host uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;

  v_code := btrim(COALESCE(
    NULLIF(btrim(COALESCE(p_invite_code, '')), ''),
    NULLIF(btrim(COALESCE(p_sponsor_code, '')), '')
  ));

  IF v_code <> '' THEN
    v_host := public.internal_resolve_invite_host(v_code);
    IF v_host IS NOT NULL AND v_host <> v_uid THEN
      -- referrer_id inmutable (solo si aún no existe) + arista INVITE (0 P);
      -- el trigger AFTER de profiles también asegura la arista
      PERFORM set_config('app.bypass_profile_guard', 'on', true);
      UPDATE public.profiles
         SET referrer_id = v_host, updated_at = NOW()
       WHERE id = v_uid AND referrer_id IS NULL;
      PERFORM set_config('app.bypass_profile_guard', 'off', true);
      PERFORM public.internal_insert_invite_edge(v_uid, v_host);
    END IF;
  END IF;

  -- Delegación: si el anfitrión ya quedó fijado vía p_invite_code, no se
  -- reenvía p_sponsor_code (el flujo de 4 parámetros toma referrer_id del
  -- perfil); si no, se preserva el comportamiento original.
  RETURN public.complete_step3_rooting(
           CASE WHEN v_host IS NOT NULL AND v_host <> v_uid THEN NULL ELSE p_sponsor_code END,
           p_email, p_fingerprint, p_idempotency_key
         )
         || jsonb_build_object('invite_code', NULLIF(v_code, ''), 'inviter_id', v_host);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.complete_step3_rooting(text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_step3_rooting(text, text, text, text, text) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 5) Backfills 100 % genéricos (operan sobre columnas/metadatos reales,
--    sin ningún username, email o UUID de cuenta concreta)
-- ------------------------------------------------------------

-- 5.1) nickname = referral_code donde nickname IS NULL (guard anti-duplicado)
DO $$
BEGIN
  PERFORM set_config('app.bypass_profile_guard', 'on', true);
  UPDATE public.profiles AS p
     SET nickname = p.referral_code, updated_at = NOW()
   WHERE p.nickname IS NULL
     AND p.referral_code IS NOT NULL
     AND btrim(p.referral_code) <> ''
     AND NOT EXISTS (
       SELECT 1 FROM public.profiles p2
       WHERE p2.id <> p.id AND lower(p2.nickname) = lower(p.referral_code)
     );
  PERFORM set_config('app.bypass_profile_guard', 'off', true);
END $$;

-- 5.2) Aristas INVITE para usuarios con referrer_id que aún no tengan arista
--      (estado dinámico según get_max_degree1_contacts vía internal_insert_invite_edge, 0 P)
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.id AS user_id, p.referrer_id AS inviter_id
    FROM public.profiles p
    WHERE p.referrer_id IS NOT NULL
      AND p.referrer_id <> p.id
      AND NOT EXISTS (
        SELECT 1 FROM public.mycelium_edges e
        WHERE e.user_low_id = LEAST(p.id, p.referrer_id)
          AND e.user_high_id = GREATEST(p.id, p.referrer_id)
      )
  LOOP
    PERFORM public.internal_insert_invite_edge(r.user_id, r.inviter_id);
  END LOOP;
END $$;

-- 5.3) Aristas INVITE para usuarios con código de invitación en
--      auth.users.raw_user_meta_data que aún no tengan arista
--      (resolución genérica vía helper; referrer_id solo si está libre)
DO $$
DECLARE
  r record;
  v_host uuid;
BEGIN
  FOR r IN
    SELECT u.id AS user_id,
           btrim(COALESCE(
             u.raw_user_meta_data->>'invite_code',
             u.raw_user_meta_data->>'referrer_code',
             u.raw_user_meta_data->>'sponsor_code',
             u.raw_user_meta_data->>'ref',
             ''
           )) AS invite_code
    FROM auth.users u
    WHERE COALESCE(
            u.raw_user_meta_data->>'invite_code',
            u.raw_user_meta_data->>'referrer_code',
            u.raw_user_meta_data->>'sponsor_code',
            u.raw_user_meta_data->>'ref',
            ''
          ) <> ''
  LOOP
    v_host := public.internal_resolve_invite_host(r.invite_code);
    IF v_host IS NOT NULL AND v_host <> r.user_id THEN
      IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = r.user_id AND p.referrer_id IS NOT NULL) THEN
        PERFORM set_config('app.bypass_profile_guard', 'on', true);
        UPDATE public.profiles
           SET referrer_id = v_host, updated_at = NOW()
         WHERE id = r.user_id AND referrer_id IS NULL;
        PERFORM set_config('app.bypass_profile_guard', 'off', true);
      END IF;
      PERFORM public.internal_insert_invite_edge(r.user_id, v_host);
    END IF;
  END LOOP;
END $$;
