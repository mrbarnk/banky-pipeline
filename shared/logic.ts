// Pure rules for progress and "what's next". Used by the worker and the UI.
import { DONE_TASK_STATUSES } from './constants';

type T = {
  id: string;
  status: string;
  priority: string;
  due_date: string | null;
  dependencies: string[];
  conditional: number | boolean;
  position: number;
  stage_id: string | null;
};

/**
 * A conditional task (e.g. "Discovery call") only counts once it becomes relevant:
 * someone started it, finished it, or it got a due date (e.g. a scheduled follow-up).
 */
export function isApplicable(t: T): boolean {
  if (['skipped', 'cancelled', 'paused'].includes(t.status)) return false;
  if (!t.conditional) return true;
  return t.status !== 'not_started' && t.status !== 'waiting' ? true : !!t.due_date;
}

export function progress(tasks: T[]) {
  const applicable = tasks.filter(isApplicable);
  const done = applicable.filter((t) => t.status === 'completed').length;
  return { done, applicable: applicable.length, progress: applicable.length ? Math.round((done / applicable.length) * 100) : 0 };
}

const PRI: Record<string, number> = { high: 0, medium: 1, low: 2 };
const ST: Record<string, number> = { in_progress: 0, ready: 1, not_started: 2, blocked: 3, waiting: 4 };

/** The single best thing to do next for a prospect. */
export function nextTask<X extends T>(tasks: X[], stagePos: Map<string, number>, today: string): X | null {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const candidates = tasks.filter((t) => {
    if (!isApplicable(t)) return false;
    if (DONE_TASK_STATUSES.includes(t.status as never) || t.status === 'waiting') return false;
    // A scheduled follow-up isn't actionable until its day comes.
    if (t.conditional && t.due_date && t.due_date > today) return false;
    return t.dependencies.every((d) => {
      const dep = byId.get(d);
      return !dep || DONE_TASK_STATUSES.includes(dep.status as never);
    });
  });
  candidates.sort((a, b) => {
    const ao = a.due_date && a.due_date <= today ? 0 : 1;
    const bo = b.due_date && b.due_date <= today ? 0 : 1;
    if (ao !== bo) return ao - bo;
    if (ao === 0 && a.due_date !== b.due_date) return a.due_date! < b.due_date! ? -1 : 1;
    const sa = stagePos.get(a.stage_id ?? '') ?? 999, sb = stagePos.get(b.stage_id ?? '') ?? 999;
    if (sa !== sb) return sa - sb;
    if ((ST[a.status] ?? 9) !== (ST[b.status] ?? 9)) return (ST[a.status] ?? 9) - (ST[b.status] ?? 9);
    if ((PRI[a.priority] ?? 1) !== (PRI[b.priority] ?? 1)) return (PRI[a.priority] ?? 1) - (PRI[b.priority] ?? 1);
    return a.position - b.position;
  });
  return candidates[0] ?? null;
}

export function normaliseDomain(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    return u.hostname.toLowerCase().replace(/^www\./, '') || null;
  } catch {
    return null;
  }
}

/** Email subjects are kept short: anything after a dash separator ("Idea for X — Product name") is dropped. */
export const shortSubject = (s: string | null | undefined): string => {
  const t = String(s ?? '').trim();
  const first = t.split(/\s+[—–]\s+|\s*[—–]\s*/)[0].trim();
  return first || t;
};
