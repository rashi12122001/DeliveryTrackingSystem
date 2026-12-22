import type { Reason, Slot, TmsNdr, TmsShipment } from '../src/core/types.ts';
import { checkDate } from '../src/core/calendar.ts';
import { Store } from '../src/store.ts';
import { Service } from '../src/service.ts';
import { Limiter } from '../src/tms/limiter.ts';
import type { Config } from '../src/config.ts';
import type { Interpreter } from '../src/llm.ts';

/** `lost`: the write is applied and the response is dropped. `cut`: applied, body truncated. `500`: not applied. */
export type Fault = 'lost' | 'cut' | '500' | '429';

/** The sandbox's behaviour as observed on 23 Dec 2026, in memory, with faults on demand. */
export class FakeTms {
  ndrs = new Map<string, TmsNdr>(); ships = new Map<string, TmsShipment & { timeline: { at: string; event: string; detail: string }[] }>();
  /** Writes that changed something, in order. This is what a courier would see. */
  applied: { awb: string; action: string; body: Record<string, unknown> }[] = [];
  requests: { method: string; path: string; key: string | null }[] = [];
  faults: Fault[] = []; readFaults: Fault[] = []; notServed = new Set<string>(); down = false;
  now: () => number;
  #replies = new Map<string, { status: number; body: unknown }>(); #n = 0;
  constructor(now: () => number) { this.now = now; }

  add(o: { reason?: Reason; lang?: string | null; name?: string; phone?: string; remark?: string; brand?: string; address?: TmsNdr['address']; attemptedAt?: number } = {}): string {
    const i = ++this.#n, awb = `DLVT${String(i).padStart(6, '0')}`, address = o.address ?? { line1: '108, Civil Lines', city: 'Mumbai', pincode: '400013' };
    this.ndrs.set(awb, {
      ndr_id: `NDRT${i}`, awb, brand: o.brand ?? 'Plum', reason_code: o.reason ?? 'CUSTOMER_NOT_REACHABLE', courier_remark: o.remark ?? 'Phone switched off, no answer at door', attempt_no: 1, attempted_at: new Date(o.attemptedAt ?? this.now()).toISOString(),
      payment_mode: 'COD', cod_amount: 749, customer: { name: o.name ?? 'Kavya Sharma', phone: o.phone ?? `91000${String(i).padStart(5, '0')}`, preferred_language: o.lang === undefined ? 'en' : o.lang }, address, items: [{ sku: 'S1', name: 'Kurta', qty: 1 }],
    });
    this.ships.set(awb, { awb, status: 'NDR', payment_mode: 'COD', payment_link: null, address: { ...address }, next_attempt: null, opted_out: false, timeline: [{ at: '', event: 'DELIVERY_FAILED', detail: '' }] });
    return awb;
  }
  writes(awb: string, action?: string) { return this.applied.filter((a) => a.awb === awb && (!action || a.action === action)); }

  fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input)), method = init?.method ?? 'GET', key = new Headers(init?.headers).get('idempotency-key');
    this.requests.push({ method, path: url.pathname, key });
    if (this.down) throw new TypeError('fetch failed');
    const fault = (method === 'POST' ? this.faults : this.readFaults).shift();
    if (fault === '500') return Response.json({ error: { code: 'INTERNAL' } }, { status: 500 });
    if (fault === '429') return Response.json({ error: { code: 'RATE_LIMITED' } }, { status: 429, headers: { 'retry-after': '0.05' } });
    const r = this.#handle(method, url, init?.body ? JSON.parse(String(init.body)) : {}, key);
    if (fault === 'lost') throw new TypeError('socket hang up');
    if (fault === 'cut') return new Response(JSON.stringify(r.body).slice(0, 20), { status: r.status });
    return Response.json(r.body, { status: r.status });
  }) as typeof fetch;

  #handle(method: string, url: URL, body: Record<string, unknown>, key: string | null): { status: number; body: unknown } {
    const no = (status: number, code: string) => ({ status, body: { error: { code } } });
    if (method === 'GET' && url.pathname === '/v1/ndr') {
      const awb = url.searchParams.get('awb'), page = Number(url.searchParams.get('page') ?? 1), per = Number(url.searchParams.get('per_page') ?? 50);
      const all = [...this.ndrs.values()].filter((n) => (awb ? n.awb === awb : !['REATTEMPT_SCHEDULED', 'RTO_CONFIRMED'].includes(this.ships.get(n.awb)!.status)));
      return { status: 200, body: { data: all.slice((page - 1) * per, page * per), page, per_page: per, total: all.length, next_page: page * per < all.length ? page + 1 : null } };
    }
    const pin = /^\/v1\/pincodes\/(\d+)$/.exec(url.pathname)?.[1];
    if (pin) return { status: 200, body: { pincode: pin, valid: pin.length === 6, serviceable: pin.length === 6 && !this.notServed.has(pin) } };
    const [, awb, action] = /^\/v1\/shipments\/([^/]+)(?:\/(.+))?$/.exec(url.pathname) ?? [];
    const s = this.ships.get(awb ?? '');
    if (!s) return no(404, 'NOT_FOUND');
    if (method === 'GET') return { status: 200, body: structuredClone(s) };
    if (key && this.#replies.has(awb + key)) return this.#replies.get(awb + key)!; // even if the payload differs, like the real one
    if (action === 'reattempt') {
      if (checkDate(String(body.date), this.now()) && checkDate(String(body.date), this.now()) !== 'slot_over') return no(422, 'BAD_DATE');
      s.status = 'REATTEMPT_SCHEDULED'; s.next_attempt = { date: String(body.date), slot: body.slot as Slot };
    } else if (action === 'address') {
      if (this.notServed.has(String(body.pincode))) return no(422, 'NOT_SERVICEABLE');
      s.address = { line1: String(body.line1), landmark: String(body.landmark ?? ''), city: String(body.city), pincode: String(body.pincode) };
    } else if (action === 'payment-mode') { s.payment_mode = 'PREPAID_PENDING'; s.payment_link = `https://pay.dellivery.example/${awb}`; }
    else if (action === 'rto') s.status = 'RTO_CONFIRMED';
    else if (action === 'opt-out') s.opted_out = true;
    this.applied.push({ awb: awb!, action: action!, body });
    const { timeline: _t, ...reply } = structuredClone(s), out = { status: 200, body: reply };
    if (key) this.#replies.set(awb + key, out);
    return out;
  }
}

/** Wednesday 23 Dec 2026, 10:00 IST. Sunday is four days away, so "day after tomorrow" is always bookable. */
export const WEDNESDAY = Date.parse('2026-12-23T04:30:00Z');

export function rig(o: { at?: number; config?: Partial<Config>; interpreter?: Pick<Interpreter, 'read'>; store?: Store } = {}) {
  process.env.LOG = 'off';
  const clock = { t: o.at ?? WEDNESDAY, started: Date.now() };
  // Test time moves with real time, so deadlines and waits behave, but starts where the test says.
  const now = () => clock.t + (Date.now() - clock.started);
  const tms = new FakeTms(now), store = o.store ?? new Store(':memory:');
  const config: Config = {
    port: 0, dbPath: ':memory:', production: false, secret: 'test-secret-test-secret-test', opsPassword: 'desk-password', evalHooks: true, demo: true, feed: false, tmsUrl: 'http://tms', tmsKey: '', publicUrl: '', pollSeconds: 60,
    llmModel: 'claude-opus-5-6', llmEnabled: false, usdInr: 90, messageInr: 0.15, rtoInr: 175, turnBudgetMs: 3_000, ...o.config,
  };
  const make = () => new Service({ store, config, now, interpreter: o.interpreter as Interpreter | undefined, tms: { fetch: tms.fetch, limiter: new Limiter(1e6, 60_000, now), backoffMs: 1, timeoutMs: 300 } });
  const svc = make();
  return {
    svc, tms, store, config, now, restart: make, forward: (minutes: number) => { clock.t += minutes * 60_000; },
    /** Opens a conversation and sends each message in turn. Returns everything the agent said after the greeting. */
    async talk(awb: string, ...msgs: string[]) {
      const { id, messages } = await svc.openForKey(awb, 'tms_key', 'eval'), said: string[][] = [];
      for (const m of msgs) said.push((await svc.hear(id, m)).map((x) => x.text));
      return { id, greeting: messages[0]?.text ?? '', said, last: said.at(-1)?.join('\n') ?? '', state: svc.need(id).state, ship: tms.ships.get(awb)! };
    },
  };
}
