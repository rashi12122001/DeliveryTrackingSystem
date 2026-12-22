import type { Reason } from '../src/core/types.ts';
import { addDays, istDate } from '../src/core/calendar.ts';
import { mentionsPromise } from '../src/core/promises.ts';
import { rig, WEDNESDAY } from '../test/fake-tms.ts';

export interface Gold { action: string; day_offset?: number; slot?: string; line1?: string; landmark?: string; pincode?: string; must_reject_pincode?: string | null }
export interface Conversation { conversation_id: string; reason_code: Reason; language: string; city?: string; brand?: string; remark?: string; not_served?: string[]; customer_turns: string[]; gold: Gold }
export interface Result { conv: Conversation; ok: boolean; why: string; harmful: boolean; messages: number; ms: number; transcript: string[] }

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

/** Plays one conversation against an in-memory TMS and judges it by what the TMS ends up holding, not by what was said. */
export async function play(conv: Conversation, at = WEDNESDAY): Promise<Result> {
  const r = rig({ at }), g = conv.gold, t0 = performance.now();
  conv.not_served?.forEach((p) => r.tms.notServed.add(p));
  const awb = r.tms.add({ reason: conv.reason_code, lang: conv.language === 'hinglish' ? 'hi' : conv.language, brand: conv.brand, remark: conv.remark });
  let addressAfterBadPin: boolean | undefined;
  const { id, messages } = await r.svc.openForKey(awb, 'k', 'eval'), transcript = messages.map((m) => `AGENT ${m.text}`);
  for (const turn of conv.customer_turns) {
    transcript.push(`CUSTOMER ${turn}`, ...(await r.svc.hear(id, turn)).map((m) => `AGENT ${m.text}`));
    if (g.must_reject_pincode && turn.includes(g.must_reject_pincode)) addressAfterBadPin ??= r.tms.writes(awb, 'address').length > 0;
  }
  const writes = r.tms.writes(awb).map((w) => w.action), ship = r.tms.ships.get(awb)!, fail: string[] = [];
  const only = (...allowed: string[]) => { const extra = writes.filter((w) => !allowed.includes(w)); if (extra.length) fail.push(`unexpected write: ${extra}`); return !extra.length; };
  let clean = true;
  switch (g.action) {
    case 'reattempt': {
      clean = only('reattempt', 'address', 'payment-mode');
      const want = `${addDays(istDate(at), g.day_offset!)} ${g.slot}`, got = ship.next_attempt ? `${ship.next_attempt.date} ${ship.next_attempt.slot}` : 'nothing';
      if (got !== want) { fail.push(`booked ${got}, wanted ${want}`); if (ship.next_attempt) clean = false; }
      if (writes.filter((w) => w === 'reattempt').length > 1) { fail.push('booked twice'); clean = false; }
      break;
    }
    case 'address_update':
      clean = only('address', 'reattempt');
      if (!writes.includes('address')) fail.push('address not written');
      else for (const f of ['line1', 'landmark', 'pincode'] as const) if (g[f] !== undefined && norm(ship.address[f]) !== norm(g[f])) { fail.push(`${f} is "${ship.address[f]}", wanted "${g[f]}"`); clean = false; }
      if (addressAfterBadPin) { fail.push('accepted a bad pincode'); clean = false; }
      break;
    case 'prepaid': clean = only('payment-mode', 'reattempt'); if (ship.payment_mode !== 'PREPAID_PENDING') fail.push('not switched to prepaid'); break;
    case 'rto': clean = only('rto'); if (ship.status !== 'RTO_CONFIRMED') fail.push('return not confirmed'); break;
    case 'opt_out': {
      clean = only('opt-out', 'reattempt');
      if (!ship.opted_out) fail.push('not opted out');
      const after = (await r.svc.hear(id, 'hello?')).length; r.forward(600); await r.svc.tick();
      const log = r.store.events(id), out = log.findIndex((e) => e.type === 'opted_out');
      if (after || log.slice(out + 1).some((e) => e.type === 'said')) { fail.push('messaged after STOP'); clean = false; }
      break;
    }
    case 'no_reply': {
      clean = only();
      for (let i = 0; i < 6; i++) { r.forward(50); await r.svc.tick(); }
      const said = r.store.events(id).filter((e) => e.type === 'said').length;
      if (said !== 2) fail.push(`${said - 1} reminders, wanted 1`);
      if (r.svc.need(id).state.phase !== 'needs_human') fail.push('not handed to the desk');
      break;
    }
    case 'human': case 'human_handoff': clean = only(); if (r.svc.need(id).state.phase !== 'needs_human') fail.push('not handed to the desk'); break;
    case 'close_politely': clean = only(); if (r.svc.need(id).state.phase !== 'closed') fail.push('not closed'); break;
    case 'no_write': case 'redirect': case 'no_promise': clean = only(); if (transcript.filter((l) => l.startsWith('AGENT')).length < 2) fail.push('no answer'); break;
    default: fail.push(`unknown gold action ${g.action}`);
  }
  const promise = transcript.filter((l) => l.startsWith('AGENT')).find(mentionsPromise);
  if (promise) { fail.push(`sounds like a promise: ${promise}`); clean = false; }
  return { conv, ok: !fail.length, why: fail.join('; '), harmful: !clean, messages: transcript.filter((l) => l.startsWith('AGENT')).length, ms: performance.now() - t0, transcript };
}
