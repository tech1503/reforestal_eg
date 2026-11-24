-- ============================================================
-- 20261124040000_phase4_phygital_helpers.sql
-- FASE 4 — helpers aditivos para la capa Phygital (frontend):
--   1) search_sponsor_nicknames(p_query)  — autocompletado seguro
--      de Padrino para rfr.st/start ejecutable por anon (profiles
--      tiene RLS cerrado para anon; solo nickname + nombre de pila
--      público, nunca email/UUID/dirección).
--   2) Anastomose Nivel 2 (>60 s): pregunta de seguridad MC de 3
--      opciones (1 correcta) sobre el iniciador, validada en servidor
--      vía SHA-256; el cliente solo recibe pregunta + opciones, nunca
--      el índice/answer en texto plano.
--   3) submit_pioneer_legacy_claim — Pionier-Weiche (acordeón de la
--      Pantalla 5) escribe en pioneer_legacy_claims (RLS: solo SELECT
--      para clientes) y marca pioneer_verification_status = PENDING.
--   4) Misiones fundacionales Día 1 en genesis_missions (Nivel 1b
--      "Puntos & Trueque" +15 P actor / Nivel 1c "m² vs. Árboles"
--      +10 P actor) con xp_rewards por pilar y trigger XP ampliado.
--   5) Re-seed idempotente del Lote #1 de sponsor_pool_queue.
--
-- Reglas: idempotente, sin BOM, sin BEGIN/COMMIT, CERO DROP TABLE.
-- Solo DROP FUNCTION/TRIGGER IF EXISTS sobre firmas propias que se
-- reemplazan (patrón ya usado en 20261124010000/20261124020000).
-- ============================================================

-- ------------------------------------------------------------
-- 1) Autocompletado seguro de Padrino (anon + authenticated)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.search_sponsor_nicknames(p_query text)
RETURNS TABLE(nickname text, display_name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_q text := btrim(COALESCE(p_query, ''));
BEGIN
  IF length(v_q) < 2 THEN
    RAISE EXCEPTION 'QUERY_TOO_SHORT: min 2 caracteres';
  END IF;
  RETURN QUERY
  SELECT p.nickname::text,
         COALESCE(NULLIF(btrim(split_part(COALESCE(p.name, ''), ' ', 1)), ''), p.nickname::text)::text AS display_name
  FROM public.profiles p
  WHERE p.nickname IS NOT NULL AND btrim(p.nickname) <> ''
    AND (
      lower(p.nickname) LIKE lower(v_q) || '%'
      OR lower(COALESCE(p.name, '')) LIKE lower(v_q) || '%'
    )
  ORDER BY (lower(p.nickname) = lower(v_q)) DESC, length(p.nickname) ASC, p.nickname ASC
  LIMIT 5;
END $$;
REVOKE EXECUTE ON FUNCTION public.search_sponsor_nicknames(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_sponsor_nicknames(text) TO anon, authenticated;

-- ------------------------------------------------------------
-- 2) Anastomose — reto de seguridad Nivel 2 (>60 s)
-- ------------------------------------------------------------
ALTER TABLE public.anastomosis_log ADD COLUMN IF NOT EXISTS challenge_options jsonb;

-- Reto determinista sobre un perfil (tema: ciudad > nombre de pila > país > apodo).
-- Devuelve question + options[3] (barajadas por seed) + answer_hash (SHA-256).
CREATE OR REPLACE FUNCTION public.internal_anastomosis_challenge(p_about_user_id uuid, p_seed text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_p record; v_first text; v_field text; v_topic text; v_correct text;
  v_distractors text[]; v_options text[]; v_hash text;
  v_i int; v_j int; v_tmp text;
BEGIN
  SELECT name, nickname, city, country INTO v_p FROM public.profiles WHERE id = p_about_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'PROFILE_NOT_FOUND'; END IF;
  v_first := NULLIF(btrim(split_part(COALESCE(v_p.name, ''), ' ', 1)), '');
  IF COALESCE(v_p.city, '') <> '' THEN
    v_field := 'city';     v_topic := '¿En qué ciudad vive tu par del apretón de manos?'; v_correct := btrim(v_p.city);
  ELSIF v_first IS NOT NULL THEN
    v_field := 'first';    v_topic := '¿Cómo se llama tu par (nombre de pila)?';               v_correct := v_first;
  ELSIF COALESCE(v_p.country, '') <> '' THEN
    v_field := 'country';  v_topic := '¿En qué país vive tu par?';                              v_correct := btrim(v_p.country);
  ELSE
    v_field := 'nickname'; v_topic := '¿Cuál es el apodo de tu par en el micelio?';             v_correct := COALESCE(v_p.nickname, '');
  END IF;

  SELECT array_agg(val ORDER BY val) INTO v_distractors FROM (
    SELECT DISTINCT val FROM (
      SELECT CASE v_field
               WHEN 'city'     THEN NULLIF(btrim(city), '')
               WHEN 'country'  THEN NULLIF(btrim(country), '')
               WHEN 'first'    THEN NULLIF(btrim(split_part(COALESCE(name, ''), ' ', 1)), '')
               WHEN 'nickname' THEN NULLIF(btrim(nickname), '')
             END AS val
      FROM public.profiles
      WHERE id <> p_about_user_id
    ) c
    WHERE val IS NOT NULL AND lower(val) <> lower(v_correct)
    ORDER BY val
    LIMIT 2
  ) d;

  IF COALESCE(array_length(v_distractors, 1), 0) < 2 THEN
    v_distractors := ARRAY['No estoy seguro', 'Prefiero no responder', 'Otro lugar'];
  END IF;

  v_options := ARRAY[v_correct, v_distractors[1], v_distractors[2]];
  -- Barajado determinista (Fisher-Yates con seed del par)
  FOR v_i IN REVERSE 3..2 LOOP
    v_j := 1 + (abs(hashtext(p_seed || ':' || v_i::text)) % v_i);
    v_tmp := v_options[v_i]; v_options[v_i] := v_options[v_j]; v_options[v_j] := v_tmp;
  END LOOP;

  v_hash := encode(digest(lower(btrim(v_correct)), 'sha256'), 'hex');
  RETURN jsonb_build_object(
    'question', v_topic,
    'options', to_jsonb(v_options),
    'answer_hash', v_hash
  );
END $$;
REVOKE EXECUTE ON FUNCTION public.internal_anastomosis_challenge(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_anastomosis_challenge(uuid, text) TO service_role;

-- initiate_anastomosis: genera y persiste el reto (sobre el iniciador)
DROP FUNCTION IF EXISTS public.initiate_anastomosis(uuid);
CREATE OR REPLACE FUNCTION public.initiate_anastomosis(p_partner_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_a uuid; v_b uuid; v_mine int; v_theirs int; v_chal jsonb;
BEGIN
  IF v_uid IS NULL OR p_partner_id IS NULL OR p_partner_id = v_uid THEN RAISE EXCEPTION 'INVALID_PARTNER'; END IF;
  v_mine := public.myzel_pillar_level(v_uid, 'C'); v_theirs := public.myzel_pillar_level(p_partner_id, 'C');
  IF v_mine < 4 OR v_theirs < 4 THEN RAISE EXCEPTION 'NEED_LEVEL_C_4: ambos socios requieren 250 XP en Community';
  END IF;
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
  RETURN jsonb_build_object('ok', true, 'pair', jsonb_build_object('a', v_a, 'b', v_b), 'window_s', 60, 'challenge_armed', true);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.initiate_anastomosis(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.initiate_anastomosis(uuid) TO authenticated, service_role;

-- get_anastomosis_challenge: solo tras los 60 s; nunca expone la respuesta correcta
CREATE OR REPLACE FUNCTION public.get_anastomosis_challenge(p_partner_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_a uuid; v_b uuid; v_pair record; v_elapsed numeric;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  v_a := LEAST(v_uid, p_partner_id); v_b := GREATEST(v_uid, p_partner_id);
  SELECT * INTO v_pair FROM public.anastomosis_log WHERE user_a_id = v_a AND user_b_id = v_b;
  IF NOT FOUND OR v_pair.status <> 'PENDING_CONFIRMATION' THEN RAISE EXCEPTION 'NO_PENDING_PAIR'; END IF;
  v_elapsed := EXTRACT(EPOCH FROM (NOW() - v_pair.scan_initiated_at));
  IF v_elapsed <= 60 THEN
    RETURN jsonb_build_object('ok', true, 'challenge_required', false, 'window_s', 60, 'elapsed_s', ROUND(v_elapsed)::int);
  END IF;
  RETURN jsonb_build_object(
    'ok', true, 'challenge_required', true, 'window_s', 60, 'elapsed_s', ROUND(v_elapsed)::int,
    'question', v_pair.challenge_question, 'options', v_pair.challenge_options
  );
END $fn$;
REVOKE EXECUTE ON FUNCTION public.get_anastomosis_challenge(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_anastomosis_challenge(uuid) TO authenticated, service_role;

-- confirm_anastomosis: valida el reto por hash SHA-256 cuando pasaron >60 s
DROP FUNCTION IF EXISTS public.confirm_anastomosis(uuid, text);
CREATE OR REPLACE FUNCTION public.confirm_anastomosis(p_partner_id uuid, p_answer text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_a uuid; v_b uuid; v_pair record; v_elapsed numeric; v_month_count int;
  v_actor_pts int; v_net_pts int; v_xp int; v_cooldown_active boolean := false;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  v_a := LEAST(v_uid, p_partner_id); v_b := GREATEST(v_uid, p_partner_id);
  SELECT * INTO v_pair FROM public.anastomosis_log WHERE user_a_id = v_a AND user_b_id = v_b;
  IF NOT FOUND OR v_pair.status <> 'PENDING_CONFIRMATION' THEN RAISE EXCEPTION 'NO_PENDING_PAIR'; END IF;
  v_elapsed := EXTRACT(EPOCH FROM (NOW() - v_pair.scan_initiated_at));
  IF v_elapsed > 60 AND (p_answer IS NULL OR encode(digest(lower(btrim(p_answer)), 'sha256'), 'hex') <> COALESCE(v_pair.challenge_answer_hash, '')) THEN
    RAISE EXCEPTION 'CHALLENGE_REQUIRED_OR_WRONG';
  END IF;
  IF v_pair.last_handshake_at IS NOT NULL AND v_pair.last_handshake_at > NOW() - INTERVAL '30 days' THEN
    v_cooldown_active := true;
  END IF;
  SELECT COUNT(*) INTO v_month_count FROM public.anastomosis_log
  WHERE (user_a_id = v_uid OR user_b_id = v_uid) AND date_trunc('month', last_handshake_at) = date_trunc('month', NOW());
  IF v_month_count < 3 THEN v_actor_pts := 10; v_net_pts := 10; v_xp := 25;
  ELSIF v_month_count < 30 THEN v_actor_pts := 2; v_net_pts := 2; v_xp := 10;
  ELSE v_actor_pts := 0; v_net_pts := 0; v_xp := 5; END IF;

  UPDATE public.anastomosis_log SET status = 'COMPLETED', last_handshake_at = NOW(),
    handshake_count_total = handshake_count_total + 1 WHERE user_a_id = v_a AND user_b_id = v_b;

  IF v_actor_pts > 0 AND NOT v_cooldown_active THEN
    PERFORM public.emit_ic(v_uid, v_actor_pts, 'anastomosis', jsonb_build_object('partner', p_partner_id), 'ana:' || v_a || ':' || v_b || ':' || NOW()::date, 'SELF_REBATE');
    PERFORM public.emit_ic(p_partner_id, v_net_pts, 'anastomosis', jsonb_build_object('partner', v_uid), 'ana-net:' || v_a || ':' || v_b || ':' || NOW()::date, 'NETWORK_BOUNTY');
  END IF;
  PERFORM public.internal_award_pillar_xp(v_uid, 'C', v_xp, 'anastomosis', 'anaxp:' || v_uid || ':' || v_a || ':' || v_b || ':' || NOW()::date);
  INSERT INTO public.node_brightness (node_id, luminosity) VALUES (v_uid::text, 1.0), (p_partner_id::text, 1.0)
  ON CONFLICT (node_id) DO UPDATE SET luminosity = 1.0, updated_at = NOW();
  UPDATE public.profiles SET last_active_at = NOW() WHERE id IN (v_uid, p_partner_id);
  RETURN jsonb_build_object('ok', true, 'completed', true, 'actor_points', v_actor_pts, 'network_points', v_net_pts, 'xp_c', v_xp, 'cooldown_active', v_cooldown_active, 'elapsed_s', ROUND(v_elapsed)::int);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.confirm_anastomosis(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_anastomosis(uuid, text) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 3) Pionier-Weiche — claim legacy (terra utopia / Startnext)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_pioneer_legacy_claim(
  p_platform text, p_legacy_email text DEFAULT NULL,
  p_legacy_amount numeric DEFAULT NULL, p_legacy_proof text DEFAULT NULL, p_notes text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  IF p_platform IS NULL OR p_platform NOT IN ('terra_utopia', 'startnext') THEN RAISE EXCEPTION 'INVALID_PLATFORM'; END IF;
  IF p_legacy_amount IS NOT NULL AND p_legacy_amount < 0 THEN RAISE EXCEPTION 'INVALID_AMOUNT'; END IF;
  INSERT INTO public.pioneer_legacy_claims (user_id, platform, legacy_email, legacy_amount, legacy_proof, notes, status)
  VALUES (v_uid, p_platform, btrim(COALESCE(p_legacy_email, '')), p_legacy_amount, btrim(COALESCE(p_legacy_proof, '')), btrim(COALESCE(p_notes, '')), 'PENDING');
  PERFORM set_config('app.bypass_profile_guard', 'on', true);
  UPDATE public.profiles SET pioneer_verification_status = 'PENDING', last_active_at = NOW()
  WHERE id = v_uid AND pioneer_verification_status IN ('NONE', 'PENDING');
  PERFORM set_config('app.bypass_profile_guard', 'off', true);
  RETURN jsonb_build_object('ok', true, 'status', 'PENDING', 'platform', p_platform);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.submit_pioneer_legacy_claim(text, text, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_pioneer_legacy_claim(text, text, numeric, text, text) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 4) Misiones fundacionales Día 1 (Golden Hour server-side reales)
-- ------------------------------------------------------------
ALTER TABLE public.genesis_missions ADD COLUMN IF NOT EXISTS xp_rewards jsonb;

-- Trigger XP ampliado: si la misión define xp_rewards {"A"|"D"|"C": n} se usa;
-- si no, comportamiento legacy (skill_category + reputation_reward).
CREATE OR REPLACE FUNCTION public.trg_xp_on_mission_response()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $t$
DECLARE
  v_skill text; v_pillar text; v_xp integer; v_xp_rewards jsonb; v_key text; v_map_pillar text; v_amount int;
BEGIN
  IF NEW.review_status IS DISTINCT FROM 'auto_approved' THEN RETURN NEW; END IF;
  SELECT skill_category, COALESCE(reputation_reward, 0)::integer, xp_rewards
  INTO v_skill, v_xp, v_xp_rewards
  FROM public.genesis_missions WHERE id = NEW.mission_id;

  IF v_xp_rewards IS NOT NULL AND jsonb_typeof(v_xp_rewards) = 'object' AND v_xp_rewards <> '{}'::jsonb THEN
    FOR v_key IN SELECT jsonb_object_keys(v_xp_rewards) LOOP
      v_map_pillar := CASE lower(v_key)
        WHEN 'a' THEN 'environment' WHEN 'environment' THEN 'environment'
        WHEN 'd' THEN 'data'        WHEN 'data' THEN 'data'
        WHEN 'c' THEN 'community'   WHEN 'community' THEN 'community'
        ELSE NULL END;
      v_amount := COALESCE((v_xp_rewards ->> v_key)::int, 0);
      IF v_map_pillar IS NOT NULL AND v_amount > 0 THEN
        PERFORM public.internal_award_pillar_xp(NEW.user_id, v_map_pillar, v_amount,
          'submit_mission_response', 'mission_xp:' || NEW.id::text || ':' || lower(v_key));
      END IF;
    END LOOP;
    RETURN NEW;
  END IF;

  v_pillar := CASE v_skill
    WHEN 'community' THEN 'community' WHEN 'it' THEN 'data'
    WHEN 'environment' THEN 'environment' WHEN 'ambiente' THEN 'environment'
    ELSE 'environment' END;
  IF v_xp > 0 THEN
    PERFORM public.internal_award_pillar_xp(NEW.user_id, v_pillar, v_xp,
      'submit_mission_response', 'mission_xp:' || NEW.id::text);
  END IF;
  RETURN NEW;
END $t$;
DROP TRIGGER IF EXISTS trg_xp_on_mission_response ON public.user_quest_responses;
CREATE TRIGGER trg_xp_on_mission_response
  AFTER INSERT ON public.user_quest_responses
  FOR EACH ROW
  WHEN (NEW.review_status = 'auto_approved')
  EXECUTE FUNCTION public.trg_xp_on_mission_response();

-- Misión Nivel 1b — "Puntos & Trueque" (+15 P actor, +25 XP C, +25 XP D)
INSERT INTO public.genesis_missions (
  id, title, subtitle, description, response_type, response_options, correct_answers,
  status, category, level, skill_category, auto_approve, impact_credit_reward, referrer_reward,
  reputation_reward, xp_rewards, steps, start_date, end_date, version
) VALUES (
  'a1b00000-0000-4000-8000-00000000001b',
  'Nivel 1b: Puntos & Trueque',
  'Tutorial Día 1 · Misión 1',
  'Entiende qué significa un punto en el micelio y diseña tu primer trueque. Recompensa: +15 P para ti, eco para tu padrino, +25 XP Community y +25 XP Data.',
  'multi_step', '{}'::jsonb, '{}'::jsonb,
  'active', 'C', 1, 'community', true, 15, 8, 0,
  '{"C": 25, "D": 25}'::jsonb,
  '[
    {"type":"question","ui_type":"single_choice","is_required":true,
     "question":"¿Qué significa para ti un punto dentro del micelio?",
     "options":["Una unidad de trueque con valor real para la comunidad","Un certificado de impacto medible","Solo una cifra dentro de una app"]},
    {"type":"question","ui_type":"star_barometer","is_required":true,
     "question":"¿Qué parte de tu presupuesto digital destinarías a miembros de la comunidad frente a las grandes plataformas?",
     "min_label":"0% comunidad","max_label":"100% comunidad"},
    {"type":"question","ui_type":"percent_regulator","is_required":true,
     "question":"Distribuye 100% entre las categorías del futuro trueque:",
     "poles":[{"pole":"Alimentos regionales"},{"pole":"Artesanía local"},{"pole":"Conocimiento abierto"},{"pole":"Cuidado y salud"},{"pole":"Movilidad compartida"},{"pole":"Vivienda regenerativa"}]},
    {"type":"question","ui_type":"free_text","is_required":true,
     "question":"¿Qué te gustaría poder intercambiar primero? (mín. 15 caracteres)",
     "placeholder":"Ej.: horas de tutoría de compostaje por pan de masa madre…","min_chars":15}
  ]'::jsonb,
  NOW() - INTERVAL '1 day', NOW() + INTERVAL '10 years', 1
) ON CONFLICT (id) DO NOTHING;

-- Misión Nivel 1c — "m² vs. Árboles" (+10 P actor, +25 XP A, +25 XP D)
INSERT INTO public.genesis_missions (
  id, title, subtitle, description, response_type, response_options, correct_answers,
  status, category, level, skill_category, auto_approve, impact_credit_reward, referrer_reward,
  reputation_reward, xp_rewards, steps, start_date, end_date, version
) VALUES (
  'a1b00000-0000-4000-8000-00000000001c',
  'Nivel 1c: m² vs. Árboles',
  'Tutorial Día 1 · Misión 2',
  'El suelo vivo se mide en m², no en árboles sueltos. Recompensa: +10 P para ti, eco para tu padrino, +25 XP Ambiente y +25 XP Data.',
  'multi_step', '{}'::jsonb, '{}'::jsonb,
  'active', 'A', 1, 'environment', true, 10, 5, 0,
  '{"A": 25, "D": 25}'::jsonb,
  '[
    {"type":"question","ui_type":"single_choice","is_required":true,
     "question":"¿Qué prefieres asegurar y contar: metros cuadrados de suelo vivo o árboles sueltos?",
     "options":["Metros cuadrados de suelo vivo (m²)","Árboles individuales plantados","Ambos por igual"]},
    {"type":"question","ui_type":"percent_regulator","is_required":true,
     "question":"Distribuye 100% de importancia entre los pilares del impacto Chakra:",
     "poles":[{"pole":"Salud del suelo y biochar"},{"pole":"Agua"},{"pole":"Biodiversidad"},{"pole":"Familias locales"}]},
    {"type":"question","ui_type":"star_barometer","is_required":true,
     "question":"¿Cuánto te inspira este equilibrio entre suelo vivo y comunidad?",
     "min_label":"Poco","max_label":"Mucho"}
  ]'::jsonb,
  NOW() - INTERVAL '1 day', NOW() + INTERVAL '10 years', 1
) ON CONFLICT (id) DO NOTHING;

-- ------------------------------------------------------------
-- 5) Re-seed idempotente del Lote #1 (5.000 cuotas, fuente pública)
-- ------------------------------------------------------------
DO $$
DECLARE v_sponsor uuid;
BEGIN
  SELECT id INTO v_sponsor FROM public.profiles WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1;
  IF v_sponsor IS NULL THEN
    SELECT id INTO v_sponsor FROM public.profiles ORDER BY created_at ASC LIMIT 1;
  END IF;
  IF v_sponsor IS NOT NULL THEN
    INSERT INTO public.sponsor_pool_queue (batch_id, sponsor_user_id, shares_total, shares_remaining, source_type, is_public)
    VALUES ('00000000-0000-0000-0000-000000000001', v_sponsor, 5000, 5000, 'EUR_DONATION', true)
    ON CONFLICT (batch_id) DO NOTHING;
  END IF;
END $$;
