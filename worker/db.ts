// Small helpers over D1. All SQL is parameterised.

export type Env = {
  DB: D1Database;
  ASSETS?: Fetcher;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  ALLOWED_EMAILS?: string;
  DEV_AUTH_BYPASS?: string;
  /** Secret (wrangler secret put APP_PASSWORD): enables password login when Access is not used. */
  APP_PASSWORD?: string;
  /** cf-mail: service binding (preferred) or base URL, API key secret, webhook signing secret. */
  CFMAIL?: Fetcher;
  CFMAIL_BASE_URL?: string;
  CFMAIL_API_KEY?: string;
  CFMAIL_WEBHOOK_SECRET?: string;
};

export type Stmt = { sql: string; params: unknown[] };
export const stmt = (sql: string, ...params: unknown[]): Stmt => ({ sql, params });

const bind = (db: D1Database, s: Stmt) => db.prepare(s.sql).bind(...s.params.map((p) => (p === undefined ? null : p)));

export async function all<T = any>(db: D1Database, sql: string, ...params: unknown[]): Promise<T[]> {
  const r = await bind(db, { sql, params }).all<T>();
  return r.results ?? [];
}
export async function first<T = any>(db: D1Database, sql: string, ...params: unknown[]): Promise<T | null> {
  return (await bind(db, { sql, params }).first<T>()) ?? null;
}
export async function run(db: D1Database, sql: string, ...params: unknown[]) {
  return bind(db, { sql, params }).run();
}
/** Executes statements atomically (D1 batches run in a single transaction). */
export async function batch(db: D1Database, stmts: Stmt[]) {
  if (!stmts.length) return;
  await db.batch(stmts.map((s) => bind(db, s)));
}

export const now = () => new Date().toISOString();

const JSON_COLS = ['tags', 'discovery_questions', 'follow_up_policy', 'extra', 'edited_fields', 'dependencies', 'data'];
/** Parse JSON columns on a row read from D1. */
export function hydrate<T = any>(row: any): T {
  if (!row) return row;
  const out: any = { ...row };
  for (const c of JSON_COLS) {
    if (typeof out[c] === 'string') {
      try {
        out[c] = JSON.parse(out[c]);
      } catch {
        /* leave as string */
      }
    }
  }
  return out;
}
export const hydrateAll = <T = any>(rows: any[]): T[] => rows.map((r) => hydrate<T>(r));

export const json = (v: unknown) => (v === undefined ? undefined : JSON.stringify(v ?? null));

export function insertStmt(table: string, row: Record<string, unknown>): Stmt {
  const cols = Object.keys(row).filter((k) => row[k] !== undefined);
  return stmt(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, ...cols.map((c) => row[c]));
}
export function updateStmt(table: string, id: string, patch: Record<string, unknown>, idCol = 'id'): Stmt | null {
  const cols = Object.keys(patch).filter((k) => patch[k] !== undefined);
  if (!cols.length) return null;
  return stmt(`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE ${idCol} = ?`, ...cols.map((c) => patch[c]), id);
}

export function activityStmt(prospectId: string | null, type: string, summary: string, data?: unknown, at = now()): Stmt {
  return stmt(
    'INSERT INTO activity (prospect_id, type, summary, data, created_at) VALUES (?, ?, ?, ?, ?)',
    prospectId,
    type,
    summary,
    data === undefined ? null : JSON.stringify(data),
    at,
  );
}
export const touchStmt = (prospectId: string, at = now()) =>
  stmt('UPDATE prospects SET last_activity_at = ?, updated_at = ? WHERE id = ?', at, at, prospectId);

export function newId(prefix: string) {
  const rand = crypto.getRandomValues(new Uint8Array(5));
  return `${prefix}-${Array.from(rand, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 8).toUpperCase()}`;
}

export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}
