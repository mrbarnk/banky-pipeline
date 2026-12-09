import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Upload, FileJson, Download, ChevronDown, ChevronRight, ShieldCheck, AlertTriangle } from 'lucide-react';
import { api, download, useAction } from '../lib/api';
import { Page } from '../components/Layout';
import { Badge, Button, CopyButton, ErrorBox, Section, Textarea, cn, useRun } from '../components/ui';
import { SCHEMA_GUIDE } from '../../shared/prompts';
import { timeAgo } from '../lib/format';

const show = (v: unknown) => (v === null || v === undefined ? '∅' : typeof v === 'object' ? JSON.stringify(v) : String(v));

function PlanCard({ p, approve, setApprove }: { p: any; approve: Set<string>; setApprove: (s: Set<string>) => void }) {
  const [open, setOpen] = useState(p.action === 'blocked' || p.conflicts.length > 0);
  const tone = p.action === 'create' ? 'green' : p.action === 'update' ? 'blue' : p.action === 'blocked' ? 'red' : 'grey';
  return (
    <div className="rounded-lg border border-line">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-surface">
        {open ? <ChevronDown className="size-4 text-muted" /> : <ChevronRight className="size-4 text-muted" />}
        <span className="font-mono text-xs text-muted">{p.id}</span>
        <span className="min-w-0 flex-1 truncate font-medium">{p.company_name}</span>
        <Badge tone={tone}>{p.action === 'create' ? 'New' : p.action === 'update' ? 'Update' : p.action === 'blocked' ? 'Blocked' : 'No changes'}</Badge>
        {p.created.length > 0 && <Badge tone="green">+{p.created.length} new</Badge>}
        {p.updated.length > 0 && <Badge tone="blue">{p.updated.length} changed</Badge>}
        {p.unchanged > 0 && <Badge>{p.unchanged} unchanged</Badge>}
        {p.protected.length > 0 && <Badge tone="violet">{p.protected.length} protected</Badge>}
        {p.conflicts.length > 0 && <Badge tone="amber">{p.conflicts.length} need approval</Badge>}
      </button>
      {open && (
        <div className="space-y-3 border-t border-line px-3 py-3 text-[13px]">
          {p.errors.map((e: string, i: number) => <div key={i} className="text-red-600">✕ {e}</div>)}
          {p.warnings.map((w: string, i: number) => <div key={i} className="text-amber-600">⚠ {w}</div>)}
          {p.conflicts.length > 0 && (
            <div>
              <div className="mb-1 text-xs font-medium text-muted">Needs your approval (skipped unless ticked)</div>
              {p.conflicts.map((c: any) => (
                <label key={c.key} className="flex items-start gap-2 rounded px-1 py-1 hover:bg-surface">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={approve.has(c.key)}
                    onChange={(e) => {
                      const s = new Set(approve);
                      e.target.checked ? s.add(c.key) : s.delete(c.key);
                      setApprove(s);
                    }}
                  />
                  <span>
                    <span className="font-medium">{c.label}</span> · {c.field}: <span className="text-muted line-through">{show(c.from)}</span> → {show(c.to)}
                    <div className="text-xs text-amber-600">{c.reason}</div>
                  </span>
                </label>
              ))}
            </div>
          )}
          {p.created.length > 0 && (
            <div>
              <div className="mb-1 text-xs font-medium text-muted">New records</div>
              <div className="flex flex-wrap gap-1">{p.created.map((c: any) => <Badge key={c.id} tone="green">{c.collection}: {c.label}</Badge>)}</div>
            </div>
          )}
          {p.updated.length > 0 && (
            <div>
              <div className="mb-1 text-xs font-medium text-muted">Changes</div>
              {p.updated.map((u: any, i: number) => (
                <div key={i} className="truncate py-0.5">
                  <span className="text-muted">{u.collection} {u.label} ·</span> {u.field}: <span className="text-muted line-through">{show(u.from)}</span> → {show(u.to)}
                </div>
              ))}
            </div>
          )}
          {p.protected.length > 0 && (
            <div>
              <div className="mb-1 flex items-center gap-1 text-xs font-medium text-muted"><ShieldCheck className="size-3.5" />Kept as they are</div>
              {p.protected.map((x: any, i: number) => (
                <div key={i} className="py-0.5 text-muted">{x.collection} {x.label}{x.field ? ` · ${x.field}` : ''} — {x.reason}</div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ImportPage() {
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [plan, setPlan] = useState<any>(null);
  const [err, setErr] = useState<unknown>(null);
  const [approve, setApprove] = useState<Set<string>>(new Set());
  const fileRef = useRef<HTMLInputElement>(null);
  const run = useRun();
  const history = useQuery({ queryKey: ['imports'], queryFn: () => api<any[]>('/imports') });
  const commit = useAction((body: any) => api('/import/commit', { body }));

  const parsed = () => {
    try {
      return JSON.parse(text);
    } catch (e: any) {
      throw new Error(`Not valid JSON: ${e.message}`);
    }
  };
  const preview = async (approvals = approve) => {
    setErr(null);
    try {
      setPlan(await api('/import/preview', { body: { payload: parsed(), approve: [...approvals] } }));
    } catch (e) {
      setPlan(null);
      setErr(e);
    }
  };
  const loadFile = async (f: File) => {
    setFileName(f.name);
    setText(await f.text());
    setPlan(null);
    setApprove(new Set());
  };
  const blocked = plan && (plan.errors.length || plan.prospects.some((p: any) => p.errors.length));
  const nothing = plan && !plan.already_applied && plan.prospects.every((p: any) => p.action === 'unchanged');

  return (
    <Page title="Import / Export" subtitle="Bring in research from ChatGPT or Claude, and take your data out.">
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1fr_300px]">
        <div className="space-y-4">
          <Section title="Import JSON">
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer.files[0];
                if (f) loadFile(f);
              }}
              className="rounded-lg border border-dashed border-line p-4"
            >
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <Button onClick={() => fileRef.current?.click()}>
                  <Upload className="size-4" /> Choose file
                </Button>
                <span className="text-xs text-muted">{fileName || 'or drop a .json file here, or paste below'}</span>
                <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => e.target.files?.[0] && loadFile(e.target.files[0])} />
              </div>
              <Textarea
                className="h-40 font-mono text-xs"
                placeholder='{ "schema_version": "1.0", "import_id": "…", "prospect": { … } }'
                value={text}
                onChange={(e) => (setText(e.target.value), setPlan(null), setFileName(''))}
              />
              <div className="mt-2 flex gap-2">
                <Button variant="primary" disabled={!text.trim()} onClick={() => (setApprove(new Set()), preview(new Set()))}>
                  <FileJson className="size-4" /> Preview import
                </Button>
                {(text || plan) && <Button variant="ghost" onClick={() => (setText(''), setPlan(null), setErr(null), setFileName(''))}>Clear</Button>}
              </div>
            </div>
            <ErrorBox error={err} />
          </Section>

          {plan && (
            <Section title="Preview — nothing has been saved yet">
              {plan.already_applied && <div className="rounded-md bg-surface p-3 text-[13px]">This file (import_id <code>{plan.import_id}</code>) was already imported. Importing it again changes nothing.</div>}
              {plan.errors.map((e: string, i: number) => <div key={i} className="text-[13px] text-red-600">✕ {e}</div>)}
              <div className="space-y-2">
                {plan.prospects.map((p: any) => <PlanCard key={p.id} p={p} approve={approve} setApprove={(s) => (setApprove(s), preview(s))} />)}
              </div>
              {!plan.already_applied && (
                <div className="flex items-center gap-3 pt-1">
                  <Button
                    variant="primary"
                    disabled={!!blocked || nothing}
                    loading={commit.isPending}
                    onClick={async () => {
                      const r = await run(() => commit.mutateAsync({ payload: parsed(), approve: [...approve] }), 'Import applied');
                      if (r) {
                        setPlan({ ...r, already_applied: true });
                        history.refetch();
                      }
                    }}
                  >
                    Apply import
                  </Button>
                  {blocked ? (
                    <span className="flex items-center gap-1 text-xs text-red-600"><AlertTriangle className="size-3.5" />Fix the errors in the file first.</span>
                  ) : nothing ? (
                    <span className="text-xs text-muted">Everything in this file is already up to date.</span>
                  ) : (
                    <span className="text-xs text-muted">Applied in one step: either everything goes in, or nothing does.</span>
                  )}
                </div>
              )}
              {plan.applied && (
                <div className="flex flex-wrap gap-2 text-[13px]">
                  Imported:{' '}
                  {plan.prospects.map((p: any) => (
                    <Link key={p.id} to={`/p/${p.id}`} className="text-accent hover:underline">{p.id} {p.company_name}</Link>
                  ))}
                </div>
              )}
            </Section>
          )}

          <Section title="Import history">
            <div className="divide-y divide-line rounded-lg border border-line">
              {(history.data ?? []).length === 0 && <div className="p-3 text-xs text-muted">No imports yet.</div>}
              {(history.data ?? []).map((h) => (
                <div key={h.import_id} className="flex items-center gap-2 px-3 py-2 text-[13px]">
                  <code className="min-w-0 flex-1 truncate text-xs">{h.import_id}</code>
                  <span className="text-xs text-muted">{h.summary.map((s: any) => `${s.id} ${s.action}`).join(', ')}</span>
                  <span className="w-16 text-right text-xs text-muted">{timeAgo(h.created_at)}</span>
                </div>
              ))}
            </div>
          </Section>
        </div>

        <div className="space-y-6">
          <Section title="Export">
            <div className="space-y-2 text-[13px] text-muted">
              <p>Everything as one JSON file in the same format as imports, so it can be re-imported or given to an AI assistant.</p>
              <Button onClick={() => run(async () => download(`banky-pipeline-${new Date().toISOString().slice(0, 10)}.json`, await api('/export')), 'Export downloaded')}>
                <Download className="size-4" /> Export all prospects
              </Button>
              <p className="text-xs">Single prospects export from their workspace. For a full database backup see Settings.</p>
            </div>
          </Section>
          <Section title="Format for ChatGPT / Claude">
            <p className="text-[13px] text-muted">Paste this into a chat so the assistant returns files this app can import.</p>
            <CopyButton text={SCHEMA_GUIDE} label="Copy format instructions" variant="secondary" />
            <ul className={cn('list-disc space-y-1 pl-4 text-xs text-muted')}>
              <li>Prospects match by ID (e.g. UK-007), or by website domain if no ID is given.</li>
              <li>Records keep their IDs; missing fields are left alone; nothing is ever deleted.</li>
              <li>Sent messages, completed tasks and do-not-contact flags are protected.</li>
              <li>Moving a deal backwards or overwriting your own edits needs your tick.</li>
              <li>The same import_id twice is ignored.</li>
            </ul>
          </Section>
        </div>
      </div>
    </Page>
  );
}
