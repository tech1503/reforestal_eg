// @vitest-environment jsdom
/**
 * SYNC-6 — Gate pre-lanzamiento:
 *  - Migración 20261218120000_ea10_*: AST válido vía libpg-query; 13 misiones
 *    (1.1..4.2) con 4 traducciones (de/es/en/fr) cada una; 0 DELETE FROM
 *    public.genesis_missions; misiones previas a status='draft'; sin términos
 *    vetados (eG/Startnext/Anteilseigner/Agio/€/§) en los textos sembrados;
 *    sin RECORD sin asignar; triggers ea10 cubren usuario + admin; phase_mode
 *    'early_access' por defecto.
 *  - Phase7Missions: filtro Activas / Borradores / Todas + badge Borrador.
 *  - QuestsSection: sólo is_active = true Y status = 'active' para el usuario.
 *  - Render limpio de AdminNotificationCenter y UserNotificationCenter.
 *  - Paridad de claves nuevas phase9.missions.filter_* en 4 idiomas.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const MIG = 'supabase/migrations/20261218120000_ea10_values_catalog_and_prelaunch_consolidation.sql';
const mig = read(MIG);
const migCode = mig.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
const seedRegion = migCode.slice(
  migCode.indexOf('INSERT INTO public.genesis_missions'),
  migCode.indexOf('INSERT INTO public.system_rules_config')
);


let libpg = null;
beforeAll(async () => {
  const mod = await import('libpg-query');
  libpg = mod.default || mod;
  if (libpg.ready) await libpg.ready;
});

describe('SYNC-6 migración ea10 (AST + catálogo + consolidación)', () => {
  it('parsea con libpg-query (AST PostgreSQL válido)', async () => {
    const r = await libpg.parse(mig);
    expect(r.stmts.length).toBeGreaterThan(50);
  });

  it('contiene las 13 misiones 1.1..4.2 con 4 traducciones cada una', () => {
    const codes = ['1.1', '1.2', '1.3', '1.4', '2.1', '2.2', '2.3', '2.4', '3.1', '3.2', '3.3', '4.1', '4.2'];
    for (const c of codes) expect(migCode).toContain(`'${c}'`);
    expect((migCode.match(/INSERT INTO public\.genesis_missions \(/g) || []).length).toBe(13);
    expect((migCode.match(/INSERT INTO public\.genesis_mission_translations/g) || []).length).toBe(52);
    for (const lang of ['de', 'es', 'en', 'fr']) {
      const re = new RegExp(`VALUES \\('a2600000-[^']+', '${lang}',`, 'g');
      expect((migCode.match(re) || []).length).toBe(13);
    }
    // UUIDs fijos determinísticos 0001..0013
    for (let i = 1; i <= 13; i++) {
      expect(migCode).toContain(`a2600000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    }
    // 3 bloques por misión con free_text al cierre y correct_answer null
    // 13 misiones base (3 bloques) + 52 traducciones (3 bloques) = 195 bloques
    expect((seedRegion.match(/"type":"question"/g) || []).length).toBe(13 * 3 * 5);
    expect((seedRegion.match(/"is_required":true/g) || []).length).toBe(13 * 3 * 5);
    expect((seedRegion.match(/"correct_answer":null/g) || []).length).toBe(13 * 3 * 5);
    // free_text al cierre en cada misión e idioma: 13 base + 13*4 traducciones
    expect((seedRegion.match(/"ui_type":"free_text"/g) || []).length).toBe(13 * 5);
    expect(seedRegion).toContain('"ui_type":"sliders"');
    expect(seedRegion).toContain('"ui_type":"star_barometer"');
    expect(seedRegion).toContain('"scale":5');
    expect(seedRegion).toContain('"ui_type":"multiple_choice"');
    expect(seedRegion).toContain('"ui_type":"free_text"');
  });

  it('0 DELETE FROM public.genesis_missions y misiones previas a status = draft', () => {
    expect(migCode.match(/DELETE\s+FROM\s+public\.genesis_missions/gi) || []).toHaveLength(0);
    expect(migCode).toContain("SET is_active = false, status = 'draft'");
    expect(migCode).toContain("'LEGACY_' || mission_code");
    expect(migCode).not.toMatch(/DELETE\s+FROM\s+public\.user_quest_responses/i);
    expect(migCode).toContain("CASE WHEN p_is_active THEN 'active' ELSE 'draft' END");
  });

  it('sin términos vetados en los textos sembrados y sin RECORD sin asignar', () => {
    expect(/\beG\b/.test(seedRegion)).toBe(false);
    expect(/startnext/i.test(seedRegion)).toBe(false);
    expect(/Anteilseigner/i.test(seedRegion)).toBe(false);
    expect(/accionista/i.test(seedRegion)).toBe(false);
    expect(/dividend/i.test(seedRegion)).toBe(false);
    expect(/agio/i.test(seedRegion)).toBe(false);
    expect(seedRegion.includes('€')).toBe(false);
    expect(seedRegion.includes('§')).toBe(false);
    expect(/Reforestal/i.test(seedRegion)).toBe(false);
    // código sin comentarios: 0 RECORD declarado sin asignar (se usa NEW/OLD/%ROWTYPE)
    expect(/\bRECORD\b/.test(migCode)).toBe(false);
    // UPDATE/DELETE dentro de funciones con WHERE explícito
    const fnBodies = migCode.split('AS $fn$').slice(1);
    for (const body of fnBodies) {
      const stmts = body.split(';').filter((s) => /^\s*(UPDATE|DELETE)\s/i.test(s));
      for (const s of stmts) expect(/\bWHERE\b/i.test(s)).toBe(true);
    }
  });

  it('cobertura de notificaciones usuario + admin y phase_mode early_access', () => {
    for (const fn of ['ea10_trg_fn_profiles_insert', 'ea10_trg_fn_landdollar_insert', 'ea10_trg_fn_cofounder_insert',
      'ea10_trg_fn_mycelium_insert', 'ea10_trg_fn_mycelium_update', 'ea10_trg_fn_uqr_admin',
      'ea10_trg_fn_checkin_insert', 'ea10_trg_fn_unlock_insert']) {
      expect(migCode).toContain(`public.${fn}()`);
      expect(migCode).toContain(`EXECUTE FUNCTION public.${fn}()`);
    }
    expect(migCode).toContain("'admin_alert'");
    expect(migCode).toContain("role = 'admin'");
    expect(migCode).toContain("('phase_mode', 'early_access', NULL, '\"early_access\"'::jsonb");
    expect(migCode).toContain('ON CONFLICT (rule_key) DO NOTHING');
    expect(migCode).toContain('notifications_select_own_or_admin');
    expect(migCode).toContain('SECURITY DEFINER SET search_path = public');
  });
});

describe('SYNC-6 frontend', () => {
  it('Phase7Missions tiene filtro Activas/Borradores/Todas y badge Borrador', () => {
    const src = read('src/components/admin/phase7/Phase7Missions.jsx');
    expect(src).toContain('phase9.missions.filter_active');
    expect(src).toContain('phase9.missions.filter_draft');
    expect(src).toContain('phase9.missions.filter_all');
    expect(src).toContain('phase9.missions.badge_draft');
    expect(src).toContain("useState('active')");
    expect(src).toContain('visibleMissions');
  });

  it('QuestsSection sólo muestra misiones is_active = true y status = active', () => {
    const src = read('src/components/sections/QuestsSection.jsx');
    expect(src).toContain(".eq('status', 'active').eq('is_active', true)");
  });

  it('claves nuevas de locale existen como string en de/es/en/fr', () => {
    for (const lang of ['de', 'es', 'en', 'fr']) {
      const data = JSON.parse(read(`src/locales/${lang}.json`));
      for (const k of ['filter_label', 'filter_active', 'filter_draft', 'filter_all', 'badge_draft']) {
        expect(typeof data.phase9.missions[k]).toBe('string');
      }
    }
  });
});

// ---------- render de los centros de notificaciones ----------
const { navigateMock, notifRows, supabaseMock, authState, sysState } = vi.hoisted(() => {
  const navigateMock = vi.fn();
  const authState = { user: { id: 'admin-1', email: 'a@b.c' } };
  const sysState = { isEarlyAccess: true };
  const notifRows = [
    { id: 'n1', user_id: 'admin-1', title: 'notifications.admin.title', message: 'Alerta admin de prueba', is_read: false, created_at: new Date().toISOString(), notification_type: 'admin_alert', metadata: { tab: 'coop_ea1', route: '/admin?tab=coop_ea1' }, profile: { email: 'a@b.c', name: 'Admin', role: 'admin' } },
    { id: 'n2', user_id: 'user-9', title: 'notifications.ea5.welcome.title', message: 'Bienvenida de prueba', is_read: false, created_at: new Date().toISOString(), notification_type: 'welcome', metadata: { kind: 'welcome', route: '/dashboard/quests' } },
  ];
  const builder = (rows) => {
    const b = {
      select: () => b, or: () => b, eq: () => b, in: () => b, order: () => b,
      limit: () => Promise.resolve({ data: rows, error: null }),
      update: () => ({ eq: () => Promise.resolve({ error: null }) }),
      delete: () => ({ eq: () => Promise.resolve({ error: null }) }),
    };
    return b;
  };
  const supabaseMock = {
    from: (table) => builder(table === 'notifications' ? notifRows : []),
    rpc: () => Promise.resolve({ data: { ok: true }, error: null }),
    channel: () => { const c = { on: () => c, subscribe: () => c }; return c; },
    removeChannel: () => {},
  };
  return { navigateMock, notifRows, supabaseMock, authState, sysState };
});
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, useNavigate: () => navigateMock };
});

vi.mock('@/lib/customSupabaseClient', () => ({ supabase: supabaseMock }));
vi.mock('@/contexts/SupabaseAuthContext', () => ({ useAuth: () => authState }));
vi.mock('@/contexts/SystemConfigContext', () => ({ useSystemConfig: () => sysState }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k, d) => (typeof d === 'string' ? d : k), i18n: { language: 'es' } }) }));
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/utils/notificationUtils', () => ({ createNotification: vi.fn(async () => ({})) }));
vi.mock('@/components/ui/sheet', () => ({
  Sheet: ({ children }) => <div>{children}</div>,
  SheetTrigger: ({ children }) => <div>{children}</div>,
  SheetContent: ({ children }) => <div>{children}</div>,
  SheetHeader: ({ children }) => <div>{children}</div>,
  SheetTitle: ({ children }) => <h2>{children}</h2>,
}));
vi.mock('@/components/ui/button', () => ({ Button: ({ children, ...p }) => <button {...p}>{children}</button> }));
vi.mock('@/components/ui/badge', () => ({ Badge: ({ children, ...p }) => <span {...p}>{children}</span> }));
vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ children }) => <div>{children}</div>, DialogContent: ({ children }) => <div>{children}</div>,
  DialogHeader: ({ children }) => <div>{children}</div>, DialogTitle: ({ children }) => <h3>{children}</h3>,
  DialogDescription: ({ children }) => <div>{children}</div>, DialogFooter: ({ children }) => <div>{children}</div>,
}));
vi.mock('@/components/ui/textarea', () => ({ Textarea: (p) => <textarea {...p} /> }));

import UserNotificationCenter from '@/components/ui/UserNotificationCenter';
import AdminNotificationCenter from '@/components/admin/AdminNotificationCenter';

describe('SYNC-6 render centros de notificaciones', () => {
  it('UserNotificationCenter renderiza y lee notificaciones del usuario', async () => {
    render(<MemoryRouter><UserNotificationCenter /></MemoryRouter>);
    expect(await screen.findByText('Bienvenida de prueba')).toBeTruthy();
    expect(screen.getAllByText(/Mark Read/).length).toBeGreaterThan(0);
    cleanup();
  });

  it('AdminNotificationCenter muestra admin_alert, marca leída y navega a la pestaña admin', async () => {
    render(<MemoryRouter><AdminNotificationCenter /></MemoryRouter>);
    const rows = await screen.findAllByText('Alerta admin de prueba');
    expect(rows.length).toBeGreaterThan(0);
    fireEvent.click(rows[0].closest('[role="button"]'));
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith('/admin?tab=coop_ea1'));
    cleanup();
  });
});
