import React, { useState, useRef } from 'react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { Download, Copy, Check, Loader2, Ban } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import html2canvas from 'html2canvas';
import { QRCodeSVG } from 'qrcode.react';

import landDollarBaseImg from '@/assets/land-dolar-base1.webp';
import { appUrlFor } from '@/utils/phase4Phygital';

const LandDollarDisplay = ({
  user,
  profile,
  landDollar,
  loading,
  giftShortCode,
  // UI-2 — en LandDollarCard la barra de compartir ya vive debajo del billete:
  // compact oculta solo el botón de copiar (duplicado) y conserva la descarga.
  compact = false,
}) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [isDownloading, setIsDownloading] = useState(false);
  const [copied, setCopied] = useState(false);
  const qrWrapperRef = useRef(null);

  if (profile?.role === 'admin') return null;

  const isSuspended = profile?.status === 'suspended' || landDollar?.status === 'suspended';
  const uniqueRef = landDollar?.link_ref || profile?.referral_code || user?.user_metadata?.referral_code || 'PENDING';

  // Lógica de Override MIZEL 3.0 para regalos
  const displayRef = giftShortCode ? giftShortCode : (uniqueRef === 'PENDING' ? t('dashboard.land_dollar.pending') : uniqueRef);
  // Fase 10: todos los enlaces/QR usan el dominio oficial www.reforest.al
  const referralLink = giftShortCode ? appUrlFor(giftShortCode) : appUrlFor(uniqueRef);
  const qrData = giftShortCode
    ? appUrlFor(giftShortCode)
    : (landDollar?.short_code ? appUrlFor(landDollar.short_code) : `${appUrlFor(uniqueRef)}`);

  const handleDownload = async () => {
    if (isSuspended || uniqueRef === 'PENDING' || !qrWrapperRef.current) return;
    
    setIsDownloading(true);
    try {
      const canvas = await html2canvas(qrWrapperRef.current, { scale: 2 });
      canvas.toBlob((blob) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `Reforestal_LandDollar_${uniqueRef}.png`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      }, 'image/png');

      toast({ 
          title: t('dashboard.land_dollar.download_started'), 
          description: t('dashboard.land_dollar.download_started_desc') 
      });

    } catch (error) {
        console.error("Download failed:", error);
        toast({ 
            variant: "destructive", 
            title: t('dashboard.land_dollar.download_error'), 
            description: t('dashboard.land_dollar.download_error_desc') 
        });
    } finally {
        setIsDownloading(false);
    }
  };

  const handleCopyLink = () => {
      if (!isSuspended && uniqueRef !== 'PENDING') {
          navigator.clipboard.writeText(referralLink).then(() => {
              setCopied(true);
              toast({ 
                  title: t('common.copied_clipboard'), 
                  description: referralLink 
              });
              setTimeout(() => setCopied(false), 2000);
          });
      }
  };

  if (loading && !landDollar) {
    return (
        <div className="w-full aspect-[2.4/1] flex items-center justify-center bg-slate-100 dark:bg-slate-800 rounded-2xl animate-pulse">
            <Loader2 className="w-8 h-8 animate-spin text-emerald-500" />
        </div>
    );
  }

  return (
    <div className={`w-full mx-auto ${compact ? 'space-y-3' : 'max-w-4xl space-y-6'}`}>
      {/* Wrapper for html2canvas download */}
      <div ref={qrWrapperRef} className="land-dollar-wrapper">
        <motion.div 
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.5 }}
          className="relative w-full aspect-[2.4/1] rounded-2xl overflow-hidden shadow-2xl border border-emerald-900/20 dark:border-emerald-500/20 group"
        >
          <img 
            src={landDollarBaseImg} 
            alt="Reforestal Land Dollar" 
            className={`absolute inset-0 w-full h-full object-cover transition-all ${isSuspended ? 'grayscale opacity-50' : ''}`}
          />

          {isSuspended && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/40 backdrop-blur-sm">
                  <div className="bg-destructive text-destructive-foreground px-6 py-2 rounded-lg font-bold text-xl tracking-widest shadow-2xl border-2 border-red-400 rotate-[-15deg] flex items-center gap-3 transform scale-110">
                      <Ban className="w-6 h-6" /> {t('dashboard.land_dollar.suspended')}
                  </div>
              </div>
          )}

          {/* Dynamic QR Overlay */}
          {!isSuspended && (
              <div className="absolute top-[50%] right-[15%] -translate-y-1/2 flex flex-col items-center w-[14%]">
                  <div className="bg-white/90 p-1 rounded-lg shadow-lg backdrop-blur-sm w-full aspect-square mb-2">
                      <QRCodeSVG value={qrData} className="w-full h-full object-contain mix-blend-multiply" />
                  </div>
                  
                  <TooltipProvider>
                      <Tooltip>
                          <TooltipTrigger asChild>
                               <div 
                                  onClick={handleCopyLink}
                                  className="bg-gradient-gold text-darkBgDeep text-[8px] md:text-[10px] font-mono py-0.5 px-2 rounded-full border border-gold/50 truncate max-w-full text-center shadow-md cursor-pointer hover:bg-[#0a4d3d] transition-colors"
                               >
                                  {displayRef}
                               </div>
                          </TooltipTrigger>
                          <TooltipContent>
                              <p>{t('dashboard.land_dollar.copy_click')}</p>
                          </TooltipContent>
                      </Tooltip>
                  </TooltipProvider>
              </div>
          )}

          <div className="absolute top-1.5 right-8 z-10">
               <span className={`px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-widest shadow-sm backdrop-blur-md ${
                   isSuspended ? 'bg-destructive/90 text-destructive-foreground' : 
                   'bg-gradient-gold text-darkBgDeep border border-gold/50'
               }`}>
                  {isSuspended ? 'SUSPENDED' : 'ACTIVE'}
               </span>
          </div>
        </motion.div>
      </div>

      <div className="flex flex-wrap justify-center gap-4">
        <Button 
            onClick={handleDownload} 
            disabled={isDownloading || isSuspended} 
            className="bg-gradient-gold hover:bg-[#0a4d3d] text-darkBgDeep shadow-lg min-w-[200px]"
        >
            {isDownloading ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                {t('dashboard.land_dollar.processing')}
              </>
            ) : (
              <>
                <Download className="w-4 h-4 mr-2" />
                {isSuspended ? t('common.locked_feature') : t('dashboard.land_dollar.download', 'Download High-Res')}
              </>
            )}
        </Button>
        
        {!isSuspended && !compact && (
             <Button
                variant="ghost"
                onClick={handleCopyLink} 
                className={`text-emerald-700 hover:bg-emerald-50 transition-all duration-300 ${copied ? 'bg-emerald-100' : ''}`}
             >
                {copied ? (
  <>
    <Check className="w-4 h-4 mr-2" />
    {t('common.success', 'Copied!')}
  </>
) : (
  <>
    <Copy className="w-4 h-4 mr-2" />
    {t('dashboard.land_dollar.link_ref_btn')}
  </>
)}
            </Button>
        )}
      </div>
    </div>
  );
};

export default LandDollarDisplay;