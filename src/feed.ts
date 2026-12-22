import type { Service } from './service.ts';
import { log } from './core/safety.ts';

/**
 * Reads every open NDR, page by page. The webhook only makes things faster: it drops events, so this is the source of truth.
 * Cases close while we read, which shifts later rows forward a page. Whatever that skips is caught by the next sweep.
 */
export async function sweep(svc: Service, tenant: string): Promise<{ seen: number; opened: number }> {
  const tms = svc.tms(tenant);
  let seen = 0, opened = 0;
  for (let page: number | null = 1, guard = 0; page !== null && guard < 1_000; guard++) {
    const p = await tms.ndrPage(page);
    for (const n of p.data) {
      seen++;
      try { if (svc.openFromFeed(n, tenant)) opened++; } catch (e) { log('error', 'bad_feed_row', { error: e instanceof Error ? e.message : 'unknown' }); }
    }
    page = p.next_page;
  }
  return { seen, opened };
}

/** A webhook body is a hint, not a fact: only the AWB is used, and the NDR itself is read back from the TMS. */
export async function fromWebhook(svc: Service, tenant: string, body: unknown): Promise<boolean> {
  const b = body as { awb?: unknown; data?: { awb?: unknown }; ndr?: { awb?: unknown } } | null;
  const awb = b?.awb ?? b?.data?.awb ?? b?.ndr?.awb;
  if (typeof awb !== 'string' || !/^[A-Za-z0-9-]{4,40}$/.test(awb)) return false;
  const ndr = await svc.tms(tenant).ndrFor(awb, { lane: 'background' });
  return Boolean(ndr && ndr.status !== 'closed' && svc.openFromFeed(ndr, tenant));
}
