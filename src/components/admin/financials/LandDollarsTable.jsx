import React, { useEffect, useState } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Loader2, QrCode, Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
// IMPORTAMOS EL GENERADOR
import { generateLandDollarWithQR } from '@/utils/landDollarGenerator';
import { publicUrlFor } from '@/utils/phase4Phygital'; // ea11: URL pública siempre www.reforest.al (nunca localhost)

const LandDollarsTable = () => {
    const [data, setData] = useState([]);
    const [qrStats, setQrStats] = useState({}); // ea11: admin_get_qr_analytics por raw_code
    const [loading, setLoading] = useState(true);
    // ESTADO NUEVO PARA LA DESCARGA
    const [downloadingId, setDownloadingId] = useState(null);

    useEffect(() => {
        const load = async () => {
            setLoading(true);
            const { data: res } = await supabase
                .from('land_dollar_tokens')
                .select('*, profiles:first_claimed_by_user_id(name, email)')
                .order('created_at', { ascending: false });
            setData(res || []);
            // ea11: métricas QR (escaneos / únicos / registros / último escaneo)
            try {
                const { data: qr } = await supabase.rpc('admin_get_qr_analytics');
                const map = {};
                for (const row of qr || []) map[String(row.raw_code || '').toLowerCase()] = row;
                setQrStats(map);
            } catch { /* ea11 aún no desplegada: métricas en 0 */ }
            setLoading(false);
        };
        
        // SUSCRIPCIÓN REALTIME (MEJORA)
        const sub = supabase
            .channel('admin_ld_table')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'land_dollar_tokens' }, () => load())
            .subscribe();

        load();
        return () => { sub.unsubscribe(); };
    }, []);

    // FUNCIÓN NUEVA PARA DESCARGAR COPIA
    const handleAdminDownload = async (asset) => {
        setDownloadingId(asset.id);
        try {
            const blob = await generateLandDollarWithQR(asset.short_code);
            const url = window.URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `Admin_Copy_LandDollar_${asset.short_code}.png`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        } catch (e) {
            console.error("Download error", e);
        } finally {
            setDownloadingId(null);
        }
    };

    if (loading) return <div className="p-8 text-center"><Loader2 className="animate-spin mx-auto text-slate-400"/></div>;

    return (
        <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
             <Table>
                <TableHeader>
                    <TableRow className="bg-slate-50">
                        <TableHead>Holder</TableHead>
                        <TableHead>Value</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Ref Code</TableHead>
                        <TableHead>URL pública</TableHead>
                        <TableHead className="text-center">Escaneos</TableHead>
                        <TableHead className="text-center">Únicos</TableHead>
                        <TableHead className="text-center">Registros</TableHead>
                        <TableHead>Último escaneo</TableHead>
                        <TableHead className="text-right">Digital Assets</TableHead>
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {data.length === 0 ? (
                        <TableRow><TableCell colSpan={10} className="text-center py-8 text-slate-500">No assets issued.</TableCell></TableRow>
                    ) : data.map((row) => {
                        const s = qrStats[String(row.short_code || '').toLowerCase()] || null; // ea11
                        return (
                        <TableRow key={row.id}>
                            <TableCell>
                                <div className="font-medium">{row.profiles?.name || 'Guest User'}</div>
                                <div className="text-xs text-slate-500">{row.profiles?.email || 'N/A'}</div>
                            </TableCell>
                            <TableCell className="font-bold text-emerald-600">€{parseFloat(row.amount || 0).toFixed(2)}</TableCell>
                            <TableCell>
                                <Badge variant={row.status === 'active' || row.status === 'issued' ? 'default' : 'secondary'} className={row.status === 'active' || row.status === 'issued' ? 'bg-green-600' : ''}>
                                    {row.status}
                                </Badge>
                            </TableCell>
                            <TableCell className="font-mono text-xs">{row.short_code}</TableCell>
                            <TableCell className="font-mono text-[10px] text-slate-500">{row.short_code ? publicUrlFor(row.short_code) : '—'}</TableCell>
                            <TableCell className="text-center font-bold">{s ? s.total_scans : 0}</TableCell>
                            <TableCell className="text-center text-slate-500">{s ? s.unique_visitors : 0}</TableCell>
                            <TableCell className="text-center font-bold text-emerald-600">{s ? s.registrations_count : 0}</TableCell>
                            <TableCell className="text-[10px] text-slate-500 whitespace-nowrap">{s?.last_scanned_at ? new Date(s.last_scanned_at).toLocaleString() : 'nunca'}</TableCell>
                            <TableCell className="text-right">
                                <div className="flex justify-end gap-2">
                                    {/* Botón de Descarga Añadido */}
                                    <Button 
                                        variant="outline" 
                                        size="sm" 
                                        onClick={() => handleAdminDownload(row)}
                                        disabled={downloadingId === row.id}
                                        title="Download Copy"
                                    >
                                        {downloadingId === row.id ? <Loader2 className="w-3.5 h-3.5 animate-spin"/> : <Download className="w-3.5 h-3.5"/>}
                                    </Button>
                                    
                                    {/* QR generado en cliente: la columna qr_code_url fue eliminada (migración 15) */}
                                    {row.short_code && (
                                        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={async () => {
                                            try {
                                                const qrDataUrl = await generateLandDollarWithQR(row.short_code);
                                                window.open(qrDataUrl, '_blank');
                                            } catch (e) {
                                                console.error("QR preview error", e);
                                            }
                                        }} title="View QR">
                                            <QrCode className="w-3.5 h-3.5" />
                                        </Button>
                                    )}
                                </div>
                            </TableCell>
                        </TableRow>
                    ); })}
                </TableBody>
            </Table>
        </div>
    );
};

export default LandDollarsTable;