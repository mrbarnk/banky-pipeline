// UK (England & Wales) business-day arithmetic, evaluated in Europe/London.

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));

function easterSunday(y: number): Date {
  // Anonymous Gregorian algorithm
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return utc(y, month, day);
}
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400000);
function firstMonday(y: number, m: number) {
  const d = utc(y, m, 1);
  return addDays(d, (8 - d.getUTCDay()) % 7);
}
function lastMonday(y: number, m: number) {
  const d = utc(y, m + 1, 0);
  return addDays(d, -((d.getUTCDay() + 6) % 7));
}

const cache = new Map<number, Set<string>>();
export function bankHolidays(y: number): Set<string> {
  if (cache.has(y)) return cache.get(y)!;
  const out: Date[] = [];
  // New Year's Day, substitute Monday if weekend
  let ny = utc(y, 1, 1);
  if (ny.getUTCDay() === 6) ny = addDays(ny, 2);
  else if (ny.getUTCDay() === 0) ny = addDays(ny, 1);
  out.push(ny);
  const easter = easterSunday(y);
  out.push(addDays(easter, -2), addDays(easter, 1));
  out.push(firstMonday(y, 5), lastMonday(y, 5), lastMonday(y, 8));
  // Christmas and Boxing Day with substitutes
  const xmas = utc(y, 12, 25).getUTCDay();
  if (xmas === 6) out.push(utc(y, 12, 27), utc(y, 12, 28));
  else if (xmas === 0) out.push(utc(y, 12, 26), utc(y, 12, 27));
  else if (xmas === 5) out.push(utc(y, 12, 25), utc(y, 12, 28));
  else out.push(utc(y, 12, 25), utc(y, 12, 26));
  const set = new Set(out.map(iso));
  cache.set(y, set);
  return set;
}

export function isBusinessDay(date: string): boolean {
  const d = new Date(date + 'T00:00:00Z');
  const dow = d.getUTCDay();
  return dow !== 0 && dow !== 6 && !bankHolidays(d.getUTCFullYear()).has(date);
}

/** Add `n` UK business days to a calendar date (YYYY-MM-DD). */
export function addBusinessDays(date: string, n: number): string {
  let d = new Date(date + 'T00:00:00Z');
  let left = n;
  while (left > 0) {
    d = addDays(d, 1);
    if (isBusinessDay(iso(d))) left--;
  }
  return iso(d);
}

/** Calendar date of an instant in a given time zone. */
export function dateInZone(instant: string | Date, tz = 'Europe/London'): string {
  const d = typeof instant === 'string' ? new Date(instant) : instant;
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export const todayLondon = () => dateInZone(new Date());
