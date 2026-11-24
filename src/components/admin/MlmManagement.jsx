import React, { useState, useEffect } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/components/ui/use-toast';
import { Loader2, Users, Gift, Activity, Plus, MoreHorizontal, UserX } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { useTranslation } from 'react-i18next';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { deleteUserCascade } from '@/services/userService';

const MlmManagement = () => {
    const { toast } = useToast();
    const { t } = useTranslation();
    const [actions, setActions] = useState([]);
    const [referrals, setReferrals] = useState([]);
    const [loading, setLoading] = useState(true);
    
    const [showDialog, setShowDialog] = useState(false);
    const [newAction, setNewAction] = useState({ name: '', description: '', credits: 50, status: 'active' });

    // Delete State
    const [deletingUser, setDeletingUser] = useState(null);
    const [isDeleteOpen, setIsDeleteOpen] = useState(false);
    const [processing, setProcessing] = useState(false);

    useEffect(() => {
        fetchData();
    }, []);

    const fetchData = async () => {
        setLoading(true);
        try {
            const { data: actionsData } = await supabase
                .from('gamification_actions')
                .select('*')
                .ilike('action_type', '%referral%') 
                .order('created_at', { ascending: false });
            
            // Myzel 3.0: los vínculos de Grado 1 viven en profiles.referrer_id
            // (aristas del grafo omnidireccional), no en la tabla legacy `referrals`.
            const { data: referralsData } = await supabase
                .from('profiles')
                .select(`
                    id, created_at, referrer_id,
                    referrer:referrer_id(name, email),
                    referee:id(name, email)
                `)
                .not('referrer_id', 'is', null)
                .order('created_at', { ascending: false })
                .limit(50);

            setActions(actionsData || []);
            setReferrals(referralsData || []);
        } catch (e) {
            console.error(e);
        } finally {
            setLoading(false);
        }
    };

    const handleCreateAction = async () => {
        if(!newAction.name) return toast({variant: "destructive", title: t('common.error'), description: "Name required"});
        
        const payload = {
            action_name: `referral_${Date.now()}`,
            action_title: newAction.name,
            description: newAction.description,
            impact_credits_value: parseInt(newAction.credits),
            action_type: 'Referral',
            is_active: newAction.status === 'active',
            system_binding: 'referral_custom'
        };

        const { error } = await supabase.from('gamification_actions').insert(payload);
        if(error) {
            toast({variant: "destructive", title: t('common.error'), description: error.message});
        } else {
            toast({title: t('common.success'), description: "MLM Action created"});
            setShowDialog(false);
            fetchData();
            setNewAction({ name: '', description: '', credits: 50, status: 'active' });
        }
    };

    const toggleStatus = async (id, currentStatus) => {
        const newStatus = !currentStatus;
        await supabase.from('gamification_actions').update({ is_active: newStatus }).eq('id', id);
        fetchData();
    };

    const confirmDeleteReferral = async () => {
        if (!deletingUser) return;
        setProcessing(true);
        try {
            const result = await deleteUserCascade(deletingUser.referred_user_id);
            if (!result.success) throw new Error(result.error);

            setReferrals(prev => prev.filter(r => r.referred_user_id !== deletingUser.referred_user_id));
            
            toast({ 
                title: "Fake User Deleted", 
                description: "The referred user and all derived credits have been cascade deleted.",
                className: "bg-emerald-600 text-white" 
            });
        } catch (err) {
            toast({ variant: "destructive", title: "Error", description: err.message });
        } finally {
            setProcessing(false);
            setIsDeleteOpen(false);
            setDeletingUser(null);
        }
    };

    return (
        <div className="space-y-6">
            <div className="flex justify-between items-center">
                <div>
                    <h2 className="text-2xl font-bold tracking-tight">Referral System (MLM)</h2>
                    <p className="text-muted-foreground">Manage referral rewards and track network growth.</p>
                </div>
                <Button onClick={() => setShowDialog(true)} className="btn-primary">
                    <Plus className="w-4 h-4 mr-2"/> New Reward Action
                </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <Card>
                    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                        <CardTitle className="text-sm font-medium">{t('dashboard.referrals.total')}</CardTitle>
                        <Users className="h-4 w-4 text-muted-foreground" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold">{referrals.length}</div>
                        <p className="text-xs text-muted-foreground">Registered via links</p>
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                        <CardTitle className="text-sm font-medium">Active Campaigns</CardTitle>
                        <Activity className="h-4 w-4 text-muted-foreground" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold">{actions.filter(a => a.is_active).length}</div>
                        <p className="text-xs text-muted-foreground">Reward types running</p>
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                        <CardTitle className="text-sm font-medium">Network Growth</CardTitle>
                        <Gift className="h-4 w-4 text-muted-foreground" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold">
                            {referrals.length}
                        </div>
                        <p className="text-xs text-muted-foreground">Total connections</p>
                    </CardContent>
                </Card>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <Card className="h-full">
                    <CardHeader>
                        <CardTitle>Reward Actions</CardTitle>
                        <CardDescription>Configure rewards for referrals.</CardDescription>
                    </CardHeader>
                    <CardContent>
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Name</TableHead>
                                    <TableHead>Reward ({t('dashboard.impact_credits')})</TableHead>
                                    <TableHead>{t('admin.data.status')}</TableHead>
                                    <TableHead>{t('admin.impact_credits.action')}</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {actions.map(action => (
                                    <TableRow key={action.id}>
                                        <TableCell className="font-medium">{action.action_title || action.action_name}</TableCell>
                                        <TableCell>{action.impact_credits_value} IC</TableCell>
                                        <TableCell>
                                            <Badge variant={action.is_active ? 'default' : 'secondary'}>
                                                {action.is_active ? 'Active' : 'Inactive'}
                                            </Badge>
                                        </TableCell>
                                        <TableCell>
                                            <Button variant="ghost" size="sm" onClick={() => toggleStatus(action.id, action.is_active)}>
                                                Toggle
                                            </Button>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </CardContent>
                </Card>

                <Card className="h-full">
                    <CardHeader>
                        <CardTitle>Recent Referrals</CardTitle>
                        <CardDescription>Latest users joined via referral links.</CardDescription>
                    </CardHeader>
                    <CardContent>
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Referrer</TableHead>
                                    <TableHead>New User (Referee)</TableHead>
                                    <TableHead className="text-right">Actions</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {loading ? (
                                    <TableRow><TableCell colSpan={3}><Loader2 className="w-4 h-4 animate-spin mx-auto"/></TableCell></TableRow>
                                ) : referrals.length === 0 ? (
                                    <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground">No referrals yet.</TableCell></TableRow>
                                ) : (
                                    referrals.map(ref => (
                                        <TableRow key={ref.id}>
                                            <TableCell>
                                                <div className="flex flex-col">
                                                    <span className="font-medium text-sm">{ref.referrer?.name || 'Unknown'}</span>
                                                    <span className="text-[10px] text-muted-foreground">{ref.referrer?.email}</span>
                                                </div>
                                            </TableCell>
                                            <TableCell>
                                                <div className="flex flex-col">
                                                    <span className="font-medium text-sm text-emerald-700">{ref.referee?.name || 'Pending'}</span>
                                                    <span className="text-[10px] text-muted-foreground">{ref.referee?.email}</span>
                                                </div>
                                            </TableCell>
                                            <TableCell className="text-right">
                                                 <DropdownMenu>
                                                      <DropdownMenuTrigger asChild>
                                                          <Button variant="ghost" size="icon"><MoreHorizontal className="w-4 h-4 text-slate-500"/></Button>
                                                      </DropdownMenuTrigger>
                                                      <DropdownMenuContent align="end">
                                                          <DropdownMenuItem 
                                                            className="text-red-600 focus:bg-red-50 focus:text-red-700 cursor-pointer" 
                                                            onClick={() => { setDeletingUser(ref); setIsDeleteOpen(true); }}
                                                          >
                                                              <UserX className="w-4 h-4 mr-2"/> Delete Referee (Fake Account)
                                                          </DropdownMenuItem>
                                                      </DropdownMenuContent>
                                                  </DropdownMenu>
                                            </TableCell>
                                        </TableRow>
                                    ))
                                )}
                            </TableBody>
                        </Table>
                    </CardContent>
                </Card>
            </div>

            <Dialog open={showDialog} onOpenChange={setShowDialog}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Create Referral Action</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4 py-4">
                        <div className="space-y-2">
                            <Label>Campaign Name</Label>
                            <Input value={newAction.name} onChange={e => setNewAction({...newAction, name: e.target.value})} placeholder="Summer 2024 Promo" />
                        </div>
                        <div className="space-y-2">
                            <Label>Description</Label>
                            <Input value={newAction.description} onChange={e => setNewAction({...newAction, description: e.target.value})} placeholder="Internal notes" />
                        </div>
                        <div className="grid grid-cols-1 gap-4">
                            <div className="space-y-2">
                                <Label>Reward ({t('dashboard.impact_credits')})</Label>
                                <Input type="number" value={newAction.credits} onChange={e => setNewAction({...newAction, credits: e.target.value})} />
                            </div>
                        </div>
                    </div>
                    <DialogFooter>
                        <Button onClick={handleCreateAction}>Create Action</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog open={isDeleteOpen} onOpenChange={setIsDeleteOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle className="text-red-600 flex items-center gap-2"><UserX className="w-5 h-5"/> Delete Fake Referral?</DialogTitle>
                        <DialogDescription className="pt-2">
                            Are you sure you want to permanently delete the referred user <strong>{deletingUser?.referee?.email}</strong>? 
                            This is useful to clean up spam/fake accounts. This performs a full cascade delete.
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setIsDeleteOpen(false)} disabled={processing}>{t('common.cancel')}</Button>
                        <Button variant="destructive" onClick={confirmDeleteReferral} disabled={processing}>
                            {processing && <Loader2 className="w-4 h-4 mr-2 animate-spin"/>} Delete User
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

        </div>
    );
};

export default MlmManagement;