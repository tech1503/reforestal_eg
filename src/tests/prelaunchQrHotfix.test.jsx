// @vitest-environment jsdom
/**
 * PRELAUNCH-HOTFIX — regresión del crash `supabase.rpc(...).catch is not a
 * function` en @supabase/supabase-js v2 (el PostgrestBuilder devuelto por
 * rpc()/from() es thenable PERO SIN método .catch):
 *  1) Phase10QrAndTokens debe cargar campañas y tokens igualmente cuando
 *     supabase.rpc(...) devuelve un thenable sin .catch.
 *  2) El aviso informativo con `{{app}}/[slug]` debe interpolar
 *     https://www.reforest.al/[slug] (nunca imprimir el placeholder literal).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { render, screen, waitFor, cleanup } from '@testing-library/react';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const { rpcMock, toastMock, tMock } = vi.hoisted(() => {
  const rpcMock = vi.fn(() => ({
    // thenable SIN .catch, idéntico al PostgrestBuilder real de supabase-js v2
    then: (res) => res({ data: [], error: null }),
  }));
  const toastMock = vi.fn();
  let flatEs = null;
  // t que reproduce i18next: resuelve claves reales de es.json y deja {{var}}
  // sin reemplazar si falta la opción (igual que en producción).
  const tMock = (key, def, opts) => {
    if (!flatEs) {
      const tree = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/locales/es.json'), 'utf8'));
      flatEs = {};
      const walk = (o, p) => {
        for (const [k, v] of Object.entries(o)) {
          const kk = p ? `${p}.${k}` : k;
          if (v && typeof v === 'object') walk(v, kk); else flatEs[kk] = v;
        }
      };
      walk(tree, '');
    }
    let s = typeof flatEs[key] === 'string' ? flatEs[key] : (typeof def === 'string' ? def : key);
    if (opts && typeof opts === 'object') {
      s = s.replace(/\{\{(\w+)\}\}/g, (m, k) => (opts[k] !== undefined ? String(opts[k]) : m));
    }
    return s;
  };
  return { rpcMock, toastMock, tMock };
});

vi.mock('@/lib/customSupabaseClient', () => {
  const campaigns = [
    { campaign_slug: 'start', custom_headline: 'Campaña de lanzamiento', is_active: true, show_manual_sponsor_input: true, updated_at: '2026-12-18T00:00:00.000Z' },
  ];
  const tokens = [
    { short_code: 'a7X1K', status: 'POOL', is_active: true, assigned_sponsor_id: null, first_claimed_by_user_id: null, created_at: '2026-12-18T00:00:00.000Z' },
  ];
  const from = (table) => {
    const data = table === 'campaigns_and_events' ? campaigns : tokens;
    const chain = {
      select: () => chain,
      order: () => chain,
      limit: () => chain,
      eq: () => chain,
      then: (res, rej) => Promise.resolve({ data, error: null }).then(res, rej),
    };
    return chain;
  };
  const ch = { on: () => ch, subscribe: () => ch };
  return {
    supabase: {
      from,
      rpc: (...args) => rpcMock(...args),
      channel: () => ch,
      removeChannel: () => {},
    },
  };
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: tMock, i18n: { language: 'es' } }),
}));

vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: toastMock }) }));

import Phase10QrAndTokens from '@/components/admin/phase10/Phase10QrAndTokens.jsx';

afterEach(() => cleanup());

describe('PRELAUNCH-HOTFIX — Phase10QrAndTokens con builder thenable SIN .catch', () => {
  it('carga campañas y tokens sin lanzar error y sin imprimir {{app}}', async () => {
    const { container } = render(<Phase10QrAndTokens />);

    // el mock devuelve un thenable sin .catch (como supabase-js v2)
    await waitFor(() => expect(rpcMock).toHaveBeenCalledWith('admin_get_qr_analytics'));
    const ret = rpcMock.mock.results[0].value;
    expect(typeof ret.then).toBe('function');
    expect(typeof ret.catch).toBe('undefined');

    // campañas y tokens cargados a pesar del thenable sin .catch
    await waitFor(() => expect(screen.getByText('start')).toBeTruthy());
    expect(screen.getByText('a7X1K')).toBeTruthy();

    // URLs públicas siempre https://www.reforest.al/...
    expect(container.textContent).toContain('https://www.reforest.al/start');
    expect(container.textContent).toContain('https://www.reforest.al/a7X1K');

    // el aviso interpolado nunca imprime el placeholder literal
    expect(container.textContent).not.toContain('{{app}}');
    expect(container.textContent).toContain('https://www.reforest.al/[slug]');

    // sin toast destructivo: la carga de campañas/tokens no se rompió
    expect(toastMock.mock.calls.filter((c) => c?.[0]?.variant === 'destructive')).toEqual([]);
  });
});
