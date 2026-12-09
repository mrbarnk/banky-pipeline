// Minimal D1 implementation over better-sqlite3 so the real Worker code runs in tests.
import Database from 'better-sqlite3';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

class Prepared {
  constructor(private db: Database.Database, private sql: string, private params: unknown[] = []) {}
  bind(...params: unknown[]) {
    return new Prepared(this.db, this.sql, params);
  }
  private st() {
    return this.db.prepare(this.sql);
  }
  async all() {
    const st = this.st();
    return { results: st.reader ? st.all(...(this.params as any[])) : (st.run(...(this.params as any[])), []), success: true };
  }
  async first(col?: string) {
    const row: any = this.st().get(...(this.params as any[]));
    return row === undefined ? null : col ? row[col] : row;
  }
  async run() {
    const r = this.st().run(...(this.params as any[]));
    return { success: true, meta: { changes: r.changes, last_row_id: r.lastInsertRowid } };
  }
  runSync() {
    const st = this.st();
    return st.reader ? st.all(...(this.params as any[])) : st.run(...(this.params as any[]));
  }
}

export function createD1(opts: { schemaOnly?: boolean } = {}): D1Database & { raw: Database.Database } {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  const dir = join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql') && (!opts.schemaOnly || f.startsWith('0001'))).sort()) db.exec(readFileSync(join(dir, f), 'utf8'));
  return {
    raw: db,
    prepare: (sql: string) => new Prepared(db, sql),
    batch: async (stmts: Prepared[]) => db.transaction(() => stmts.map((s) => s.runSync()))(),
    exec: async (sql: string) => db.exec(sql),
  } as any;
}
