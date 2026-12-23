-- ============================================================================
-- EA14 — FIX admin_hard_delete_user (ERROR 42P01 en Staging):
--   relation "public.startnext_contributions" does not exist.
--
-- La migración EA13 (ya aplicada en Staging, NO se modifica) contenía SQL
-- estático sobre tablas opcionales/legacy que migraciones previas eliminaron.
-- Esta migración redefine la MISMA función (mismo nombre, firma y permisos)
-- con CERO referencias SQL estáticas a tablas opcionales/legacy:
--   * toda comprobación y toda sentencia UPDATE/DELETE se ejecuta vía
--     EXECUTE format(...) SOLO si la tabla existe (to_regclass) y la columna
--     existe (information_schema.columns) → las tablas eliminadas se omiten
--     limpiamente sin lanzar 42P01 (tabla) ni 42703 (columna);
--   * barrido dinámico anti-FK (23503) sobre pg_constraint antes de borrar
--     public.profiles y auth.users: referencias de autoría/terceros anulables
--     → NULL; filas propias restantes → DELETE bajo app.admin_hard_delete=on;
--   * borrado de storage.objects envuelto en sub-bloque con
--     storage.allow_delete_query y EXCEPTION WHEN OTHERS, detectando si la
--     columna es owner (uuid) y/o owner_id (text) para no abortar por el
--     trigger protect_delete de Supabase Storage.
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
  v_has boolean;
  v_deleted jsonb;
  v_cols text[];
  v_pred text;
  r record;
BEGIN
  -- 1) Solo admins; el admin no puede borrarse a sí mismo (tablas core: estático OK).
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

  -- 2) RESGUARDO LEGAL GoBD / futura eG (dinámico: si la tabla/columna ya no
  --    existe, se omite sin 42P01/42703): tramos, participaciones (libro de
  --    socios) o actas GoBD → NO se permite borrado duro.
  FOR r IN
    SELECT * FROM (VALUES
      ('participation_tranches', 'user_id', 'LEGAL_PROTECTION: el usuario tiene tramos en participation_tranches; usa la baja legal/anonimización (admin_set_user_status SOFT_DELETE), no el borrado duro'),
      ('member_share_register',  'user_id', 'LEGAL_PROTECTION: el usuario tiene participaciones registradas (libro de socios member_share_register); usa la baja legal/anonimización, no el borrado duro'),
      ('gobd_documents',         'user_id', 'LEGAL_PROTECTION: el usuario tiene documentos en el archivo GoBD (gobd_documents, inmutables); usa la baja legal/anonimización, no el borrado duro')
    ) AS c(tbl, col, msg)
  LOOP
    IF to_regclass(format('%I.%I', 'public', r.tbl)) IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = r.tbl AND column_name = r.col
       )
    THEN
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE %I = $1)', r.tbl, r.col)
        USING v_target INTO v_has;
      IF v_has THEN
        RAISE EXCEPTION '%', r.msg;
      END IF;
    END IF;
  END LOOP;

  -- 3) Flag local transaccional: los triggers BEFORE DELETE pueden consultar
  --    current_setting('app.admin_hard_delete', true) = 'on'.
  PERFORM set_config('app.admin_hard_delete', 'on', true);

  -- 4) Limpieza explícita en orden seguro, 100% dinámica: cada tabla/columna
  --    opcional o legacy (p. ej. startnext_contributions, ya eliminada) se
  --    omite limpiamente si no existe; el resto se borra como en EA13.
  FOR r IN
    SELECT * FROM (VALUES
      ('p_ledger_events',               ARRAY['user_id']),
      ('p_lots',                        ARRAY['user_id']),
      ('xp_award_log',                  ARRAY['user_id']),
      ('user_xp',                       ARRAY['user_id']),
      ('mycelium_edges',                ARRAY['user_low_id', 'user_high_id']),
      ('pool_counter_financing_ledger', ARRAY['related_user_id']),
      ('cofounder_waitlist',            ARRAY['user_id']),
      ('genesis_quest_attempts',        ARRAY['user_id']),
      ('user_quest_responses',          ARRAY['user_id']),
      ('mission_unlock_log',            ARRAY['user_id']),
      ('user_unlock_slots',             ARRAY['user_id']),
      ('user_completed_unlocks',        ARRAY['user_id']),
      ('user_active_xp_boosts',         ARRAY['user_id']),
      ('user_purchases',                ARRAY['user_id']),
      ('land_dollar_tokens',            ARRAY['user_id', 'first_claimed_by_user_id', 'assigned_sponsor_id']),
      ('users_roles',                   ARRAY['user_id']),
      ('notifications',                 ARRAY['user_id', 'related_user_id']),
      ('admin_notifications',           ARRAY['user_id']),
      ('gamification_history',          ARRAY['user_id']),
      ('impact_credits',                ARRAY['user_id']),
      ('impact_credits_requests',       ARRAY['user_id']),
      ('ic_ledger',                     ARRAY['user_id']),
      ('ic_ledger_lifo_allocations',    ARRAY['user_id']),
      ('ic_emission_idempotency',       ARRAY['user_id']),
      ('anastomosis_log',               ARRAY['user_a_id', 'user_b_id', 'initiated_by_user_id']),
      ('myzel_grade_unlocks',           ARRAY['user_id']),
      ('myzel_knocking_impulses',       ARRAY['from_user_id', 'to_user_id']),
      ('opinion_shift_log',             ARRAY['user_id']),
      ('pending_sponsor_echoes',        ARRAY['child_id', 'sponsor_id']),
      ('pioneer_legacy_claims',         ARRAY['user_id']),
      ('quarterly_share_claims',        ARRAY['user_id']),
      ('serendipity_tickets',           ARRAY['user_id']),
      ('share_conversions',             ARRAY['user_id']),
      ('sponsor_pool_queue',            ARRAY['sponsor_user_id']),
      ('welcome_sponsorship_pool',      ARRAY['donor_or_newcomer_id']),
      ('member_verifications',          ARRAY['user_id']),
      ('founding_pioneer_metrics',      ARRAY['user_id']),
      ('genesis_profiles',              ARRAY['user_id']),
      ('quest_completions',             ARRAY['user_id']),
      ('referrals',                     ARRAY['user_id', 'referred_user_id']),
      ('mlm_referrals',                 ARRAY['referrer_id', 'referred_id']),
      ('reforestal_credits_ledger',     ARRAY['user_id']),
      ('reforestal_user_balances',      ARRAY['user_id']),
      ('subscriptions',                 ARRAY['user_id']),
      ('startnext_contributions',       ARRAY['user_id']),
      ('user_benefits',                 ARRAY['user_id', 'granted_by']),
      ('user_profiles',                 ARRAY['user_id']),
      ('user_support_levels',           ARRAY['user_id']),
      ('votes',                         ARRAY['user_id']),
      ('comment_votes',                 ARRAY['user_id']),
      ('proposal_comments',             ARRAY['user_id']),
      ('weekly_field_checkins',         ARRAY['user_id']),
      ('wallet_pass_issues',            ARRAY['user_id']),
      ('cron_email_log',                ARRAY['user_id']),
      ('analytics_reporting',           ARRAY['user_id']),
      ('pending_registrations',         ARRAY['user_id']),
      ('qr_scan_events',                ARRAY['sponsor_user_id']),
      ('points_gift_links',             ARRAY['sender_user_id', 'claimed_by_user_id']),
      ('community_pool_ledger',         ARRAY['ref_id'])
    ) AS d(tbl, cols)
  LOOP
    -- ¿Existe la tabla? Si no (legacy eliminada), se omite sin error.
    IF to_regclass(format('%I.%I', 'public', r.tbl)) IS NULL THEN
      CONTINUE;
    END IF;
    -- ¿Qué columnas de la predicate existen realmente? (evita 42703)
    SELECT array_agg(c) INTO v_cols
      FROM unnest(r.cols) AS c
     WHERE EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = r.tbl AND column_name = c
     );
    IF COALESCE(cardinality(v_cols), 0) = 0 THEN
      CONTINUE;
    END IF;
    v_pred := (SELECT string_agg(format('%I = $1', c), ' OR ') FROM unnest(v_cols) AS c);
    EXECUTE format('DELETE FROM public.%I WHERE %s', r.tbl, v_pred) USING v_target;
  END LOOP;

  -- Referencias entrantes: el referidor queda en NULL (no se borra al otro).
  IF to_regclass(format('%I.%I', 'public', 'profiles')) IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'referrer_id'
     )
  THEN
    EXECUTE format('UPDATE public.%I SET %I = NULL WHERE %I = $1', 'profiles', 'referrer_id', 'referrer_id')
      USING v_target;
  END IF;

  -- Archivos del usuario en Supabase Storage (owner = auth.users.id).
  -- Sub-bloque protegido: detecta si la columna es owner (uuid) y/o owner_id
  -- (text) y no aborta por el trigger protect_delete de Storage.
  BEGIN
    PERFORM set_config('storage.allow_delete_query', 'true', true);
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'storage' AND table_name = 'objects'
        AND column_name = 'owner' AND data_type = 'uuid'
    ) THEN
      EXECUTE format('DELETE FROM storage.%I WHERE %I = $1', 'objects', 'owner') USING v_target;
    END IF;
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'storage' AND table_name = 'objects'
        AND column_name = 'owner_id' AND data_type = 'text'
    ) THEN
      EXECUTE format('DELETE FROM storage.%I WHERE %I = $1', 'objects', 'owner_id') USING v_target::text;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    NULL; -- protect_delete u otro trigger de Storage: no abortar el borrado del usuario
  END;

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
      'phase_mode_note', 'borrado duro permitido: sin tramos/participaciones ni actas GoBD (EA14: resiliente a tablas legacy eliminadas)',
      'deleted_at', now()
    ),
    now()
  );

  -- 6) Barrido dinámico anti-FK (23503) ANTES de borrar profiles/auth.users:
  --    recorre pg_constraint (contype = 'f' en public que referencie
  --    public.profiles o auth.users con ON DELETE NO ACTION/RESTRICT).
  --    - columna anulable de autoría/terceros → NULL;
  --    - filas propias restantes → DELETE bajo app.admin_hard_delete = 'on'.
  PERFORM set_config('app.admin_hard_delete', 'on', true);
  FOR r IN
    SELECT cl.relname  AS fk_table,
           att.attname AS fk_column,
           att.attnotnull AS not_null
      FROM pg_constraint con
      JOIN pg_class cl ON cl.oid = con.conrelid
      JOIN pg_namespace ns ON ns.oid = cl.relnamespace AND ns.nspname = 'public'
      JOIN pg_class ref_cl ON ref_cl.oid = con.confrelid
      JOIN pg_namespace ref_ns ON ref_ns.oid = ref_cl.relnamespace
      JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = con.conkey[1]
     WHERE con.contype = 'f'
       AND array_length(con.conkey, 1) = 1
       AND con.confdeltype IN ('a', 'r')
       AND (
         (ref_ns.nspname = 'public' AND ref_cl.relname = 'profiles')
         OR (ref_ns.nspname = 'auth' AND ref_cl.relname = 'users')
       )
  LOOP
    IF NOT r.not_null
       AND r.fk_column IN ('referrer_id', 'invited_by', 'reviewed_by', 'approved_by',
                           'created_by', 'updated_by', 'resolved_by',
                           'admin_id', 'actor_id', 'processed_by')
    THEN
      EXECUTE format('UPDATE public.%I SET %I = NULL WHERE %I = $1', r.fk_table, r.fk_column, r.fk_column)
        USING v_target;
    ELSE
      EXECUTE format('DELETE FROM public.%I WHERE %I = $1', r.fk_table, r.fk_column)
        USING v_target;
    END IF;
  END LOOP;

  -- 7) Borrado final: profile primero (FK profiles.id → auth.users), luego auth.users.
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
