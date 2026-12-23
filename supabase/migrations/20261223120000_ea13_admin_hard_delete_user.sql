-- ============================================================================
-- EA13 — admin_hard_delete_user: borrado duro de usuario SOLO para cuentas sin
-- resguardo legal (Early Access / cuentas de prueba).
--
-- Blindaje GoBD/eG: si el usuario tiene tramos/participaciones
-- (participation_tranches, member_share_register) o documentos en el archivo
-- GoBD (gobd_documents), el borrado ABORTA con mensaje claro y se exige usar
-- la baja/anonimización legal (admin_set_user_status → SOFT_DELETE).
--
-- Para cuentas sin participaciones ni actas GoBD limpia en orden seguro todos
-- sus registros vinculados, deja constancia JSON (sin FK hacia el usuario
-- borrado) en admin_audit_logs y elimina public.profiles + auth.users.
-- Idempotente y aditiva: no hay DROP ni ALTER destructivo.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_hard_delete_user(
  p_target_user_id uuid,
  p_reason text DEFAULT 'admin_reset'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'storage'
AS $$
DECLARE
  v_target uuid := p_target_user_id;
  v_reason text := COALESCE(NULLIF(btrim(COALESCE(p_reason, '')), ''), 'admin_reset');
  v_exists boolean;
  v_deleted jsonb;
BEGIN
  -- 1) Solo admins; el admin no puede borrarse a sí mismo.
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'INSUFFICIENT_PRIVILEGE: admin role required' USING ERRCODE = '42501';
  END IF;
  IF v_target IS NULL OR v_target = auth.uid() THEN
    RAISE EXCEPTION 'SELF_DELETE_BLOCKED: no puedes eliminar tu propia cuenta de administrador';
  END IF;

  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_target) INTO v_exists;
  IF NOT v_exists THEN
    RAISE EXCEPTION 'USER_NOT_FOUND: % no existe en public.profiles', v_target;
  END IF;

  -- 2) RESGUARDO LEGAL GoBD / futura eG: tramos, participaciones pagadas
  --    (libro de socios) o actas en el archivo GoBD → NO se permite borrado
  --    duro; hay que usar la baja/anonimización legal.
  IF EXISTS (SELECT 1 FROM public.participation_tranches WHERE user_id = v_target) THEN
    RAISE EXCEPTION 'LEGAL_PROTECTION: el usuario tiene tramos en participation_tranches; usa la baja legal/anonimización (admin_set_user_status SOFT_DELETE), no el borrado duro';
  END IF;
  IF EXISTS (SELECT 1 FROM public.member_share_register WHERE user_id = v_target) THEN
    RAISE EXCEPTION 'LEGAL_PROTECTION: el usuario tiene participaciones registradas (libro de socios member_share_register); usa la baja legal/anonimización, no el borrado duro';
  END IF;
  IF EXISTS (SELECT 1 FROM public.gobd_documents WHERE user_id = v_target) THEN
    RAISE EXCEPTION 'LEGAL_PROTECTION: el usuario tiene documentos en el archivo GoBD (gobd_documents, inmutables); usa la baja legal/anonimización, no el borrado duro';
  END IF;

  -- 3) Flag local transaccional: los triggers BEFORE DELETE existentes pueden
  --    consultar current_setting('app.admin_hard_delete', true) = 'on'.
  PERFORM set_config('app.admin_hard_delete', 'on', true);

  -- 4) Limpieza en orden seguro (hijos primero; las FK con ON DELETE CASCADE
  --    también cubrirían, pero se borra explícitamente por claridad/auditoría).
  DELETE FROM public.p_ledger_events WHERE user_id = v_target;
  DELETE FROM public.p_lots WHERE user_id = v_target;
  DELETE FROM public.xp_award_log WHERE user_id = v_target;
  DELETE FROM public.user_xp WHERE user_id = v_target;
  DELETE FROM public.mycelium_edges WHERE user_low_id = v_target OR user_high_id = v_target;
  DELETE FROM public.pool_counter_financing_ledger WHERE related_user_id = v_target;
  DELETE FROM public.cofounder_waitlist WHERE user_id = v_target;
  DELETE FROM public.genesis_quest_attempts WHERE user_id = v_target;
  DELETE FROM public.user_quest_responses WHERE user_id = v_target;
  DELETE FROM public.mission_unlock_log WHERE user_id = v_target;
  DELETE FROM public.user_unlock_slots WHERE user_id = v_target;
  DELETE FROM public.user_completed_unlocks WHERE user_id = v_target;
  DELETE FROM public.user_active_xp_boosts WHERE user_id = v_target;
  DELETE FROM public.user_purchases WHERE user_id = v_target;
  DELETE FROM public.land_dollar_tokens WHERE user_id = v_target OR first_claimed_by_user_id = v_target OR assigned_sponsor_id = v_target;
  DELETE FROM public.users_roles WHERE user_id = v_target;
  DELETE FROM public.notifications WHERE user_id = v_target OR related_user_id = v_target;
  DELETE FROM public.admin_notifications WHERE user_id = v_target;
  DELETE FROM public.gamification_history WHERE user_id = v_target;
  DELETE FROM public.impact_credits WHERE user_id = v_target;
  DELETE FROM public.impact_credits_requests WHERE user_id = v_target;
  DELETE FROM public.ic_ledger WHERE user_id = v_target;
  DELETE FROM public.ic_ledger_lifo_allocations WHERE user_id = v_target;
  DELETE FROM public.ic_emission_idempotency WHERE user_id = v_target;
  DELETE FROM public.anastomosis_log WHERE user_a_id = v_target OR user_b_id = v_target OR initiated_by_user_id = v_target;
  DELETE FROM public.myzel_grade_unlocks WHERE user_id = v_target;
  DELETE FROM public.myzel_knocking_impulses WHERE from_user_id = v_target OR to_user_id = v_target;
  DELETE FROM public.opinion_shift_log WHERE user_id = v_target;
  DELETE FROM public.pending_sponsor_echoes WHERE child_id = v_target OR sponsor_id = v_target;
  DELETE FROM public.pioneer_legacy_claims WHERE user_id = v_target;
  DELETE FROM public.quarterly_share_claims WHERE user_id = v_target;
  DELETE FROM public.serendipity_tickets WHERE user_id = v_target;
  DELETE FROM public.share_conversions WHERE user_id = v_target;
  DELETE FROM public.sponsor_pool_queue WHERE sponsor_user_id = v_target;
  DELETE FROM public.welcome_sponsorship_pool WHERE donor_or_newcomer_id = v_target;
  DELETE FROM public.member_verifications WHERE user_id = v_target;
  DELETE FROM public.founding_pioneer_metrics WHERE user_id = v_target;
  DELETE FROM public.genesis_profiles WHERE user_id = v_target;
  DELETE FROM public.quest_completions WHERE user_id = v_target;
  DELETE FROM public.referrals WHERE user_id = v_target OR referred_user_id = v_target;
  DELETE FROM public.mlm_referrals WHERE referrer_id = v_target OR referred_id = v_target;
  DELETE FROM public.reforestal_credits_ledger WHERE user_id = v_target;
  DELETE FROM public.reforestal_user_balances WHERE user_id = v_target;
  DELETE FROM public.subscriptions WHERE user_id = v_target;
  DELETE FROM public.startnext_contributions WHERE user_id = v_target;
  DELETE FROM public.user_benefits WHERE user_id = v_target OR granted_by = v_target;
  DELETE FROM public.user_profiles WHERE user_id = v_target;
  DELETE FROM public.user_support_levels WHERE user_id = v_target;
  DELETE FROM public.votes WHERE user_id = v_target;
  DELETE FROM public.comment_votes WHERE user_id = v_target;
  DELETE FROM public.proposal_comments WHERE user_id = v_target;
  DELETE FROM public.weekly_field_checkins WHERE user_id = v_target;
  DELETE FROM public.wallet_pass_issues WHERE user_id = v_target;
  DELETE FROM public.cron_email_log WHERE user_id = v_target;
  DELETE FROM public.analytics_reporting WHERE user_id = v_target;
  DELETE FROM public.pending_registrations WHERE user_id = v_target;
  DELETE FROM public.qr_scan_events WHERE sponsor_user_id = v_target;
  DELETE FROM public.points_gift_links WHERE sender_user_id = v_target OR claimed_by_user_id = v_target;
  DELETE FROM public.community_pool_ledger WHERE ref_id = v_target;

  -- Referencias entrantes: el referidor queda en NULL (no se borra al otro).
  UPDATE public.profiles SET referrer_id = NULL WHERE referrer_id = v_target;

  -- Archivos del usuario en storage (owner = auth.users.id).
  DELETE FROM storage.objects WHERE owner = v_target;

  -- 5) Constancia JSON en admin_audit_logs (target_id sin FK hacia el usuario).
  INSERT INTO public.admin_audit_logs (admin_id, action_type, target_table, target_id, details, created_at)
  VALUES (
    auth.uid(),
    'admin_hard_delete_user',
    'auth.users',
    v_target,
    jsonb_build_object(
      'reason', v_reason,
      'target_user_id', v_target,
      'phase_mode_note', 'borrado duro permitido: sin tramos/participaciones ni actas GoBD',
      'deleted_at', now()
    ),
    now()
  );

  -- 6) Borrado final: profile primero (FK profiles.id → auth.users), luego auth.users.
  DELETE FROM public.profiles WHERE id = v_target;
  DELETE FROM auth.users WHERE id = v_target;

  v_deleted := jsonb_build_object(
    'ok', true,
    'deleted_user_id', v_target,
    'reason', v_reason,
    'deleted_at', now()
  );
  RETURN v_deleted;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_hard_delete_user(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_hard_delete_user(uuid, text) TO authenticated, service_role;
