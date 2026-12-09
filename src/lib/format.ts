import { dateInZone } from '../../shared/dates';

let tz = 'Europe/London';
export const setDisplayTz = (z: string) => (tz = z || 'Europe/London');

export const today = () => dateInZone(new Date(), tz);

export function fmtDate(d: string | null | undefined, opts: { time?: boolean } = {}) {
  if (!d) return '';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + 'T12:00:00Z') : new Date(d);
  if (isNaN(+date)) return d;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', ...(date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
    ...(opts.time && !/^\d{4}-\d{2}-\d{2}$/.test(d) ? { hour: '2-digit', minute: '2-digit' } : {}),
    timeZone: /^\d{4}-\d{2}-\d{2}$/.test(d) ? 'UTC' : tz,
  }).format(date);
}

export function relDue(d: string | null | undefined): { text: string; tone: 'red' | 'amber' | 'grey' } | null {
  if (!d) return null;
  const t = today();
  const days = Math.round((Date.parse(d) - Date.parse(t)) / 86400000);
  if (days < 0) return { text: `${-days}d overdue`, tone: 'red' };
  if (days === 0) return { text: 'Today', tone: 'amber' };
  if (days === 1) return { text: 'Tomorrow', tone: 'grey' };
  if (days < 7) return { text: `In ${days}d`, tone: 'grey' };
  return { text: fmtDate(d), tone: 'grey' };
}

export function timeAgo(iso: string | null | undefined) {
  if (!iso) return '';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
  return fmtDate(iso);
}

export function money(n: number | null | undefined, currency = 'GBP') {
  if (n == null) return '—';
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency, maximumFractionDigits: 0 }).format(n);
}

export const humanize = (s: string | null | undefined) => (s ? s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : '');

export async function copyText(text: string) {
  await navigator.clipboard.writeText(text);
}
