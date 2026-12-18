// @vitest-environment jsdom
/**
 * PRELAUNCH-FIX v2 — Gate de lanzamiento:
 *  - ea11 (QR scan analytics + atribución): AST válido vía libpg-query,
 *    tabla qr_scan_events, RPCs log_qr_scan / attach_my_qr_attribution /
 *    admin_get_qr_analytics, trigger ea11_capture_profile_qr_from_auth,
 *    columnas profiles.acquisition_qr_*.
 *  - 02_cross_schema_hooks.sql (kit clonación Staging→Prod): AST válido,
 *    extensiones/pgcrypto, trigger on_auth_user_created, bucket avatars.
 *  - index.html: CSP connect-src con *.supabase.co + autotraductor, og:image.
 *  - public/robots.txt: Allow / + Disallow /admin y /dashboard.
 *  - PageDollar.jsx sin texto técnico "canonical link" visible.
 *  - Phase10QrAndTokens.jsx con columnas de métricas QR (admin_get_qr_analytics).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const EA11 = 'supabase/migrations/20261219100000_ea11_qr_scan_analytics_and_attribution.sql';
const HOOKS = 'supabase/prod_bootstrap/02_cross_schema_hooks.sql';

let libpg = null;
beforeAll(async () => {
  const mod = await import('libpg-query');
  libpg = mod.default || mod;
  if (libpg.ready) await libpg.ready;
});

describe('PRELAUNCH ea11 — migración QR analytics (AST + contenido)', () => {
  it('ea11 parsea con libpg-query (AST PostgreSQL válido)', async () => {
    const r = await libpg.parse(read(EA11));
    expect(r.stmts.length).toBeGreaterThan(10);
  });

  it('contiene tabla, RPCs, trigger y columnas de atribución', () => {
    const sql = read(EA11);
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.qr_scan_events');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.log_qr_scan(');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.log_qr_scan(text, text, text, text) TO anon, authenticated');
    expect(sql).toContain('interval \'10 minutes\'');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS acquisition_qr_code text');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS acquisition_qr_at timestamptz');
    expect(sql).toContain('ea11_capture_profile_qr_from_auth');
    expect(sql).toContain('BEFORE INSERT ON public.profiles');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.attach_my_qr_attribution(p_code text)');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.admin_get_qr_analytics()');
    expect(sql).toContain('public.is_admin()');
    expect(sql).toContain('registrations_count');
    expect(sql).toContain('first_claimed_by_user_id');
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
  });
});

describe('PRELAUNCH — kit clonación Staging→Prod (02_cross_schema_hooks)', () => {
  it('parsea con libpg-query y cubre extensiones, trigger auth y storage', async () => {
    const sql = read(HOOKS);
    const r = await libpg.parse(sql);
    expect(r.stmts.length).toBeGreaterThan(5);
    expect(sql).toContain('CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions');
    expect(sql).toContain('CREATE TRIGGER on_auth_user_created');
    expect(sql).toContain('EXECUTE FUNCTION public.handle_new_user()');
    expect(sql).toContain("INSERT INTO storage.buckets (id, name, public)");
    expect(sql).toContain('avatars_public_read');
    expect(sql).not.toMatch(/service_role_key|SUPABASE_SERVICE_ROLE_KEY\s*=\s*['"][^'"]+/i);
  });
});

describe('PRELAUNCH — CSP/SEO producción', () => {
  it('index.html: connect-src con *.supabase.co, autotraductor y og:image', () => {
    const html = read('index.html');
    expect(html).toContain('https://*.supabase.co');
    expect(html).toContain('wss://*.supabase.co');
    expect(html).toContain('https://api.mymemory.translated.net');
    expect(html).toContain('https://translate.googleapis.com');
    expect(html).toMatch(/<meta property="og:image" content="https:\/\/www\.reforest\.al\/assets\/[^"]+" \/>/);
  });

  it('public/robots.txt existe con Allow / y Disallow /admin + /dashboard', () => {
    const robots = read('public/robots.txt');
    expect(robots).toMatch(/Allow:\s*\//);
    expect(robots).toMatch(/Disallow:\s*\/admin/);
    expect(robots).toMatch(/Disallow:\s*\/dashboard/);
  });
});

describe('PRELAUNCH — landings QR sin texto técnico y canonical dinámico', () => {
  it('PageDollar.jsx sin "canonical link" visible y con setCanonicalUrl', () => {
    const src = read('src/pages/PageDollar.jsx');
    expect(src).not.toMatch(/canonical link:/i);
    expect(src).not.toContain('pageQr.url_note');
    expect(src).toContain('setCanonicalUrl');
  });

  it('las demás landings QR usan setCanonicalUrl y no muestran url_note', () => {
    for (const f of ['PagePeter.jsx', 'PageUnderscore.jsx', 'PageStreik.jsx', 'PagePruef.jsx']) {
      const src = read(`src/pages/${f}`);
      expect(src).not.toContain('pageQr.url_note');
      expect(src).toContain('setCanonicalUrl');
    }
  });

  it('captura de escaneos: useQrAttribution y UniversalQrRouter llaman logQrScan', () => {
    expect(read('src/hooks/useQrAttribution.js')).toContain('logQrScan(c)');
    expect(read('src/components/UniversalQrRouter.jsx')).toContain('logQrScan(code)');
    expect(read('src/services/phygitalService.js')).toContain("rpc('log_qr_scan'");
    expect(read('src/components/AuthScreen.jsx')).toContain('attachQrAttributionFromStorage()');
  });
});

describe('PRELAUNCH — Admin con métricas QR', () => {
  it('Phase10QrAndTokens: PUBLIC_APP_URL + admin_get_qr_analytics + columnas', () => {
    const src = read('src/components/admin/phase10/Phase10QrAndTokens.jsx');
    expect(src).toContain('PUBLIC_APP_URL');
    expect(src).toContain("rpc('admin_get_qr_analytics')");
    expect(src).toContain('phase10.qr.scans');
    expect(src).toContain('phase10.qr.unique_visitors');
    expect(src).toContain('phase10.qr.registrations');
    expect(src).toContain('phase10.qr.last_scan');
  });

  it('LandDollarsTable: URL pública de producción + métricas QR', () => {
    const src = read('src/components/admin/financials/LandDollarsTable.jsx');
    expect(src).toContain('publicUrlFor');
    expect(src).toContain("rpc('admin_get_qr_analytics')");
  });

  it('paridad de las 6 claves nuevas en es/de/en/fr', () => {
    const keys = ['metrics', 'scans', 'unique_visitors', 'registrations', 'last_scan', 'never'];
    for (const lang of ['es', 'de', 'en', 'fr']) {
      const d = JSON.parse(read(`src/locales/${lang}.json`));
      for (const k of keys) expect(typeof d.phase10.qr[k]).toBe('string');
    }
  });
});
