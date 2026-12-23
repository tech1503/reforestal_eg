import React, { useState, useEffect, useCallback } from 'react';
import { Search, Edit, Trash2, Download, RefreshCw, Loader2, Coins, Wallet, Ban, Users, Shield, AlertTriangle, UserX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/use-toast';
import { supabase } from '@/lib/customSupabaseClient';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { investorProfiles } from '@/constants/investorProfiles';
import { useRealtimeProfileUpdate } from '@/hooks/useRealtimeProfileUpdate';
import { useTranslation } from 'react-i18next';
import AdminPanelHint from '@/components/admin/AdminPanelHint';
import { deleteUserCascade } from '@/services/userService';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { formatP } from '@/utils/formatPoints';

const UserManagement = () => {
  const { toast } = useToast();
  const { t, i18n } = useTranslation();
  const { isEarlyAccess } = useSystemConfig();
  const locale = i18n.language;
  useRealtimeProfileUpdate();

  const [users, setUsers] = useState([]);
  const [filteredUsers, setFilteredUsers] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);
  
  const [editingUser, setEditingUser] = useState(null);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [deletingUser, setDeletingUser] = useState(null);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  // EA13 — borrado duro GoBD-safe vía admin_hard_delete_user (modal propio)
  const [hardDeleteUser, setHardDeleteUser] = useState(null);
  const [isHardDeleteOpen, setIsHardDeleteOpen] = useState(false);
  const [hardDeleteReason, setHardDeleteReason] = useState('');
  const [processing, setProcessing] = useState(false);

  const profileIcons = { lena: Users, markus: Shield, david: Users };
  const profileColors = {
    lena: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    markus: 'bg-blue-100 text-blue-800 border-blue-200',
    david: 'bg-orange-100 text-orange-800 border-orange-200',
    none: 'bg-slate-100 text-slate-500 border-slate-200'
  };

  const fetchAllData = useCallback(async () => {
    setLoading(true);
    try {
      const { data: profiles, error: profileError } = await supabase.from('profiles').select('*').order('created_at', { ascending: false });
      if (profileError) throw profileError;

      // C1 — saldo de puntos desde el ledger FGO (p_ledger_events, Micro-P)
      const { data: pEvents } = await supabase.from('p_ledger_events').select('user_id, delta_micro_p, event_type, metadata');
      // SYNC-2 (B5) — saldo real desde p_lots (RLS admin permite SELECT vía
      // p_lots_select_own_or_admin): suma de micro_p_remaining de lotes disponibles.
      let lotsMap = null;
      try {
        const { data: lotRows, error: lotsErr } = await supabase.from('p_lots').select('user_id, state, micro_p_remaining');
        if (!lotsErr && Array.isArray(lotRows)) {
          lotsMap = lotRows.reduce((acc, l) => {
            const rem = Number(l.micro_p_remaining || 0);
            if (rem > 0) acc[l.user_id] = (acc[l.user_id] || 0) + rem;
            return acc;
          }, {});
        }
      } catch { lotsMap = null; }
      // Fallback si p_lots estuviera restringido: ledger neto sin pares duplicados
      // (SPEND DIGITAL_SHOP:* cuyo DIGITAL_SHOP_PURCHASE ya descuenta) ni eventos internos
      const shopPurchaseRefs = {};
      for (const e of (pEvents || [])) {
        if (e.event_type === 'DIGITAL_SHOP_PURCHASE' && e.metadata?.ref_id) {
          (shopPurchaseRefs[e.user_id] = shopPurchaseRefs[e.user_id] || new Set()).add(String(e.metadata.ref_id));
        }
      }
      const pBalanceMap = (pEvents || []).reduce((acc, e) => {
        const ctx = String(e.metadata?.context || '');
        if (e.event_type === 'SPEND' && ctx.startsWith('DIGITAL_SHOP:') && e.metadata?.ref_id
            && shopPurchaseRefs[e.user_id]?.has(String(e.metadata.ref_id))) {
          return acc; // asiento duplicado: ya lo descuenta el DIGITAL_SHOP_PURCHASE
        }
        acc[e.user_id] = (acc[e.user_id] || 0) + Number(e.delta_micro_p || 0);
        return acc;
      }, {});

      let landDollars = [];
      try { const { data: ld } = await supabase.from('land_dollar_tokens').select('*'); landDollars = ld || []; } catch (e) {}

      // SYNC-2 (B6) — badge Cofundador EA cruzando cofounder_waitlist
      let cofounderSet = new Set();
      try {
        const { data: cfRows } = await supabase.from('cofounder_waitlist').select('user_id');
        cofounderSet = new Set((cfRows || []).map((r) => r.user_id));
      } catch (e) {}

      const mergedUsers = (profiles || []).map(user => {
        const pBalance = ((lotsMap ? (lotsMap[user.id] || 0) : (pBalanceMap[user.id] || 0)) / 1000);
        const userLandDollar = landDollars?.find(l => l.first_claimed_by_user_id === user.id);

        return {
          ...user,
          coop_status: user.coop_membership_status || 'PROSPECT',
          p_balance: pBalance,
          is_cofounder_ea: cofounderSet.has(user.id),
          founding_pioneer_access_status: user.founding_pioneer_access_status || 'pending',
          has_land_dollar: !!userLandDollar,
          land_dollar_id: userLandDollar?.id,
          land_dollar_status: userLandDollar?.status || 'none',
          land_dollar_link: userLandDollar?.short_code || 'N/A',
          land_dollar_amount: userLandDollar?.amount || 0
        };
      });

      setUsers(mergedUsers);
      setFilteredUsers(mergedUsers);

    } catch (err) {
      console.error("Data Load Error:", err);
      toast({ variant: "destructive", title: t('common.error'), description: "Could not load user data." });
    } finally {
      setLoading(false);
    }
  }, [toast, t]);

  useEffect(() => {
    fetchAllData();
    const channel = supabase.channel('admin_users_sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => fetchAllData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'land_dollar_tokens' }, () => fetchAllData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'founding_pioneer_metrics' }, () => fetchAllData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contributions' }, () => fetchAllData())
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [fetchAllData]);

  useEffect(() => {
    if (!Array.isArray(users)) return;
    const lowerTerm = searchTerm.toLowerCase();
    const filtered = users.filter(user =>
      (user.name?.toLowerCase() || '').includes(lowerTerm) ||
      (user.email?.toLowerCase() || '').includes(lowerTerm) ||
      (user.role?.toLowerCase() || '').includes(lowerTerm) ||
      (user.referral_code?.toLowerCase() || '').includes(lowerTerm)
    );
    setFilteredUsers(filtered);
  }, [searchTerm, users]);

  const handleInlinePioneerStatusChange = async (userObj, newStatus) => {
      setProcessing(true);
      try {
          const { error } = await supabase.from('founding_pioneer_metrics').upsert({
              user_id: userObj.id,
              founding_pioneer_access_status: newStatus,
              updated_at: new Date().toISOString()
          }, { onConflict: 'user_id' });
          
          if (error) throw error;

          toast({
              title: "Status Updated", 
              description: `${userObj.name || 'User'} is now ${newStatus}.`, 
              className: newStatus === 'approved' ? "bg-emerald-600 text-white border-none" : "" 
          });
          
          fetchAllData();
      } catch (error) {
          toast({ variant: "destructive", title: t('common.error'), description: error.message });
      } finally {
          setProcessing(false);
      }
  };

  const handleEditClick = (user) => {
    setEditingUser({
        ...user,
        editLandDollarStatus: user.land_dollar_status === 'none' ? 'active' : user.land_dollar_status,
        referral_code: user.referral_code || '',
        pioneer_status: user.founding_pioneer_access_status || 'pending'
    }); 
    setIsEditOpen(true);
  };

  const handleSaveEdit = async () => {
    if (!editingUser) return;
    setProcessing(true);
    try {
      const safeReferralCode = editingUser.referral_code.trim() === '' ? null : editingUser.referral_code.trim().toLowerCase();

      const { error: profileErr } = await supabase.from('profiles').update({ 
          name: editingUser.name, 
          role: editingUser.role,
          genesis_profile: editingUser.genesis_profile,
          referral_code: safeReferralCode
      }).eq('id', editingUser.id);
      
      if (profileErr) throw profileErr;

      // C1 — sin niveles legacy: solo estado de pionero (founding_pioneer_metrics)
      const { data: existMetric } = await supabase.from('founding_pioneer_metrics').select('id').eq('user_id', editingUser.id).maybeSingle();
      if (existMetric) {
          await supabase.from('founding_pioneer_metrics').update({ founding_pioneer_access_status: editingUser.pioneer_status }).eq('user_id', editingUser.id);
      } else {
          await supabase.from('founding_pioneer_metrics').insert({ user_id: editingUser.id, founding_pioneer_access_status: editingUser.pioneer_status });
      }

      // Migración 15: link_ref -> short_code (nueva PK), user_id -> first_claimed_by_user_id
      // Columnas obsoletas eliminadas del esquema: qr_code_url, land_dollar_url
      const linkRefToUse = safeReferralCode || `REF-${editingUser.id.substring(0,6).toUpperCase()}`;

      const { data: ldExist, error: ldFetchError } = await supabase
        .from('land_dollar_tokens')
        .select('short_code')
        .eq('first_claimed_by_user_id', editingUser.id)
        .maybeSingle();

      if (ldFetchError) throw ldFetchError;

      if (ldExist) {
          const { error: ldUpdateError } = await supabase.from('land_dollar_tokens').update({ 
              status: editingUser.editLandDollarStatus,
              is_active: editingUser.editLandDollarStatus === 'active' || editingUser.editLandDollarStatus === 'issued',
              short_code: linkRefToUse
          }).eq('short_code', ldExist.short_code);

          if (ldUpdateError) throw ldUpdateError;
      } else if (editingUser.editLandDollarStatus === 'active') {
          const { error: ldInsertError } = await supabase.from('land_dollar_tokens').insert({
               first_claimed_by_user_id: editingUser.id,
               amount: 0,
               status: 'active',
               is_active: true,
               short_code: linkRefToUse
           });

          if (ldInsertError) throw ldInsertError;
      }

      toast({ title: t('common.success'), description: "Usuario actualizado exitosamente." });
      setIsEditOpen(false);
      await fetchAllData();
    } catch (error) {
      console.error("Save Error:", error);
      toast({ variant: "destructive", title: t('common.error'), description: error.message });
    } finally {
      setProcessing(false);
    }
  };

  const handleDeleteClick = (user) => { 
      setDeletingUser(user); 
      setIsDeleteOpen(true); 
  };
  
  const confirmDelete = async () => {
    if (!deletingUser) return;
    setProcessing(true);
    try {
        const result = await deleteUserCascade(deletingUser.id);
        if (!result.success) throw new Error(result.error);

        setUsers(prev => prev.filter(u => u.id !== deletingUser.id));
        setFilteredUsers(prev => prev.filter(u => u.id !== deletingUser.id));

        toast({ title: "User Deleted", className: "bg-emerald-600 text-white border-none" });
    } catch (e) { 
        toast({ variant: "destructive", title: "Deletion Failed", description: e.message }); 
    } finally { 
        setProcessing(false); 
        setIsDeleteOpen(false);
        setDeletingUser(null); 
    }
  };

  // EA13 — «Eliminar usuario»: borrado duro con resguardo legal GoBD/eG.
  // El RPC admin_hard_delete_user aborta si el usuario tiene tramos/participaciones
  // o actas GoBD; aquí solo se confirma explícitamente y se refresca el listado.
  const handleHardDeleteClick = (user) => {
    setHardDeleteUser(user);
    setHardDeleteReason('');
    setIsHardDeleteOpen(true);
  };

  const confirmHardDelete = async () => {
    if (!hardDeleteUser) return;
    setProcessing(true);
    try {
      const { data, error } = await supabase.rpc('admin_hard_delete_user', {
        p_target_user_id: hardDeleteUser.id,
        p_reason: hardDeleteReason.trim() || 'admin_reset',
      });
      if (error) throw error;
      if (!data?.ok) throw new Error('admin_hard_delete_user no devolvió ok');

      setUsers(prev => prev.filter(u => u.id !== hardDeleteUser.id));
      setFilteredUsers(prev => prev.filter(u => u.id !== hardDeleteUser.id));
      toast({ title: t('admin.hard_delete.ok', 'Usuario eliminado'), className: 'bg-emerald-600 text-white border-none' });
      setIsHardDeleteOpen(false);
      setHardDeleteUser(null);
      await fetchAllData(); // refresco del listado
    } catch (e) {
      toast({ variant: 'destructive', title: t('admin.hard_delete.err', 'No se pudo eliminar el usuario'), description: e.message });
    } finally {
      setProcessing(false);
    }
  };

  // ACTUALIZADO: Exporta también los porcentajes individuales para analíticas en Excel
  const handleExportCSV = () => {
    if (!users.length) return;
    const csvContent = [
      ['ID', 'Name', 'Email', 'Apodo', 'Role', 'Genesis', 'Lena %', 'Markus %', 'David %', 'Estado socio', 'P', 'LD Status', 'Pioneer Status'].join(","),
      ...users.map(u => [
        u.id,
        u.name,
        u.email,
        u.referral_code || 'N/A',
        u.role,
        u.genesis_profile,
        u.profile_percentages?.lena || 0,
        u.profile_percentages?.markus || 0,
        u.profile_percentages?.david || 0,
        u.coop_status,
        u.p_balance,
        u.land_dollar_status,
        u.founding_pioneer_access_status
      ].join(","))
    ].join("\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csvContent], { type: 'text/csv;charset=utf-8;' }));
    link.download = `users_export.csv`;
    link.click();
  };

  return (
    <div className="space-y-6">
      <AdminPanelHint text={t('admin.hints.users', 'Gestión de socios: ficha 360° (perfil, p_lots, XP), suspensión y acciones admin. Todo cambio queda en admin_audit_logs.')} />
      <div className="flex flex-col sm:flex-row justify-between items-center gap-4">
        <div className="relative flex-1 w-full max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input placeholder="Buscar usuario, email o apodo..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="pl-9" />
        </div>
        <div className="flex gap-2">
            <Button onClick={fetchAllData} variant="outline" size="icon" disabled={loading}><RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /></Button>
            <Button onClick={handleExportCSV} variant="outline" disabled={!users.length}><Download className="w-4 h-4 mr-2" /> {t('common.download')}</Button>
        </div>
      </div>

      <div className="rounded-xl border bg-card shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full bg-background text-sm">
            <thead className="bg-muted border-b">
              <tr>
                <th className="text-left p-4 font-medium text-muted-foreground">{t('admin.data.user')}</th>
                <th className="text-left p-4 font-medium text-muted-foreground">Apodo</th>
                <th className="text-left p-4 font-medium text-muted-foreground">Partner Profile</th>
                {/* NUEVA COLUMNA DE PORCENTAJES */}
                <th className="text-left p-4 font-medium text-muted-foreground">Impact %</th>
                <th className="text-left p-4 font-medium text-muted-foreground">Role</th>
                <th className="text-left p-4 font-medium text-muted-foreground">Pioneer Status</th>
                <th className="text-left p-4 font-medium text-muted-foreground">{t('admin.c1.estado_socio', 'Estado de socio')}</th>
                <th className="text-left p-4 font-medium text-muted-foreground">{t('dashboard.points_balance', 'Puntos')}</th>
                <th className="text-center p-4 font-medium text-muted-foreground">{t('dashboard.land_dollar.title.simple')}</th>
                <th className="text-right p-4 font-medium text-muted-foreground">{t('admin.data.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {loading ? (
                <tr><td colSpan="10" className="p-8 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto" /></td></tr>
              ) : filteredUsers.length === 0 ? (
                 <tr><td colSpan="10" className="p-8 text-center text-muted-foreground">No users found.</td></tr>
              ) : (
                filteredUsers.map((user) => {
                    const profileKey = user.genesis_profile ? user.genesis_profile.toLowerCase() : 'none';
                    const ProfileIcon = profileIcons[profileKey] || null;
                    const badgeClass = profileColors[profileKey] || profileColors.none;
                    const isPioneerApproved = user.founding_pioneer_access_status === 'approved';

                    return (
                      <tr key={user.id} className="hover:bg-muted/5 transition-colors">
                        <td className="p-4"><div className="flex flex-col"><span className="font-semibold">{user.name || 'Unnamed'}</span><span className="text-xs text-muted-foreground">{user.email}</span></div></td>
                        <td className="p-4">
                          <span className="font-mono text-emerald-700 bg-emerald-50 px-2 py-1 rounded">@{user.referral_code || 'N/A'}</span>
                          {/* SYNC-2 (B6) — badge Cofundador EA si está en cofounder_waitlist */}
                          {user.is_cofounder_ea && (
                            <Badge className="ml-2 bg-gradient-gold-brand text-[#063127] font-black text-[9px] h-4">
                              {t('admin.c1.cofounder_ea', 'Cofundador EA')}
                            </Badge>
                          )}
                        </td>
                        <td className="p-4"><Badge variant="outline" className={`gap-1 pr-3 capitalize ${badgeClass}`}>{ProfileIcon && <ProfileIcon className="w-3 h-3" />}{user.genesis_profile || 'None'}</Badge></td>
                        
                        {/* NUEVO CONTENIDO: VISTA DE PORCENTAJES COMPACTA */}
                        <td className="p-4">
                            <div className="flex flex-col gap-1 text-[10px]">
                                <div className="flex items-center justify-between gap-2 w-16">
                                    <span className="text-emerald-600 font-bold">L:</span>
                                    <span>{user.profile_percentages?.lena || 0}%</span>
                                </div>
                                <div className="flex items-center justify-between gap-2 w-16">
                                    <span className="text-blue-600 font-bold">M:</span>
                                    <span>{user.profile_percentages?.markus || 0}%</span>
                                </div>
                                <div className="flex items-center justify-between gap-2 w-16">
                                    <span className="text-orange-600 font-bold">D:</span>
                                    <span>{user.profile_percentages?.david || 0}%</span>
                                </div>
                            </div>
                        </td>

                        <td className="p-4"><Badge variant="outline">{user.role}</Badge></td>
                        
                        <td className="p-4">
                            <Select 
                                value={user.founding_pioneer_access_status || 'pending'} 
                                onValueChange={(val) => handleInlinePioneerStatusChange(user, val)}
                                disabled={processing}
                            >
                                <SelectTrigger className={`h-8 text-xs font-bold capitalize w-[115px] ${isPioneerApproved ? 'bg-emerald-100 text-emerald-800 border-emerald-200' : 'bg-amber-100 text-amber-800 border-amber-200'}`}>
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="pending">Pending</SelectItem>
                                    <SelectItem value="approved">Approved</SelectItem>
                                    <SelectItem value="rejected">Rejected</SelectItem>
                                    <SelectItem value="revoked">Revoked</SelectItem>
                                </SelectContent>
                            </Select>
                        </td>

                        <td className="p-4"><Badge variant="outline" className={user.coop_status === 'ACTIVE_MEMBER' ? 'border-emerald-300 text-emerald-700 bg-emerald-50' : 'border-amber-300 text-amber-700 bg-amber-50'}>{user.coop_status}</Badge></td>
                        <td className="p-4"><div className="flex items-center gap-1 font-mono tabular-nums"><Coins className="w-3 h-3 text-amber-500"/>{formatP(user.p_balance, locale)}</div></td>
                        
                        <td className="p-4 text-center">
                            {user.has_land_dollar ? (
                                <div className="flex flex-col items-center gap-1">
                                    <div className="flex items-center gap-1 font-bold text-foreground">
                                        <Wallet className="w-3 h-3"/>
                                        {/* SYNC-2 (B6) — en early_access se oculta el €0.00 */}
                                        {isEarlyAccess && Number(user.land_dollar_amount) === 0 ? '—' : `€${parseFloat(user.land_dollar_amount).toFixed(2)}`}
                                    </div>
                                    <Badge variant={['active','issued'].includes(user.land_dollar_status) ? "default" : "destructive"} 
                                           className={`text-[9px] h-4 ${['active','issued'].includes(user.land_dollar_status) ? 'bg-green-600' : 'bg-red-600'}`}>
                                        {user.land_dollar_status}
                                    </Badge>
                                </div>
                            ) : <span className="text-slate-300 text-xs italic">N/A</span>}
                        </td>
                        
                        <td className="p-4 text-right">
                          <div className="flex justify-end gap-1 items-center">
                            <Button onClick={() => handleEditClick(user)} variant="ghost" size="icon" className="h-8 w-8 text-blue-500"><Edit className="w-4 h-4" /></Button>
                            <Button onClick={() => handleDeleteClick(user)} variant="ghost" size="icon" className="h-8 w-8 text-red-500"><Trash2 className="w-4 h-4" /></Button>
                            {/* EA13 — «Eliminar usuario»: borrado duro GoBD-safe (RPC admin_hard_delete_user) */}
                            <Button
                              onClick={() => handleHardDeleteClick(user)}
                              variant="ghost"
                              size="icon"
                              title={t('admin.hard_delete.btn', 'Eliminar usuario')}
                              className="h-8 w-8 text-red-700 dark:text-red-400 hover:bg-red-500/10"
                            >
                              <UserX className="w-4 h-4" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Dialog open={isEditOpen} onOpenChange={setIsEditOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>Edit User & Controls</DialogTitle></DialogHeader>
          {editingUser && (
            <div className="grid gap-4 py-4">
              <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2"><Label>{t('auth.name_label')}</Label><Input value={editingUser.name || ''} onChange={(e) => setEditingUser({...editingUser, name: e.target.value})} /></div>
                  <div className="space-y-2"><Label>{t('auth.email_label')}</Label><Input disabled value={editingUser.email || ''} /></div>
              </div>

              <div className="space-y-2">
                  <Label className="text-emerald-700 font-bold">Apodo (URL / Código de Referido)</Label>
                  <Input 
                      value={editingUser.referral_code || ''} 
                      onChange={(e) => setEditingUser({...editingUser, referral_code: e.target.value.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()})} 
                      placeholder="ej: carlos123"
                  />
                  <p className="text-xs text-muted-foreground">Al cambiarlo, se regenerará automáticamente el QR y el enlace del Land Dollar.</p>
              </div>
              
              <div className="space-y-2 border-t pt-4 bg-slate-50 p-3 rounded-lg border">
                  <Label className="text-emerald-800 font-bold flex items-center gap-2">
                      {editingUser.editLandDollarStatus === 'suspended' ? <Ban className="w-4 h-4 text-red-500"/> : <Wallet className="w-4 h-4"/>} 
                      Digital Asset Status (Admin Control)
                  </Label>
                  <Select value={editingUser.editLandDollarStatus || 'active'} onValueChange={(val) => setEditingUser({...editingUser, editLandDollarStatus: val})}>
                    <SelectTrigger className={editingUser.editLandDollarStatus === 'suspended' ? 'border-red-500 bg-red-50 text-red-700' : ''}>
                        <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="active">Active (Enable Rewards)</SelectItem>
                        <SelectItem value="suspended">Suspended (Rewards Paused)</SelectItem>
                        <SelectItem value="blocked">Blocked (Banned)</SelectItem>
                    </SelectContent>
                  </Select>
              </div>

              <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                      <Label>Role</Label>
                      <Select value={editingUser.role} onValueChange={(val) => setEditingUser({...editingUser, role: val})}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                            <SelectItem value="user_basic">User Basic</SelectItem>
                            <SelectItem value="admin">Admin</SelectItem>
                        </SelectContent>
                      </Select>
                  </div>
                  
                  <div className="space-y-2">
                      <Label className="text-blue-700 font-bold">Pioneer Access Status</Label>
                      <Select value={editingUser.pioneer_status} onValueChange={(val) => setEditingUser({...editingUser, pioneer_status: val})}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                            <SelectItem value="pending">Pending</SelectItem>
                            <SelectItem value="approved">Approved</SelectItem>
                            <SelectItem value="rejected">Rejected</SelectItem>
                            <SelectItem value="revoked">Revoked</SelectItem>
                        </SelectContent>
                      </Select>
                  </div>
              </div>
              
              <div className="space-y-2">
                  <Label>{t('admin.investor_profile')}</Label>
                  <Select value={editingUser.genesis_profile || 'none'} onValueChange={(val) => setEditingUser({...editingUser, genesis_profile: val === 'none' ? null : val})}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="none">None</SelectItem>{investorProfiles.map(p => <SelectItem key={p.slug} value={p.slug}>{p.title}</SelectItem>)}</SelectContent>
                  </Select>
              </div>

            </div>
          )}
          <DialogFooter>
              <Button variant="outline" onClick={() => setIsEditOpen(false)}>{t('common.cancel')}</Button>
              <Button onClick={handleSaveEdit} disabled={processing}>{t('common.save')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      
      {/* EA13 — Modal de confirmación explícita para el borrado duro GoBD-safe */}
      <Dialog open={isHardDeleteOpen} onOpenChange={(o) => { if (!processing) { setIsHardDeleteOpen(o); if (!o) setHardDeleteUser(null); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <AlertTriangle className="w-5 h-5" />
              {t('admin.hard_delete.title', 'Eliminar usuario definitivamente')}
            </DialogTitle>
          </DialogHeader>
          <div className="pt-3 space-y-3 text-sm text-slate-600 dark:text-slate-300">
            <p>{t('admin.hard_delete.desc', 'Vas a borrar de forma permanente a {{email}} y todos sus registros vinculados (Puntos, XP, micelio, misiones, archivos).', { email: hardDeleteUser?.email || '' })}</p>
            <div className="space-y-1.5">
              <Label>{t('admin.hard_delete.reason_ph', 'Motivo del borrado (queda en admin_audit_logs)')}</Label>
              <Input
                value={hardDeleteReason}
                onChange={(e) => setHardDeleteReason(e.target.value)}
                placeholder={t('admin.hard_delete.reason_ph', 'Motivo del borrado (queda en admin_audit_logs)')}
                disabled={processing}
              />
            </div>
            <p className="text-[11px] leading-relaxed rounded-lg border border-amber-400/40 bg-amber-50 dark:bg-amber-950/30 p-2.5 text-amber-800 dark:text-amber-300">
              {t('admin.hard_delete.gobd_note', 'Resguardo legal: si el usuario tiene tramos/participaciones o documentos en el archivo GoBD / libro de socios, el borrado se bloquea y debe usarse la baja legal/anonimización.')}
            </p>
            <p className="font-bold text-red-600">{t('admin.hard_delete.cannot_undo', 'Esta acción no se puede deshacer.')}</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setIsHardDeleteOpen(false); setHardDeleteUser(null); }} disabled={processing}>{t('admin.hard_delete.cancel', 'Cancelar')}</Button>
            <Button variant="destructive" onClick={confirmHardDelete} disabled={processing || !hardDeleteUser}>
              {processing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <UserX className="w-4 h-4 mr-2" />}
              {t('admin.hard_delete.confirm', 'Sí, eliminar definitivamente')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={isDeleteOpen} onOpenChange={setIsDeleteOpen}>
        <DialogContent>
            <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-red-600">
                    <AlertTriangle className="w-5 h-5" /> 
                    Delete User in Cascade?
                </DialogTitle>
            </DialogHeader>
            <div className="pt-3 space-y-2 text-sm text-slate-600">
                <p>You are about to permanently delete <strong>{deletingUser?.email}</strong>.</p>
                <p>This action will destroy:</p>
                <ul className="list-disc pl-5">
                    <li>Authentication record</li>
                    <li>Land Dollars & Puntos</li>
                    <li>MLM / Gamification History</li>
                    <li>Contributions</li>
                </ul>
                <p className="font-bold text-red-600 mt-2">{t('admin.hard_delete.cannot_undo', 'Esta acción no se puede deshacer.')}</p>
            </div>
            <DialogFooter>
                <Button variant="outline" onClick={() => setIsDeleteOpen(false)} disabled={processing}>{t('common.cancel')}</Button>
                <Button variant="destructive" onClick={confirmDelete} disabled={processing}>
                    {processing ? <Loader2 className="w-4 h-4 mr-2 animate-spin"/> : <Trash2 className="w-4 h-4 mr-2" />}
                    Delete Permanently
                </Button>
            </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
};

export default UserManagement;