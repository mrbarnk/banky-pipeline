import { lazy, Suspense, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';
import { api, useAction } from '../../lib/api';
import { Button, Empty, Field, Input, Modal, Select, Textarea, cn, useConfirm, useRun, CopyButton } from '../../components/ui';
import { ExtLink } from '../../components/bits';
import { fmtDate, humanize } from '../../lib/format';
import type { Rec } from '../../../shared/types';

const Mermaid = lazy(() => import('./Mermaid'));

export type FieldSpec = {
  key: string;
  label: string;
  type?: 'text' | 'textarea' | 'url' | 'date' | 'number' | 'select' | 'list' | 'json' | 'code' | 'mermaid';
  options?: readonly (string | readonly [string, string])[];
  half?: boolean;
  hint?: string;
};

const get = (r: Rec | null, key: string) => (key === 'title' ? r?.title : r?.data?.[key]);

function toForm(spec: FieldSpec, v: any): string {
  if (v === undefined || v === null) return '';
  if (spec.type === 'list') return Array.isArray(v) ? v.join('\n') : String(v);
  if (spec.type === 'json') return typeof v === 'string' ? v : JSON.stringify(v, null, 2);
  return String(v);
}
function fromForm(spec: FieldSpec, s: string): unknown {
  if (spec.type === 'list') return s.split('\n').map((x) => x.trim()).filter(Boolean);
  if (spec.type === 'number') return s.trim() === '' ? null : Number(s);
  if (spec.type === 'json') {
    if (!s.trim()) return null;
    try {
      return JSON.parse(s);
    } catch {
      throw new Error(`“${spec.label}” is not valid JSON`);
    }
  }
  return s.trim() === '' ? null : s;
}

export function RenderValue({ spec, v }: { spec: FieldSpec; v: any }) {
  if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) return null;
  switch (spec.type) {
    case 'url':
      return <ExtLink href={String(v)} />;
    case 'date':
      return <>{fmtDate(String(v))}</>;
    case 'list':
      return Array.isArray(v) ? (
        <ul className="list-disc space-y-0.5 pl-4">{v.map((x, i) => <li key={i}>{typeof x === 'object' ? JSON.stringify(x) : String(x)}</li>)}</ul>
      ) : <>{String(v)}</>;
    case 'json':
      return Array.isArray(v) && v.every((x) => x && typeof x === 'object') ? (
        <ul className="space-y-1">{v.map((x, i) => <li key={i} className="rounded bg-surface px-2 py-1 text-xs">{Object.entries(x).map(([k, val]) => <div key={k}><span className="text-muted">{humanize(k)}:</span> {String(val)}</div>)}</li>)}</ul>
      ) : <pre className="overflow-x-auto rounded bg-surface p-2 text-xs">{JSON.stringify(v, null, 2)}</pre>;
    case 'code':
      return (
        <div className="relative">
          <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded bg-surface p-2 font-mono text-xs">{String(v)}</pre>
          <div className="absolute right-1 top-1"><CopyButton text={String(v)} size="icon" /></div>
        </div>
      );
    case 'mermaid':
      return (
        <Suspense fallback={<div className="text-xs text-muted">Loading diagram…</div>}>
          <Mermaid code={String(v)} />
        </Suspense>
      );
    case 'select': {
      const opt = spec.options?.find((o) => (Array.isArray(o) ? o[0] : o) === v);
      return <>{Array.isArray(opt) ? opt[1] : humanize(String(v))}</>;
    }
    default:
      return <span className="whitespace-pre-wrap">{typeof v === 'object' ? JSON.stringify(v) : String(v)}</span>;
  }
}

export function RecordForm({ fields, initial, onSubmit, onCancel, saving }: { fields: FieldSpec[]; initial: Rec | null; onSubmit: (title: string | null, data: Record<string, unknown>) => void; onCancel: () => void; saving?: boolean }) {
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.key, toForm(f, get(initial, f.key))])));
  const [err, setErr] = useState('');
  const submit = () => {
    try {
      const data: Record<string, unknown> = {};
      let title: string | null = null;
      for (const f of fields) {
        const v = fromForm(f, vals[f.key] ?? '');
        if (f.key === 'title') title = (v as string) ?? null;
        else data[f.key] = v;
      }
      setErr('');
      onSubmit(title, data);
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        {fields.map((f) => {
          const v = vals[f.key] ?? '';
          const set = (x: string) => setVals((s) => ({ ...s, [f.key]: x }));
          const control =
            f.type === 'select' ? (
              <Select value={v} onChange={(e) => set(e.target.value)}>
                <option value="">—</option>
                {f.options?.map((o) => {
                  const [k, l] = Array.isArray(o) ? o : [o, humanize(o as string)];
                  return <option key={k} value={k}>{l}</option>;
                })}
              </Select>
            ) : ['textarea', 'list', 'json', 'code', 'mermaid'].includes(f.type ?? '') ? (
              <Textarea value={v} onChange={(e) => set(e.target.value)} className={cn(['json', 'code', 'mermaid'].includes(f.type!) && 'font-mono text-xs', f.type === 'code' && 'min-h-40')} placeholder={f.type === 'list' ? 'One per line' : undefined} />
            ) : (
              <Input type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} value={v} onChange={(e) => set(e.target.value)} />
            );
          return (
            <Field key={f.key} label={f.label} hint={f.hint} className={f.half ? 'col-span-1' : 'col-span-2'}>
              {control}
            </Field>
          );
        })}
      </div>
      {err && <div className="text-xs text-red-600">{err}</div>}
      <div className="flex justify-end gap-2 border-t border-line pt-3">
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="primary" onClick={submit} loading={saving}>Save</Button>
      </div>
    </div>
  );
}

export function useRecordActions(pid: string) {
  const run = useRun();
  const confirm = useConfirm();
  const save = useAction(({ id, ...body }: { id?: string; kind: string; title: string | null; data: Record<string, unknown> }) =>
    api(`/prospects/${pid}/records${id ? `/${id}` : ''}`, { method: id ? 'PATCH' : 'POST', body }),
  );
  const del = useAction((id: string) => api(`/records/${id}`, { method: 'DELETE' }));
  return {
    save: (body: { id?: string; kind: string; title: string | null; data: Record<string, unknown> }) => run(() => save.mutateAsync(body), 'Saved'),
    saving: save.isPending,
    remove: async (r: Rec) => {
      if (await confirm({ title: 'Delete this?', body: `“${r.title ?? humanize(r.kind)}” will be removed. The deletion is noted in the activity history.`, confirm: 'Delete', danger: true })) {
        await run(() => del.mutateAsync(r.id), 'Deleted');
      }
    },
  };
}

/** Expandable list of one kind of record with add / edit / delete. */
export function RecordList({
  pid, kind, records, fields, addLabel, summary, emptyTitle, emptyHint, defaultOpen = false, readOnlyKeys = [],
}: {
  pid: string; kind: string; records: Rec[]; fields: FieldSpec[]; addLabel: string; summary?: (r: Rec) => ReactNode;
  emptyTitle: string; emptyHint?: string; defaultOpen?: boolean; readOnlyKeys?: string[];
}) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(defaultOpen ? records.map((r) => r.id) : []));
  const [editing, setEditing] = useState<Rec | 'new' | null>(null);
  const a = useRecordActions(pid);
  const known = new Set([...fields.map((f) => f.key), ...readOnlyKeys]);
  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <Button size="sm" onClick={() => setEditing('new')}>
          <Plus className="size-3.5" /> {addLabel}
        </Button>
      </div>
      {records.length === 0 && <Empty title={emptyTitle} hint={emptyHint} />}
      {records.map((r) => {
        const isOpen = open.has(r.id);
        const extra = Object.entries(r.data ?? {}).filter(([k, v]) => !known.has(k) && v !== null && v !== '' && !(Array.isArray(v) && !v.length));
        return (
          <div key={r.id} className="rounded-lg border border-line">
            <div className="flex items-start gap-2 px-3 py-2.5">
              <button onClick={() => setOpen((s) => { const n = new Set(s); isOpen ? n.delete(r.id) : n.add(r.id); return n; })} className="mt-0.5 text-muted">
                {isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
              </button>
              <button className="min-w-0 flex-1 text-left" onClick={() => setOpen((s) => { const n = new Set(s); isOpen ? n.delete(r.id) : n.add(r.id); return n; })}>
                {summary ? summary(r) : <div className="font-medium">{r.title ?? humanize(kind)}</div>}
              </button>
              <div className="flex shrink-0">
                <Button size="icon" variant="ghost" onClick={() => setEditing(r)} aria-label="Edit"><Pencil className="size-3.5" /></Button>
                <Button size="icon" variant="ghost" onClick={() => a.remove(r)} aria-label="Delete"><Trash2 className="size-3.5" /></Button>
              </div>
            </div>
            {isOpen && (
              <div className="space-y-2 border-t border-line px-3 py-3 pl-9 text-[13px]">
                {fields.filter((f) => f.key !== 'title').map((f) => {
                  const v = get(r, f.key);
                  if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) return null;
                  return (
                    <div key={f.key}>
                      <div className="text-[11px] font-medium uppercase tracking-wide text-muted">{f.label}</div>
                      <div className="mt-0.5"><RenderValue spec={f} v={v} /></div>
                    </div>
                  );
                })}
                {extra.length > 0 && (
                  <div>
                    <div className="text-[11px] font-medium uppercase tracking-wide text-muted">Other imported fields</div>
                    {extra.map(([k, v]) => (
                      <div key={k} className="mt-0.5"><span className="text-muted">{humanize(k)}:</span> <RenderValue spec={{ key: k, label: k, type: Array.isArray(v) ? (v.every((x) => typeof x === 'string') ? 'list' : 'json') : typeof v === 'object' ? 'json' : 'text' }} v={v} /></div>
                    ))}
                  </div>
                )}
                <div className="text-[11px] text-muted">{r.id} · updated {fmtDate(r.updated_at, { time: true })}{r.edited_fields?.length ? ' · edited by you' : ''}</div>
              </div>
            )}
          </div>
        );
      })}
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? addLabel : `Edit ${editing?.title ?? humanize(kind)}`} wide>
        {editing && (
          <RecordForm
            fields={fields}
            initial={editing === 'new' ? null : editing}
            saving={a.saving}
            onCancel={() => setEditing(null)}
            onSubmit={async (title, data) => {
              const ok = await a.save({ id: editing === 'new' ? undefined : editing.id, kind, title, data });
              if (ok) setEditing(null);
            }}
          />
        )}
      </Modal>
    </div>
  );
}
