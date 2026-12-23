import React, { useState, useEffect, useCallback } from 'react';
import { CheckCircle, XCircle, Trash2, Clock, Mail, MapPin, Search, RefreshCw, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/components/ui/use-toast';
import { supabase } from '@/lib/customSupabaseClient';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { createNotification } from '@/utils/notificationUtils';
import { useTranslation } from 'react-i18next';
import AdminPanelHint from '@/components/admin/AdminPanelHint';

const PendingRegistrations = () => {
    const { toast } = useToast();
    const { t } = useTranslation();
    const [registrations, setRegistrations] = useState([]);
    const [loading, setLoading] = useState(true);
    const [processing, setProcessing] = useState(null);
    const [searchTerm, setSearchTerm] = useState('');
    const [confirmAction, setConfirmAction] = useState(null); 
    const [rowPioneerStatus, setRowPioneerStatus] = useState({});

    const fetchRegistrations = useCallback(async () => {
        setLoading(true);
        try {
            const { data, error } = await supabase
                .from('pending_registrations')
                .select('*')
                .eq('status', 'pending')
                .order('created_at', { ascending: false });

            if (error) throw error;
            setRegistrations(data || []);
        } catch (err) {
            console.error('Fetch error:', err);
            toast({ variant: "destructive", title: "Error fetching data", description: err.message });
        } finally {
            setLoading(false);
        }
    }, [toast]);

    useEffect(() => {
        fetchRegistrations();
        const channel = supabase.channel('pending-regs-admin')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'pending_registrations' }, (payload) => {
                if(payload.eventType === 'INSERT' && payload.new.status === 'pending') {
                      fetchRegistrations(); 
                } else if(payload.eventType === 'UPDATE' || payload.eventType === 'DELETE') {
                      fetchRegistrations();
                }
            })
            .subscribe();
        return () => supabase.removeChannel(channel);
    }, [fetchRegistrations]);

    const handleApprove = async () => {
        if (!confirmAction?.item) return;
        const item = confirmAction.item;
        setProcessing(item.id);

        try {
            const p_status = rowPioneerStatus[item.id] || 'pending';

            const { data, error } = await supabase.rpc('admin_process_contribution', {
                p_user_id: item.user_id,
                p_amount: item.amount,
                p_notes: item.message || 'Approved from pending request',
                p_pending_req_id: item.id,
                p_city: item.city,
                p_country: item.country,
                p_pioneer_status: p_status
            });

            if (error) throw error;
            if (!data.success) throw new Error(data.error);

            await createNotification(
                item.user_id,
                'notifications.contribution_verified.title',
                'notifications.contribution_verified.message',
                { amount: item.amount, credits: data.credits_awarded },
                'success'
            );

            toast({ 
                title: "Approved", 
                description: `${item.name} role updated. Credits: ${data.credits_awarded}. Pioneer status: ${data.pioneer_status}.`,
                className: "bg-emerald-600 text-white border-none"
            });
            
            setConfirmAction(null);
            fetchRegistrations();

        } catch (err) {
            console.error("Approval error:", err);
            toast({ variant: "destructive", title: "Approval Failed", description: err.message });
        } finally {
            setProcessing(null);
        }
    };

    const handleReject = async () => {
        if (!confirmAction?.item) return;
        setProcessing(confirmAction.item.id);
        try {
            await supabase.from('pending_registrations').update({ status: 'rejected' }).eq('id', confirmAction.item.id);
            toast({ title: "Rejected", description: "Request rejected." });
            setConfirmAction(null);
            fetchRegistrations();
        } catch (err) {
             toast({ variant: "destructive", title: "Error", description: err.message });
        } finally {
            setProcessing(null);
        }
    };

    const handleDelete = async () => {
         if (!confirmAction?.item) return;
         setProcessing(confirmAction.item.id);
         try {
             await supabase.from('pending_registrations').delete().eq('id', confirmAction.item.id);
             toast({ title: "Deleted", description: "Record deleted." });
             setConfirmAction(null);
             fetchRegistrations();
         } catch (err) {
             toast({ variant: "destructive", title: "Error", description: err.message });
         } finally {
             setProcessing(null);
         }
    };

    const filtered = registrations.filter(r => 
        r.name.toLowerCase().includes(searchTerm.toLowerCase()) || 
        r.email.toLowerCase().includes(searchTerm.toLowerCase())
    );

    return (
        <div className="space-y-8 animate-in fade-in duration-500">
            <AdminPanelHint text={t('admin.hints.pending', 'Registros pendientes de revisión (cofounder_waitlist / altas). Aprobar o rechazar notifica al usuario y queda auditado.')} />
            <div className="flex justify-between items-center">
                <div>
                    <h2 className="text-2xl font-bold text-foreground flex items-center gap-2">
                        <UserPlus className="w-8 h-8 text-emerald-600" /> User Registrations & Requests
                    </h2>
                    <p className="text-foreground">Manage incoming contribution claims and credit redemption requests.</p>
                </div>
            </div>

            <div className="space-y-4">
                <div className="flex justify-between items-center border-b pb-4">
                     <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
                        <Clock className="w-5 h-5 text-amber-500" /> Contribution Claims
                    </h3>
                    <div className="flex items-center gap-2">
                         <div className="relative">
                            <Search className="absolute left-3 top-2.5 w-4 h-4 text-gray-400" />
                            <Input placeholder="Search..." className="pl-9 w-48 bg-background h-9 text-sm" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} />
                        </div>
                        <Button variant="outline" size="sm" onClick={fetchRegistrations} disabled={loading}>
                            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                        </Button>
                    </div>
                </div>

                <div className="bg-background rounded-lg shadow border overflow-hidden">
                    <div className="overflow-x-auto">
                        <table className="w-full">
                            <thead className="bg-background border-b">
                                <tr>
                                    <th className="px-6 py-3 text-left text-xs font-medium text-foreground uppercase tracking-wider">User</th>
                                    <th className="px-6 py-3 text-left text-xs font-medium text-foreground uppercase tracking-wider">Amount</th>
                                    <th className="px-6 py-3 text-left text-xs font-medium text-foreground uppercase tracking-wider">Details</th>
                                    <th className="px-6 py-3 text-left text-xs font-medium text-foreground uppercase tracking-wider">Pioneer Access</th>
                                    <th className="px-6 py-3 text-right text-xs font-medium text-foreground uppercase tracking-wider">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-200">
                                {filtered.length === 0 ? (
                                    <tr><td colSpan="5" className="px-6 py-8 text-center text-foreground">No pending requests found.</td></tr>
                                ) : (
                                    filtered.map((reg) => (
                                        <tr key={reg.id} className="hover:bg-background">
                                            <td className="px-6 py-4">
                                                <div className="flex flex-col">
                                                    <span className="font-medium text-foreground">{reg.name}</span>
                                                    <span className="text-sm text-foreground flex items-center gap-1"><Mail className="w-3 h-3" /> {reg.email}</span>
                                                </div>
                                            </td>
                                            <td className="px-6 py-4">
                                                <Badge variant="outline" className="bg-emerald-100 text-emerald-700 border-emerald-200 text-sm">€{reg.amount}</Badge>
                                            </td>
                                            <td className="px-6 py-4">
                                                <div className="space-y-1 text-sm text-foreground">
                                                    {(reg.city || reg.country) && (
                                                        <div className="flex items-center gap-1"><MapPin className="w-3 h-3 text-foreground" />{reg.city}{reg.city && reg.country ? ', ' : ''}{reg.country}</div>
                                                    )}
                                                    {reg.message && <div className="bg-background p-2 rounded text-xs italic max-w-xs break-words">"{reg.message}"</div>}
                                                </div>
                                            </td>
                                            <td className="px-6 py-4">
                                                <Select 
                                                    value={rowPioneerStatus[reg.id] || 'pending'} 
                                                    onValueChange={(val) => setRowPioneerStatus(prev => ({...prev, [reg.id]: val}))}
                                                >
                                                    <SelectTrigger className="h-8 text-xs bg-background w-[130px] font-bold">
                                                        <SelectValue />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        <SelectItem value="pending">Pending</SelectItem>
                                                        <SelectItem value="approved">Approved</SelectItem>
                                                        <SelectItem value="rejected">Rejected</SelectItem>
                                                    </SelectContent>
                                                </Select>
                                            </td>
                                            <td className="px-6 py-4 text-right space-x-2">
                                                <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700 text-white" onClick={() => setConfirmAction({ type: 'approve', item: reg })} disabled={processing === reg.id}><CheckCircle className="w-4 h-4 mr-1" /> Approve</Button>
                                                <Button size="sm" variant="outline" className="border-red-200 text-red-600 hover:bg-red-50" onClick={() => setConfirmAction({ type: 'reject', item: reg })} disabled={processing === reg.id}><XCircle className="w-4 h-4" /></Button>
                                                <Button size="sm" variant="ghost" className="text-gray-400 hover:text-red-500" onClick={() => setConfirmAction({ type: 'delete', item: reg })} disabled={processing === reg.id}><Trash2 className="w-4 h-4" /></Button>
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>

            <Dialog open={!!confirmAction} onOpenChange={(isOpen) => !isOpen && setConfirmAction(null)}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Confirm Action</DialogTitle>
                        <DialogDescription>
                            {confirmAction?.type === 'approve' && <span>Are you sure you want to approve <strong>{confirmAction.item.name}</strong>? This will grant Supporter status (Land Dollar + BP).</span>}
                            {confirmAction?.type === 'reject' && <span>Are you sure you want to reject this request from <strong>{confirmAction.item.name}</strong>?</span>}
                            {confirmAction?.type === 'delete' && <span>Are you sure you want to permanently delete this record?</span>}
                        </DialogDescription>
                    </DialogHeader>

                    <DialogFooter>
                        <Button variant="outline" onClick={() => setConfirmAction(null)}>Cancel</Button>
                        <Button 
                            variant={confirmAction?.type === 'approve' ? 'default' : 'destructive'}
                            onClick={() => {
                                if (confirmAction.type === 'approve') handleApprove();
                                else if (confirmAction.type === 'reject') handleReject();
                                else handleDelete();
                            }}
                        >
                            Confirm
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
};

export default PendingRegistrations;
