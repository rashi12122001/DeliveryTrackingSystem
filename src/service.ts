import { createHmac, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { Config } from './config.ts';
import type { Parcel, TmsNdr } from './core/types.ts';
import type { Body, CaseEvent, CaseState } from './core/state.ts';
import { Store, type CaseRow, type Source, type WriteRow } from './store.ts';
import { fingerprint, Ledger } from './tms/ledger.ts';
import { TmsClient, Unavailable, type TmsOptions } from './tms/client.ts';
import { Limiter } from './tms/limiter.ts';
import { doneLine, hear, open, type AgentPorts } from './core/agent.ts';
import { openingLang } from './core/brands.ts';
import { isQuiet, openDates } from './core/calendar.ts';
import { callScript, chipsFor, say } from './core/phrases.ts';
import { hashPhone, log, maskPhone, seal, unseal } from './core/safety.ts';
import type { Interpreter } from './llm.ts';

export class Problem extends Error { readonly status: number; constructor(status: number, message: string) { super(message); this.status = status; } }

const MIN = 60_000;
const CALL_RINGS_MS = 45_000;
const id = () => randomBytes(16).toString('base64url');

export interface ServiceDeps { store: Store; config: Config; interpreter?: Interpreter; now?: () => number; tms?: TmsOptions }

/** Owns every conversation. All work on one case runs one at a time, so two quick messages cannot book twice. */
export class Service {
  readonly store: Store; readonly config: Config; readonly ledger: Ledger; readonly bus = new EventEmitter().setMaxListeners(0);
  readonly now: () => number;
  readonly #interpreter: Interpreter | undefined; readonly #tmsOptions: TmsOptions;
  readonly #clients = new Map<string, TmsClient>(); readonly #locks = new Map<string, Promise<unknown>>();
  readonly #pins = new Map<string, { ok: boolean; at: number }>();

  constructor(d: ServiceDeps) {
    this.store = d.store; this.config = d.config; this.now = d.now ?? Date.now; this.#interpreter = d.interpreter; this.#tmsOptions = d.tms ?? {};
    this.ledger = new Ledger(d.store, this.now);
  }

  // ---- tenants: one TMS key, one rate limit
  tenantFor(apiKey: string): string {
    const tenant = createHmac('sha256', `tenant:${this.config.secret}`).update(apiKey).digest('hex').slice(0, 24);
    if (!this.store.one('SELECT 1 FROM tenants WHERE id = ?', tenant)) this.store.run('INSERT OR IGNORE INTO tenants VALUES (?, ?)', tenant, seal(apiKey, this.config.secret));
    return tenant;
  }
  tms(tenant: string): TmsClient {
    let c = this.#clients.get(tenant);
    if (!c) {
      const row = this.store.one<{ sealed_key: string }>('SELECT sealed_key FROM tenants WHERE id = ?', tenant);
      if (!row) throw new Problem(500, 'unknown tenant');
      c = new TmsClient(this.config.tmsUrl, unseal(row.sealed_key, this.config.secret), { limiter: new Limiter(), now: this.now, ...this.#tmsOptions });
      this.#clients.set(tenant, c);
    }
    return c;
  }

  async lock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const before = this.#locks.get(key) ?? Promise.resolve();
    const mine = before.then(fn, fn);
    const tail = mine.catch(() => undefined);
    this.#locks.set(key, tail);
    try { return await mine; } finally { if (this.#locks.get(key) === tail) this.#locks.delete(key); }
  }

  record(caseId: string, body: Body): CaseState {
    const e: CaseEvent = { ...body, at: this.now() };
    const s = this.store.append(caseId, e);
    this.bus.emit('case', caseId); this.bus.emit(`case:${caseId}`);
    return s;
  }
  need(caseId: string): CaseRow {
    const c = this.store.getCase(caseId);
    if (!c) throw new Problem(404, 'No such conversation');
    return c;
  }

  #parcel(n: TmsNdr): Parcel {
    return {
      ndrId: n.ndr_id, awb: n.awb, brand: n.brand, reason: n.reason_code, remark: n.courier_remark ?? '', attemptNo: n.attempt_no, attemptedAt: n.attempted_at,
      codAmount: n.cod_amount, item: n.items?.[0]?.name ?? 'order', name: n.customer.name, phoneMasked: maskPhone(n.customer.phone), phoneHash: hashPhone(n.customer.phone, this.config.secret),
      preferredLang: n.customer.preferred_language, address: { line1: n.address.line1, landmark: n.address.landmark ?? null, city: n.address.city, pincode: n.address.pincode },
    };
  }

  #ports(caseId: string, deadline: number): AgentPorts {
    const c = this.need(caseId), tms = this.tms(c.tenant), record = (e: Body) => void this.record(caseId, e);
    return {
      now: this.now, record, state: () => this.need(caseId).state,
      checkPincode: async (pin) => {
        const known = this.#pins.get(pin);
        if (known && this.now() - known.at < 6 * 60 * MIN) return known.ok ? 'ok' : 'not_served';
        try {
          const r = await tms.pincode(pin, { deadline });
          this.#pins.set(pin, { ok: r.serviceable, at: this.now() });
          return r.serviceable ? 'ok' : 'not_served';
        } catch (e) { if (e instanceof Unavailable) return 'unknown'; throw e; } // the TMS checks again on write
      },
      write: async (action, payload, summary) => {
        if (action === 'opt-out' && c.source === 'feed') this.#silence(c);
        return this.ledger.write(this.need(caseId), tms, action, payload, summary, deadline, record);
      },
      suggest: async (raw, ask) => {
        if (!this.#interpreter) return null;
        const { reading, use } = await this.#interpreter.read(raw, ask, c.parcel, this.now());
        if (use) this.store.run('INSERT INTO model_calls VALUES (?,?,?,?,?,?)', this.now(), caseId, use.tokensIn, use.tokensOut, use.inr, reading ? 1 : 0);
        return reading;
      },
    };
  }

  /** STOP covers the person, not one parcel: every other open conversation with that number ends too. */
  #silence(c: CaseRow) {
    this.store.optOut(c.parcel.phoneHash, this.now());
    for (const o of this.store.all<{ id: string }>(`SELECT id FROM cases WHERE phone_hash = ? AND source = 'feed' AND active = 1 AND phase != 'opted_out' AND id != ?`, c.parcel.phoneHash, c.id)) {
      this.record(o.id, { type: 'opted_out' });
    }
  }

  // ---- starting
  /** Opens one conversation per NDR. Seeing the same NDR again, from the feed or the webhook, does nothing. */
  openFromFeed(n: TmsNdr, tenant: string): string | null {
    if (this.store.one('SELECT 1 FROM cases WHERE tenant = ? AND ndr_id = ?', tenant, n.ndr_id)) return null;
    return this.#open(n, tenant, 'feed', { status: 'NDR', next_attempt: null }, false);
  }
  async openForKey(awb: string, apiKey: string, source: Source): Promise<{ id: string; messages: { text: string }[] }> {
    const tenant = this.tenantFor(apiKey), tms = this.tms(tenant), deadline = this.now() + this.config.turnBudgetMs;
    return this.lock(`${tenant}:${awb}`, async () => {
      const [ndr, ship] = await Promise.all([tms.ndrFor(awb, { deadline }), tms.shipment(awb, { deadline })]);
      if (!ndr) throw new Problem(404, 'The TMS has no NDR for this AWB');
      const live = this.store.one<{ id: string }>('SELECT id FROM cases WHERE tenant = ? AND awb = ? AND active = 1', tenant, awb);
      // Asking twice before the customer has said anything returns the same conversation.
      if (live && !this.need(live.id).state.replied) return { id: live.id, messages: this.#spoken(live.id, 0) };
      if (live) this.store.run('UPDATE cases SET active = 0 WHERE id = ?', live.id);
      const caseId = this.#open(ndr, tenant, source, ship, ship.opted_out);
      return { id: caseId, messages: this.#spoken(caseId, 0) };
    });
  }
  openDemo(n: TmsNdr, tenant: string) {
    const known = this.store.one<{ id: string }>('SELECT id FROM cases WHERE tenant = ? AND ndr_id = ?', tenant, n.ndr_id);
    return known?.id ?? this.#open(n, tenant, 'demo', { status: 'NDR', next_attempt: null }, false);
  }
  #open(n: TmsNdr, tenant: string, source: Source, ship: Parameters<typeof fingerprint>[0], optedOut: boolean): string {
    const p = this.#parcel(n), rules = this.store.rules(p.brand), caseId = id();
    this.store.insertCase({ id: caseId, tenant, source, parcel: p, openedAt: this.now(), syncedAt: this.now(), baseline: fingerprint(ship) });
    // The sandbox gives every test shipment the same phone number, so the person-wide block applies to the real feed only.
    if (optedOut || (source === 'feed' && this.store.optedOut(p.phoneHash))) this.record(caseId, { type: 'opted_out' });
    else open(p, rules, openingLang(p.preferredLang, p.address.city, rules.languages), source, this.#ports(caseId, this.now()));
    return caseId;
  }
  #spoken(caseId: string, after: number) { return this.store.events(caseId, after).flatMap((e) => (e.type === 'said' ? [{ text: e.text }] : [])); }

  // ---- talking
  /** Handles one customer message to the end, TMS writes included, and returns what was said back. */
  async hear(caseId: string, text: string, opts: { via?: 'chat' | 'call'; messageId?: string } = {}): Promise<{ text: string }[]> {
    const raw = text.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, 2_000);
    if (!raw) throw new Problem(400, 'The message is empty');
    return this.lock(caseId, async () => {
      const c = this.need(caseId);
      if (opts.messageId && !this.store.run('INSERT OR IGNORE INTO seen VALUES (?, ?)', caseId, opts.messageId.slice(0, 80))) return [];
      const from = this.store.one<{ n: number }>('SELECT COALESCE(MAX(seq), 0) n FROM events WHERE case_id = ?', caseId)!.n;
      try {
        await hear(c.parcel, this.store.rules(c.parcel.brand), raw, opts.via ?? 'chat', this.#ports(caseId, this.now() + this.config.turnBudgetMs));
      } catch (e) {
        log('error', 'turn_failed', { error: e instanceof Error ? `${e.name}: ${e.message}` : 'unknown' });
        const s = this.need(caseId).state;
        if (s.phase !== 'opted_out' && s.phase !== 'human') {
          this.record(caseId, { type: 'said', by: 'agent', text: say.human(s.lang) });
          this.record(caseId, { type: 'needs_human', why: 'Something went wrong while handling this message' });
        }
      }
      return this.#spoken(caseId, from);
    });
  }

  // ---- the desk
  takeover(caseId: string, who: string) {
    return this.lock(caseId, async () => {
      if (this.need(caseId).state.phase === 'opted_out') throw new Problem(409, 'This customer has opted out');
      this.record(caseId, { type: 'takeover', who });
    });
  }
  release(caseId: string, who: string) {
    return this.lock(caseId, async () => {
      if (this.need(caseId).state.phase !== 'human') throw new Problem(409, 'Nobody has taken this conversation over');
      this.record(caseId, { type: 'released', who });
    });
  }
  opsSay(caseId: string, text: string) {
    return this.lock(caseId, async () => {
      const s = this.need(caseId).state;
      if (s.phase === 'opted_out') throw new Problem(409, 'This customer has opted out and cannot be messaged');
      if (s.phase !== 'human') throw new Problem(409, 'Take over the conversation first');
      if (!text.trim()) throw new Problem(400, 'The message is empty');
      this.record(caseId, { type: 'said', by: 'ops', text: text.trim().slice(0, 2_000) });
    });
  }

  // ---- voice: an in-browser call with keypad answers
  ring(caseId: string) {
    return this.lock(caseId, async () => {
      const s = this.need(caseId).state;
      if (s.phase === 'opted_out') throw new Problem(409, 'This customer has opted out and cannot be called');
      if (s.phase === 'human' || s.done.rto || s.done.reattempt) throw new Problem(409, 'There is nothing left to ask this customer');
      if (this.ringing(caseId)) throw new Problem(409, 'The phone is already ringing');
      this.record(caseId, { type: 'call_placed' });
    });
  }
  ringing(caseId: string): boolean {
    const last = this.store.events(caseId).filter((e) => e.type.startsWith('call_')).at(-1);
    return last?.type === 'call_placed' && this.now() - last.at < CALL_RINGS_MS;
  }
  decline(caseId: string) {
    return this.lock(caseId, async () => { if (this.ringing(caseId)) this.record(caseId, { type: 'call_missed', why: 'declined' }); });
  }
  /** Closes calls nobody picked up, so the desk sees "timed out" and not a call that seems to ring forever. */
  async #missedCalls() {
    const now = this.now();
    const rows = this.store.all<{ id: string }>(`SELECT DISTINCT e.case_id id FROM events e WHERE e.type = 'call_placed' AND e.at BETWEEN ? AND ?
      AND NOT EXISTS (SELECT 1 FROM events l WHERE l.case_id = e.case_id AND l.seq > e.seq AND l.type LIKE 'call_%')`, now - 24 * 60 * MIN, now - CALL_RINGS_MS);
    for (const { id: caseId } of rows) await this.lock(caseId, async () => {
      const last = this.store.events(caseId).filter((e) => e.type.startsWith('call_')).at(-1);
      if (last?.type === 'call_placed' && this.now() - last.at >= CALL_RINGS_MS) this.record(caseId, { type: 'call_missed', why: 'no_answer' });
    });
  }
  answer(caseId: string) {
    return this.lock(caseId, async () => {
      if (!this.ringing(caseId)) throw new Problem(409, 'The call has ended');
      this.record(caseId, { type: 'call_answered' });
      return this.script(caseId);
    });
  }
  script(caseId: string) { const c = this.need(caseId); return callScript(c.parcel, c.state.lang, c.state, openDates(this.now()), this.now()); }

  // ---- the clock: reminders, calls, handoffs and unfinished writes
  async tick(): Promise<void> {
    await this.#missedCalls();
    await this.#followUps();
    const byTenant = Object.values(Object.groupBy(this.ledger.due(), (w) => w.tenant)) as WriteRow[][];
    await Promise.all(byTenant.map(async (rows) => { for (const w of rows) await this.#finish(w); }));
  }
  async #followUps() {
    const now = this.now();
    const rows = this.store.all<{ id: string }>(`SELECT id FROM cases WHERE active = 1 AND phase IN ('talking', 'confirming') AND moved_at <= ? ORDER BY moved_at LIMIT 5000`, now - MIN);
    for (const { id: caseId } of rows) {
      await this.lock(caseId, async () => {
        const c = this.need(caseId), s = c.state, rules = this.store.rules(c.parcel.brand);
        const quietFor = now - Math.max(s.lastIn ?? 0, s.lastOut ?? 0, c.openedAt);
        if (s.phase !== 'talking' && s.phase !== 'confirming') return;
        if (s.waiting.length || s.done.reattempt || s.done.rto) return;
        if (!s.reminded) {
          if (quietFor < rules.remindAfterMin * MIN || isQuiet(now)) return;
          const text = s.phase === 'confirming' ? say.propose(s.lang, s.draft, now, s.contact, (s.done.address ?? c.parcel.address).city) : say.reminder(s.lang, c.parcel);
          return void this.record(caseId, { type: 'said', by: 'agent', kind: 'reminder', text, chips: s.phase === 'confirming' ? chipsFor.confirm(s.lang) : chipsFor.days(s.lang, openDates(now), now) });
        }
        if (quietFor < rules.handoffAfterMin * MIN) return;
        if (rules.callIfSilent && !s.called && !isQuiet(now)) return void this.record(caseId, { type: 'call_placed' });
        if (s.called) { const last = this.store.events(caseId).filter((e) => e.type.startsWith('call_')).at(-1)!; if (now - last.at < CALL_RINGS_MS) return; if (last.type === 'call_placed') this.record(caseId, { type: 'call_missed', why: 'no_answer' }); }
        // A fix is saved but no day was chosen: that is still a rescue, so it stays out of the desk's queue.
        if (s.done.address || s.done.prepaid) return void this.record(caseId, { type: 'closed', why: 'Fix saved; customer did not pick a day' });
        this.record(caseId, { type: 'needs_human', why: s.replied ? 'Customer stopped replying after one reminder' : 'No reply after one reminder' });
      });
    }
  }
  async #finish(w: WriteRow) {
    await this.lock(w.case_id, async () => {
      const row = this.store.one<WriteRow>(`SELECT * FROM writes WHERE key = ? AND status = 'waiting'`, w.key);
      if (!row) return;
      const c = this.need(w.case_id), tms = this.tms(w.tenant);
      const res = await this.ledger.send(row, tms, this.now() + 60_000, (e) => void this.record(w.case_id, e), 'background');
      const s = this.need(w.case_id).state;
      if (s.phase === 'opted_out' || res.status === 'waiting') return;
      if (res.status === 'done' && s.phase !== 'human') {
        const text = doneLine(w.action, Object.fromEntries(JSON.parse(row.payload)), res.shipment, { state: () => s, now: this.now });
        if (text) this.record(w.case_id, { type: 'said', by: 'agent', text });
      } else if (res.status === 'rejected') this.record(w.case_id, { type: 'needs_human', why: `The TMS refused a confirmed change (${res.code})` });
      log('info', 'write_finished_later', { action: w.action, status: res.status, brand: c.parcel.brand });
    });
  }
}
