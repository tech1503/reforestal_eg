/**
 * SYNC-3 — Insignias cosméticas del socio (vitrina «Mis Insignias»).
 * Lee las compras de la Tienda Digital en p_ledger_events
 * (DIGITAL_SHOP_PURCHASE + legacy SPEND DIGITAL_SHOP:badge*) cruzadas con
 * digital_shop_catalog (kind = 'COSMETIC' o metadata.effect = 'cosmetic_badge'
 * o sku badge*).
 */
import { supabase } from '@/lib/customSupabaseClient';

export const fetchUserCosmeticBadges = async (userId, lang = 'es') => {
  if (!userId) return [];
  const [evRes, catRes] = await Promise.all([
    supabase
      .from('p_ledger_events')
      .select('id,event_type,delta_micro_p,created_at,metadata')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(100),
    supabase
      .from('digital_shop_catalog')
      .select('id,sku,kind,title_es,title_de,description_es,description_de,effect_json'),
  ]);
  const catBySku = {};
  (catRes.data || []).forEach((c) => { if (c?.sku) catBySku[c.sku] = c; });
  const seen = new Set();
  const out = [];
  for (const ev of evRes.data || []) {
    const md = ev.metadata || {};
    const isShop = ev.event_type === 'DIGITAL_SHOP_PURCHASE'
      || (ev.event_type === 'SPEND' && String(md.context || '').startsWith('DIGITAL_SHOP:'));
    if (!isShop) continue;
    const sku = md.sku || String(md.context || '').replace('DIGITAL_SHOP:', '') || '';
    const c = catBySku[sku];
    const isCosmetic = c?.kind === 'COSMETIC'
      || md.effect === 'cosmetic_badge'
      || /^badge/i.test(sku)
      || Boolean(md.badge);
    if (!isCosmetic) continue;
    const key = sku || md.badge || ev.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const title = md.item_title
      || (c ? (lang === 'de' ? (c.title_de || c.title_es) : (c.title_es || c.title_de)) : null)
      || sku || '—';
    const description = c ? (lang === 'de' ? (c.description_de || c.description_es) : (c.description_es || c.description_de)) : null;
    out.push({ id: ev.id, sku, badge: md.badge || c?.effect_json?.badge || '', title, description, date: ev.created_at });
  }
  return out;
};
