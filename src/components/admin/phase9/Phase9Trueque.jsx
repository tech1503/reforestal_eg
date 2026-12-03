import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import { ShoppingBag, Loader2, RefreshCw, Plus, Pencil, ImageOff } from 'lucide-react';
import AdminPanelHint from '@/components/admin/AdminPanelHint';

const EMPTY_FORM = {
  id: null, name: '', description: '', category: 'amazonas', kind: 'AMAZON',
  price_points: 100, eur_fee: 0, requires_verified: false, wax_seal: false,
  ld_bills_per_unit: 1, image_url: '', stock: -1, is_active: true, impact_description: '',
  bonus_pct: '', // C7 — vacío = hereda el bono global (fgo_product_bonus_pct)
};

const KINDS = ['AMAZON', 'LD_PHYSICAL', 'LD_WAX', 'PHYSICAL'];
const CATS = ['amazonas', 'merch', 'land_dollar', 'seguridad'];

/**
 * FASE 9 — Catálogo del Mercado Comunitario (Trueque) con imágenes.
 * Crea/edita/activa productos vía RPCs admin_upsert_trueque_product /
 * admin_toggle_trueque_product (SECURITY DEFINER + require_admin).
 */
const Phase9Trueque = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [editing, setEditing] = useState(false);
  // C7 — bono cooperativo global (fgo_product_bonus_pct en system_rules_config)
  const [globalBonus, setGlobalBonus] = useState('');
  const [savingBonus, setSavingBonus] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('exchange_products')
        .select('id, name, description, category, kind, price_points, eur_fee, requires_verified, wax_seal, ld_bills_per_unit, image_url, stock, is_active, bonus_pct')
        .order('price_points', { ascending: true })
        .limit(200);
      if (error) throw error;
      setProducts(data || []);
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setLoading(false);
    }
  }, [toast, t]);

  const fetchGlobalBonus = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('system_rules_config')
        .select('rule_key, numeric_value')
        .eq('rule_key', 'fgo_product_bonus_pct')
        .maybeSingle();
      if (error) throw error;
      setGlobalBonus(data?.numeric_value != null ? String(data.numeric_value) : '');
    } catch { /* regla aún no sembrada */ }
  }, []);

  useEffect(() => {
    fetchData();
    fetchGlobalBonus();
    // C4 — sincronización inmediata con la sección Trueque del socio
    const ch = supabase.channel('c4_admin_exchange_products')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'exchange_products' }, fetchData)
      // C7 — el bono global y por producto se propagan en vivo al Trueque del socio
      .on('postgres_changes', { event: '*', schema: 'public', table: 'system_rules_config' }, fetchGlobalBonus)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [fetchData, fetchGlobalBonus]);

  // C7 — guardar el bono cooperativo global (editable vía admin_update_system_rule)
  const saveGlobalBonus = async () => {
    const raw = String(globalBonus).trim().replace(',', '.');
    const val = raw === '' ? null : Number(raw);
    if (val !== null && (!Number.isFinite(val) || val < 0 || val > 50)) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: '0–50 %' });
      return;
    }
    setSavingBonus(true);
    try {
      const { error } = await supabase.rpc('admin_update_system_rule', {
        p_key: 'fgo_product_bonus_pct', p_numeric: val, p_json: null,
      });
      if (error) throw error;
      toast({ title: t('phase9.common.saved', 'Guardado'), description: 'fgo_product_bonus_pct' });
      await fetchGlobalBonus();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setSavingBonus(false);
    }
  };

  const openCreate = () => { setForm(EMPTY_FORM); setEditing(true); };
  const openEdit = (p) => {
    setForm({
      id: p.id, name: p.name || '', description: p.description || '', category: p.category || 'amazonas',
      kind: p.kind || 'AMAZON', price_points: p.price_points ?? 0, eur_fee: p.eur_fee ?? 0,
      requires_verified: !!p.requires_verified, wax_seal: !!p.wax_seal, ld_bills_per_unit: p.ld_bills_per_unit ?? 1,
      image_url: p.image_url || '', stock: p.stock ?? -1, is_active: !!p.is_active, impact_description: p.impact_description || '',
      bonus_pct: p.bonus_pct != null ? String(p.bonus_pct) : '',
    });
    setEditing(true);
  };

  const save = async () => {
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      const { error } = await supabase.rpc('admin_upsert_trueque_product', {
        p_product_id: form.id,
        p_name: form.name.trim(),
        p_description: form.description || null,
        p_category: form.category,
        p_kind: form.kind,
        p_price_points: Number(form.price_points) || 0,
        p_eur_fee: Number(form.eur_fee) || 0,
        p_requires_verified: !!form.requires_verified,
        p_wax_seal: !!form.wax_seal,
        p_ld_bills_per_unit: Number(form.ld_bills_per_unit) || 1,
        p_image_url: form.image_url?.trim() || null,
        p_stock: Number(form.stock ?? -1),
        p_is_active: !!form.is_active,
        p_impact_description: form.impact_description || null,
      });
      if (error) throw error;
      // C7 — bono por producto (vacío = hereda el global); propagación realtime a TruequeSection
      if (form.id) {
        const raw = String(form.bonus_pct).trim().replace(',', '.');
        const bonusVal = raw === '' ? null : Number(raw);
        if (bonusVal !== null && (!Number.isFinite(bonusVal) || bonusVal < 0 || bonusVal > 50)) {
          throw new Error('BONUS_PCT_INVALID: 0–50 % (vacío = global)');
        }
        const { error: bonusErr } = await supabase.rpc('admin_update_trueque_product_bonus', {
          p_product_id: form.id, p_bonus_pct: bonusVal,
        });
        if (bonusErr) throw bonusErr;
      }
      toast({ title: t('phase9.common.saved', 'Guardado'), description: form.name });
      setEditing(false);
      await fetchData();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (p) => {
    setToggling(p.id);
    try {
      const { error } = await supabase.rpc('admin_toggle_trueque_product', {
        p_product_id: p.id, p_is_active: !p.is_active,
      });
      if (error) throw error;
      toast({ title: t('phase9.common.success', 'OK'), description: `${p.name}: ${!p.is_active ? 'ON' : 'OFF'}` });
      await fetchData();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setToggling(null);
    }
  };

  const inputCls = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-gold focus:outline-none';
  const labelCls = 'block text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-1';

  return (
    <div className="space-y-4">
      <AdminPanelHint text={t('phase10.hints.trueque')} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xl font-bold flex items-center gap-2 text-foreground"><ShoppingBag className="text-gold" />{t('phase9.trueque.title', 'Catálogo del Mercado Comunitario')}</h3>
          <p className="text-xs text-muted-foreground mt-1">{t('phase9.trueque.desc', 'Productos con imagen que aparecen al instante en el Trueque del socio.')}</p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <Badge variant="outline">{products.length} {t('phase9.trueque.list', 'Productos')}</Badge>
          {/* C7 — bono cooperativo global (se lee en vivo en el Trueque del socio) */}
          <div className="flex items-center gap-1.5 rounded-lg border border-border bg-background px-2 py-1">
            <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground" htmlFor="global-bonus-pct">
              {t('phase9.trueque.bonus_global', 'Bono global (%)')}
            </label>
            <input
              id="global-bonus-pct"
              type="number" min="0" max="50" step="0.5"
              className="w-16 rounded-md border border-border bg-background px-1.5 py-0.5 text-xs font-bold tabular-nums text-foreground focus:border-gold focus:outline-none"
              value={globalBonus}
              onChange={(e) => setGlobalBonus(e.target.value)}
              title={t('phase9.trueque.bonus_global_hint', '0–50 %. Se guarda en la regla fgo_product_bonus_pct y se aplica al instante en el Trueque.')}
            />
            <Button variant="outline" size="sm" disabled={savingBonus} onClick={saveGlobalBonus}>
              {savingBonus ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {t('phase9.common.save', 'Guardar')}
            </Button>
          </div>
          <Button variant="outline" size="sm" onClick={fetchData}><RefreshCw className="h-4 w-4 mr-2" />{t('phase9.common.refresh', 'Actualizar')}</Button>
          <Button size="sm" onClick={openCreate} className="bg-gradient-gold text-[#063127] font-bold"><Plus className="h-4 w-4 mr-2" />{t('phase9.trueque.new', 'Nuevo producto')}</Button>
        </div>
      </div>

      {editing && (
        <Card className="border-gold/40 bg-card/90 backdrop-blur-sm shadow-glow">
          <CardHeader>
            <CardTitle className="text-base">{form.id ? t('phase9.common.edit', 'Editar') : t('phase9.common.create', 'Crear')} — exchange_products</CardTitle>
            <CardDescription>{t('phase9.trueque.desc', 'Los cambios se publican al instante.')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>{t('phase9.trueque.name', 'Nombre')}</label>
                <input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div>
                <label className={labelCls}>{t('phase9.trueque.image_url', 'URL de imagen')}</label>
                <input className={inputCls} value={form.image_url} onChange={(e) => setForm({ ...form, image_url: e.target.value })} placeholder="/images/trueque/…" />
                <p className="text-[10px] text-muted-foreground mt-1">{t('phase9.trueque.image_hint', 'Fallback botánico automático si falla.')}</p>
              </div>
              <div className="md:col-span-2">
                <label className={labelCls}>{t('phase9.trueque.desc_f', 'Descripción')}</label>
                <textarea className={inputCls} rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </div>
              <div>
                <label className={labelCls}>{t('phase9.trueque.category', 'Categoría')}</label>
                <select className={inputCls} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                  {CATS.map((c) => <option key={c} value={c}>{t(`phase9.trueque.cats.${c}`, c)}</option>)}
                </select>
              </div>
              <div>
                <label className={labelCls}>{t('phase9.trueque.kind', 'Tipo')}</label>
                <select className={inputCls} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                  {KINDS.map((k) => <option key={k} value={k}>{t(`phase9.trueque.kinds.${k.toLowerCase()}`, k)}</option>)}
                </select>
              </div>
              <div>
                <label className={labelCls}>{t('phase9.trueque.price_points', 'Precio en Puntos')}</label>
                <input type="number" min="0" className={inputCls} value={form.price_points} onChange={(e) => setForm({ ...form, price_points: e.target.value })} />
              </div>
              <div>
                <label className={labelCls}>{t('phase9.trueque.bonus_pct', 'Bono por producto (%)')}</label>
                <input type="number" min="0" max="50" step="0.5" className={inputCls} value={form.bonus_pct} onChange={(e) => setForm({ ...form, bonus_pct: e.target.value })} placeholder={t('phase9.trueque.bonus_pct_hint', 'vacío = bono global')} />
                <p className="text-[10px] text-muted-foreground mt-1">{t('phase9.trueque.bonus_pct_hint', 'Vacío hereda el bono global fgo_product_bonus_pct (0–50 %).')}</p>
              </div>
              <div>
                <label className={labelCls}>{t('phase9.trueque.eur_fee', 'Tasa EUR (envío/impresión)')}</label>
                <input type="number" min="0" step="0.01" className={inputCls} value={form.eur_fee} onChange={(e) => setForm({ ...form, eur_fee: e.target.value })} />
              </div>
              <div>
                <label className={labelCls}>{t('phase9.trueque.ld_bills', 'Land-Dollars físicos por unidad')}</label>
                <input type="number" min="1" className={inputCls} value={form.ld_bills_per_unit} onChange={(e) => setForm({ ...form, ld_bills_per_unit: e.target.value })} />
              </div>
              <div>
                <label className={labelCls}>{t('phase9.trueque.stock', 'Stock (-1 = ilimitado)')}</label>
                <input type="number" className={inputCls} value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} />
              </div>
              <div className="flex flex-wrap items-center gap-4 pt-5">
                <label className="flex items-center gap-2 text-xs font-bold text-foreground">
                  <Switch checked={form.requires_verified} onCheckedChange={(v) => setForm({ ...form, requires_verified: !!v })} />
                  {t('phase9.trueque.requires_verified', 'Requiere verificación legal')}
                </label>
                <label className="flex items-center gap-2 text-xs font-bold text-foreground">
                  <Switch checked={form.wax_seal} onCheckedChange={(v) => setForm({ ...form, wax_seal: !!v })} />
                  {t('phase9.trueque.wax_seal', 'Edición Wachssiegel')}
                </label>
                <label className="flex items-center gap-2 text-xs font-bold text-foreground">
                  <Switch checked={form.is_active} onCheckedChange={(v) => setForm({ ...form, is_active: !!v })} />
                  {t('phase9.trueque.active', 'Activo en vivo')}
                </label>
              </div>
            </div>
            <div className="flex gap-3">
              <Button onClick={save} disabled={saving} className="bg-gradient-gold text-[#063127] font-bold">
                {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}{t('phase9.common.save', 'Guardar')}
              </Button>
              <Button variant="outline" onClick={() => setEditing(false)}>{t('phase9.common.cancel', 'Cancelar')}</Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="border-brand-gold/25 bg-card/80 backdrop-blur-sm">
        <CardContent className="pt-4">
          {loading ? <div className="flex justify-center p-8"><Loader2 className="animate-spin text-gold" /></div> : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('phase9.trueque.image_url', 'Imagen')}</TableHead>
                    <TableHead>{t('phase9.trueque.name', 'Nombre')}</TableHead>
                    <TableHead>{t('phase9.trueque.kind', 'Tipo')}</TableHead>
                    <TableHead>{t('phase9.trueque.price_points', 'Puntos')}</TableHead>
                    <TableHead>{t('phase9.trueque.bonus_pct', 'Bono %')}</TableHead>
                    <TableHead>EUR</TableHead>
                    <TableHead>{t('phase9.trueque.active', 'Activo')}</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {products.length === 0 && <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground">{t('phase9.common.empty', 'Sin entradas')}</TableCell></TableRow>}
                  {products.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell>
                        {p.image_url
                          ? <img src={p.image_url} alt="" className="h-9 w-14 rounded-md object-cover border border-border" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                          : <span className="inline-flex items-center text-muted-foreground"><ImageOff size={14} /></span>}
                      </TableCell>
                      <TableCell className="font-medium text-sm max-w-[220px] truncate">{p.name}</TableCell>
                      <TableCell><Badge variant="outline" className="text-[10px]">{t(`phase9.trueque.kinds.${String(p.kind || 'amazon').toLowerCase()}`, p.kind)}</Badge></TableCell>
                      <TableCell className="text-xs tabular-nums">{p.price_points} P</TableCell>
                      <TableCell className="text-xs tabular-nums">{p.bonus_pct != null ? `${Number(p.bonus_pct)} %` : '—'}</TableCell>
                      <TableCell className="text-xs tabular-nums">{Number(p.eur_fee || 0).toFixed(2)} €</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Switch checked={!!p.is_active} disabled={toggling === p.id} onCheckedChange={() => toggle(p)} />
                          <Badge className={p.is_active ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30' : 'bg-muted text-muted-foreground border border-border'}>
                            {p.is_active ? t('phase9.common.active', 'Activo') : t('phase9.common.inactive', 'Pausado')}
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Button variant="ghost" size="sm" onClick={() => openEdit(p)}><Pencil className="h-4 w-4" /></Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default Phase9Trueque;
