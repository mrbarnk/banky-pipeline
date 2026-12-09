import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { MessageSquareReply, PenLine, Send, History, Pencil, Ban, CheckCheck, StickyNote, Mail, Bot, RefreshCw } from 'lucide-react';
import { api, useMailStatus, useAction } from '../../lib/api';
import { Badge, Button, CopyButton, Empty, Field, Input, Modal, Select, Textarea, cn, useConfirm, useRun, Section } from '../../components/ui';
import { CHANNELS, REPLY_CLASSES } from '../../../shared/constants';
import { fmtDate, humanize } from '../../lib/format';
import { DueBadge } from '../../components/bits';
import type { Message, Workspace } from '../../../shared/types';

const STATUS_TONE: Record<string, 'grey' | 'green' | 'blue' | 'amber' | 'red' | 'violet'> = {
  draft: 'grey', ready: 'violet', sent: 'green', received: 'blue', paused: 'amber', cancelled: 'red', superseded: 'grey',
};
const nowLocal = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

function MessageForm({ w, initial, onDone }: { w: Workspace; initial: Partial<Message> & { direction: Message['direction'] }; onDone: () => void }) {
  const [f, setF] = useState<any>({ type: '', channel: 'email', recipient: '', contact_id: '', subject: '', body: '', status: 'draft', stage_id: '', scheduled_date: '', condition_text: '', ...Object.fromEntries(Object.entries(initial).map(([k, v]) => [k, v ?? ''])) });
  const run = useRun();
  const isNew = !initial.id;
  const save = useAction((body: any) => (isNew ? api(`/prospects/${w.prospect.id}/messages`, { body }) : api(`/messages/${initial.id}`, { method: 'PATCH', body })));
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const note = f.direction === 'internal';
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        {!note && (
          <>
            <Field label="Type" hint="e.g. initial_email, follow_up_1, linkedin_message. Follow-up scheduling uses initial_* and follow_up_N.">
              <Input value={f.type} onChange={set('type')} list="msg-types" />
            </Field>
            <Field label="Channel">
              <Select value={f.channel} onChange={set('channel')}>{CHANNELS.map((c) => <option key={c} value={c}>{humanize(c)}</option>)}</Select>
            </Field>
            <Field label="To contact">
              <Select value={f.contact_id} onChange={(e) => { const c = w.contacts.find((x) => x.id === e.target.value); setF({ ...f, contact_id: e.target.value, recipient: f.recipient || c?.email || c?.name || '' }); }}>
                <option value="">—</option>
                {w.contacts.map((c) => <option key={c.id} value={c.id} disabled={!!c.do_not_contact}>{c.name}{c.do_not_contact ? ' (do not contact)' : ''}</option>)}
              </Select>
            </Field>
            <Field label="Recipient (address / name)"><Input value={f.recipient} onChange={set('recipient')} /></Field>
          </>
        )}
        {note && (
          <Field label="Kind" className="col-span-2">
            <Select value={f.type} onChange={set('type')}>
              <option value="call_summary">Phone call summary</option>
              <option value="meeting_note">Meeting note</option>
              <option value="note">Other note</option>
            </Select>
          </Field>
        )}
        <Field label={note ? 'Title' : 'Subject'} className="col-span-2"><Input value={f.subject} onChange={set('subject')} /></Field>
        <Field label={note ? 'Notes' : 'Message'} className="col-span-2"><Textarea value={f.body} onChange={set('body')} className="min-h-56" /></Field>
        {!note && (
          <>
            <Field label="Status">
              <Select value={f.status} onChange={set('status')}>
                {['draft', 'ready', 'paused', 'cancelled', 'superseded'].map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
              </Select>
            </Field>
            <Field label="Planned date"><Input type="date" value={f.scheduled_date} onChange={set('scheduled_date')} /></Field>
            <Field label="Journey stage">
              <Select value={f.stage_id} onChange={set('stage_id')}>
                <option value="">—</option>
                {w.stages.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
              </Select>
            </Field>
            <Field label="Send condition"><Input value={f.condition_text} onChange={set('condition_text')} placeholder="e.g. only if no reply" /></Field>
          </>
        )}
      </div>
      <datalist id="msg-types">{['initial_email', 'linkedin_introduction', 'linkedin_message', 'follow_up_1', 'follow_up_2_final', 'reply_response', 'proposal_email', 'objection_response', 'negotiation'].map((t) => <option key={t} value={t} />)}</datalist>
      {!isNew && <p className="text-xs text-muted">The previous version is kept in the revision history.</p>}
      <div className="flex justify-end gap-2 border-t border-line pt-3">
        <Button onClick={onDone}>Cancel</Button>
        <Button
          variant="primary"
          loading={save.isPending}
          onClick={async () => {
            const body = { ...f };
            for (const k of Object.keys(body)) if (body[k] === '') body[k] = null;
            body.body = f.body;
            delete body.id; delete body.prospect_id; delete body.created_at; delete body.updated_at; delete body.extra; delete body.edited_fields; delete body.sent_at;
            if (note) body.status = undefined;
            const ok = await run(() => save.mutateAsync(body), isNew ? 'Saved' : 'Message updated');
            if (ok) onDone();
          }}
        >
          Save
        </Button>
      </div>
    </div>
  );
}

function ReplyForm({ w, onDone }: { w: Workspace; onDone: () => void }) {
  const lastOut = [...w.messages].filter((m) => m.status === 'sent').pop();
  const [f, setF] = useState({ body: '', channel: lastOut?.channel ?? 'email', contact_id: lastOut?.contact_id ?? w.contacts.find((c) => c.is_primary)?.id ?? '', sender: '', subject: lastOut?.subject ? `Re: ${lastOut.subject.replace(/^Re:\s*/i, '')}` : '', received_at: nowLocal(), classification: 'interested', reply_to_message_id: lastOut?.id ?? '', opt_out: false });
  const run = useRun();
  const save = useAction((body: any) => api(`/prospects/${w.prospect.id}/replies`, { body }));
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="space-y-3">
      <Field label="Paste the reply exactly as received">
        <Textarea value={f.body} onChange={set('body')} className="min-h-48" autoFocus />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="From">
          <Select value={f.contact_id} onChange={set('contact_id')}>
            <option value="">Someone else</option>
            {w.contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        {!f.contact_id ? <Field label="Sender name"><Input value={f.sender} onChange={set('sender')} /></Field> : <div />}
        <Field label="Channel">
          <Select value={f.channel} onChange={set('channel')}>{CHANNELS.map((c) => <option key={c} value={c}>{humanize(c)}</option>)}</Select>
        </Field>
        <Field label="Received"><Input type="datetime-local" value={f.received_at} onChange={set('received_at')} /></Field>
        <Field label="What kind of reply?">
          <Select value={f.classification} onChange={(e) => setF({ ...f, classification: e.target.value, opt_out: e.target.value === 'not_interested' ? f.opt_out : false })}>
            {REPLY_CLASSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
        </Field>
        <Field label="In reply to">
          <Select value={f.reply_to_message_id} onChange={set('reply_to_message_id')}>
            <option value="">—</option>
            {w.messages.filter((m) => m.status === 'sent').map((m) => <option key={m.id} value={m.id}>{m.subject || humanize(m.type)} ({fmtDate(m.sent_at)})</option>)}
          </Select>
        </Field>
        <Field label="Subject" className="col-span-2"><Input value={f.subject} onChange={set('subject')} /></Field>
      </div>
      {f.classification === 'not_interested' && (
        <label className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-2 text-[13px] dark:border-red-900 dark:bg-red-950">
          <input type="checkbox" checked={f.opt_out} onChange={(e) => setF({ ...f, opt_out: e.target.checked })} className="mt-0.5" />
          <span>They asked not to be contacted again. Cancel all outreach and mark {f.contact_id ? 'this contact' : 'all contacts'} do-not-contact.</span>
        </label>
      )}
      <p className="text-xs text-muted">Recording this pauses any pending follow-ups, creates a “respond” task and moves the deal to Replied (never backwards).</p>
      <div className="flex justify-end gap-2 border-t border-line pt-3">
        <Button onClick={onDone}>Cancel</Button>
        <Button
          variant="primary"
          loading={save.isPending}
          disabled={!f.body.trim() || (!f.contact_id && !f.sender.trim())}
          onClick={async () => {
            const ok = await run(() => save.mutateAsync({ ...f, contact_id: f.contact_id || undefined, sender: f.sender || undefined, reply_to_message_id: f.reply_to_message_id || undefined, subject: f.subject || undefined, received_at: new Date(f.received_at).toISOString() }), 'Reply recorded');
            if (ok) onDone();
          }}
        >
          Record reply
        </Button>
      </div>
    </div>
  );
}

function SendEmailModal({ m, onDone }: { m: Message; onDone: () => void }) {
  const run = useRun();
  const mail = useMailStatus();
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState<string | null>(null);
  const preview = useQuery({
    queryKey: ['email-preview', m.id, to],
    queryFn: () => api<{ to: string; subject: string; threaded: boolean }>(`/messages/${m.id}/email-preview${to ? `?to=${encodeURIComponent(to)}` : ''}`),
    retry: false,
  });
  const send = useAction(() => api<{ to: string; duplicate: boolean }>(`/messages/${m.id}/send-email`, { body: { ...(to ? { to } : {}), ...(subject?.trim() ? { subject: subject.trim() } : {}) } }));
  const err = preview.error as Error | null;
  return (
    <div className="space-y-3 text-[13px]">
      <div className="grid grid-cols-[4.5rem_1fr] gap-x-3 gap-y-1.5 rounded-md border border-line bg-surface p-3">
        <span className="text-muted">From</span><span>{mail.data?.from ?? '…'}</span>
        <span className="text-muted">To</span>
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium break-all">{preview.data?.to ?? (to || '…')}</span>
        </span>
        <span className="self-center text-muted">Subject</span>
        <Input aria-label="Subject" className="font-medium" value={subject ?? preview.data?.subject ?? m.subject ?? ''} onChange={(e) => setSubject(e.target.value)} />
        {preview.data?.threaded && <><span /><span className="text-xs text-muted">Sent as a reply in the same thread as your first email.</span></>}
      </div>
      <div className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-md border border-line p-3 leading-relaxed">{m.body}</div>
      <Field label="Send to a different address (optional)">
        <Input type="email" placeholder="name@company.co.uk" defaultValue="" onBlur={(e) => setTo(e.target.value.trim())} />
      </Field>
      {err && <p className="rounded-md bg-red-50 p-2 text-red-700 dark:bg-red-950 dark:text-red-300">{err.message}</p>}
      <p className="text-xs text-muted">It goes out from your usebanky.app mailbox straight away and is saved in its Sent folder. Follow-ups are then scheduled, and replies show up here automatically.</p>
      <div className="flex justify-end gap-2 border-t border-line pt-3">
        <Button onClick={onDone}>Cancel</Button>
        <Button
          variant="primary"
          disabled={!preview.data || !!err || subject?.trim() === ''}
          loading={send.isPending}
          onClick={async () => {
            const r = await run(() => send.mutateAsync(undefined));
            if (r) {
              onDone();
              run(async () => r, r.duplicate ? `Already sent to ${r.to} earlier — marked as sent` : `Sent to ${r.to}`);
            }
          }}
        >
          <Send className="size-4" />Send now
        </Button>
      </div>
    </div>
  );
}

function SentModal({ m, onDone }: { m: Message; onDone: () => void }) {
  const [at, setAt] = useState(nowLocal());
  const run = useRun();
  const send = useAction(() => api(`/messages/${m.id}/sent`, { body: { sent_at: new Date(at).toISOString() } }));
  return (
    <div className="space-y-3">
      <p className="text-[13px] text-muted">Only confirm once you have actually sent this outside the app. Follow-ups are scheduled from this date.</p>
      <Field label="Sent at"><Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></Field>
      <div className="flex justify-end gap-2 border-t border-line pt-3">
        <Button onClick={onDone}>Cancel</Button>
        <Button variant="primary" loading={send.isPending} onClick={async () => (await run(() => send.mutateAsync(undefined), 'Marked as sent')) && onDone()}>
          <CheckCheck className="size-4" />I sent it
        </Button>
      </div>
    </div>
  );
}

function Revisions({ id }: { id: string }) {
  const { data } = useQuery({ queryKey: ['rev', id], queryFn: () => api<any[]>(`/messages/${id}/revisions`) });
  if (!data) return null;
  if (!data.length) return <div className="text-[13px] text-muted">No earlier versions.</div>;
  return (
    <div className="space-y-3">
      {data.map((r) => (
        <div key={r.id} className="rounded-md border border-line p-2.5 text-[13px]">
          <div className="mb-1 text-xs text-muted">{fmtDate(r.created_at, { time: true })} · {r.reason}</div>
          {r.subject && <div className="font-medium">{r.subject}</div>}
          <div className="whitespace-pre-wrap">{r.body}</div>
        </div>
      ))}
    </div>
  );
}

function Bubble({ m, w, onEdit, onSent, onRevisions, onEmail }: { m: Message; w: Workspace; onEdit: () => void; onSent: () => void; onRevisions: () => void; onEmail?: () => void }) {
  const run = useRun();
  const confirm = useConfirm();
  const patch = useAction((body: any) => api(`/messages/${m.id}`, { method: 'PATCH', body }));
  const contact = w.contacts.find((c) => c.id === m.contact_id);
  const inbound = m.direction === 'inbound', internal = m.direction === 'internal';
  const editable = !['sent', 'received'].includes(m.status);
  const toEmail = contact?.email ?? (m.recipient && m.recipient.includes('@') ? m.recipient : null);
  const isEmail = m.channel === 'email' || (!m.channel && !!toEmail);
  const mailto = toEmail && isEmail
    ? `mailto:${encodeURIComponent(toEmail)}?${[m.subject ? `subject=${encodeURIComponent(m.subject)}` : '', `body=${encodeURIComponent(m.body ?? '')}`].filter(Boolean).join('&')}`
    : null;
  const canSend = editable && !internal && m.direction === 'outbound' && !['cancelled', 'superseded'].includes(m.status) && !w.prospect.opted_out && !contact?.do_not_contact;
  return (
    <div className={cn('flex', inbound ? 'justify-start' : internal ? 'justify-center' : 'justify-end')}>
      <div className={cn('w-full max-w-2xl rounded-xl border p-3', inbound ? 'border-blue-200 bg-blue-50/50 dark:border-blue-900 dark:bg-blue-950/30' : internal ? 'border-dashed border-line bg-surface' : m.status === 'sent' ? 'border-accent/30 bg-accent-soft/50' : 'border-line bg-bg')}>
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs">
          <Badge tone={STATUS_TONE[m.status] ?? 'grey'}>{humanize(m.status)}</Badge>
          <span className="font-medium">{internal ? humanize(m.type) : inbound ? `From ${m.sender ?? contact?.name ?? 'client'}` : `To ${contact?.name ?? m.recipient ?? '—'}`}</span>
          <span className="text-muted">· {humanize(m.channel)}{m.type && !internal ? ` · ${humanize(m.type)}` : ''}</span>
          {m.classification && <Badge tone="blue">{REPLY_CLASSES.find(([k]) => k === m.classification)?.[1] ?? m.classification}</Badge>}
          <span className="ml-auto text-muted">{m.sent_at ? fmtDate(m.sent_at, { time: true }) : `drafted ${fmtDate(m.created_at)}`}</span>
        </div>
        {m.subject && <div className="mb-1 font-medium">{m.subject}</div>}
        <div className="whitespace-pre-wrap text-[13px] leading-relaxed">{m.body}</div>
        {(m.condition_text || m.scheduled_date) && editable && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted">
            {m.scheduled_date && <>Planned <DueBadge date={m.scheduled_date} /></>}
            {m.condition_text && <span>· {m.condition_text}</span>}
          </div>
        )}
        {canSend && (toEmail || contact?.linkedin_url) && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-md bg-surface-2/60 px-2 py-1.5 text-xs">
            {toEmail ? (
              <>
                <span className="text-muted">Send to</span>
                <span className="font-medium break-all">{toEmail}</span>
                {contact?.email_confidence && contact.email_confidence !== 'confirmed' && <Badge tone="amber">{humanize(contact.email_confidence)} email</Badge>}
                <CopyButton text={toEmail} label="Copy address" />
              </>
            ) : null}
            {!isEmail && contact?.linkedin_url && (
              <a href={contact.linkedin_url} target="_blank" rel="noopener noreferrer" className="font-medium text-accent hover:underline">Open LinkedIn profile ↗</a>
            )}
          </div>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-line/60 pt-2">
          {canSend && isEmail && toEmail && onEmail && (
            <Button size="sm" variant="primary" onClick={onEmail}><Send className="size-3.5" />Send email</Button>
          )}
          {canSend && mailto && (
            <a href={mailto} className={onEmail ? 'inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted hover:bg-surface-2 hover:text-fg' : 'inline-flex h-7 items-center gap-1.5 rounded-md bg-accent px-2.5 text-xs font-medium text-white hover:opacity-90'}>
              <Mail className="size-3.5" />Open in email app
            </a>
          )}
          <CopyButton text={() => (m.subject ? `${m.subject}\n\n${m.body}` : m.body)} />
          {m.subject && <CopyButton text={m.body} label="Copy body" />}
          {editable && !internal && (
            <>
              <Button size="sm" variant="ghost" onClick={onEdit}><Pencil className="size-3.5" />Edit</Button>
              {m.status === 'draft' && <Button size="sm" variant="ghost" onClick={() => run(() => patch.mutateAsync({ status: 'ready' }), 'Marked ready to send')}>Mark ready</Button>}
              {m.status === 'paused' && <Button size="sm" variant="ghost" onClick={() => run(() => patch.mutateAsync({ status: 'draft' }), 'Resumed as draft')}>Resume</Button>}
              {m.direction === 'outbound' && !['cancelled', 'superseded'].includes(m.status) && (
                <Button size="sm" variant="ghost" className={onEmail && isEmail && toEmail ? '' : 'text-accent'} onClick={onSent} disabled={!!w.prospect.opted_out || !!contact?.do_not_contact}>
                  <CheckCheck className="size-3.5" />{onEmail && isEmail && toEmail ? 'I sent it myself' : 'Mark as sent'}
                </Button>
              )}
              {!['cancelled', 'superseded'].includes(m.status) && (
                <Button size="sm" variant="ghost" onClick={async () => (await confirm({ title: 'Cancel this draft?', body: 'It stays in the history marked Cancelled.', confirm: 'Cancel draft' })) && run(() => patch.mutateAsync({ status: 'cancelled' }), 'Draft cancelled')}>
                  <Ban className="size-3.5" />Cancel
                </Button>
              )}
            </>
          )}
          <Button size="sm" variant="ghost" onClick={onRevisions}><History className="size-3.5" />History</Button>
          <span className="ml-auto font-mono text-[10px] text-muted">{m.id}</span>
        </div>
      </div>
    </div>
  );
}

export function MessagesTab({ w }: { w: Workspace }) {
  const [modal, setModal] = useState<null | { kind: 'new' | 'note' | 'reply' | 'edit' | 'sent' | 'rev' | 'email'; m?: Message }>(null);
  const mail = useMailStatus();
  const run = useRun();
  const sync = useAction(() => api<{ checked: number; recorded: number }>('/mail/sync', { method: 'POST' }));
  const emailFor = (m: Message) => (mail.data?.enabled ? () => setModal({ kind: 'email', m }) : undefined);
  const [showClosed, setShowClosed] = useState(false);
  const history = w.messages.filter((m) => ['sent', 'received'].includes(m.status)).sort((a, b) => String(a.sent_at).localeCompare(String(b.sent_at)));
  const queue = w.messages.filter((m) => ['draft', 'ready', 'paused'].includes(m.status)).sort((a, b) => (a.scheduled_date ?? '9') < (b.scheduled_date ?? '9') ? -1 : 1);
  const closed = w.messages.filter((m) => ['cancelled', 'superseded'].includes(m.status));
  const close = () => setModal(null);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={() => setModal({ kind: 'reply' })}><MessageSquareReply className="size-4" />Add client reply</Button>
        <Button onClick={() => setModal({ kind: 'new' })}><PenLine className="size-4" />New draft</Button>
        <Button onClick={() => setModal({ kind: 'note' })}><StickyNote className="size-4" />Log call or meeting</Button>
        {w.prospect.opted_out ? <Badge tone="red">Opted out — outreach disabled</Badge> : null}
        {mail.data?.enabled && (
          <Button
            loading={sync.isPending}
            onClick={async () => {
              const r = await run(() => sync.mutateAsync(undefined));
              if (r) run(async () => r, r.recorded ? `${r.recorded} new repl${r.recorded === 1 ? 'y' : 'ies'} added` : 'No new replies');
            }}
          >
            <RefreshCw className="size-4" />Check for replies
          </Button>
        )}
        <span className="ml-auto text-xs text-muted">
          {mail.data?.enabled
            ? 'Emails only go out when you press “Send email”. Replies to them appear here automatically.'
            : 'Nothing is sent from here. Open it in your email app (or copy it), send it yourself, then press “Mark as sent”.'}
        </span>
      </div>

      <Section title="Conversation" count={history.length}>
        {history.length === 0 ? <Empty title="No messages sent or received yet" hint="When you send something, mark it as sent here. Paste replies with “Add client reply”." /> : <div className="space-y-3">{history.map((m) => <Bubble key={m.id} m={m} w={w} onEdit={() => {}} onSent={() => {}} onRevisions={() => setModal({ kind: 'rev', m })} />)}</div>}
      </Section>

      <Section title="Drafts and planned messages" count={queue.length}>
        {queue.length === 0 ? (
          <div className="rounded-lg border border-dashed border-line p-5 text-center">
            <div className="text-sm font-medium">No email drafts for {w.prospect.company_name} yet</div>
            <p className="mx-auto mt-1 max-w-md text-xs text-muted">
              Drafts come from your ChatGPT research. Get a ready-made prompt, paste it into ChatGPT, then upload the JSON it gives back. The emails appear here.
              {!w.contacts.some((c) => c.email) && ' No email address is recorded for this prospect yet, so ChatGPT will also add a task to confirm one.'}
            </p>
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              <Link to={`/p/${w.prospect.id}/messages?ai=outreach`} replace><Button variant="primary" size="sm"><Bot className="size-3.5" />Get drafts from ChatGPT</Button></Link>
              <Button size="sm" onClick={() => setModal({ kind: 'new' })}><PenLine className="size-3.5" />Write one myself</Button>
            </div>
          </div>
        ) : <div className="space-y-3">{queue.map((m) => <Bubble key={m.id} m={m} w={w} onEdit={() => setModal({ kind: 'edit', m })} onSent={() => setModal({ kind: 'sent', m })} onRevisions={() => setModal({ kind: 'rev', m })} onEmail={emailFor(m)} />)}</div>}
      </Section>

      {closed.length > 0 && (
        <div>
          <button className="text-xs text-muted hover:underline" onClick={() => setShowClosed(!showClosed)}>{showClosed ? 'Hide' : 'Show'} {closed.length} cancelled / superseded</button>
          {showClosed && <div className="mt-3 space-y-3 opacity-70">{closed.map((m) => <Bubble key={m.id} m={m} w={w} onEdit={() => setModal({ kind: 'edit', m })} onSent={() => {}} onRevisions={() => setModal({ kind: 'rev', m })} />)}</div>}
        </div>
      )}

      <Modal open={modal?.kind === 'reply'} onClose={close} title="Add client reply" wide>{modal?.kind === 'reply' && <ReplyForm w={w} onDone={close} />}</Modal>
      <Modal open={modal?.kind === 'new'} onClose={close} title="New draft" wide>{modal?.kind === 'new' && <MessageForm w={w} initial={{ direction: 'outbound' }} onDone={close} />}</Modal>
      <Modal open={modal?.kind === 'note'} onClose={close} title="Log call or meeting" wide>{modal?.kind === 'note' && <MessageForm w={w} initial={{ direction: 'internal', type: 'call_summary', channel: 'phone' }} onDone={close} />}</Modal>
      <Modal open={modal?.kind === 'edit'} onClose={close} title="Edit message" wide>{modal?.kind === 'edit' && modal.m && <MessageForm w={w} initial={modal.m} onDone={close} />}</Modal>
      <Modal open={modal?.kind === 'sent'} onClose={close} title="Mark as sent">{modal?.kind === 'sent' && modal.m && <SentModal m={modal.m} onDone={close} />}</Modal>
      <Modal open={modal?.kind === 'email'} onClose={close} title="Send email" wide>{modal?.kind === 'email' && modal.m && <SendEmailModal m={modal.m} onDone={close} />}</Modal>
      <Modal open={modal?.kind === 'rev'} onClose={close} title="Revision history">{modal?.kind === 'rev' && modal.m && <Revisions id={modal.m.id} />}</Modal>
    </div>
  );
}
