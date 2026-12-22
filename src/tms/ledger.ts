import { createHash } from 'node:crypto';
import type { TmsShipment, WriteAction } from '../core/types.ts';
import type { Body } from '../core/state.ts';
import type { WriteResult } from '../core/agent.ts';
import type { CaseRow, Store, WriteRow } from '../store.ts';
import { Rejected, Unavailable, type TmsClient } from './client.ts';
import { log } from '../core/safety.ts';

const PREFLIGHT_AFTER_MS = 3 * 60_000;
const RETRY_MS = [5_000, 15_000, 45_000, 120_000, 300_000, 600_000];
const canonical = (o: Record<string, unknown>) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]));

/** Does the shipment already show what this write would do? */
export function shows(s: TmsShipment, action: WriteAction, p: Record<string, unknown>): boolean {
  switch (action) {
    case 'reattempt': return s.status === 'REATTEMPT_SCHEDULED' && s.next_attempt?.date === p.date && s.next_attempt?.slot === p.slot;
    case 'address': return s.address.line1 === p.line1 && s.address.pincode === p.pincode && (s.address.landmark ?? '') === (p.landmark ?? '');
    case 'payment-mode': return s.payment_mode.startsWith('PREPAID');
    case 'rto': return s.status === 'RTO_CONFIRMED';
    case 'opt-out': return s.opted_out;
  }
}
/** The parts of a shipment that another person could have changed under us. */
export const fingerprint = (s: Pick<TmsShipment, 'status' | 'next_attempt'>) => `${s.status}|${s.next_attempt ? `${s.next_attempt.date} ${s.next_attempt.slot}` : ''}`;

/**
 * Every change to the TMS goes through here.
 *
 *  1. The intent and its key are saved before the first byte is sent, so a crash cannot forget a write.
 *  2. Every retry, now or after a restart, reuses the saved key, so the TMS applies it once.
 *  3. The key covers the payload *and* a revision number. Without the payload, the TMS would silently ignore a
 *     changed slot. Without the revision, morning -> evening -> morning would replay the first booking and do nothing.
 *  4. When every retry is lost, the shipment is read back. If it shows the change, the write is done.
 */
export class Ledger {
  readonly #store: Store; readonly #now: () => number;
  constructor(store: Store, now: () => number) { this.#store = store; this.#now = now; }

  async write(c: CaseRow, tms: TmsClient, action: WriteAction, payload: Record<string, unknown>, summary: string, deadline: number, record: (e: Body) => void): Promise<WriteResult> {
    const now = this.#now(), body = canonical(payload);
    const prior = this.#store.all<WriteRow>('SELECT * FROM writes WHERE tenant = ? AND awb = ? AND action = ? ORDER BY created_at, rowid', c.tenant, c.parcel.awb, action);
    const latest = prior.filter((w) => w.status === 'done' || w.status === 'waiting').at(-1);
    let row = latest?.payload === body ? latest : undefined;

    if (!row) {
      const revision = prior.length + 1;
      const key = 'sk-' + createHash('sha256').update([c.tenant, c.parcel.awb, action, body, revision].join('\n')).digest('hex').slice(0, 40);
      row = { key, case_id: c.id, tenant: c.tenant, awb: c.parcel.awb, action, payload: body, summary, status: 'waiting', tries: 0, next_at: now, error: null, created_at: now, done_at: null };
      this.#store.tx(() => {
        // A newer choice replaces an older one that never got through. A return also cancels a waiting visit.
        this.#store.run(`UPDATE writes SET status = 'superseded' WHERE tenant = ? AND awb = ? AND status = 'waiting' AND (action = ? OR (? = 'rto' AND action = 'reattempt'))`, c.tenant, c.parcel.awb, action, action);
        this.#store.run('INSERT INTO writes VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', key, c.id, c.tenant, c.parcel.awb, action, body, summary, 'waiting', 0, now, null, now, null);
      });
      record({ type: 'write_queued', action, key, summary });
    } else if (row.status === 'done') {
      return { status: 'done', shipment: await tms.shipment(c.parcel.awb, { deadline }).catch(() => ({ awb: c.parcel.awb, status: '', payment_mode: '', address: c.parcel.address, next_attempt: null, opted_out: false }) as TmsShipment) };
    }

    // The desk may have acted while the customer was thinking. Look before booking, unless we looked just now.
    if (action !== 'opt-out' && now - c.syncedAt > PREFLIGHT_AFTER_MS && row.tries === 0) {
      try {
        const seen = await tms.shipment(c.parcel.awb, { deadline });
        const mark = fingerprint(seen);
        if (mark !== c.baseline && !shows(seen, action, payload)) {
          this.#store.run(`UPDATE writes SET status = 'rejected', error = 'CHANGED_ELSEWHERE' WHERE key = ?`, row.key);
          record({ type: 'write_rejected', action, key: row.key, code: 'CHANGED_ELSEWHERE' });
          return { status: 'conflict', why: `The shipment was changed elsewhere (now ${seen.status}${seen.next_attempt ? `, ${seen.next_attempt.date} ${seen.next_attempt.slot}` : ''})` };
        }
      } catch (e) {
        if (!(e instanceof Unavailable)) throw e; // cannot look: the write below will wait for the TMS too
      }
    }
    return this.send(row, tms, deadline, record);
  }

  /** Sends or re-sends one saved write. Also called by the background worker. */
  async send(row: WriteRow, tms: TmsClient, deadline: number, record: (e: Body) => void, lane: 'customer' | 'background' = 'customer'): Promise<WriteResult> {
    const payload = Object.fromEntries(JSON.parse(row.payload)) as Record<string, unknown>;
    const done = (shipment: TmsShipment, tries: number, proof: 'response' | 'read_back'): WriteResult => {
      const total = row.tries + tries;
      this.#store.run(`UPDATE writes SET status = 'done', tries = ?, error = NULL, done_at = ? WHERE key = ?`, total, this.#now(), row.key);
      this.#store.run('UPDATE cases SET baseline = ?, synced_at = ? WHERE id = ?', fingerprint(shipment), this.#now(), row.case_id);
      record({ type: 'write_done', action: row.action, key: row.key, attempts: total, proof, payload });
      return { status: 'done', shipment };
    };
    this.#store.run('UPDATE writes SET tries = tries + 1 WHERE key = ?', row.key);
    try {
      const { shipment, tries } = await tms.write(row.awb, row.action, payload, { idempotencyKey: row.key, deadline, lane });
      if (shows(shipment, row.action, payload)) return done(shipment, tries, 'response');
      // The TMS said OK but shows something else. Trust the shipment, not the status code.
      const again = await tms.shipment(row.awb, { deadline, lane });
      if (shows(again, row.action, payload)) return done(again, tries, 'read_back');
      this.#store.run(`UPDATE writes SET status = 'rejected', error = 'NOT_APPLIED' WHERE key = ?`, row.key);
      record({ type: 'write_rejected', action: row.action, key: row.key, code: 'NOT_APPLIED' });
      return { status: 'rejected', code: 'NOT_APPLIED' };
    } catch (e) {
      if (e instanceof Rejected && e.status !== 401 && e.status !== 403) {
        this.#store.run(`UPDATE writes SET status = 'rejected', error = ? WHERE key = ?`, e.code, row.key);
        record({ type: 'write_rejected', action: row.action, key: row.key, code: e.code });
        return { status: 'rejected', code: e.code };
      }
      if (!(e instanceof Unavailable) && !(e instanceof Rejected)) throw e;
      if (e instanceof Unavailable && deadline - this.#now() > 500) {
        const seen = await tms.shipment(row.awb, { deadline, lane }).catch(() => undefined);
        if (seen && shows(seen, row.action, payload)) return done(seen, 1, 'read_back');
      }
      const wait = RETRY_MS[Math.min(row.tries, RETRY_MS.length - 1)]!;
      this.#store.run('UPDATE writes SET next_at = ?, error = ? WHERE key = ?', this.#now() + wait, e.message, row.key);
      if (row.tries === 0) record({ type: 'write_waiting', action: row.action, key: row.key, error: e.message });
      log('warn', 'write_waiting', { action: row.action, error: e.message, tries: row.tries + 1 });
      return { status: 'waiting' };
    }
  }

  due(limit = 20) {
    return this.#store.all<WriteRow>(`SELECT * FROM writes w WHERE status = 'waiting' AND next_at <= ? AND NOT EXISTS (
      SELECT 1 FROM writes o WHERE o.case_id = w.case_id AND o.status = 'waiting' AND o.rowid < w.rowid) ORDER BY next_at LIMIT ?`, this.#now(), limit);
  }
}
