-- ============================================================
-- 20261124100000_phase9_fix_user_xp_grant_and_trueque_copy.sql
-- FASE 9 (auxiliar): repara GRANT SELECT de user_xp (RLS 42501 en
-- Skill-Tree/PillarXpBars) y limpia la jerga interna de las descripciones
-- de exchange_products que se muestran al socio en el Mercado Comunitario.
-- Idempotente, sin BOM, sin BEGIN/COMMIT, CERO DROP TABLE.
-- ============================================================

-- 1) user_xp: el socio debe poder leer su propio XP (PillarXpBars, Skill-Tree)
GRANT SELECT ON public.user_xp TO authenticated;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='user_xp' AND policyname='user_xp_select_own') THEN
    EXECUTE 'CREATE POLICY "user_xp_select_own" ON public.user_xp FOR SELECT TO authenticated USING (user_id = auth.uid())';
  END IF;
END $$;

-- 2) exchange_products: descripciones con lenguaje claro (sin LIFO/Topf/SKR/códigos)
UPDATE public.exchange_products SET
  description = regexp_replace(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(
            regexp_replace(
              regexp_replace(
                regexp_replace(
                  regexp_replace(
                    regexp_replace(
                      COALESCE(description, ''),
                    '\yLIFO\y', 'en maduración', 'gi'),
                  '\yFIFO\y', 'en cascada', 'gi'),
                '\yTopf B\y', 'fondo comunitario', 'gi'),
              '\yTopf A\y', 'fondo de reserva', 'gi'),
            'SKR\\s?04(\\s*·\\s*|\\s+)3510(\\s*→\\s*2900)?', 'reserva trimestral', 'gi'),
          '\\y3510\\y', 'reserva trimestral', 'gi'),
        '\\y2900\\y', 'capital social', 'gi'),
      '\yVERIFIED_MEMBER_15GENG\\y', 'socio verificado de la cooperativa', 'gi'),
    '\ySELF_REBATE\\y', 'reembolso personal', 'gi'),
    '\yNETWORK_BOUNTY\\y', 'bono de red', 'gi')
  WHERE description IS NOT NULL;

UPDATE public.exchange_products SET
  impact_description = regexp_replace(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          COALESCE(impact_description, ''),
        '\yLIFO\y', 'en maduración', 'gi'),
      '\yTopf B\y', 'fondo comunitario', 'gi'),
    '\yVERIFIED_MEMBER_15GENG\\y', 'socio verificado de la cooperativa', 'gi'),
    '\ySELF_REBATE\\y', 'reembolso personal', 'gi')
  WHERE impact_description IS NOT NULL;
