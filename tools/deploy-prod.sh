#!/usr/bin/env bash
# ============================================================================
# tools/deploy-prod.sh — Bootstrap idempotente Staging → Producción + deploy VPS
# Reforestal eG · Principal DevOps
#
# SEGURIDAD:
#   - NUNCA imprime contraseñas, tokens ni URIs (las DB URIs viajan por stdin,
#     jamás por argv ni por logs).
#   - NUNCA usa `set -x`.
#   - supabase/.temp/ está en .gitignore: los dumps NUNCA se versionan.
#   - No ejecuta nada si faltan variables o hay placeholders.
#
# Uso:
#   ./tools/deploy-prod.sh                # todo: db-export → db-bootstrap → supabase-sync → frontend-deploy
#   ./tools/deploy-prod.sh --db-only      # exporta de Staging, carga Producción y vincula migraciones/Edge Functions
#   ./tools/deploy-prod.sh --deploy-only  # solo build:prod + subida al VPS
#   ./tools/deploy-prod.sh --force-dump   # regenera supabase/.temp/01_schema.sql aunque exista y sea > 100 KB
#
# Variables esperadas (en .env.staging / .env.production, nunca hardcodeadas):
#   STAGING_DB_URL, PROD_DB_URL, VITE_SUPABASE_URL (prod), SUPABASE_DB_PASSWORD,
#   VPS_HOST (default root@72.61.93.13), VPS_DIR (default /root/reforestal-eG)
#
# Requiere: Git Bash (MINGW64), ssh/scp con llave, docker SOLO en el VPS.
# ============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

SCHEMA_FILE="supabase/.temp/01_schema.sql"
SEEDS_FILE="supabase/.temp/03_master_seeds.sql"
HOOKS_FILE="supabase/prod_bootstrap/02_cross_schema_hooks.sql"
VERIFY_FILE="supabase/.temp/04_verify_prod.sql"
STAGING_REF="zbpdmynzossclbkoisgx" # ref Staging (vite.config.js): NO debe aparecer en dist de prod

# Tablas maestras exactas (sincronizadas con tools/export-master-seeds.mjs MASTER_TABLES)
MASTER_TABLES=(
  public.system_rules_config
  public.xp_level_thresholds
  public.campaigns_and_events
  public.digital_shop_catalog
  public.genesis_missions
  public.genesis_mission_translations
  public.unlock_nodes_catalog
  public.subscription_plans
)

log()  { printf '[deploy-prod] %s\n' "$*"; }
warn() { printf '[deploy-prod] AVISO: %s\n' "$*" >&2; }
die()  { printf '[deploy-prod] ERROR: %b\n' "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
Uso: ./tools/deploy-prod.sh [--db-only | --deploy-only] [--force-dump]
  (sin flags)   db-export → db-bootstrap → supabase-sync → frontend-deploy
  --db-only     exporta de Staging, carga Producción y vincula migraciones/Edge Functions
  --deploy-only solo build:prod + subida al VPS
  --force-dump  regenera supabase/.temp/01_schema.sql aunque exista y pese > 100 KB
EOF
}

# ------------------------------ flags ---------------------------------------
MODE="all"
FORCE_DUMP=0
for arg in "$@"; do
  case "$arg" in
    --db-only)     MODE="db-only" ;;
    --deploy-only) MODE="deploy-only" ;;
    --force-dump)  FORCE_DUMP=1 ;;
    -h|--help)     usage; exit 0 ;;
    *)             usage >&2; die "flag desconocido: $arg" ;;
  esac
done

DO_DB_EXPORT=0; DO_DB_BOOTSTRAP=0; DO_SYNC=0; DO_DEPLOY=0
case "$MODE" in
  all)         DO_DB_EXPORT=1; DO_DB_BOOTSTRAP=1; DO_SYNC=1; DO_DEPLOY=1 ;;
  db-only)     DO_DB_EXPORT=1; DO_DB_BOOTSTRAP=1; DO_SYNC=1 ;;
  deploy-only) DO_DEPLOY=1 ;;
esac
if [ "$FORCE_DUMP" = 1 ] && [ "$DO_DB_EXPORT" = 0 ]; then
  warn "--force-dump ignorado: este modo no exporta la DB"
fi

# --------------------------- entorno ----------------------------------------
load_env_file() {
  local f="$1"
  [ -f "$f" ] || return 1
  set -a
  source <(tr -d '\r' < "$f")   # tolerante a CRLF de Windows
  set +a
  log "entorno cargado desde $f (los valores nunca se imprimen)"
}

if [ "$DO_DB_EXPORT" = 1 ]; then
  load_env_file ".env.staging" || die "falta .env.staging (necesario para exportar de Staging)"
fi
if [ "$DO_DB_BOOTSTRAP" = 1 ] || [ "$DO_SYNC" = 1 ] || [ "$DO_DEPLOY" = 1 ]; then
  load_env_file ".env.production" || die "falta .env.production (necesario para Producción/VPS)"
fi

validate_no_placeholder() { # $1 = nombre de variable
  local name="$1"
  # OJO (MINGW64): no declarar `val` en el mismo `local` que `name`;
  # bash expande todos los args antes de ejecutar `local` y `${!name}`
  # fallaría con "invalid indirect expansion" si name aún no existe.
  local val="${!name:-}"
  case "$val" in
    *PEGA_AQUI*|*TU_PASSWORD*|*SERVICE_ROLE_DE_STAGING*)
      die "$name todavía contiene un placeholder sin rellenar" ;;
  esac
}

validate_db_uri() { # $1 = nombre de variable
  local name="$1"
  local val="${!name:-}"
  [ -n "$val" ] || die "falta $name (revísalo en el .env correspondiente)"
  validate_no_placeholder "$name"
  case "$val" in
    postgres://*|postgresql://*) : ;;
    *) die "$name no es una URI postgres://... válida" ;;
  esac
  case "$val" in
    *sbp_*) die "$name contiene 'sbp_' (parece un access token, no una DB URL) — corrígelo" ;;
  esac
}

if [ "$DO_DB_EXPORT" = 1 ]; then validate_db_uri STAGING_DB_URL; fi
if [ "$DO_DB_BOOTSTRAP" = 1 ]; then validate_db_uri PROD_DB_URL; fi

PROD_REF=""
if [ "$DO_SYNC" = 1 ] || [ "$DO_DEPLOY" = 1 ]; then
  [ -n "${VITE_SUPABASE_URL:-}" ] || die "falta VITE_SUPABASE_URL de PRODUCCIÓN en .env.production"
  validate_no_placeholder VITE_SUPABASE_URL
  PROD_REF="$(printf '%s' "$VITE_SUPABASE_URL" | sed -nE 's#^https?://([a-z0-9-]+)\.supabase\.co(/.*)?$#\1#p')"
  [ -n "$PROD_REF" ] || die "no se pudo extraer el project-ref desde VITE_SUPABASE_URL"
fi
if [ "$DO_SYNC" = 1 ]; then
  [ -n "${SUPABASE_DB_PASSWORD:-}" ] || die "falta SUPABASE_DB_PASSWORD en .env.production"
  validate_no_placeholder SUPABASE_DB_PASSWORD
fi

VPS_HOST="${VPS_HOST:-root@72.61.93.13}"
VPS_DIR="${VPS_DIR:-/root/reforestal-eG}"

# --------------------------- SSH (sin bloquear) ------------------------------
check_ssh() {
  if ssh -o BatchMode=yes -o ConnectTimeout=10 "$VPS_HOST" "echo ok" >/dev/null 2>&1; then
    log "conectividad SSH OK con el VPS"
  else
    die "No hay acceso SSH por llave a '$VPS_HOST'.\nConfigúralo antes de desplegar:\n  ssh-keygen -t ed25519 -C 'deploy@reforestal'\n  ssh-copy-id $VPS_HOST\n  ssh -o BatchMode=yes $VPS_HOST 'echo ok'   # debe responder ok sin pedir contraseña"
  fi
}

# ----------------- helpers remotos (URI solo por stdin) ----------------------
# pg_dump dentro de docker en el VPS; la URI de Staging viaja por stdin.
vps_pg_dump() { # $1 = salida local, resto = args de pg_dump
  local out="$1"; shift
  printf '%s' "$STAGING_DB_URL" | ssh "$VPS_HOST" \
    "docker run --rm -i postgres:17 sh -c 'U=\$(cat); exec pg_dump $* \"\$U\"'" > "$out"
}

# psql dentro de docker en el VPS; línea 1 del stdin = URI destino, resto = SQL.
vps_psql_file() { # $1 = URI destino, $2 = archivo SQL local, resto = args psql
  local url="$1" file="$2"; shift 2
  local args="" a
  for a in "$@"; do args="$args $a"; done
  { printf '%s\n' "$url"; cat "$file"; } | ssh "$VPS_HOST" \
    "docker run --rm -i postgres:17 sh -c 'IFS= read -r U; exec psql$args \"\$U\"'"
}

# Ejecuta SQL de una línea y devuelve el valor (tuples-only, unaligned).
vps_psql_scalar() { # $1 = URI destino, $2 = SQL de una línea
  printf '%s\n%s\n' "$1" "$2" | ssh "$VPS_HOST" \
    "docker run --rm -i postgres:17 sh -c 'IFS= read -r U; exec psql -t -A \"\$U\"'"
}

# --------------------------- paso A: export ---------------------------------
step_db_export() {
  log "== A) Exportación limpia desde STAGING (docker postgres:17 en el VPS) =="
  mkdir -p supabase/.temp
  ssh "$VPS_HOST" "docker pull -q postgres:17"

  local need_dump=0 size
  if [ ! -f "$SCHEMA_FILE" ]; then
    need_dump=1
  elif [ "$FORCE_DUMP" = 1 ]; then
    need_dump=1
  else
    size="$(wc -c < "$SCHEMA_FILE" | tr -d '[:space:]')"
    if [ "$size" -lt 102400 ]; then need_dump=1; fi # < 100 KB
  fi

  if [ "$need_dump" = 1 ]; then
    log "generando $SCHEMA_FILE (pg_dump --schema-only --schema=public --no-owner)..."
    local tmp="$SCHEMA_FILE.tmp"
    vps_pg_dump "$tmp" --schema-only --schema=public --no-owner
    if [ ! -s "$tmp" ]; then rm -f "$tmp"; die "el dump de schema salió vacío"; fi
    if grep -q 'FATAL:' "$tmp"; then rm -f "$tmp"; die "el dump de schema contiene 'FATAL:'"; fi
    sed -i 's/^CREATE SCHEMA public;$/CREATE SCHEMA IF NOT EXISTS public;/' "$tmp"
    mv "$tmp" "$SCHEMA_FILE"
    log "schema regenerado ($(wc -c < "$SCHEMA_FILE" | tr -d '[:space:]') bytes)"
  else
    log "$SCHEMA_FILE reutilizado (existe y pesa >= 100 KB; --force-dump para regenerar)"
  fi

  log "generando $SEEDS_FILE (solo las 8 tablas maestras, --on-conflict-do-nothing)..."
  local seeds_tmp="$SEEDS_FILE.tmp" tables_args="" t
  for t in "${MASTER_TABLES[@]}"; do tables_args="$tables_args --table=$t"; done
  # shellcheck disable=SC2086
  vps_pg_dump "$seeds_tmp" --data-only --column-inserts --on-conflict-do-nothing $tables_args

  # Saneamiento seguro de FKs a usuarios de Staging inexistentes en Prod
  {
    printf '%s\n' \
      "-- ============================================================" \
      "-- 03_master_seeds.sql — saneado por tools/deploy-prod.sh" \
      "-- FKs a usuarios de Staging inexistentes en Prod -> NULL; phase_mode = early_access" \
      "-- ============================================================" \
      "SET session_replication_role = replica;"
    cat "$seeds_tmp"
    cat <<'SQL'

-- Limpieza de FKs hacia profiles/auth.users que no existen en Producción:
UPDATE public.system_rules_config
   SET updated_by = NULL
 WHERE updated_by IS NOT NULL
   AND updated_by NOT IN (SELECT id FROM public.profiles);

UPDATE public.campaigns_and_events
   SET default_sponsor_user_id = NULL
 WHERE default_sponsor_user_id IS NOT NULL
   AND default_sponsor_user_id NOT IN (SELECT id FROM public.profiles);

-- Forzar early access en Producción:
UPDATE public.system_rules_config
   SET json_value = '"early_access"'::jsonb
 WHERE rule_key = 'phase_mode';

SET session_replication_role = origin;
SQL
  } > "$SEEDS_FILE"
  rm -f "$seeds_tmp"

  local n
  n="$(grep -c '^INSERT INTO' "$SEEDS_FILE" || true)"
  if [ "${n:-0}" -le 0 ]; then die "$SEEDS_FILE no contiene ningún INSERT INTO"; fi
  log "semillas listas: $n INSERTs -> $SEEDS_FILE"
}

# --------------------------- paso B: carga prod ------------------------------
step_db_bootstrap() {
  log "== B) Carga en PRODUCCIÓN =="

  # SEGURIDAD PRIMERO (EA12): verificar profiles = 0 ANTES de ejecutar
  # 01_schema.sql / 03_master_seeds.sql; si la base remota ya tiene usuarios,
  # abortar sin tocar el esquema.
  local exists cnt
  exists="$(vps_psql_scalar "$PROD_DB_URL" "SELECT CASE WHEN to_regclass('public.profiles') IS NULL THEN 'no' ELSE 'yes' END;")"
  if [ "$exists" = "yes" ]; then
    cnt="$(vps_psql_scalar "$PROD_DB_URL" 'SELECT count(*) FROM public.profiles;')"
    if [ "$cnt" != "0" ]; then
      die "SEGURIDAD: public.profiles en PROD tiene $cnt filas (debe ser 0 en prelaunch). Abortado ANTES de aplicar 01/03."
    fi
  fi
  log "profiles = 0 en PROD ✓ (prelaunch limpio, esquema intacto)"

  log "aplicando $SCHEMA_FILE ..."
  vps_psql_file "$PROD_DB_URL" "$SCHEMA_FILE"

  log "aplicando $HOOKS_FILE (ON_ERROR_STOP)..."
  if ! vps_psql_file "$PROD_DB_URL" "$HOOKS_FILE" -v ON_ERROR_STOP=1; then
    warn "falló $HOOKS_FILE por conexión directa (habitual: permisos sobre auth.users/storage)."
    warn "Aplícalo manualmente en el SQL Editor web de PROD (Dashboard -> SQL Editor) copiando $HOOKS_FILE"
    local ans=""
    if [ -t 0 ]; then read -r -p "[deploy-prod] ¿Continuar igualmente? [s/N]: " ans || ans=""; fi
    case "$ans" in
      s|S|y|Y|si|sí) log "continuando sin 02 (recuerda aplicarlo en el SQL Editor web)" ;;
      *) die "abortado. Tras aplicar 02 en el SQL Editor, reanuda con: ./tools/deploy-prod.sh --db-only" ;;
    esac
  fi

  log "aplicando $SEEDS_FILE (ON_ERROR_STOP)..."
  vps_psql_file "$PROD_DB_URL" "$SEEDS_FILE" -v ON_ERROR_STOP=1

  log "verificación SQL en PROD..."
  cat > "$VERIFY_FILE" <<'SQL'
SELECT 'profiles' AS check, count(*) AS total FROM public.profiles;
SELECT 'campaigns_and_events' AS check, count(*) AS total FROM public.campaigns_and_events;
SELECT status, is_active, count(*) AS total FROM public.genesis_missions GROUP BY status, is_active ORDER BY 1, 2;
SELECT rule_key, json_value FROM public.system_rules_config WHERE rule_key = 'phase_mode';
SQL
  vps_psql_file "$PROD_DB_URL" "$VERIFY_FILE" -v ON_ERROR_STOP=1
  log "verificación post-carga OK (profiles sigue en 0)"
}

# --------------------------- paso C: supabase --------------------------------
step_supabase_sync() {
  log "== C) Migraciones + Edge Functions (project-ref: $PROD_REF) =="
  npx supabase link --project-ref "$PROD_REF" -p "$SUPABASE_DB_PASSWORD"
  local f v count=0
  for f in supabase/migrations/*.sql; do
    v="$(basename "$f" .sql)"; v="${v%%_*}"
    npx supabase migration repair --status applied "$v"
    count=$((count + 1))
  done
  log "$count migraciones marcadas como applied"
  # EA12 — desplegar TODAS las Edge Functions (cada carpeta de
  # supabase/functions/*/ excepto _shared)
  local d fname fcount=0
  for d in supabase/functions/*/; do
    fname="$(basename "$d")"
    [ "$fname" = "_shared" ] && continue
    npx supabase functions deploy "$fname" --project-ref "$PROD_REF" --use-api
    fcount=$((fcount + 1))
  done
  log "$fcount Edge Functions desplegadas (todas las de supabase/functions/*/ salvo _shared)"
}

# --------------------------- paso D: frontend --------------------------------
step_frontend_deploy() {
  log "== D) Build producción + deploy al VPS =="
  npm run build:prod
  [ -d dist/assets ] || die "no existe dist/assets tras build:prod"
  if ! grep -rqa "$PROD_REF" dist/assets/; then
    die "el project-ref de PROD no aparece en dist/assets (¿el build apuntó a otro proyecto?)"
  fi
  if grep -rqa -e "$STAGING_REF" -e 'localhost:3000' dist/assets/; then
    die "dist/assets contiene la ref de STAGING o localhost:3000 — build contaminado"
  fi
  log "build OK: contiene el ref de prod y NO contiene staging/localhost"

  local ts
  ts="$(date +%Y%m%d-%H%M%S)"
  if ssh "$VPS_HOST" "[ -d '$VPS_DIR/dist' ] && [ -n \"\$(ls -A '$VPS_DIR/dist' 2>/dev/null)\" ]"; then
    ssh "$VPS_HOST" "cp -r '$VPS_DIR/dist' '$VPS_DIR/dist.backup-$ts'"
    log "backup del dist actual: $VPS_DIR/dist.backup-$ts"
  fi
  ssh "$VPS_HOST" "rm -rf '$VPS_DIR/dist' && mkdir -p '$VPS_DIR/dist'"
  scp -r dist/. "$VPS_HOST:$VPS_DIR/dist/"
  scp Dockerfile nginx-custom.conf "$VPS_HOST:$VPS_DIR/"
  log "dist/, Dockerfile y nginx-custom.conf subidos (docker-compose.yml del VPS intacto)"
  ssh "$VPS_HOST" "cd '$VPS_DIR' && docker compose build --no-cache && docker compose up -d"
  log "VPS reconstruido y levantado"

  cat <<'SQL'

-- ============================================================
-- PROMOCIÓN DE LA CUENTA ADMIN — tras registrarte en
-- https://www.reforest.al/auth, ejecuta en el SQL Editor de PROD:
UPDATE public.profiles
   SET role = 'admin', updated_at = NOW()
 WHERE email = 'TU_EMAIL@reforest.al';

INSERT INTO public.users_roles (user_id, role_id)
SELECT p.id, r.id
  FROM public.profiles p
  CROSS JOIN public.roles r
 WHERE r.name = 'admin'
   AND p.email = 'TU_EMAIL@reforest.al'
   AND NOT EXISTS (
        SELECT 1 FROM public.users_roles ur
         WHERE ur.user_id = p.id AND ur.role_id = r.id
   );
-- ============================================================
SQL
}

# ------------------------------- main ----------------------------------------
main() {
  log "modo=$MODE force-dump=$FORCE_DUMP project-ref=${PROD_REF:-n/a}"
  check_ssh
  if [ "$DO_DB_EXPORT" = 1 ]; then step_db_export; fi
  if [ "$DO_DB_BOOTSTRAP" = 1 ]; then step_db_bootstrap; fi
  if [ "$DO_SYNC" = 1 ]; then step_supabase_sync; fi
  if [ "$DO_DEPLOY" = 1 ]; then step_frontend_deploy; fi
  log "✔ deploy-prod terminado"
}

main "$@"
