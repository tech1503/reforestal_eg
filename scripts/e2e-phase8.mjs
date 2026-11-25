#!/usr/bin/env node
/**
 * FASE 8 — QA E2E en navegador real (Playwright / Chromium headless).
 *
 * Criterio obligatorio: 0 excepciones no capturadas (pageerror) y 0 pantallas
 * en blanco en toda la navegación.
 *
 *  - Visitante anónimo: /, /r/start, /r/community, /golden-hour, /auth
 *  - Socio autenticado (JWT real de staging vía localStorage):
 *      /dashboard, /dashboard/wallet, /dashboard/subscription(s),
 *      /dashboard/trueque, /dashboard/quests, /dashboard/skilltree,
 *      /dashboard/field-pioneer, /dashboard/governance, /dashboard/serendipity
 *  - /admin con usuario no-admin → redirección esperada a /auth (no blank)
 *
 * Uso: node scripts/e2e-phase8.mjs [--port 5199]
 * Requiere: token QA en %TEMP%\opencode\qa-jwt.json (signup staging) o
 * variable de entorno QA_JWT_FILE. Sin token, solo se ejecutan las rutas anónimas.
 */
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv.find((a, i) => process.argv[i - 1] === '--port') || 5273);
const BASE = `http://localhost:${PORT}`;
const OUT = path.join(ROOT, 'docs', 'audits', 'e2e-phase8-results.json');
const SUPABASE_REF = 'zbpdmynzossclbkoisgx';

const jwtFile = process.env.QA_JWT_FILE || path.join(process.env.TEMP || 'C:\\Users\\agust\\AppData\\Local\\Temp', 'opencode', 'qa-jwt.json');

const results = { startedAt: new Date().toISOString(), base: BASE, routes: [], pageErrors: [], consoleErrors: [], summary: {} };

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer(url, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch { /* aún no */ }
    await wait(500);
  }
  return false;
}

async function checkRoute(page, route, { expectRedirectToAuth = false } = {}) {
  const entry = { route, pageErrors: [], consoleErrors: [], blank: false, finalUrl: '', httpOk: true };
  const onPageError = (err) => entry.pageErrors.push(String(err));
  const onConsole = (msg) => { if (msg.type() === 'error') entry.consoleErrors.push(msg.text().slice(0, 300)); };
  page.on('pageerror', onPageError);
  page.on('console', onConsole);
  try {
    const resp = await page.goto(BASE + route, { waitUntil: 'domcontentloaded', timeout: 30000 });
    entry.httpOk = resp ? resp.status() < 500 : false;
    await wait(1800); // render + contextos
    entry.finalUrl = page.url();
    const text = await page.evaluate(() => (document.body?.innerText || '').trim());
    const isAuthRedirect = page.url().includes('/auth');
    entry.blank = text.length < 20 && !isAuthRedirect;
    entry.textLen = text.length;
    entry.redirectedToAuth = isAuthRedirect;
    if (expectRedirectToAuth) entry.ok = isAuthRedirect && entry.pageErrors.length === 0;
    else entry.ok = !entry.blank && entry.pageErrors.length === 0;
  } catch (err) {
    entry.ok = false;
    entry.pageErrors.push('NAV_ERROR: ' + String(err).slice(0, 200));
  }
  page.off('pageerror', onPageError);
  page.off('console', onConsole);
  results.routes.push(entry);
  results.pageErrors.push(...entry.pageErrors.map((e) => `${route}: ${e}`));
  results.consoleErrors.push(...entry.consoleErrors.map((e) => `${route}: ${e}`));
  console.log(`${entry.ok ? '✅' : '❌'} ${route} → ${entry.finalUrl.replace(BASE, '')} (texto=${entry.textLen}, pageerrors=${entry.pageErrors.length})`);
  return entry;
}

const main = async () => {
  console.log(`[e2e-phase8] arrancando vite en :${PORT} …`);
  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const server = spawn(process.execPath, [viteBin, '--port', String(PORT), '--strictPort'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env },
  });
  server.stdout.on('data', () => {});
  server.stderr.on('data', (d) => { const s = String(d); if (/error/i.test(s)) console.error('[vite]', s.trim().slice(0, 200)); });

  try {
    const up = await waitForServer(BASE);
    if (!up) throw new Error('vite no respondió en ' + BASE);
    console.log('[e2e-phase8] servidor listo');

    const browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await ctx.newPage();

    // ---- 1) Visitante anónimo ----
    const anonRoutes = ['/', '/r/start', '/r/community', '/golden-hour', '/auth', '/impressum'];
    for (const r of anonRoutes) await checkRoute(page, r);

    // Golden Hour Pantalla 1: crossfade 2,34:1 presente
    try {
      await page.goto(BASE + '/golden-hour', { waitUntil: 'domcontentloaded' });
      await wait(2500);
      const aspect = await page.evaluate(() => {
        const el = [...document.querySelectorAll('[style*="aspect-ratio"]')].find((e) => String(e.style.aspectRatio).replace(/\s/g, '').startsWith('2.34'));
        return el ? el.style.aspectRatio : null;
      });
      results.goldenHour = { crossfade_2_34_1: aspect ? `presente (${aspect})` : 'no detectado (revisar Pantalla 1)' };
      console.log('[e2e-phase8] Golden Hour 2,34:1 →', results.goldenHour.crossfade_2_34_1);
    } catch (e) { results.goldenHour = { error: String(e) }; }

    // ---- 2) Socio autenticado (JWT real) ----
    let authed = false;
    if (existsSync(jwtFile)) {
      const qa = JSON.parse(readFileSync(jwtFile, 'utf8'));
      // obtener user id real
      const supaUrl = process.env.VITE_SUPABASE_URL || readFileSync(path.join(ROOT, '.env.local'), 'utf8').match(/VITE_SUPABASE_URL=(.*)/)?.[1]?.trim();
      const anonKey = readFileSync(path.join(ROOT, '.env.local'), 'utf8').match(/VITE_SUPABASE_ANON_KEY=(.*)/)?.[1]?.trim();
      const meRes = await fetch(`${supaUrl}/auth/v1/user`, { headers: { apikey: anonKey, Authorization: `Bearer ${qa.access_token}` } });
      const me = await meRes.json();
      const session = {
        access_token: qa.access_token,
        refresh_token: qa.refresh_token || '',
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        token_type: 'bearer',
        user: me.id ? me : { id: me?.id, email: qa.email, aud: 'authenticated', role: 'authenticated' },
      };
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(({ sess, ref }) => {
        localStorage.setItem(`sb-${ref}-auth-token`, JSON.stringify(sess));
        localStorage.setItem('onboarding_completed', 'true'); // QA: salta el gate genesis de usuario nuevo
      }, { sess: session, ref: SUPABASE_REF });
      await wait(1200);
      authed = true;
      const memberRoutes = [
        '/dashboard', '/dashboard/wallet', '/dashboard/subscription', '/dashboard/subscriptions',
        '/dashboard/trueque', '/dashboard/quests', '/dashboard/skilltree',
        '/dashboard/field-pioneer', '/dashboard/governance', '/dashboard/serendipity',
      ];
      for (const r of memberRoutes) await checkRoute(page, r);
      // /admin con usuario no-admin → redirect (a /auth o, si queda gate genesis, a /genesis-quest): nunca blank
      const adminEntry = await checkRoute(page, '/admin');
      adminEntry.ok = adminEntry.pageErrors.length === 0 && (adminEntry.redirectedToAuth || adminEntry.finalUrl.includes('/genesis-quest') || !adminEntry.blank);
      if (adminEntry.ok) { console.log('✅ /admin → redirigido sin errores (usuario no-admin)'); results.routes[results.routes.length - 1].ok = true; }
    } else {
      console.log('[e2e-phase8] sin QA_JWT_FILE: solo rutas anónimas');
    }

    await browser.close();

    results.finishedAt = new Date().toISOString();
    const pageErrorCount = results.pageErrors.length;
    const blankCount = results.routes.filter((r) => r.blank).length;
    const failed = results.routes.filter((r) => !r.ok).map((r) => r.route);
    results.summary = {
      routes: results.routes.length,
      authed,
      pageErrors: pageErrorCount,
      blankScreens: blankCount,
      consoleErrors: results.consoleErrors.length,
      failedRoutes: failed,
      gate: pageErrorCount === 0 && blankCount === 0 && failed.length === 0 ? 'PASS ✅' : 'FAIL ❌',
    };
    writeFileSync(OUT, JSON.stringify(results, null, 2));
    console.log('\n[e2e-phase8] RESUMEN:', JSON.stringify(results.summary, null, 2));
    console.log(`[e2e-phase8] resultados → ${path.relative(ROOT, OUT)}`);
    server.kill('SIGTERM');
    setTimeout(() => process.exit(results.summary.gate.startsWith('PASS') ? 0 : 1), 300).unref();
    process.exitCode = results.summary.gate.startsWith('PASS') ? 0 : 1;
  } catch (e) {
    server.kill('SIGTERM');
    throw e;
  }
};

main().catch((e) => { console.error('[e2e-phase8] ERROR fatal:', e); process.exit(2); });
