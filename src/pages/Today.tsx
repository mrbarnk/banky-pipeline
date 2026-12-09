import { useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageSquareReply, Send, CalendarClock, History, CheckCircle2, Upload } from 'lucide-react';
import { api, useAction, useDashboard, useTaskViews } from '../lib/api';
import { Page } from '../components/Layout';
import { Badge, Button, Empty, ErrorBox, Loading, Modal, Section, cn, useRun } from '../components/ui';
import { ImportPanel } from '../components/ImportPanel';
import { CompanyAvatar, DueBadge, StageBadge, TaskLine } from '../components/bits';
import { fmtDate, money, timeAgo, humanize } from '../lib/format';
import { PIPELINE_STAGES } from '../../shared/constants';

const VIEWS = [
  ['today', 'Today'],
  ['overdue', 'Overdue'],
  ['upcoming', 'Upcoming'],
  ['replies', 'Replies'],
  ['messages', 'Messages to send'],
  ['demos', 'Demos'],
  ['waiting', 'Waiting'],
  ['completed', 'Done'],
] as const;

function Metric({ label, value, sub, to }: { label: string; value: React.ReactNode; sub?: string; to?: string }) {
  const inner = (
    <div className="h-full rounded-lg border border-line px-3 py-2.5 transition-colors hover:bg-surface">
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted">{label}</div>
      <div className="mt-0.5 text-lg font-semibold tabular-nums">{value}</div>
      {sub && <div className="text-[11px] text-muted">{sub}</div>}
    </div>
  );
  return to ? <Link to={to}>{inner}</Link> : inner;
}

export function TodayPage() {
  const { data, isLoading, error } = useDashboard();
  const tasks = useTaskViews();
  const [view, setView] = useState<(typeof VIEWS)[number][0]>('today');
  const [uploading, setUploading] = useState(false);
  const run = useRun();
  const complete = useAction((id: string) => api(`/tasks/${id}`, { method: 'PATCH', body: { status: 'completed' } }));

  if (isLoading) return <Loading />;
  if (error) return <div className="p-8"><ErrorBox error={error} /></div>;
  const m = data.metrics;
  const list: any[] = view === 'today' ? data.focus : tasks.data?.[view] ?? [];
  const greeting = new Date().getHours() < 12 ? 'Good morning' : new Date().getHours() < 18 ? 'Good afternoon' : 'Good evening';

  return (
    <Page
      title={greeting}
      subtitle={`${fmtDate(data.today)} · ${data.focus.length} thing${data.focus.length === 1 ? '' : 's'} need attention${m.overdue_tasks ? `, ${m.overdue_tasks} overdue` : ''}`}
      actions={
        <Button variant="primary" onClick={() => setUploading(true)}>
          <Upload className="size-4" /> Upload research
        </Button>
      }
    >
      <Modal open={uploading} onClose={() => setUploading(false)} title="Upload research" wide>
        <ImportPanel compact />
      </Modal>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        <Metric label="Prospects" value={m.total} sub={`${m.researching} in research/prep`} to="/prospects" />
        <Metric label="Ready to send" value={m.ready_for_outreach} to="/pipeline" />
        <Metric label="Awaiting reply" value={m.awaiting_reply} to="/pipeline" />
        <Metric label="Replied" value={m.replied} />
        <Metric label="Demos pending" value={m.demos_pending} />
        <Metric label="Meetings · Proposals" value={`${m.meetings} · ${m.proposals_submitted}`} />
        <Metric label="Won" value={m.won} />
      </div>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Metric label="Pipeline setup (estimated)" value={money(m.pipeline_setup)} sub="Open deals, not agreed" />
        <Metric label="Pipeline monthly (estimated)" value={`${money(m.pipeline_monthly)}/mo`} sub="Open deals, not agreed" />
        <Metric label="Contracted" value={`${money(m.contracted_setup)} + ${money(m.contracted_monthly)}/mo`} sub="Won deals only" />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-6">
          <Section title="Tasks">
            <div className="flex flex-wrap gap-1">
              {VIEWS.map(([k, l]) => {
                const n = k === 'today' ? data.focus.length : tasks.data?.[k]?.length;
                return (
                  <button key={k} onClick={() => setView(k)} className={cn('rounded-md px-2 py-1 text-xs text-muted hover:bg-surface', view === k && 'bg-surface-2 font-medium text-fg')}>
                    {l}
                    {n ? <span className="ml-1 text-muted">{n}</span> : null}
                  </button>
                );
              })}
            </div>
            <div className="divide-y divide-line overflow-hidden rounded-lg border border-line">
              {list.length === 0 ? (
                <div className="p-2">
                  <Empty icon={CheckCircle2} title={view === 'today' ? 'Nothing needs you right now' : 'Nothing here'} hint={view === 'today' ? 'Open a prospect to plan its next step, or import new prospects.' : undefined} />
                </div>
              ) : (
                list.map((t) => <TaskLine key={t.id} t={t} onToggle={t.status === 'completed' ? undefined : () => run(() => complete.mutateAsync(t.id), 'Task completed')} />)
              )}
            </div>
            {view === 'today' && <p className="text-[11px] text-muted">Shows tasks due today or overdue, plus the next action of every active prospect.</p>}
          </Section>

          <Section title="Recent activity">
            <div className="space-y-0.5">
              {data.activity.length === 0 && <div className="text-xs text-muted">No activity yet.</div>}
              {data.activity.map((a: any) => (
                <div key={a.id} className="flex items-baseline gap-2 py-1 text-[13px]">
                  <span className="w-16 shrink-0 text-[11px] text-muted">{timeAgo(a.created_at)}</span>
                  {a.prospect_id ? (
                    <Link to={`/p/${a.prospect_id}/activity`} className="shrink-0 font-medium hover:underline">
                      {a.company_name ?? a.prospect_id}
                    </Link>
                  ) : null}
                  <span className="min-w-0 truncate text-muted">{a.summary}</span>
                </div>
              ))}
            </div>
          </Section>
        </div>

        <div className="space-y-6">
          <Section title={<span className="inline-flex items-center gap-1.5"><MessageSquareReply className="size-4" />Replies to handle</span>} count={data.replies.length}>
            {data.replies.length === 0 ? (
              <div className="text-xs text-muted">No unanswered replies.</div>
            ) : (
              <div className="divide-y divide-line rounded-lg border border-line">{data.replies.map((t: any) => <TaskLine key={t.id} t={t} />)}</div>
            )}
          </Section>

          <Section title={<span className="inline-flex items-center gap-1.5"><Send className="size-4" />Messages to send</span>} count={data.to_send.length}>
            {data.to_send.length === 0 ? (
              <div className="text-xs text-muted">Nothing due to send. Drafts marked “Ready” or with a scheduled date today appear here.</div>
            ) : (
              <div className="divide-y divide-line rounded-lg border border-line">
                {data.to_send.map((msg: any) => (
                  <Link key={msg.id} to={`/p/${msg.prospect_id}/messages`} className="flex items-center gap-2 px-3 py-2 hover:bg-surface">
                    <div className="min-w-0 flex-1">
                      <div className="truncate">{msg.subject || humanize(msg.type)}</div>
                      <div className="truncate text-xs text-muted">{msg.company_name} · {msg.channel}</div>
                    </div>
                    <DueBadge date={msg.scheduled_date} />
                  </Link>
                ))}
              </div>
            )}
          </Section>

          <Section title={<span className="inline-flex items-center gap-1.5"><CalendarClock className="size-4" />Coming up</span>}>
            {data.upcoming.length + data.scheduled.length === 0 ? (
              <div className="text-xs text-muted">No scheduled follow-ups or dated tasks.</div>
            ) : (
              <div className="divide-y divide-line rounded-lg border border-line">
                {data.upcoming.map((t: any) => <TaskLine key={t.id} t={t} />)}
              </div>
            )}
          </Section>

          <Section title="Pipeline">
            <div className="space-y-1">
              {PIPELINE_STAGES.filter(([k]) => data.by_stage[k]).map(([k, l]) => (
                <Link key={k} to="/pipeline" className="flex items-center gap-2 text-[13px] hover:underline">
                  <span className="w-32 shrink-0 text-muted">{l}</span>
                  <div className="h-1.5 flex-1 rounded-full bg-surface-2">
                    <div className="h-full rounded-full bg-accent" style={{ width: `${(data.by_stage[k] / Math.max(1, m.total)) * 100}%` }} />
                  </div>
                  <span className="w-6 text-right tabular-nums">{data.by_stage[k]}</span>
                </Link>
              ))}
            </div>
          </Section>

          {data.recent.length > 0 && (
            <Section title={<span className="inline-flex items-center gap-1.5"><History className="size-4" />Jump back in</span>}>
              <div className="space-y-1">
                {data.recent.map((p: any) => (
                  <Link key={p.id} to={`/p/${p.id}`} className="flex items-center gap-2 rounded-md px-1 py-1 hover:bg-surface">
                    <CompanyAvatar name={p.company_name} website={p.website} size={22} />
                    <span className="min-w-0 flex-1 truncate">{p.company_name}</span>
                    <StageBadge stage={p.stage} />
                  </Link>
                ))}
              </div>
            </Section>
          )}
          {m.overdue_tasks > 0 && <Badge tone="red">{m.overdue_tasks} overdue task{m.overdue_tasks === 1 ? '' : 's'}</Badge>}
        </div>
      </div>
    </Page>
  );
}
