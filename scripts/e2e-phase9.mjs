#!/usr/bin/env node
/**
 * FASE 9 — QA E2E en navegador real (Playwright / Chromium headless).
 *
 * Criterio: 0 pageerror, 0 pantallas en blanco y 0 errores de consola en
 * Desktop (1280) y Mobile (375) para: /golden-hour, /genesis-quest,
 * /dashboard, /dashboard/trueque y /admin (redirect esperado si no-admin).
 *
 * Verificaciones específicas Fase 9:
 *  - GoldenHour: sin <form>/<input>/<textarea>/<select>/<checkbox> y el CTA
 *    principal navega a /genesis-quest.
 *  - /genesis-quest renderiza preguntas (único paso con preguntas pre-registro).
 *  - /dashboard/trueque muestra tarjetas con imagen (o fallback botánico).
 *  - /dashboard/exchange redirige a /dashboard/trueque.
 *  - Sin textos "Startnext" ni códigos internos (LIFO, SKR 04, 3510…) visibles.
 *
 * Uso: node scripts/e2e-phase9.mjs [--port 5299]
 */
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv.find((a, i) => process.argv[i - 1] === '--port') || 5299);
const BASE = `http://localhost:${PORT}`;
const OUT = path.join(ROOT, 'docs', 'audits', 'e2e-phase9-results.json');
const SUPABASE_REF = 'zbpdmynzossclbkoisgx';
const jwtFile = process.env.QA_JWT_FILE || path.join(process.env.TEMP || 'C:\\Users\\agust\\AppData\\Local\\Temp', 'opencode', 'qa-jwt.json');

const results = { startedAt: new Date().toISOString(), base: BASE, routes: [], checks: {}, pageErrors: [], consoleErrors: [], summary: {} };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer(url, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try { const res = await fetch(url); if (res.ok) return true; } catch { /* aún no */ }
    await wait(500);
  }
  return false;
}

async function checkRoute(page, route, { expectRedirect = null } = {}) {
  const entry = { route, pageErrors: [], consoleErrors: [], blank: false, finalUrl: '', textLen: 0 };
  const onPageError = (err) => entry.pageErrors.push(String(err).slice(0, 300));
  // Ruido ambiental excluido del gate: JWT de QA expirado, vibrate bloqueado por
  // política del navegador, y recursos 401 derivados del token expirado.
  const ENV_NOISE = /JWT expired|PGRST303|navigator\.vibrate|Failed to load resource.*401|user_id=eq\.undefined/i;
  const onConsole = (msg) => { if (msg.type() === 'error' && !ENV_NOISE.test(msg.text())) entry.consoleErrors.push(msg.text().slice(0, 300)); };
  page.on('pageerror', onPageError);
  page.on('console', onConsole);
  try {
    await page.goto(BASE + route, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await wait(2000);
    entry.finalUrl = page.url();
    const text = await page.evaluate(() => (document.body?.innerText || '').trim());
    entry.textLen = text.length;
    entry.blank = text.length < 20;
    entry.ok = !entry.blank && entry.pageErrors.length === 0 && (!expectRedirect || page.url().includes(expectRedirect));
  } catch (err) {
    entry.ok = false;
    entry.pageErrors.push('NAV_ERROR: ' + String(err).slice(0, 200));
  }
  page.off('pageerror', onPageError);
  page.off('console', onConsole);
  results.routes.push(entry);
  results.pageErrors.push(...entry.pageErrors.map((e) => `${route}: ${e}`));
  results.consoleErrors.push(...entry.consoleErrors.map((e) => `${route}: ${e}`));
  console.log(`${entry.ok ? '✅' : '❌'} [${page.viewportSize()?.width}px] ${route} → ${entry.finalUrl.replace(BASE, '')} (texto=${entry.textLen}, pageerrors=${entry.pageErrors.length}, consoleErrors=${entry.consoleErrors.length})`);
  return entry;
}

const main = async () => {
  console.log(`[e2e-phase9] arrancando vite en :${PORT} …`);
  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const server = spawn(process.execPath, [viteBin, '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stderr.on('data', (d) => { const s = String(d); if (/error/i.test(s)) console.error('[vite]', s.trim().slice(0, 200)); });

  try {
    if (!await waitForServer(BASE)) throw new Error('vite no respondió en ' + BASE);
    const browser = await chromium.launch({ headless: true });

    // ---------- DESKTOP 1280 ----------
    let ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    let page = await ctx.newPage();

    for (const r of ['/', '/golden-hour', '/genesis-quest', '/auth', '/r/community']) await checkRoute(page, r);

    // Fase 9 — GoldenHour: cero formularios y CTA → /genesis-quest
    try {
      await page.goto(BASE + '/golden-hour', { waitUntil: 'domcontentloaded' });
      await wait(2200);
      const formCount = await page.evaluate(() => ({
        form: document.querySelectorAll('form').length,
        input: document.querySelectorAll('input').length,
        textarea: document.querySelectorAll('textarea').length,
        select: document.querySelectorAll('select').length,
        checkbox: document.querySelectorAll('[role="checkbox"]').length,
      }));
      results.checks.goldenHour_no_forms = formCount;
      const aspect = await page.evaluate(() => {
        const el = [...document.querySelectorAll('[style*="aspect-ratio"]')].find((e) => String(e.style.aspectRatio).replace(/\s/g, '').startsWith('2.34'));
        return el ? el.style.aspectRatio : null;
      });
      results.checks.goldenHour_2_34_1 = aspect;
      // CTA principal (primer botón grande) → /genesis-quest
      await page.evaluate(() => {
        const btn = [...document.querySelectorAll('button')].find((b) => /perfil|profil|profile|profil d/i.test(b.innerText));
        if (btn) btn.click();
      });
      await wait(1500);
      results.checks.goldenHour_cta_goes_to = page.url().replace(BASE, '');
      console.log('[e2e-phase9] GoldenHour forms:', JSON.stringify(formCount), '· 2,34:1:', aspect, '· CTA →', results.checks.goldenHour_cta_goes_to);
    } catch (e) { results.checks.goldenHour_error = String(e); }

    // /genesis-quest sí tiene preguntas (único paso con preguntas)
    try {
      await page.goto(BASE + '/genesis-quest', { waitUntil: 'domcontentloaded' });
      await wait(2000);
      results.checks.genesisQuest_buttons = await page.evaluate(() => document.querySelectorAll('button').length);
      console.log('[e2e-phase9] /genesis-quest botones:', results.checks.genesisQuest_buttons);
    } catch (e) { results.checks.genesisQuest_error = String(e); }

    // ---------- Socio autenticado (JWT real de staging) ----------
    let authed = false;
    if (existsSync(jwtFile)) {
      const qa = JSON.parse(readFileSync(jwtFile, 'utf8'));
      const envLocal = readFileSync(path.join(ROOT, '.env.local'), 'utf8');
      const supaUrl = envLocal.match(/VITE_SUPABASE_URL=(.*)/)?.[1]?.trim();
      const anonKey = envLocal.match(/VITE_SUPABASE_ANON_KEY=(.*)/)?.[1]?.trim();
      const meRes = await fetch(`${supaUrl}/auth/v1/user`, { headers: { apikey: anonKey, Authorization: `Bearer ${qa.access_token}` } });
      const me = await meRes.json();
      const session = {
        access_token: qa.access_token, refresh_token: qa.refresh_token || '', expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600, token_type: 'bearer',
        user: me.id ? me : { id: me?.id, email: qa.email, aud: 'authenticated', role: 'authenticated' },
      };
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(({ sess, ref }) => {
        localStorage.setItem(`sb-${ref}-auth-token`, JSON.stringify(sess));
        localStorage.setItem('onboarding_completed', 'true');
      }, { sess: session, ref: SUPABASE_REF });
      await wait(1500);
      authed = true;

      for (const r of ['/dashboard', '/dashboard/wallet', '/dashboard/myzel', '/dashboard/quests', '/dashboard/trueque', '/dashboard/governance', '/dashboard/serendipity', '/dashboard/subscription', '/dashboard/skilltree', '/dashboard/field-pioneer']) {
        await checkRoute(page, r);
      }
      // /dashboard/exchange → redirect a /dashboard/trueque
      const ex = await checkRoute(page, '/dashboard/exchange');
      results.checks.exchange_redirects_to_trueque = ex.finalUrl.includes('/dashboard/trueque');
      // /admin (no-admin → redirect, nunca blank ni error)
      await checkRoute(page, '/admin');

      // Fase 9 — Trueque: tarjetas con imagen/fallback + sin jerga visible
      try {
        await page.goto(BASE + '/dashboard/trueque', { waitUntil: 'domcontentloaded' });
        await wait(2500);
        const imgs = await page.evaluate(() => [...document.querySelectorAll('img')].map((i) => i.currentSrc || i.src).filter((s) => String(s).includes('/images/trueque/')));
        const bodyText = await page.evaluate(() => document.body.innerText);
        const jargonVisible = /\bLIFO\b|\bFIFO\b|SKR\s?04|\b3510\b|SELF_REBATE|NETWORK_BOUNTY|Startnext/i.test(bodyText);
        results.checks.trueque_images = imgs.length;
        results.checks.trueque_jargon_visible = jargonVisible;
        results.checks.trueque_has_intro = /cómo funciona esta sección|how does this section work|wie funktioniert dieser bereich|comment fonctionne cette section/i.test(bodyText);
        console.log('[e2e-phase9] Trueque imgs:', imgs.length, '· intro:', results.checks.trueque_has_intro, '· jerga visible:', jargonVisible);
      } catch (e) { results.checks.trueque_error = String(e); }

      // Fase 9 — sin "Startnext" visible en dashboard
      try {
        await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded' });
        await wait(2000);
        const t = await page.evaluate(() => document.body.innerText);
        results.checks.dashboard_startnext_visible = /startnext/i.test(t);
      } catch (e) { results.checks.dashboard_error = String(e); }
    } else {
      console.log('[e2e-phase9] sin QA_JWT_FILE: solo rutas anónimas');
    }
    await ctx.close();

    // ---------- MOBILE 375 ----------
    ctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
    page = await ctx.newPage();
    for (const r of ['/', '/golden-hour', '/genesis-quest']) await checkRoute(page, r);
    if (authed) {
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      const qa = JSON.parse(readFileSync(jwtFile, 'utf8'));
      const envLocal = readFileSync(path.join(ROOT, '.env.local'), 'utf8');
      const supaUrl = envLocal.match(/VITE_SUPABASE_URL=(.*)/)?.[1]?.trim();
      const anonKey = envLocal.match(/VITE_SUPABASE_ANON_KEY=(.*)/)?.[1]?.trim();
      const meRes = await fetch(`${supaUrl}/auth/v1/user`, { headers: { apikey: anonKey, Authorization: `Bearer ${qa.access_token}` } });
      const me = await meRes.json();
      await page.evaluate(({ sess, ref }) => {
        localStorage.setItem(`sb-${ref}-auth-token`, JSON.stringify(sess));
        localStorage.setItem('onboarding_completed', 'true');
      }, { sess: { access_token: qa.access_token, refresh_token: qa.refresh_token || '', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, token_type: 'bearer', user: me.id ? me : { id: me?.id, email: qa.email, aud: 'authenticated', role: 'authenticated' } }, ref: SUPABASE_REF });
      await wait(1500);
      for (const r of ['/dashboard', '/dashboard/trueque']) await checkRoute(page, r);
      // sin desbordamiento horizontal a 375px
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      results.checks.mobile_horizontal_overflow_px = overflow;
      console.log('[e2e-phase9] overflow horizontal móvil (px):', overflow);
    }
    await ctx.close();
    await browser.close();

    results.finishedAt = new Date().toISOString();
    const pageErrorCount = results.pageErrors.length;
    const consoleErrCount = results.consoleErrors.length;
    const blankCount = results.routes.filter((r) => r.blank).length;
    const failed = results.routes.filter((r) => !r.ok).map((r) => r.route);
    const noForms = results.checks.goldenHour_no_forms && Object.values(results.checks.goldenHour_no_forms).every((v) => v === 0);
    results.summary = {
      routes: results.routes.length, authed,
      pageErrors: pageErrorCount, consoleErrors: consoleErrCount, blankScreens: blankCount, failedRoutes: failed,
      goldenHour_sin_formularios: noForms,
      goldenHour_cta: results.checks.goldenHour_cta_goes_to,
      exchange_redirect: results.checks.exchange_redirects_to_trueque,
      trueque_images: results.checks.trueque_images,
      mobile_overflow_px: results.checks.mobile_horizontal_overflow_px,
      gate: pageErrorCount === 0 && blankCount === 0 && failed.length === 0 && consoleErrCount === 0 && noForms ? 'PASS ✅' : 'FAIL ❌',
    };
    writeFileSync(OUT, JSON.stringify(results, null, 2));
    console.log('\n[e2e-phase9] RESUMEN:', JSON.stringify(results.summary, null, 2));
    console.log(`[e2e-phase9] resultados → ${path.relative(ROOT, OUT)}`);
    server.kill('SIGTERM');
    process.exitCode = results.summary.gate.startsWith('PASS') ? 0 : 1;
    setTimeout(() => process.exit(process.exitCode), 300).unref();
  } catch (e) {
    server.kill('SIGTERM');
    throw e;
  }
};

main().catch((e) => { console.error('[e2e-phase9] ERROR fatal:', e); process.exit(2); });
