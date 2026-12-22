import type { TmsNdr, TmsShipment, WriteAction } from '../core/types.ts';
import { Limiter, OutOfTime } from './limiter.ts';

/** The TMS answered and said no. Retrying will not help. */
export class Rejected extends Error {
  readonly status: number; readonly code: string;
  constructor(status: number, code: string) { super(`${status} ${code}`); this.name = 'Rejected'; this.status = status; this.code = code; }
}
/** No usable answer. For a write this means "unknown", not "failed". */
export class Unavailable extends Error { constructor(why: string) { super(why); this.name = 'Unavailable'; } }

export interface CallOptions { lane?: 'customer' | 'background'; deadline?: number; idempotencyKey?: string }
export interface TmsOptions { fetch?: typeof fetch; limiter?: Limiter; timeoutMs?: number; maxTries?: number; backoffMs?: number; now?: () => number }

export class TmsClient {
  readonly #url: string; readonly #key: string; readonly #o: Required<TmsOptions>;
  constructor(url: string, key: string, o: TmsOptions = {}) {
    this.#url = url; this.#key = key;
    this.#o = { fetch, limiter: new Limiter(), timeoutMs: 8_000, maxTries: 6, backoffMs: 250, now: Date.now, ...o };
  }

  async #call<T>(method: 'GET' | 'POST', path: string, body: unknown, c: CallOptions): Promise<{ data: T; tries: number }> {
    const { now, limiter, timeoutMs, maxTries, backoffMs } = this.#o;
    const deadline = c.deadline ?? now() + 120_000;
    let last = 'no attempt made';
    for (let n = 1; n <= maxTries; n++) {
      try { await limiter.take(c.lane ?? 'customer', deadline); } catch (e) { if (e instanceof OutOfTime) throw new Unavailable(`out of time after: ${last}`); throw e; }
      let wait = Math.random() * Math.min(4_000, backoffMs * 2 ** n); // full jitter
      try {
        const res = await this.#o.fetch(this.#url + path, {
          method, signal: AbortSignal.timeout(Math.max(50, Math.min(timeoutMs, deadline - now()))),
          headers: { authorization: `Bearer ${this.#key}`, ...(body !== undefined && { 'content-type': 'application/json' }), ...(c.idempotencyKey && { 'idempotency-key': c.idempotencyKey }) },
          ...(body !== undefined && { body: JSON.stringify(body) }),
        });
        const text = await res.text();
        if (res.status === 429) {
          const after = Number(res.headers.get('retry-after'));
          wait = Number.isFinite(after) && after > 0 ? after * 1000 : 5_000;
          limiter.pause(wait); last = 'rate limited';
        } else if (res.status >= 500 || res.status === 408) last = `server error ${res.status}`;
        else {
          let json: unknown;
          try { json = JSON.parse(text); } catch { json = undefined; }
          if (res.status >= 400) throw new Rejected(res.status, String((json as { error?: { code?: string } })?.error?.code ?? 'UNKNOWN'));
          // A 200 with a cut-off body is a lost response, not a success we can describe.
          if (json !== undefined && json !== null) return { data: json as T, tries: n };
          last = 'unreadable response';
        }
      } catch (e) {
        if (e instanceof Rejected) throw e;
        last = e instanceof Error ? e.name : 'network error';
      }
      if (n === maxTries || now() + wait >= deadline) break;
      await new Promise((r) => setTimeout(r, wait));
    }
    throw new Unavailable(last);
  }

  /** One page of the feed. `next_page` is null at the end. */
  async ndrPage(page: number, c: CallOptions = {}) {
    return (await this.#call<{ data: TmsNdr[]; next_page: number | null; total: number }>('GET', `/v1/ndr?status=open&page=${page}&per_page=50`, undefined, { lane: 'background', ...c })).data;
  }
  async ndrFor(awb: string, c: CallOptions = {}) {
    return (await this.#call<{ data: TmsNdr[] }>('GET', `/v1/ndr?awb=${encodeURIComponent(awb)}`, undefined, c)).data.data.find((n) => n.awb === awb);
  }
  async shipment(awb: string, c: CallOptions = {}) { return (await this.#call<TmsShipment>('GET', `/v1/shipments/${encodeURIComponent(awb)}`, undefined, c)).data; }
  async pincode(pin: string, c: CallOptions = {}) { return (await this.#call<{ valid: boolean; serviceable: boolean }>('GET', `/v1/pincodes/${encodeURIComponent(pin)}`, undefined, c)).data; }
  /** Writes cannot be sent without an idempotency key: the type makes it mandatory. */
  async write(awb: string, action: WriteAction, payload: unknown, c: CallOptions & { idempotencyKey: string }) {
    const r = await this.#call<TmsShipment>('POST', `/v1/shipments/${encodeURIComponent(awb)}/${action}`, payload, c);
    return { shipment: r.data, tries: r.tries };
  }
  async createNdr(body: { reason_code: string; language: string; customer_name: string }, c: CallOptions & { idempotencyKey: string }) { return (await this.#call<TmsNdr>('POST', '/v1/sandbox/ndr', body, c)).data; }
  async webhook(url: string) { await this.#call('POST', '/v1/webhooks', { url }, { lane: 'background' }); }

  static async newTenant(url: string, name: string): Promise<string> {
    for (let n = 1; ; n++) {
      try {
        const res = await fetch(`${url}/v1/sandbox/tenants`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }), signal: AbortSignal.timeout(10_000) });
        if (res.ok) return ((await res.json()) as { api_key: string }).api_key;
        throw new Error(`status ${res.status}`);
      } catch (e) { if (n >= 6) throw e; await new Promise((r) => setTimeout(r, 300 * 2 ** n)); }
    }
  }
}
