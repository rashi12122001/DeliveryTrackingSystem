import type { Service } from './service.ts';

const median = (xs: number[]) => { if (!xs.length) return null; const s = xs.sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const share = (a: number, b: number) => (b ? a / b : null);

/**
 * The numbers Ritu asked for. "Rescued" means a fix was confirmed by the customer and is in the TMS.
 * It does not mean delivered: the TMS sandbox never reports that, so the console says so too.
 */
export function metrics(svc: Service, source: 'feed' | 'demo' | 'eval' | 'all') {
  const { store, config } = svc, all = source === 'all' ? 1 : 0;
  const rows = store.all<{ id: string; reason: string; lang: string; outcome: string; opened_at: number; state: string; parcel: string }>('SELECT id, reason, lang, outcome, opened_at, state, parcel FROM cases WHERE (? OR source = ?)', all, source);
  const count = (o: string) => rows.filter((r) => r.outcome === o).length;
  const states = rows.map((r) => JSON.parse(r.state));
  const contacted = states.filter((s) => s.lastOut).length, rescued = states.filter((s) => (s.done.reattempt || s.done.address || s.done.prepaid) && !s.done.rto).length;
  const returning = states.filter((s) => s.done.rto).length, resolved = rescued + returning;
  const times = rows.flatMap((r, i) => (states[i].resolvedAt ? [(states[i].resolvedAt - r.opened_at) / 60_000] : []));
  const inTime = rows.filter((r, i) => states[i].lastOut && r.opened_at - Date.parse(JSON.parse(r.parcel).attemptedAt) <= 30 * 60_000).length;
  const sent = store.one<{ n: number }>(`SELECT COUNT(*) n FROM events e JOIN cases c ON c.id = e.case_id WHERE e.type = 'said' AND (? OR c.source = ?)`, all, source)!.n;
  const model = store.one<{ n: number; inr: number }>('SELECT COUNT(*) n, COALESCE(SUM(m.inr), 0) inr FROM model_calls m JOIN cases c ON c.id = m.case_id WHERE (? OR c.source = ?)', all, source)!;
  const cost = sent * config.messageInr + model.inr;
  const split = (key: 'reason' | 'lang') => Object.entries(Object.groupBy(rows.map((r, i) => ({ k: r[key], s: states[i] })), (r) => r.k)).map(([name, g]) => ({
    name, contacted: g!.length, replied: g!.filter((x) => x.s.replied).length, rescued: g!.filter((x) => (x.s.done.reattempt || x.s.done.address || x.s.done.prepaid) && !x.s.done.rto).length, returning: g!.filter((x) => x.s.done.rto).length,
  })).sort((a, b) => b.contacted - a.contacted);
  return {
    contacted, replied: states.filter((s) => s.replied).length, resolved, rescued, returning, needsHuman: count('needs_human') + count('with_human'), optedOut: count('opted_out'),
    rescuedShare: share(rescued, contacted), resolvedShare: share(resolved, contacted), medianMinutes: median(times), within30Share: share(inTime, contacted),
    messages: sent, modelCalls: model.n, costInr: cost, costPerRescue: share(cost, rescued), freightAvoidedInr: rescued * config.rtoInr,
    waitingWrites: store.one<{ n: number }>(`SELECT COUNT(*) n FROM writes w JOIN cases c ON c.id = w.case_id WHERE w.status = 'waiting' AND (? OR c.source = ?)`, all, source)!.n,
    byReason: split('reason'), byLanguage: split('lang'),
  };
}
