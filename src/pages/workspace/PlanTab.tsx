import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Plus, Link2 } from 'lucide-react';
import { api, useAction } from '../../lib/api';
import { Badge, Button, Field, Input, Modal, Progress, Section, Select, Textarea, cn, useRun } from '../../components/ui';
import { DueBadge, PriorityBadge, StatusIcon } from '../../components/bits';
import { RecordList } from './Records';
import { TASK_STATUSES, taskStatusLabel } from '../../../shared/constants';
import { isApplicable, progress } from '../../../shared/logic';
import { fmtDate, humanize } from '../../lib/format';
import type { Task, Workspace } from '../../../shared/types';

const STAGE_STATUSES = ['not_started', 'in_progress', 'waiting', 'completed', 'skipped'];

function TaskModal({ w, task, stageId, onClose }: { w: Workspace; task: Task | null; stageId?: string; onClose: () => void }) {
  const [f, setF] = useState(() => ({
    title: task?.title ?? '', description: task?.description ?? '', status: task?.status ?? 'not_started', priority: task?.priority ?? 'medium',
    due_date: task?.due_date ?? '', stage_id: task?.stage_id ?? stageId ?? '', notes: task?.notes ?? '', conditional: !!task?.conditional,
    dependencies: task?.dependencies ?? [],
  }));
  const run = useRun();
  const save = useAction((body: any) => (task ? api(`/tasks/${task.id}`, { method: 'PATCH', body }) : api(`/prospects/${w.prospect.id}/tasks`, { body })));
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const msg = task?.message_id ? w.messages.find((m) => m.id === task.message_id) : null;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Task" className="col-span-2"><Input value={f.title} onChange={set('title')} autoFocus={!task} /></Field>
        <Field label="Description and expected deliverable" className="col-span-2"><Textarea value={f.description} onChange={set('description')} /></Field>
        <Field label="Status">
          <Select value={f.status} onChange={set('status')}>{TASK_STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
        </Field>
        <Field label="Priority">
          <Select value={f.priority} onChange={set('priority')}>{['high', 'medium', 'low'].map((p) => <option key={p} value={p}>{humanize(p)}</option>)}</Select>
        </Field>
        <Field label="Due date"><Input type="date" value={f.due_date} onChange={set('due_date')} /></Field>
        <Field label="Stage">
          <Select value={f.stage_id} onChange={set('stage_id')}>
            <option value="">—</option>
            {w.stages.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </Select>
        </Field>
        <Field label="Depends on" className="col-span-2" hint="This task won't be suggested as next until these are done or skipped.">
          <div className="max-h-32 space-y-0.5 overflow-y-auto rounded-md border border-line p-1.5">
            {w.tasks.filter((t) => t.id !== task?.id).map((t) => (
              <label key={t.id} className="flex items-center gap-2 text-[13px]">
                <input type="checkbox" checked={f.dependencies.includes(t.id)} onChange={(e) => setF({ ...f, dependencies: e.target.checked ? [...f.dependencies, t.id] : f.dependencies.filter((d) => d !== t.id) })} />
                <StatusIcon status={t.status} className="size-3.5" />
                <span className="truncate">{t.title}</span>
              </label>
            ))}
          </div>
        </Field>
        <Field label="Notes" className="col-span-2"><Textarea value={f.notes} onChange={set('notes')} /></Field>
        <label className="col-span-2 flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={f.conditional} onChange={(e) => setF({ ...f, conditional: e.target.checked })} />
          Conditional — only counts once it's started, scheduled or done (e.g. “Discovery call”)
        </label>
      </div>
      {task && (
        <div className="space-y-0.5 text-xs text-muted">
          <div>{task.id}{task.kind ? ` · automation role: ${humanize(task.kind)}` : ''}{task.completed_at ? ` · completed ${fmtDate(task.completed_at)}` : ''}</div>
          {msg && <div className="flex items-center gap-1"><Link2 className="size-3" />Related message: {msg.subject || humanize(msg.type)} ({msg.status})</div>}
          {task.kind === 'send_initial' && <div>Completing this schedules the first follow-up from today’s date. Prefer “Mark as sent” on the message itself.</div>}
        </div>
      )}
      <div className="flex justify-end gap-2 border-t border-line pt-3">
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          loading={save.isPending}
          disabled={!f.title.trim()}
          onClick={async () => {
            const ok = await run(() => save.mutateAsync({ ...f, due_date: f.due_date || null, stage_id: f.stage_id || null, description: f.description || null, notes: f.notes || null }), task ? 'Task saved' : 'Task added');
            if (ok) onClose();
          }}
        >
          Save
        </Button>
      </div>
    </div>
  );
}

export function PlanTab({ w }: { w: Workspace }) {
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState<{ task: Task | null; stageId?: string } | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(w.stages.filter((s) => s.status === 'completed').map((s) => s.id)));
  const [showConditional, setShowConditional] = useState(true);
  const [newStage, setNewStage] = useState('');
  const run = useRun();
  const patchTask = useAction(({ id, ...body }: any) => api(`/tasks/${id}`, { method: 'PATCH', body }));
  const patchStage = useAction(({ id, ...body }: any) => api(`/stages/${id}`, { method: 'PATCH', body }));
  const moveStage = useAction(({ id, dir }: any) => api(`/stages/${id}/move`, { body: { dir } }));
  const moveTask = useAction(({ id, dir }: any) => api(`/tasks/${id}/move`, { body: { dir } }));
  const addStage = useAction((title: string) => api(`/prospects/${w.prospect.id}/stages`, { body: { title } }));

  // Deep link: ?task=ID opens that task
  useEffect(() => {
    const id = params.get('task');
    const t = id && w.tasks.find((x) => x.id === id);
    if (t) {
      setEditing({ task: t });
      setCollapsed((c) => { const n = new Set(c); if (t.stage_id) n.delete(t.stage_id); return n; });
      params.delete('task');
      setParams(params, { replace: true });
    }
  }, [params]); // eslint-disable-line

  const groups = useMemo(() => {
    const g = w.stages.map((s) => ({ stage: s, tasks: w.tasks.filter((t) => t.stage_id === s.id) }));
    const orphan = w.tasks.filter((t) => !t.stage_id || !w.stages.some((s) => s.id === t.stage_id));
    return { g, orphan };
  }, [w]);
  const next = w.computed.next_task;
  const notes = w.records.filter((r) => r.kind === 'note');

  const TaskRow = ({ t }: { t: Task }) => {
    const applicable = isApplicable(t);
    const blockedBy = t.dependencies.map((d) => w.tasks.find((x) => x.id === d)).filter((d) => d && !['completed', 'skipped', 'cancelled'].includes(d.status));
    if (!showConditional && !applicable && t.conditional) return null;
    return (
      <div className={cn('group flex items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-surface', next?.id === t.id && 'bg-accent-soft hover:bg-accent-soft', !applicable && 'opacity-55')}>
        <button
          title={t.status === 'completed' ? 'Reopen' : 'Mark complete'}
          onClick={() => run(() => patchTask.mutateAsync({ id: t.id, status: t.status === 'completed' ? 'in_progress' : 'completed' }), t.status === 'completed' ? 'Task reopened' : 'Task completed')}
        >
          <StatusIcon status={t.status} />
        </button>
        <button className="min-w-0 flex-1 text-left" onClick={() => setEditing({ task: t })}>
          <div className={cn('truncate text-[13px]', t.status === 'completed' && 'text-muted line-through', ['skipped', 'cancelled'].includes(t.status) && 'text-muted line-through')}>{t.title}</div>
          {(t.description || blockedBy.length > 0) && (
            <div className="truncate text-xs text-muted">{blockedBy.length ? `Waiting on: ${blockedBy.map((b) => b!.title).join(', ')}` : t.description}</div>
          )}
        </button>
        {next?.id === t.id && <Badge tone="green">Next</Badge>}
        {t.conditional && !applicable ? <Badge title="Only applies later">Conditional</Badge> : null}
        {!['not_started', 'completed'].includes(t.status) && <Badge>{taskStatusLabel(t.status)}</Badge>}
        {t.priority === 'high' && t.status !== 'completed' && <PriorityBadge p="high" />}
        {!['completed', 'skipped', 'cancelled', 'paused'].includes(t.status) && <DueBadge date={t.due_date} />}
        <div className="flex opacity-0 group-hover:opacity-100">
          <Button size="icon" variant="ghost" onClick={() => moveTask.mutate({ id: t.id, dir: -1 })} aria-label="Move up"><ArrowUp className="size-3.5" /></Button>
          <Button size="icon" variant="ghost" onClick={() => moveTask.mutate({ id: t.id, dir: 1 })} aria-label="Move down"><ArrowDown className="size-3.5" /></Button>
        </div>
      </div>
    );
  };

  return (
    <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0 space-y-2">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[13px] font-semibold">Journey</h3>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5 text-xs text-muted"><input type="checkbox" checked={showConditional} onChange={(e) => setShowConditional(e.target.checked)} />Show conditional steps</label>
            <Button size="sm" variant="ghost" onClick={() => setCollapsed(collapsed.size ? new Set() : new Set(w.stages.map((s) => s.id)))}>{collapsed.size ? 'Expand all' : 'Collapse all'}</Button>
          </div>
        </div>
        {groups.g.map(({ stage, tasks }, i) => {
          const pr = progress(tasks);
          const isCollapsed = collapsed.has(stage.id);
          const hasNext = tasks.some((t) => t.id === next?.id);
          return (
            <div key={stage.id} className={cn('rounded-lg border border-line', hasNext && 'border-accent/50')}>
              <div className="group flex items-center gap-2 px-2 py-2">
                <button onClick={() => setCollapsed((c) => { const n = new Set(c); isCollapsed ? n.delete(stage.id) : n.add(stage.id); return n; })} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                  {isCollapsed ? <ChevronRight className="size-4 shrink-0 text-muted" /> : <ChevronDown className="size-4 shrink-0 text-muted" />}
                  <span className={cn('grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-semibold', stage.status === 'completed' ? 'bg-accent text-accent-fg' : 'bg-surface-2 text-muted')}>{i + 1}</span>
                  <span className={cn('truncate font-medium', ['completed', 'skipped'].includes(stage.status) && 'text-muted')}>{stage.title}</span>
                  {pr.applicable > 0 && <span className="text-xs text-muted">{pr.done}/{pr.applicable}</span>}
                </button>
                <select
                  value={stage.status}
                  onChange={(e) => run(() => patchStage.mutateAsync({ id: stage.id, status: e.target.value }))}
                  className="h-6 rounded border border-line bg-bg px-1 text-xs text-muted"
                >
                  {STAGE_STATUSES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
                </select>
                <div className="flex opacity-0 group-hover:opacity-100">
                  <Button size="icon" variant="ghost" onClick={() => moveStage.mutate({ id: stage.id, dir: -1 })} aria-label="Move stage up"><ArrowUp className="size-3.5" /></Button>
                  <Button size="icon" variant="ghost" onClick={() => moveStage.mutate({ id: stage.id, dir: 1 })} aria-label="Move stage down"><ArrowDown className="size-3.5" /></Button>
                  <Button size="icon" variant="ghost" onClick={() => setEditing({ task: null, stageId: stage.id })} aria-label="Add task"><Plus className="size-3.5" /></Button>
                </div>
              </div>
              {!isCollapsed && (
                <div className="border-t border-line p-1">
                  {tasks.length === 0 && <div className="px-2 py-1.5 text-xs text-muted">No tasks. <button className="text-accent hover:underline" onClick={() => setEditing({ task: null, stageId: stage.id })}>Add one</button></div>}
                  {tasks.map((t) => <TaskRow key={t.id} t={t} />)}
                </div>
              )}
            </div>
          );
        })}
        {groups.orphan.length > 0 && (
          <div className="rounded-lg border border-line">
            <div className="px-3 py-2 font-medium">Other tasks</div>
            <div className="border-t border-line p-1">{groups.orphan.map((t) => <TaskRow key={t.id} t={t} />)}</div>
          </div>
        )}
        <div className="flex gap-2 pt-1">
          <Input className="max-w-64" placeholder="New stage name" value={newStage} onChange={(e) => setNewStage(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && newStage.trim() && run(() => addStage.mutateAsync(newStage), 'Stage added').then(() => setNewStage(''))} />
          <Button disabled={!newStage.trim()} onClick={() => run(() => addStage.mutateAsync(newStage), 'Stage added').then(() => setNewStage(''))}><Plus className="size-4" />Add stage</Button>
          <Button variant="ghost" onClick={() => setEditing({ task: null })}><Plus className="size-4" />Add task</Button>
        </div>
      </div>

      <div className="space-y-6">
        <Section title="Progress">
          <div className="flex items-center gap-2">
            <Progress value={w.computed.progress} />
            <span className="text-xs tabular-nums text-muted">{w.computed.progress}%</span>
          </div>
          <p className="text-xs text-muted">{w.computed.done} of {w.computed.applicable} applicable tasks done. Skipped and not-yet-relevant conditional steps don't count.</p>
        </Section>
        {w.prospect.discovery_questions.length > 0 && (
          <Section title="Discovery questions">
            <ul className="list-disc space-y-1 pl-4 text-[13px]">{w.prospect.discovery_questions.map((q, i) => <li key={i}>{q}</li>)}</ul>
          </Section>
        )}
        <Section title="Notes" count={notes.length}>
          <RecordList
            pid={w.prospect.id} kind="note" records={notes} defaultOpen addLabel="Add note" emptyTitle="No notes"
            fields={[{ key: 'title', label: 'Title (optional)' }, { key: 'body', label: 'Note', type: 'textarea' }]}
            summary={(r) => <div className="line-clamp-3 whitespace-pre-wrap text-[13px]">{r.title ? <b>{r.title}: </b> : null}{r.data.body}</div>}
          />
        </Section>
      </div>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.task ? 'Task' : 'New task'} wide>
        {editing && <TaskModal w={w} task={editing.task} stageId={editing.stageId} onClose={() => setEditing(null)} />}
      </Modal>
    </div>
  );
}
