# Supabase Migrations — Reforestal eG

Directorio formal de migraciones reproducibles. Cada archivo es **idempotente** y
sigue el orden cronológico `YYYYMMDDHHMMSS_<descripcion>.sql`.

## Estado de aplicación

| Migración | Descripción | Estado |
|-----------|-------------|--------|
| `20261124000000_reconcile_staging_rpcs_and_storage.sql` | Fase 2: reconstruye 9 RPCs faltantes (`PGRST202`) + bucket `avatars` + tabla `points_gift_links`. | **Pendiente de aplicar en STAGING** |

> Réplica por convención histórica: `scripts/sql/33_reconcile_staging_rpcs_and_storage.sql`
> (contenido idéntico; mantener sincronizados si se edita).

## ⚠️ Destino permitido

- **ÚNICO destino:** STAGING — `zbpdmynzossclbkoisgx`
- **PROHIBIDO:** Producción — `qxtidtmsrozamhsrwfmm`

## Aplicación en STAGING

### Opción A — SQL Editor del Dashboard (recomendada para una sola ejecución)

1. Abrir el dashboard de **Staging** (`https://supabase.com/dashboard/project/zbpdmynzossclbkoisgx`).
2. Ir a **SQL Editor → New query**.
3. Pegar el contenido completo de la migración y ejecutar.
4. Verificar con las queries del bloque de "VERIFICACIÓN" al final del archivo.

### Opción B — Supabase CLI

```bash
# 1. Vincular el proyecto de STAGING (requiere access token de Supabase)
supabase link --project-ref zbpdmynzossclbkoisgx

# 2. Aplicar la migración
supabase db push
# o, para forzar un archivo concreto:
supabase migration up --include-all
```

> `supabase link` usa la clave de acceso del dashboard; nunca apuntar a
> `qxtidtmsrozamhsrwfmm`.

## Verificación post-aplicación

```sql
-- Bucket
SELECT id, public FROM storage.buckets WHERE id = 'avatars';

-- 9 RPCs registrados
SELECT proname, pg_get_function_identity_arguments(oid)
  FROM pg_proc
 WHERE pronamespace = 'public'::regnamespace
   AND proname IN (
     'purchase_with_credits','add_to_unvested_balance','generate_points_gift_link',
     'log_admin_action','admin_delete_user','admin_process_contribution',
     'admin_reset_user_scoring','get_user_history','limit_founding_pioneers_top_100'
   );
```

Probe PostgREST (OpenAPI) para confirmar que las rutas `/rpc/<nombre>` existen:

```bash
curl -s "$VITE_SUPABASE_URL/rest/v1/" \
  -H "apikey: $VITE_SUPABASE_ANON_KEY" | grep -o '"/rpc/[a-z_]*"'
```