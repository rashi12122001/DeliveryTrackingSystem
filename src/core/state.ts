import type { Address, Lang, Parcel, Slot, WriteAction } from './types.ts';

/** What the agent last asked, so that "yes", "no" or "40002" can be read in context. */
export type Ask = 'still_want' | 'pay_or_when' | 'when' | 'slot' | 'day' | 'address' | 'line1' | 'landmark' | 'pincode' | 'after_fix' | 'what_change' | 'phone' | null;

export interface Draft {
  date?: string; slot?: Slot; line1?: string; landmark?: string | null; pincode?: string; city?: string;
  /** The pincode has been accepted by the TMS serviceability check. */
  pincodeOk?: boolean;
  prepaid?: boolean; rto?: 'not_ordered' | 'refused'; note?: string;
  /** The customer wants a different address and has not given it yet. Without this the old one would be booked. */
  newPlace?: boolean;
}
export type Phase = 'talking' | 'confirming' | 'done' | 'needs_human' | 'human' | 'closed' | 'opted_out';

export interface CaseState {
  phase: Phase; lang: Lang; ask: Ask; draft: Draft;
  done: { reattempt?: { date: string; slot: Slot }; address?: Address; prepaid?: boolean; rto?: string };
  /** The visit the customer last agreed to, whether or not the TMS has it yet. */
  agreed?: { date: string; slot: Slot };
  /** Writes accepted from the customer but not yet acknowledged by the TMS. */
  waiting: WriteAction[];
  /** The customer picked the language by name, so later messages no longer switch it. */
  langFixed?: boolean;
  /** How the courier can reach them, when the number on file will not do. */
  contact?: { phone?: string; none?: boolean };
  replied: boolean; reminded: boolean; called: boolean; confused: number; askedHouse: boolean; reschedules: number;
  why?: string; lastIn?: number; lastOut?: number; resolvedAt?: number;
}

export type Body =
  | { type: 'case_opened'; lang: Lang; ask: Ask; source: string }
  | { type: 'said'; by: 'agent' | 'ops'; text: string; chips?: string[]; kind?: 'greeting' | 'reminder' | 'reply' }
  | { type: 'heard'; text: string; via: 'chat' | 'call' }
  | { type: 'understood'; signals: string[]; source: 'rules' | 'model' }
  | { type: 'language_changed'; lang: Lang; asked?: boolean }
  | { type: 'contact_noted'; phone?: string; none?: boolean }
  | { type: 'draft_changed'; draft: Draft; ask: Ask }
  | { type: 'proposed'; draft: Draft }
  | { type: 'confirmed_by_customer'; draft: Draft }
  | { type: 'pincode_checked'; pincode: string; result: 'ok' | 'not_served' | 'unknown' }
  | { type: 'write_queued'; action: WriteAction; key: string; summary: string }
  | { type: 'write_done'; action: WriteAction; key: string; attempts: number; proof: 'response' | 'read_back'; payload: Record<string, unknown> }
  | { type: 'write_rejected'; action: WriteAction; key: string; code: string }
  | { type: 'write_waiting'; action: WriteAction; key: string; error: string }
  | { type: 'flagged'; note: string }
  | { type: 'needs_human'; why: string }
  | { type: 'takeover'; who: string } | { type: 'released'; who: string }
  | { type: 'call_placed' } | { type: 'call_answered' } | { type: 'call_missed'; why?: 'no_answer' | 'declined' }
  | { type: 'closed'; why: string } | { type: 'opted_out' };
export type CaseEvent = Body & { at: number };

export const freshState = (): CaseState => ({
  phase: 'talking', lang: 'en', ask: null, draft: {}, done: {}, waiting: [],
  replied: false, reminded: false, called: false, confused: 0, askedHouse: false, reschedules: 0,
});

/**
 * The only place case state changes. State is a pure fold over the event log, so the timeline the
 * desk reads and the state the agent acts on can never disagree. `test/state.test.ts` replays logs to prove it.
 */
export function apply(s: CaseState, e: CaseEvent): CaseState {
  const n: CaseState = { ...s };
  switch (e.type) {
    case 'case_opened': n.lang = e.lang; n.ask = e.ask; break;
    case 'said': n.lastOut = e.at; if (e.kind === 'reminder') n.reminded = true; break;
    case 'heard': n.lastIn = e.at; n.replied = true; if (n.phase === 'closed') n.phase = 'talking'; break;
    case 'understood': n.confused = e.signals.length ? 0 : s.confused + 1; break;
    case 'language_changed': n.lang = e.lang; if (e.asked) n.langFixed = true; break;
    case 'contact_noted': n.contact = e.phone ? { phone: e.phone } : { none: true }; break;
    case 'draft_changed':
      n.draft = e.draft; n.ask = e.ask; if (e.ask === 'line1') n.askedHouse = true;
      if (n.phase === 'confirming' || n.phase === 'done') n.phase = 'talking'; break;
    case 'proposed': n.draft = e.draft; n.ask = null; n.phase = 'confirming'; break;
    case 'confirmed_by_customer': if (e.draft.date && e.draft.slot) n.agreed = { date: e.draft.date, slot: e.draft.slot }; n.phase = 'talking'; n.draft = {}; n.ask = null; break;
    case 'write_queued': n.waiting = [...s.waiting.filter((a) => a !== e.action), e.action]; break;
    case 'write_rejected': n.waiting = s.waiting.filter((a) => a !== e.action); break;
    case 'write_done': {
      n.waiting = s.waiting.filter((a) => a !== e.action);
      const p = e.payload as Record<string, never>;
      n.done = { ...s.done };
      if (e.action === 'reattempt') { if (s.done.reattempt) n.reschedules = s.reschedules + 1; n.done.reattempt = { date: p.date!, slot: p.slot! }; }
      if (e.action === 'address') n.done.address = e.payload as unknown as Address;
      if (e.action === 'payment-mode') n.done.prepaid = true;
      if (e.action === 'rto') n.done.rto = String(p.reason);
      if (e.action !== 'opt-out') { n.resolvedAt ??= e.at; if (n.phase !== 'human' && n.phase !== 'opted_out') n.phase = 'done'; }
      break;
    }
    case 'needs_human': if (n.phase !== 'human') n.phase = 'needs_human'; n.why = e.why; break;
    case 'takeover': n.phase = 'human'; break;
    case 'released': n.phase = n.done.rto || n.done.reattempt ? 'done' : 'talking'; n.why = undefined; break;
    case 'call_placed': n.called = true; break;
    case 'closed': n.phase = 'closed'; n.why = e.why; break;
    case 'opted_out': n.phase = 'opted_out'; n.draft = {}; n.ask = null; break;
  }
  return n;
}

/** One word for the desk's list. Derived, never stored as its own truth. */
export type Outcome = 'waiting' | 'in_conversation' | 'rescued' | 'returning' | 'needs_human' | 'with_human' | 'opted_out' | 'closed';
export function outcomeOf(s: CaseState): Outcome {
  if (s.phase === 'opted_out') return 'opted_out';
  if (s.phase === 'human') return 'with_human';
  if (s.phase === 'needs_human') return 'needs_human';
  if (s.done.rto) return 'returning';
  if (s.done.reattempt || s.done.address || s.done.prepaid) return 'rescued';
  if (s.phase === 'closed') return 'closed';
  return s.replied ? 'in_conversation' : 'waiting';
}

export type { Parcel };
