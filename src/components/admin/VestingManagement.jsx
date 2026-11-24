import React, { useEffect, useState } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Loader } from 'lucide-react';
import { format } from 'date-fns';

const VestingManagement = () => {
  const [ledger, setLedger] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchLedger = async () => {
      setLoading(true);
      // Myzel 3.0 — ledger atómico append-only (el vesting de 48 meses fue abolido)
      const { data, error } = await supabase
        .from('ic_ledger')
        .select(`
          id, user_id, amount, source, tax_origin, created_at,
          profiles:user_id (email, name)
        `)
        .order('created_at', { ascending: false })
        .limit(100);

      if (error) console.error('Error fetching ledger:', error);
      else setLedger(data || []);
      setLoading(false);
    };

    fetchLedger();
  }, []);

  const getTaxBadge = (taxOrigin) => {
    const styles = {
      'SELF_REBATE': 'bg-green-100 text-green-800 border-green-200',
      'NETWORK_BOUNTY': 'bg-blue-100 text-blue-800 border-blue-200'
    };
    return <Badge variant="outline" className={styles[taxOrigin] || 'bg-gray-100'}>{taxOrigin || '—'}</Badge>;
  };

  return (
    <div className="space-y-6">
        <div className="flex justify-between items-center">
            <div>
                <h3 className="text-lg font-medium">Ledger de Puntos (IC)</h3>
                <p className="text-sm text-muted-foreground">Vista del ledger atómico append-only con origen fiscal (Escudo Fiscal §22).</p>
            </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card className="bg-slate-50">
                <CardContent className="p-4">
                    <p className="text-sm font-medium text-muted-foreground">Total Ledger Entries</p>
                    <h2 className="text-2xl font-bold">{ledger.length}</h2>
                </CardContent>
            </Card>
            {/* Additional summary cards could go here if we calculate totals */}
        </div>

        <Card>
            <CardHeader>
                <CardTitle>Global IC Ledger</CardTitle>
            </CardHeader>
            <CardContent>
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead>User</TableHead>
                            <TableHead>Source</TableHead>
                            <TableHead>Amount</TableHead>
                            <TableHead>Tax Origin</TableHead>
                            <TableHead>Date</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {loading ? (
                            <TableRow>
                                <TableCell colSpan={5} className="text-center py-12">
                                    <Loader className="animate-spin mx-auto h-8 w-8 text-slate-400" />
                                </TableCell>
                            </TableRow>
                        ) : ledger.map((entry) => (
                            <TableRow key={entry.id}>
                                <TableCell>
                                    <div className="flex flex-col">
                                        <span className="font-medium">{entry.profiles?.name}</span>
                                        <span className="text-xs text-muted-foreground">{entry.profiles?.email}</span>
                                    </div>
                                </TableCell>
                                <TableCell className="font-medium text-slate-700">
                                    {entry.source}
                                </TableCell>
                                <TableCell>
                                    <span className={`font-mono font-bold ${entry.amount > 0 ? 'text-green-600' : 'text-red-600'}`}>
                                        {entry.amount > 0 ? '+' : ''}{entry.amount}
                                    </span>
                                </TableCell>
                                <TableCell>{getTaxBadge(entry.tax_origin)}</TableCell>
                                <TableCell className="text-sm text-muted-foreground">
                                    {entry.created_at && format(new Date(entry.created_at), 'MMM d, yyyy HH:mm')}
                                </TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            </CardContent>
        </Card>
    </div>
  );
};

export default VestingManagement;