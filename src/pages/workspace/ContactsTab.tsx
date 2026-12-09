import { useState } from 'react';
import { ExternalLink as Linkedin, Mail, Pencil, Phone, Plus, Star, Trash2, Ban } from 'lucide-react';
import { api, useAction } from '../../lib/api';
import { Badge, Button, CopyButton, Empty, Field, Input, Modal, Select, Textarea, useConfirm, useRun } from '../../components/ui';
import { ExtLink } from '../../components/bits';
import { fmtDate, humanize } from '../../lib/format';
import type { Contact, Workspace } from '../../../shared/types';

const CONF: Record<string, { label: string; tone: 'green' | 'amber' | 'grey' }> = {
  published: { label: 'Published', tone: 'green' },
  found_elsewhere: { label: 'Found elsewhere', tone: 'amber' },
  unconfirmed: { label: 'Unconfirmed', tone: 'grey' },
};

function ContactForm({ initial, onSave, onCancel, saving }: { initial: Partial<Contact>; onSave: (c: any) => void; onCancel: () => void; saving: boolean }) {
  const [f, setF] = useState<any>({
    name: '', job_title: '', email: '', email_confidence: '', phone: '', linkedin_url: '', source_url: '', verification_date: '', notes: '',
    ...Object.fromEntries(Object.entries(initial).map(([k, v]) => [k, v ?? ''])),
  });
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name"><Input value={f.name} onChange={set('name')} autoFocus /></Field>
        <Field label="Job title"><Input value={f.job_title} onChange={set('job_title')} /></Field>
        <Field label="Business email" hint="Only if published. Never guess an address."><Input type="email" value={f.email} onChange={set('email')} /></Field>
        <Field label="Where did the email come from?">
          <Select value={f.email_confidence} onChange={set('email_confidence')}>
            <option value="">—</option>
            {Object.entries(CONF).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Select>
        </Field>
        <Field label="Business phone"><Input value={f.phone} onChange={set('phone')} /></Field>
        <Field label="LinkedIn profile"><Input value={f.linkedin_url} onChange={set('linkedin_url')} /></Field>
        <Field label="Source URL"><Input value={f.source_url} onChange={set('source_url')} /></Field>
        <Field label="Verified on"><Input type="date" value={f.verification_date} onChange={set('verification_date')} /></Field>
        <Field label="Notes and recommended approach" className="col-span-2"><Textarea value={f.notes} onChange={set('notes')} /></Field>
      </div>
      <div className="flex justify-end gap-2 border-t border-line pt-3">
        <Button onClick={onCancel}>Cancel</Button>
        <Button
          variant="primary"
          loading={saving}
          disabled={!f.name.trim()}
          onClick={() => onSave({
            name: f.name, job_title: f.job_title || null, email: f.email || null, email_confidence: f.email_confidence || null, phone: f.phone || null,
            linkedin_url: f.linkedin_url || null, source_url: f.source_url || null, verification_date: f.verification_date || null, notes: f.notes || null,
          })}
        >
          Save
        </Button>
      </div>
    </div>
  );
}

export function ContactsTab({ w }: { w: Workspace }) {
  const pid = w.prospect.id;
  const [editing, setEditing] = useState<Contact | 'new' | null>(null);
  const run = useRun();
  const confirm = useConfirm();
  const save = useAction(({ id, ...body }: any) => api(`/prospects/${pid}/contacts${id ? `/${id}` : ''}`, { method: id ? 'PATCH' : 'POST', body }));
  const del = useAction((id: string) => api(`/contacts/${id}`, { method: 'DELETE' }));
  const patch = (c: Contact, body: any, msg: string) => run(() => save.mutateAsync({ id: c.id, ...body }), msg);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-[13px] text-muted">Decision-makers and other people at {w.prospect.company_name}.</p>
        <Button size="sm" onClick={() => setEditing('new')}><Plus className="size-3.5" />Add contact</Button>
      </div>
      {w.prospect.general_email || w.prospect.phone ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-surface px-3 py-2 text-[13px]">
          <span className="text-muted">Company:</span>
          {w.prospect.general_email && <span className="flex items-center gap-1"><Mail className="size-3.5 text-muted" />{w.prospect.general_email}<CopyButton text={w.prospect.general_email} size="icon" /></span>}
          {w.prospect.phone && <span className="flex items-center gap-1"><Phone className="size-3.5 text-muted" />{w.prospect.phone}</span>}
        </div>
      ) : null}
      {w.contacts.length === 0 && <Empty title="No contacts yet" hint="Add the decision-maker with the source where you found them." />}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {w.contacts.map((c) => (
          <div key={c.id} className="space-y-2 rounded-lg border border-line p-3">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium">{c.name}</span>
                  {c.is_primary ? <Badge tone="green"><Star className="size-3" />Primary</Badge> : null}
                  {c.do_not_contact ? <Badge tone="red"><Ban className="size-3" />Do not contact</Badge> : null}
                </div>
                <div className="text-[13px] text-muted">{c.job_title}</div>
              </div>
              <Button size="icon" variant="ghost" onClick={() => setEditing(c)} aria-label="Edit"><Pencil className="size-3.5" /></Button>
              <Button
                size="icon" variant="ghost" aria-label="Delete"
                onClick={async () => (await confirm({ title: `Delete ${c.name}?`, body: 'Their personal details are erased. Messages already logged stay in the conversation history.', confirm: 'Delete', danger: true })) && run(() => del.mutateAsync(c.id), 'Contact deleted')}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
            <div className="space-y-1 text-[13px]">
              {c.email && (
                <div className="flex items-center gap-1.5">
                  <Mail className="size-3.5 text-muted" />
                  <span className="truncate">{c.email}</span>
                  {c.email_confidence && <Badge tone={CONF[c.email_confidence]?.tone ?? 'grey'}>{CONF[c.email_confidence]?.label ?? humanize(c.email_confidence)}</Badge>}
                  <CopyButton text={c.email} size="icon" />
                </div>
              )}
              {c.phone && <div className="flex items-center gap-1.5"><Phone className="size-3.5 text-muted" />{c.phone}</div>}
              {c.linkedin_url && <div className="flex items-center gap-1.5"><Linkedin className="size-3.5 text-muted" /><ExtLink href={c.linkedin_url}>Open LinkedIn profile</ExtLink></div>}
              {c.source_url && <div className="text-xs text-muted">Source: <ExtLink href={c.source_url} />{c.verification_date ? ` · checked ${fmtDate(c.verification_date)}` : ' · not yet verified'}</div>}
              {c.notes && <div className="whitespace-pre-wrap rounded bg-surface p-2 text-xs">{c.notes}</div>}
            </div>
            <div className="flex flex-wrap gap-1 pt-1">
              {!c.is_primary && <Button size="sm" variant="ghost" onClick={() => patch(c, { is_primary: true }, 'Primary contact set')}>Make primary</Button>}
              <Button size="sm" variant="ghost" onClick={() => patch(c, { verification_date: new Date().toISOString().slice(0, 10) }, 'Marked verified today')}>Verified today</Button>
              {c.do_not_contact ? (
                <Button size="sm" variant="ghost" onClick={async () => (await confirm({ title: 'Lift do-not-contact?', body: `Only do this if ${c.name} has clearly agreed to be contacted again.`, confirm: 'Lift' })) && patch(c, { do_not_contact: false }, 'Do-not-contact lifted')}>Lift do-not-contact</Button>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => patch(c, { do_not_contact: true }, `${c.name} marked do-not-contact`)}>Mark do-not-contact</Button>
              )}
            </div>
          </div>
        ))}
      </div>
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add contact' : 'Edit contact'} wide>
        {editing && (
          <ContactForm
            initial={editing === 'new' ? {} : editing}
            saving={save.isPending}
            onCancel={() => setEditing(null)}
            onSave={async (body) => {
              const ok = await run(() => save.mutateAsync({ id: editing === 'new' ? undefined : editing.id, ...body }), 'Contact saved');
              if (ok) setEditing(null);
            }}
          />
        )}
      </Modal>
    </div>
  );
}
