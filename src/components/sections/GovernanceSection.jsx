import React, { useCallback, useEffect, useState } from 'react';
import SectionIntro from '@/components/sections/SectionIntro';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { Vote, FilePlus2, Lock, Loader2, CheckCircle2, Scale } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { supabase } from '@/lib/customSupabaseClient';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useFinancial } from '@/contexts/FinancialContext';
import { useToast } from '@/components/ui/use-toast';
import { formatNumber, cn } from '@/lib/utils';
import {
  fetchProposals, fetchMyVotes, fetchVoteCounts, createProposal, submitGovernanceVote,
} from '@/services/phase6Service';
import {
  canVote, canPropose, VOTE_LEVEL_REQUIRED, PROPOSE_LEVEL_REQUIRED, VOTE_REWARDS,
} from '@/utils/phase6WalletTruequeGovernance';

const GovernanceSection = () => {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { toast } = useToast();
  const { pillarLevels, balance, refreshFinancials } = useFinancial();

  const [proposals, setProposals] = useState([]);
  const [myVotes, setMyVotes] = useState([]);
  const [counts, setCounts] = useState({});
  const [loading, setLoading] = useState(true);
  const [voting, setVoting] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ title: '', description: '' });
  const [submitting, setSubmitting] = useState(false);

  const levelD = Number(pillarLevels?.D) || 1;
  const votingAllowed = canVote(levelD);
  const proposeAllowed = canPropose(levelD);

  const load = useCallback(async () => {
    if (!user?.id) return;
    setLoading(true);
    try {
      const [props, votes] = await Promise.all([fetchProposals(), fetchMyVotes(user.id)]);
      setProposals(props);
      setMyVotes(votes);
      const c = {};
      await Promise.all(props.map(async (p) => { c[p.id] = await fetchVoteCounts(p.id).catch(() => ({})); }));
      setCounts(c);
    } catch (err) {
      console.warn('[Governance] load:', err?.message || err);
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => { load(); }, [load]);

  // C4 — sincronización inmediata con /admin: realtime sobre proposals + votos + recarga al enfocar
  useEffect(() => {
    if (!user?.id) return undefined;
    const ch = supabase
      .channel('c4_governance_proposals')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'proposals' }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'votes' }, () => load())
      .subscribe();
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => {
      supabase.removeChannel(ch);
      window.removeEventListener('focus', onFocus);
    };
  }, [user?.id, load]);

  const myVoteFor = (proposalId) => myVotes.find((v) => v.proposal_id === proposalId)?.vote;

  const handleVote = async (proposalId, vote) => {
    if (voting || !votingAllowed) return;
    setVoting(proposalId);
    try {
      await submitGovernanceVote(proposalId, vote, null);
      toast({
        title: t('phase6.gov.vote_ok_title', 'Voto registrado'),
        description: t('phase6.gov.vote_ok_desc', '+{{p}} P · +{{xpD}} XP D · +{{xpC}} XP C acreditados.', { p: VOTE_REWARDS.points, xpD: VOTE_REWARDS.xpD, xpC: VOTE_REWARDS.xpC }),
        className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
      });
      await load();
      if (typeof refreshFinancials === 'function') await refreshFinancials();
    } catch (err) {
      toast({ variant: 'destructive', title: t('phase6.gov.vote_error', 'Error al votar'), description: err?.message || String(err) });
    } finally {
      setVoting(null);
    }
  };

  const handlePropose = async () => {
    if (!form.title.trim() || !form.description.trim() || !proposeAllowed) return;
    setSubmitting(true);
    try {
      await createProposal(user.id, { title: form.title.trim(), description: form.description.trim() });
      toast({ title: t('phase6.gov.propose_ok', 'Propuesta enviada al Consejo'), className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]' });
      setForm({ title: '', description: '' });
      setShowForm(false);
      await load();
    } catch (err) {
      toast({ variant: 'destructive', title: t('phase6.gov.propose_error', 'Error al proponer'), description: err?.message || String(err) });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8 pb-10">
      <SectionIntro id="governance" />
      <div className="text-center">
        <Badge className="bg-gradient-to-r from-amber-500/20 to-rose-500/20 text-amber-700 dark:text-amber-300 border-amber-400/30 mb-4 font-black text-xs tracking-[0.2em] uppercase px-4 py-1.5">
          {t('phase6.gov.badge', 'Fase 6 · Gobernanza cooperativa')}
        </Badge>
        <h1 className="text-3xl md:text-5xl font-extrabold tracking-tight mb-3 text-[#1A1612] dark:text-[#F4F1EA] flex items-center justify-center gap-2">
          <Scale size={30} className="text-amber-500" /> {t('phase6.gov.title', 'Propuestas y votaciones de la eG')}
        </h1>
        <p className="text-muted-foreground max-w-2xl mx-auto">
          {t('phase6.gov.subtitle', 'Votar desde Datos & Facts Nivel ≥ {{vote}} (250 XP) · proponer desde Nivel ≥ {{propose}} (450 XP). Cada voto acredita +{{p}} P, +{{xpD}} XP D y +{{xpC}} XP C.', { vote: VOTE_LEVEL_REQUIRED, propose: PROPOSE_LEVEL_REQUIRED, p: VOTE_REWARDS.points, xpD: VOTE_REWARDS.xpD, xpC: VOTE_REWARDS.xpC })}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3">
        <Badge variant="outline" className={cn('text-[11px] font-bold', votingAllowed ? 'border-[#A3C9A8]/50 text-[#2E4F3E] dark:text-[#A3C9A8]' : 'border-amber-500/40 text-amber-600 dark:text-amber-400')}>
          <Vote size={11} className="mr-1" />
          {t('phase6.gov.vote_gate', 'Votar: Nivel D {{cur}}/{{need}}', { cur: levelD, need: VOTE_LEVEL_REQUIRED })}
          {!votingAllowed && <Lock size={10} className="ml-1" />}
        </Badge>
        <Badge variant="outline" className={cn('text-[11px] font-bold', proposeAllowed ? 'border-[#A3C9A8]/50 text-[#2E4F3E] dark:text-[#A3C9A8]' : 'border-amber-500/40 text-amber-600 dark:text-amber-400')}>
          <FilePlus2 size={11} className="mr-1" />
          {t('phase6.gov.propose_gate', 'Proponer: Nivel D {{cur}}/{{need}}', { cur: levelD, need: PROPOSE_LEVEL_REQUIRED })}
          {!proposeAllowed && <Lock size={10} className="ml-1" />}
        </Badge>
        <Button
          onClick={() => setShowForm((v) => !v)}
          disabled={!proposeAllowed}
          className="font-black bg-[#2E4F3E] text-[#F4F1EA] hover:bg-[#A3C9A8] hover:text-[#1A1612] disabled:opacity-50"
        >
          <FilePlus2 size={14} className="mr-1.5" /> {t('phase6.gov.new_proposal', 'Nueva propuesta / moción')}
        </Button>
      </div>

      {showForm && proposeAllowed && (
        <motion.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="rounded-2xl border border-border bg-card p-5 shadow-sm max-w-2xl mx-auto w-full">
          <h2 className="font-extrabold text-[#1A1612] dark:text-[#F4F1EA] mb-3">{t('phase6.gov.form_title', 'Nueva propuesta para la asamblea')}</h2>
          <div className="space-y-3">
            <div>
              <Label htmlFor="prop-title" className="text-[11px] font-bold uppercase tracking-wide">{t('phase6.gov.form_title_label', 'Título')}</Label>
              <Input id="prop-title" value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} maxLength={120} />
            </div>
            <div>
              <Label htmlFor="prop-desc" className="text-[11px] font-bold uppercase tracking-wide">{t('phase6.gov.form_desc_label', 'Descripción / moción')}</Label>
              <Textarea id="prop-desc" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} rows={4} />
            </div>
            <Button onClick={handlePropose} disabled={submitting || !form.title.trim() || !form.description.trim()} className="font-black bg-gradient-to-b from-[#A3C9A8] to-[#2E4F3E] text-[#1A1612]">
              {submitting ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : <FilePlus2 size={14} className="mr-1.5" />}
              {t('phase6.gov.form_submit', 'Enviar propuesta')}
            </Button>
          </div>
        </motion.section>
      )}

      {/* Lista de propuestas */}
      {loading ? (
        <div className="flex justify-center py-16 text-muted-foreground"><Loader2 className="animate-spin mr-2" /> {t('common.loading', 'Cargando…')}</div>
      ) : proposals.length === 0 ? (
        <p className="text-center text-sm text-muted-foreground py-10">{t('phase6.gov.empty', 'Aún no hay propuestas abiertas. Presenta la primera desde Nivel D ≥ 5.')}</p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {proposals.map((p, idx) => {
            const myVote = myVoteFor(p.id);
            const c = counts[p.id] || {};
            const options = Array.isArray(p.options) ? p.options : ['A favor', 'En contra'];
            return (
              <motion.article
                key={p.id}
                initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: idx * 0.05 }}
                className="rounded-2xl border border-border bg-card p-5 shadow-sm flex flex-col"
              >
                <div className="flex items-start justify-between gap-2 mb-2">
                  <h3 className="font-black text-[#1A1612] dark:text-[#F4F1EA] leading-snug">{p.title}</h3>
                  <Badge variant="outline" className="text-[9px] shrink-0">{p.status}</Badge>
                </div>
                {p.description && <p className="text-xs text-muted-foreground leading-relaxed mb-3">{p.description}</p>}

                <div className="flex flex-wrap gap-4 text-[11px] text-muted-foreground mb-3 tabular-nums">
                  {options.map((o) => (
                    <span key={o}>{o}: <b className="text-foreground">{formatNumber(c[o] || 0)}</b></span>
                  ))}
                </div>

                {myVote && (
                  <p className="mb-2 inline-flex items-center gap-1 text-[10px] font-bold text-[#2E4F3E] dark:text-[#A3C9A8]">
                    <CheckCircle2 size={11} /> {t('phase6.gov.my_vote', 'Tu voto: {{v}}', { v: myVote })}
                  </p>
                )}

                <div className="mt-auto flex flex-wrap gap-2">
                  {options.slice(0, 2).map((o) => (
                    <Button
                      key={o}
                      size="sm"
                      variant={myVote === o ? 'default' : 'outline'}
                      onClick={() => handleVote(p.id, o)}
                      disabled={!votingAllowed || voting === p.id || !!myVote}
                      className={cn('font-black text-xs', myVote === o ? 'bg-[#2E4F3E] text-[#F4F1EA]' : '')}
                    >
                      {voting === p.id ? <Loader2 size={12} className="mr-1 animate-spin" /> : <Vote size={12} className="mr-1" />}
                      {o}
                    </Button>
                  ))}
                  {!votingAllowed && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-600 dark:text-amber-400">
                      <Lock size={10} /> {t('phase6.gov.vote_locked', 'Nivel D ≥ 4 (250 XP) requerido')}
                    </span>
                  )}
                </div>
              </motion.article>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default GovernanceSection;
