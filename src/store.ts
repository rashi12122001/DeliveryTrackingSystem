import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Parcel, WriteAction } from './core/types.ts';
import { apply, freshState, outcomeOf, type CaseEvent, type CaseState } from './core/state.ts';
import { defaultRules, type BrandRules } from './core/brands.ts';

export type Source = 'feed' | 'demo' | 'eval';
export interface CaseRow { id: string; tenant: string; source: Source; parcel: Parcel; state: CaseState; openedAt: number; syncedAt: number; baseline: string }
export type WriteStatus = 'waiting' | 'done' | 'rejected' | 'superseded';
export interface WriteRow {
  key: string; case_id: string; tenant: string; awb: string; action: WriteAction; payload: string; summary: string;
  status: WriteStatus; tries: number; next_at: number; error: string | null; created_at: number; done_at: number | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tenants (id TEXT PRIMARY KEY, sealed_key TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS cases (
  id TEXT PRIMARY KEY, tenant TEXT NOT NULL, awb TEXT NOT NULL, ndr_id TEXT NOT NULL, source TEXT NOT NULL,
  brand TEXT NOT NULL, reason TEXT NOT NULL, lang TEXT NOT NULL, phase TEXT NOT NULL, outcome TEXT NOT NULL,
  opened_at INTEGER NOT NULL, moved_at INTEGER NOT NULL, synced_at INTEGER NOT NULL, baseline TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  phone_hash TEXT NOT NULL, parcel TEXT NOT NULL, state TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_case ON cases(tenant, awb) WHERE active = 1;
CREATE UNIQUE INDEX IF NOT EXISTS one_case_per_feed_ndr ON cases(tenant, ndr_id) WHERE source = 'feed';
CREATE INDEX IF NOT EXISTS cases_list ON cases(source, outcome, moved_at DESC);
CREATE INDEX IF NOT EXISTS cases_phase ON cases(phase, active);
CREATE INDEX IF NOT EXISTS cases_phone ON cases(phone_hash);
CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, case_id TEXT NOT NULL, at INTEGER NOT NULL, type TEXT NOT NULL, body TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS events_case ON events(case_id, seq);
CREATE INDEX IF NOT EXISTS events_type ON events(type, at);
CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT, 'the event log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT, 'the event log is append-only'); END;
CREATE TABLE IF NOT EXISTS writes (
  key TEXT PRIMARY KEY, case_id TEXT NOT NULL, tenant TEXT NOT NULL, awb TEXT NOT NULL, action TEXT NOT NULL, payload TEXT NOT NULL, summary TEXT NOT NULL,
  status TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, error TEXT, created_at INTEGER NOT NULL, done_at INTEGER);
CREATE INDEX IF NOT EXISTS writes_awb ON writes(tenant, awb, action);
CREATE INDEX IF NOT EXISTS writes_due ON writes(status, next_at);
CREATE TABLE IF NOT EXISTS opt_outs (phone_hash TEXT PRIMARY KEY, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS brands (name TEXT PRIMARY KEY, rules TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS model_calls (at INTEGER NOT NULL, case_id TEXT NOT NULL, tokens_in INTEGER NOT NULL, tokens_out INTEGER NOT NULL, inr REAL NOT NULL, used INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS seen (case_id TEXT NOT NULL, message_id TEXT NOT NULL, PRIMARY KEY (case_id, message_id));
`;

export class Store {
  readonly db: DatabaseSync;
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
    this.db.exec(SCHEMA);
  }
  all<T>(sql: string, ...p: SQLInputValue[]) { return this.db.prepare(sql).all(...p) as T[]; }
  one<T>(sql: string, ...p: SQLInputValue[]) { return this.db.prepare(sql).get(...p) as T | undefined; }
  run(sql: string, ...p: SQLInputValue[]) { return Number(this.db.prepare(sql).run(...p).changes); }
  tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); this.db.exec('COMMIT'); return r; } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }

  // ---- cases
  insertCase(c: Omit<CaseRow, 'state'>) {
    const s = freshState();
    this.run(`INSERT INTO cases (id, tenant, awb, ndr_id, source, brand, reason, lang, phase, outcome, opened_at, moved_at, synced_at, baseline, phone_hash, parcel, state)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, c.id, c.tenant, c.parcel.awb, c.parcel.ndrId, c.source, c.parcel.brand, c.parcel.reason, s.lang, s.phase, outcomeOf(s),
      c.openedAt, c.openedAt, c.syncedAt, c.baseline, c.parcel.phoneHash, JSON.stringify(c.parcel), JSON.stringify(s));
  }
  getCase(id: string): CaseRow | undefined {
    const r = this.one<Record<string, string | number>>('SELECT * FROM cases WHERE id = ?', id);
    return r && {
      id: String(r.id), tenant: String(r.tenant), source: r.source as Source, parcel: JSON.parse(String(r.parcel)), state: JSON.parse(String(r.state)),
      openedAt: Number(r.opened_at), syncedAt: Number(r.synced_at), baseline: String(r.baseline),
    };
  }
  /** Appends to the log and moves the cached state in the same transaction. */
  append(id: string, e: CaseEvent): CaseState {
    return this.tx(() => {
      const row = this.one<{ state: string }>('SELECT state FROM cases WHERE id = ?', id);
      if (!row) throw new Error('no such case');
      const s = apply(JSON.parse(row.state), e);
      const { at, type, ...body } = e;
      this.run('INSERT INTO events (case_id, at, type, body) VALUES (?,?,?,?)', id, at, type, JSON.stringify(body));
      this.run('UPDATE cases SET state = ?, phase = ?, outcome = ?, lang = ?, moved_at = ? WHERE id = ?', JSON.stringify(s), s.phase, outcomeOf(s), s.lang, at, id);
      return s;
    });
  }
  events(id: string, after = 0): (CaseEvent & { seq: number })[] {
    return this.all<{ seq: number; at: number; type: string; body: string }>('SELECT seq, at, type, body FROM events WHERE case_id = ? AND seq > ? ORDER BY seq', id, after)
      .map((r) => ({ seq: r.seq, at: r.at, type: r.type, ...JSON.parse(r.body) }));
  }

  // ---- brands and opt-outs
  rules(brand: string): BrandRules {
    const r = this.one<{ rules: string }>('SELECT rules FROM brands WHERE name = ?', brand);
    return r ? { ...defaultRules, ...JSON.parse(r.rules) } : defaultRules;
  }
  saveRules(brand: string, rules: BrandRules) { this.run('INSERT INTO brands VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET rules = excluded.rules', brand, JSON.stringify(rules)); }
  optedOut(phoneHash: string) { return Boolean(this.one('SELECT 1 FROM opt_outs WHERE phone_hash = ?', phoneHash)); }
  optOut(phoneHash: string, at: number) { this.run('INSERT OR IGNORE INTO opt_outs VALUES (?, ?)', phoneHash, at); }
}
