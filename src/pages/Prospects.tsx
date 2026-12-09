import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus, LayoutGrid, Rows3, ArrowUpDown, Building2 } from 'lucide-react';
import { api, useAction, useProspects } from '../lib/api';
import { Page } from '../components/Layout';
import { Badge, Button, Empty, ErrorBox, Field, Input, Loading, Modal, Progress, Select, cn, useRun } from '../components/ui';
import { CompanyAvatar, DueBadge, PriorityBadge, StageBadge } from '../components/bits';
import { PIPELINE_STAGES, PIPELINE_KEYS } from '../../shared/constants';
import { money, timeAgo } from '../lib/format';
import type { ProspectRow } from '../../shared/types';

type SortKey = 'id' | 'company_name' | 'stage' | 'priority' | 'qualification_score' | 'progress' | 'next_task_due' | 'estimated_setup_fee' | 'last_activity_at';
const PRI: Record<string, number> = { high: 0, medium: 1, low: 2 };

export function NewProspectModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [f, setF] = useState({ company_name: '', website: '', industry: '', city: '', country: 'United Kingdom', priority: 'medium' });
  const nav = useNavigate();
  const run = useRun();
  const create = useAction((body: typeof f) => api('/prospects', { body }));
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New prospect"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            loading={create.isPending}
            disabled={!f.company_name.trim()}
            onClick={async () => {
              const w = await run(() => create.mutateAsync(f), 'Prospect created');
              if (w) {
                onClose();
                nav(`/p/${w.prospect.id}`);
              }
            }}
          >
            Create
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Company name" className="col-span-2">
          <Input autoFocus value={f.company_name} onChange={(e) => setF({ ...f, company_name: e.target.value })} />
        </Field>
        <Field label="Website" className="col-span-2" hint="Used to stop duplicates.">
          <Input value={f.website} placeholder="https://" onChange={(e) => setF({ ...f, website: e.target.value })} />
        </Field>
        <Field label="Industry">
          <Input value={f.industry} onChange={(e) => setF({ ...f, industry: e.target.value })} list="industries" />
        </Field>
        <Field label="Priority">
          <Select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </Select>
        </Field>
        <Field label="City">
          <Input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} />
        </Field>
        <Field label="Country">
          <Input value={f.country} onChange={(e) => setF({ ...f, country: e.target.value })} />
        </Field>
      </div>
      <p className="mt-3 text-xs text-muted">The prospect gets the next permanent ID and the standard 15-stage journey, which you can edit.</p>
    </Modal>
  );
}

export function ProspectsPage() {
  const [archived, setArchived] = useState(false);
  const { data, isLoading, error } = useProspects(archived);
  const [q, setQ] = useState('');
  const [stage, setStage] = useState('');
  const [priority, setPriority] = useState('');
  const [industry, setIndustry] = useState('');
  const [flag, setFlag] = useState('');
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: 'id', dir: 1 });
  const [view, setView] = useState<'table' | 'cards'>(() => (localStorage.getItem('pview') as 'table') ?? 'table');
  const [creating, setCreating] = useState(false);

  const industries = useMemo(() => [...new Set((data ?? []).map((p) => p.industry).filter(Boolean))] as string[], [data]);
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = (data ?? []).filter(
      (p) =>
        (!needle || [p.id, p.company_name, p.domain, p.city, p.area, p.industry, p.primary_contact, ...(p.tags ?? [])].some((v) => v?.toLowerCase().includes(needle))) &&
        (!stage || p.stage === stage) &&
        (!priority || p.priority === priority) &&
        (!industry || p.industry === industry) &&
        (!flag || (flag === 'overdue' ? p.overdue_count > 0 : flag === 'replied' ? p.has_reply : flag === 'opted_out' ? p.opted_out : true)),
    );
    const val = (p: ProspectRow): any =>
      sort.k === 'priority' ? PRI[p.priority] : sort.k === 'stage' ? PIPELINE_KEYS.indexOf(p.stage as never) : sort.k === 'next_task_due' ? p.next_task_due ?? '9999' : (p as any)[sort.k] ?? '';
    return list.sort((a, b) => (val(a) < val(b) ? -sort.dir : val(a) > val(b) ? sort.dir : 0));
  }, [data, q, stage, priority, industry, flag, sort]);

  const Th = ({ k, children, className }: { k: SortKey; children: React.ReactNode; className?: string }) => (
    <th className={cn('px-3 py-2 text-left text-[11px] font-medium uppercase tracking-wide text-muted', className)}>
      <button className="inline-flex items-center gap-1 hover:text-fg" onClick={() => setSort({ k, dir: sort.k === k ? (-sort.dir as 1 | -1) : 1 })}>
        {children}
        <ArrowUpDown className={cn('size-3', sort.k === k ? 'opacity-100' : 'opacity-30')} />
      </button>
    </th>
  );

  return (
    <Page
      title="Prospects"
      subtitle={data ? `${rows.length} of ${data.length}${archived ? ' archived' : ''}` : undefined}
      wide
      actions={
        <>
          <div className="flex rounded-md border border-line p-0.5">
            {(['table', 'cards'] as const).map((v) => (
              <button key={v} onClick={() => (setView(v), localStorage.setItem('pview', v))} className={cn('rounded p-1 text-muted', view === v && 'bg-surface-2 text-fg')} aria-label={v}>
                {v === 'table' ? <Rows3 className="size-4" /> : <LayoutGrid className="size-4" />}
              </button>
            ))}
          </div>
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus className="size-4" /> New prospect
          </Button>
        </>
      }
    >
      <div className="mb-3 flex flex-wrap gap-2">
        <Input className="w-56" placeholder="Search name, ID, city, contact, tag…" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select className="w-40" value={stage} onChange={(e) => setStage(e.target.value)}>
          <option value="">All stages</option>
          {PIPELINE_STAGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
        <Select className="w-32" value={priority} onChange={(e) => setPriority(e.target.value)}>
          <option value="">Any priority</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </Select>
        {industries.length > 1 && (
          <Select className="w-52" value={industry} onChange={(e) => setIndustry(e.target.value)}>
            <option value="">All industries</option>
            {industries.map((i) => <option key={i}>{i}</option>)}
          </Select>
        )}
        <Select className="w-36" value={flag} onChange={(e) => setFlag(e.target.value)}>
          <option value="">No flag filter</option>
          <option value="overdue">Has overdue tasks</option>
          <option value="replied">Has replied</option>
          <option value="opted_out">Opted out</option>
        </Select>
        <label className="ml-auto flex items-center gap-1.5 text-xs text-muted">
          <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Show archived
        </label>
      </div>
      <datalist id="industries">{industries.map((i) => <option key={i} value={i} />)}</datalist>

      {isLoading && <Loading />}
      <ErrorBox error={error} />
      {data && rows.length === 0 && (
        <Empty icon={Building2} title={data.length ? 'No prospects match these filters' : 'No prospects yet'} hint={data.length ? undefined : 'Create one, or import a JSON file from ChatGPT.'} action={!data.length && <Link to="/import"><Button>Import JSON</Button></Link>} />
      )}

      {rows.length > 0 && view === 'table' && (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full min-w-[1000px] text-[13px]">
            <thead className="border-b border-line bg-surface">
              <tr>
                <Th k="id">ID</Th>
                <Th k="company_name">Company</Th>
                <Th k="stage">Stage</Th>
                <Th k="priority">Priority</Th>
                <Th k="qualification_score">Fit</Th>
                <Th k="progress">Progress</Th>
                <Th k="next_task_due">Next action</Th>
                <Th k="estimated_setup_fee" className="text-right">Value</Th>
                <Th k="last_activity_at">Activity</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((p) => (
                <tr key={p.id} className="hover:bg-surface">
                  <td className="px-3 py-2 font-mono text-xs text-muted">{p.id}</td>
                  <td className="px-3 py-2">
                    <Link to={`/p/${p.id}`} className="flex items-center gap-2">
                      <CompanyAvatar name={p.company_name} website={p.website} size={24} />
                      <div className="min-w-0">
                        <div className="truncate font-medium">{p.company_name}</div>
                        <div className="truncate text-xs text-muted">{[p.industry, p.area ?? p.city].filter(Boolean).join(' · ')}{p.primary_contact ? ` · ${p.primary_contact}` : ''}</div>
                      </div>
                    </Link>
                  </td>
                  <td className="px-3 py-2">
                    <StageBadge stage={p.stage} />
                    {p.has_reply ? <Badge tone="green" className="ml-1">Replied</Badge> : null}
                    {p.opted_out ? <Badge tone="red" className="ml-1">Opted out</Badge> : null}
                  </td>
                  <td className="px-3 py-2"><PriorityBadge p={p.priority} /></td>
                  <td className="px-3 py-2 tabular-nums">{p.qualification_score ?? '—'}</td>
                  <td className="px-3 py-2">
                    <div className="flex w-24 items-center gap-2">
                      <Progress value={p.progress} />
                      <span className="text-xs tabular-nums text-muted">{p.progress}%</span>
                    </div>
                  </td>
                  <td className="max-w-72 px-3 py-2">
                    {p.next_task_title ? (
                      <Link to={`/p/${p.id}/plan?task=${p.next_task_id}`} className="flex items-center gap-1.5 hover:underline">
                        <span className="truncate">{p.next_task_title}</span>
                        <DueBadge date={p.next_task_due} />
                      </Link>
                    ) : (
                      <span className="text-muted">{p.next_action_note ?? '—'}</span>
                    )}
                    {p.overdue_count > 0 && <Badge tone="red" className="mt-0.5">{p.overdue_count} overdue</Badge>}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {p.estimated_setup_fee || p.estimated_monthly_fee ? (
                      <>
                        {money(p.estimated_setup_fee, p.currency)}
                        <div className="text-xs text-muted">+{money(p.estimated_monthly_fee, p.currency)}/mo</div>
                      </>
                    ) : '—'}
                  </td>
                  <td className="px-3 py-2 text-xs text-muted">{timeAgo(p.last_interaction_at ?? p.last_activity_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {rows.length > 0 && view === 'cards' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((p) => (
            <Link key={p.id} to={`/p/${p.id}`} className="space-y-2.5 rounded-lg border border-line p-3 hover:bg-surface">
              <div className="flex items-center gap-2">
                <CompanyAvatar name={p.company_name} website={p.website} />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{p.company_name}</div>
                  <div className="truncate text-xs text-muted">{p.id} · {[p.industry, p.area ?? p.city].filter(Boolean).join(' · ')}</div>
                </div>
                <PriorityBadge p={p.priority} />
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <StageBadge stage={p.stage} />
                {p.qualification_score != null && <Badge>Fit {p.qualification_score}</Badge>}
                {(p.tags ?? []).slice(0, 3).map((t) => <Badge key={t}>{t}</Badge>)}
              </div>
              <div className="flex items-center gap-2">
                <Progress value={p.progress} />
                <span className="text-xs tabular-nums text-muted">{p.progress}%</span>
              </div>
              <div className="flex items-center gap-1.5 text-[13px]">
                <span className="text-muted">Next:</span>
                <span className="truncate">{p.next_task_title ?? p.next_action_note ?? '—'}</span>
                <DueBadge date={p.next_task_due} />
              </div>
            </Link>
          ))}
        </div>
      )}
      <NewProspectModal open={creating} onClose={() => setCreating(false)} />
    </Page>
  );
}
