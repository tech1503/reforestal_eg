# PRODUCTION READINESS REPORT — Reforestal eG (FASE 7 FINAL)

- **Proyecto Supabase Staging auditado:** `zbpdmynzossclbkoisgx` (Reforestal-Staging, eu-west-1, Postgres 17.12)
- **Fecha de cierre:** 2026-11-25
- **Commit de cierre:** Fase 7 (`20261124070000_phase7_crons_admin_and_security_audit.sql` + Panel Admin Cooperativo + tests)
- **Estado general:** ✅ **LISTO PARA PRODUCCIÓN** — 8/8 migraciones sincronizadas, 244/244 tests en verde, `npm run build` y `npm run build:staging` exit 0, auditoría RLS aprobada al 100 %.

---

## 1. Inventario de migraciones aplicadas y sincronizadas (8/8)

Verificado con `supabase migration list --linked` (local == remote en las 8):

| # | Migración | Contenido | Estado |
|---|-----------|-----------|--------|
| 1 | `20261124000000_reconcile_staging_rpcs_and_storage.sql` | Reconciliación RPCs legacy + storage; `is_admin_safe()`, `log_admin_action`, RPCs admin base | ✅ aplicada |
| 2 | `20261124010000_p0_myzel_lifo_and_harvest.sql` | Motor LIFO (`ic_ledger_lifo_allocations`, `wallet_lifo_*`), XP (`xp_award_log`, `internal_award_pillar_xp`), cosecha `harvest_mature_dm2` (Corredor Pionero, escudo 255 €) | ✅ aplicada |
| 3 | `20261124020000_myzel30_full_schema_and_engines.sql` | Esquema Myzel 3.0: `pending_sponsor_echoes`, `sybil_rate_limits`, `event_ip_whitelists`, `pool_counter_financing_ledger`, `quarterly_share_claims`, `pioneer_legacy_claims`, Lote #1 (5.000 cuotas), RLS estricto + 15 RPCs | ✅ aplicada |
| 4 | `20261124030000_acl_hardening_and_pool_seed.sql` | Hardening ACL + seed del pool | ✅ aplicada |
| 5 | `20261124040000_phase4_phygital_helpers.sql` | Capa phygital: `resolve_qr_code`, anastomosis con reto SHA-256, `submit_pioneer_legacy_claim` | ✅ aplicada |
| 6 | `20261124050000_phase5_missions_skilltree_d2d.sql` | Motor de misiones 4 bloques (Olas 2–4), Skill-Tree 3 pilares, D2D Feld-Pionier | ✅ aplicada |
| 7 | `20261124060000_phase6_wallet_trueque_governance_helpers.sql` | Wallet 3 cestas, cosecha §15b GenG (compuerta 60 s), grafo Myzel 2D, suscripciones + Kündigungsbremse 50 %, trueque, gobernanza, lotería Serendipity | ✅ aplicada |
| 8 | `20261124070000_phase7_crons_admin_and_security_audit.sql` | **Fase 7:** crons idempotentes (`run_monthly_soft_entropy`, `run_seedling_90d_rollback`, `release_matured_pending_echoes`), registro `pg_cron` guarded, 7 RPCs `admin_*` + `admin_run_maintenance_cron`, tablas `quarterly_share_batches` / `admin_cron_runs`, columnas `rollback_notified_at` / `rollback_completed_at` / `pioneer_badge_months` / `node_brightness.brightness_pct` / `innovation_awarded` / `genesis_missions.is_active`, hardening RLS final | ✅ aplicada |

**Reglas de la migración 8:** idempotente, 0 `DROP TABLE`, 0 `BEGIN/COMMIT`, sin BOM (verificado byte a byte). Push ejecutado con `--dry-run` previo y `db push --linked` real (exit 0).

---

## 2. Matriz de cumplimiento REQ-01…REQ-15 y Resoluciones C-01…C-05

Fuente: `sistem-mizel-reforestal/REFORESTAL_MASTER_PRODUCT_SPECIFICATION.md`.

| Req | Descripción | Estado | Implementación |
|-----|-------------|--------|----------------|
| REQ-01 | Doble membresía `SEEDLING_PROSPECT` / `VERIFIED_MEMBER_15GENG` | ✅ | `profiles.membership_stage` + trigger `check_profile_escalation` (server-only) + `register_member_verification_15geng` |
| REQ-02 | Cartera de 3 cuentas (Suelo Firme / Inmaduros LIFO / Maduros) | ✅ | `ic_ledger`, `wallet_lifo_lots`, `wallet_lifo_deduct`, `share_conversions` |
| REQ-03 | Golden Hour completa (Pantallas 1–13) | ✅ | `submit_genesis_quest`, `complete_onboarding`, `complete_step3_rooting`, frontend Golden Hour |
| REQ-04 | Enrutador único `rfr.st/[code]` | ✅ | `resolve_qr_code`, router universal `rfr.st/[slug]`, campañas `campaigns_and_events` |
| REQ-05 | Cola FIFO única con 5.000 cuotas (Lote #1) | ✅ | `sponsor_pool_queue` (`00000000-…-0001`, 5.000/5.000, titular actual verificado en vivo) |
| REQ-06 | Dispersión omnidireccional 4 grados | ✅ | `myzel_distribute_activity` (50/25/12,5/6,25/6,25), `myzel_grade_peers`, `get_myzel_2d_graph` |
| REQ-07 | Motor de misiones 4 componentes + olas | ✅ | `genesis_missions` (22 misiones), `trg_mission_wave_gate`, Fase 7 añade `is_active` + gestor en panel |
| REQ-08 | LIFO prioritario + Cooldown-Skip | ✅ | `internal_lifo_deduct`, `wallet_lifo_deduct` (solo 90 d), buy-in olas ≥ 3 |
| REQ-09 | Anastomose TOTP 60 s, escala 3+27 | ✅ | `initiate_anastomosis` / `confirm_anastomosis` con reto SHA-256 |
| REQ-10 | Cortafuegos Sybil 3 niveles | ✅ | `sybil_rate_limits`, retención ecos (`pending_sponsor_echoes`), verificación GenG; Fase 7 añade whitelist eventos 12 h (`admin_manage_event_whitelist`) y liberación automática (`release_matured_pending_echoes`) |
| REQ-11 | Entropía −10 %/mes + curación por actividad | ✅ | Fase 7: `run_monthly_soft_entropy()` con `node_brightness.brightness_pct`, **piso estricto 20 %**, idempotente por ejecución; curación al 100 % vía `submit_weekly_field_checkin` |
| REQ-12 | Trueque (LIFO + pasarela) | ✅ | `purchase_trueque_item`, `exchange_products`, Land-Dollars/Wachssiegel/Fondo de Padrinos |
| REQ-13 | Pases Apple/Google Wallet | ✅ | Generación de pases estáticos descargables (wallet) |
| REQ-14 | Admin: aprobación y exportación trimestral Libro de Socios § 30 GenG | ✅ | Fase 7: `admin_approve_quarterly_batch` (3510→2900), `quarterly_share_batches`, `verification_batches`, exportación CSV legal en el panel (módulo 2) |
| REQ-15 | Lotería Serendipity Boden-First (≥ 2 dm²) | ✅ | `buy_serendipity_ticket`, cap 2/mes en Corredor Pionero |

| Resolución | Tema | Estado | Implementación |
|------------|------|--------|----------------|
| C-01 | Cancelación: pérdida exactamente 50 % de inmaduros | ✅ | `cancel_subscription_with_brake` (Kündigungsbremse 50 %, resto a TOPF_B) |
| C-02 | Anastomose: modelo escalonado 3 + 27 | ✅ | `confirm_anastomosis` (3×10 P, 4–30×2 P) |
| C-03 | QR mixto: estático de campaña + Base62 VDP | ✅ | `resolve_qr_code` discrimina ambos formatos |
| C-04 | Corredor Pionero: primeros 100 dm² sin espera 90 d | ✅ | `harvest_mature_dm2` (`pioneer_harvested_dm2 < 100`) |
| C-05 | Fondo inicial = Lote #1 en cola FIFO única (sin tabla aparte) | ✅ | `sponsor_pool_queue` batch `00000000-0000-0000-0000-000000000001` |

---

## 3. Auditoría final RLS y seguridad (Staging `zbpdmynzossclbkoisgx`, post-Fase 7)

Consultas ejecutadas vía Management API sobre el esquema `public` (84 tablas):

| Check | Resultado |
|-------|-----------|
| Tablas `public` **sin** RLS (`rowsecurity = false`) | **0 / 84** ✅ |
| Políticas `INSERT/UPDATE/DELETE/ALL` para `anon` con `USING (true)`/abiertas | **0** ✅ (única excepción intencional: `notifications_insert_contact_alert`, INSERT solo `user_id IS NULL AND notification_type='admin_alert'`, WITH CHECK restrictivo — alerta de contacto pública por diseño) |
| Políticas de escritura para `authenticated` con `USING (true)` | **0** ✅ |
| Funciones `SECURITY DEFINER` sin `search_path` fijo | **0 / 70+** ✅ (Fase 7 fijó `search_path = public` también en `handle_new_user()`) |
| Funciones internas/cron con ACL abierto | **0** — `run_monthly_soft_entropy`, `run_seedling_90d_rollback`, `release_matured_pending_echoes`, `require_admin`, `internal_award_community_xp` son **solo `service_role`** ✅ |
| RPCs `admin_*` | `authenticated` + `service_role`, todas con `require_admin()` → **SQLSTATE 42501** verificado en vivo ✅ |
| `REVOKE` de `anon` en tablas sensibles nuevas (`sybil_rate_limits`, `event_ip_whitelists`, `member_verifications`, `verification_batches`, `quarterly_share_batches`, `admin_cron_runs`, `ic_ledger` sin escritura de cliente) | ✅ |

**Smoke tests en vivo (PostgREST + Management API):**
- `anon` → `POST /rpc/admin_get_dashboard_overview` ⇒ `42501 permission denied` ✅
- `anon` → `POST /rpc/run_monthly_soft_entropy` ⇒ `42501 permission denied` ✅
- `anon` → `GET /rest/v1/sybil_rate_limits` ⇒ `42501` (sin grant) ✅
- JWT `authenticated` **no-admin** → `admin_get_dashboard_overview()` ⇒ `ERROR 42501: INSUFFICIENT_PRIVILEGE: admin role required` (desde `require_admin()`) ✅
- JWT `authenticated` **admin** (`agustinaa1503@gmail.com`) → devuelve métricas reales: Lote #1 `5000/5000` cuotas, `solvency: GREEN`, `deficit_eur: 0`, contadores de cola ✅
- Los 3 crons ejecutados manualmente vía SQL ⇒ `ok:true` y 3 filas en `admin_cron_runs` ✅
- `pg_cron` **no está habilitado** en el proyecto staging: el bloque `DO $$ … IF EXISTS (pg_extension … 'pg_cron') …` omitió el registro sin fallar la migración (comportamiento previsto). En producción ver checklist § 4.

**Inmutabilidad contable SKR 04 / Escudo Fiscal 255 €:**
- `quarterly_share_claims.skr04_account` solo admite `3510 → 2900` vía `admin_approve_quarterly_batch` (transición atómica + `quarterly_share_batches` + `verification_batches` + `log_admin_action`); `profiles` está protegido por `check_profile_escalation` (server-only: `membership_stage`, `pioneer_harvested_dm2`, `prepaid_ld_credits`, `identity_dedup_hash`, `rollback_*`, `pioneer_badge_months`).
- Escudo fiscal: tope anual **255,00 €** (2.550.000 P) aplicado en `harvest_mature_dm2` y en la autoconversión por abandono de Fase 7 (`TAX_SHIELD_255EUR_YEAR_CAP_REACHED`). ✅

---

## 4. Checklist exacto de despliegue a PRODUCCIÓN

1. **Crear proyecto Supabase de Producción** (misma región eu-west-1) y anotar `project_ref`.
2. **Vincular y migrar:** `supabase link --project-ref <PROD_REF>` con `SUPABASE_ACCESS_TOKEN` de la organización; `supabase db push --linked --dry-run` → revisar → `supabase db push --linked` (8 migraciones, mismas que staging). Nunca commitear `.env*`.
3. **Habilitar `pg_cron`** (Database → Extensions → `pg_cron`, schema `extensions`) y re-ejecutar solo el bloque de scheduling (o `db push` de una migración vacía) para registrar los 3 jobs: `phase7-monthly-soft-entropy` ( mensual `0 3 1 * *`), `phase7-seedling-90d-rollback` (diario `0 4 * * *`), `phase7-release-matured-echoes` (cada hora `30 * * * *`). Alternativa: cron externo vía `service_role` llamando a los RPCs.
4. **Auth:** activar **confirmación obligatoria de email** (Auth → Settings → Confirm email = ON); desactivar signups anónimos si procede.
5. **Limpieza staging→prod:** NO copiar el usuario de pruebas `agustinaa1503@gmail.com`; en producción asignar rol admin solo al perfil real del consejo. **Asignar el Lote #1 a Peter Rosinski** cuando incorpore: `select public.admin_reassign_sponsor_batch('00000000-0000-0000-0000-000000000001', '<email-de-Peter>');` (auditado en `admin_audit_logs`, no altera `shares_remaining`).
6. **Variables de entorno** en el hosting (Vercel/Netlify o Docker): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` del proyecto prod; `SUPABASE_ACCESS_TOKEN` solo en CI secreto. `npm run build:prod`.
7. **Storage:** replicar buckets y políticas de staging (`supabase storage` / políticas existentes en migración 1).
8. **Post-deploy:** ejecutar `select public.admin_get_dashboard_overview();` con JWT admin → verificar `solvency` y Lote #1; ejecutar `select public.admin_run_maintenance_cron('all');` una vez; verificar RLS con la misma consulta de la sección 3 (esperado: 0 tablas sin RLS, 0 escrituras abiertas).
9. **Monitoreo:** tabla `admin_cron_runs` (log de crons) y `admin_audit_logs` (acciones admin) como fuente de auditoría.

---

## 5. Entregables Fase 7 (cierre de proyecto)

- **Migración 8** aplicada y sincronizada (ver § 1).
- **Motores automatizados:** entropía suave −10 %/mes (piso 20 %), autoconversión por abandono > 180 d (múltiplos de 100 P → dm², asiento `3510 RESERVED_QUARTERLY`, respeta escudo 255 €), roll-back 90+14 días (devuelve 1 dm² al lote del padrino `shares_remaining + 1`, recicla onboarding a TOPF_B, `rollback_completed_at`), liberación de ecos Sybil maduros (segundo día calendario / verificación / suscripción).
- **Panel de Administración Cooperativo** (`src/components/admin/`, grupo «Verwaltungsrat», 7 módulos reales conectados a datos): Monitor Financiero & Solvencia (semáforo 80 %, TOPF_A/TOPF_B, LIFO reciclado, reasignación Lote #1, ejecución manual de crons + log), Libro de Socios § 30 GenG (filtro por trimestre, CSV legal, aprobación colectiva 3510→2900), Co-Creación (50–100 P + 50 P micelio + 50 XP C, anti-doble-pago `innovation_awarded`), Pioneros terra utopia/Startnext, Cortafuegos Sybil & whitelist 12 h, Red Myzel 4 grados + ledger IC (SELF_REBATE/NETWORK_BOUNTY) + campañas QR `rfr.st/[slug]` (sustituye vistas legacy Mlm/Vesting), Gestor de Misiones (22 misiones, `is_active`). Estética Bio-Digital Dark/Light con tokens `--brand-*` y motion 2.5D (framer-motion), sin WebGL.
- **Tests:** `src/tests/myzel30Phase7AdminAndCrons.test.jsx` (20 tests) — **suite completa 244/244 en verde, 17 archivos** (`npx vitest run`).
- **Locales:** paridad `phase7` verificada en `de/es/en/fr` (test automatizado; sin textos prohibidos).
- **Builds:** `npm run build:staging` exit 0 · `npm run build` exit 0.
- **Sincronización:** `supabase migration list --linked` → 8/8 local == remote.

**Gate de Fase 7: CERRADO ✅ — DETENCIÓN COMPLETA según la orden de ejecución.**
