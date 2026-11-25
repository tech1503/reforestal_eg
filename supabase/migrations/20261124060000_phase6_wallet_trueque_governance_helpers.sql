-- ============================================================
-- 20261124060000_phase6_wallet_trueque_governance_helpers.sql
-- FASE 6 — Wallet 3 cestas & Cosecha §15b GenG, Grafo Myzel 2D +
-- Dual-Unlocking, Suscripciones + Kündigungsbremse, Trueque,
-- Gobernanza y Lotería Serendipity.
--
-- Reglas: idempotente (IF NOT EXISTS / OR REPLACE / DO $$ guards),
-- sin BOM, sin BEGIN/COMMIT (el runner de Supabase envuelve la migración),
-- CERO DROP TABLE, cero DROP FUNCTION (todas las RPCs son nuevas).
-- ============================================================

-- ------------------------------------------------------------
-- 1) ACTIVACIÓN REVERSIBLE DE ADMIN EN STAGING
--    agustinaa1503@gmail.com → rol 'admin' en roles/users_roles
--    (+ profiles.role='admin' para is_admin_safe(), reversible con
--    UPDATE profiles SET role='user') y vínculo TEMPORAL del Lote #1
--    (5.000 cuotas, batch 00000000-...-0001) de sponsor_pool_queue a su
--    id — el esquema queda desacoplado y se puede reasignar después.
--    Si el usuario aún no existe en auth.users, el bloque no hace nada y
--    la semilla queda preparada para ejecutarse en cuanto se registre
--    (basta re-correr esta migración o el bloque equivalente).
-- ------------------------------------------------------------
DO $$
DECLARE v_uid uuid; v_admin_role uuid;
BEGIN
  SELECT u.id INTO v_uid FROM auth.users u WHERE lower(u.email) = 'agustinaa1503@gmail.com' LIMIT 1;
  IF v_uid IS NULL THEN
    RAISE NOTICE 'PHASE6_ADMIN_SEED: agustinaa1503@gmail.com aún no existe en auth.users — semilla preparada, se activará al registrarse (re-ejecutar este bloque).';
    RETURN;
  END IF;
  INSERT INTO public.roles (name, description)
  SELECT 'admin', 'Administrador/a del sistema (staging: agustinaa1503@gmail.com, reversible)'
  WHERE NOT EXISTS (SELECT 1 FROM public.roles WHERE name = 'admin');
  SELECT id INTO v_admin_role FROM public.roles WHERE name = 'admin' LIMIT 1;
  INSERT INTO public.users_roles (user_id, role_id)
  SELECT v_uid, v_admin_role
  WHERE NOT EXISTS (SELECT 1 FROM public.users_roles WHERE user_id = v_uid AND role_id = v_admin_role);
  -- is_admin_safe() lee profiles.role: hacerlo reversible con UPDATE profiles SET role='user'
  UPDATE public.profiles SET role = 'admin', updated_at = NOW() WHERE id = v_uid AND role <> 'admin';
  -- Vínculo temporal del Lote #1 (5.000 cuotas) al perfil admin de staging
  UPDATE public.sponsor_pool_queue SET sponsor_user_id = v_uid
  WHERE batch_id = '00000000-0000-0000-0000-000000000001' AND sponsor_user_id <> v_uid;
END $$;

-- ------------------------------------------------------------
-- 2) exchange_products: extensión Fase 6 (Trueque)
--    kind: AMAZON (chakras amazónicas/merch) | LD_PHYSICAL (pull de
--    Land-Dollars físicos) | LD_WAX (edición Wachssiegel) | PHYSICAL
--    (artículos físicos, p. ej. Cortafuegos Sybil Nivel 3)
-- ------------------------------------------------------------
ALTER TABLE public.exchange_products ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'AMAZON';
ALTER TABLE public.exchange_products ADD COLUMN IF NOT EXISTS price_points INTEGER;
ALTER TABLE public.exchange_products ADD COLUMN IF NOT EXISTS eur_fee NUMERIC NOT NULL DEFAULT 0;      -- componente EUR neto (envío/impresión) → myzel_distribute_cashflow
ALTER TABLE public.exchange_products ADD COLUMN IF NOT EXISTS requires_verified BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.exchange_products ADD COLUMN IF NOT EXISTS wax_seal BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.exchange_products ADD COLUMN IF NOT EXISTS ld_bills_per_unit INTEGER NOT NULL DEFAULT 1; -- billetes físicos por unidad (Paquete 5 → 5)

-- Semilla idempotente de productos reales representativos (solo si el nombre no existe)
INSERT INTO public.exchange_products (name, description, price, category, stock, is_active, kind, price_points, eur_fee, requires_verified, wax_seal, ld_bills_per_unit, impact_description)
SELECT 'Paquete 5 Land-Dollars Estándar', '5 billetes físicos Land-Dollar (pull request): 100 P LIFO por billete + tasa EUR de envío/impresión. Los puntos se reciclan al 100% en Topf B y recibes +5 créditos Land-Dollar prepagados.', 500, 'land_dollar', -1, true, 'LD_PHYSICAL', 500, 2.50, true, false, 5, '+5 Land-Dollar físicos para ti o tu ahijado'
WHERE NOT EXISTS (SELECT 1 FROM public.exchange_products WHERE name = 'Paquete 5 Land-Dollars Estándar');

INSERT INTO public.exchange_products (name, description, price, category, stock, is_active, kind, price_points, eur_fee, requires_verified, wax_seal, ld_bills_per_unit, impact_description)
SELECT 'Edición Wachssiegel — 5 Sobres Lacrados', 'Edición especial lacrada: 5 sobres con sello de cera. Requiere wax_seal_privilege_tier TRIAL_LVL3 o FULL_PRIVILEGE (certificación Feld-Pionier). 100 P LIFO por billete + tasa EUR.', 500, 'land_dollar', -1, true, 'LD_WAX', 500, 7.50, true, true, 5, 'Edición coleccionista con sello de cera'
WHERE NOT EXISTS (SELECT 1 FROM public.exchange_products WHERE name = 'Edición Wachssiegel — 5 Sobres Lacrados');

INSERT INTO public.exchange_products (name, description, price, category, stock, is_active, kind, price_points, eur_fee, requires_verified, wax_seal, ld_bills_per_unit, impact_description)
SELECT 'Cacao Arriba Nacional — Pastaza', 'Cacao Arriba Nacional de las chakras de Pastaza (Ecuador). Compra en puntos LIFO + componente EUR neto que fluye al micelio (cashflow 90/10).', 400, 'amazonas', -1, true, 'AMAZON', 400, 6.00, false, false, 1, 'Apoya directamente las chakras amazónicas'
WHERE NOT EXISTS (SELECT 1 FROM public.exchange_products WHERE name = 'Cacao Arriba Nacional — Pastaza');

INSERT INTO public.exchange_products (name, description, price, category, stock, is_active, kind, price_points, eur_fee, requires_verified, wax_seal, ld_bills_per_unit, impact_description)
SELECT 'Vainilla Amazónica', 'Vainilla amazónica de cultivo agroforestal en Pastaza. Compra en puntos LIFO + componente EUR neto.', 650, 'amazonas', -1, true, 'AMAZON', 650, 9.50, false, false, 1, 'Producto agroforestal de la selva viva'
WHERE NOT EXISTS (SELECT 1 FROM public.exchange_products WHERE name = 'Vainilla Amazónica');

INSERT INTO public.exchange_products (name, description, price, category, stock, is_active, kind, price_points, eur_fee, requires_verified, wax_seal, ld_bills_per_unit, impact_description)
SELECT 'Merch oficial Reforestal eG', 'Merch oficial de la cooperativa. Compra en puntos LIFO + componente EUR neto.', 300, 'merch', -1, true, 'AMAZON', 300, 3.50, false, false, 1, 'Lleva el micelio contigo'
WHERE NOT EXISTS (SELECT 1 FROM public.exchange_products WHERE name = 'Merch oficial Reforestal eG');

INSERT INTO public.exchange_products (name, description, price, category, stock, is_active, kind, price_points, eur_fee, requires_verified, wax_seal, ld_bills_per_unit, impact_description)
SELECT 'Cortafuegos Sybil Nivel 3', 'Equipo físico de protección (cortafuegos) nivel Sybil 3. Solo para miembros verificados §15b GenG (VERIFIED_MEMBER_15GENG).', 1500, 'seguridad', -1, true, 'PHYSICAL', 1500, 12.00, true, false, 1, 'Protección física del territorio reforestado'
WHERE NOT EXISTS (SELECT 1 FROM public.exchange_products WHERE name = 'Cortafuegos Sybil Nivel 3');

-- ------------------------------------------------------------
-- 3) RLS de lectura/escritura para gobernanza y suscripciones
--    (proposals/votes/subscriptions tenían RLS activo sin policies)
-- ------------------------------------------------------------
GRANT SELECT ON public.proposals TO authenticated;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='proposals' AND policyname='proposals_read') THEN
    EXECUTE 'CREATE POLICY "proposals_read" ON public.proposals FOR SELECT TO authenticated USING (status <> ''draft'' OR created_by = auth.uid())';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='proposals' AND policyname='proposals_insert_own') THEN
    EXECUTE 'CREATE POLICY "proposals_insert_own" ON public.proposals FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid())';
  END IF;
END $$;

GRANT SELECT ON public.votes TO authenticated;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='votes' AND policyname='votes_read') THEN
    EXECUTE 'CREATE POLICY "votes_read" ON public.votes FOR SELECT TO authenticated USING (true)';
  END IF;
END $$;
-- votes solo se inserta vía submit_governance_vote (SECURITY DEFINER)

GRANT SELECT ON public.subscriptions TO authenticated;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='subscriptions' AND policyname='subscriptions_read_own') THEN
    EXECUTE 'CREATE POLICY "subscriptions_read_own" ON public.subscriptions FOR SELECT TO authenticated USING (user_id = auth.uid() OR is_admin_safe())';
  END IF;
END $$;
-- suscripciones solo se crean vía activate_subscription (SECURITY DEFINER)
-- y se cancelan vía cancel_subscription_with_brake (SECURITY DEFINER)

-- ------------------------------------------------------------
-- 4) RPC: purchase_trueque_item — compra en el Espacio Trueque
--    (SECURITY DEFINER, search_path = public)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.purchase_trueque_item(p_product_id uuid, p_quantity int DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_prod record; v_stage text; v_wax text;
  v_qty int; v_points int; v_bills int; v_key text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  v_qty := COALESCE(p_quantity, 1);
  IF v_qty <= 0 THEN RAISE EXCEPTION 'QUANTITY_MUST_BE_POSITIVE'; END IF;

  SELECT * INTO v_prod FROM public.exchange_products WHERE id = p_product_id AND is_active = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'PRODUCT_NOT_FOUND_OR_INACTIVE'; END IF;
  IF v_prod.price_points IS NULL OR v_prod.price_points <= 0 THEN RAISE EXCEPTION 'PRODUCT_HAS_NO_POINT_PRICE'; END IF;

  SELECT membership_stage, wax_seal_privilege_tier INTO v_stage, v_wax FROM public.profiles WHERE id = v_uid;

  -- Artículos físicos (incl. pull de Land-Dollars físicos y Wachssiegel)
  -- exigen membresía verificada §§ 15/15b GenG
  IF v_prod.kind IN ('PHYSICAL', 'LD_PHYSICAL', 'LD_WAX') AND v_stage <> 'VERIFIED_MEMBER_15GENG' THEN
    RAISE EXCEPTION 'PHYSICAL_REQUIRES_VERIFIED_MEMBER_15GENG';
  END IF;
  -- Edición Wachssiegel: privilegio de sello de cera
  IF v_prod.wax_seal AND COALESCE(v_wax, 'NONE') NOT IN ('TRIAL_LVL3', 'FULL_PRIVILEGE') THEN
    RAISE EXCEPTION 'WAX_SEAL_PRIVILEGE_REQUIRED (TRIAL_LVL3 o FULL_PRIVILEGE)';
  END IF;

  v_points := v_prod.price_points * v_qty;
  v_key := 'trueque:' || v_uid::text || ':' || p_product_id::text || ':' || v_qty::text || ':' || to_char(NOW(), 'YYYYMMDDHH24MI');

  -- Deducción LIFO de puntos inmaduros (< 90 días)
  PERFORM public.internal_lifo_deduct(v_uid, v_points, 'trueque_purchase', jsonb_build_object('product_id', p_product_id, 'kind', v_prod.kind, 'qty', v_qty, 'idem', v_key));

  -- Registro de la compra
  INSERT INTO public.user_purchases (user_id, product_id, credits_spent, quantity, status)
  VALUES (v_uid, p_product_id, v_points, v_qty, 'Completed');

  IF v_prod.kind IN ('LD_PHYSICAL', 'LD_WAX') THEN
    -- 100% de los puntos se recicla en Topf B (pool_counter_financing_ledger)
    INSERT INTO public.pool_counter_financing_ledger (pool, amount_points, reason, related_user_id)
    VALUES ('TOPF_B', v_points, 'trueque_ld_recycle:' || v_prod.kind, v_uid);
    -- +créditos Land-Dollar prepagados (billetes por unidad × cantidad)
    v_bills := v_qty * COALESCE(v_prod.ld_bills_per_unit, 1);
    PERFORM set_config('app.bypass_profile_guard', 'on', true);
    UPDATE public.profiles SET prepaid_ld_credits = prepaid_ld_credits + v_bills, last_active_at = NOW() WHERE id = v_uid;
    PERFORM set_config('app.bypass_profile_guard', 'off', true);
  END IF;

  -- Componente EUR neto (envío/impresión/producto) → cashflow 90/10 al micelio
  IF COALESCE(v_prod.eur_fee, 0) > 0 THEN
    PERFORM public.myzel_distribute_cashflow(v_uid, v_prod.eur_fee * v_qty, 'trueque_eur', jsonb_build_object('product_id', p_product_id, 'qty', v_qty));
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'product_id', p_product_id,
    'kind', v_prod.kind,
    'quantity', v_qty,
    'points_spent', v_points,
    'eur_fee_charged', COALESCE(v_prod.eur_fee, 0) * v_qty,
    'ld_bills_credited', CASE WHEN v_prod.kind IN ('LD_PHYSICAL','LD_WAX') THEN v_qty * COALESCE(v_prod.ld_bills_per_unit, 1) ELSE 0 END,
    'recycled_to_topf_b', CASE WHEN v_prod.kind IN ('LD_PHYSICAL','LD_WAX') THEN v_points ELSE 0 END
  );
END $fn$;
GRANT EXECUTE ON FUNCTION public.purchase_trueque_item(uuid, int) TO authenticated;

-- ------------------------------------------------------------
-- 5) RPC: get_myzel_2d_graph — visualizador 2D del Micelio en UNA llamada
--    Nodos (grados 1-4) + aristas (referrer/anastomosis) + grados abiertos
--    (suscripción o pase LIFO 30d con garantía 1,5× y cap 5×) + impulsos
--    pendientes (knocking) por grado cerrado 2/3/4.
-- ------------------------------------------------------------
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

  -- Grados abiertos: suscripción activa + pases LIFO 30d (garantía 1,5×, cap 5×)
  SELECT CASE s.plan_type::text WHEN 'Paladín/a' THEN 4 WHEN 'Campeón/a' THEN 3 WHEN 'Guardián/a' THEN 2 ELSE 1 END
  INTO v_plan_grades
  FROM public.subscriptions s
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
           'min_guarantee_target', u.min_guarantee_target,   -- 1,5× points_spent
           'hard_cap_target', u.hard_cap_target,             -- 5× points_spent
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

-- ------------------------------------------------------------
-- 6) RPC: activate_subscription — activa un plan cooperativo oficial
--    exigiendo la verificación legal §§ 15/15b GenG previa
--    (compuerta legal también aplicada en el frontend).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.activate_subscription(p_plan text, p_idempotency_key text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_uid uuid := auth.uid(); v_stage text; v_plan subscription_plan_type; v_existing record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT membership_stage INTO v_stage FROM public.profiles WHERE id = v_uid;
  IF v_stage <> 'VERIFIED_MEMBER_15GENG' THEN
    RAISE EXCEPTION 'LEGAL_VERIFICATION_15_15B_GENG_REQUIRED: completa el formulario §§ 15/15b GenG antes de una suscripción de pago';
  END IF;
  v_plan := CASE lower(btrim(COALESCE(p_plan, '')))
    WHEN 'explorador/a' THEN 'Explorador/a'::subscription_plan_type
    WHEN 'guardián/a' THEN 'Guardián/a'::subscription_plan_type
    WHEN 'campeón/a' THEN 'Campeón/a'::subscription_plan_type
    WHEN 'paladín/a' THEN 'Paladín/a'::subscription_plan_type
    ELSE NULL END;
  IF v_plan IS NULL THEN RAISE EXCEPTION 'INVALID_PLAN'; END IF;

  SELECT * INTO v_existing FROM public.subscriptions
  WHERE user_id = v_uid AND status::text = 'active' ORDER BY start_date DESC LIMIT 1;
  IF FOUND AND v_existing.plan_type = v_plan THEN
    RETURN jsonb_build_object('ok', true, 'already_active', true, 'plan', v_plan::text, 'open_grades', public.myzel_open_grades(v_uid));
  END IF;
  IF FOUND THEN
    UPDATE public.subscriptions SET status = 'cancelled', end_date = NOW() WHERE id = v_existing.id;
  END IF;
  INSERT INTO public.subscriptions (user_id, plan_type, status, start_date)
  VALUES (v_uid, v_plan, 'active', NOW());
  UPDATE public.profiles SET last_active_at = NOW() WHERE id = v_uid;
  RETURN jsonb_build_object('ok', true, 'plan', v_plan::text, 'open_grades', public.myzel_open_grades(v_uid));
END $fn$;
GRANT EXECUTE ON FUNCTION public.activate_subscription(text, text) TO authenticated;
