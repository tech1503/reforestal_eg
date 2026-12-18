#!/usr/bin/env node
/**
 * tools/export-master-seeds.mjs — Kit de clonación Staging → Producción.
 *
 * SIN credenciales fijas: lee el entorno local del operador
 *   VITE_SUPABASE_URL  (proyecto STAGING, p. ej. de .env.staging)
 *   SUPABASE_SERVICE_ROLE_KEY || VITE_SUPABASE_ANON_KEY
 *
 * Uso:
 *   set -a; . ./.env.staging; set +a        # Linux/macOS
 *   npm run export:master-seeds              # Windows: carga .env.staging antes
 *
 * Exporta SOLO tablas maestras de configuración/catálogo (excluye
 * estrictamente profiles, p_lots, p_ledger_events, ic_ledger,
 * community_pool_ledger, user_quest_responses, notifications,
 * mycelium_edges, qr_scan_events, cofounder_waitlist, land_dollar_tokens
 * y cualquier tabla de usuario/ledger/log), fuerza phase_mode =
 * 'early_access', normaliza URLs localhost → https://www.reforest.al
 * y escribe SQL idempotente (INSERT ... ON CONFLICT DO UPDATE) en
 * supabase/.temp/03_master_seeds.sql (carpeta ignorada por git).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'supabase', '.temp', '03_master_seeds.sql');

const BASE = (process.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';

// Tablas maestras de configuración y catálogo (detectadas en migrations + src)
const MASTER_TABLES = [
  'system_rules_config',
  'xp_level_thresholds',
  'campaigns_and_events',
  'digital_shop_catalog',
  'genesis_missions',
  'genesis_mission_translations',
  'unlock_nodes_catalog',
  'subscription_plans',
];

// Exclusión estricta: datos de usuario / ledger / logs (nunca se exportan)
const FORBIDDEN = new Set([
  'profiles', 'p_lots', 'p_ledger_events', 'ic_ledger', 'ic_ledger_lifo_allocations',
  'community_pool_ledger', 'user_quest_responses', 'notifications', 'mycelium_edges',
  'qr_scan_events', 'cofounder_waitlist', 'land_dollar_tokens', 'wallet_pass_issues',
  'stripe_webhook_events', 'cron_email_log', 'admin_cron_runs', 'admin_config_audit_log',
  'points_gift_links', 'pool_counter_financing_ledger', 'opinion_shift_log',
  'pending_sponsor_echoes', 'sybil_rate_limits', 'event_ip_whitelists',
  'quarterly_share_batches', 'quarterly_share_claims', 'pioneer_legacy_claims',
  'serendipity_tickets', 'mission_unlock_log', 'weekly_field_checkins',
  'myzel_grade_unlocks', 'myzel_knocking_impulses', 'user_active_xp_boosts',
  'user_completed_unlocks', 'user_unlock_slots', 'xp_award_log', 'tranche_installments',
  'participation_tranches', 'member_share_register', 'gobd_documents',
  'finanz_event_log', 'agio_config_history', 'welcome_sponsorship_pool',
  'anastomosis_log', 'dynamic_links',
]);

const PROD_URL = 'https://www.reforest.al';

function fail(msg) {
  console.error(`[export-master-seeds] ERROR: ${msg}`);
  process.exit(1);
}

async function rest(table, query = 'select=*') {
  const url = `${BASE}/rest/v1/${table}?${query}`;
  const res = await fetch(url, {
    headers: {
      apikey: KEY,
      Authorization: `Bearer ${KEY}`,
      Accept: 'application/json',
    },
  });
  if (!res.ok) fail(`${table}: HTTP ${res.status} ${await res.text()}`);
  return res.json();
}

async function columnsOf(table) {
  const rows = await rest('information_schema.columns',
    `select=column_name,data_type&table_schema=eq.public&table_name=eq.${table}&order=ordinal_position`);
  return rows.map((r) => ({ name: r.column_name, type: r.data_type }));
}

async function pkOf(table) {
  try {
    const cons = await rest('information_schema.table_constraints',
      `select=constraint_name,constraint_type&table_schema=eq.public&table_name=eq.${table}&constraint_type=eq.PRIMARY%20KEY`);
    if (!cons.length) return [];
    const usage = await rest('information_schema.key_column_usage',
      `select=column_name&table_schema=eq.public&table_name=eq.${table}&constraint_name=eq.${cons[0].constraint_name}&order=ordinal_position`);
    return usage.map((u) => u.column_name);
  } catch {
    return ['id'];
  }
}

const normText = (v) => String(v).replace(/https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/gi, PROD_URL);

function sqlLit(v, type) {
  if (v === null || v === undefined) return 'NULL';
  if (type === 'jsonb' || type === 'json' || typeof v === 'object') {
    return `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`;
  }
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return `'${normText(v).replace(/'/g, "''")}'`;
}

async function main() {
  if (!BASE) fail('falta VITE_SUPABASE_URL en el entorno (carga .env.staging).');
  if (!KEY) fail('falta SUPABASE_SERVICE_ROLE_KEY o VITE_SUPABASE_ANON_KEY en el entorno.');
  for (const t of MASTER_TABLES) {
    if (FORBIDDEN.has(t)) fail(`tabla maestra prohibida detectada: ${t}`);
  }

  const out = [];
  out.push('-- ============================================================');
  out.push('-- 03_master_seeds.sql — semillas maestras Staging → Producción');
  out.push('-- Generado por tools/export-master-seeds.mjs (SIN datos de usuario).');
  out.push('-- Idempotente: INSERT ... ON CONFLICT DO UPDATE. phase_mode = early_access.');
  out.push('-- Aplicar DESPUÉS de 01 (schema) y 02 (hooks cross-schema).');
  out.push('-- ============================================================');
  out.push('');

  let total = 0;
  for (const table of MASTER_TABLES) {
    const cols = await columnsOf(table);
    if (!cols.length) { console.warn(`[skip] ${table}: sin columnas (¿existe en Staging?)`); continue; }
    const pk = await pkOf(table);
    const rows = await rest(table, 'select=*');
    if (!Array.isArray(rows) || rows.length === 0) { console.warn(`[skip] ${table}: 0 filas`); continue; }

    // Forzar early access en la regla phase_mode
    if (table === 'system_rules_config') {
      for (const r of rows) {
        if (r.rule_key === 'phase_mode') { r.json_value = 'early_access'; r.numeric_value = null; }
      }
    }

    const colNames = cols.map((c) => `"${c.name}"`).join(', ');
    const upd = cols
      .filter((c) => !pk.includes(c.name))
      .map((c) => `"${c.name}" = EXCLUDED."${c.name}"`)
      .join(', ');
    const conflict = pk.length ? `(${pk.map((p) => `"${p}"`).join(', ')})` : '(id)';
    const conflictClause = upd ? `ON CONFLICT ${conflict} DO UPDATE SET ${upd}` : `ON CONFLICT ${conflict} DO NOTHING`;

    out.push(`-- ${table} (${rows.length} filas, PK: ${pk.join(',') || 'id'})`);
    for (const r of rows) {
      const vals = cols.map((c) => sqlLit(r[c.name], c.type)).join(', ');
      out.push(`INSERT INTO public.${table} (${colNames}) VALUES (${vals}) ${conflictClause};`);
    }
    out.push('');
    total += rows.length;
    console.log(`[ok] ${table}: ${rows.length} filas`);
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8');
  console.log(`[done] ${total} filas maestras → ${path.relative(ROOT, OUT)}`);
  console.log('[done] supabase/.temp/ está en .gitignore — 0 secretos en git.');
}

main().catch((e) => fail(e.message || String(e)));
