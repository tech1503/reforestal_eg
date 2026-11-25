-- ============================================================
-- FASE 8 — Stripe (Checkout + Webhook idempotente) + Pases Wallet
--           + blindaje de activate_subscription (solo webhook)
-- Proyecto: zbpdmynzossclbkoisgx (Reforestal-Staging)
-- Reglas: idempotente · 0 DROP TABLE · 0 BEGIN/COMMIT · sin BOM
-- ============================================================

-- ------------------------------------------------------------
-- 1) TABLA DE IDEMPOTENCIA DE WEBHOOKS STRIPE
--    clave primaria = event.id de Stripe → un evento = un proceso
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stripe_webhook_events (
  id text PRIMARY KEY,                    -- stripe event id (evt_...)
  type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  result jsonb,
  processed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.stripe_webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stripe_webhook_events FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.stripe_webhook_events TO service_role;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stripe_webhook_events' AND policyname = 'stripe_webhook_events_service_all') THEN
    CREATE POLICY stripe_webhook_events_service_all ON public.stripe_webhook_events
      FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- ------------------------------------------------------------
-- 2) AUDITORÍA DE EMISIÓN DE PASES WALLET (Apple / Google)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.wallet_pass_issues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users (id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('APPLE', 'GOOGLE', 'MANIFEST')),
  pass_serial text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.wallet_pass_issues ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallet_pass_issues FROM anon;
GRANT SELECT ON public.wallet_pass_issues TO authenticated;
GRANT INSERT ON public.wallet_pass_issues TO service_role;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'wallet_pass_issues' AND policyname = 'wallet_pass_issues_own_select') THEN
    CREATE POLICY wallet_pass_issues_own_select ON public.wallet_pass_issues
      FOR SELECT TO authenticated USING (auth.uid() = user_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'wallet_pass_issues' AND policyname = 'wallet_pass_issues_service_all') THEN
    CREATE POLICY wallet_pass_issues_service_all ON public.wallet_pass_issues
      FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- ------------------------------------------------------------
-- 3) LOG DE EMAILS DE CRON (dedup de avisos 90 días, Resend)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cron_email_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users (id) ON DELETE CASCADE,
  kind text NOT NULL,
  provider_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  sent_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.cron_email_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cron_email_log FROM anon, authenticated;
GRANT SELECT, INSERT ON public.cron_email_log TO service_role;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'cron_email_log' AND policyname = 'cron_email_log_service_all') THEN
    CREATE POLICY cron_email_log_service_all ON public.cron_email_log
      FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- ------------------------------------------------------------
-- 4) TRAZABILIDAD STRIPE EN SUSCRIPCIONES
-- ------------------------------------------------------------
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS stripe_customer_id text;
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS stripe_subscription_id text;
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS stripe_checkout_session_id text;
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS last_payment_net_eur numeric;
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS last_payment_at timestamptz;

-- ------------------------------------------------------------
-- 5) WRAPPERS service_role PARA EL WEBHOOK DE STRIPE
--    Impersonan al usuario vía request.jwt.claims (is_local) para reutilizar
--    los RPCs SECURITY DEFINER existentes sin reabrirlos a authenticated.
-- ------------------------------------------------------------

-- 5.1) Marca idempotente del evento (devuelve inserted = true solo la 1.ª vez)
CREATE OR REPLACE FUNCTION public.stripe_internal_mark_event(p_event_id text, p_type text, p_payload jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_rows int := 0;
BEGIN
  INSERT INTO public.stripe_webhook_events (id, type, payload)
  VALUES (p_event_id, p_type, COALESCE(p_payload, '{}'::jsonb))
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN jsonb_build_object('inserted', v_rows > 0, 'event_id', p_event_id);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.stripe_internal_mark_event(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stripe_internal_mark_event(text, text, jsonb) TO service_role;

-- 5.2) Activa suscripción verificada por webhook + dispersa m² + cashflow NETO
--      neto real = bruto − IVA (19 % incluido) − fee Stripe (1,5 % + 0,25 €)
CREATE OR REPLACE FUNCTION public.stripe_internal_activate_subscription(
  p_user_id uuid, p_plan text, p_idempotency_key text DEFAULT NULL,
  p_amount_eur_net numeric DEFAULT 0, p_stripe_session_id text DEFAULT NULL,
  p_stripe_subscription_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_dm2 int; v_plan subscription_plan_type; v_sub record;
BEGIN
  IF p_user_id IS NULL OR p_plan IS NULL THEN RAISE EXCEPTION 'USER_AND_PLAN_REQUIRED'; END IF;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_user_id::text, 'role', 'authenticated')::text, true);

  -- Activa el plan vía el RPC existente (exige VERIFIED_MEMBER_15GENG)
  PERFORM public.activate_subscription(p_plan, COALESCE(p_idempotency_key, 'stripe:' || p_user_id::text || ':' || p_stripe_session_id));

  v_plan := CASE lower(btrim(p_plan))
    WHEN 'explorador/a' THEN 'Explorador/a'::subscription_plan_type
    WHEN 'guardián/a' THEN 'Guardián/a'::subscription_plan_type
    WHEN 'campeón/a' THEN 'Campeón/a'::subscription_plan_type
    WHEN 'paladín/a' THEN 'Paladín/a'::subscription_plan_type
    ELSE NULL END;
  v_dm2 := CASE v_plan::text WHEN 'Explorador/a' THEN 100 WHEN 'Guardián/a' THEN 400 WHEN 'Campeón/a' THEN 1500 WHEN 'Paladín/a' THEN 3000 ELSE 0 END;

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

  -- Dispersa los m² directos del plan (1 / 4 / 15 / 30 m²) como dm² consolidados
  IF v_dm2 > 0 THEN
    INSERT INTO public.share_conversions (user_id, shares_converted, mature_points_spent)
    VALUES (p_user_id, v_dm2 / 100, 0);
  END IF;

  -- Cashflow con el importe NETO real: 90 % Topf B / 10 % Grados 1–4 + 50 XP A/D/C
  IF p_amount_eur_net > 0 THEN
    PERFORM public.myzel_distribute_cashflow(p_user_id, p_amount_eur_net, 'stripe_subscription',
      jsonb_build_object('stripe_session', p_stripe_session_id, 'stripe_subscription', p_stripe_subscription_id, 'plan', v_plan::text));
  END IF;

  RETURN jsonb_build_object('ok', true, 'user_id', p_user_id, 'plan', v_plan::text, 'dm2', v_dm2, 'net_eur', p_amount_eur_net);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.stripe_internal_activate_subscription(uuid, text, text, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stripe_internal_activate_subscription(uuid, text, text, numeric, text, text) TO service_role;

-- 5.3) Trueque con pago EUR vía Stripe: liquida puntos LIFO + acredita
--      prepaid_ld_credits (paquetes LD) + cashflow (purchase_trueque_item ya
--      dispara myzel_distribute_cashflow con la tasa EUR del producto; si el
--      producto no tiene tasa EUR, se distribuye aquí el neto de Stripe)
CREATE OR REPLACE FUNCTION public.stripe_internal_trueque(
  p_user_id uuid, p_product_id uuid, p_quantity int DEFAULT 1,
  p_amount_eur_net numeric DEFAULT 0, p_stripe_session_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_res jsonb; v_eur_fee numeric;
BEGIN
  IF p_user_id IS NULL OR p_product_id IS NULL THEN RAISE EXCEPTION 'USER_AND_PRODUCT_REQUIRED'; END IF;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_user_id::text, 'role', 'authenticated')::text, true);

  -- Liquida puntos LIFO + pago EUR + prepaid_ld_credits + cashflow interno
  v_res := public.purchase_trueque_item(p_product_id, COALESCE(p_quantity, 1));

  SELECT COALESCE(eur_fee, 0) INTO v_eur_fee FROM public.exchange_products WHERE id = p_product_id;
  IF COALESCE(v_eur_fee, 0) = 0 AND p_amount_eur_net > 0 THEN
    PERFORM public.myzel_distribute_cashflow(p_user_id, p_amount_eur_net, 'trueque_eur',
      jsonb_build_object('stripe_session', p_stripe_session_id, 'product_id', p_product_id));
  END IF;

  RETURN jsonb_build_object('ok', true, 'purchase', v_res, 'net_eur', p_amount_eur_net);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.stripe_internal_trueque(uuid, uuid, int, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stripe_internal_trueque(uuid, uuid, int, numeric, text) TO service_role;

-- 5.4) Donación EUR al Fondo de Padrinos vía Stripe (50 % puntos +30 XP C/dm², 50 % cuotas)
CREATE OR REPLACE FUNCTION public.stripe_internal_sponsor_pool(
  p_user_id uuid, p_eur_amount numeric, p_idempotency_key text DEFAULT NULL, p_stripe_session_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_res jsonb;
BEGIN
  IF p_user_id IS NULL OR p_eur_amount IS NULL THEN RAISE EXCEPTION 'USER_AND_AMOUNT_REQUIRED'; END IF;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_user_id::text, 'role', 'authenticated')::text, true);
  v_res := public.donate_to_sponsor_pool(p_eur_amount, NULL, COALESCE(p_idempotency_key, 'stripe-donate:' || p_stripe_session_id));
  RETURN jsonb_build_object('ok', true, 'donation', v_res);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.stripe_internal_sponsor_pool(uuid, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stripe_internal_sponsor_pool(uuid, numeric, text, text) TO service_role;

-- 5.5) Cancelación verificada por Stripe (customer.subscription.deleted):
--      Kündigungsbremse — conserva exactamente el 50 % de los puntos inmaduros
CREATE OR REPLACE FUNCTION public.stripe_internal_cancel(
  p_user_id uuid, p_subscription_id uuid DEFAULT NULL, p_stripe_subscription_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_res jsonb;
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'USER_REQUIRED'; END IF;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_user_id::text, 'role', 'authenticated')::text, true);
  v_res := public.cancel_subscription_with_brake(p_subscription_id);
  IF p_stripe_subscription_id IS NOT NULL THEN
    UPDATE public.subscriptions SET status = 'cancelled', end_date = NOW()
    WHERE user_id = p_user_id AND stripe_subscription_id = p_stripe_subscription_id AND status::text = 'active';
  END IF;
  RETURN jsonb_build_object('ok', true, 'brake', v_res);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.stripe_internal_cancel(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stripe_internal_cancel(uuid, uuid, text) TO service_role;

-- ------------------------------------------------------------
-- 6) BLINDAJE: activate_subscription solo para service_role
--    (webhook verificado de Stripe). Ningún usuario (ni anon vía
--    PUBLIC) puede activar un plan de pago sin pasar por Stripe.
-- ------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.activate_subscription(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_subscription(text, text) TO service_role;
