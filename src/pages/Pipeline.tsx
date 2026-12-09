import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api, useProspects } from '../lib/api';
import { Page } from '../components/Layout';
import { Badge, ErrorBox, Loading, cn, useConfirm, useRun } from '../components/ui';
import { CompanyAvatar, DueBadge, PriorityBadge } from '../components/bits';
import { PIPELINE_STAGES, stageLabel, stageRank } from '../../shared/constants';
import { money } from '../lib/format';
import type { ProspectRow } from '../../shared/types';

export function PipelinePage() {
  const { data, isLoading, error } = useProspects();
  const qc = useQueryClient();
  const run = useRun();
  const confirm = useConfirm();
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  // Keep the board's scroll position when you open a prospect and come back.
  useLayoutEffect(() => {
    if (data && scroller.current) scroller.current.scrollLeft = Number(sessionStorage.getItem('board-x') ?? 0);
  }, [!!data]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const save = () => sessionStorage.setItem('board-x', String(el.scrollLeft));
    el.addEventListener('scroll', save);
    return () => el.removeEventListener('scroll', save);
  }, [!!data]);

  const move = async (p: ProspectRow, stage: string) => {
    if (p.stage === stage) return;
    const rf = stageRank(p.stage), rt = stageRank(stage);
    if (rf !== null && rt !== null && rt < rf) {
      const ok = await confirm({ title: 'Move backwards?', body: `${p.company_name} is at “${stageLabel(p.stage)}”. Move it back to “${stageLabel(stage)}”? The change is recorded in its activity history.`, confirm: 'Move back' });
      if (!ok) return;
    }
    // optimistic update
    qc.setQueryData<ProspectRow[]>(['prospects', false], (old) => old?.map((x) => (x.id === p.id ? { ...x, stage } : x)));
    await run(() => api(`/prospects/${p.id}`, { method: 'PATCH', body: { stage } }), `${p.company_name} → ${stageLabel(stage)}`);
    qc.invalidateQueries();
  };

  if (isLoading) return <Loading />;
  return (
    <Page title="Pipeline" subtitle="Drag a card to change its stage. Every move is recorded." wide>
      <ErrorBox error={error} />
      <div ref={scroller} className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-4 md:-mx-8 md:px-8">
        {PIPELINE_STAGES.map(([key, label]) => {
          const cards = (data ?? []).filter((p) => p.stage === key);
          const total = cards.reduce((s, p) => s + (p.estimated_setup_fee ?? 0), 0);
          return (
            <div
              key={key}
              onDragOver={(e) => (e.preventDefault(), setOver(key))}
              onDragLeave={() => setOver((o) => (o === key ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                setOver(null);
                const p = data?.find((x) => x.id === e.dataTransfer.getData('text/plain'));
                if (p) move(p, key);
              }}
              className={cn('flex w-64 shrink-0 flex-col rounded-lg border border-line bg-surface transition-colors', over === key && dragId && 'border-accent bg-accent-soft')}
            >
              <div className="flex items-center justify-between px-3 py-2">
                <div className="text-[13px] font-medium">
                  {label} <span className="ml-1 text-muted">{cards.length}</span>
                </div>
                {total > 0 && <span className="text-[11px] text-muted">{money(total)}</span>}
              </div>
              <div className="flex min-h-24 flex-col gap-2 px-2 pb-2">
                {cards.map((p) => (
                  <Link
                    key={p.id}
                    to={`/p/${p.id}`}
                    draggable
                    onDragStart={(e) => (e.dataTransfer.setData('text/plain', p.id), setDragId(p.id))}
                    onDragEnd={() => setDragId(null)}
                    className={cn('block space-y-1.5 rounded-md border border-line bg-bg p-2.5 shadow-sm hover:border-muted/40', dragId === p.id && 'opacity-50')}
                  >
                    <div className="flex items-center gap-2">
                      <CompanyAvatar name={p.company_name} website={p.website} size={20} />
                      <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{p.company_name}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="font-mono text-[10px] text-muted">{p.id}</span>
                      <PriorityBadge p={p.priority} />
                      {(p.estimated_setup_fee || p.estimated_monthly_fee) && <Badge>{money(p.estimated_setup_fee)} + {money(p.estimated_monthly_fee)}/mo</Badge>}
                    </div>
                    {p.next_task_title && (
                      <div className="flex items-center gap-1 text-xs text-muted">
                        <span className="truncate">{p.next_task_title}</span>
                        <DueBadge date={p.next_task_due} />
                      </div>
                    )}
                  </Link>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </Page>
  );
}
