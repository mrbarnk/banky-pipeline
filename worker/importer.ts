// JSON import: validation, merge planning (preview) and atomic commit.
// Merge rules: never duplicate prospects, never delete, never touch sent/received messages,
// never reopen completed tasks, never move the pipeline backwards or overwrite hand-edited
// fields without explicit approval, omitted fields stay unchanged, same import_id is idempotent.
import { z } from 'zod';
import { PIPELINE_KEYS, TASK_STATUS_KEYS, MESSAGE_STATUSES, stageRank, stageLabel, inferTaskKind } from '../shared/constants';
import { normaliseDomain } from '../shared/logic';
import { all, first, hydrate, insertStmt, updateStmt, activityStmt, stmt, now, newId, HttpError, type Stmt } from './db';

// ---------- validation ----------

const lower = (allowed: readonly string[]) =>
  z.preprocess((v) => (typeof v === 'string' ? v.trim().toLowerCase().replace(/[\s-]+/g, '_') : v), z.enum(allowed as [string, ...string[]]));
const optStr = z.string().nullish();
const anyRec = z.object({ id: z.string().min(1).max(120).optional() }).passthrough();

const ProspectIn = z
  .object({
    external_id: z.string().regex(/^[A-Z]{2,4}-\d{3,}$/, 'external_id must look like UK-007').optional(),
    company_name: z.string().min(1).max(300).optional(),
    website: optStr,
    industry: optStr,
    city: optStr,
    area: optStr,
    country: optStr,
    address: optStr,
    phone: optStr,
    general_email: optStr,
    priority: lower(['high', 'medium', 'low']).optional(),
    qualification_score: z.number().nullish(),
    stage: lower(PIPELINE_KEYS).optional(),
    primary_contact_id: optStr,
    estimated_setup_fee: z.number().nullish(),
    estimated_monthly_fee: z.number().nullish(),
    currency: optStr,
    next_action: optStr,
    tags: z.array(z.string()).optional(),
  })
  .passthrough();

const TaskIn = anyRec.extend({
  title: z.string().min(1),
  stage_id: optStr,
  description: optStr,
  status: lower(TASK_STATUS_KEYS).optional(),
  priority: lower(['high', 'medium', 'low']).optional(),
  due_date: optStr,
  completed_date: optStr,
  dependencies: z.array(z.string()).optional(),
  conditional: z.boolean().optional(),
  kind: optStr,
  message_id: optStr,
  notes: optStr,
  position: z.number().optional(),
});
const MessageIn = anyRec.extend({
  type: optStr,
  channel: optStr,
  direction: lower(['outbound', 'inbound', 'internal']).optional(),
  sender: optStr,
  recipient: optStr,
  contact_id: optStr,
  subject: optStr,
  body: z.string().max(100_000).optional(),
  status: lower(MESSAGE_STATUSES).optional(),
  classification: optStr,
  created_date: optStr,
  scheduled_date: optStr,
  sent_date: optStr,
  stage_id: optStr,
  condition: optStr,
  reply_to_message_id: optStr,
});
const ContactIn = anyRec.extend({
  name: z.string().min(1),
  job_title: optStr,
  business_email: optStr,
  email_confidence: optStr,
  business_phone: optStr,
  linkedin_profile: optStr,
  source_url: optStr,
  verification_date: optStr,
  primary: z.boolean().optional(),
  do_not_contact: z.boolean().optional(),
  contact_notes: optStr,
});
const StageIn = anyRec.extend({ title: z.string().min(1), position: z.number().optional(), status: optStr });

export const ProspectPayload = z
  .object({
    schema_version: z.string().optional(),
    import_id: z.string().optional(),
    operation: z.string().optional(),
    prospect: ProspectIn,
    research: z.array(anyRec).optional(),
    sources: z.array(anyRec).optional(),
    contacts: z.array(ContactIn).optional(),
    opportunities: z.array(anyRec).optional(),
    stages: z.array(StageIn).optional(),
    tasks: z.array(TaskIn).optional(),
    messages: z.array(MessageIn).optional(),
    demos: z.array(anyRec).optional(),
    meetings: z.array(anyRec).optional(),
    proposals: z.array(anyRec).optional(),
    notes: z.array(anyRec).optional(),
    suggested_next_actions: z.array(z.any()).optional(),
    follow_up_policy: z.record(z.any()).nullish(),
    discovery_questions: z.array(z.string()).optional(),
  })
  .passthrough();
export type ProspectPayload = z.infer<typeof ProspectPayload>;

const Envelope = z
  .object({
    schema_version: z.string().optional(),
    import_id: z.string().min(3).max(200),
    operation: z.string().optional(),
    prospects: z.array(z.any()).optional(),
    prospect: z.any().optional(),
  })
  .passthrough();

// ---------- mapping between exchange format and table rows ----------

type Collection = 'stages' | 'tasks' | 'messages' | 'contacts' | 'records';
type Mapped = { table: Collection; id: string; cols: Record<string, unknown>; data?: Record<string, unknown>; label: string };

const RECORD_SPECS: Record<string, { kind: string; titleKey: string; prefix: string }> = {
  research: { kind: 'research', titleKey: 'title', prefix: 'R' },
  sources: { kind: 'source', titleKey: 'title', prefix: 'S' },
  opportunities: { kind: 'opportunity', titleKey: 'title', prefix: 'O' },
  demos: { kind: 'demo', titleKey: 'name', prefix: 'D' },
  meetings: { kind: 'meeting', titleKey: 'title', prefix: 'MT' },
  proposals: { kind: 'proposal', titleKey: 'title', prefix: 'P' },
  notes: { kind: 'note', titleKey: 'title', prefix: 'N' },
};

const pick = (o: any, keys: string[]) => {
  const rest: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (!keys.includes(k) && v !== undefined) rest[k] = v;
  return rest;
};
const date = (v: unknown) => (v === undefined ? undefined : v === null || v === '' ? null : String(v));
const bool = (v: unknown) => (v === undefined ? undefined : v ? 1 : 0);

function mapProspect(p: z.infer<typeof ProspectIn>, top: ProspectPayload) {
  const known = [
    'external_id', 'company_name', 'website', 'industry', 'city', 'area', 'country', 'address', 'phone', 'general_email',
    'priority', 'qualification_score', 'stage', 'primary_contact_id', 'estimated_setup_fee', 'estimated_monthly_fee',
    'currency', 'next_action', 'tags',
  ];
  // Read-only on import: contracted revenue, opt-out and archive state are only changed by hand.
  const ignored = ['contracted_setup_fee', 'contracted_monthly_fee', 'opted_out', 'archived', 'progress_percent'];
  const extra = pick(p, [...known, ...ignored]);
  if (top.suggested_next_actions?.length) extra.suggested_next_actions = top.suggested_next_actions;
  return {
    company_name: p.company_name,
    website: p.website,
    domain: p.website !== undefined ? normaliseDomain(p.website) : undefined,
    industry: p.industry,
    city: p.city,
    area: p.area,
    country: p.country,
    address: p.address,
    phone: p.phone,
    general_email: p.general_email,
    priority: p.priority,
    qualification_score: p.qualification_score,
    stage: p.stage,
    estimated_setup_fee: p.estimated_setup_fee,
    estimated_monthly_fee: p.estimated_monthly_fee,
    currency: p.currency ?? undefined,
    next_action_note: p.next_action,
    tags: p.tags ? JSON.stringify(p.tags) : undefined,
    discovery_questions: top.discovery_questions ? JSON.stringify(top.discovery_questions) : undefined,
    follow_up_policy: top.follow_up_policy ? JSON.stringify(top.follow_up_policy) : undefined,
    __extra: extra,
  } as Record<string, unknown>;
}

type IdFor = (prefix: string, given: string | undefined, natural: string | undefined) => string;
const nk = (...parts: unknown[]) => {
  const v = parts.map((x) => (x == null ? '' : String(x).trim().toLowerCase().replace(/\s+/g, ' '))).join('|');
  return v.replace(/\|/g, '') ? v : undefined;
};

/** Natural keys identify an item that came without an id, so re-uploads update it instead of duplicating it. */
export function naturalKey(table: string, row: any): string | undefined {
  switch (table) {
    case 'stages': return nk('stage', row.title);
    case 'tasks': return nk('task', row.title);
    case 'messages': return nk('msg', row.type, row.direction ?? 'outbound', row.subject || String(row.body ?? '').slice(0, 120));
    case 'contacts': return row.email ? nk('contact-email', row.email) : nk('contact-name', row.name);
    case 'records': {
      const d = typeof row.data === 'string' ? JSON.parse(row.data || '{}') : row.data ?? {};
      return nk('rec', row.kind, row.title || d.url || d.source_url || (row.kind === 'note' ? String(d.body ?? d.content ?? d.text ?? '').slice(0, 120) : ''));
    }
  }
  return undefined;
}

function mapNested(payload: ProspectPayload, pid: string, idFor: IdFor): Mapped[] {
  const out: Mapped[] = [];
  (payload.stages ?? []).forEach((s, i) => {
    const id = idFor('ST', s.id, naturalKey('stages', s));
    out.push({ table: 'stages', id, label: s.title, cols: { title: s.title, position: s.position ?? i + 1, status: s.status ?? undefined } });
  });
  (payload.tasks ?? []).forEach((t, i) => {
    const id = idFor('T', t.id, naturalKey('tasks', t));
    const extra = pick(t, ['id', 'stage_id', 'title', 'description', 'status', 'priority', 'due_date', 'completed_date', 'dependencies', 'conditional', 'kind', 'message_id', 'notes', 'position']);
    out.push({
      table: 'tasks',
      id,
      label: t.title,
      cols: {
        stage_id: t.stage_id,
        title: t.title,
        description: t.description,
        status: t.status,
        priority: t.priority,
        due_date: date(t.due_date),
        completed_at: date(t.completed_date),
        dependencies: t.dependencies ? JSON.stringify(t.dependencies) : undefined,
        conditional: bool(t.conditional),
        kind: t.kind !== undefined ? t.kind : inferTaskKind(t.title) ?? undefined,
        message_id: t.message_id,
        notes: t.notes,
        position: t.position ?? i + 1,
        extra: Object.keys(extra).length ? JSON.stringify(extra) : undefined,
      },
    });
  });
  (payload.messages ?? []).forEach((m) => {
    const id = idFor('M', m.id, naturalKey('messages', m));
    const extra = pick(m, ['id', 'type', 'channel', 'direction', 'sender', 'recipient', 'contact_id', 'subject', 'body', 'status', 'classification', 'created_date', 'scheduled_date', 'sent_date', 'stage_id', 'condition', 'reply_to_message_id']);
    out.push({
      table: 'messages',
      id,
      label: m.subject || m.type || 'Message',
      cols: {
        type: m.type,
        channel: m.channel ?? undefined,
        direction: m.direction,
        sender: m.sender,
        recipient: m.recipient,
        contact_id: m.contact_id,
        subject: m.subject,
        body: m.body,
        status: m.status,
        classification: m.classification,
        scheduled_date: date(m.scheduled_date),
        sent_at: date(m.sent_date),
        stage_id: m.stage_id,
        condition_text: m.condition,
        reply_to_message_id: m.reply_to_message_id,
        extra: Object.keys(extra).length ? JSON.stringify(extra) : undefined,
        __created: m.created_date ?? undefined,
      },
    });
  });
  (payload.contacts ?? []).forEach((c) => {
    const id = idFor('C', c.id, naturalKey('contacts', { email: c.business_email, name: c.name }));
    const extra = pick(c, ['id', 'name', 'job_title', 'business_email', 'email_confidence', 'business_phone', 'linkedin_profile', 'source_url', 'verification_date', 'primary', 'do_not_contact', 'contact_notes']);
    out.push({
      table: 'contacts',
      id,
      label: c.name,
      cols: {
        name: c.name,
        job_title: c.job_title,
        email: c.business_email,
        email_confidence: c.email_confidence ?? (c.business_email ? 'unconfirmed' : undefined),
        phone: c.business_phone,
        linkedin_url: c.linkedin_profile,
        source_url: c.source_url,
        verification_date: date(c.verification_date),
        is_primary: c.primary !== undefined ? bool(c.primary) : payload.prospect.primary_contact_id ? bool(payload.prospect.primary_contact_id === c.id) : undefined,
        do_not_contact: bool(c.do_not_contact),
        notes: c.contact_notes,
        extra: Object.keys(extra).length ? JSON.stringify(extra) : undefined,
      },
    });
  });
  for (const [key, spec] of Object.entries(RECORD_SPECS)) {
    const list = (payload as any)[key] as any[] | undefined;
    (list ?? []).forEach((r, i) => {
      const title = r[spec.titleKey] ?? (spec.kind === 'note' ? null : r.title ?? null);
      const id = idFor(spec.prefix, r.id, naturalKey('records', { kind: spec.kind, title, data: r }));
      const data = pick(r, ['id', spec.titleKey]);
      out.push({ table: 'records', id, label: title ?? spec.kind, cols: { kind: spec.kind, title, position: i + 1 }, data });
    });
  }
  return out.map((m) => ({ ...m, cols: { ...m.cols, prospect_id: pid } }));
}

// ---------- planning ----------

export type Change = { collection: string; id: string; label: string; field?: string; from?: unknown; to?: unknown };
export type Conflict = Change & { key: string; reason: string };
export type ProspectPlan = {
  id: string;
  company_name: string;
  action: 'create' | 'update' | 'unchanged' | 'blocked';
  matched_by?: 'id' | 'domain';
  created: Change[];
  updated: Change[];
  unchanged: number;
  protected: (Change & { reason: string })[];
  conflicts: Conflict[];
  errors: string[];
  warnings: string[];
};
export type ImportPlan = {
  import_id: string;
  already_applied: boolean;
  prospects: ProspectPlan[];
  errors: string[];
  statements: Stmt[];
};

const eq = (a: unknown, b: unknown) => {
  if ((a === null || a === undefined) && (b === null || b === undefined)) return true;
  if (typeof a === 'string' && typeof b === 'string' && /^[[{]/.test(a) && /^[[{]/.test(b)) {
    try {
      return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b));
    } catch {
      /* fall through */
    }
  }
  return a === b || String(a) === String(b);
};
const show = (v: unknown) => {
  if (typeof v !== 'string') return v;
  if (/^[[{]/.test(v)) {
    try {
      return JSON.parse(v);
    } catch {
      /* ignore */
    }
  }
  return v.length > 240 ? v.slice(0, 240) + '…' : v;
};

export async function sha256(text: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableStringify((v as any)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

async function nextProspectNumber(db: D1Database): Promise<number> {
  const rows = await all<{ id: string }>(db, "SELECT id FROM prospects WHERE id LIKE 'UK-%'");
  return rows.reduce((m, r) => Math.max(m, Number(r.id.slice(3)) || 0), 0) + 1;
}
export const formatProspectId = (n: number) => `UK-${String(n).padStart(3, '0')}`;

export async function planImport(db: D1Database, raw: unknown, approvals: string[] = []): Promise<ImportPlan> {
  const env = Envelope.safeParse(raw);
  if (!env.success) throw new HttpError(400, 'Not a valid import file', env.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const importId = env.data.import_id;
  const hash = await sha256(stableStringify(raw));
  const plan: ImportPlan = { import_id: importId, already_applied: false, prospects: [], errors: [], statements: [] };

  const prior = await first<{ content_hash: string }>(db, 'SELECT content_hash FROM imports WHERE import_id = ?', importId);
  if (prior) {
    if (prior.content_hash === hash) {
      plan.already_applied = true;
      return plan;
    }
    plan.errors.push(`import_id "${importId}" was already used for a different file. Give this file a new import_id.`);
    return plan;
  }

  const items: unknown[] = env.data.prospects ?? (env.data.prospect ? [raw] : []);
  if (!items.length) plan.errors.push('The file contains no prospect (expected "prospect" or "prospects").');

  const approve = new Set(approvals);
  let nextNum = await nextProspectNumber(db);
  const seenIds = new Set<string>();
  const ts = now();

  for (const [idx, item] of items.entries()) {
    const parsed = ProspectPayload.safeParse(item);
    if (!parsed.success) {
      plan.errors.push(...parsed.error.issues.map((i) => `prospects[${idx}].${i.path.join('.')}: ${i.message}`));
      continue;
    }
    const pp = await planProspect(db, parsed.data, { approve, ts, importId, seenIds, allocate: () => formatProspectId(nextNum++) });
    plan.prospects.push(pp.plan);
    plan.statements.push(...pp.statements);
  }

  const hasErrors = plan.errors.length > 0 || plan.prospects.some((p) => p.errors.length);
  if (!hasErrors) {
    const summary = plan.prospects.map((p) => ({ id: p.id, action: p.action, created: p.created.length, updated: p.updated.length, conflicts_skipped: p.conflicts.filter((c) => !approve.has(c.key)).length }));
    plan.statements.push(stmt('INSERT INTO imports (import_id, content_hash, operation, summary, created_at) VALUES (?, ?, ?, ?, ?)', importId, hash, env.data.operation ?? null, JSON.stringify(summary), ts));
  } else {
    plan.statements = [];
  }
  return plan;
}

async function planProspect(
  db: D1Database,
  payload: ProspectPayload,
  ctx: { approve: Set<string>; ts: string; importId: string; seenIds: Set<string>; allocate: () => string },
): Promise<{ plan: ProspectPlan; statements: Stmt[] }> {
  const p = payload.prospect;
  const domain = normaliseDomain(p.website);
  const statements: Stmt[] = [];
  const plan: ProspectPlan = {
    id: p.external_id ?? '',
    company_name: p.company_name ?? '',
    action: 'unchanged',
    created: [],
    updated: [],
    unchanged: 0,
    protected: [],
    conflicts: [],
    errors: [],
    warnings: [],
  };

  // --- match the prospect ---
  let existing: any = null;
  if (p.external_id) existing = hydrate(await first(db, 'SELECT * FROM prospects WHERE id = ?', p.external_id));
  const byDomain = domain ? hydrate(await first(db, 'SELECT * FROM prospects WHERE domain = ?', domain)) : null;
  if (existing) {
    plan.matched_by = 'id';
    if (byDomain && byDomain.id !== existing.id) plan.warnings.push(`Website domain ${domain} also belongs to ${byDomain.id} (${byDomain.company_name}).`);
  } else if (byDomain) {
    if (p.external_id) {
      plan.errors.push(`${p.external_id} is new, but its website (${domain}) already belongs to ${byDomain.id} "${byDomain.company_name}". Set external_id to ${byDomain.id} to update it instead of creating a duplicate.`);
    } else {
      existing = byDomain;
      plan.matched_by = 'domain';
      plan.warnings.push(`Matched to ${byDomain.id} by website domain ${domain}.`);
    }
  } else if (p.company_name) {
    const byName = await first<{ id: string }>(db, 'SELECT id FROM prospects WHERE lower(company_name) = lower(?)', p.company_name);
    if (byName && byName.id !== p.external_id) plan.warnings.push(`A prospect named "${p.company_name}" already exists as ${byName.id}. Check this isn't a duplicate.`);
  }

  const pid = existing?.id ?? p.external_id ?? ctx.allocate();
  plan.id = pid;
  plan.company_name = p.company_name ?? existing?.company_name ?? '';
  if (ctx.seenIds.has(pid)) plan.errors.push(`${pid} appears more than once in this file.`);
  ctx.seenIds.add(pid);
  if (!existing && !p.company_name) plan.errors.push(`${pid}: company_name is required for a new prospect.`);
  if (plan.errors.length) {
    plan.action = 'blocked';
    return { plan, statements: [] };
  }

  // --- prospect row ---
  const mapped = mapProspect(p, payload);
  const extraIn = mapped.__extra as Record<string, unknown>;
  delete mapped.__extra;
  if (!existing) {
    plan.action = 'create';
    statements.push(
      insertStmt('prospects', {
        id: pid,
        ...Object.fromEntries(Object.entries(mapped).filter(([, v]) => v !== undefined)),
        priority: mapped.priority ?? 'medium',
        stage: mapped.stage ?? 'discovered',
        currency: mapped.currency ?? 'GBP',
        extra: JSON.stringify(extraIn),
        created_at: ctx.ts,
        updated_at: ctx.ts,
        last_activity_at: ctx.ts,
      }),
    );
    plan.created.push({ collection: 'prospect', id: pid, label: p.company_name! });
  } else {
    const patch: Record<string, unknown> = {};
    const edited: string[] = existing.edited_fields ?? [];
    for (const [field, to] of Object.entries(mapped)) {
      if (to === undefined) continue;
      const from = typeof existing[field] === 'object' && existing[field] !== null ? JSON.stringify(existing[field]) : existing[field];
      if (eq(from, to)) continue;
      const change = { collection: 'prospect', id: pid, label: plan.company_name, field, from: show(from), to: show(to) };
      let reason: string | null = null;
      if (field === 'stage') {
        const rf = stageRank(String(from)), rt = stageRank(String(to));
        if (['won', 'lost'].includes(String(from))) reason = `Deal is already marked ${stageLabel(String(from))}.`;
        else if (rf !== null && rt !== null && rt < rf) reason = `Would move the pipeline backwards (${stageLabel(String(from))} → ${stageLabel(String(to))}).`;
      }
      if (!reason && edited.includes(field)) reason = 'You edited this field by hand.';
      if (reason) {
        const key = `prospect:${pid}:${field}`;
        plan.conflicts.push({ ...change, key, reason });
        if (!ctx.approve.has(key)) continue;
      }
      patch[field] = to;
      plan.updated.push(change);
    }
    // extra: merge new keys, never drop old ones
    const mergedExtra = { ...(existing.extra ?? {}), ...extraIn };
    if (JSON.stringify(mergedExtra) !== JSON.stringify(existing.extra ?? {})) patch.extra = JSON.stringify(mergedExtra);
    if (Object.keys(patch).length) {
      patch.updated_at = ctx.ts;
      patch.last_activity_at = ctx.ts;
      statements.push(updateStmt('prospects', pid, patch)!);
    }
  }

  // --- nested records ---
  const usedIds = new Set<string>();
  // Items without an id are matched to an existing item of this prospect by what they are
  // (task title, contact email, message type + subject, record title/URL), so re-uploads don't duplicate them.
  const byNatural = new Map<string, string>();
  if (existing) {
    for (const t of ['stages', 'tasks', 'messages', 'contacts', 'records'] as const) {
      for (const r of await all<any>(db, `SELECT * FROM ${t} WHERE prospect_id = ?`, pid)) {
        const k = naturalKey(t, r);
        if (k && !byNatural.has(`${t}:${k}`)) byNatural.set(`${t}:${k}`, r.id);
      }
    }
  }
  const prefixTable: Record<string, string> = { ST: 'stages', T: 'tasks', M: 'messages', C: 'contacts' };
  const claimed = new Set<string>();
  const idFor: IdFor = (prefix, given, natural) => {
    if (given) return given;
    const table = prefixTable[prefix] ?? 'records';
    const hit = natural ? byNatural.get(`${table}:${natural}`) : undefined;
    if (hit && !claimed.has(hit)) {
      claimed.add(hit);
      return hit;
    }
    return newId(`${pid}-${prefix}`);
  };
  const nested = mapNested(payload, pid, idFor);

  const tables: Collection[] = ['stages', 'tasks', 'messages', 'contacts', 'records'];
  const existingRows = new Map<string, any>();
  for (const t of tables) {
    const ids = nested.filter((n) => n.table === t).map((n) => n.id);
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      const rows = await all(db, `SELECT * FROM ${t} WHERE id IN (${chunk.map(() => '?').join(',')})`, ...chunk);
      for (const r of rows) existingRows.set(`${t}:${r.id}`, hydrate(r));
    }
  }

  // Insert order matters for foreign keys: stages before tasks.
  for (const n of nested) {
    if (usedIds.has(`${n.table}:${n.id}`)) {
      plan.errors.push(`Duplicate id ${n.id} in ${n.table}.`);
      continue;
    }
    usedIds.add(`${n.table}:${n.id}`);
    const cur = existingRows.get(`${n.table}:${n.id}`);
    const collection = n.table === 'records' ? String(n.cols.kind) : n.table.replace(/s$/, '');
    if (cur && cur.prospect_id !== pid) {
      plan.errors.push(`${n.table} id ${n.id} already belongs to ${cur.prospect_id}.`);
      continue;
    }
    const created = (n.cols as any).__created;
    delete (n.cols as any).__created;
    if (!cur) {
      const row: Record<string, unknown> = { id: n.id, ...n.cols, created_at: created ? toIso(created) : ctx.ts, updated_at: ctx.ts };
      if (n.data) row.data = JSON.stringify(n.data);
      if (n.table === 'messages') {
        row.body ??= '';
        if (row.status === 'sent' || row.status === 'received') plan.warnings.push(`New message "${n.label}" is recorded as already ${row.status}.`);
      }
      statements.push(insertStmt(n.table, row));
      plan.created.push({ collection, id: n.id, label: n.label });
      continue;
    }

    // existing nested record: field-by-field merge
    const edited: string[] = cur.edited_fields ?? [];
    const patch: Record<string, unknown> = {};
    if (n.table === 'messages' && ['sent', 'received'].includes(cur.status)) {
      const differs = Object.entries(n.cols).some(([f, v]) => v !== undefined && f !== 'prospect_id' && !eq(cur[f], v));
      if (differs) plan.protected.push({ collection, id: n.id, label: n.label, reason: `Message is already ${cur.status}; its history is never changed by imports.` });
      else plan.unchanged++;
      continue;
    }
    const fields: [string, unknown, unknown][] = Object.entries(n.cols)
      .filter(([f, v]) => v !== undefined && f !== 'prospect_id' && f !== 'position')
      .map(([f, v]) => [f, typeof cur[f] === 'object' && cur[f] !== null ? JSON.stringify(cur[f]) : cur[f], v]);
    let newData: Record<string, unknown> | null = null;
    if (n.data) {
      newData = { ...(cur.data ?? {}) };
      for (const [k, v] of Object.entries(n.data)) {
        if (v === undefined || eq(JSON.stringify(cur.data?.[k] ?? null), JSON.stringify(v))) continue;
        fields.push([`data.${k}`, cur.data?.[k], v]);
      }
    }
    let touched = false;
    for (const [field, from, to] of fields) {
      if (eq(from, to)) continue;
      const change = { collection, id: n.id, label: n.label, field, from: show(from), to: show(to) };
      if (n.table === 'tasks' && cur.status === 'completed' && (field === 'status' || field === 'completed_at')) {
        plan.protected.push({ ...change, reason: 'Completed tasks are never reopened by imports.' });
        continue;
      }
      if (n.table === 'contacts' && field === 'do_not_contact' && cur.do_not_contact === 1) {
        plan.protected.push({ ...change, reason: 'Do-not-contact can only be lifted by hand.' });
        continue;
      }
      if (n.table === 'messages' && field === 'status' && ['sent', 'received'].includes(String(to))) {
        const key = `${n.table}:${n.id}:status`;
        plan.conflicts.push({ ...change, key, reason: 'Import wants to mark this message as sent. Only approve if you really sent it.' });
        if (!ctx.approve.has(key)) continue;
      }
      if (n.table === 'stages' && field === 'status' && from === 'completed') {
        plan.protected.push({ ...change, reason: 'Completed stages are never reopened by imports.' });
        continue;
      }
      const baseField = field.replace(/^data\./, '');
      if (edited.includes(baseField) || edited.includes(field)) {
        const key = `${n.table}:${n.id}:${field}`;
        plan.conflicts.push({ ...change, key, reason: 'You edited this field by hand.' });
        if (!ctx.approve.has(key)) continue;
      }
      touched = true;
      plan.updated.push(change);
      if (field.startsWith('data.')) newData![field.slice(5)] = to;
      else patch[field] = to;
    }
    if (!touched) {
      plan.unchanged++;
      continue;
    }
    if (newData) patch.data = JSON.stringify(newData);
    if (n.table === 'messages' && (patch.body !== undefined || patch.subject !== undefined)) {
      statements.push(stmt('INSERT INTO message_revisions (message_id, subject, body, status, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)', n.id, cur.subject, cur.body, cur.status, `Replaced by import ${ctx.importId}`, ctx.ts));
    }
    patch.updated_at = ctx.ts;
    statements.push(updateStmt(n.table, n.id, patch)!);
  }

  // Validate references within the payload
  const stageIds = new Set([...nested.filter((n) => n.table === 'stages').map((n) => n.id)]);
  if (existing) for (const r of await all<{ id: string }>(db, 'SELECT id FROM stages WHERE prospect_id = ?', pid)) stageIds.add(r.id);
  for (const n of nested.filter((n) => n.table === 'tasks')) {
    const sid = n.cols.stage_id as string | null | undefined;
    if (sid && !stageIds.has(sid)) plan.errors.push(`Task ${n.id} refers to unknown stage ${sid}.`);
  }

  if (plan.errors.length) {
    plan.action = 'blocked';
    return { plan, statements: [] };
  }
  if (plan.action !== 'create') plan.action = plan.updated.length || plan.created.length ? 'update' : 'unchanged';

  if (plan.action === 'create') {
    statements.push(activityStmt(pid, 'created', `Prospect created from import ${ctx.importId}`, { import_id: ctx.importId }, ctx.ts));
  } else if (plan.action === 'update') {
    const counts = countBy(plan.created.filter((c) => c.collection !== 'prospect'), 'collection');
    const parts = [
      ...Object.entries(counts).map(([k, v]) => `${v} new ${k}${v === 1 ? '' : 's'}`),
      plan.updated.length ? `${plan.updated.length} field${plan.updated.length === 1 ? '' : 's'} updated` : '',
    ].filter(Boolean);
    statements.push(activityStmt(pid, 'import', `Import ${ctx.importId}: ${parts.join(', ')}`, { import_id: ctx.importId, updated: plan.updated }, ctx.ts));
    const st = plan.updated.find((u) => u.collection === 'prospect' && u.field === 'stage');
    if (st) statements.push(activityStmt(pid, 'stage', `Stage changed: ${stageLabel(String(st.from))} → ${stageLabel(String(st.to))} (import)`, null, ctx.ts));
  }
  return { plan, statements };
}

const countBy = (xs: Change[], k: keyof Change) =>
  xs.reduce<Record<string, number>>((m, x) => ((m[String(x[k])] = (m[String(x[k])] ?? 0) + 1), m), {});
const toIso = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d}T09:00:00.000Z` : d);
