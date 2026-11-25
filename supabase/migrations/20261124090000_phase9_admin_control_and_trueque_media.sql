-- ============================================================
-- 20261124090000_phase9_admin_control_and_trueque_media.sql
-- FASE 9 — Pulido UX/UI premium, purga Startnext/terra utopia,
-- unificación Trueque, fix i18n y control total Admin.
--
-- Reglas: idempotente, sin BOM, sin BEGIN/COMMIT, CERO DROP TABLE.
-- Solo ADD COLUMN IF NOT EXISTS y CREATE OR REPLACE FUNCTION sobre
-- firmas propias de esta fase (o submit_genesis_quest, misma firma).
-- ============================================================

-- ------------------------------------------------------------
-- 1) exchange_products: columna image_url + imágenes botánicas
--    por defecto para cada producto sembrado (Fase 6).
-- ------------------------------------------------------------
ALTER TABLE public.exchange_products ADD COLUMN IF NOT EXISTS image_url TEXT;

UPDATE public.exchange_products SET image_url = '/images/trueque/land-dollar.png'
WHERE name = 'Paquete 5 Land-Dollars Estándar' AND (image_url IS NULL OR btrim(image_url) = '');
UPDATE public.exchange_products SET image_url = '/images/trueque/diseno-wax.png'
WHERE name = 'Edición Wachssiegel — 5 Sobres Lacrados' AND (image_url IS NULL OR btrim(image_url) = '');
UPDATE public.exchange_products SET image_url = '/images/trueque/selva.webp'
WHERE name = 'Cacao Arriba Nacional — Pastaza' AND (image_url IS NULL OR btrim(image_url) = '');
UPDATE public.exchange_products SET image_url = '/images/trueque/arbol.webp'
WHERE name = 'Vainilla Amazónica' AND (image_url IS NULL OR btrim(image_url) = '');
UPDATE public.exchange_products SET image_url = '/images/trueque/merch.svg'
WHERE name = 'Merch oficial Reforestal eG' AND (image_url IS NULL OR btrim(image_url) = '');
UPDATE public.exchange_products SET image_url = '/images/trueque/cortafuegos.png'
WHERE name = 'Cortafuegos Sybil Nivel 3' AND (image_url IS NULL OR btrim(image_url) = '');

-- ------------------------------------------------------------
-- 2) RLS admin (solo lectura/escritura vía RPC SECURITY DEFINER;
--    aquí políticas de respaldo para el panel admin autenticado)
-- ------------------------------------------------------------
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='exchange_products' AND policyname='exchange_admin_all') THEN
    EXECUTE 'CREATE POLICY "exchange_admin_all" ON public.exchange_products FOR ALL TO authenticated USING (public.is_admin_safe()) WITH CHECK (public.is_admin_safe())';
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='genesis_missions' AND policyname='gm_admin_update') THEN
    EXECUTE 'CREATE POLICY "gm_admin_update" ON public.genesis_missions FOR UPDATE TO authenticated USING (public.is_admin_safe()) WITH CHECK (public.is_admin_safe())';
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='genesis_mission_translations' AND policyname='gmt_admin_all') THEN
    EXECUTE 'CREATE POLICY "gmt_admin_all" ON public.genesis_mission_translations FOR ALL TO authenticated USING (public.is_admin_safe()) WITH CHECK (public.is_admin_safe())';
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='proposals' AND policyname='proposals_admin_update') THEN
    EXECUTE 'CREATE POLICY "proposals_admin_update" ON public.proposals FOR UPDATE TO authenticated USING (public.is_admin_safe()) WITH CHECK (public.is_admin_safe())';
  END IF;
END $$;

-- ------------------------------------------------------------
-- 3) RPC admin — Catálogo Trueque (con imágenes)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_upsert_trueque_product(
  p_product_id uuid DEFAULT NULL,
  p_name text DEFAULT NULL,
  p_description text DEFAULT NULL,
  p_category text DEFAULT 'amazonas',
  p_kind text DEFAULT 'AMAZON',
  p_price_points integer DEFAULT 0,
  p_eur_fee numeric DEFAULT 0,
  p_requires_verified boolean DEFAULT false,
  p_wax_seal boolean DEFAULT false,
  p_ld_bills_per_unit integer DEFAULT 1,
  p_image_url text DEFAULT NULL,
  p_stock integer DEFAULT -1,
  p_is_active boolean DEFAULT true,
  p_impact_description text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_id uuid;
BEGIN
  PERFORM public.require_admin();
  IF p_name IS NULL OR btrim(p_name) = '' THEN RAISE EXCEPTION 'INVALID_PRODUCT_NAME'; END IF;
  IF p_kind NOT IN ('AMAZON','LD_PHYSICAL','LD_WAX','PHYSICAL') THEN RAISE EXCEPTION 'INVALID_KIND: %', p_kind; END IF;
  IF p_price_points < 0 OR p_eur_fee < 0 THEN RAISE EXCEPTION 'INVALID_PRICE'; END IF;

  IF p_product_id IS NULL THEN
    INSERT INTO public.exchange_products
      (name, description, price, category, stock, is_active, kind, price_points, eur_fee,
       requires_verified, wax_seal, ld_bills_per_unit, image_url, impact_description)
    VALUES
      (btrim(p_name), p_description, COALESCE(p_price_points, 0), p_category, p_stock, p_is_active, p_kind,
       p_price_points, p_eur_fee, p_requires_verified, p_wax_seal, p_ld_bills_per_unit, p_image_url, p_impact_description)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.exchange_products SET
      name = btrim(p_name), description = p_description, category = p_category, stock = p_stock,
      is_active = p_is_active, kind = p_kind, price_points = p_price_points, eur_fee = p_eur_fee,
      requires_verified = p_requires_verified, wax_seal = p_wax_seal, ld_bills_per_unit = p_ld_bills_per_unit,
      image_url = COALESCE(p_image_url, image_url), impact_description = COALESCE(p_impact_description, impact_description),
      price = COALESCE(p_price_points, price)
    WHERE id = p_product_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'PRODUCT_NOT_FOUND: %', p_product_id; END IF;
  END IF;

  PERFORM public.log_admin_action('upsert_trueque_product', 'exchange_products', v_id::text,
    jsonb_build_object('name', p_name, 'kind', p_kind, 'price_points', p_price_points, 'eur_fee', p_eur_fee, 'is_active', p_is_active));

  RETURN jsonb_build_object('ok', true, 'product_id', v_id);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_upsert_trueque_product(uuid,text,text,text,text,integer,numeric,boolean,boolean,integer,text,integer,boolean,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_upsert_trueque_product(uuid,text,text,text,text,integer,numeric,boolean,boolean,integer,text,integer,boolean,text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_toggle_trueque_product(
  p_product_id uuid,
  p_is_active boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
  PERFORM public.require_admin();
  UPDATE public.exchange_products SET is_active = p_is_active WHERE id = p_product_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'PRODUCT_NOT_FOUND: %', p_product_id; END IF;
  PERFORM public.log_admin_action('toggle_trueque_product', 'exchange_products', p_product_id::text,
    jsonb_build_object('is_active', p_is_active));
  RETURN jsonb_build_object('ok', true, 'product_id', p_product_id, 'is_active', p_is_active);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_toggle_trueque_product(uuid,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_toggle_trueque_product(uuid,boolean) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 4) RPC admin — Misiones / Quests / Gamificación
--    admin_upsert_mission escribe genesis_missions +
--    genesis_mission_translations (p_translations: {lang:{...}})
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_upsert_mission(
  p_mission_id uuid DEFAULT NULL,
  p_mission_code text DEFAULT NULL,
  p_title text DEFAULT NULL,
  p_description text DEFAULT NULL,
  p_subtitle text DEFAULT NULL,
  p_wave_number integer DEFAULT 1,
  p_category text DEFAULT 'A',
  p_impact_credit_reward numeric DEFAULT 0,
  p_xp_rewards jsonb DEFAULT '{}'::jsonb,
  p_buy_in_points integer DEFAULT 0,
  p_steps jsonb DEFAULT '[]'::jsonb,
  p_is_active boolean DEFAULT true,
  p_sort_order integer DEFAULT 0,
  p_translations jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_id uuid;
  v_lang text;
  v_tr jsonb;
BEGIN
  PERFORM public.require_admin();
  IF p_title IS NULL OR btrim(p_title) = '' THEN RAISE EXCEPTION 'INVALID_MISSION_TITLE'; END IF;
  IF p_category NOT IN ('A','C','D') THEN RAISE EXCEPTION 'INVALID_CATEGORY: %', p_category; END IF;
  IF p_wave_number < 1 OR p_wave_number > 4 THEN RAISE EXCEPTION 'INVALID_WAVE: 1-4'; END IF;

  IF p_mission_id IS NULL THEN
    INSERT INTO public.genesis_missions
      (title, description, subtitle, wave_number, mission_code, category, impact_credit_reward,
       xp_rewards, buy_in_points, steps, is_active, status, sort_order, response_type, target_role)
    VALUES
      (btrim(p_title), p_description, p_subtitle, p_wave_number, p_mission_code, p_category, p_impact_credit_reward,
       COALESCE(p_xp_rewards, '{}'::jsonb), p_buy_in_points, COALESCE(p_steps, '[]'::jsonb),
       p_is_active, CASE WHEN p_is_active THEN 'active' ELSE 'inactive' END, p_sort_order, 'multi-step', 'all')
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.genesis_missions SET
      title = btrim(p_title), description = p_description, subtitle = COALESCE(p_subtitle, subtitle),
      wave_number = p_wave_number, category = p_category, impact_credit_reward = p_impact_credit_reward,
      xp_rewards = COALESCE(p_xp_rewards, xp_rewards), buy_in_points = p_buy_in_points,
      steps = COALESCE(p_steps, steps), is_active = p_is_active,
      status = CASE WHEN p_is_active THEN 'active' ELSE 'inactive' END,
      sort_order = p_sort_order, updated_at = now()
    WHERE id = p_mission_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      IF p_mission_code IS NOT NULL THEN
        UPDATE public.genesis_missions SET
          title = btrim(p_title), description = p_description, wave_number = p_wave_number, category = p_category,
          impact_credit_reward = p_impact_credit_reward, xp_rewards = COALESCE(p_xp_rewards, xp_rewards),
          buy_in_points = p_buy_in_points, steps = COALESCE(p_steps, steps), is_active = p_is_active,
          status = CASE WHEN p_is_active THEN 'active' ELSE 'inactive' END, sort_order = p_sort_order, updated_at = now()
        WHERE mission_code = p_mission_code
        RETURNING id INTO v_id;
      END IF;
    END IF;
    IF v_id IS NULL THEN RAISE EXCEPTION 'MISSION_NOT_FOUND: %', COALESCE(p_mission_id::text, p_mission_code); END IF;
  END IF;

  -- Traducciones (upsert por idioma)
  IF p_translations IS NOT NULL AND jsonb_typeof(p_translations) = 'object' THEN
    FOR v_lang IN SELECT jsonb_object_keys(p_translations) LOOP
      v_tr := p_translations -> v_lang;
      IF v_tr IS NOT NULL AND jsonb_typeof(v_tr) = 'object' THEN
        INSERT INTO public.genesis_mission_translations
          (genesis_mission_id, language_code, title, description, subtitle, extra_info, success_message, steps_translation)
        VALUES
          (v_id, v_lang,
           COALESCE(v_tr->>'title', btrim(p_title)),
           v_tr->>'description',
           v_tr->>'subtitle',
           v_tr->>'extra_info',
           v_tr->>'success_message',
           COALESCE(v_tr->'steps_translation', '[]'::jsonb))
        ON CONFLICT (genesis_mission_id, language_code) DO UPDATE SET
          title = EXCLUDED.title, description = EXCLUDED.description, subtitle = EXCLUDED.subtitle,
          extra_info = EXCLUDED.extra_info, success_message = EXCLUDED.success_message,
          steps_translation = EXCLUDED.steps_translation;
      END IF;
    END LOOP;
  END IF;

  PERFORM public.log_admin_action('upsert_mission', 'genesis_missions', v_id::text,
    jsonb_build_object('mission_code', p_mission_code, 'wave', p_wave_number, 'is_active', p_is_active));

  RETURN jsonb_build_object('ok', true, 'mission_id', v_id);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_upsert_mission(uuid,text,text,text,text,integer,text,numeric,jsonb,integer,jsonb,boolean,integer,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_upsert_mission(uuid,text,text,text,text,integer,text,numeric,jsonb,integer,jsonb,boolean,integer,jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_toggle_mission(
  p_mission_id uuid,
  p_is_active boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
  PERFORM public.require_admin();
  UPDATE public.genesis_missions
  SET is_active = p_is_active, status = CASE WHEN p_is_active THEN 'active' ELSE 'inactive' END, updated_at = now()
  WHERE id = p_mission_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'MISSION_NOT_FOUND: %', p_mission_id; END IF;
  PERFORM public.log_admin_action('toggle_mission', 'genesis_missions', p_mission_id::text,
    jsonb_build_object('is_active', p_is_active));
  RETURN jsonb_build_object('ok', true, 'mission_id', p_mission_id, 'is_active', p_is_active);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_toggle_mission(uuid,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_toggle_mission(uuid,boolean) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 5) RPC admin — Votaciones / Gobernanza cooperativa
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_upsert_proposal(
  p_proposal_id uuid DEFAULT NULL,
  p_title text DEFAULT NULL,
  p_description text DEFAULT NULL,
  p_options jsonb DEFAULT '["A favor","En contra"]'::jsonb,
  p_start_date timestamptz DEFAULT NULL,
  p_end_date timestamptz DEFAULT NULL,
  p_vote_config jsonb DEFAULT '{}'::jsonb,   -- {pillar, min_level, quorum...}
  p_publish boolean DEFAULT true
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_id uuid;
BEGIN
  PERFORM public.require_admin();
  IF p_title IS NULL OR btrim(p_title) = '' THEN RAISE EXCEPTION 'INVALID_PROPOSAL_TITLE'; END IF;
  IF p_options IS NULL OR jsonb_typeof(p_options) <> 'array' OR jsonb_array_length(p_options) < 2 THEN
    RAISE EXCEPTION 'INVALID_OPTIONS: min 2 opciones';
  END IF;

  IF p_proposal_id IS NULL THEN
    INSERT INTO public.proposals
      (title, description, created_by, status, start_date, end_date, options, vote_config)
    VALUES
      (btrim(p_title), p_description, auth.uid(),
       CASE WHEN p_publish THEN 'open' ELSE 'draft' END,
       COALESCE(p_start_date, now()), p_end_date, p_options, COALESCE(p_vote_config, '{}'::jsonb))
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.proposals SET
      title = btrim(p_title), description = p_description, options = p_options,
      start_date = COALESCE(p_start_date, start_date), end_date = p_end_date,
      vote_config = COALESCE(p_vote_config, vote_config),
      status = CASE WHEN p_publish THEN 'open' ELSE status END,
      updated_at = now()
    WHERE id = p_proposal_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'PROPOSAL_NOT_FOUND: %', p_proposal_id; END IF;
  END IF;

  PERFORM public.log_admin_action('upsert_proposal', 'proposals', v_id::text,
    jsonb_build_object('title', p_title, 'publish', p_publish));

  RETURN jsonb_build_object('ok', true, 'proposal_id', v_id);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_upsert_proposal(uuid,text,text,jsonb,timestamptz,timestamptz,jsonb,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_upsert_proposal(uuid,text,text,jsonb,timestamptz,timestamptz,jsonb,boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_close_proposal(
  p_proposal_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_results jsonb;
  v_total int := 0;
BEGIN
  PERFORM public.require_admin();

  SELECT jsonb_object_agg(opt, cnt) INTO v_results
  FROM (
    SELECT COALESCE(v.vote, '(sin voto)') AS opt, COUNT(*)::int AS cnt
    FROM public.votes v
    WHERE v.proposal_id = p_proposal_id
    GROUP BY v.vote
  ) s;
  SELECT COUNT(*)::int INTO v_total FROM public.votes WHERE proposal_id = p_proposal_id;

  UPDATE public.proposals
  SET status = 'closed',
      vote_config = COALESCE(vote_config, '{}'::jsonb) || jsonb_build_object(
        'results', COALESCE(v_results, '{}'::jsonb),
        'total_votes', v_total,
        'closed_at', now()),
      updated_at = now()
  WHERE id = p_proposal_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'PROPOSAL_NOT_FOUND: %', p_proposal_id; END IF;

  PERFORM public.log_admin_action('close_proposal', 'proposals', p_proposal_id::text,
    jsonb_build_object('total_votes', v_total, 'results', COALESCE(v_results, '{}'::jsonb)));

  RETURN jsonb_build_object('ok', true, 'proposal_id', p_proposal_id, 'total_votes', v_total, 'results', COALESCE(v_results, '{}'::jsonb));
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_close_proposal(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_close_proposal(uuid) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 6) RPC admin — Aprobación legal de socios (Verificación §15 GenG)
--    Cambia profiles.membership_stage (server-only) de forma auditada.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_resolve_verification(
  p_user_id uuid,
  p_decision text,          -- 'APPROVED' | 'REJECTED'
  p_admin_note text DEFAULT ''
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_stage text;
BEGIN
  PERFORM public.require_admin();
  IF p_decision NOT IN ('APPROVED','REJECTED') THEN RAISE EXCEPTION 'INVALID_DECISION'; END IF;

  v_stage := CASE WHEN p_decision = 'APPROVED' THEN 'VERIFIED_MEMBER_15GENG' ELSE 'SEEDLING_PROSPECT' END;

  UPDATE public.profiles
  SET membership_stage = v_stage, updated_at = now()
  WHERE id = p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'USER_NOT_FOUND: %', p_user_id; END IF;

  UPDATE public.member_verifications
  SET declaration_accepted_at = CASE WHEN p_decision = 'APPROVED' THEN now() ELSE declaration_accepted_at END,
      updated_at = now()
  WHERE user_id = p_user_id;
  IF NOT FOUND THEN
    INSERT INTO public.member_verifications (user_id, declaration_accepted_at)
    VALUES (p_user_id, CASE WHEN p_decision = 'APPROVED' THEN now() ELSE NULL END);
  END IF;

  PERFORM public.log_admin_action('resolve_verification', 'profiles', p_user_id::text,
    jsonb_build_object('decision', p_decision, 'membership_stage', v_stage, 'note', p_admin_note));

  RETURN jsonb_build_object('ok', true, 'user_id', p_user_id, 'decision', p_decision, 'membership_stage', v_stage);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.admin_resolve_verification(uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_resolve_verification(uuid,text,text) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 7) submit_genesis_quest — misma firma, añade +15 Puntos aparcados
--    (se liberan al enraizar el 1 dm², ver complete_step3_rooting).
--    +100 P inmediatos + 15 P aparcados + 20 XP A base + 5 XP/pilar.
-- ------------------------------------------------------------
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
    v_reward constant integer := 100;
    v_parked constant integer := 15;   -- FASE 9: +15 Puntos aparcados (genesis_quest_parked)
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
            'balance', COALESCE((SELECT balance FROM public.impact_credits WHERE user_id = p_user_id),0)
        );
    END IF;

    INSERT INTO public.genesis_quest_attempts (user_id, profile_result, session_id)
    VALUES (p_user_id, p_profile_result, p_session_id);

    INSERT INTO public.impact_credits (user_id, balance, updated_at)
    VALUES (p_user_id, v_reward + v_parked, now())
    ON CONFLICT (user_id) DO UPDATE
        SET balance = public.impact_credits.balance + EXCLUDED.balance,
            updated_at = now()
    RETURNING balance INTO v_new_balance;

    INSERT INTO public.ic_ledger (user_id, amount, source, metadata, tax_origin, created_at)
    VALUES (p_user_id, v_reward, 'genesis_quest', jsonb_build_object('user_id', p_user_id::text, 'idempotency_key', v_idem_key, 'profile_result', p_profile_result), 'SELF_REBATE', now())
    RETURNING id INTO v_ledger_id;

    -- FASE 9: +15 Puntos aparcados (parked) — liberados en complete_step3_rooting
    INSERT INTO public.ic_ledger (user_id, amount, source, metadata, tax_origin, created_at)
    VALUES (p_user_id, v_parked, 'genesis_quest_parked', jsonb_build_object('user_id', p_user_id::text, 'idempotency_key', v_idem_key, 'parked', true, 'profile_result', p_profile_result), 'SELF_REBATE', now());

    UPDATE public.ic_emission_idempotency SET ledger_id = v_ledger_id WHERE id = v_idem_id;

    INSERT INTO public.founding_pioneer_metrics (user_id, reputation_score, total_impact_credits_earned, genesis_quest_completed, genesis_quest_completion_date, updated_at)
    VALUES (p_user_id, 0, v_reward + v_parked, true, now(), now())
    ON CONFLICT (user_id) DO UPDATE SET
        reputation_score = COALESCE(public.founding_pioneer_metrics.reputation_score,0) + 0,
        total_impact_credits_earned = COALESCE(public.founding_pioneer_metrics.total_impact_credits_earned,0) + v_reward + v_parked,
        genesis_quest_completed = true,
        genesis_quest_completion_date = now(),
        updated_at = now();

    -- XP: +20 environment base + 5 por cada pilar elegido
    PERFORM public.internal_award_pillar_xp(p_user_id, 'environment', 20, 'genesis_quest', 'genesis_xp_base:' || p_user_id::text);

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
        PERFORM public.internal_award_pillar_xp(p_user_id, v_pillars[v_i], 5, 'genesis_quest', 'genesis_xp_pillar:' || p_user_id::text || ':' || v_pillars[v_i]);
    END LOOP;

    RETURN jsonb_build_object(
        'status','ok',
        'user_id',p_user_id,
        'amount',v_reward,
        'parked_points',v_parked,
        'balance',v_new_balance,
        'tax_origin','SELF_REBATE',
        'ledger_id',v_ledger_id,
        'idempotency_key',v_idem_key
    );
END;
$genesis$;

REVOKE ALL ON FUNCTION public.submit_genesis_quest(uuid,text,text,text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_genesis_quest(uuid,text,text,text,jsonb) TO authenticated, service_role;
