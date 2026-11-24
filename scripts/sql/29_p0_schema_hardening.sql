BEGIN;

-- 1. Perfil: modo de visualización en cartera
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS wallet_display_name_mode text NOT NULL DEFAULT 'ANONYMOUS';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'profiles_wallet_display_name_mode_check'
          AND conrelid = 'public.profiles'::regclass
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_wallet_display_name_mode_check
            CHECK (wallet_display_name_mode IN ('ANONYMOUS', 'NICKNAME', 'FULL_NAME'));
    END IF;
END $$;

-- 2. Cosecha de participaciones (1 dm² = 100 puntos maduros)
CREATE TABLE IF NOT EXISTS public.share_conversions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    shares_converted integer NOT NULL CHECK (shares_converted > 0),
    mature_points_spent integer NOT NULL CHECK (mature_points_spent > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT share_conversions_points_parity
        CHECK (mature_points_spent = shares_converted * 100)
);

CREATE INDEX IF NOT EXISTS share_conversions_user_created_idx
    ON public.share_conversions (user_id, created_at DESC);

ALTER TABLE public.share_conversions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS share_conversions_select_own ON public.share_conversions;
CREATE POLICY share_conversions_select_own
    ON public.share_conversions
    FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id OR public.is_admin_safe());

REVOKE ALL ON public.share_conversions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.share_conversions TO authenticated;
GRANT ALL ON public.share_conversions TO service_role;

-- 3. Genesis Quest: perfiles reales y acceso RLS
ALTER TABLE public.genesis_quest_attempts
    ALTER COLUMN profile_result TYPE text
    USING profile_result::text;

ALTER TABLE public.genesis_quest_attempts
    DROP CONSTRAINT IF EXISTS genesis_quest_attempts_profile_result_check;

ALTER TABLE public.genesis_quest_attempts
    ADD CONSTRAINT genesis_quest_attempts_profile_result_check
    CHECK (
        profile_result IS NULL
        OR profile_result IN (
            'Ambiente', 'Colaboracion', 'Datos_solidos',
            'Lena', 'Markus', 'David'
        )
    );

ALTER TABLE public.genesis_quest_attempts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS genesis_quest_attempts_select_own ON public.genesis_quest_attempts;
CREATE POLICY genesis_quest_attempts_select_own
    ON public.genesis_quest_attempts
    FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id OR public.is_admin_safe());

DROP POLICY IF EXISTS genesis_quest_attempts_insert_own ON public.genesis_quest_attempts;
CREATE POLICY genesis_quest_attempts_insert_own
    ON public.genesis_quest_attempts
    FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = user_id);

REVOKE ALL ON public.genesis_quest_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.genesis_quest_attempts TO authenticated;
GRANT ALL ON public.genesis_quest_attempts TO service_role;

-- 4. Vista financiera: security_invoker y subconsulta de Land Dollars acotada
CREATE OR REPLACE VIEW public.financial_context_view
WITH (security_invoker = true) AS
WITH ledger_stats AS (
    SELECT
        user_id,
        COALESCE(SUM(amount) FILTER (WHERE amount > 0 AND created_at > NOW() - INTERVAL '90 days'), 0) AS gross_immature,
        COALESCE(SUM(amount) FILTER (WHERE amount > 0 AND created_at <= NOW() - INTERVAL '90 days'), 0) AS gross_mature,
        COALESCE(SUM(amount) FILTER (WHERE amount < 0), 0) * -1 AS total_spent,
        COALESCE(SUM(amount), 0) AS net_total
    FROM public.ic_ledger
    GROUP BY user_id
)
SELECT
    u.id AS user_id,
    u.role AS saas_role,
    COALESCE(ls.net_total, 0) AS total_ic_ledger_balance,
    GREATEST(0, COALESCE(ls.gross_immature, 0) - COALESCE(ls.total_spent, 0)) AS green_basket_points,
    GREATEST(0, COALESCE(ls.net_total, 0) - GREATEST(0, COALESCE(ls.gross_immature, 0) - COALESCE(ls.total_spent, 0))) AS gold_basket_points,
    COALESCE((SELECT SUM(credits_amount) FROM public.reforestal_credits_ledger WHERE user_id = u.id AND credits_amount > 0), 0) AS total_reforestal_credits,
    COALESCE((SELECT total_impact_credits_earned FROM public.founding_pioneer_metrics WHERE user_id = u.id), 0) AS lifetime_score,
    COALESCE((
        SELECT ldt.amount
        FROM public.land_dollar_tokens ldt
        WHERE ldt.user_id = u.id
        ORDER BY ldt.created_at DESC NULLS LAST
        LIMIT 1
    ), 0) AS land_dollars,
    COALESCE((
        SELECT c.contribution_amount
        FROM public.contributions c
        WHERE c.user_id = u.id
        ORDER BY c.contribution_date DESC
        LIMIT 1
    ), 0) AS last_contribution_amount
FROM public.profiles u
LEFT JOIN ledger_stats ls ON ls.user_id = u.id;

ALTER VIEW public.financial_context_view SET (security_invoker = true);

REVOKE ALL ON public.financial_context_view FROM PUBLIC, anon;
GRANT SELECT ON public.financial_context_view TO authenticated, service_role;

-- 5. Emisión: solo servidor (service_role) o RPCs SECURITY DEFINER
REVOKE ALL ON FUNCTION public.emit_ic(uuid, integer, text, jsonb, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.emit_ic(uuid, integer, text, jsonb, text, text) TO service_role;

REVOKE INSERT, UPDATE, DELETE ON public.ic_ledger FROM PUBLIC, anon, authenticated;

COMMIT;
