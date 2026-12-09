import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import app from '../worker/index';
import { createD1 } from './d1shim';
import { addBusinessDays, bankHolidays } from '../shared/dates';

const batchFile = JSON.parse(readFileSync('seed/UK_Lettings_Batch_001.json', 'utf8'));
const uk007 = JSON.parse(readFileSync('seed/UK-007.json', 'utf8'));
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

let db: ReturnType<typeof createD1>;
let env: any;
const call = async (method: string, path: string, body?: unknown, e = env) => {
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, e);
  const json: any = await res.json();
  return { status: res.status, json };
};
const ws = async (id: string) => (await call('GET', `/api/prospects/${id}`)).json;
const importFile = async (payload: unknown, approve?: string[]) => call('POST', '/api/import/commit', { payload, approve });

beforeEach(() => {
  db = createD1();
  env = { DB: db, DEV_AUTH_BYPASS: 'true' };
});

describe('UK business days', () => {
  it('skips weekends and England & Wales bank holidays', () => {
    expect([...bankHolidays(2026)]).toEqual(expect.arrayContaining(['2026-04-03', '2026-04-06', '2026-12-25', '2026-12-28']));
    expect(addBusinessDays('2026-12-09', 4)).toBe('2026-12-15'); // Wed + 4 → Tue
    expect(addBusinessDays('2026-12-21', 4)).toBe('2026-12-29'); // over Christmas + Boxing Day substitute
  });
});

describe('access control', () => {
  it('rejects API calls when Access is not configured and no dev bypass', async () => {
    const r = await call('GET', '/api/prospects', undefined, { DB: db });
    expect(r.status).toBe(401);
  });
  it('rejects calls without an Access token', async () => {
    const r = await call('GET', '/api/prospects', undefined, { DB: db, ACCESS_TEAM_DOMAIN: 'x.cloudflareaccess.com', ACCESS_AUD: 'aud' });
    expect(r.status).toBe(401);
    expect(r.json.reason).toMatch(/Missing/);
  });
  it('rejects a forged token', async () => {
    const fake = ['eyJhbGciOiJub25lIn0', 'eyJlbWFpbCI6ImFAYi5jIn0', ''].join('.');
    const res = await app.request('/api/prospects', { headers: { 'cf-access-jwt-assertion': fake } }, { DB: db, ACCESS_TEAM_DOMAIN: 'x.cloudflareaccess.com', ACCESS_AUD: 'aud' });
    expect(res.status).toBe(401);
  });
});

describe('password login', () => {
  const pw = 'correct horse battery staple';
  const req = (path: string, init: RequestInit, e: any) => app.request(path, { ...init, headers: { 'content-type': 'application/json', ...(init.headers ?? {}) } }, e);
  it('rejects without a session, accepts the right password and keeps the session', async () => {
    const e = { DB: db, APP_PASSWORD: pw, DEV_AUTH_BYPASS: 'true' }; // bypass must not apply once a password is set
    expect((await req('https://x/api/prospects', { method: 'GET' }, e)).status).toBe(401);
    expect(await (await req('https://x/api/auth', { method: 'GET' }, e)).json()).toEqual({ mode: 'password' });
    expect((await req('https://x/api/login', { method: 'POST', body: JSON.stringify({ password: 'nope' }) }, e)).status).toBe(401);
    const ok = await req('https://x/api/login', { method: 'POST', body: JSON.stringify({ password: pw }) }, e);
    expect(ok.status).toBe(200);
    const cookie = ok.headers.get('set-cookie')!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    const session = cookie.split(';')[0];
    expect((await req('https://x/api/prospects', { method: 'GET', headers: { cookie: session } }, e)).status).toBe(200);
    // tampered or signed with another password → rejected
    const [name, val] = session.split('=');
    const [exp, sig] = val.split('.');
    expect((await req('https://x/api/prospects', { method: 'GET', headers: { cookie: `${name}=${Number(exp) + 999}.${sig}` } }, e)).status).toBe(401);
    expect((await req('https://x/api/prospects', { method: 'GET', headers: { cookie: session } }, { ...e, APP_PASSWORD: 'changed' })).status).toBe(401);
  }, 10000);
});

describe('re-upload without ids', () => {
  it('matches nested items by what they are instead of duplicating them', async () => {
    const strip = (f: any, importId: string) => {
      const c = clone(f);
      c.import_id = importId;
      for (const p of c.prospects ?? [c]) for (const k of ['sources', 'notes', 'research', 'opportunities', 'meetings']) for (const x of (p[k] ?? []) as any[]) delete x.id;
      return c;
    };
    const counts = async (id: string) => {
      const w = await ws(id);
      return { tasks: w.tasks.length, messages: w.messages.length, contacts: w.contacts.length, records: w.records.length, stages: w.stages.length };
    };
    const first = await importFile(strip(uk007, 'noid-1'));
    expect(first.status).toBe(200);
    const id = uk007.prospect?.external_id ?? uk007.prospects?.[0]?.prospect?.external_id ?? 'UK-007';
    const before = await counts(id);
    expect(before.records).toBeGreaterThan(0);
    const second = strip(uk007, 'noid-2');
    (second.prospects?.[0] ?? second).prospect.notes = 'updated later';
    const r = await importFile(second);
    expect(r.status).toBe(200);
    expect(await counts(id)).toEqual(before);
  });
});

describe('seed and prospects', () => {
  it('has RiverHomes and the job lead, with the right next action', async () => {
    const list = (await call('GET', '/api/prospects')).json;
    expect(list.map((p: any) => p.id)).toEqual(['UK-001', 'UK-002']);
    const w = await ws('UK-001');
    expect(w.computed.next_task.title).toMatch(/Reconfirm Russell Day/);
    expect(w.messages).toHaveLength(0);
    expect(w.records.find((r: any) => r.kind === 'proposal').data.status).toBe('draft');
  });

  it('creates a prospect with the next permanent ID and a journey, and saves progress', async () => {
    const r = await call('POST', '/api/prospects', { company_name: 'Test Lettings', website: 'https://test-lettings.co.uk' });
    expect(r.status).toBe(201);
    expect(r.json.prospect.id).toBe('UK-003');
    expect(r.json.stages.length).toBe(15);
    const t = r.json.computed.next_task;
    await call('PATCH', `/api/tasks/${t.id}`, { status: 'completed' });
    const w = await ws('UK-003');
    expect(w.tasks.find((x: any) => x.id === t.id).status).toBe('completed');
    expect(w.computed.progress).toBeGreaterThan(r.json.computed.progress);
    const dupe = await call('POST', '/api/prospects', { company_name: 'Again', website: 'test-lettings.co.uk' });
    expect(dupe.status).toBe(409);
  });
});

describe('import', () => {
  it('previews and imports the batch, then re-import is a no-op', async () => {
    const prev = await call('POST', '/api/import/preview', { payload: batchFile });
    expect(prev.json.errors).toEqual([]);
    expect(prev.json.prospects.map((p: any) => [p.id, p.action])).toEqual([
      ['UK-003', 'create'], ['UK-004', 'create'], ['UK-005', 'create'], ['UK-006', 'create'], ['UK-007', 'create'],
    ]);
    expect((await call('GET', '/api/prospects')).json).toHaveLength(2); // preview writes nothing

    const c1 = await importFile(batchFile);
    expect(c1.json.applied).toBe(true);
    const c2 = await importFile(batchFile);
    expect(c2.json.already_applied).toBe(true);
    expect((await call('GET', '/api/prospects')).json).toHaveLength(7);

    // The single-prospect file for UK-007 (different import_id, same content) changes nothing
    const single = await importFile(uk007);
    expect(single.json.prospects[0].action).toBe('unchanged');
    expect((await call('GET', '/api/prospects')).json).toHaveLength(7);

    const w = await ws('UK-007');
    expect(w.tasks).toHaveLength(17);
    expect(w.messages).toHaveLength(4);
    expect(w.contacts.find((c: any) => c.is_primary).name).toBe('Rob Hill');
    expect(w.computed.next_task.id).toBe('UK-007-T06');
    expect(w.tasks.find((t: any) => t.id === 'UK-007-T09').kind).toBe('follow_up_1');
  });

  it('rejects a reused import_id with different content', async () => {
    await importFile(uk007);
    const changed = clone(uk007);
    changed.prospect.priority = 'low';
    const r = await importFile(changed);
    expect(r.status).toBe(422);
  });

  it('blocks a new ID that duplicates an existing website', async () => {
    await importFile(uk007);
    const dup = clone(uk007);
    dup.import_id = 'dup-1';
    dup.prospect.external_id = 'UK-099';
    const r = await call('POST', '/api/import/preview', { payload: dup });
    expect(r.json.prospects[0].action).toBe('blocked');
    expect(r.json.prospects[0].errors[0]).toMatch(/already belongs to UK-007/);
  });

  it('assigns the next ID to prospects without one', async () => {
    const p = { schema_version: '1.0', import_id: 'no-id-1', operation: 'upsert_prospect', prospect: { company_name: 'NoId Ltd', website: 'https://noid.example' } };
    const r = await importFile(p);
    expect(r.json.prospects[0].id).toBe('UK-003');
  });

  it('preserves sent messages and completed tasks; never moves the stage back without approval', async () => {
    await importFile(uk007);
    await call('POST', '/api/messages/UK-007-M01/sent', { sent_at: '2026-12-21T10:00:00Z' });
    let w = await ws('UK-007');
    expect(w.prospect.stage).toBe('contacted');
    expect(w.tasks.find((t: any) => t.id === 'UK-007-T08').status).toBe('completed');

    const again = clone(uk007);
    again.import_id = 'uk-007-second-pass';
    again.messages[0].body = 'A rewritten body';
    again.tasks.find((t: any) => t.id === 'UK-007-T01').status = 'not_started';
    again.research[0].description = 'Updated description';
    const prev = (await call('POST', '/api/import/preview', { payload: again })).json.prospects[0];
    expect(prev.conflicts.map((c: any) => c.key)).toContain('prospect:UK-007:stage');
    expect(prev.protected.map((p: any) => p.id)).toEqual(expect.arrayContaining(['UK-007-M01', 'UK-007-T01']));

    await importFile(again);
    w = await ws('UK-007');
    expect(w.prospect.stage).toBe('contacted');
    const m1 = w.messages.find((m: any) => m.id === 'UK-007-M01');
    expect(m1.status).toBe('sent');
    expect(m1.body).not.toBe('A rewritten body');
    expect(w.tasks.find((t: any) => t.id === 'UK-007-T01').status).toBe('completed');
    expect(w.records.find((r: any) => r.id === 'UK-007-R01').data.description).toBe('Updated description');
    expect(w.messages).toHaveLength(4);
  });

  it('asks before overwriting a hand-edited field, and applies it when approved', async () => {
    await importFile(uk007);
    await call('PATCH', '/api/prospects/UK-007', { priority: 'low' });
    const again = clone(uk007);
    again.import_id = 'edit-check';
    again.prospect.priority = 'medium';
    const p1 = (await call('POST', '/api/import/preview', { payload: again })).json.prospects[0];
    expect(p1.conflicts[0].key).toBe('prospect:UK-007:priority');
    await importFile(again, ['prospect:UK-007:priority']);
    expect((await ws('UK-007')).prospect.priority).toBe('medium');
  });

  it('round-trips an export without creating anything', async () => {
    await importFile(batchFile);
    const exp = (await call('GET', '/api/prospects/UK-006/export')).json;
    const prev = (await call('POST', '/api/import/preview', { payload: exp })).json;
    expect(prev.errors).toEqual([]);
    expect(prev.prospects[0].created).toEqual([]);
    expect(prev.prospects[0].action).toBe('unchanged');
  });
});

describe('outreach and replies', () => {
  beforeEach(async () => {
    await importFile(batchFile);
  });

  it('schedules follow-ups from the actual send date in UK business days', async () => {
    await call('POST', '/api/messages/UK-007-M01/sent', { sent_at: '2026-12-21T10:00:00Z' });
    let w = await ws('UK-007');
    const fu1 = w.tasks.find((t: any) => t.id === 'UK-007-T09');
    expect(fu1.due_date).toBe('2026-12-29');
    expect(w.messages.find((m: any) => m.id === 'UK-007-M03').scheduled_date).toBe('2026-12-29');
    expect(w.stages.find((s: any) => s.id === 'UK-007-ST07').status).toBe('completed'); // journey stage follows its tasks

    await call('POST', '/api/messages/UK-007-M03/sent', { sent_at: '2026-12-29T09:00:00Z' });
    w = await ws('UK-007');
    expect(w.tasks.find((t: any) => t.id === 'UK-007-T09').status).toBe('completed');
    expect(w.tasks.find((t: any) => t.id === 'UK-007-T10').due_date).toBe(addBusinessDays('2026-12-29', 7));
  });

  it('records a reply: keeps text, pauses follow-ups, creates a response task, advances stage', async () => {
    await call('POST', '/api/messages/UK-006-M01/sent', { sent_at: '2026-12-10T10:00:00Z' });
    const r = await call('POST', '/api/prospects/UK-006/replies', { body: 'Thanks — could you send more detail?', channel: 'email', classification: 'information_request', contact_id: 'UK-006-C01' });
    expect(r.status).toBe(201);
    const w = await ws('UK-006');
    const reply = w.messages.find((m: any) => m.direction === 'inbound');
    expect(reply.body).toBe('Thanks — could you send more detail?');
    expect(w.tasks.find((t: any) => t.id === 'UK-006-T09').status).toBe('paused');
    expect(w.messages.find((m: any) => m.id === 'UK-006-M03').status).toBe('paused');
    expect(w.tasks.find((t: any) => t.kind === 'respond_reply').status).toBe('ready');
    expect(w.tasks.find((t: any) => t.id === 'UK-006-T11').status).toBe('completed');
    expect(w.prospect.stage).toBe('replied');
    expect(w.computed.next_task.kind).toBe('respond_reply');
  });

  it('opt-out cancels outreach and blocks sending', async () => {
    await call('POST', '/api/prospects/UK-005/replies', { body: 'Please remove us from your list.', classification: 'not_interested', opt_out: true });
    const w = await ws('UK-005');
    expect(w.prospect.opted_out).toBe(1);
    expect(w.contacts.every((c: any) => c.do_not_contact === 1)).toBe(true);
    expect(w.messages.filter((m: any) => m.direction === 'outbound').every((m: any) => m.status === 'cancelled')).toBe(true);
    const send = await call('POST', `/api/messages/${w.messages.find((m: any) => m.direction === 'outbound').id}/sent`, {});
    expect(send.status).toBe(409);
  });

  it('keeps a revision when a draft is edited and refuses to edit sent messages', async () => {
    await call('PATCH', '/api/messages/UK-004-M01', { body: 'New draft text' });
    const revs = (await call('GET', '/api/messages/UK-004-M01/revisions')).json;
    expect(revs).toHaveLength(1);
    await call('POST', '/api/messages/UK-004-M01/sent', {});
    const r = await call('PATCH', '/api/messages/UK-004-M01', { body: 'Sneaky edit' });
    expect(r.status).toBe(409);
  });

  it('dashboard and context export reflect the data', async () => {
    const d = (await call('GET', '/api/dashboard')).json;
    expect(d.metrics.total).toBe(7);
    expect(d.metrics.pipeline_setup).toBeGreaterThan(0);
    expect(d.metrics.contracted_setup).toBe(0);
    expect(d.focus.length).toBeGreaterThan(0);
    const exp = (await call('GET', '/api/prospects/UK-001/export')).json;
    expect(exp.prospect.company_name).toBe('RiverHomes');
    expect(exp.research.find((r: any) => r.id === 'UK-001-R02').source_url).toMatch(/agentextra/);
  });
});
