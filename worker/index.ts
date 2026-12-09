import { Hono } from 'hono';
import { z } from 'zod';
import { authenticate, authMode, checkPassword, sessionCookie, clearCookie } from './auth';
import { batch, HttpError, type Env } from './db';
import { planImport } from './importer';
import * as svc from './services';
import * as mail from './mail';
import { MESSAGE_STATUSES, PIPELINE_KEYS, TASK_STATUS_KEYS, RECORD_KINDS } from '../shared/constants';

type Vars = { email: string };
const app = new Hono<{ Bindings: Env; Variables: Vars }>();

app.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.message, details: err.details }, err.status as 400);
  if (err instanceof z.ZodError) return c.json({ error: 'Invalid input', details: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`) }, 400);
  console.error(err);
  return c.json({ error: 'Something went wrong on the server' }, 500);
});

// Login endpoints (the only API routes reachable without being signed in).
const isSecure = (url: string) => url.startsWith('https://');
app.get('/api/auth', (c) => c.json({ mode: authMode(c.env) }, 200, { 'Cache-Control': 'no-store' }));
app.post('/api/login', async (c) => {
  if (authMode(c.env) !== 'password') return c.json({ error: 'Password login is not enabled' }, 400);
  const body = (await c.req.json().catch(() => ({}))) as { password?: unknown };
  const ok = typeof body.password === 'string' && body.password.length <= 200 && (await checkPassword(c.env, body.password));
  if (!ok) {
    await new Promise((r) => setTimeout(r, 1000)); // slow down guessing
    return c.json({ error: 'Wrong password' }, 401);
  }
  c.header('Set-Cookie', await sessionCookie(c.env, isSecure(c.req.url)));
  return c.json({ ok: true });
});
app.post('/api/logout', (c) => {
  c.header('Set-Cookie', clearCookie(isSecure(c.req.url)));
  return c.json({ ok: true });
});

// cf-mail reply webhook: authenticated by its HMAC signature, not by a user session.
app.post('/api/webhooks/cfmail', async (c) => {
  if (!c.env.CFMAIL_WEBHOOK_SECRET) return c.json({ error: 'Not found' }, 404);
  const raw = await c.req.text();
  const ok = await mail.verifyWebhook(c.env, raw, c.req.header('x-cfmail-timestamp') ?? null, c.req.header('x-cfmail-signature') ?? null);
  if (!ok) return c.json({ error: 'Bad signature' }, 401);
  let evt: any;
  try {
    evt = JSON.parse(raw);
  } catch {
    return c.json({ error: 'Bad JSON' }, 400);
  }
  if (evt?.event !== 'message.received') return c.json({ ok: true, ignored: evt?.event ?? null });
  return c.json({ ok: true, result: await mail.ingest(c.env, evt.data) });
});

// Every other API route requires a signed-in user (Cloudflare Access, or the password session).
app.use('/api/*', async (c, next) => {
  const r = await authenticate(c.req.raw, c.env);
  if (!r.ok) return c.json({ error: 'Unauthorised', reason: r.reason }, 401);
  c.set('email', r.email);
  await next();
  c.header('Cache-Control', 'no-store');
});

const parse = async <T extends z.ZodTypeAny>(c: { req: { json: () => Promise<unknown> } }, schema: T): Promise<z.infer<T>> => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HttpError(400, 'Body must be JSON');
  }
  return schema.parse(raw);
};

const s = z.string().max(20_000);
const ns = s.nullish();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().or(z.literal(''));
const money = z.number().nonnegative().nullish();

const ProspectPatch = z
  .object({
    company_name: z.string().min(1).max(300), website: ns, industry: ns, city: ns, area: ns, country: ns, address: ns, phone: ns,
    general_email: ns, priority: z.enum(['high', 'medium', 'low']), qualification_score: z.number().min(0).max(100).nullish(),
    stage: z.enum(PIPELINE_KEYS as [string, ...string[]]), estimated_setup_fee: money, estimated_monthly_fee: money,
    contracted_setup_fee: money, contracted_monthly_fee: money, currency: z.string().max(3), next_action_note: ns,
    tags: z.array(z.string().max(60)).max(30), discovery_questions: z.array(s).max(50), archived: z.union([z.literal(0), z.literal(1)]),
    opted_out: z.union([z.literal(0), z.literal(1)]),
  })
  .partial();

const TaskBody = z
  .object({
    title: z.string().min(1).max(500), description: ns, status: z.enum(TASK_STATUS_KEYS as [string, ...string[]]),
    priority: z.enum(['high', 'medium', 'low']), due_date: date, dependencies: z.array(z.string()).max(50), conditional: z.boolean(),
    notes: ns, stage_id: ns, kind: ns,
  })
  .partial();

const MessageBody = z
  .object({
    type: ns, channel: z.string().max(30), direction: z.enum(['outbound', 'inbound', 'internal']), sender: ns, recipient: ns, contact_id: ns,
    subject: ns, body: z.string().max(100_000), status: z.enum(MESSAGE_STATUSES), classification: ns, stage_id: ns, condition_text: ns,
    reply_to_message_id: ns, scheduled_date: date, revision_reason: ns,
  })
  .partial();

const ContactBody = z
  .object({
    name: z.string().min(1).max(200), job_title: ns, email: z.string().email().nullish().or(z.literal('')),
    email_confidence: z.enum(['published', 'found_elsewhere', 'unconfirmed']).nullish(), phone: ns, linkedin_url: ns, source_url: ns,
    verification_date: date, is_primary: z.boolean(), do_not_contact: z.boolean(), notes: ns,
  })
  .partial();

const RecordBody = z.object({
  kind: z.enum(RECORD_KINDS).optional(),
  title: z.string().max(500).nullish(),
  data: z.record(z.unknown()).optional(),
});

const ReplyBody = z.object({
  body: z.string().min(1).max(100_000), channel: z.string().max(30).optional(), subject: z.string().max(500).optional(),
  sender: z.string().max(200).optional(), contact_id: z.string().optional(), received_at: z.string().optional(),
  classification: z.enum(['interested', 'information_request', 'objection', 'referral', 'not_interested', 'other']).optional(),
  reply_to_message_id: z.string().optional(), opt_out: z.boolean().optional(),
});

const api = app.basePath('/api');

api.get('/me', (c) => c.json({ email: c.get('email') }));
api.get('/dashboard', async (c) => c.json(await svc.dashboard(c.env.DB)));
api.get('/tasks', async (c) => c.json(await svc.taskViews(c.env.DB)));
api.get('/search', async (c) => c.json(await svc.search(c.env.DB, c.req.query('q') ?? '')));

api.get('/prospects', async (c) => c.json(await svc.listProspects(c.env.DB, { archived: c.req.query('archived') === '1' })));
api.post('/prospects', async (c) => c.json(await svc.createProspect(c.env.DB, await parse(c, ProspectPatch)), 201));
api.get('/prospects/:id', async (c) => c.json(await svc.loadWorkspace(c.env.DB, c.req.param('id'))));
api.patch('/prospects/:id', async (c) => c.json(await svc.updateProspect(c.env.DB, c.req.param('id'), await parse(c, ProspectPatch))));
api.delete('/prospects/:id', async (c) => {
  if (c.req.query('confirm') !== c.req.param('id')) throw new HttpError(400, 'Pass ?confirm=<prospect id> to permanently delete');
  await svc.deleteProspect(c.env.DB, c.req.param('id'));
  return c.json({ ok: true });
});
api.post('/prospects/:id/opened', async (c) => (await svc.markOpened(c.env.DB, c.req.param('id')), c.json({ ok: true })));
api.get('/prospects/:id/export', async (c) => {
  const id = c.req.param('id');
  const body = { schema_version: '1.0', import_id: `export-${id}-${Date.now()}`, operation: 'upsert_prospect', exported_at: new Date().toISOString(), ...(await svc.exportProspect(c.env.DB, id)) };
  return c.json(body);
});

api.post('/prospects/:id/stages', async (c) => c.json({ id: await svc.createStage(c.env.DB, c.req.param('id'), await parse(c, z.object({ title: z.string().min(1).max(200) }))) }, 201));
api.patch('/stages/:id', async (c) => {
  await svc.updateStage(c.env.DB, c.req.param('id'), await parse(c, z.object({ title: z.string().min(1).max(200), status: z.string().max(30) }).partial()));
  return c.json({ ok: true });
});
api.post('/stages/:id/move', async (c) => {
  const { dir } = await parse(c, z.object({ dir: z.union([z.literal(-1), z.literal(1)]) }));
  await svc.moveItem(c.env.DB, 'stages', c.req.param('id'), dir);
  return c.json({ ok: true });
});

api.post('/prospects/:id/tasks', async (c) => c.json({ id: await svc.createTask(c.env.DB, c.req.param('id'), await parse(c, TaskBody)) }, 201));
api.patch('/tasks/:id', async (c) => (await svc.updateTask(c.env.DB, c.req.param('id'), await parse(c, TaskBody)), c.json({ ok: true })));
api.post('/tasks/:id/move', async (c) => {
  const { dir } = await parse(c, z.object({ dir: z.union([z.literal(-1), z.literal(1)]) }));
  await svc.moveItem(c.env.DB, 'tasks', c.req.param('id'), dir);
  return c.json({ ok: true });
});

api.post('/prospects/:id/messages', async (c) => c.json({ id: await svc.createMessage(c.env.DB, c.req.param('id'), await parse(c, MessageBody)) }, 201));
api.patch('/messages/:id', async (c) => (await svc.updateMessage(c.env.DB, c.req.param('id'), await parse(c, MessageBody)), c.json({ ok: true })));
api.post('/messages/:id/sent', async (c) => {
  const { sent_at } = await parse(c, z.object({ sent_at: z.string().optional() }));
  await svc.markSent(c.env.DB, c.req.param('id'), sent_at);
  return c.json({ ok: true });
});
api.get('/messages/:id/revisions', async (c) => c.json(await svc.messageRevisions(c.env.DB, c.req.param('id'))));
api.get('/mail/status', async (c) => c.json(await mail.status(c.env)));
api.post('/mail/check', async (c) => c.json(await mail.check(c.env)));
api.post('/mail/sync', async (c) => c.json(await mail.poll(c.env)));
api.get('/messages/:id/email-preview', async (c) => {
  const r = await mail.prepare(c.env, c.req.param('id'), c.req.query('to') || undefined);
  return c.json({ to: r.to, subject: r.subject, threaded: !!r.thread });
});
api.post('/messages/:id/send-email', async (c) => {
  const body = await parse(c, z.object({ to: z.string().max(320).optional(), subject: z.string().max(300).optional() }));
  return c.json(await mail.send(c.env, c.req.param('id'), body.to, body.subject));
});
api.post('/prospects/:id/replies', async (c) => c.json({ id: await svc.recordReply(c.env.DB, c.req.param('id'), await parse(c, ReplyBody)) }, 201));

api.post('/prospects/:id/contacts', async (c) => c.json({ id: await svc.saveContact(c.env.DB, c.req.param('id'), null, await parse(c, ContactBody)) }, 201));
api.patch('/prospects/:id/contacts/:cid', async (c) => c.json({ id: await svc.saveContact(c.env.DB, c.req.param('id'), c.req.param('cid'), await parse(c, ContactBody)) }));
api.delete('/contacts/:id', async (c) => (await svc.deleteContact(c.env.DB, c.req.param('id')), c.json({ ok: true })));

api.post('/prospects/:id/records', async (c) => c.json({ id: await svc.saveRecord(c.env.DB, c.req.param('id'), null, await parse(c, RecordBody)) }, 201));
api.patch('/prospects/:id/records/:rid', async (c) => c.json({ id: await svc.saveRecord(c.env.DB, c.req.param('id'), c.req.param('rid'), await parse(c, RecordBody)) }));
api.delete('/records/:id', async (c) => (await svc.deleteRecord(c.env.DB, c.req.param('id')), c.json({ ok: true })));

// Import: preview never writes; commit re-plans server-side and applies atomically.
const ImportBody = z.object({ payload: z.unknown(), approve: z.array(z.string()).optional() });
const publicPlan = (p: Awaited<ReturnType<typeof planImport>>) => ({ ...p, statements: undefined });
api.post('/import/preview', async (c) => {
  const { payload, approve } = await parse(c, ImportBody);
  return c.json(publicPlan(await planImport(c.env.DB, payload, approve)));
});
api.post('/import/commit', async (c) => {
  const { payload, approve } = await parse(c, ImportBody);
  const plan = await planImport(c.env.DB, payload, approve);
  if (plan.already_applied) return c.json({ ...publicPlan(plan), applied: false, message: 'This import was already applied. Nothing changed.' });
  if (plan.errors.length || plan.prospects.some((p) => p.errors.length)) return c.json({ ...publicPlan(plan), applied: false, error: 'Fix the errors before importing' }, 422);
  await batch(c.env.DB, plan.statements);
  return c.json({ ...publicPlan(plan), applied: true });
});
api.get('/imports', async (c) => {
  const r = await c.env.DB.prepare('SELECT * FROM imports ORDER BY created_at DESC LIMIT 100').all();
  return c.json((r.results ?? []).map((x: any) => ({ ...x, summary: JSON.parse(x.summary) })));
});

api.get('/export', async (c) => {
  const ids = c.req.query('ids')?.split(',').filter(Boolean);
  return c.json(await svc.exportMany(c.env.DB, ids));
});

api.get('/settings', async (c) => c.json(await svc.getSettings(c.env.DB)));
api.put('/settings', async (c) => {
  const body = await parse(
    c,
    z.object({
      follow_up_policy: z.object({ offsets: z.array(z.number().int().min(1).max(60)).min(1).max(3), max_followups: z.number().int().min(0).max(3) }).partial(),
      display_timezone: z.string().max(60),
      sender_name: z.string().max(200),
      sender_business: z.string().max(200),
      sender_email: z.union([z.literal(''), z.string().email().max(200)]),
    }).partial(),
  );
  const cur = await svc.getSettings(c.env.DB);
  if (body.follow_up_policy) body.follow_up_policy = { ...cur.follow_up_policy, ...body.follow_up_policy };
  return c.json(await svc.putSettings(c.env.DB, body));
});

api.all('*', (c) => c.json({ error: 'Not found' }, 404));

export default {
  fetch: app.fetch,
  // Cron fallback: pick up replies even if the webhook isn't set up.
  async scheduled(_evt: ScheduledController, env: Env, ctx: ExecutionContext) {
    if (mail.mailEnabled(env)) ctx.waitUntil(mail.poll(env).then(() => undefined, (e) => console.error('mail poll failed', e)));
  },
};
export { app };
