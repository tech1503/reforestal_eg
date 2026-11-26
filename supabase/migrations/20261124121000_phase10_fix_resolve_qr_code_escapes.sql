-- ============================================================
-- 20261124121000_phase10_fix_resolve_qr_code_escapes.sql
-- FASE 10 (reparación): resolve_qr_code con escapes simples
-- compatibles con standard_conforming_strings=on (regex '\.' y
-- LIKE ... ESCAPE '\'). Reemplaza la versión de 20261124120000.
-- Idempotente, sin BOM, sin BEGIN/COMMIT, CERO DROP TABLE.
-- ============================================================

-- ------------------------------------------------------------
-- resolve_qr_code — limpieza de prefijos www.reforest.al /
-- rfr.st y comparación por IGUALDAD EXACTA (sin LIKE/ILIKE),
-- protegiendo los slugs '$' y '_'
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
