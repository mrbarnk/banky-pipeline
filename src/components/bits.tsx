import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Circle, CircleCheck, CircleDot, CircleDashed, CirclePause, CircleSlash, CircleX, Clock, Ban, ChevronRight } from 'lucide-react';
import { stageLabel, EVIDENCE_LEVELS, taskStatusLabel } from '../../shared/constants';
import { Badge, cn, type Tone } from './ui';
import { relDue, humanize } from '../lib/format';

const STAGE_TONE: Record<string, Tone> = {
  discovered: 'grey', researching: 'grey', qualified: 'blue', preparing_pitch: 'blue', ready_for_outreach: 'violet',
  contacted: 'amber', replied: 'green', demo_requested: 'green', discovery_meeting: 'green', proposal_sent: 'green',
  negotiating: 'green', won: 'green', lost: 'red', on_hold: 'grey',
};
export const StageBadge = ({ stage }: { stage: string }) => <Badge tone={STAGE_TONE[stage] ?? 'grey'}>{stageLabel(stage)}</Badge>;

export const PriorityBadge = ({ p }: { p: string }) =>
  p === 'high' ? <Badge tone="red">High</Badge> : p === 'low' ? <Badge>Low</Badge> : <Badge tone="grey">Medium</Badge>;

export function EvidenceBadge({ level }: { level?: string | null }) {
  const e = EVIDENCE_LEVELS[level ?? 'unverified'] ?? { label: humanize(level), tone: 'grey' as const };
  return <Badge tone={e.tone}>{e.label}</Badge>;
}

export function DueBadge({ date }: { date: string | null | undefined }) {
  const r = relDue(date);
  if (!r) return null;
  return (
    <Badge tone={r.tone}>
      <Clock className="size-3" />
      {r.text}
    </Badge>
  );
}

const STATUS_ICON: Record<string, { icon: typeof Circle; cls: string }> = {
  not_started: { icon: Circle, cls: 'text-muted' },
  ready: { icon: CircleDot, cls: 'text-blue-500' },
  in_progress: { icon: CircleDashed, cls: 'text-amber-500' },
  waiting: { icon: Clock, cls: 'text-muted' },
  blocked: { icon: Ban, cls: 'text-red-500' },
  paused: { icon: CirclePause, cls: 'text-muted' },
  completed: { icon: CircleCheck, cls: 'text-accent' },
  skipped: { icon: CircleSlash, cls: 'text-muted' },
  cancelled: { icon: CircleX, cls: 'text-muted' },
};
export function StatusIcon({ status, className }: { status: string; className?: string }) {
  const s = STATUS_ICON[status] ?? STATUS_ICON.not_started;
  return <s.icon className={cn('size-4 shrink-0', s.cls, className)} aria-label={taskStatusLabel(status)} />;
}

export function CompanyAvatar({ name, website, size = 28 }: { name: string; website?: string | null; size?: number }) {
  const [failed, setFailed] = useState(false);
  let host: string | null = null;
  try {
    host = website ? new URL(/^https?:/.test(website) ? website : `https://${website}`).host : null;
  } catch {
    host = null;
  }
  const initials = name.replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  return (
    <div className="grid shrink-0 place-items-center overflow-hidden rounded-md border border-line bg-surface text-[10px] font-semibold text-muted" style={{ width: size, height: size }}>
      {host && !failed ? <img src={`https://${host}/favicon.ico`} alt="" className="size-[70%] object-contain" onError={() => setFailed(true)} referrerPolicy="no-referrer" /> : initials}
    </div>
  );
}

/** A task line with its company, used in cross-prospect lists. */
export function TaskLine({ t, onToggle, showCompany = true }: { t: any; onToggle?: () => void; showCompany?: boolean }) {
  return (
    <div className="group flex items-center gap-2.5 px-3 py-2 hover:bg-surface">
      <button className="cursor-pointer" onClick={onToggle} title={t.status === 'completed' ? 'Completed' : 'Mark complete'} disabled={!onToggle}>
        <StatusIcon status={t.status} />
      </button>
      <Link to={`/p/${t.prospect_id}/plan?task=${t.id}`} className="min-w-0 flex-1">
        <div className={cn('truncate', t.status === 'completed' && 'text-muted line-through')}>{t.title}</div>
        {showCompany && <div className="truncate text-xs text-muted">{t.prospect_id} · {t.company_name}</div>}
      </Link>
      {t.priority === 'high' && t.status !== 'completed' && <Badge tone="red">High</Badge>}
      <DueBadge date={t.status === 'completed' ? null : t.due_date} />
      <ChevronRight className="size-4 text-muted opacity-0 group-hover:opacity-100" />
    </div>
  );
}

export function KV({ k, v }: { k: string; v: React.ReactNode }) {
  if (v === null || v === undefined || v === '') return null;
  return (
    <div className="grid grid-cols-[140px_1fr] gap-3 py-1 text-[13px]">
      <div className="text-muted">{k}</div>
      <div className="min-w-0 break-words">{v}</div>
    </div>
  );
}

export function ExtLink({ href, children }: { href: string; children?: React.ReactNode }) {
  const safe = /^https?:\/\//i.test(href) ? href : `https://${href}`;
  return (
    <a href={safe} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline break-all">
      {children ?? href.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}
    </a>
  );
}
