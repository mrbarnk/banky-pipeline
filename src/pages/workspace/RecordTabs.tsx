import { useState } from 'react';
import { Printer } from 'lucide-react';
import { Badge, Button, Section, cn } from '../../components/ui';
import { EvidenceBadge, ExtLink, PriorityBadge } from '../../components/bits';
import { RecordList, type FieldSpec } from './Records';
import { EVIDENCE_LEVELS } from '../../../shared/constants';
import { fmtDate, humanize, money } from '../../lib/format';
import type { Rec, Workspace } from '../../../shared/types';

const LEVELS = ['high', 'medium', 'low'] as const;

const RESEARCH: FieldSpec[] = [
  { key: 'title', label: 'Finding' },
  { key: 'description', label: 'Detail', type: 'textarea' },
  { key: 'verification_status', label: 'How certain is this?', type: 'select', options: Object.entries(EVIDENCE_LEVELS).map(([k, v]) => [k, v.label] as const), half: true },
  { key: 'confidence', label: 'Confidence', type: 'select', options: LEVELS, half: true },
  { key: 'category', label: 'Category', type: 'select', half: true, options: ['overview', 'services', 'locations', 'customers', 'size', 'technology', 'hiring', 'marketing', 'partnerships', 'competitors', 'buying_signal', 'challenge', 'open_question'] },
  { key: 'date_researched', label: 'Date researched', type: 'date', half: true },
  { key: 'source_url', label: 'Source URL', type: 'url' },
  { key: 'source_published_date', label: 'Source published', type: 'date', half: true },
];
const SOURCE: FieldSpec[] = [
  { key: 'title', label: 'Title' },
  { key: 'url', label: 'URL', type: 'url' },
  { key: 'date_researched', label: 'Date researched', type: 'date', half: true },
  { key: 'published_date', label: 'Published', type: 'date', half: true },
];
const SCORE_KEYS = [
  ['score_value', 'Business value'],
  ['score_evidence', 'Evidence of need'],
  ['score_budget', 'Ability to pay'],
  ['score_feasibility', 'Technical feasibility'],
  ['score_access', 'Access to decision-maker'],
] as const;
const OPPORTUNITY: FieldSpec[] = [
  { key: 'title', label: 'Opportunity' },
  { key: 'priority', label: 'Priority', type: 'select', options: LEVELS, half: true },
  { key: 'status', label: 'Status', type: 'select', options: ['hypothesis', 'validated', 'proposed', 'rejected'], half: true },
  { key: 'current_process', label: 'Existing process', type: 'textarea' },
  { key: 'supporting_evidence', label: 'Supporting evidence', type: 'textarea' },
  { key: 'current_problem', label: 'Problem or suspected inefficiency', type: 'textarea' },
  { key: 'proposed_solution', label: 'Proposed AI solution', type: 'textarea' },
  { key: 'expected_benefit', label: 'Expected benefit', type: 'textarea' },
  { key: 'required_integrations', label: 'Integrations needed', type: 'list' },
  { key: 'required_data', label: 'Data needed', type: 'textarea' },
  { key: 'complexity', label: 'Complexity', type: 'select', options: LEVELS, half: true },
  { key: 'impact', label: 'Impact', type: 'select', options: LEVELS, half: true },
  { key: 'estimated_cost', label: 'Estimated setup (£)', type: 'number', half: true },
  { key: 'estimated_monthly_fee', label: 'Estimated monthly (£)', type: 'number', half: true },
  ...SCORE_KEYS.map(([key, label]) => ({ key, label: `${label} (1–5)`, type: 'number' as const, half: true })),
  { key: 'score_override', label: 'Score override (0–100)', type: 'number', half: true, hint: 'Leave empty to use the calculated score.' },
  { key: 'existing_solution', label: 'Do they already have something similar?', type: 'textarea' },
  { key: 'discovery_questions', label: 'Discovery questions', type: 'list' },
  { key: 'risks', label: 'Risks and limitations', type: 'list' },
];

export function oppScore(d: Record<string, any>): number | null {
  if (typeof d.score_override === 'number') return d.score_override;
  const vals = SCORE_KEYS.map(([k]) => d[k]).filter((v) => typeof v === 'number');
  if (!vals.length) return null;
  return Math.round((vals.reduce((a, b) => a + b, 0) / (vals.length * 5)) * 100);
}

export function ResearchTab({ w }: { w: Workspace }) {
  const [filter, setFilter] = useState('');
  const research = w.records.filter((r) => r.kind === 'research' && (!filter || (r.data.verification_status ?? 'unverified') === filter));
  const opps = w.records.filter((r) => r.kind === 'opportunity').sort((a, b) => (oppScore(b.data) ?? -1) - (oppScore(a.data) ?? -1));
  const levels = [...new Set(w.records.filter((r) => r.kind === 'research').map((r) => r.data.verification_status ?? 'unverified'))];
  return (
    <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-8">
        <Section title="Research findings" count={research.length}>
          {levels.length > 1 && (
            <div className="flex flex-wrap gap-1">
              <button className={cn('rounded px-1.5 py-0.5 text-xs text-muted', !filter && 'bg-surface-2 text-fg')} onClick={() => setFilter('')}>All</button>
              {levels.map((l) => (
                <button key={l} className={cn('rounded px-1.5 py-0.5 text-xs', filter === l && 'bg-surface-2')} onClick={() => setFilter(l)}>
                  <EvidenceBadge level={l} />
                </button>
              ))}
            </div>
          )}
          <RecordList
            pid={w.prospect.id} kind="research" records={research} fields={RESEARCH} addLabel="Add finding"
            emptyTitle="No research yet" emptyHint="Add findings with a source, or use “Continue with AI → Research” and import the result."
            readOnlyKeys={['source_id']}
            summary={(r) => (
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium">{r.title}</span>
                  <EvidenceBadge level={r.data.verification_status} />
                  {r.data.confidence && <Badge>{humanize(r.data.confidence)} confidence</Badge>}
                </div>
                {r.data.description && <div className="line-clamp-2 text-[13px] text-muted">{r.data.description}</div>}
              </div>
            )}
          />
        </Section>
        <Section title="Sources" count={w.records.filter((r) => r.kind === 'source').length}>
          <RecordList
            pid={w.prospect.id} kind="source" records={w.records.filter((r) => r.kind === 'source')} fields={SOURCE} addLabel="Add source" emptyTitle="No sources"
            summary={(r) => (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{r.title}</span>
                {r.data.url && <span className="text-xs" onClick={(e) => e.stopPropagation()}><ExtLink href={r.data.url} /></span>}
              </div>
            )}
          />
        </Section>
      </div>
      <Section title="Automation opportunities" count={opps.length}>
        <RecordList
          pid={w.prospect.id} kind="opportunity" records={opps} fields={OPPORTUNITY} addLabel="Add opportunity"
          emptyTitle="No opportunities yet" emptyHint="What could an AI agent take off their plate? Score each on value, evidence, budget, feasibility and access."
          summary={(r) => {
            const s = oppScore(r.data);
            return (
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium">{r.title}</span>
                  {r.data.priority && <PriorityBadge p={r.data.priority} />}
                  {r.data.status && <Badge tone={r.data.status === 'validated' ? 'green' : r.data.status === 'rejected' ? 'red' : 'grey'}>{humanize(r.data.status)}</Badge>}
                  {s !== null && <Badge tone="violet">Score {s}</Badge>}
                </div>
                {r.data.proposed_solution && <div className="line-clamp-2 text-[13px] text-muted">{r.data.proposed_solution}</div>}
              </div>
            );
          }}
        />
      </Section>
    </div>
  );
}

const DEMO: FieldSpec[] = [
  { key: 'title', label: 'Demo name' },
  { key: 'status', label: 'Status', type: 'select', options: ['not_started', 'in_progress', 'ready', 'delivered'], half: true },
  { key: 'opportunity', label: 'Problem demonstrated', half: true },
  { key: 'purpose', label: 'Purpose', type: 'textarea' },
  { key: 'scenario', label: 'Scenario', type: 'textarea' },
  { key: 'workflow_steps', label: 'Demo script (steps)', type: 'list' },
  { key: 'example_conversations', label: 'Example conversations (fictional data only)', type: 'textarea' },
  { key: 'capabilities', label: 'Agent capabilities', type: 'list' },
  { key: 'tools', label: 'Tools the agent needs', type: 'list' },
  { key: 'knowledge_base', label: 'Knowledge base requirements', type: 'textarea' },
  { key: 'integrations', label: 'Integrations', type: 'list' },
  { key: 'architecture', label: 'Technical architecture', type: 'textarea' },
  { key: 'mermaid', label: 'Workflow diagram (Mermaid)', type: 'mermaid' },
  { key: 'system_prompt', label: 'System prompt', type: 'code' },
  { key: 'test_cases', label: 'Test cases (JSON)', type: 'json' },
  { key: 'sample_io', label: 'Sample input and output', type: 'textarea' },
  { key: 'development_checklist', label: 'Development checklist', type: 'list' },
  { key: 'success_metrics', label: 'Success metrics', type: 'textarea' },
  { key: 'demo_url', label: 'Demo URL', type: 'url' },
  { key: 'repository_url', label: 'GitHub repository', type: 'url' },
  { key: 'video_url', label: 'Video URL', type: 'url' },
];
const PROPOSAL: FieldSpec[] = [
  { key: 'title', label: 'Title' },
  { key: 'status', label: 'Status', type: 'select', options: ['draft', 'submitted', 'revised', 'accepted', 'rejected'], half: true },
  { key: 'version', label: 'Version', half: true },
  { key: 'setup_fee', label: 'Setup fee', type: 'number', half: true },
  { key: 'monthly_fee', label: 'Monthly fee', type: 'number', half: true },
  { key: 'currency', label: 'Currency', half: true },
  { key: 'submitted_date', label: 'Submitted on', type: 'date', half: true },
  { key: 'solution', label: 'Proposed solution', type: 'textarea' },
  { key: 'scope', label: 'Scope', type: 'textarea' },
  { key: 'deliverables', label: 'Deliverables', type: 'list' },
  { key: 'integrations', label: 'Integrations', type: 'list' },
  { key: 'phases', label: 'Implementation phases and timeline', type: 'textarea' },
  { key: 'usage_costs', label: 'Additional usage costs', type: 'textarea' },
  { key: 'payment_terms', label: 'Payment terms', type: 'textarea' },
  { key: 'expected_value', label: 'Expected business value', type: 'textarea' },
  { key: 'assumptions', label: 'Assumptions', type: 'textarea' },
  { key: 'exclusions', label: 'Exclusions', type: 'textarea' },
  { key: 'acceptance_criteria', label: 'Acceptance criteria', type: 'textarea' },
  { key: 'document_url', label: 'Proposal document link', type: 'url' },
];
const MEETING: FieldSpec[] = [
  { key: 'title', label: 'Meeting' },
  { key: 'date', label: 'Date', type: 'date', half: true },
  { key: 'attendees', label: 'Attendees', half: true },
  { key: 'agenda', label: 'Agenda', type: 'textarea' },
  { key: 'questions', label: 'Questions to ask', type: 'list' },
  { key: 'pain_points', label: 'Pain points', type: 'textarea' },
  { key: 'current_process', label: 'Current process and systems', type: 'textarea' },
  { key: 'costs', label: 'Current operational costs', type: 'textarea' },
  { key: 'requirements', label: 'Requirements', type: 'textarea' },
  { key: 'objections', label: 'Objections', type: 'textarea' },
  { key: 'budget', label: 'Budget', half: true },
  { key: 'timeline', label: 'Expected timeline', half: true },
  { key: 'decision_process', label: 'Decision-making process', type: 'textarea' },
  { key: 'summary', label: 'Summary', type: 'textarea' },
  { key: 'next_steps', label: 'Agreed next steps', type: 'list' },
  { key: 'transcript', label: 'Transcript', type: 'textarea' },
];

const STATUS_TONE: Record<string, 'green' | 'amber' | 'blue' | 'red' | 'grey'> = { ready: 'green', delivered: 'green', accepted: 'green', in_progress: 'amber', submitted: 'blue', revised: 'amber', rejected: 'red' };

function printProposal(w: Workspace, r: Rec) {
  const d = r.data;
  const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  const block = (label: string, v: unknown) => (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length) ? '' : `<h3>${label}</h3>${Array.isArray(v) ? `<ul>${v.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : `<p>${esc(v).replace(/\n/g, '<br>')}</p>`}`);
  const win = window.open('', '_blank');
  if (!win) return;
  win.document.write(`<!doctype html><title>${esc(r.title)} — ${esc(w.prospect.company_name)}</title><style>body{font:14px/1.6 system-ui,sans-serif;max-width:720px;margin:40px auto;color:#111}h1{font-size:22px;margin:0}h3{font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:#555;margin:24px 0 4px}.fees{display:flex;gap:32px;margin-top:16px}.fees b{display:block;font-size:20px}</style>
  <h1>${esc(r.title ?? 'Proposal')}</h1><div>${esc(w.prospect.company_name)} · ${new Date().toLocaleDateString('en-GB')}${d.version ? ` · Version ${esc(d.version)}` : ''}</div>
  <div class="fees"><div>Setup<b>${esc(money(d.setup_fee, d.currency ?? 'GBP'))}</b></div><div>Monthly<b>${esc(money(d.monthly_fee, d.currency ?? 'GBP'))}</b></div></div>
  ${block('Proposed solution', d.solution)}${block('Scope', d.scope)}${block('Deliverables', d.deliverables)}${block('Integrations', d.integrations)}${block('Phases and timeline', d.phases)}${block('Additional usage costs', d.usage_costs)}${block('Payment terms', d.payment_terms)}${block('Expected value', d.expected_value)}${block('Assumptions', d.assumptions)}${block('Exclusions', d.exclusions)}${block('Acceptance criteria', d.acceptance_criteria)}
  <script>print()</script>`);
  win.document.close();
}

export function DealTab({ w }: { w: Workspace }) {
  const pid = w.prospect.id;
  return (
    <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Section title="Demonstrations" count={w.records.filter((r) => r.kind === 'demo').length} className="xl:col-span-2">
        <RecordList
          pid={pid} kind="demo" records={w.records.filter((r) => r.kind === 'demo')} fields={DEMO} addLabel="Add demo"
          emptyTitle="No demo planned" emptyHint="Use synthetic data only unless the client has authorised real data."
          summary={(r) => (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-medium">{r.title}</span>
              <Badge tone={STATUS_TONE[r.data.status] ?? 'grey'}>{humanize(r.data.status ?? 'not_started')}</Badge>
              {r.data.demo_url && <Badge tone="green">Has link</Badge>}
              {r.data.purpose && <span className="line-clamp-1 w-full text-[13px] text-muted">{r.data.purpose}</span>}
            </div>
          )}
        />
      </Section>
      <Section title="Proposals" count={w.records.filter((r) => r.kind === 'proposal').length}>
        <RecordList
          pid={pid} kind="proposal" records={w.records.filter((r) => r.kind === 'proposal')} fields={PROPOSAL} addLabel="Add proposal version"
          emptyTitle="No proposals" emptyHint="Each version is kept. Figures here are estimates until the deal is marked Won."
          summary={(r) => (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-medium">{r.title ?? 'Proposal'}</span>
              {r.data.version && <Badge>v{r.data.version}</Badge>}
              <Badge tone={STATUS_TONE[r.data.status] ?? 'grey'}>{humanize(r.data.status ?? 'draft')}</Badge>
              <span className="text-[13px] tabular-nums text-muted">{money(r.data.setup_fee, r.data.currency ?? 'GBP')} + {money(r.data.monthly_fee, r.data.currency ?? 'GBP')}/mo</span>
              <Button size="sm" variant="ghost" onClick={(e) => (e.stopPropagation(), printProposal(w, r))}><Printer className="size-3.5" />Print</Button>
            </div>
          )}
        />
      </Section>
      <Section title="Meetings" count={w.records.filter((r) => r.kind === 'meeting').length}>
        <RecordList
          pid={pid} kind="meeting" records={w.records.filter((r) => r.kind === 'meeting')} fields={MEETING} addLabel="Add meeting"
          emptyTitle="No meetings yet" emptyHint="Prepare the agenda before the call; add the summary and next steps after."
          summary={(r) => (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-medium">{r.title ?? 'Meeting'}</span>
              {r.data.date && <Badge>{fmtDate(r.data.date)}</Badge>}
              {r.data.summary && <span className="line-clamp-1 w-full text-[13px] text-muted">{r.data.summary}</span>}
            </div>
          )}
        />
      </Section>
    </div>
  );
}
