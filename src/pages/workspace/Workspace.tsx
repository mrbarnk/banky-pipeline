import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowRight, Bot, Download, Globe, Pencil, Archive, ArchiveRestore, ChevronLeft, Trash2 } from 'lucide-react';
import { api, download, useAction, useWorkspace, useSettings } from '../../lib/api';
import { Badge, Button, CopyButton, ErrorBox, Field, Input, Loading, Modal, Progress, Select, Textarea, cn, useConfirm, useRun } from '../../components/ui';
import { CompanyAvatar, DueBadge, ExtLink, KV, PriorityBadge } from '../../components/bits';
import { PIPELINE_STAGES } from '../../../shared/constants';
import { PROMPT_TYPES, buildPrompt, type PromptType } from '../../../shared/prompts';
import { fmtDate, humanize, money, timeAgo } from '../../lib/format';
import { PlanTab } from './PlanTab';
import { ResearchTab, DealTab } from './RecordTabs';
import { ContactsTab } from './ContactsTab';
import { MessagesTab } from './MessagesTab';
import type { Workspace } from '../../../shared/types';

const TABS = [
  ['plan', 'Plan'],
  ['research', 'Research'],
  ['contacts', 'Contacts'],
  ['messages', 'Messages'],
  ['deal', 'Demo & proposal'],
  ['activity', 'Activity'],
] as const;

function DetailsModal({ w, onClose }: { w: Workspace; onClose: () => void }) {
  const p = w.prospect;
  const [f, setF] = useState<any>({
    company_name: p.company_name, website: p.website ?? '', industry: p.industry ?? '', city: p.city ?? '', area: p.area ?? '', country: p.country ?? '',
    address: p.address ?? '', phone: p.phone ?? '', general_email: p.general_email ?? '', priority: p.priority, qualification_score: p.qualification_score ?? '',
    estimated_setup_fee: p.estimated_setup_fee ?? '', estimated_monthly_fee: p.estimated_monthly_fee ?? '', contracted_setup_fee: p.contracted_setup_fee ?? '',
    contracted_monthly_fee: p.contracted_monthly_fee ?? '', currency: p.currency, next_action_note: p.next_action_note ?? '', tags: p.tags.join(', '),
    discovery_questions: p.discovery_questions.join('\n'),
  });
  const run = useRun();
  const confirm = useConfirm();
  const nav = useNavigate();
  const save = useAction((body: any) => api(`/prospects/${p.id}`, { method: 'PATCH', body }));
  const erase = useAction(() => api(`/prospects/${p.id}?confirm=${p.id}`, { method: 'DELETE' }));
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const num = (v: string) => (v === '' || v === null ? null : Number(v));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Field label="Company name" className="col-span-2"><Input value={f.company_name} onChange={set('company_name')} /></Field>
        <Field label="Priority"><Select value={f.priority} onChange={set('priority')}>{['high', 'medium', 'low'].map((x) => <option key={x} value={x}>{humanize(x)}</option>)}</Select></Field>
        <Field label="Website" className="col-span-2"><Input value={f.website} onChange={set('website')} /></Field>
        <Field label="Fit score"><Input type="number" value={f.qualification_score} onChange={set('qualification_score')} /></Field>
        <Field label="Industry"><Input value={f.industry} onChange={set('industry')} /></Field>
        <Field label="Area"><Input value={f.area} onChange={set('area')} /></Field>
        <Field label="City"><Input value={f.city} onChange={set('city')} /></Field>
        <Field label="Country"><Input value={f.country} onChange={set('country')} /></Field>
        <Field label="Phone"><Input value={f.phone} onChange={set('phone')} /></Field>
        <Field label="General email"><Input value={f.general_email} onChange={set('general_email')} /></Field>
        <Field label="Address" className="col-span-2 sm:col-span-3"><Input value={f.address} onChange={set('address')} /></Field>
        <Field label="Estimated setup"><Input type="number" value={f.estimated_setup_fee} onChange={set('estimated_setup_fee')} /></Field>
        <Field label="Estimated monthly"><Input type="number" value={f.estimated_monthly_fee} onChange={set('estimated_monthly_fee')} /></Field>
        <Field label="Currency"><Input value={f.currency} onChange={set('currency')} maxLength={3} /></Field>
        <Field label="Contracted setup" hint="Only once agreed."><Input type="number" value={f.contracted_setup_fee} onChange={set('contracted_setup_fee')} /></Field>
        <Field label="Contracted monthly"><Input type="number" value={f.contracted_monthly_fee} onChange={set('contracted_monthly_fee')} /></Field>
        <div />
        <Field label="Tags (comma separated)" className="col-span-2 sm:col-span-3"><Input value={f.tags} onChange={set('tags')} /></Field>
        <Field label="Next action note" className="col-span-2 sm:col-span-3" hint="Shown only when no task is open."><Input value={f.next_action_note} onChange={set('next_action_note')} /></Field>
        <Field label="Discovery questions (one per line)" className="col-span-2 sm:col-span-3"><Textarea value={f.discovery_questions} onChange={set('discovery_questions')} /></Field>
      </div>
      <div className="flex justify-end gap-2 border-t border-line pt-3">
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          loading={save.isPending}
          onClick={async () => {
            const body = {
              ...f,
              qualification_score: num(f.qualification_score), estimated_setup_fee: num(f.estimated_setup_fee), estimated_monthly_fee: num(f.estimated_monthly_fee),
              contracted_setup_fee: num(f.contracted_setup_fee), contracted_monthly_fee: num(f.contracted_monthly_fee),
              tags: f.tags.split(',').map((t: string) => t.trim()).filter(Boolean), discovery_questions: f.discovery_questions.split('\n').map((t: string) => t.trim()).filter(Boolean),
            };
            for (const k of ['website', 'industry', 'city', 'area', 'country', 'address', 'phone', 'general_email', 'next_action_note']) body[k] = body[k] || null;
            if (await run(() => save.mutateAsync(body), 'Details saved')) onClose();
          }}
        >
          Save
        </Button>
      </div>
      <div className="rounded-lg border border-red-200 p-3 dark:border-red-900">
        <div className="text-[13px] font-medium text-red-600">Permanently delete</div>
        <p className="mb-2 text-xs text-muted">Erases this prospect and all its research, contacts, messages and history. Use archive instead unless you need the data gone (e.g. an erasure request).</p>
        <Button
          variant="danger"
          size="sm"
          onClick={async () => {
            if (await confirm({ title: `Delete ${p.id} permanently?`, body: `All data for ${p.company_name} will be erased. This cannot be undone. Export it first if you might need it.`, confirm: 'Delete forever', danger: true })) {
              if (await run(() => erase.mutateAsync(undefined), 'Prospect deleted')) nav('/prospects');
            }
          }}
        >
          <Trash2 className="size-3.5" />Delete prospect and all data
        </Button>
      </div>
    </div>
  );
}

function AiModal({ w, onClose, initial }: { w: Workspace; onClose: () => void; initial?: PromptType }) {
  const hasReply = w.messages.some((m) => m.direction === 'inbound');
  const [type, setType] = useState<PromptType>(initial ?? (hasReply && w.tasks.some((t) => t.kind === 'respond_reply' && t.status !== 'completed') ? 'reply' : 'context'));
  const [objective, setObjective] = useState('');
  const [exp, setExp] = useState<any>(null);
  const [err, setErr] = useState<unknown>(null);
  const settings = useSettings();
  const run = useRun();
  useEffect(() => {
    api(`/prospects/${w.prospect.id}/export`).then(setExp, setErr);
  }, [w.prospect.id, w.prospect.updated_at]);
  const me = settings.data?.sender_name ? `\n\n(I am ${settings.data.sender_name}${settings.data.sender_business ? `, ${settings.data.sender_business}` : ''}.)` : '';
  const prompt = exp ? buildPrompt(type, exp, objective) + me : '';
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        {PROMPT_TYPES.map(([k, l, d]) => (
          <button key={k} onClick={() => setType(k)} className={cn('rounded-lg border border-line p-2 text-left hover:bg-surface', type === k && 'border-accent bg-accent-soft hover:bg-accent-soft')}>
            <div className="text-[13px] font-medium">{l}</div>
            <div className="text-[11px] text-muted">{d}</div>
          </button>
        ))}
      </div>
      <Field label="What are you trying to do right now? (optional)">
        <Input value={objective} onChange={(e) => setObjective(e.target.value)} placeholder="e.g. Decide whether to offer a free pilot" />
      </Field>
      <ErrorBox error={err} />
      {exp ? <Textarea readOnly value={prompt} className="h-72 font-mono text-[11px]" /> : <Loading label="Preparing context…" />}
      <div className="flex flex-wrap items-center gap-2">
        <CopyButton text={prompt} label="Copy prompt" variant="primary" size="md" />
        <Button onClick={() => run(async () => download(`${w.prospect.id}.json`, exp), 'JSON downloaded')} disabled={!exp}><Download className="size-4" />Download {w.prospect.id}.json</Button>
        <CopyButton text={() => JSON.stringify(exp, null, 2)} label="Copy JSON" variant="ghost" size="md" />
        <span className="ml-auto text-xs text-muted">Paste the prompt into ChatGPT or Claude (attach the JSON for full detail). Import the JSON it returns on the Import page.</span>
      </div>
      <div className="flex justify-end"><Button onClick={onClose}>Done</Button></div>
    </div>
  );
}

function ActivityTab({ w }: { w: Workspace }) {
  return (
    <div className="max-w-3xl">
      {w.activity.length === 0 && <div className="text-[13px] text-muted">No activity yet.</div>}
      <ol className="relative space-y-0 border-l border-line pl-4">
        {w.activity.map((a) => (
          <li key={a.id} className="relative py-1.5">
            <span className="absolute -left-[21px] top-3 size-2 rounded-full bg-line" />
            <div className="flex items-baseline gap-3 text-[13px]">
              <span className="w-28 shrink-0 text-xs text-muted" title={a.created_at}>{fmtDate(a.created_at, { time: true })}</span>
              <span>{a.summary}</span>
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-xs text-muted">Activity is permanent and is never changed by imports.</p>
    </div>
  );
}

export function WorkspacePage() {
  const { id = '', tab = 'plan' } = useParams();
  const nav = useNavigate();
  const { data: w, isLoading, error } = useWorkspace(id);
  const [modal, setModal] = useState<'details' | 'ai' | null>(null);
  // ?ai=<prompt type> opens "Continue with AI" on that prompt (used by empty states elsewhere).
  const [params, setParams] = useSearchParams();
  const aiParam = params.get('ai') as PromptType | null;
  useEffect(() => {
    if (aiParam && PROMPT_TYPES.some(([k]) => k === aiParam)) setModal('ai');
  }, [aiParam]);
  const closeModal = () => {
    setModal(null);
    if (aiParam) setParams((p) => { p.delete('ai'); return p; }, { replace: true });
  };
  const run = useRun();
  const patch = useAction((body: any) => api(`/prospects/${id}`, { method: 'PATCH', body }));

  useEffect(() => {
    api(`/prospects/${id}/opened`, { body: {} }).catch(() => {});
  }, [id]);

  if (isLoading) return <Loading />;
  if (error || !w) return <div className="p-8"><ErrorBox error={error ?? new Error('Not found')} /><Link to="/prospects" className="mt-3 inline-block text-accent">Back to prospects</Link></div>;
  const p = w.prospect;
  const primary = w.contacts.find((c) => c.is_primary) ?? w.contacts[0];
  const next = w.computed.next_task;

  return (
    <div className="mx-auto max-w-7xl px-4 py-5 md:px-8">
      <button onClick={() => (history.length > 1 ? nav(-1) : nav('/prospects'))} className="mb-3 flex items-center gap-1 text-xs text-muted hover:text-fg">
        <ChevronLeft className="size-3.5" />Back
      </button>

      <div className="flex flex-wrap items-start gap-4">
        <CompanyAvatar name={p.company_name} website={p.website} size={44} />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-semibold tracking-tight">{p.company_name}</h1>
            <Badge className="font-mono">{p.id}</Badge>
            <PriorityBadge p={p.priority} />
            {p.qualification_score != null && <Badge tone="violet">Fit {p.qualification_score}</Badge>}
            {p.opted_out ? <Badge tone="red">Opted out</Badge> : null}
            {p.archived ? <Badge>Archived</Badge> : null}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
            {p.website && <span className="flex items-center gap-1"><Globe className="size-3.5" /><ExtLink href={p.website} /></span>}
            {[p.industry, [p.area, p.city].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}
            {primary && <span>· {primary.name}{primary.job_title ? `, ${primary.job_title}` : ''}</span>}
            {(p.estimated_setup_fee || p.estimated_monthly_fee) && <span>· est. {money(p.estimated_setup_fee, p.currency)} + {money(p.estimated_monthly_fee, p.currency)}/mo</span>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={p.stage} onChange={(e) => run(() => patch.mutateAsync({ stage: e.target.value }), 'Stage updated')} className="w-44">
            {PIPELINE_STAGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
          <Button onClick={() => setModal('details')}><Pencil className="size-3.5" />Details</Button>
          <Button onClick={() => run(() => patch.mutateAsync({ archived: p.archived ? 0 : 1 }), p.archived ? 'Restored' : 'Archived — history kept')} title={p.archived ? 'Restore' : 'Archive'}>
            {p.archived ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />}
          </Button>
          <Button variant="primary" onClick={() => setModal('ai')}><Bot className="size-4" />Continue with AI</Button>
        </div>
      </div>

      <div className="mt-4 flex flex-col gap-3 rounded-lg border border-line bg-surface px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-medium uppercase tracking-wide text-muted">Next action</div>
          {next ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{next.title}</span>
              <DueBadge date={next.due_date} />
            </div>
          ) : (
            <div className="text-muted">{p.next_action_note ?? 'No open tasks — add one in the plan.'}</div>
          )}
        </div>
        <div className="sm:w-40">
          <div className="mb-1 flex justify-between text-[11px] text-muted"><span>Progress</span><span className="tabular-nums">{w.computed.progress}%</span></div>
          <Progress value={w.computed.progress} />
        </div>
        <div className="text-xs text-muted">Last activity {timeAgo(p.last_activity_at)}</div>
        {next && (
          <Button variant="primary" onClick={() => nav(`/p/${p.id}/plan?task=${next.id}`)}>
            Continue working <ArrowRight className="size-4" />
          </Button>
        )}
      </div>

      <div className="mt-5 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-line [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {TABS.map(([k, l]) => {
          const count = k === 'messages' ? w.messages.length : k === 'contacts' ? w.contacts.length : k === 'research' ? w.records.filter((r) => ['research', 'opportunity'].includes(r.kind)).length : null;
          return (
            <Link key={k} to={`/p/${p.id}/${k}`} replace className={cn('-mb-px whitespace-nowrap border-b-2 border-transparent px-3 py-2 text-[13px] text-muted hover:text-fg', tab === k && 'border-accent font-medium text-fg')}>
              {l}
              {count ? <span className="ml-1 text-xs text-muted">{count}</span> : null}
            </Link>
          );
        })}
      </div>

      <div className="py-5">
        {tab === 'plan' && <PlanTab w={w} />}
        {tab === 'research' && <ResearchTab w={w} />}
        {tab === 'contacts' && <ContactsTab w={w} />}
        {tab === 'messages' && <MessagesTab w={w} />}
        {tab === 'deal' && <DealTab w={w} />}
        {tab === 'activity' && <ActivityTab w={w} />}
      </div>

      {Object.keys(p.extra ?? {}).length > 0 && tab === 'plan' && (
        <details className="mb-6 rounded-lg border border-line px-3 py-2 text-[13px]">
          <summary className="cursor-pointer text-muted">More details from imports</summary>
          <div className="mt-2">
            {Object.entries(p.extra).map(([k, v]) => <KV key={k} k={humanize(k)} v={typeof v === 'object' ? <pre className="whitespace-pre-wrap text-xs">{JSON.stringify(v, null, 2)}</pre> : String(v)} />)}
          </div>
        </details>
      )}

      <Modal open={modal === 'details'} onClose={() => setModal(null)} title={`${p.id} details`} wide>{modal === 'details' && <DetailsModal w={w} onClose={() => setModal(null)} />}</Modal>
      <Modal open={modal === 'ai'} onClose={closeModal} title="Continue with AI" wide>{modal === 'ai' && <AiModal w={w} onClose={closeModal} initial={aiParam && PROMPT_TYPES.some(([k]) => k === aiParam) ? aiParam : undefined} />}</Modal>
    </div>
  );
}
