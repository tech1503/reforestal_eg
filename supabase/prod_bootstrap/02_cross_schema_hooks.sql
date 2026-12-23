-- ============================================================
-- supabase/prod_bootstrap/02_cross_schema_hooks.sql
-- PRELAUNCH-FIX — Kit de clonación SEGURA Staging → Producción.
--
-- 0 DATOS SENSIBLES: solo objetos fuera del esquema `public`
-- (que pg_dump --schema public NO exporta):
--   a) Esquema `extensions` + extensión pgcrypto (usada por
--      gen_random_uuid() en todo el esquema público).
--   b) Trigger on_auth_user_created sobre auth.users →
--      public.handle_new_user() (migración 20261201080000_c1).
--   c) Bucket público `avatars` + políticas RLS sobre
--      storage.objects (migración 20261124000000; usado por src/
--      vía supabase.storage.from('avatars')).
--   d) Buckets públicos `land-dollars` y `exchange-products` + RLS
--      (migración 20261222120000_ea12; usados por useLandDollar.js
--      y ContentManagement.jsx).
--
-- Idempotente, sin BEGIN/COMMIT, CERO DROP TABLE.
-- Aplicar DESPUÉS de clonar el esquema (01) y ANTES de las semillas (03).
-- ============================================================

-- ------------------------------------------------------------
-- a) Extensiones fuera de `public`
-- ------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
-- Nota: pg_cron / pg_net se gestionan desde el Dashboard de Supabase
-- (no vía migraciones); verificar que estén habilitados en Producción
-- si run-maintenance-crons los usa (ver config.toml [functions]).

-- ------------------------------------------------------------
-- b) Trigger de alta sobre auth.users (esquema auth, no exportado
--    por pg_dump --schema public)
-- ------------------------------------------------------------
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ------------------------------------------------------------
-- c) Storage: bucket público `avatars` + políticas RLS
-- ------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES ('avatars', 'avatars', true)
ON CONFLICT (id) DO UPDATE SET public = EXCLUDED.public;

DROP POLICY IF EXISTS "avatars_public_read" ON storage.objects;
CREATE POLICY "avatars_public_read"
ON storage.objects FOR SELECT
TO public
USING (bucket_id = 'avatars');

DROP POLICY IF EXISTS "avatars_authenticated_insert" ON storage.objects;
CREATE POLICY "avatars_authenticated_insert"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (bucket_id = 'avatars' AND auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "avatars_owner_update" ON storage.objects;
CREATE POLICY "avatars_owner_update"
ON storage.objects FOR UPDATE
TO authenticated
USING (bucket_id = 'avatars' AND owner = auth.uid())
WITH CHECK (bucket_id = 'avatars' AND owner = auth.uid());

DROP POLICY IF EXISTS "avatars_owner_delete" ON storage.objects;
CREATE POLICY "avatars_owner_delete"
ON storage.objects FOR DELETE
TO authenticated
USING (bucket_id = 'avatars' AND owner = auth.uid());

-- ------------------------------------------------------------
-- d) Storage: buckets públicos `land-dollars` (useLandDollar.js) y
--    `exchange-products` (ContentManagement.jsx) + políticas RLS
--    (migración 20261222120000_ea12): lectura pública; escritura
--    autenticada acotada a la carpeta propia del usuario en
--    land-dollars y a public.is_admin() en exchange-products.
-- ------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES
  ('land-dollars', 'land-dollars', true),
  ('exchange-products', 'exchange-products', true)
ON CONFLICT (id) DO UPDATE SET public = EXCLUDED.public;

DROP POLICY IF EXISTS "land_dollars_public_read" ON storage.objects;
CREATE POLICY "land_dollars_public_read"
ON storage.objects FOR SELECT
TO public
USING (bucket_id = 'land-dollars');

DROP POLICY IF EXISTS "land_dollars_owner_insert" ON storage.objects;
CREATE POLICY "land_dollars_owner_insert"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (bucket_id = 'land-dollars' AND owner = auth.uid() AND name LIKE (auth.uid()::text || '/%'));

DROP POLICY IF EXISTS "land_dollars_owner_update" ON storage.objects;
CREATE POLICY "land_dollars_owner_update"
ON storage.objects FOR UPDATE
TO authenticated
USING (bucket_id = 'land-dollars' AND owner = auth.uid() AND name LIKE (auth.uid()::text || '/%'))
WITH CHECK (bucket_id = 'land-dollars' AND owner = auth.uid() AND name LIKE (auth.uid()::text || '/%'));

DROP POLICY IF EXISTS "land_dollars_owner_delete" ON storage.objects;
CREATE POLICY "land_dollars_owner_delete"
ON storage.objects FOR DELETE
TO authenticated
USING (bucket_id = 'land-dollars' AND owner = auth.uid() AND name LIKE (auth.uid()::text || '/%'));

DROP POLICY IF EXISTS "exchange_products_public_read" ON storage.objects;
CREATE POLICY "exchange_products_public_read"
ON storage.objects FOR SELECT
TO public
USING (bucket_id = 'exchange-products');

DROP POLICY IF EXISTS "exchange_products_admin_insert" ON storage.objects;
CREATE POLICY "exchange_products_admin_insert"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (bucket_id = 'exchange-products' AND public.is_admin());

DROP POLICY IF EXISTS "exchange_products_admin_update" ON storage.objects;
CREATE POLICY "exchange_products_admin_update"
ON storage.objects FOR UPDATE
TO authenticated
USING (bucket_id = 'exchange-products' AND public.is_admin())
WITH CHECK (bucket_id = 'exchange-products' AND public.is_admin());

DROP POLICY IF EXISTS "exchange_products_admin_delete" ON storage.objects;
CREATE POLICY "exchange_products_admin_delete"
ON storage.objects FOR DELETE
TO authenticated
USING (bucket_id = 'exchange-products' AND public.is_admin());

-- ------------------------------------------------------------
-- VERIFICACIÓN (solo lectura):
-- SELECT extname FROM pg_extension WHERE extnamespace = 'extensions'::regnamespace;
-- SELECT tgname FROM pg_trigger WHERE tgrelid = 'auth.users'::regclass AND NOT tgisinternal;
-- SELECT id, public FROM storage.buckets WHERE id IN ('avatars', 'land-dollars', 'exchange-products');
-- SELECT policyname FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND (policyname LIKE 'avatars_%' OR policyname LIKE 'land_dollars_%' OR policyname LIKE 'exchange_products_%');
-- ============================================================
