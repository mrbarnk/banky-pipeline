import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Upload, FileJson, ChevronDown, ChevronRight, ShieldCheck, AlertTriangle, X, CheckCircle2 } from 'lucide-react';
import { api, useAction } from '../lib/api';
import { Badge, Button, Textarea, cn, useToast } from './ui';

const show = (v: unknown) => (v === null || v === undefined ? '∅' : typeof v === 'object' ? JSON.stringify(v) : String(v));

type Item = { key: string; name: string; text: string; plan?: any; error?: string; approve: Set<string>; applied?: boolean };

function PlanCard({ p, approve, onToggle, alsoIn }: { p: any; approve: Set<string>; onToggle: (key: string, on: boolean) => void; alsoIn?: string }) {
  const [open, setOpen] = useState(p.action === 'blocked' || p.conflicts.length > 0);
  const tone = p.action === 'create' ? 'green' : p.action === 'update' ? 'blue' : p.action === 'blocked' ? 'red' : 'grey';
  return (
    <div className="rounded-lg border border-line">
      <button onClick={() => setOpen(!open)} className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2.5 text-left hover:bg-surface">
        {open ? <ChevronDown className="size-4 text-muted" /> : <ChevronRight className="size-4 text-muted" />}
        <span className="font-mono text-xs text-muted">{p.id}</span>
        <span className="min-w-0 flex-1 truncate font-medium">{p.company_name}</span>
        <span className="flex flex-wrap gap-1">
          <Badge tone={tone}>{p.action === 'create' ? 'New' : p.action === 'update' ? 'Update' : p.action === 'blocked' ? 'Blocked' : 'No changes'}</Badge>
          {p.created.length > 0 && <Badge tone="green">+{p.created.length}</Badge>}
          {p.updated.length > 0 && <Badge tone="blue">{p.updated.length} changed</Badge>}
          {p.protected.length > 0 && <Badge tone="violet">{p.protected.length} protected</Badge>}
          {p.conflicts.length > 0 && <Badge tone="amber">{p.conflicts.length} to approve</Badge>}
          {alsoIn && <Badge tone="amber" title={`Also in ${alsoIn}. Files are applied in order and merged, never duplicated.`}>Also in {alsoIn}</Badge>}
        </span>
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
                  <input type="checkbox" className="mt-0.5" checked={approve.has(c.key)} onChange={(e) => onToggle(c.key, e.target.checked)} />
                  <span className="min-w-0 break-words">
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
                <div key={i} className="break-words py-0.5">
                  <span className="text-muted">{u.collection} {u.label} ·</span> {u.field}: <span className="text-muted line-through">{show(u.from)}</span> → {show(u.to)}
                </div>
              ))}
            </div>
          )}
          {p.protected.length > 0 && (
            <div>
              <div className="mb-1 flex items-center gap-1 text-xs font-medium text-muted"><ShieldCheck className="size-3.5" />Kept as they are</div>
              {p.protected.map((x: any, i: number) => (
                <div key={i} className="py-0.5 text-muted">{x.collection} {x.label}{x.field ? ` · ${x.field}` : ''}: {x.reason}</div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const parse = (text: string) => {
  try {
    return JSON.parse(text);
  } catch (e: any) {
    throw new Error(`Not valid JSON: ${e.message}`);
  }
};
const blocked = (plan: any) => plan && (plan.errors.length > 0 || plan.prospects.some((p: any) => p.errors.length));
const nothingToDo = (plan: any) => plan && (plan.already_applied || plan.prospects.every((p: any) => p.action === 'unchanged'));

/**
 * Upload one or more JSON files (or paste), preview every change, then apply them all.
 * Each file is applied atomically on its own; files with errors are skipped.
 */
export function ImportPanel({ compact, onApplied }: { compact?: boolean; onApplied?: () => void }) {
  const [items, setItems] = useState<Item[]>([]);
  const [paste, setPaste] = useState('');
  const [showPaste, setShowPaste] = useState(!compact);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const commit = useAction((body: any) => api('/import/commit', { body }));

  const previewOne = async (it: Item): Promise<Item> => {
    try {
      const plan = await api('/import/preview', { body: { payload: parse(it.text), approve: [...it.approve] } });
      return { ...it, plan, error: undefined };
    } catch (e: any) {
      const details = Array.isArray(e?.details) ? `: ${e.details.slice(0, 5).join('; ')}` : '';
      return { ...it, plan: undefined, error: `${e?.message ?? 'Could not read file'}${details}` };
    }
  };
  const addTexts = async (entries: { name: string; text: string }[]) => {
    setBusy(true);
    const fresh = entries.map((e, i) => ({ key: `${Date.now()}-${i}-${e.name}`, name: e.name, text: e.text, approve: new Set<string>() }));
    const previewed = await Promise.all(fresh.map(previewOne));
    setItems((cur) => [...cur, ...previewed]);
    setBusy(false);
  };
  const addFiles = async (files: FileList | File[]) => {
    const list = [...files].filter((f) => /\.json$/i.test(f.name) || f.type === 'application/json');
    if (!list.length) return toast('Choose .json files', 'error');
    await addTexts(await Promise.all(list.map(async (f) => ({ name: f.name, text: await f.text() }))));
  };
  const toggle = async (key: string, approveKey: string, on: boolean) => {
    const it = items.find((x) => x.key === key)!;
    const approve = new Set(it.approve);
    on ? approve.add(approveKey) : approve.delete(approveKey);
    const next = await previewOne({ ...it, approve });
    setItems((cur) => cur.map((x) => (x.key === key ? next : x)));
  };

  const ready = items.filter((it) => it.plan && !it.applied && !blocked(it.plan) && !nothingToDo(it.plan));
  const applyAll = async () => {
    setBusy(true);
    let ok = 0;
    const done: Item[] = [];
    for (const it of items) {
      if (!ready.includes(it)) {
        done.push(it);
        continue;
      }
      try {
        const r = await commit.mutateAsync({ payload: parse(it.text), approve: [...it.approve] });
        done.push({ ...it, plan: r, applied: true });
        ok++;
      } catch (e: any) {
        done.push({ ...it, error: e?.message ?? 'Import failed' });
      }
    }
    setItems(done);
    setBusy(false);
    if (ok) {
      toast(`${ok} file${ok === 1 ? '' : 's'} imported`);
      onApplied?.();
    }
  };

  const fileOf = (id: string, except: string) => items.find((x) => x.key !== except && !x.applied && x.plan?.prospects?.some((p: any) => p.id === id))?.name;
  const ids = (action: string) => new Set(ready.flatMap((it) => it.plan.prospects.filter((p: any) => p.action === action).map((p: any) => p.id)));
  const newIds = ids('create');
  const newCount = newIds.size;
  const updCount = [...ids('update')].filter((id) => !newIds.has(id)).length;

  return (
    <div className="space-y-3">
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => (e.preventDefault(), addFiles(e.dataTransfer.files))}
        className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-line px-4 py-6 text-center"
      >
        <Upload className="size-5 text-muted" />
        <div className="text-[13px]">Upload research files from ChatGPT or Claude</div>
        <div className="text-xs text-muted">One or many .json files: single prospects or batches. You'll see a preview before anything is saved.</div>
        <div className="flex flex-wrap justify-center gap-2 pt-1">
          <Button variant="primary" onClick={() => fileRef.current?.click()} loading={busy}>
            <Upload className="size-4" /> Choose files
          </Button>
          {!showPaste && <Button variant="ghost" onClick={() => setShowPaste(true)}>Paste JSON instead</Button>}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {showPaste && (
        <div className="space-y-2">
          <Textarea className="h-32 font-mono text-xs" placeholder='{ "schema_version": "1.0", "import_id": "…", "prospect": { … } }' value={paste} onChange={(e) => setPaste(e.target.value)} />
          <Button disabled={!paste.trim()} loading={busy} onClick={() => addTexts([{ name: 'Pasted JSON', text: paste }]).then(() => setPaste(''))}>
            <FileJson className="size-4" /> Preview pasted JSON
          </Button>
        </div>
      )}

      {items.length > 0 && (
        <div className="space-y-4">
          {items.map((it) => (
            <div key={it.key} className="space-y-2">
              <div className="flex items-center gap-2 text-[13px]">
                <FileJson className="size-4 shrink-0 text-muted" />
                <span className="min-w-0 flex-1 truncate font-medium">{it.name}</span>
                {it.applied ? (
                  <Badge tone="green"><CheckCircle2 className="size-3" />Imported</Badge>
                ) : it.error ? (
                  <Badge tone="red">Error</Badge>
                ) : it.plan?.already_applied ? (
                  <Badge>Already imported</Badge>
                ) : blocked(it.plan) ? (
                  <Badge tone="red">Has errors</Badge>
                ) : nothingToDo(it.plan) ? (
                  <Badge>Up to date</Badge>
                ) : (
                  <Badge tone="blue">Ready</Badge>
                )}
                {!it.applied && (
                  <button className="rounded p-1 text-muted hover:bg-surface" onClick={() => setItems((c) => c.filter((x) => x.key !== it.key))} aria-label="Remove file">
                    <X className="size-4" />
                  </button>
                )}
              </div>
              {it.error && <div className="rounded-md bg-red-50 p-2 text-xs text-red-700 dark:bg-red-950 dark:text-red-300">{it.error}</div>}
              {it.plan?.already_applied && !it.applied && <div className="text-xs text-muted">This file (import_id {it.plan.import_id}) was imported before. Nothing will change.</div>}
              {it.plan?.errors?.map((e: string, i: number) => <div key={i} className="text-xs text-red-600">✕ {e}</div>)}
              {it.plan?.prospects?.length > 0 && (
                <div className={cn('space-y-1.5', it.applied && 'opacity-80')}>
                  {it.plan.prospects.map((p: any) =>
                    it.applied ? (
                      <Link key={p.id} to={`/p/${p.id}`} className="flex items-center gap-2 rounded-md border border-line px-3 py-2 text-[13px] hover:bg-surface">
                        <span className="font-mono text-xs text-muted">{p.id}</span>
                        <span className="min-w-0 flex-1 truncate">{p.company_name}</span>
                        <Badge tone={p.action === 'create' ? 'green' : p.action === 'update' ? 'blue' : 'grey'}>{p.action === 'create' ? 'Added' : p.action === 'update' ? 'Updated' : 'Unchanged'}</Badge>
                      </Link>
                    ) : (
                      <PlanCard key={p.id} p={p} approve={it.approve} alsoIn={fileOf(p.id, it.key)} onToggle={(k, on) => toggle(it.key, k, on)} />
                    ),
                  )}
                </div>
              )}
            </div>
          ))}

          <div className="sticky bottom-0 -mx-1 flex flex-wrap items-center gap-3 border-t border-line bg-bg px-1 py-3">
            <Button variant="primary" disabled={!ready.length} loading={busy} onClick={applyAll}>
              Apply {ready.length > 1 ? `${ready.length} files` : 'import'}
            </Button>
            <span className="text-xs text-muted">
              {ready.length ? (
                `${newCount} new, ${updCount} updated. Each file is saved in full or not at all.`
              ) : items.some((it) => blocked(it.plan) || it.error) ? (
                <span className="inline-flex items-center gap-1 text-red-600"><AlertTriangle className="size-3.5" />Fix or remove files with errors.</span>
              ) : (
                'Nothing left to apply.'
              )}
            </span>
            {items.every((it) => it.applied || !ready.includes(it)) && items.length > 0 && (
              <Button variant="ghost" className="ml-auto" onClick={() => setItems([])}>Clear</Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
