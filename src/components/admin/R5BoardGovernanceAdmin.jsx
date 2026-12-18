import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { useTranslation } from 'react-i18next';
import { useToast } from '@/components/ui/use-toast';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import AdminPanelHint from '@/components/admin/AdminPanelHint';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { formatMicroP, formatMicroPExact } from '@/utils/formatPoints';
import {
  BookOpenCheck, Archive, Calculator, ClipboardList, Download, FileJson, ShieldCheck, Loader2, RefreshCw,
} from 'lucide-react';

/**
 * FASE R5-B — Panel del Consejo (solo admin) conectado a los RPCs de
 * 20261201050000_r5_gobd_register_board_workflows.sql:
 *  · get_official_member_register(p_status)         → Libro Oficial de Socios + CSV
 *  · get_gobd_documents_archive(p_doc_type, p_user_id, p_limit) + verify_gobd_document_hash(p_doc_id)
 *  · get_accounting_export_snapshot(p_from, p_to)   → exportación contable JSON/CSV
 *  · admin_transfer_share_credit / admin_register_member_termination /
 *    admin_settle_member_termination / admin_publish_fgo_notice (trámites manuales)
 * Cada control lleva su guía de impacto (AdminPanelHint / texto explicativo).
 */

const STATUSES = ['ALL', 'PROSPECT', 'ACTIVE_MEMBER', 'NOTICE_GIVEN', 'TERMINATED'];

const downloadBlob = (content, filename, mime) => {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
};

const toCsv = (rows) => {
  if (!rows?.length) return '';
  const header = Object.keys(rows[0]);
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return ['﻿' + header.join(';'), ...rows.map((r) => header.map((h) => esc(r[h])).join(';'))].join('\n');
};

const fmtEur = (v) => `${Number(v || 0).toFixed(2)} €`;

const R5BoardGovernanceAdmin = () => {
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const { isEarlyAccess } = useSystemConfig();
  const locale = i18n.language;
  const [tab, setTab] = useState('register');

  // ---- 1) Libro Oficial de Socios ----
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [register, setRegister] = useState(null);
  const [registerLoading, setRegisterLoading] = useState(false);

  const loadRegister = useCallback(async () => {
    setRegisterLoading(true);
    try {
      const { data, error } = await supabase.rpc('get_official_member_register', {
        p_status: statusFilter === 'ALL' ? null : statusFilter,
      });
      if (error) throw error;
      setRegister(data);
    } catch (e) {
      toast({ variant: 'destructive', title: t('admin.r5.common.error', 'Error'), description: e.message });
    } finally {
      setRegisterLoading(false);
    }
  }, [statusFilter, toast, t]);

  useEffect(() => { if (tab === 'register') loadRegister(); }, [tab, loadRegister]);

  const exportRegisterCsv = () => {
    const rows = (register?.members || []).map((m) => ({
      coop_member_number: m.coop_member_number, nickname: m.nickname, referral_code: m.referral_code,
      coop_membership_status: m.coop_membership_status, coop_admitted_at: m.coop_admitted_at,
      coop_notice_date: m.coop_notice_date, coop_termination_effective_date: m.coop_termination_effective_date,
      gezeichnete_anteile: m.gezeichnete_anteile, eingezahltes_geschaeftsguthaben_eur: m.eingezahltes_geschaeftsguthaben_eur,
      rechnerisch_voll_eingezahlte_anteile: m.rechnerisch_voll_eingezahlte_anteile,
      foerder_bezugskontingent_eur: m.foerder_bezugskontingent_eur,
      tranche_status: m.tranche_status, tranche_unpaid_installments: m.tranche_unpaid_installments,
    }));
    downloadBlob(toCsv(rows), `libro_socios_${statusFilter}_${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv;charset=utf-8');
  };

  // ---- 2) Archivo inmutable + SHA-256 ----
  const [docs, setDocs] = useState(null);
  const [docsLoading, setDocsLoading] = useState(false);
  const [verifyResult, setVerifyResult] = useState({});
  const [verifyingId, setVerifyingId] = useState(null);

  const loadDocs = useCallback(async () => {
    setDocsLoading(true);
    try {
      const { data, error } = await supabase.rpc('get_gobd_documents_archive', {
        p_doc_type: null, p_user_id: null, p_limit: 200,
      });
      if (error) throw error;
      setDocs(data);
    } catch (e) {
      toast({ variant: 'destructive', title: t('admin.r5.common.error', 'Error'), description: e.message });
    } finally {
      setDocsLoading(false);
    }
  }, [toast, t]);

  useEffect(() => { if (tab === 'gobd') loadDocs(); }, [tab, loadDocs]);

  const verifyDoc = async (docId) => {
    setVerifyingId(docId);
    try {
      const { data, error } = await supabase.rpc('verify_gobd_document_hash', { p_doc_id: docId });
      if (error) throw error;
      setVerifyResult((prev) => ({ ...prev, [docId]: data }));
      toast({
        title: data?.integrity_ok ? t('admin.r5.gobd.integrity_ok', 'Integridad verificada (SHA-256)') : t('admin.r5.gobd.integrity_fail', '¡Alteración detectada!'),
        description: data?.recomputed_sha256,
        variant: data?.integrity_ok ? 'default' : 'destructive',
      });
    } catch (e) {
      toast({ variant: 'destructive', title: t('admin.r5.common.error', 'Error'), description: e.message });
    } finally {
      setVerifyingId(null);
    }
  };

  // ---- 3) Exportación contable ----
  const [snapshot, setSnapshot] = useState(null);
  const [snapshotLoading, setSnapshotLoading] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const loadSnapshot = useCallback(async () => {
    setSnapshotLoading(true);
    try {
      const { data, error } = await supabase.rpc('get_accounting_export_snapshot', {
        p_from: from ? new Date(from).toISOString() : null,
        p_to: to ? new Date(to).toISOString() : null,
      });
      if (error) throw error;
      setSnapshot(data);
    } catch (e) {
      toast({ variant: 'destructive', title: t('admin.r5.common.error', 'Error'), description: e.message });
    } finally {
      setSnapshotLoading(false);
    }
  }, [from, to, toast, t]);

  useEffect(() => { if (tab === 'accounting') loadSnapshot(); }, [tab, loadSnapshot]);

  // ---- 4) Trámites manuales del Consejo ----
  const [busy, setBusy] = useState(null);
  const [wf, setWf] = useState({
    trFrom: '', trTo: '', trShares: '', trNote: '',
    ntUser: '', ntNotice: '', ntEffective: '', ntNote: '',
    stUser: '', stNote: '',
    fgoTitle: '', fgoSummary: '', fgoEffective: '',
  });
  const set = (k) => (e) => setWf((p) => ({ ...p, [k]: e?.target ? e.target.value : e }));

  const runWf = async (key, rpcName, params, okKey) => {
    setBusy(key);
    try {
      const { data, error } = await supabase.rpc(rpcName, params);
      if (error) throw error;
      toast({ title: t(okKey, 'Trámite registrado'), description: JSON.stringify(data).slice(0, 300) });
      if (tab === 'gobd') loadDocs();
      if (tab === 'register') loadRegister();
    } catch (e) {
      toast({ variant: 'destructive', title: t('admin.r5.common.error', 'Error'), description: e.message });
    } finally {
      setBusy(null);
    }
  };

  const provEntries = snapshot?.provisiones_249hgb ? Object.entries(snapshot.provisiones_249hgb) : [];

  return (
    <div className="space-y-4">
      <AdminPanelHint text={t('admin.r5.hint', 'Panel del Consejo sobre los registros oficiales R5: cada trámite queda firmado en el archivo inmutable (SHA-256) y auditado. Solo el Consejo puede ejecutar estos flujos.')} />
      <Tabs value={tab} onValueChange={setTab} className="space-y-4">
        <TabsList className="grid w-full grid-cols-2 lg:grid-cols-4 bg-muted/50 border border-border p-1 rounded-xl gap-1 h-auto">
          {[
            { id: 'register', icon: BookOpenCheck, label: t('admin.r5.tabs.register', 'Libro de Socios') },
            { id: 'gobd', icon: Archive, label: t('admin.r5.tabs.gobd', 'Archivo inmutable') },
            { id: 'accounting', icon: Calculator, label: t('admin.r5.tabs.accounting', 'Contabilidad') },
            { id: 'workflows', icon: ClipboardList, label: t('admin.r5.tabs.workflows', 'Trámites del Consejo') },
          ].map((x) => (
            <TabsTrigger key={x.id} value={x.id} className="py-2 rounded-lg data-[state=active]:bg-gradient-gold data-[state=active]:text-[#063127] data-[state=active]:font-bold text-muted-foreground">
              <x.icon className="w-4 h-4 mr-2" />{x.label}
            </TabsTrigger>
          ))}
        </TabsList>

        {/* 1) LIBRO OFICIAL DE SOCIOS */}
        <TabsContent value="register" className="m-0 space-y-4">
          <Card className="border-border bg-card">
            <CardHeader className="flex flex-row items-center justify-between gap-3 flex-wrap">
              <div>
                <CardTitle className="text-base">{t('admin.r5.register.title', 'Libro Oficial de Socios')}</CardTitle>
                <CardDescription>{t('admin.r5.register.subtitle', 'Registro oficial de socios con participaciones, capital pagado y tramos abiertos. Exportable a CSV para auditoría.')}</CardDescription>
              </div>
              <div className="flex gap-2 flex-wrap">
                {STATUSES.map((s) => (
                  <Button key={s} size="sm" variant={statusFilter === s ? 'default' : 'outline'}
                    className={statusFilter === s ? 'bg-gradient-gold text-[#063127] font-bold' : ''}
                    onClick={() => setStatusFilter(s)}>
                    {s === 'ALL' ? t('admin.r5.register.filter_all', 'Todos') : s}
                  </Button>
                ))}
                <Button size="sm" variant="outline" onClick={loadRegister}><RefreshCw className="w-3.5 h-3.5 mr-1.5" />{t('admin.r5.common.refresh', 'Actualizar')}</Button>
                <Button size="sm" onClick={exportRegisterCsv} disabled={!register?.members?.length} className="bg-gradient-gold text-[#063127] font-bold">
                  <Download className="w-3.5 h-3.5 mr-1.5" />{t('admin.r5.register.export_csv', 'Exportar CSV')}
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {registerLoading ? <div className="flex justify-center p-6"><Loader2 className="animate-spin text-gold" /></div> : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('admin.r5.register.col_member', 'Nº socio')}</TableHead>
                      <TableHead>{t('admin.r5.register.col_nick', 'Apodo')}</TableHead>
                      <TableHead>{t('admin.r5.register.col_status', 'Estado')}</TableHead>
                      <TableHead className="text-right">{t('admin.r5.register.col_shares', 'Participaciones')}</TableHead>
                      <TableHead className="text-right">{t('admin.r5.register.col_paid', 'Capital pagado')}</TableHead>
                      <TableHead className="text-right">{t('admin.r5.register.col_contingent', 'Contingente')}</TableHead>
                      <TableHead>{t('admin.r5.register.col_tranche', 'Tramo')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(register?.members || []).length === 0 && (
                      <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">{t('admin.r5.common.empty', 'Sin registros')}</TableCell></TableRow>
                    )}
                    {(register?.members || []).map((m) => (
                      <TableRow key={m.user_id}>
                        <TableCell className="font-mono text-xs">{m.coop_member_number || '—'}</TableCell>
                        <TableCell className="text-xs font-semibold">{m.nickname}</TableCell>
                        <TableCell><Badge variant="outline">{m.coop_membership_status}</Badge></TableCell>
                        <TableCell className="text-right tabular-nums">{m.gezeichnete_anteile}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmtEur(m.eingezahltes_geschaeftsguthaben_eur)}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmtEur(m.foerder_bezugskontingent_eur)}</TableCell>
                        <TableCell className="text-xs">{m.tranche_status ? `${m.tranche_status} (${m.tranche_unpaid_installments} impagas)` : '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* 2) ARCHIVO INMUTABLE + SHA-256 */}
        <TabsContent value="gobd" className="m-0 space-y-4">
          <Card className="border-border bg-card">
            <CardHeader className="flex flex-row items-center justify-between gap-3 flex-wrap">
              <div>
                <CardTitle className="text-base">{t('admin.r5.gobd.title', 'Archivo inmutable de documentos')}</CardTitle>
                <CardDescription>{t('admin.r5.gobd.subtitle', 'Actas y comprobantes firmados. Cada documento puede verificarse en vivo recalculando su SHA-256 y descargarse como JSON.')}</CardDescription>
              </div>
              <Button size="sm" variant="outline" onClick={loadDocs}><RefreshCw className="w-3.5 h-3.5 mr-1.5" />{t('admin.r5.common.refresh', 'Actualizar')}</Button>
            </CardHeader>
            <CardContent>
              {docsLoading ? <div className="flex justify-center p-6"><Loader2 className="animate-spin text-gold" /></div> : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('admin.r5.gobd.col_type', 'Tipo')}</TableHead>
                      <TableHead>{t('admin.r5.gobd.col_user', 'Usuario')}</TableHead>
                      <TableHead>{t('admin.r5.gobd.col_hash', 'SHA-256')}</TableHead>
                      <TableHead>{t('admin.r5.gobd.col_state', 'Estado')}</TableHead>
                      <TableHead>{t('admin.r5.gobd.col_created', 'Creado')}</TableHead>
                      <TableHead className="text-right">{t('admin.r5.gobd.col_actions', 'Acciones')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(docs?.documents || []).length === 0 && (
                      <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">{t('admin.r5.common.empty', 'Sin documentos')}</TableCell></TableRow>
                    )}
                    {(docs?.documents || []).map((d) => {
                      const v = verifyResult[d.id];
                      return (
                        <TableRow key={d.id}>
                          <TableCell className="text-xs font-semibold">{d.doc_type}</TableCell>
                          <TableCell className="font-mono text-xs">{String(d.user_id || '').slice(0, 8)}…</TableCell>
                          <TableCell className="font-mono text-[10px]" title={d.sha256_hash}>{String(d.sha256_hash).slice(0, 16)}…</TableCell>
                          <TableCell>
                            {v ? (
                              <Badge className={v.integrity_ok ? 'bg-emerald-500/15 text-emerald-600 border-emerald-500/30' : 'bg-red-500/15 text-red-600 border-red-500/30'}>
                                <ShieldCheck className="w-3 h-3 mr-1" />{v.integrity_ok ? t('admin.r5.gobd.integrity_ok', 'OK') : t('admin.r5.gobd.integrity_fail', 'ALTERADO')}
                              </Badge>
                            ) : (
                              <Badge variant="outline">{d.hash_verified ? 'OK' : '?'}</Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">{new Date(d.created_at).toLocaleString()}</TableCell>
                          <TableCell className="text-right">
                            <div className="flex justify-end gap-1.5">
                              <Button size="sm" variant="outline" disabled={verifyingId === d.id}
                                onClick={() => verifyDoc(d.id)}>
                                {verifyingId === d.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5 mr-1" />}
                                {t('admin.r5.gobd.verify', 'Verificar SHA-256')}
                              </Button>
                              <Button size="sm" variant="outline"
                                onClick={() => downloadBlob(JSON.stringify(d.payload_json, null, 2), `doc_${d.id}.json`, 'application/json')}>
                                <FileJson className="w-3.5 h-3.5 mr-1" />{t('admin.r5.gobd.download_json', 'JSON')}
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* 3) EXPORTACIÓN CONTABLE */}
        <TabsContent value="accounting" className="m-0 space-y-4">
          <Card className="border-border bg-card">
            <CardHeader className="flex flex-row items-center justify-between gap-3 flex-wrap">
              <div>
                <CardTitle className="text-base">{t('admin.r5.accounting.title', 'Exportación contable (fotografía de provisiones)')}</CardTitle>
                <CardDescription>{t('admin.r5.accounting.subtitle', 'Fondos propios (participaciones sin IVA), créditos abiertos por tramos, provisiones por estado de puntos, saldo de bienvenida y resumen anual.')}</CardDescription>
              </div>
              <div className="flex gap-2 flex-wrap items-center">
                <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" aria-label="from" />
                <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" aria-label="to" />
                <Button size="sm" variant="outline" onClick={loadSnapshot} disabled={snapshotLoading}>
                  {snapshotLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5 mr-1.5" />}
                  {t('admin.r5.common.refresh', 'Actualizar')}
                </Button>
                <Button size="sm" className="bg-gradient-gold text-[#063127] font-bold" disabled={!snapshot}
                  onClick={() => downloadBlob(JSON.stringify(snapshot, null, 2), `contabilidad_${new Date().toISOString().slice(0, 10)}.json`, 'application/json')}>
                  <FileJson className="w-3.5 h-3.5 mr-1.5" />{t('admin.r5.accounting.download_json', 'Paquete JSON')}
                </Button>
                <Button size="sm" variant="outline" disabled={!snapshot?.resumen_fiscal_anual_256_eur?.members?.length}
                  onClick={() => downloadBlob(toCsv(snapshot.resumen_fiscal_anual_256_eur.members), `resumen_fiscal_${snapshot?.resumen_fiscal_anual_256_eur?.year || 'year'}.csv`, 'text/csv;charset=utf-8')}>
                  <Download className="w-3.5 h-3.5 mr-1.5" />{t('admin.r5.accounting.download_csv', 'CSV resumen anual')}
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {snapshotLoading && !snapshot ? <div className="flex justify-center p-6"><Loader2 className="animate-spin text-gold" /></div> : snapshot && (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
                    <div className="rounded-xl border border-border p-3">
                      <p className="text-xs uppercase tracking-wide text-muted-foreground font-bold">{t('admin.r5.accounting.fondos', 'Fondos propios (0 % IVA)')}</p>
                      <p className="mt-1">Nominal: <strong>{fmtEur(snapshot.fondos_propios?.geschaeftsguthaben_nominal_eur)}</strong></p>
                      <p>Kapitalrücklage/Agio: <strong>{fmtEur(snapshot.fondos_propios?.kapitalruecklage_agio_eur_39a)}</strong></p>
                      <p className="text-gold font-bold">Total: {fmtEur(snapshot.fondos_propios?.total_fondos_propios_eur)} · IVA {snapshot.vat_pct} %</p>
                    </div>
                    <div className="rounded-xl border border-border p-3">
                      <p className="text-xs uppercase tracking-wide text-muted-foreground font-bold">{t('admin.r5.accounting.creditos', 'Créditos por tramos abiertos')}</p>
                      <p className="mt-1">Nominal pendiente: <strong>{fmtEur(snapshot.creditos_tramos_abiertos?.nominal_pendiente_eur)}</strong></p>
                      <p>Agio pendiente: <strong>{fmtEur(snapshot.creditos_tramos_abiertos?.agio_pendiente_eur)}</strong></p>
                      <p className="text-gold font-bold">Total crédito: {fmtEur(snapshot.creditos_tramos_abiertos?.total_credito_eur)}</p>
                    </div>
                    <div className="rounded-xl border border-border p-3">
                      <p className="text-xs uppercase tracking-wide text-muted-foreground font-bold">{t('admin.r5.accounting.movimientos', 'Movimientos del período')}</p>
                      <p className="mt-1 tabular-nums text-xs">
                        nominal {fmtEur(snapshot.movimientos_periodo?.nominal_eur)} · agio {fmtEur(snapshot.movimientos_periodo?.agio_kap_ruecklage_eur)} · provisión {fmtEur(snapshot.movimientos_periodo?.provision_249hgb_eur)} · IVA {fmtEur(snapshot.movimientos_periodo?.vat_eur)}
                      </p>
                    </div>
                  </div>
                  <div className="rounded-xl border border-border p-3">
                    <p className="text-xs uppercase tracking-wide text-muted-foreground font-bold mb-2 flex items-center gap-2">
                      {t('admin.r5.accounting.provisiones', 'Provisiones por estado de puntos')}
                      {/* ADMIN-SYNC 4 — columnas € atenuadas durante Early Access */}
                      {isEarlyAccess && (
                        <Badge variant="outline" className="text-[10px] text-muted-foreground normal-case tracking-normal">
                          {t('admin.common.eur_locked', 'Bloqueado en Early Access')}
                        </Badge>
                      )}
                    </p>
                    <Table>
                      <TableHeader><TableRow>
                        <TableHead>Estado</TableHead>
                        <TableHead className="text-right">{t('admin.r5.accounting.col_puntos', 'Puntos (P)')}</TableHead>
                        {/* ADMIN-SYNC 4 — EUR eq. y Provisión solo en producción */}
                        {!isEarlyAccess && <TableHead className="text-right">EUR eq.</TableHead>}
                        {!isEarlyAccess && <TableHead className="text-right">Provisión</TableHead>}
                      </TableRow></TableHeader>
                      <TableBody>
                        {provEntries.map(([k, v]) => {
                          const micro = Number(v?.micro_p ?? v?.micro_p_total ?? 0);
                          // ADMIN-SYNC 1 — etiqueta legible para la caja interna comunitaria
                          const isPool = k === 'community_pool_ledger';
                          return (
                          <TableRow key={k}>
                            <TableCell className="text-xs font-semibold">
                              {isPool ? t('admin.r5.accounting.state_pool', 'Caja interna comunitaria') : k}
                              {isPool && <span className="block text-[10px] font-mono font-normal text-muted-foreground">{k}</span>}
                            </TableCell>
                            <TableCell className="text-right tabular-nums text-xs">
                              <div className="font-bold">{formatMicroP(micro, locale)}</div>
                              <div className="text-[10px] text-muted-foreground">{formatMicroPExact(micro, locale)}</div>
                            </TableCell>
                            {!isEarlyAccess && <TableCell className="text-right tabular-nums text-xs">{fmtEur(v?.eur_equivalent ?? v?.pasivo_eur_267bgb)}</TableCell>}
                            {!isEarlyAccess && <TableCell className="text-right tabular-nums text-xs font-bold">{fmtEur(v?.provision_eur)}</TableCell>}
                          </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t('admin.r5.accounting.resumen', 'Resumen anual {{year}}: límite {{limit}} € por socio; socios con disposicion en el año: {{count}}.', {
                      year: snapshot.resumen_fiscal_anual_256_eur?.year,
                      limit: snapshot.resumen_fiscal_anual_256_eur?.limit_eur,
                      count: snapshot.resumen_fiscal_anual_256_eur?.members?.length || 0,
                    })}
                  </p>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* 4) TRÁMITES MANUALES DEL CONSEJO */}
        <TabsContent value="workflows" className="m-0 grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="border-border bg-card">
            <CardHeader>
              <CardTitle className="text-base">{t('admin.r5.wf.transfer.title', 'Traspaso privado de participaciones')}</CardTitle>
              <CardDescription>{t('admin.r5.wf.transfer.hint', 'Impacto: registra en el libro y en el archivo inmutable una cesión privada entre dos socios activos. No existe mercado secundario: la plataforma no fija ni sugiere ningún precio. Las cuotas pendientes del cedente permanecen intactas.')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <Input placeholder={t('admin.r5.wf.from', 'UUID cedente')} value={wf.trFrom} onChange={set('trFrom')} />
              <Input placeholder={t('admin.r5.wf.to', 'UUID cesionario')} value={wf.trTo} onChange={set('trTo')} />
              <Input type="number" min="1" placeholder={t('admin.r5.wf.shares', 'Nº de participaciones')} value={wf.trShares} onChange={set('trShares')} />
              <Input placeholder={t('admin.r5.wf.note', 'Nota interna')} value={wf.trNote} onChange={set('trNote')} />
              <Button className="w-full bg-gradient-gold text-[#063127] font-bold" disabled={busy === 'transfer'}
                onClick={() => runWf('transfer', 'admin_transfer_share_credit', {
                  p_from_user_id: wf.trFrom.trim(), p_to_user_id: wf.trTo.trim(),
                  p_shares_count: Number(wf.trShares), p_note: wf.trNote,
                }, 'admin.r5.wf.ok')}>
                {busy === 'transfer' && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                {t('admin.r5.wf.transfer.submit', 'Registrar traspaso privado')}
              </Button>
            </CardContent>
          </Card>

          <Card className="border-border bg-card">
            <CardHeader>
              <CardTitle className="text-base">{t('admin.r5.wf.notice.title', 'Registro de baja (aviso)')}</CardTitle>
              <CardDescription>{t('admin.r5.wf.notice.hint', 'Impacto: marca al socio como NOTICE_GIVEN con fecha de aviso y de vencimiento. Si tiene tramos impagos, el vencimiento debe caer al cierre del ejercicio (mínimo 1 año).')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <Input placeholder={t('admin.r5.wf.user', 'UUID socio')} value={wf.ntUser} onChange={set('ntUser')} />
              <div className="grid grid-cols-2 gap-2">
                <Input type="date" value={wf.ntNotice} onChange={set('ntNotice')} aria-label="notice_date" />
                <Input type="date" value={wf.ntEffective} onChange={set('ntEffective')} aria-label="effective_date" />
              </div>
              <Input placeholder={t('admin.r5.wf.note', 'Nota interna')} value={wf.ntNote} onChange={set('ntNote')} />
              <Button className="w-full bg-gradient-gold text-[#063127] font-bold" disabled={busy === 'notice'}
                onClick={() => runWf('notice', 'admin_register_member_termination', {
                  p_user_id: wf.ntUser.trim(), p_notice_date: wf.ntNotice, p_effective_date: wf.ntEffective, p_note: wf.ntNote,
                }, 'admin.r5.wf.ok')}>
                {busy === 'notice' && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                {t('admin.r5.wf.notice.submit', 'Registrar aviso de baja')}
              </Button>
            </CardContent>
          </Card>

          <Card className="border-border bg-card">
            <CardHeader>
              <CardTitle className="text-base">{t('admin.r5.wf.settle.title', 'Liquidación de baja')}</CardTitle>
              <CardDescription>{t('admin.r5.wf.settle.hint', 'Impacto: liquida las participaciones del socio y lo marca TERMINATED. Candado de retención mínima: la liquidación se bloquea si el capital pagado restante cae bajo el 80 % del máximo histórico.')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <Input placeholder={t('admin.r5.wf.user', 'UUID socio')} value={wf.stUser} onChange={set('stUser')} />
              <Input placeholder={t('admin.r5.wf.note', 'Nota interna')} value={wf.stNote} onChange={set('stNote')} />
              <Button className="w-full bg-gradient-gold text-[#063127] font-bold" disabled={busy === 'settle'}
                onClick={() => runWf('settle', 'admin_settle_member_termination', {
                  p_user_id: wf.stUser.trim(), p_note: wf.stNote,
                }, 'admin.r5.wf.ok')}>
                {busy === 'settle' && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                {t('admin.r5.wf.settle.submit', 'Liquidar baja')}
              </Button>
            </CardContent>
          </Card>

          <Card className="border-border bg-card">
            <CardHeader>
              <CardTitle className="text-base">{t('admin.r5.wf.fgo.title', 'Aviso de cambio normativo (FGO)')}</CardTitle>
              <CardDescription>{t('admin.r5.wf.fgo.hint', 'Impacto: publica un aviso con preaviso mínimo de 28 días antes de su entrada en vigor. Queda firmado en el archivo inmutable y en la auditoría.')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <Input placeholder={t('admin.r5.wf.fgo_title', 'Título del aviso')} value={wf.fgoTitle} onChange={set('fgoTitle')} />
              <Input placeholder={t('admin.r5.wf.fgo_summary', 'Resumen')} value={wf.fgoSummary} onChange={set('fgoSummary')} />
              <Input type="datetime-local" value={wf.fgoEffective} onChange={set('fgoEffective')} aria-label="effective_at" />
              <Button className="w-full bg-gradient-gold text-[#063127] font-bold" disabled={busy === 'fgo'}
                onClick={() => runWf('fgo', 'admin_publish_fgo_notice', {
                  p_title: wf.fgoTitle, p_summary: wf.fgoSummary,
                  p_effective_at: wf.fgoEffective ? new Date(wf.fgoEffective).toISOString() : null,
                  p_rule_updates: {},
                }, 'admin.r5.wf.ok')}>
                {busy === 'fgo' && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                {t('admin.r5.wf.fgo.submit', 'Publicar aviso (28 días)')}
              </Button>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
};

export default R5BoardGovernanceAdmin;
