// cf-mail integration: one-click sending of an approved draft, and automatic capture of replies
// (signed webhook, plus polling as a fallback). The API key never leaves the Worker.
import { first, hydrate, stmt, batch, now, HttpError, type Env } from './db';
import * as svc from './services';
import type { Message } from '../shared/types';

const DEFAULT_BASE = 'https://cf-mail.bankole-b6b.workers.dev';
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

export const mailEnabled = (env: Env) => !!env.CFMAIL_API_KEY;

async function call(env: Env, path: string, init: RequestInit = {}): Promise<{ status: number; data: any }> {
  if (!env.CFMAIL_API_KEY) throw new HttpError(400, 'Email sending is not set up (CFMAIL_API_KEY is missing).');
  const url = (env.CFMAIL_BASE_URL || DEFAULT_BASE).replace(/\/$/, '') + path;
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${env.CFMAIL_API_KEY}`);
  if (init.body) headers.set('Content-Type', 'application/json');
  const req = new Request(url, { ...init, headers });
  let res: Response;
  try {
    // A service binding talks to the cf-mail Worker directly; otherwise go over HTTPS.
    res = env.CFMAIL ? await env.CFMAIL.fetch(req) : await fetch(req);
  } catch {
    throw new HttpError(502, 'Could not reach the email service. Nothing was sent; try again.');
  }
  const data: any = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const textToHtml = (text: string) =>
  text
    .trim()
    .split(/\n{2,}/)
    .map((para) => `<p>${esc(para).replace(/\n/g, '<br>')}</p>`)
    .join('\n');

const htmlToText = (html: string) =>
  html
    .replace(/<(br|\/p|\/div|\/li)\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

export async function status(env: Env) {
  if (!mailEnabled(env)) return { enabled: false };
  const s = await svc.getSettings(env.DB);
  return { enabled: true, from: s.sender_email || 'bankole@usebanky.app', webhook: !!env.CFMAIL_WEBHOOK_SECRET, last_checked: s.mail_poll_since || null };
}

/** Check the API key against cf-mail. */
export async function check(env: Env) {
  const r = await call(env, '/api/v1/me');
  if (r.status !== 200) throw new HttpError(502, r.data?.error ?? `Email service answered ${r.status}`);
  return r.data;
}

/** Work out recipient, subject and threading for a draft, without sending. */
export async function prepare(env: Env, id: string, toOverride?: string, subjectOverride?: string) {
  const m = hydrate<Message & { provider_id: string | null }>(await first(env.DB, 'SELECT * FROM messages WHERE id = ?', id));
  if (!m) throw new HttpError(404, 'Message not found');
  if (m.direction !== 'outbound') throw new HttpError(400, 'Only outbound messages can be sent.');
  if (m.channel && m.channel !== 'email') throw new HttpError(400, `This is a ${m.channel} message. Send it on ${m.channel} and mark it as sent.`);
  if (m.status === 'sent') throw new HttpError(409, 'This email has already been sent.');
  if (m.status === 'paused') throw new HttpError(409, 'This follow-up is paused because they replied. Resume it first if you still want to send it.');
  if (!['draft', 'ready'].includes(m.status)) throw new HttpError(409, `This message is ${m.status}.`);
  if (!m.body?.trim()) throw new HttpError(400, 'The email is empty.');

  const p = await first<{ id: string; company_name: string; opted_out: number }>(env.DB, 'SELECT id, company_name, opted_out FROM prospects WHERE id = ?', m.prospect_id);
  if (!p) throw new HttpError(404, 'Prospect not found');
  if (p.opted_out) throw new HttpError(409, `${p.company_name} has opted out of contact.`);
  const contact = m.contact_id
    ? await first<{ name: string; email: string | null; do_not_contact: number }>(env.DB, 'SELECT name, email, do_not_contact FROM contacts WHERE id = ?', m.contact_id)
    : await first<{ name: string; email: string | null; do_not_contact: number }>(
        env.DB,
        'SELECT name, email, do_not_contact FROM contacts WHERE prospect_id = ? AND lower(email) = lower(?)',
        m.prospect_id,
        m.recipient ?? '',
      );
  if (contact?.do_not_contact) throw new HttpError(409, `${contact.name} is marked do-not-contact.`);

  const to = (toOverride || contact?.email || (m.recipient && EMAIL_RE.test(m.recipient) ? m.recipient : '') || '').trim();
  if (!to) throw new HttpError(400, 'There is no email address for this contact. Add one under Contacts first.');
  if (!EMAIL_RE.test(to)) throw new HttpError(400, `"${to}" is not a valid email address.`);
  const suppressed = await first<{ name: string }>(env.DB, 'SELECT name FROM contacts WHERE lower(email) = lower(?) AND do_not_contact = 1', to);
  if (suppressed) throw new HttpError(409, `${to} (${suppressed.name}) is marked do-not-contact.`);

  // Follow-ups reply in the same thread as the last email we sent this prospect.
  let thread: { provider_message_id: string; subject: string | null } | null = null;
  if (m.type?.startsWith('follow_up')) {
    thread = await first(
      env.DB,
      "SELECT provider_message_id, subject FROM messages WHERE prospect_id = ? AND direction = 'outbound' AND status = 'sent' AND provider_message_id IS NOT NULL ORDER BY sent_at DESC LIMIT 1",
      m.prospect_id,
    );
  }
  const subject = (subjectOverride ?? '').trim() || (m.subject ?? '').trim() || (thread?.subject ? (/^re:/i.test(thread.subject) ? thread.subject : `Re: ${thread.subject}`) : '');
  if (!subject) throw new HttpError(400, 'Add a subject line before sending.');
  return { m, p, contact, to, subject, thread };
}

/** Send an approved draft through cf-mail, then mark it sent (which schedules follow-ups). */
export async function send(env: Env, id: string, toOverride?: string, subjectOverride?: string) {
  const { m, contact, to, subject, thread } = await prepare(env, id, toOverride, subjectOverride);
  const s = await svc.getSettings(env.DB);
  const from = s.sender_email || undefined;
  const replyAddr = from || 'bankole@usebanky.app';
  const payload: Record<string, unknown> = {
    ...(from ? { from } : {}),
    ...(s.sender_name ? { from_name: s.sender_name } : {}),
    to: contact?.name && contact.email?.toLowerCase() === to.toLowerCase() ? { email: to, name: contact.name } : to,
    subject,
    text: m.body.trim(),
    html: textToHtml(m.body),
    tag: m.prospect_id,
    headers: { 'List-Unsubscribe': `<mailto:${replyAddr}?subject=unsubscribe>` },
    ...(thread ? { in_reply_to: thread.provider_message_id, references: thread.provider_message_id } : {}),
  };
  const r = await call(env, '/api/v1/send', {
    method: 'POST',
    // Same key on a retry means cf-mail never sends this draft twice.
    headers: { 'Idempotency-Key': `banky-${m.id}` },
    body: JSON.stringify(payload),
  });
  if (r.status !== 200 && r.status !== 201) throw new HttpError(r.status === 400 ? 400 : 502, `Email not sent: ${r.data?.error ?? `email service answered ${r.status}`}`);
  if (!r.data?.ok) throw new HttpError(502, 'Email service gave an unexpected answer. Check the mailbox Sent folder before retrying.');

  const ts = now();
  await batch(env.DB, [
    stmt(
      'UPDATE messages SET provider_id = ?, provider_message_id = ?, recipient = ?, subject = ?, sender = COALESCE(?, sender), updated_at = ? WHERE id = ?',
      r.data.id ?? null, r.data.messageId ?? null, to, subject, from ?? null, ts, m.id,
    ),
  ]);
  await svc.markSent(env.DB, m.id);
  return { id: m.id, to, subject, provider_id: r.data.id, duplicate: !!r.data.duplicate };
}

// ---------- replies ----------

type Inbound = {
  id: string;
  message_id?: string | null;
  in_reply_to?: string | null;
  from?: { name?: string; email?: string } | null;
  subject?: string | null;
  snippet?: string | null;
  text?: string | null;
  html?: string | null;
  date?: string | null;
  replied_to_id?: string | null;
};

/** Match an inbound email to a prospect and record it as a reply. Safe to call twice for the same email. */
export async function ingest(env: Env, msg: Inbound): Promise<'recorded' | 'duplicate' | 'unmatched'> {
  if (!msg?.id) return 'unmatched';
  if (await first(env.DB, 'SELECT id FROM messages WHERE provider_id = ?', msg.id)) return 'duplicate';

  type Hit = { id: string; prospect_id: string; contact_id: string | null };
  let hit: Hit | null = null;
  if (msg.replied_to_id) hit = await first<Hit>(env.DB, "SELECT id, prospect_id, contact_id FROM messages WHERE provider_id = ? AND direction = 'outbound'", msg.replied_to_id);
  if (!hit && msg.in_reply_to) hit = await first<Hit>(env.DB, "SELECT id, prospect_id, contact_id FROM messages WHERE provider_message_id = ? AND direction = 'outbound'", msg.in_reply_to);
  const email = msg.from?.email?.toLowerCase() ?? '';
  const contact = email ? await first<{ id: string; prospect_id: string; name: string }>(env.DB, 'SELECT id, prospect_id, name FROM contacts WHERE lower(email) = ? ORDER BY is_primary DESC LIMIT 1', email) : null;
  if (!hit && contact) {
    // Fallback by sender address: only if we have emailed this prospect before.
    const last = await first<Hit>(env.DB, "SELECT id, prospect_id, contact_id FROM messages WHERE prospect_id = ? AND direction = 'outbound' AND status = 'sent' ORDER BY sent_at DESC LIMIT 1", contact.prospect_id);
    if (last) hit = last;
  }
  if (!hit) return 'unmatched';

  const body = (msg.text?.trim() || (msg.html ? htmlToText(msg.html) : '') || msg.snippet || '').slice(0, 50_000) || '(empty email)';
  const contactId = hit.contact_id ?? (contact && contact.prospect_id === hit.prospect_id ? contact.id : undefined);
  try {
    await svc.recordReply(env.DB, hit.prospect_id, {
      body,
      channel: 'email',
      subject: msg.subject ?? undefined,
      sender: msg.from?.name || email || undefined,
      contact_id: contactId ?? undefined,
      received_at: msg.date ?? undefined,
      classification: 'other',
      reply_to_message_id: hit.id,
      provider_id: msg.id,
      provider_message_id: msg.message_id ?? undefined,
    });
  } catch (e) {
    // Unique index on provider_id: a concurrent delivery already recorded it.
    if (String(e).includes('UNIQUE')) return 'duplicate';
    throw e;
  }
  return 'recorded';
}

/** Poll cf-mail for new replies (cron fallback and the "Check for replies" button). */
export async function poll(env: Env) {
  if (!mailEnabled(env)) return { checked: 0, recorded: 0 };
  const s = await svc.getSettings(env.DB);
  // First run: look back 14 days.
  const since = s.mail_poll_since || new Date(Date.now() - 14 * 86400_000).toISOString();
  let newest = since;
  let checked = 0, recorded = 0, offset = 0;
  for (let page = 0; page < 5; page++) {
    const q = new URLSearchParams({ folder: 'inbox', replies_only: '1', since, limit: '100', offset: String(offset) });
    const r = await call(env, `/api/v1/messages?${q}`);
    if (r.status !== 200) throw new HttpError(502, r.data?.error ?? `Email service answered ${r.status}`);
    const list: Inbound[] = r.data?.messages ?? [];
    for (const item of list) {
      checked++;
      if (item.date && item.date > newest) newest = item.date;
      if (await first(env.DB, 'SELECT id FROM messages WHERE provider_id = ?', item.id)) continue;
      const full = await call(env, `/api/v1/messages/${encodeURIComponent(item.id)}`);
      if (full.status !== 200) continue;
      if ((await ingest(env, { ...item, ...full.data })) === 'recorded') recorded++;
    }
    if (!r.data?.hasMore) break;
    offset += list.length;
  }
  await svc.putSettings(env.DB, { mail_poll_since: newest });
  return { checked, recorded };
}

// ---------- webhook ----------

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

export async function verifyWebhook(env: Env, raw: string, ts: string | null, sig: string | null): Promise<boolean> {
  if (!env.CFMAIL_WEBHOOK_SECRET || !ts || !sig || !/^\d+$/.test(ts)) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.CFMAIL_WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = 'sha256=' + hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${ts}.${raw}`)));
  if (expected.length !== sig.length) return false;
  let d = 0;
  for (let i = 0; i < expected.length; i++) d |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return d === 0;
}
