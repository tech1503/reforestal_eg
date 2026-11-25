import React, { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { Scale, ShieldCheck, ChevronRight, Loader2, FileText } from 'lucide-react';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import { useToast } from '@/components/ui/use-toast';
import { registerMemberVerification15geng } from '@/services/phase6Service';
import {
  LEGAL_MODAL_SECONDS, legalModalStage, validateLegalForm,
} from '@/utils/phase6WalletTruequeGovernance';
import { cn } from '@/lib/utils';

const EASE_EXIT = [0.4, 0, 1, 1];
const EASE_ENTER = [0.22, 1, 0.36, 1];

/**
 * Modal Legal de 60 segundos — Compuerta obligatoria §§ 15, 15b, 30 Abs. 2 GenG.
 *
 * Etapa 1 (60 s): lectura obligatoria de la declaración legal con contador.
 * Etapa 2: formulario (nombre, dirección postal completa, fecha de nacimiento
 * y casilla obligatoria de adhesión electrónica a los estatutos) →
 * register_member_verification_15geng → onVerified(result).
 *
 * Usado antes de: cosechar dm² (§15b) y activar suscripción de pago.
 */
export default function LegalGateModal({ open, onClose, onVerified, context = 'harvest' }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const shouldReduceMotion = useReducedMotion();

  const [elapsed, setElapsed] = useState(0);
  const [form, setForm] = useState({
    firstName: '', lastName: '', street: '', zip: '', city: '', country: '', birthDate: '', declarationAccepted: false,
  });
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);

  const stage = legalModalStage(elapsed);
  const progress = Math.min(100, (elapsed / LEGAL_MODAL_SECONDS) * 100);

  useEffect(() => {
    if (!open) return undefined;
    setElapsed(0);
    setErrors({});
    const started = Date.now();
    const id = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [open]);

  const ctxTitle = useMemo(() => t(`phase6.legal.context.${context}.title`, t('phase6.legal.title', 'Verificación de socio §§ 15/15b GenG')), [t, context]);
  const ctxDesc = useMemo(() => t(`phase6.legal.context.${context}.desc`, t('phase6.legal.desc', 'Antes de continuar debes adherirte electrónicamente a los estatutos.')), [t, context]);

  const set = (k) => (e) => {
    const v = e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e;
    setForm((f) => ({ ...f, [k]: v }));
  };

  const handleSubmit = async () => {
    const { valid, errors: errs } = validateLegalForm(form);
    setErrors(errs);
    if (!valid) return;
    setSubmitting(true);
    try {
      const res = await registerMemberVerification15geng(form);
      toast({
        title: t('phase6.legal.success_title', '¡Verificación GenG completada!'),
        description: t('phase6.legal.success_desc', 'Tu membresía verificada (§15b GenG) ya está activa.'),
        className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
      });
      onVerified?.(res);
    } catch (err) {
      toast({ variant: 'destructive', title: t('phase6.legal.error_title', 'Error en la verificación'), description: err?.message || String(err) });
    } finally {
      setSubmitting(false);
    }
  };

  const inputCls = (k) => cn(errors[k] && 'border-red-400 focus-visible:ring-red-400');

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose?.(); }}>
      <DialogContent className="max-w-lg overflow-hidden">
        <AnimatePresence mode="wait" initial={false}>
          {stage === 1 ? (
            <motion.div
              key="stage1"
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0, transition: shouldReduceMotion ? { duration: 0.12 } : { duration: 0.34, ease: EASE_ENTER } }}
              exit={{ opacity: 0, y: -14, transition: { duration: 0.22, ease: EASE_EXIT } }}
            >
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Scale size={18} className="text-amber-500" /> {t('phase6.legal.title', 'Verificación de socio §§ 15/15b GenG')}
                </DialogTitle>
                <DialogDescription>{ctxDesc}</DialogDescription>
              </DialogHeader>

              <div className="mt-4 rounded-xl border border-amber-500/25 bg-amber-50 dark:bg-amber-950/25 p-4 text-xs leading-relaxed text-foreground/85">
                <p className="flex items-center gap-1.5 font-black uppercase tracking-wider text-[10px] text-amber-700 dark:text-amber-400 mb-2">
                  <FileText size={12} /> {t('phase6.legal.declaration_title', 'Declaración obligatoria (lectura: 60 segundos)')}
                </p>
                <p>{t('phase6.legal.declaration_body', 'Declaro que solicito la afiliación a Reforestal eG conforme a los §§ 15 y 15b GenG, que he leído y acepto los estatutos sociales, y que los datos facilitados son veraces. La inscripción de mis participaciones se formaliza trimestralmente en el Libro de Socios (§ 30 Abs. 2 GenG).')}</p>
              </div>

              <div className="mt-4">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
                  <span>{t('phase6.legal.reading', 'Tiempo de lectura')}</span>
                  <span className="tabular-nums">{elapsed}s / {LEGAL_MODAL_SECONDS}s</span>
                </div>
                <Progress value={progress} className="h-2" indicatorClassName="bg-gradient-to-r from-amber-500 to-[#cf9c2a]" />
              </div>

              <DialogFooter className="mt-5">
                <Button variant="outline" onClick={onClose}>{t('common.cancel', 'Cancelar')}</Button>
                <Button
                  disabled={elapsed < LEGAL_MODAL_SECONDS || submitting}
                  onClick={() => setElapsed(LEGAL_MODAL_SECONDS)}
                  className="font-black bg-gradient-to-b from-[#A3C9A8] to-[#2E4F3E] text-[#1A1612] hover:brightness-110 disabled:opacity-50"
                >
                  {t('phase6.legal.continue', 'Continuar al formulario')} <ChevronRight size={15} className="ml-1" />
                </Button>
              </DialogFooter>
            </motion.div>
          ) : (
            <motion.div
              key="stage2"
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0, transition: shouldReduceMotion ? { duration: 0.12 } : { duration: 0.34, ease: EASE_ENTER } }}
              exit={{ opacity: 0, y: -14, transition: { duration: 0.22, ease: EASE_EXIT } }}
            >
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <ShieldCheck size={18} className="text-[#2E4F3E] dark:text-[#A3C9A8]" /> {ctxTitle}
                </DialogTitle>
                <DialogDescription>{t('phase6.legal.form_desc', 'Datos legales para el registro de socio (§ 15 GenG).')}</DialogDescription>
              </DialogHeader>

              <div className="mt-4 grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="lg-first" className="text-[11px] font-bold uppercase tracking-wide">{t('phase6.legal.first_name', 'Nombre')}</Label>
                  <Input id="lg-first" value={form.firstName} onChange={set('firstName')} className={inputCls('firstName')} autoComplete="given-name" />
                </div>
                <div>
                  <Label htmlFor="lg-last" className="text-[11px] font-bold uppercase tracking-wide">{t('phase6.legal.last_name', 'Apellidos')}</Label>
                  <Input id="lg-last" value={form.lastName} onChange={set('lastName')} className={inputCls('lastName')} autoComplete="family-name" />
                </div>
                <div className="col-span-2">
                  <Label htmlFor="lg-street" className="text-[11px] font-bold uppercase tracking-wide">{t('phase6.legal.street', 'Calle y número')}</Label>
                  <Input id="lg-street" value={form.street} onChange={set('street')} className={inputCls('street')} autoComplete="street-address" />
                </div>
                <div>
                  <Label htmlFor="lg-zip" className="text-[11px] font-bold uppercase tracking-wide">{t('phase6.legal.zip', 'Código postal')}</Label>
                  <Input id="lg-zip" value={form.zip} onChange={set('zip')} className={inputCls('zip')} inputMode="numeric" autoComplete="postal-code" />
                </div>
                <div>
                  <Label htmlFor="lg-city" className="text-[11px] font-bold uppercase tracking-wide">{t('phase6.legal.city', 'Ciudad')}</Label>
                  <Input id="lg-city" value={form.city} onChange={set('city')} className={inputCls('city')} autoComplete="address-level2" />
                </div>
                <div className="col-span-2">
                  <Label htmlFor="lg-country" className="text-[11px] font-bold uppercase tracking-wide">{t('phase6.legal.country', 'País')}</Label>
                  <Input id="lg-country" value={form.country} onChange={set('country')} className={inputCls('country')} autoComplete="country-name" />
                </div>
                <div className="col-span-2">
                  <Label htmlFor="lg-birth" className="text-[11px] font-bold uppercase tracking-wide">{t('phase6.legal.birth_date', 'Fecha de nacimiento')}</Label>
                  <Input id="lg-birth" type="date" value={form.birthDate} onChange={set('birthDate')} className={inputCls('birthDate')} />
                </div>
              </div>

              <div className={cn('mt-4 flex items-start gap-2.5 rounded-xl border p-3', errors.declarationAccepted ? 'border-red-400 bg-red-50 dark:bg-red-950/30' : 'border-border bg-muted/40')}>
                <Checkbox id="lg-decl" checked={form.declarationAccepted} onCheckedChange={(v) => setForm((f) => ({ ...f, declarationAccepted: v === true }))} />
                <Label htmlFor="lg-decl" className="text-xs leading-snug cursor-pointer">
                  {t('phase6.legal.declaration_check', 'Adhesión electrónica obligatoria: acepto los estatutos de Reforestal eG (§§ 15, 15b, 30 Abs. 2 GenG).')}
                </Label>
              </div>

              <DialogFooter className="mt-5 flex-col-reverse sm:flex-row gap-2">
                <Button variant="outline" onClick={onClose} disabled={submitting}>{t('common.cancel', 'Cancelar')}</Button>
                <Button onClick={handleSubmit} disabled={submitting} className="font-black bg-gradient-to-b from-[#A3C9A8] to-[#2E4F3E] text-[#1A1612] hover:brightness-110">
                  {submitting ? <Loader2 size={15} className="mr-1.5 animate-spin" /> : <ShieldCheck size={15} className="mr-1.5" />}
                  {t('phase6.legal.submit', 'Verificar y adherirme (§15b GenG)')}
                </Button>
              </DialogFooter>
            </motion.div>
          )}
        </AnimatePresence>
      </DialogContent>
    </Dialog>
  );
}
