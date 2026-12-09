// Business logic, independent of HTTP so it can be reused (e.g. by a future MCP server).
import {
  DEFAULT_POLICY, JOURNEY_TEMPLATE, PIPELINE_KEYS, stageRank, stageLabel, messageStep, inferTaskKind,
  OPEN_TASK_STATUSES, type FollowUpPolicy,
} from '../shared/constants';
import { addBusinessDays, dateInZone, todayLondon } from '../shared/dates';
import { progress, nextTask, isApplicable, normaliseDomain } from '../shared/logic';
import type { Task, Message, Prospect, Stage, Workspace } from '../shared/types';
import {
  all, first, run, batch, hydrate, hydrateAll, insertStmt, updateStmt, activityStmt, touchStmt, stmt, now, newId,
  HttpError, type Stmt,
} from './db';
import { formatProspectId } from './importer';

// ---------- settings ----------

export async function getSettings(db: D1Database) {
  const rows = await all<{ key: string; value: string }>(db, 'SELECT key, value FROM settings');
  const s: Record<string, any> = Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)]));
  return {
    follow_up_policy: { ...DEFAULT_POLICY, ...(s.follow_up_policy ?? {}) } as FollowUpPolicy,
    display_timezone: (s.display_timezone as string) ?? 'Europe/London',
    sender_name: (s.sender_name as string) ?? '',
    sender_business: (s.sender_business as string) ?? '',
    sender_email: (s.sender_email as string) ?? '',
    mail_poll_since: (s.mail_poll_since as string) ?? '',
  };
}
export async function putSettings(db: D1Database, patch: Record<string, unknown>) {
  const allowed = ['follow_up_policy', 'display_timezone', 'sender_name', 'sender_business', 'sender_email', 'mail_poll_since'];
  const stmts = Object.entries(patch)
    .filter(([k]) => allowed.includes(k))
    .map(([k, v]) => stmt('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, JSON.stringify(v)));
  await batch(db, stmts);
  return getSettings(db);
}

async function policyFor(db: D1Database, p: Prospect): Promise<FollowUpPolicy> {
  const base = (await getSettings(db)).follow_up_policy;
  const o = (p.follow_up_policy ?? {}) as Record<string, any>;
  const offsets = [...base.offsets];
  if (typeof o.initial_offset_business_days === 'number') offsets[0] = o.initial_offset_business_days;
  if (typeof o.second_offset_business_days === 'number') offsets[1] = o.second_offset_business_days;
  if (typeof o.third_offset_business_days === 'number') offsets[2] = o.third_offset_business_days;
  if (Array.isArray(o.offsets)) o.offsets.forEach((v: unknown, i: number) => typeof v === 'number' && (offsets[i] = v));
  return {
    ...base,
    offsets,
    max_followups: typeof o.max_followups === 'number' ? o.max_followups : base.max_followups,
    pause_on_reply: o.pause_on_reply ?? base.pause_on_reply,
    cancel_on_optout: o.cancel_on_optout ?? base.cancel_on_optout,
  };
}

// ---------- reads ----------

export async function getProspect(db: D1Database, id: string): Promise<Prospect> {
  const p = hydrate<Prospect>(await first(db, 'SELECT * FROM prospects WHERE id = ?', id));
  if (!p) throw new HttpError(404, `Prospect ${id} not found`);
  return p;
}

export async function loadWorkspace(db: D1Database, id: string): Promise<Workspace> {
  const prospect = await getProspect(db, id);
  const [stages, tasks, messages, contacts, records, activity] = await Promise.all([
    all(db, 'SELECT * FROM stages WHERE prospect_id = ? ORDER BY position, created_at', id),
    all(db, 'SELECT * FROM tasks WHERE prospect_id = ? ORDER BY position, created_at', id),
    all(db, 'SELECT * FROM messages WHERE prospect_id = ? ORDER BY COALESCE(sent_at, scheduled_date, created_at), created_at', id),
    all(db, 'SELECT * FROM contacts WHERE prospect_id = ? ORDER BY is_primary DESC, name', id),
    all(db, 'SELECT * FROM records WHERE prospect_id = ? ORDER BY kind, position, created_at', id),
    all(db, 'SELECT * FROM activity WHERE prospect_id = ? ORDER BY created_at DESC, id DESC LIMIT 300', id),
  ]);
  const st = hydrateAll<Stage>(stages);
  const ts = hydrateAll<Task>(tasks);
  const stagePos = new Map(st.map((s) => [s.id, s.position]));
  const pr = progress(ts);
  return {
    prospect,
    stages: st,
    tasks: ts,
    messages: hydrateAll<Message>(messages),
    contacts: hydrateAll(contacts),
    records: hydrateAll(records),
    activity: hydrateAll(activity),
    computed: { ...pr, next_task: nextTask(ts, stagePos, todayLondon()) },
  };
}

export async function listProspects(db: D1Database, opts: { archived?: boolean } = {}) {
  const prospects = hydrateAll<Prospect>(await all(db, 'SELECT * FROM prospects WHERE archived = ? ORDER BY id', opts.archived ? 1 : 0));
  const tasks = hydrateAll<Task>(await all(db, 'SELECT t.* FROM tasks t JOIN prospects p ON p.id = t.prospect_id WHERE p.archived = ?', opts.archived ? 1 : 0));
  const stages = await all<{ id: string; position: number }>(db, 'SELECT id, position FROM stages');
  const stagePos = new Map(stages.map((s) => [s.id, s.position]));
  const primaries = await all<{ prospect_id: string; name: string }>(db, 'SELECT prospect_id, name FROM contacts WHERE is_primary = 1');
  const lastMsg = await all<{ prospect_id: string; at: string; replies: number }>(
    db,
    "SELECT prospect_id, MAX(sent_at) AS at, SUM(CASE WHEN direction = 'inbound' THEN 1 ELSE 0 END) AS replies FROM messages WHERE status IN ('sent','received') GROUP BY prospect_id",
  );
  const today = todayLondon();
  const byP = new Map<string, Task[]>();
  for (const t of tasks) (byP.get(t.prospect_id) ?? byP.set(t.prospect_id, []).get(t.prospect_id)!).push(t);
  const prim = new Map(primaries.map((c) => [c.prospect_id, c.name]));
  const lm = new Map(lastMsg.map((m) => [m.prospect_id, m]));
  return prospects.map((p) => {
    const ts = byP.get(p.id) ?? [];
    const nt = nextTask(ts, stagePos, today);
    return {
      ...p,
      progress: progress(ts).progress,
      next_task_id: nt?.id ?? null,
      next_task_title: nt?.title ?? null,
      next_task_due: nt?.due_date ?? null,
      overdue_count: ts.filter((t) => isApplicable(t) && OPEN_TASK_STATUSES.includes(t.status as never) && t.due_date && t.due_date < today).length,
      has_reply: lm.get(p.id)?.replies ? 1 : 0,
      primary_contact: prim.get(p.id) ?? null,
      last_interaction_at: lm.get(p.id)?.at ?? null,
    };
  });
}

// ---------- prospects ----------

export async function nextProspectId(db: D1Database) {
  const rows = await all<{ id: string }>(db, "SELECT id FROM prospects WHERE id LIKE 'UK-%'");
  return formatProspectId(rows.reduce((m, r) => Math.max(m, Number(r.id.slice(3)) || 0), 0) + 1);
}

export function journeyStatements(pid: string, ts: string, completedFirst = true): Stmt[] {
  const out: Stmt[] = [];
  let tn = 0;
  const kindToId: Record<string, string> = {};
  JOURNEY_TEMPLATE.forEach((st, si) => {
    const sid = `${pid}-ST${String(si + 1).padStart(2, '0')}`;
    out.push(insertStmt('stages', { id: sid, prospect_id: pid, title: st.title, position: si + 1, status: si === 0 && completedFirst ? 'completed' : 'not_started', created_at: ts, updated_at: ts }));
    for (const t of st.tasks) {
      const tid = `${pid}-T${String(++tn).padStart(2, '0')}`;
      const deps = t.kind === 'follow_up_1' ? [kindToId.send_initial] : t.kind === 'follow_up_2' ? [kindToId.follow_up_1] : [];
      if (t.kind) kindToId[t.kind] = tid;
      const done = tn === 1 && completedFirst;
      out.push(
        insertStmt('tasks', {
          id: tid, prospect_id: pid, stage_id: sid, title: t.title, description: t.description,
          status: done ? 'completed' : t.conditional ? 'waiting' : 'not_started', priority: t.priority ?? 'medium',
          completed_at: done ? ts : null, dependencies: JSON.stringify(deps.filter(Boolean)), conditional: t.conditional ? 1 : 0,
          kind: t.kind ?? null, position: tn, created_at: ts, updated_at: ts,
        }),
      );
    }
  });
  return out;
}

const PROSPECT_EDITABLE = [
  'company_name', 'website', 'industry', 'city', 'area', 'country', 'address', 'phone', 'general_email', 'priority',
  'qualification_score', 'stage', 'estimated_setup_fee', 'estimated_monthly_fee', 'contracted_setup_fee',
  'contracted_monthly_fee', 'currency', 'next_action_note', 'tags', 'discovery_questions', 'archived', 'opted_out',
];

export async function createProspect(db: D1Database, input: Record<string, any>) {
  if (!input.company_name?.trim()) throw new HttpError(400, 'Company name is required');
  const domain = normaliseDomain(input.website);
  if (domain) {
    const dupe = await first<{ id: string; company_name: string }>(db, 'SELECT id, company_name FROM prospects WHERE domain = ?', domain);
    if (dupe) throw new HttpError(409, `${dupe.id} (${dupe.company_name}) already uses ${domain}`);
  }
  const id = await nextProspectId(db);
  const ts = now();
  const row: Record<string, unknown> = { id, domain, created_at: ts, updated_at: ts, last_activity_at: ts, stage: 'discovered', priority: 'medium' };
  for (const k of PROSPECT_EDITABLE) if (input[k] !== undefined) row[k] = Array.isArray(input[k]) ? JSON.stringify(input[k]) : input[k];
  await batch(db, [insertStmt('prospects', row), ...journeyStatements(id, ts), activityStmt(id, 'created', 'Prospect created', null, ts)]);
  return loadWorkspace(db, id);
}

export async function updateProspect(db: D1Database, id: string, patch: Record<string, any>) {
  const cur = await getProspect(db, id);
  const ts = now();
  const set: Record<string, unknown> = {};
  const changed: string[] = [];
  for (const k of PROSPECT_EDITABLE) {
    if (patch[k] === undefined) continue;
    const v = Array.isArray(patch[k]) ? JSON.stringify(patch[k]) : patch[k];
    const old = Array.isArray((cur as any)[k]) ? JSON.stringify((cur as any)[k]) : (cur as any)[k];
    if (v === old) continue;
    if (k === 'stage' && !PIPELINE_KEYS.includes(v)) throw new HttpError(400, `Unknown stage ${v}`);
    set[k] = v;
    changed.push(k);
  }
  if (!changed.length) return loadWorkspace(db, id);
  if (set.website !== undefined) set.domain = normaliseDomain(String(set.website ?? ''));
  set.edited_fields = JSON.stringify([...new Set([...cur.edited_fields, ...changed.filter((k) => !['archived', 'stage'].includes(k))])]);
  set.updated_at = ts;
  set.last_activity_at = ts;
  const stmts: Stmt[] = [updateStmt('prospects', id, set)!];
  if (set.stage !== undefined) stmts.push(activityStmt(id, 'stage', `Stage changed: ${stageLabel(cur.stage)} → ${stageLabel(String(set.stage))}`, { from: cur.stage, to: set.stage }, ts));
  if (set.archived !== undefined) stmts.push(activityStmt(id, 'archive', set.archived ? 'Prospect archived' : 'Prospect restored from archive', null, ts));
  const other = changed.filter((k) => !['stage', 'archived'].includes(k));
  if (other.length) stmts.push(activityStmt(id, 'edit', `Updated ${other.join(', ').replace(/_/g, ' ')}`, null, ts));
  await batch(db, stmts);
  return loadWorkspace(db, id);
}

export async function markOpened(db: D1Database, id: string) {
  await run(db, 'UPDATE prospects SET last_opened_at = ? WHERE id = ?', now(), id);
}

/** Permanently delete a prospect and everything linked (data-protection erasure). */
export async function deleteProspect(db: D1Database, id: string) {
  const p = await getProspect(db, id);
  await batch(db, [
    stmt('DELETE FROM prospects WHERE id = ?', id),
    activityStmt(null, 'erasure', `Prospect ${id} (${p.company_name}) and all its data were permanently deleted`),
  ]);
}

// ---------- stages ----------

export async function createStage(db: D1Database, pid: string, input: { title: string; position?: number }) {
  await getProspect(db, pid);
  if (!input.title?.trim()) throw new HttpError(400, 'Title is required');
  const max = await first<{ m: number }>(db, 'SELECT COALESCE(MAX(position), 0) AS m FROM stages WHERE prospect_id = ?', pid);
  const ts = now();
  const id = newId(`${pid}-ST`);
  await batch(db, [
    insertStmt('stages', { id, prospect_id: pid, title: input.title.trim(), position: input.position ?? (max?.m ?? 0) + 1, status: 'not_started', created_at: ts, updated_at: ts }),
    activityStmt(pid, 'stage_added', `Journey stage added: ${input.title.trim()}`, null, ts),
  ]);
  return id;
}

export async function updateStage(db: D1Database, id: string, patch: Record<string, any>) {
  const cur = hydrate<Stage>(await first(db, 'SELECT * FROM stages WHERE id = ?', id));
  if (!cur) throw new HttpError(404, 'Stage not found');
  const set: Record<string, unknown> = {};
  for (const k of ['title', 'position', 'status']) if (patch[k] !== undefined && patch[k] !== (cur as any)[k]) set[k] = patch[k];
  if (!Object.keys(set).length) return;
  set.edited_fields = JSON.stringify([...new Set([...cur.edited_fields, ...Object.keys(set).filter((k) => k !== 'position')])]);
  set.updated_at = now();
  const stmts = [updateStmt('stages', id, set)!];
  if (set.status) stmts.push(activityStmt(cur.prospect_id, 'stage_status', `Journey stage "${cur.title}" marked ${String(set.status).replace(/_/g, ' ')}`));
  await batch(db, stmts);
}

/** Move a stage (or task) one place up/down by swapping positions. */
export async function moveItem(db: D1Database, table: 'stages' | 'tasks', id: string, dir: -1 | 1) {
  const cur = await first<any>(db, `SELECT * FROM ${table} WHERE id = ?`, id);
  if (!cur) throw new HttpError(404, 'Not found');
  const sibs =
    table === 'stages'
      ? await all<{ id: string }>(db, 'SELECT id FROM stages WHERE prospect_id = ? ORDER BY position, created_at', cur.prospect_id)
      : await all<{ id: string }>(db, "SELECT id FROM tasks WHERE prospect_id = ? AND COALESCE(stage_id, '') = COALESCE(?, '') ORDER BY position, created_at", cur.prospect_id, cur.stage_id);
  const i = sibs.findIndex((s) => s.id === id);
  const j = i + dir;
  if (j < 0 || j >= sibs.length) return;
  [sibs[i], sibs[j]] = [sibs[j], sibs[i]];
  await batch(db, sibs.map((s, k) => stmt(`UPDATE ${table} SET position = ? WHERE id = ?`, k + 1, s.id)));
}

// ---------- tasks ----------

export async function createTask(db: D1Database, pid: string, input: Record<string, any>) {
  await getProspect(db, pid);
  if (!input.title?.trim()) throw new HttpError(400, 'Title is required');
  const ts = now();
  const id = newId(`${pid}-T`);
  const max = await first<{ m: number }>(db, 'SELECT COALESCE(MAX(position), 0) AS m FROM tasks WHERE prospect_id = ?', pid);
  await batch(db, [
    insertStmt('tasks', {
      id, prospect_id: pid, stage_id: input.stage_id || null, title: input.title.trim(), description: input.description ?? null,
      status: input.status ?? 'not_started', priority: input.priority ?? 'medium', due_date: input.due_date || null,
      dependencies: JSON.stringify(input.dependencies ?? []), conditional: input.conditional ? 1 : 0,
      kind: input.kind ?? inferTaskKind(input.title), notes: input.notes ?? null, position: (max?.m ?? 0) + 1, created_at: ts, updated_at: ts,
    }),
    activityStmt(pid, 'task_added', `Task added: ${input.title.trim()}`, { task_id: id }, ts),
    touchStmt(pid, ts),
  ]);
  await syncStages(db, pid);
  return id;
}

const TASK_EDITABLE = ['title', 'description', 'status', 'priority', 'due_date', 'dependencies', 'conditional', 'notes', 'stage_id', 'kind'];

export async function updateTask(db: D1Database, id: string, patch: Record<string, any>) {
  const cur = hydrate<Task>(await first(db, 'SELECT * FROM tasks WHERE id = ?', id));
  if (!cur) throw new HttpError(404, 'Task not found');
  const ts = now();
  const set: Record<string, unknown> = {};
  for (const k of TASK_EDITABLE) {
    if (patch[k] === undefined) continue;
    let v = patch[k];
    if (k === 'dependencies') v = JSON.stringify(v);
    if (k === 'conditional') v = v ? 1 : 0;
    if (k === 'due_date' || k === 'stage_id') v = v || null;
    const old = k === 'dependencies' ? JSON.stringify(cur.dependencies) : (cur as any)[k];
    if (v !== old) set[k] = v;
  }
  if (!Object.keys(set).length) return;
  const stmts: Stmt[] = [];
  if (set.status === 'completed') set.completed_at = patch.completed_at ?? ts;
  else if (set.status !== undefined && cur.status === 'completed') set.completed_at = null;
  set.edited_fields = JSON.stringify([...new Set([...cur.edited_fields, ...Object.keys(set).filter((k) => !['completed_at', 'status'].includes(k))])]);
  set.updated_at = ts;
  stmts.push(updateStmt('tasks', id, set)!);
  if (set.status) {
    const verb = set.status === 'completed' ? 'Completed' : cur.status === 'completed' ? `Reopened (${String(set.status).replace(/_/g, ' ')})` : `Marked ${String(set.status).replace(/_/g, ' ')}`;
    stmts.push(activityStmt(cur.prospect_id, set.status === 'completed' ? 'task_completed' : 'task_status', `${verb}: ${cur.title}`, { task_id: id }, ts));
  } else if (set.due_date !== undefined) {
    stmts.push(activityStmt(cur.prospect_id, 'task_edit', `${cur.title}: due ${set.due_date ?? 'date cleared'}`, { task_id: id }, ts));
  }
  stmts.push(touchStmt(cur.prospect_id, ts));
  // Completing an outreach task (without using a message) still drives the follow-up schedule.
  if (set.status === 'completed' && cur.kind) {
    const step = cur.kind === 'send_initial' ? 'initial' : /^follow_up_(\d)$/.test(cur.kind) ? (Number(cur.kind.slice(-1)) as 1 | 2 | 3) : null;
    if (step) stmts.push(...(await outreachStep(db, cur.prospect_id, step, String(set.completed_at), { skipTaskId: id })));
  }
  await batch(db, stmts);
  await syncStages(db, cur.prospect_id);
}

/**
 * Keep journey stage statuses in line with their tasks, unless you set the stage status by hand.
 */
export async function syncStages(db: D1Database, pid: string) {
  const stages = hydrateAll<Stage>(await all(db, 'SELECT * FROM stages WHERE prospect_id = ?', pid));
  const tasks = hydrateAll<Task>(await all(db, 'SELECT * FROM tasks WHERE prospect_id = ?', pid));
  const ts = now();
  const stmts: Stmt[] = [];
  for (const st of stages) {
    if (st.edited_fields.includes('status') || st.status === 'skipped') continue;
    const app = tasks.filter((t) => t.stage_id === st.id && isApplicable(t));
    if (!app.length) continue;
    const done = app.every((t) => t.status === 'completed');
    const started = app.some((t) => ['completed', 'in_progress'].includes(t.status));
    const want = done ? 'completed' : started ? 'in_progress' : st.status === 'completed' ? 'not_started' : st.status;
    if (want !== st.status) stmts.push(stmt('UPDATE stages SET status = ?, updated_at = ? WHERE id = ?', want, ts, st.id));
  }
  await batch(db, stmts);
}

// ---------- follow-up engine ----------

/**
 * Called when an outreach step is actually sent. Completes the matching task, schedules the next
 * follow-up from the real send date in UK business days, and moves the pipeline to Contacted.
 */
async function outreachStep(
  db: D1Database,
  pid: string,
  step: 'initial' | 1 | 2 | 3,
  sentAt: string,
  opts: { skipTaskId?: string } = {},
): Promise<Stmt[]> {
  const p = await getProspect(db, pid);
  const policy = await policyFor(db, p);
  const tasks = hydrateAll<Task>(await all(db, 'SELECT * FROM tasks WHERE prospect_id = ?', pid));
  const msgs = hydrateAll<Message>(await all(db, 'SELECT * FROM messages WHERE prospect_id = ?', pid));
  const sentDate = dateInZone(sentAt, policy.timezone);
  const out: Stmt[] = [];
  const ts = now();

  const stepKind = step === 'initial' ? 'send_initial' : `follow_up_${step}`;
  for (const t of tasks.filter((t) => t.kind === stepKind && t.id !== opts.skipTaskId && t.status !== 'completed')) {
    out.push(stmt("UPDATE tasks SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?", sentAt, ts, t.id));
    out.push(activityStmt(pid, 'task_completed', `Completed: ${t.title}`, { task_id: t.id }, ts));
  }

  const rank = stageRank(p.stage);
  if (step === 'initial' && rank !== null && rank < stageRank('contacted')!) {
    out.push(stmt("UPDATE prospects SET stage = 'contacted', updated_at = ? WHERE id = ?", ts, pid));
    out.push(activityStmt(pid, 'stage', `Stage changed: ${stageLabel(p.stage)} → Contacted`, { from: p.stage, to: 'contacted' }, ts));
  }

  const replied = msgs.some((m) => m.direction === 'inbound' && m.status === 'received');
  const n = step === 'initial' ? 1 : step + 1;
  if (replied || p.opted_out || n > policy.max_followups) return out;

  const due = addBusinessDays(sentDate, policy.offsets[n - 1] ?? policy.offsets[policy.offsets.length - 1]);
  const kind = `follow_up_${n}`;
  const existing = tasks.filter((t) => t.kind === kind);
  const fuStage = await first<{ id: string }>(db, "SELECT id FROM stages WHERE prospect_id = ? AND lower(title) LIKE '%follow%' ORDER BY position LIMIT 1", pid);
  if (!existing.length) {
    const id = newId(`${pid}-T`);
    out.push(insertStmt('tasks', {
      id, prospect_id: pid, stage_id: fuStage?.id ?? null, title: n === policy.max_followups ? `Final follow-up (${n})` : `Follow-up ${n}`,
      description: `Scheduled ${policy.offsets[n - 1]} UK business days after the actual send on ${sentDate}. Skip if they reply or opt out.`,
      status: 'ready', priority: 'medium', due_date: due, dependencies: '[]', conditional: 1, kind, position: 999, created_at: ts, updated_at: ts,
    }));
  } else {
    for (const t of existing.filter((t) => !['completed', 'cancelled', 'skipped'].includes(t.status))) {
      out.push(stmt("UPDATE tasks SET due_date = ?, status = 'ready', updated_at = ? WHERE id = ?", due, ts, t.id));
    }
  }
  for (const m of msgs.filter((m) => messageStep(m.type) === n && ['draft', 'ready', 'paused'].includes(m.status))) {
    out.push(stmt('UPDATE messages SET scheduled_date = ?, updated_at = ? WHERE id = ?', due, ts, m.id));
  }
  out.push(activityStmt(pid, 'follow_up', `Follow-up ${n} scheduled for ${due} (${policy.offsets[n - 1]} UK business days after ${sentDate})`, { due }, ts));
  return out;
}

// ---------- messages ----------

const MSG_EDITABLE = ['type', 'channel', 'direction', 'sender', 'recipient', 'contact_id', 'subject', 'body', 'status', 'classification', 'stage_id', 'condition_text', 'reply_to_message_id', 'scheduled_date'];

export async function createMessage(db: D1Database, pid: string, input: Record<string, any>) {
  await getProspect(db, pid);
  const ts = now();
  const id = newId(`${pid}-M`);
  const row: Record<string, unknown> = { id, prospect_id: pid, created_at: ts, updated_at: ts, body: input.body ?? '', status: input.status ?? 'draft' };
  for (const k of MSG_EDITABLE) if (input[k] !== undefined && row[k] === undefined) row[k] = input[k] === '' ? null : input[k];
  if (input.direction === 'internal') row.status = 'received';
  if (['sent', 'received'].includes(String(row.status))) row.sent_at = input.sent_at ?? ts;
  const kindLabel = input.direction === 'internal' ? 'Note logged' : 'Message drafted';
  await batch(db, [insertStmt('messages', row), activityStmt(pid, 'message', `${kindLabel}: ${input.subject || input.type || input.channel || 'message'}`, { message_id: id }, ts), touchStmt(pid, ts)]);
  return id;
}

export async function updateMessage(db: D1Database, id: string, patch: Record<string, any>) {
  const cur = hydrate<Message>(await first(db, 'SELECT * FROM messages WHERE id = ?', id));
  if (!cur) throw new HttpError(404, 'Message not found');
  if (['sent', 'received'].includes(cur.status) && (patch.body !== undefined || patch.subject !== undefined) && (patch.body !== cur.body || patch.subject !== cur.subject)) {
    throw new HttpError(409, 'Sent and received messages are part of the record and cannot be edited. Add a note instead.');
  }
  if (patch.status === 'sent') throw new HttpError(400, 'Use "Mark as sent" so the follow-up schedule is updated.');
  const ts = now();
  const set: Record<string, unknown> = {};
  for (const k of MSG_EDITABLE) if (patch[k] !== undefined && patch[k] !== (cur as any)[k]) set[k] = patch[k] === '' ? null : patch[k];
  if (!Object.keys(set).length) return;
  const stmts: Stmt[] = [];
  if (set.body !== undefined || set.subject !== undefined) {
    stmts.push(stmt('INSERT INTO message_revisions (message_id, subject, body, status, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, cur.subject, cur.body, cur.status, patch.revision_reason ?? 'Edited', ts));
  }
  set.edited_fields = JSON.stringify([...new Set([...cur.edited_fields, ...Object.keys(set).filter((k) => k !== 'status')])]);
  set.updated_at = ts;
  stmts.push(updateStmt('messages', id, set)!);
  stmts.push(activityStmt(cur.prospect_id, 'message_edit', set.status ? `Message "${cur.subject || cur.type}" marked ${set.status}` : `Message edited: ${cur.subject || cur.type || id}`, { message_id: id }, ts));
  await batch(db, stmts);
}

export async function messageRevisions(db: D1Database, id: string) {
  return all(db, 'SELECT * FROM message_revisions WHERE message_id = ? ORDER BY id DESC', id);
}

export async function markSent(db: D1Database, id: string, sentAt?: string) {
  const cur = hydrate<Message>(await first(db, 'SELECT * FROM messages WHERE id = ?', id));
  if (!cur) throw new HttpError(404, 'Message not found');
  if (cur.direction !== 'outbound') throw new HttpError(400, 'Only outbound messages can be marked as sent');
  if (cur.status === 'sent') throw new HttpError(409, 'Already marked as sent');
  const p = await getProspect(db, cur.prospect_id);
  if (p.opted_out) throw new HttpError(409, `${p.company_name} has opted out of contact.`);
  if (cur.contact_id) {
    const c = await first<{ do_not_contact: number; name: string }>(db, 'SELECT do_not_contact, name FROM contacts WHERE id = ?', cur.contact_id);
    if (c?.do_not_contact) throw new HttpError(409, `${c.name} is marked do-not-contact.`);
  }
  const at = sentAt ? new Date(sentAt).toISOString() : now();
  const ts = now();
  const stmts: Stmt[] = [
    stmt("UPDATE messages SET status = 'sent', sent_at = ?, updated_at = ? WHERE id = ?", at, ts, id),
    activityStmt(cur.prospect_id, 'message_sent', `Sent (${cur.channel}): ${cur.subject || cur.type || 'message'}`, { message_id: id, sent_at: at }, ts),
    touchStmt(cur.prospect_id, ts),
  ];
  const linked = await all<{ id: string; title: string }>(db, "SELECT id, title FROM tasks WHERE message_id = ? AND status != 'completed'", id);
  for (const t of linked) stmts.push(stmt("UPDATE tasks SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?", at, ts, t.id));
  const step = messageStep(cur.type);
  if (step) stmts.push(...(await outreachStep(db, cur.prospect_id, step, at)));
  await batch(db, stmts);
  await syncStages(db, cur.prospect_id);
}

export type ReplyInput = {
  body: string;
  channel?: string;
  subject?: string;
  sender?: string;
  contact_id?: string;
  received_at?: string;
  classification?: string;
  reply_to_message_id?: string;
  opt_out?: boolean;
  /** Mail provider id of the inbound email (dedupes webhook/poll deliveries). */
  provider_id?: string;
  provider_message_id?: string;
};

/** Record a client reply: preserves the text, pauses follow-ups, creates a response task. */
export async function recordReply(db: D1Database, pid: string, input: ReplyInput) {
  if (!input.body?.trim()) throw new HttpError(400, 'Paste the reply text');
  const p = await getProspect(db, pid);
  const ts = now();
  const at = input.received_at ? new Date(input.received_at).toISOString() : ts;
  const id = newId(`${pid}-M`);
  const contact = input.contact_id ? await first<{ name: string }>(db, 'SELECT name FROM contacts WHERE id = ?', input.contact_id) : null;
  const who = input.sender || contact?.name || 'the client';
  const stmts: Stmt[] = [
    insertStmt('messages', {
      id, prospect_id: pid, type: 'reply', channel: input.channel ?? 'email', direction: 'inbound', sender: who,
      contact_id: input.contact_id ?? null, subject: input.subject ?? null, body: input.body, status: 'received',
      classification: input.classification ?? 'other', reply_to_message_id: input.reply_to_message_id ?? null,
      sent_at: at, created_at: ts, updated_at: ts,
      provider_id: input.provider_id ?? null, provider_message_id: input.provider_message_id ?? null,
    }),
    activityStmt(pid, 'reply', `Reply received from ${who} via ${input.channel ?? 'email'} (${(input.classification ?? 'other').replace(/_/g, ' ')})`, { message_id: id }, ts),
    touchStmt(pid, ts),
  ];
  const tasks = hydrateAll<Task>(await all(db, 'SELECT * FROM tasks WHERE prospect_id = ?', pid));
  const open = (t: Task) => !['completed', 'cancelled', 'skipped'].includes(t.status);

  // Pause generic follow-ups
  const fuTasks = tasks.filter((t) => t.kind?.startsWith('follow_up') && open(t));
  for (const t of fuTasks) stmts.push(stmt("UPDATE tasks SET status = 'paused', notes = trim(COALESCE(notes, '') || ?), updated_at = ? WHERE id = ?", `\nPaused: reply received ${dateInZone(at)}.`, ts, t.id));
  const fuMsgs = await all<{ id: string }>(db, "SELECT id FROM messages WHERE prospect_id = ? AND type LIKE 'follow_up%' AND status IN ('draft','ready')", pid);
  for (const m of fuMsgs) stmts.push(stmt("UPDATE messages SET status = 'paused', updated_at = ? WHERE id = ?", ts, m.id));
  if (fuTasks.length || fuMsgs.length) stmts.push(activityStmt(pid, 'follow_up', `Paused ${fuTasks.length} follow-up task(s) and ${fuMsgs.length} draft(s) because the client replied`, null, ts));

  // Opt-out: stop all outreach, flag contacts
  if (input.opt_out) {
    stmts.push(stmt('UPDATE prospects SET opted_out = 1 WHERE id = ?', pid));
    if (input.contact_id) stmts.push(stmt('UPDATE contacts SET do_not_contact = 1, updated_at = ? WHERE id = ?', ts, input.contact_id));
    else stmts.push(stmt('UPDATE contacts SET do_not_contact = 1, updated_at = ? WHERE prospect_id = ?', ts, pid));
    for (const t of tasks.filter((t) => (t.kind === 'send_initial' || t.kind?.startsWith('follow_up')) && open(t))) {
      stmts.push(stmt("UPDATE tasks SET status = 'cancelled', updated_at = ? WHERE id = ?", ts, t.id));
    }
    stmts.push(stmt("UPDATE messages SET status = 'cancelled', updated_at = ? WHERE prospect_id = ? AND direction = 'outbound' AND status IN ('draft','ready','paused')", ts, pid));
    stmts.push(activityStmt(pid, 'opt_out', `${who} asked not to be contacted. Outreach cancelled and contact suppressed.`, null, ts));
  }

  // The "record reply" task is now done
  for (const t of tasks.filter((t) => t.kind === 'record_reply' && open(t))) {
    stmts.push(stmt("UPDATE tasks SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?", ts, ts, t.id));
  }
  const replyStage = tasks.find((t) => t.kind === 'record_reply')?.stage_id ?? null;
  if (!input.opt_out) {
    stmts.push(insertStmt('tasks', {
      id: newId(`${pid}-T`), prospect_id: pid, stage_id: replyStage, title: `Respond to ${who}'s reply`,
      description: `Analyse the ${(input.classification ?? 'other').replace(/_/g, ' ')} reply and draft a response. Tip: use "Copy for AI" → Reply analysis.`,
      status: 'ready', priority: 'high', due_date: dateInZone(ts), dependencies: '[]', conditional: 0, kind: 'respond_reply',
      message_id: id, position: 999, created_at: ts, updated_at: ts,
    }));
  }

  // Advance the pipeline (never backwards)
  const rank = stageRank(p.stage);
  if (!input.opt_out && rank !== null && rank < stageRank('replied')!) {
    stmts.push(stmt("UPDATE prospects SET stage = 'replied' WHERE id = ?", pid));
    stmts.push(activityStmt(pid, 'stage', `Stage changed: ${stageLabel(p.stage)} → Replied`, { from: p.stage, to: 'replied' }, ts));
  }
  await batch(db, stmts);
  await syncStages(db, pid);
  return id;
}

// ---------- contacts & records ----------

const CONTACT_EDITABLE = ['name', 'job_title', 'email', 'email_confidence', 'phone', 'linkedin_url', 'source_url', 'verification_date', 'is_primary', 'do_not_contact', 'notes'];

export async function saveContact(db: D1Database, pid: string, id: string | null, input: Record<string, any>) {
  await getProspect(db, pid);
  const ts = now();
  const row: Record<string, unknown> = {};
  for (const k of CONTACT_EDITABLE) if (input[k] !== undefined) row[k] = typeof input[k] === 'boolean' ? (input[k] ? 1 : 0) : input[k] === '' ? null : input[k];
  const stmts: Stmt[] = [];
  if (row.is_primary) stmts.push(stmt('UPDATE contacts SET is_primary = 0 WHERE prospect_id = ?', pid));
  if (!id) {
    if (!row.name) throw new HttpError(400, 'Name is required');
    id = newId(`${pid}-C`);
    stmts.push(insertStmt('contacts', { id, prospect_id: pid, ...row, created_at: ts, updated_at: ts }));
    stmts.push(activityStmt(pid, 'contact', `Contact added: ${row.name}`, null, ts));
  } else {
    const cur = hydrate<any>(await first(db, 'SELECT * FROM contacts WHERE id = ? AND prospect_id = ?', id, pid));
    if (!cur) throw new HttpError(404, 'Contact not found');
    row.edited_fields = JSON.stringify([...new Set([...(cur.edited_fields ?? []), ...Object.keys(row)])]);
    stmts.push(updateStmt('contacts', id, { ...row, updated_at: ts })!);
    if (row.do_not_contact !== undefined && row.do_not_contact !== cur.do_not_contact) {
      stmts.push(activityStmt(pid, 'contact', row.do_not_contact ? `${cur.name} marked do-not-contact` : `${cur.name}: do-not-contact lifted`, null, ts));
    }
  }
  await batch(db, stmts);
  return id;
}

export async function deleteContact(db: D1Database, id: string) {
  const c = await first<{ prospect_id: string; name: string }>(db, 'SELECT prospect_id, name FROM contacts WHERE id = ?', id);
  if (!c) throw new HttpError(404, 'Contact not found');
  await batch(db, [stmt('DELETE FROM contacts WHERE id = ?', id), activityStmt(c.prospect_id, 'erasure', `Contact ${c.name} deleted (personal data erased)`)]);
}

const KIND_LABEL: Record<string, string> = { research: 'Research finding', source: 'Source', opportunity: 'Opportunity', demo: 'Demo', proposal: 'Proposal', meeting: 'Meeting', note: 'Note' };

export async function saveRecord(db: D1Database, pid: string, id: string | null, input: { kind?: string; title?: string | null; data?: Record<string, unknown> }) {
  await getProspect(db, pid);
  const ts = now();
  if (!id) {
    if (!input.kind || !KIND_LABEL[input.kind]) throw new HttpError(400, 'Unknown record kind');
    id = newId(`${pid}-${input.kind.slice(0, 2).toUpperCase()}`);
    const max = await first<{ m: number }>(db, 'SELECT COALESCE(MAX(position), 0) AS m FROM records WHERE prospect_id = ? AND kind = ?', pid, input.kind);
    await batch(db, [
      insertStmt('records', { id, prospect_id: pid, kind: input.kind, title: input.title ?? null, data: JSON.stringify(input.data ?? {}), position: (max?.m ?? 0) + 1, created_at: ts, updated_at: ts }),
      activityStmt(pid, input.kind, `${KIND_LABEL[input.kind]} added${input.title ? `: ${input.title}` : ''}`, null, ts),
      touchStmt(pid, ts),
    ]);
    return id;
  }
  const cur = hydrate<any>(await first(db, 'SELECT * FROM records WHERE id = ? AND prospect_id = ?', id, pid));
  if (!cur) throw new HttpError(404, 'Record not found');
  const data = { ...(cur.data ?? {}), ...(input.data ?? {}) };
  const changed = Object.keys(input.data ?? {}).filter((k) => JSON.stringify(cur.data?.[k]) !== JSON.stringify(data[k]));
  if (input.title !== undefined && input.title !== cur.title) changed.push('title');
  if (!changed.length) return id;
  await batch(db, [
    updateStmt('records', id, {
      title: input.title !== undefined ? input.title : undefined,
      data: JSON.stringify(data),
      edited_fields: JSON.stringify([...new Set([...(cur.edited_fields ?? []), ...changed])]),
      updated_at: ts,
    })!,
    activityStmt(pid, cur.kind, `${KIND_LABEL[cur.kind]} updated: ${input.title ?? cur.title ?? ''}`.trim(), null, ts),
    touchStmt(pid, ts),
  ]);
  return id;
}

export async function deleteRecord(db: D1Database, id: string) {
  const r = await first<{ prospect_id: string; kind: string; title: string }>(db, 'SELECT prospect_id, kind, title FROM records WHERE id = ?', id);
  if (!r) throw new HttpError(404, 'Record not found');
  await batch(db, [stmt('DELETE FROM records WHERE id = ?', id), activityStmt(r.prospect_id, 'deleted', `${KIND_LABEL[r.kind]} deleted: ${r.title ?? id}`)]);
}

// ---------- cross-prospect views ----------

type TaskWithCo = Task & { company_name: string; stage: string };

export async function taskViews(db: D1Database) {
  const today = todayLondon();
  const rows = hydrateAll<TaskWithCo>(
    await all(db, 'SELECT t.*, p.company_name, p.stage FROM tasks t JOIN prospects p ON p.id = t.prospect_id WHERE p.archived = 0 ORDER BY t.due_date IS NULL, t.due_date, t.position'),
  );
  const stagePos = new Map((await all<{ id: string; position: number }>(db, 'SELECT id, position FROM stages')).map((s) => [s.id, s.position]));
  const open = rows.filter((t) => isApplicable(t) && ['not_started', 'ready', 'in_progress', 'blocked'].includes(t.status));
  const byP = new Map<string, TaskWithCo[]>();
  for (const t of rows) (byP.get(t.prospect_id) ?? byP.set(t.prospect_id, []).get(t.prospect_id)!).push(t);
  const nextIds = new Set([...byP.values()].map((ts) => nextTask(ts, stagePos, today)?.id).filter(Boolean));
  const PRI: Record<string, number> = { high: 0, medium: 1, low: 2 };
  return {
    today: open
      .filter((t) => (t.due_date && t.due_date <= today) || (!t.due_date && nextIds.has(t.id)))
      .sort((a, b) => (a.due_date ?? '9') < (b.due_date ?? '9') ? -1 : (a.due_date ?? '9') > (b.due_date ?? '9') ? 1 : (PRI[a.priority] ?? 1) - (PRI[b.priority] ?? 1)),
    overdue: open.filter((t) => t.due_date && t.due_date < today),
    upcoming: open.filter((t) => t.due_date && t.due_date > today),
    waiting: rows.filter((t) => ['waiting', 'blocked', 'paused'].includes(t.status) && isApplicable({ ...t, status: 'ready' })),
    replies: open.filter((t) => t.kind === 'respond_reply'),
    demos: open.filter((t) => /demo/i.test(t.title)),
    messages: open.filter((t) => t.kind === 'send_initial' || t.kind?.startsWith('follow_up')),
    completed: rows.filter((t) => t.status === 'completed').sort((a, b) => String(b.completed_at).localeCompare(String(a.completed_at))).slice(0, 100),
  };
}

export async function dashboard(db: D1Database) {
  const today = todayLondon();
  const prospects = await listProspects(db);
  const count = (f: (p: (typeof prospects)[number]) => boolean) => prospects.filter(f).length;
  const sum = (xs: (number | null)[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0);
  const open = prospects.filter((p) => !['won', 'lost'].includes(p.stage));
  const demos = await all<{ data: string }>(db, "SELECT r.data FROM records r JOIN prospects p ON p.id = r.prospect_id WHERE r.kind = 'demo' AND p.archived = 0");
  const proposals = await all<{ data: string }>(db, "SELECT r.data FROM records r JOIN prospects p ON p.id = r.prospect_id WHERE r.kind = 'proposal' AND p.archived = 0");
  const statusOf = (r: { data: string }) => String(JSON.parse(r.data || '{}').status ?? '').toLowerCase();
  const views = await taskViews(db);
  const toSend = hydrateAll(await all(
    db,
    `SELECT m.*, p.company_name FROM messages m JOIN prospects p ON p.id = m.prospect_id
     WHERE p.archived = 0 AND p.opted_out = 0 AND m.direction = 'outbound' AND (m.status = 'ready' OR (m.status = 'draft' AND m.scheduled_date IS NOT NULL AND m.scheduled_date <= ?))
     ORDER BY m.scheduled_date`,
    today,
  ));
  const scheduled = hydrateAll(await all(
    db,
    `SELECT m.id, m.prospect_id, m.subject, m.type, m.scheduled_date, p.company_name FROM messages m JOIN prospects p ON p.id = m.prospect_id
     WHERE p.archived = 0 AND m.status IN ('draft','ready') AND m.scheduled_date > ? ORDER BY m.scheduled_date LIMIT 20`,
    today,
  ));
  const activity = await all(db, 'SELECT a.*, p.company_name FROM activity a LEFT JOIN prospects p ON p.id = a.prospect_id ORDER BY a.created_at DESC, a.id DESC LIMIT 30');
  return {
    today,
    metrics: {
      total: prospects.length,
      researching: count((p) => ['discovered', 'researching', 'qualified', 'preparing_pitch'].includes(p.stage)),
      ready_for_outreach: count((p) => p.stage === 'ready_for_outreach'),
      awaiting_reply: count((p) => p.stage === 'contacted'),
      replied: count((p) => !!p.has_reply),
      demos_pending: demos.filter((d) => !['ready', 'completed', 'done', 'delivered'].includes(statusOf(d))).length,
      meetings: count((p) => p.stage === 'discovery_meeting'),
      proposals_submitted: proposals.filter((d) => ['submitted', 'sent'].includes(statusOf(d))).length,
      won: count((p) => p.stage === 'won'),
      overdue_tasks: views.overdue.length,
      pipeline_setup: sum(open.map((p) => p.estimated_setup_fee)),
      pipeline_monthly: sum(open.map((p) => p.estimated_monthly_fee)),
      contracted_setup: sum(prospects.filter((p) => p.stage === 'won').map((p) => p.contracted_setup_fee)),
      contracted_monthly: sum(prospects.filter((p) => p.stage === 'won').map((p) => p.contracted_monthly_fee)),
    },
    by_stage: Object.fromEntries(PIPELINE_KEYS.map((k) => [k, count((p) => p.stage === k)])),
    focus: views.today.slice(0, 25),
    replies: views.replies,
    to_send: toSend,
    upcoming: views.upcoming.slice(0, 15),
    scheduled,
    activity: hydrateAll(activity),
    recent: prospects.filter((p) => p.last_opened_at).sort((a, b) => b.last_opened_at!.localeCompare(a.last_opened_at!)).slice(0, 6),
  };
}

export async function search(db: D1Database, q: string) {
  const like = `%${q.replace(/[%_]/g, '')}%`;
  if (q.trim().length < 2) return [];
  const [ps, cs, ms, ts, rs] = await Promise.all([
    all(db, 'SELECT id, company_name, industry, city FROM prospects WHERE id LIKE ? OR company_name LIKE ? OR domain LIKE ? OR industry LIKE ? OR city LIKE ? LIMIT 8', like, like, like, like, like),
    all(db, 'SELECT c.id, c.name, c.job_title, c.prospect_id, p.company_name FROM contacts c JOIN prospects p ON p.id = c.prospect_id WHERE c.name LIKE ? OR c.email LIKE ? LIMIT 6', like, like),
    all(db, 'SELECT m.id, m.subject, m.type, m.prospect_id, p.company_name FROM messages m JOIN prospects p ON p.id = m.prospect_id WHERE m.subject LIKE ? OR m.body LIKE ? LIMIT 6', like, like),
    all(db, 'SELECT t.id, t.title, t.prospect_id, p.company_name FROM tasks t JOIN prospects p ON p.id = t.prospect_id WHERE t.title LIKE ? OR t.description LIKE ? LIMIT 6', like, like),
    all(db, 'SELECT r.id, r.kind, r.title, r.prospect_id, p.company_name FROM records r JOIN prospects p ON p.id = r.prospect_id WHERE r.title LIKE ? OR r.data LIKE ? LIMIT 8', like, like),
  ]);
  return [
    ...ps.map((p: any) => ({ type: 'prospect', id: p.id, prospect_id: p.id, title: `${p.id} · ${p.company_name}`, subtitle: [p.industry, p.city].filter(Boolean).join(' · '), tab: '' })),
    ...cs.map((c: any) => ({ type: 'contact', id: c.id, prospect_id: c.prospect_id, title: c.name, subtitle: `${c.job_title ?? 'Contact'} · ${c.company_name}`, tab: 'contacts' })),
    ...ms.map((m: any) => ({ type: 'message', id: m.id, prospect_id: m.prospect_id, title: m.subject || m.type || 'Message', subtitle: m.company_name, tab: 'messages' })),
    ...ts.map((t: any) => ({ type: 'task', id: t.id, prospect_id: t.prospect_id, title: t.title, subtitle: t.company_name, tab: 'plan' })),
    ...rs.map((r: any) => ({ type: r.kind, id: r.id, prospect_id: r.prospect_id, title: r.title || r.kind, subtitle: r.company_name, tab: ['demo', 'proposal', 'meeting'].includes(r.kind) ? 'deal' : r.kind === 'note' ? 'plan' : 'research' })),
  ];
}

// ---------- export (same format as import, so files round-trip) ----------

export async function exportProspect(db: D1Database, id: string) {
  const w = await loadWorkspace(db, id);
  const p = w.prospect;
  const rec = (kind: string, titleKey = 'title') =>
    w.records.filter((r) => r.kind === kind).map((r) => ({ id: r.id, ...(r.title !== null ? { [titleKey]: r.title } : {}), ...r.data }));
  const { suggested_next_actions, ...extra } = p.extra as Record<string, unknown>;
  return {
    // Read-only summary for AI assistants; ignored on import.
    status_summary: {
      progress_percent: w.computed.progress,
      next_task: w.computed.next_task ? { id: w.computed.next_task.id, title: w.computed.next_task.title, due_date: w.computed.next_task.due_date } : null,
    },
    prospect: {
      external_id: p.id, company_name: p.company_name, website: p.website, industry: p.industry, city: p.city, area: p.area,
      country: p.country, address: p.address, phone: p.phone, general_email: p.general_email, priority: p.priority,
      qualification_score: p.qualification_score, stage: p.stage, primary_contact_id: w.contacts.find((c) => c.is_primary)?.id ?? null,
      estimated_setup_fee: p.estimated_setup_fee, estimated_monthly_fee: p.estimated_monthly_fee,
      contracted_setup_fee: p.contracted_setup_fee, contracted_monthly_fee: p.contracted_monthly_fee, currency: p.currency,
      next_action: p.next_action_note, tags: p.tags, opted_out: !!p.opted_out, archived: !!p.archived, ...extra,
    },
    research: rec('research'),
    sources: rec('source'),
    contacts: w.contacts.map((c) => ({
      id: c.id, name: c.name, job_title: c.job_title, business_email: c.email, email_confidence: c.email_confidence,
      business_phone: c.phone, linkedin_profile: c.linkedin_url, source_url: c.source_url, verification_date: c.verification_date,
      primary: !!c.is_primary, do_not_contact: !!c.do_not_contact, contact_notes: c.notes, ...c.extra,
    })),
    opportunities: rec('opportunity'),
    stages: w.stages.map((s) => ({ id: s.id, title: s.title, position: s.position, status: s.status })),
    tasks: w.tasks.map((t) => ({
      id: t.id, stage_id: t.stage_id, title: t.title, description: t.description, status: t.status, priority: t.priority,
      due_date: t.due_date, completed_date: t.completed_at, dependencies: t.dependencies, conditional: !!t.conditional,
      kind: t.kind, message_id: t.message_id, notes: t.notes, ...t.extra,
    })),
    messages: w.messages.map((m) => ({
      id: m.id, type: m.type, channel: m.channel, direction: m.direction, sender: m.sender, recipient: m.recipient,
      contact_id: m.contact_id, subject: m.subject, body: m.body, status: m.status, classification: m.classification,
      created_date: m.created_at, scheduled_date: m.scheduled_date, sent_date: m.sent_at, stage_id: m.stage_id,
      condition: m.condition_text, reply_to_message_id: m.reply_to_message_id, ...m.extra,
    })),
    demos: rec('demo', 'name'),
    meetings: rec('meeting'),
    proposals: rec('proposal'),
    notes: rec('note'),
    suggested_next_actions: suggested_next_actions ?? [],
    follow_up_policy: p.follow_up_policy,
    discovery_questions: p.discovery_questions,
  };
}

export async function exportMany(db: D1Database, ids?: string[]) {
  const all_ = ids?.length ? ids : (await all<{ id: string }>(db, 'SELECT id FROM prospects ORDER BY id')).map((r) => r.id);
  const prospects = [];
  for (const id of all_) prospects.push(await exportProspect(db, id));
  return {
    schema_version: '1.0',
    import_id: `export-${new Date().toISOString().replace(/[:.]/g, '-')}`,
    operation: 'import_multiple_prospects',
    exported_at: now(),
    prospects,
  };
}
