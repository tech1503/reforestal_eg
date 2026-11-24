-- =============================================================================
-- FASE 2 — RECONCILIACIÓN DE RPCs, STORAGE Y ESQUEMA DE STAGING
-- Archivo: 20261124000000_reconcile_staging_rpcs_and_storage.sql
-- Proyecto destino EXCLUSIVO: STAGING (zbpdmynzossclbkoisgx)
-- PROHIBIDO aplicar en Producción (qxtidtmsrozamhsrwfmm)
--
-- Este script es IDEMPOTENTE y NO DESTRUCTIVO (sin DROP TABLE / TRUNCATE).
-- Reconstruye los 9 RPCs faltantes (PGRST202) + el bucket de Storage `avatars`.
--
-- Réplica exacta en scripts/sql/33_reconcile_staging_rpcs_and_storage.sql
-- (convención histórica del proyecto). Mantener ambos archivos sincronizados.
-- =============================================================================

BEGIN;

-- =============================================================================
-- 0. STORAGE: BUCKET `avatars` (público) + POLÍTICAS RLS
-- =============================================================================
INSERT INTO storage.buckets (id, name, public)
VALUES ('avatars', 'avatars', true)
ON CONFLICT (id) DO UPDATE SET public = EXCLUDED.public;

-- Lectura pública de cualquier objeto del bucket avatars
DROP POLICY IF EXISTS "avatars_public_read" ON storage.objects;
CREATE POLICY "avatars_public_read"
ON storage.objects FOR SELECT
TO public
USING (bucket_id = 'avatars');

-- Inserción: sólo usuarios autenticados (el dueño se fija por storage)
DROP POLICY IF EXISTS "avatars_authenticated_insert" ON storage.objects;
CREATE POLICY "avatars_authenticated_insert"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (bucket_id = 'avatars' AND auth.uid() IS NOT NULL);

-- Actualización: sólo el propietario del objeto
DROP POLICY IF EXISTS "avatars_owner_update" ON storage.objects;
CREATE POLICY "avatars_owner_update"
ON storage.objects FOR UPDATE
TO authenticated
USING (bucket_id = 'avatars' AND owner = auth.uid())
WITH CHECK (bucket_id = 'avatars' AND owner = auth.uid());

-- Borrado: sólo el propietario del objeto
DROP POLICY IF EXISTS "avatars_owner_delete" ON storage.objects;
CREATE POLICY "avatars_owner_delete"
ON storage.objects FOR DELETE
TO authenticated
USING (bucket_id = 'avatars' AND owner = auth.uid());

-- =============================================================================
-- 0b. TABLA DE SOPORTE PARA REGALOS DE PUNTOS (no existía; no destructivo)
--     Evita contaminar land_dollar_tokens (cuyo trigger fuerza amount = 0).
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.points_gift_links (
    code                text PRIMARY KEY,
    sender_user_id      uuid NOT NULL,
    amount              integer NOT NULL CHECK (amount > 0),
    status              text NOT NULL DEFAULT 'active',
    claimed_by_user_id  uuid,
    claimed_at          timestamp with time zone,
    created_at          timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.points_gift_links OWNER TO postgres;
ALTER TABLE public.points_gift_links ENABLE ROW LEVEL SECURITY;
-- Sin políticas: acceso directo denegado; sólo vía RPC SECURITY DEFINER.

-- =============================================================================
-- 1. purchase_with_credits(p_user_id, p_product_id, p_quantity) -> jsonb
--    ExchangeSection.jsx:211. Descuenta del wallet (ic_ledger) e inserta en
--    user_purchases de forma atómica. Descuenta stock si no es ilimitado (-1).
-- =============================================================================
CREATE OR REPLACE FUNCTION public.purchase_with_credits(
    p_user_id    uuid,
    p_product_id uuid,
    p_quantity   integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $purchase$
DECLARE
    v_price          numeric;
    v_stock          integer;
    v_is_active      boolean;
    v_unlocks_quest  uuid;
    v_total          numeric;
    v_balance        numeric;
    v_remaining      numeric;
BEGIN
    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'AUTH_REQUIRED';
    END IF;
    -- Un usuario sólo puede comprar para sí mismo (salvo admin).
    IF p_user_id <> auth.uid() AND NOT public.is_admin_safe() THEN
        RAISE EXCEPTION 'FORBIDDEN: no puedes comprar en nombre de otro usuario';
    END IF;
    IF p_quantity IS NULL OR p_quantity <= 0 THEN
        RAISE EXCEPTION 'INVALID_QUANTITY';
    END IF;

    SELECT price, stock, is_active, unlocks_quest_id
      INTO v_price, v_stock, v_is_active, v_unlocks_quest
      FROM public.exchange_products
     WHERE id = p_product_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'PRODUCT_NOT_FOUND';
    END IF;
    IF v_is_active IS NOT TRUE THEN
        RAISE EXCEPTION 'PRODUCT_INACTIVE';
    END IF;
    IF v_stock <> -1 AND v_stock < p_quantity THEN
        RAISE EXCEPTION 'INSUFFICIENT_STOCK: solicitado %, disponible %', p_quantity, v_stock;
    END IF;

    v_total := v_price * p_quantity;

    SELECT COALESCE(SUM(amount), 0) INTO v_balance
      FROM public.ic_ledger
     WHERE user_id = p_user_id;

    IF v_balance < v_total THEN
        RAISE EXCEPTION 'INSUFFICIENT_CREDITS: requerido %, disponible %', v_total, v_balance;
    END IF;

    -- Asiento contable negativo (inmutable / append-only)
    INSERT INTO public.ic_ledger (user_id, amount, source, metadata, tax_origin, created_at)
    VALUES (
        p_user_id,
        -v_total,
        'exchange_purchase',
        jsonb_build_object(
            'product_id', p_product_id,
            'quantity',   p_quantity,
            'unit_price', v_price
        ),
        'SELF_REBATE',
        now()
    );

    -- Sincronizar caché impact_credits (si existe la fila)
    UPDATE public.impact_credits
       SET balance = balance - v_total, updated_at = now()
     WHERE user_id = p_user_id;

    -- Descontar stock (sólo si es finito)
    IF v_stock <> -1 THEN
        UPDATE public.exchange_products
           SET stock = stock - p_quantity
         WHERE id = p_product_id;
    END IF;

    -- Registro de compra
    INSERT INTO public.user_purchases (user_id, product_id, credits_spent, quantity, purchased_at, status)
    VALUES (p_user_id, p_product_id, v_total, p_quantity, now(), 'Completed');

    v_remaining := v_balance - v_total;

    RETURN jsonb_build_object(
        'success',       true,
        'credits_spent', v_total,
        'remaining',     v_remaining,
        'quantity',      p_quantity,
        'product_id',    p_product_id
    );
END;
$purchase$;

ALTER FUNCTION public.purchase_with_credits(uuid, uuid, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.purchase_with_credits(uuid, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.purchase_with_credits(uuid, uuid, integer) TO authenticated, service_role;

-- =============================================================================
-- 2. add_to_unvested_balance(user_id_input, amount_input) -> jsonb
--    src/lib/api.js:32. Registra saldo en maduración (upsert atómico).
-- =============================================================================
CREATE OR REPLACE FUNCTION public.add_to_unvested_balance(
    user_id_input uuid,
    amount_input  numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $unvested$
DECLARE
    v_new_unvested numeric;
BEGIN
    IF user_id_input IS NULL THEN
        RAISE EXCEPTION 'AUTH_REQUIRED';
    END IF;
    IF user_id_input <> auth.uid() AND NOT public.is_admin_safe() THEN
        RAISE EXCEPTION 'FORBIDDEN: no puedes modificar el saldo de otro usuario';
    END IF;
    IF amount_input IS NULL OR amount_input <= 0 THEN
        RAISE EXCEPTION 'INVALID_AMOUNT';
    END IF;

    INSERT INTO public.reforestal_user_balances (user_id, total_vested_balance, total_unvested_balance)
    VALUES (user_id_input, 0, amount_input)
    ON CONFLICT (user_id) DO UPDATE
       SET total_unvested_balance = public.reforestal_user_balances.total_unvested_balance + EXCLUDED.total_unvested_balance
    RETURNING total_unvested_balance INTO v_new_unvested;

    RETURN jsonb_build_object(
        'success',              true,
        'user_id',              user_id_input,
        'added',                amount_input,
        'total_unvested_balance', v_new_unvested
    );
END;
$unvested$;

ALTER FUNCTION public.add_to_unvested_balance(uuid, numeric) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.add_to_unvested_balance(uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_to_unvested_balance(uuid, numeric) TO authenticated, service_role;

-- =============================================================================
-- 3. generate_points_gift_link(p_user_id, p_amount) -> text
--    MyzelGiftPanel.jsx:46. Descuenta puntos (LIFO) y devuelve un short code.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.generate_points_gift_link(
    p_user_id uuid,
    p_amount  integer
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $gift$
DECLARE
    v_balance numeric;
    v_code    text;
BEGIN
    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'AUTH_REQUIRED';
    END IF;
    IF p_user_id <> auth.uid() AND NOT public.is_admin_safe() THEN
        RAISE EXCEPTION 'FORBIDDEN: no puedes regalar puntos en nombre de otro usuario';
    END IF;
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'INVALID_AMOUNT';
    END IF;

    SELECT COALESCE(SUM(amount), 0) INTO v_balance
      FROM public.ic_ledger
     WHERE user_id = p_user_id;

    IF v_balance < p_amount THEN
        RAISE EXCEPTION 'INSUFFICIENT_CREDITS: requerido %, disponible %', p_amount, v_balance;
    END IF;

    -- Salida de puntos (asiento negativo append-only)
    INSERT INTO public.ic_ledger (user_id, amount, source, metadata, tax_origin, created_at)
    VALUES (p_user_id, -p_amount, 'points_gift', jsonb_build_object('amount', p_amount), 'SELF_REBATE', now());

    UPDATE public.impact_credits
       SET balance = balance - p_amount, updated_at = now()
     WHERE user_id = p_user_id;

    v_code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 10));

    INSERT INTO public.points_gift_links (code, sender_user_id, amount, status)
    VALUES (v_code, p_user_id, p_amount, 'active');

    RETURN v_code;
END;
$gift$;

ALTER FUNCTION public.generate_points_gift_link(uuid, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.generate_points_gift_link(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_points_gift_link(uuid, integer) TO authenticated, service_role;

-- =============================================================================
-- 4. log_admin_action(p_action_type, p_target_table, p_target_id, p_details) -> jsonb
--    src/utils/securityUtils.js:58. Inserta evento en admin_audit_logs.
-- =============================================================================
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
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'AUTH_REQUIRED';
    END IF;

    -- Cast tolerante: sólo UUIDs válidos van a target_id; el resto se conserva en details.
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
REVOKE ALL ON FUNCTION public.log_admin_action(text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.log_admin_action(text, text, text, jsonb) TO authenticated, service_role;

-- =============================================================================
-- 5. admin_delete_user(target_user_id) -> jsonb
--    src/services/userService.js:11. Cascada lógica (best-effort) + borrado.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.admin_delete_user(
    target_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $deluser$
DECLARE
    r        record;
    v_deleted integer := 0;
BEGIN
    IF NOT public.is_admin_safe() THEN
        RAISE EXCEPTION 'FORBIDDEN: admin role required';
    END IF;
    IF target_user_id IS NULL THEN
        RAISE EXCEPTION 'TARGET_USER_ID_REQUIRED';
    END IF;

    -- Borrar filas dependientes en cualquier tabla pública con columna user_id
    FOR r IN
        SELECT table_name
          FROM information_schema.columns
         WHERE table_schema = 'public' AND column_name = 'user_id'
    LOOP
        BEGIN
            EXECUTE format('DELETE FROM public.%I WHERE user_id = $1', r.table_name)
               USING target_user_id;
            v_deleted := v_deleted + 1;
        EXCEPTION WHEN others THEN
            -- Ignorar tablas con FKs cruzadas o permisos; continuar la cascada.
            NULL;
        END;
    END LOOP;

    -- Borrar filas propias de points_gift_links (sender/claimed)
    BEGIN
        DELETE FROM public.points_gift_links
         WHERE sender_user_id = target_user_id OR claimed_by_user_id = target_user_id;
    EXCEPTION WHEN others THEN NULL;
    END;

    -- Eliminar la cuenta de autenticación (cascada a profiles si existe FK)
    BEGIN
        DELETE FROM auth.users WHERE id = target_user_id;
    EXCEPTION WHEN others THEN NULL;
    END;

    -- Asegurar borrado del perfil público
    BEGIN
        DELETE FROM public.profiles WHERE id = target_user_id;
    EXCEPTION WHEN others THEN NULL;
    END;

    RETURN jsonb_build_object('success', true, 'target_user_id', target_user_id, 'tables_cleared', v_deleted);
END;
$deluser$;

ALTER FUNCTION public.admin_delete_user(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_delete_user(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_user(uuid) TO authenticated, service_role;

-- =============================================================================
-- 6. admin_process_contribution(...) -> jsonb
--    ContributionForm.jsx:100 / PendingRegistrations.jsx:63 / UserManagement.jsx:181
--    Acredita una contribución manual y devuelve { success, short_code }.
--    Acepta la unión de parámetros opcionales usados por los 3 llamadores.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.admin_process_contribution(
    p_user_id         uuid,
    p_amount          numeric,
    p_notes           text  DEFAULT NULL,
    p_city            text  DEFAULT NULL,
    p_country         text  DEFAULT NULL,
    p_phone           text  DEFAULT NULL,
    p_pending_req_id  uuid  DEFAULT NULL,
    p_pioneer_status  text  DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $contrib$
DECLARE
    v_short_code text;
    v_ld_amount  numeric;
    v_contrib_id uuid;
BEGIN
    IF NOT public.is_admin_safe() THEN
        RAISE EXCEPTION 'FORBIDDEN: admin role required';
    END IF;

    IF p_user_id IS NULL OR p_amount IS NULL OR p_amount < 5 THEN
        RETURN jsonb_build_object('success', false, 'error', 'Invalid user or amount (min 5)');
    END IF;

    BEGIN
        -- 1. Registrar la contribución
        INSERT INTO public.contributions (
            user_id, contribution_amount, contribution_date, notes, city, country, phone, created_at, updated_at
        ) VALUES (
            p_user_id, p_amount, now(), p_notes, p_city, p_country, p_phone, now(), now()
        )
        RETURNING id INTO v_contrib_id;

        -- 2. Land Dollars asociados al tier (0 si no hay coincidencia)
        SELECT COALESCE(land_dollars_reward, 0)
          INTO v_ld_amount
          FROM public.support_levels
         WHERE is_active = true AND min_amount <= p_amount
         ORDER BY min_amount DESC
         LIMIT 1;
        v_ld_amount := COALESCE(v_ld_amount, 0);

        -- 3. Generar token Land Dollar (short_code)
        v_short_code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 10));
        INSERT INTO public.land_dollar_tokens (user_id, amount, short_code, status, is_active, issued_date, created_at)
        VALUES (p_user_id, v_ld_amount, v_short_code, 'issued', true, now(), now());

        -- 4. Aprobar la solicitud pendiente si se originó desde una
        IF p_pending_req_id IS NOT NULL THEN
            UPDATE public.pending_registrations
               SET status = 'approved'
             WHERE id = p_pending_req_id AND status = 'pending';
        END IF;

        -- 5. Actualizar estado de pionero si se solicitó
        IF p_pioneer_status IS NOT NULL THEN
            INSERT INTO public.founding_pioneer_metrics (user_id, founding_pioneer_access_status)
            VALUES (p_user_id, p_pioneer_status)
            ON CONFLICT (user_id) DO UPDATE
               SET founding_pioneer_access_status = EXCLUDED.founding_pioneer_access_status,
                   updated_at = now();
        END IF;

        RETURN jsonb_build_object(
            'success',        true,
            'short_code',     v_short_code,
            'contribution_id', v_contrib_id,
            'land_dollars',   v_ld_amount
        );
    EXCEPTION WHEN others THEN
        RETURN jsonb_build_object('success', false, 'error', SQLERRM);
    END;
END;
$contrib$;

ALTER FUNCTION public.admin_process_contribution(uuid, numeric, text, text, text, text, uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_process_contribution(uuid, numeric, text, text, text, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_process_contribution(uuid, numeric, text, text, text, text, uuid, text) TO authenticated, service_role;

-- =============================================================================
-- 7. admin_reset_user_scoring(p_user_id) -> jsonb
--    AdminUserScoring.jsx:53. Borra historial y resetea métricas del usuario.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.admin_reset_user_scoring(
    p_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $reset$
BEGIN
    IF NOT public.is_admin_safe() THEN
        RAISE EXCEPTION 'FORBIDDEN: admin role required';
    END IF;
    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'USER_ID_REQUIRED';
    END IF;

    DELETE FROM public.gamification_history WHERE user_id = p_user_id;

    UPDATE public.founding_pioneer_metrics
       SET total_impact_credits_earned = 0,
           evaluation_score            = 0,
           rank                        = NULL,
           contribution_count          = 0,
           monthly_activity_score      = 0,
           reputation_score            = 0,
           last_activity_date          = NULL,
           updated_at                  = now()
     WHERE user_id = p_user_id;

    RETURN jsonb_build_object('success', true, 'user_id', p_user_id);
END;
$reset$;

ALTER FUNCTION public.admin_reset_user_scoring(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_reset_user_scoring(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reset_user_scoring(uuid) TO authenticated, service_role;

-- =============================================================================
-- 8. get_user_history(p_user_id, p_limit) -> TABLE(...)
--    AdminUserHistoryModal.jsx:22. Devuelve el historial de gamification.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.get_user_history(
    p_user_id uuid,
    p_limit   integer DEFAULT 100
)
RETURNS TABLE (
    id                      uuid,
    action_date             timestamp with time zone,
    action_type             text,
    action_name             text,
    impact_credits_awarded  numeric
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $hist$
BEGIN
    IF NOT public.is_admin_safe() THEN
        RAISE EXCEPTION 'FORBIDDEN: admin role required';
    END IF;
    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'USER_ID_REQUIRED';
    END IF;

    RETURN QUERY
    SELECT gh.id,
           gh.action_date,
           gh.action_type,
           gh.action_name,
           gh.impact_credits_awarded
      FROM public.gamification_history gh
     WHERE gh.user_id = p_user_id
     ORDER BY gh.action_date DESC
     LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 100), 500));
END;
$hist$;

ALTER FUNCTION public.get_user_history(uuid, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_user_history(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_history(uuid, integer) TO authenticated, service_role;

-- =============================================================================
-- 9. limit_founding_pioneers_top_100() -> jsonb
--    AdminFoundingPioneerRanking.jsx:44. Revoca acceso a rank > 100.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.limit_founding_pioneers_top_100()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $top100$
DECLARE
    v_revoked integer := 0;
BEGIN
    IF NOT public.is_admin_safe() THEN
        RAISE EXCEPTION 'FORBIDDEN: admin role required';
    END IF;

    -- Actualizar rank y estado de TODOS los aprobados según su puntuación
    WITH ranked AS (
        SELECT user_id,
               ROW_NUMBER() OVER (
                   ORDER BY evaluation_score DESC,
                            total_impact_credits_earned DESC,
                            created_at ASC
               ) AS rn
          FROM public.founding_pioneer_metrics
         WHERE founding_pioneer_access_status = 'approved'
    )
    UPDATE public.founding_pioneer_metrics f
       SET rank = r.rn,
           founding_pioneer_access_status = CASE WHEN r.rn > 100 THEN 'revoked' ELSE 'approved' END,
           founding_pioneer_revoke_date = CASE WHEN r.rn > 100 THEN now() ELSE f.founding_pioneer_revoke_date END,
           updated_at = now()
      FROM ranked r
     WHERE f.user_id = r.user_id;

    GET DIAGNOSTICS v_revoked = ROW_COUNT;

    RETURN jsonb_build_object('success', true, 'affected', v_revoked);
END;
$top100$;

ALTER FUNCTION public.limit_founding_pioneers_top_100() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.limit_founding_pioneers_top_100() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.limit_founding_pioneers_top_100() TO authenticated, service_role;

COMMIT;

-- =============================================================================
-- VERIFICACIÓN (opcional, ejecutar por separado tras el COMMIT)
-- -----------------------------------------------------------------------------
-- SELECT id, public FROM storage.buckets WHERE id = 'avatars';
-- SELECT proname, pg_get_function_identity_arguments(oid)
--   FROM pg_proc WHERE pronamespace = 'public'::regnamespace
--    AND proname IN ('purchase_with_credits','add_to_unvested_balance',
--      'generate_points_gift_link','log_admin_action','admin_delete_user',
--      'admin_process_contribution','admin_reset_user_scoring',
--      'get_user_history','limit_founding_pioneers_top_100');
-- =============================================================================