import { useEffect, useState } from 'react';
import { api, useAction, useSettings } from '../lib/api';
import { Page } from '../components/Layout';
import { Button, Field, Input, Loading, Section, Select, useRun } from '../components/ui';
import { addBusinessDays } from '../../shared/dates';
import { today, fmtDate } from '../lib/format';

export function SettingsPage() {
  const { data, isLoading } = useSettings();
  const [f, setF] = useState<any>(null);
  const run = useRun();
  const save = useAction((body: any) => api('/settings', { method: 'PUT', body }));
  useEffect(() => data && setF(structuredClone(data)), [data]);
  if (isLoading || !f) return <Loading />;
  const offsets: number[] = f.follow_up_policy.offsets;
  const setOffset = (i: number, v: number) => setF({ ...f, follow_up_policy: { ...f.follow_up_policy, offsets: offsets.map((o, j) => (j === i ? v : o)) } });

  let d = today();
  const example = offsets.slice(0, f.follow_up_policy.max_followups).map((o) => (d = addBusinessDays(d, o)));

  return (
    <Page title="Settings">
      <div className="max-w-2xl space-y-8">
        <Section title="Follow-up schedule">
          <p className="text-[13px] text-muted">
            Follow-ups are scheduled from the date a message is actually marked as sent, counting UK business days (weekends and England &amp; Wales bank holidays skipped). They pause automatically when a reply is recorded. A prospect's own <code>follow_up_policy</code> from an import overrides this.
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="Follow-ups">
              <Select value={f.follow_up_policy.max_followups} onChange={(e) => setF({ ...f, follow_up_policy: { ...f.follow_up_policy, max_followups: Number(e.target.value) } })}>
                {[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
              </Select>
            </Field>
            {['1st after initial', '2nd after 1st', '3rd after 2nd'].map((l, i) => (
              <Field key={l} label={`${l} (days)`}>
                <Input type="number" min={1} max={60} value={offsets[i] ?? ''} disabled={i >= f.follow_up_policy.max_followups} onChange={(e) => setOffset(i, Number(e.target.value))} />
              </Field>
            ))}
          </div>
          {example.length > 0 && <p className="text-xs text-muted">Example: sent today → follow-ups on {example.map((e) => fmtDate(e)).join(', ')}.</p>}
        </Section>

        <Section title="You">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Your name" hint="Used in AI prompts.">
              <Input value={f.sender_name} onChange={(e) => setF({ ...f, sender_name: e.target.value })} />
            </Field>
            <Field label="Business">
              <Input value={f.sender_business} onChange={(e) => setF({ ...f, sender_business: e.target.value })} />
            </Field>
            <Field label="Display time zone">
              <Input value={f.display_timezone} onChange={(e) => setF({ ...f, display_timezone: e.target.value })} />
            </Field>
          </div>
        </Section>
        <Button variant="primary" loading={save.isPending} onClick={() => run(() => save.mutateAsync({ follow_up_policy: { offsets: offsets.filter((o) => o > 0), max_followups: f.follow_up_policy.max_followups }, display_timezone: f.display_timezone, sender_name: f.sender_name, sender_business: f.sender_business }), 'Settings saved')}>
          Save settings
        </Button>

        <Section title="Backups">
          <div className="space-y-2 text-[13px] text-muted">
            <p>Your data lives in Cloudflare D1, which keeps 30 days of point-in-time history (Time Travel). For an extra copy, run from the project folder:</p>
            <pre className="rounded-md bg-surface p-2 text-xs">npm run backup</pre>
            <p>That writes a full SQL dump to <code>backups/</code>. To restore one, see <code>docs/DEPLOY.md</code>. You can also export everything as JSON from Import / Export.</p>
          </div>
        </Section>

        <Section title="Data protection">
          <div className="space-y-2 text-[13px] text-muted">
            <p>For responsible UK B2B prospecting:</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>Store only business contact details from public sources, with the source URL.</li>
              <li>Recording an opt-out flags the contact do-not-contact, cancels outreach and blocks “mark as sent”.</li>
              <li>A contact can be deleted from its card; a whole prospect can be permanently erased from the bottom of its Details panel.</li>
              <li>Export a prospect's data from its workspace if someone asks what you hold.</li>
            </ul>
          </div>
        </Section>
      </div>
    </Page>
  );
}
