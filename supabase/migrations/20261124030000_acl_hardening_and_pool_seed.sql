-- ============================================================
-- 20261124030000_acl_hardening_and_pool_seed.sql
-- Endurecimiento de ACLs (quitar EXECUTE PUBLIC/anon donde no corresponde)
-- y semilla del Lote #1 del Paten-Pool con fallback si no hay admin aún.
-- Idempotente, sin BOM, sin BEGIN/COMMIT, sin DROP TABLE.
-- ============================================================

-- 1) Quitar EXECUTE por defecto (PUBLIC) de los RPCs de Fase 3 que son solo authenticated
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'complete_step3_rooting(text,text,text,text)',
    'initiate_anastomosis(uuid)',
    'confirm_anastomosis(uuid,text)',
    'unlock_myzel_grade_lifo(int,text)',
    'register_member_verification_15geng(text,text,text,text,text,text,date,boolean)',
    'harvest_mature_dm2(integer,boolean)',
    'donate_to_sponsor_pool(numeric,integer,text)',
    'claim_physical_ld_bundle(text)',
    'cancel_subscription_with_brake(uuid)',
    'submit_governance_vote(uuid,text,text)',
    'buy_serendipity_ticket(text)',
    'wallet_lifo_deduct(uuid,integer,text,jsonb,integer)',
    'myzel_open_grades(uuid)',
    'myzel_grade_peers(uuid,integer)',
    'myzel_pillar_level(uuid,text)',
    'get_financial_context(uuid)'
  ]
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('REVOKE EXECUTE ON FUNCTION public.%s FROM anon', f);
  END LOOP;
END $$;

-- anon solo necesita resolve_qr_code (onboarding anónimo); authenticated el resto
REVOKE EXECUTE ON FUNCTION public.resolve_qr_code(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_qr_code(text) TO anon, authenticated;

-- 2) Semilla Lote #1 (5.000 cuotas): admin si existe; si no, perfil más antiguo; si no, skip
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
