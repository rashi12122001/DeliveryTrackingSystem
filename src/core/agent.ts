import type { Address, Parcel, Slot, TmsShipment, WriteAction } from './types.ts';
import type { Ask, Body, CaseState, Draft } from './state.ts';
import type { BrandRules, Permission } from './brands.ts';
import { checkDate, openDates, SLOTS } from './calendar.ts';
import { cityFor, completeLine } from './address.ts';
import { firstOpen, isBlank, understand, type Expecting, type Intent, type Reading } from './understand.ts';
import { chipsFor, greeting, say, tail } from './phrases.ts';

export type WriteResult =
  | { status: 'done'; shipment: TmsShipment }
  | { status: 'rejected'; code: string }
  | { status: 'waiting' }
  /** Someone else changed the shipment since we last looked. */
  | { status: 'conflict'; why: string };

/** Everything the policy needs from the outside world. Tests pass a fake; the service passes the real thing. */
export interface AgentPorts {
  now(): number;
  state(): CaseState;
  record(e: Body): void;
  checkPincode(pin: string): Promise<'ok' | 'not_served' | 'unknown'>;
  write(action: WriteAction, payload: Record<string, unknown>, summary: string): Promise<WriteResult>;
  /** A language model's reading of a message the rules could not place. It can suggest, never confirm. */
  suggest(raw: string, ask: Ask): Promise<Reading | null>;
}

const MAX_RESCHEDULES = 2;
const NO_PHONE_NOTE = 'Customer has no phone: knock or ring the bell';
const FIRST_ASK: Record<Parcel['reason'], Ask> = {
  CUSTOMER_NOT_REACHABLE: 'still_want', CUSTOMER_REFUSED: 'still_want', FUTURE_DELIVERY_REQUESTED: 'when', COD_NOT_READY: 'pay_or_when', ADDRESS_ISSUE: 'address',
};

export function open(p: Parcel, rules: BrandRules, lang: CaseState['lang'], source: string, io: AgentPorts): void {
  io.record({ type: 'case_opened', lang, ask: FIRST_ASK[p.reason] ?? 'still_want', source });
  io.record({ type: 'said', by: 'agent', kind: 'greeting', text: greeting(p, lang, rules.tone), chips: p.reason === 'ADDRESS_ISSUE' ? [] : chipsFor.daysOrMove(lang, openDates(io.now()), io.now()) });
}

const signals = (r: Reading): string[] => [
  ...r.intents, ...(r.yes ? ['yes'] : []), ...(r.no ? ['no'] : []), ...(r.date ? [`day ${r.date}`] : []), ...(r.dayProblem ? [`day not possible: ${r.dayProblem}`] : []),
  ...(r.slot ? [r.slot] : []), ...(r.anySlot ? ['any time'] : []), ...(r.earliest ? ['as soon as possible'] : []), ...(r.question ? [`asks: ${r.question}`] : []),
  ...(r.address.line1 ? ['house line'] : []), ...(r.address.landmark || r.noLandmark ? ['landmark'] : []), ...(r.address.pincode || r.samePincode ? ['pincode'] : []), ...(r.address.badPincode ? ['bad pincode'] : []),
  ...(r.phone ? ['another phone number'] : []), ...(r.setLang ? [`language: ${r.setLang}`] : []), ...(r.abroad ? ['outside India'] : []),
];

const describe = (a: Permission, d: Draft) => a === 'reattempt' ? `Re-attempt ${d.date} ${d.slot}` : a === 'address' ? `Address, pincode ${d.pincode}` : a === 'prepaid' ? 'Switch to prepaid' : `Return (${d.rto})`;

export async function hear(p: Parcel, rules: BrandRules, raw: string, via: 'chat' | 'call', io: AgentPorts): Promise<void> {
  io.record({ type: 'heard', text: raw, via });
  const s = io.state(), now = io.now();
  if (s.phase === 'opted_out') return;

  const expecting: Expecting = s.ask === 'address' || s.ask === 'line1' || s.ask === 'landmark' || s.ask === 'pincode' ? s.ask : null;
  let r = understand(raw, now, expecting);

  // STOP outranks everything, including a human who has taken over.
  if (r.intents.has('opt_out')) return optOut(r, io);
  if (s.phase === 'human') return;

  r = readBareAnswer(raw, r, s);
  if (isBlank(r) && s.ask !== 'what_change') r = (await io.suggest(raw, s.ask)) ?? r;
  if (r.intents.has('opt_out')) return optOut(r, io);

  const chosen = r.setLang && r.setLang !== 'other' && r.setLang !== 'which' && rules.languages.includes(r.setLang) ? r.setLang : null;
  if (chosen) io.record({ type: 'language_changed', lang: chosen, asked: true });
  else if (!s.langFixed && r.lang && r.lang !== s.lang && rules.languages.includes(r.lang)) io.record({ type: 'language_changed', lang: r.lang });
  io.record({ type: 'understood', signals: signals(r), source: r.source });
  await decide(p, rules, raw, r, s, io);
}

async function optOut(r: Reading, io: AgentPorts) {
  io.record({ type: 'understood', signals: ['opt_out'], source: r.source });
  io.record({ type: 'said', by: 'agent', text: say.optedOut(io.state().lang) });
  io.record({ type: 'opted_out' });
  await io.write('opt-out', {}, 'Customer opted out');
}

/** "SBI ATM" after "is there a landmark?" is a landmark, though nothing in the words says so. */
function readBareAnswer(raw: string, r: Reading, s: CaseState): Reading {
  const text = raw.trim().replace(/\s+/g, ' ').replace(/\s*(?:hai|है)?[.।!]*$/u, '');
  const a = r.address;
  if (s.ask === 'landmark' && !a.landmark && !r.noLandmark) {
    if (a.line1) return { ...r, address: { ...a, line1: undefined, landmark: a.line1 } };
    if (isBlank(r) && /\p{L}/u.test(text) && text.length <= 80) return { ...r, address: { ...a, landmark: text } };
  }
  if (s.ask === 'line1' && !a.line1 && isBlank(r) && /[\p{L}\p{N}]/u.test(text) && text.length <= 160) return { ...r, address: { ...a, line1: text } };
  return r;
}

async function decide(p: Parcel, rules: BrandRules, raw: string, r: Reading, s: CaseState, io: AgentPorts): Promise<void> {
  const now = io.now(), lang = io.state().lang, dates = openDates(now), has = (...i: Intent[]) => i.some((x) => r.intents.has(x));
  const preface: string[] = [];
  const tell = (text: string, chips: string[] = []) => io.record({ type: 'said', by: 'agent', text: [...preface.splice(0), text].join('\n'), chips });
  const ask = (next: Ask, draft: Draft, text: string, chips: string[] = []) => { io.record({ type: 'draft_changed', draft, ask: next }); tell(text, chips); };
  const handOver = (why: string) => { tell(say.human(lang)); io.record({ type: 'needs_human', why }); };
  const askWhen = (draft: Draft) => ask('when', draft, say.askWhen(lang, dates, now), s.done.address ? chipsFor.days(lang, dates, now) : chipsFor.daysOrMove(lang, dates, now));
  const booked = s.waiting.includes('reattempt') ? s.agreed : s.done.reattempt;
  const oldWorks = p.reason !== 'ADDRESS_ISSUE' && !s.done.address;
  const wayOutChips = [...(oldWorks ? [chipsFor.oldAddress(lang)] : []), chipsFor.sendBack(lang)];
  const askAddress = (draft: Draft) => draft.newPlace ? ask('address', draft, say.askNewAddress(lang), oldWorks ? [chipsFor.oldAddress(lang)] : []) : ask('address', draft, say.askAddress(lang));

  const a = r.address;
  const newAddress = Boolean(a.line1 || a.landmark || a.pincode || a.badPincode);
  const newVisit = Boolean(r.date || r.slot || r.dayProblem || r.anySlot || r.earliest);
  const wantsReturn = has('return', 'not_ordered');

  // ---- the language, when asked for by name
  if (r.setLang) {
    if (r.setLang !== lang) { const names = rules.languages; return tell(say.whichLang(lang, names), chipsFor.langs(names)); }
    preface.push(say.langSet(lang));
    const more = newVisit || newAddress || wantsReturn || r.question || r.phone || [...r.intents].some((i) => i !== 'want' && i !== 'thanks');
    if (!more && !s.done.rto) return resume();
  }

  // ---- things only a person should handle
  if (s.done.rto) {
    if (newVisit || newAddress || has('keep', 'want', 'prepaid', 'human', 'problem', 'paid_already')) return handOver('Customer changed their mind after the return was confirmed');
    return tell(has('thanks') ? say.bye(lang) : say.alreadyReturning(lang));
  }
  if (has('human')) return handOver('Customer asked for a person');
  if (has('paid_already')) return handOver('Customer says they have already paid');
  if (has('problem')) return handOver('Customer reports a problem with the parcel or the courier');

  // ---- things to answer on the way
  if (has('courier_blame')) { io.record({ type: 'flagged', note: `Customer disputes the courier remark "${p.remark}"` }); preface.push(say.sorryCourier(lang)); }
  if (has('discount', 'refund')) preface.push(say.noDeals(lang));
  if (r.question === 'amount') preface.push(say.amount(lang, p, Boolean(s.done.prepaid)));
  if (r.question === 'item') preface.push(say.item(lang, p));
  if (r.question === 'status') {
    if (s.phase === 'confirming' || !booked) preface.push(say.status(lang, p, s, now));
    else if (!newVisit && !newAddress) return tell(say.status(lang, p, s, now));
  }
  if (r.question === 'who') preface.push(say.who(lang, p));
  if (r.question === 'when' && s.done.reattempt) return tell(say.already(lang, s.done.reattempt.date, s.done.reattempt.slot, now));
  if (has('off_topic')) preface.push(say.offTopic(lang));

  const actionable = newVisit || newAddress || wantsReturn || has('want', 'keep', 'prepaid', 'cash', 'address_ok', 'address_wrong', 'courier_blame', 'call_first', 'away', 'old_address') || Boolean(r.abroad);
  if (has('abuse') && !actionable && !(s.phase === 'confirming' && r.yes)) {
    tell(say.politeClose(lang));
    return io.record({ type: 'closed', why: 'Customer was upset; closed politely' });
  }

  // ---- answering a proposal
  if (s.phase === 'confirming') {
    const d = s.draft;
    const changes = newAddress || Boolean(r.dayProblem) || Boolean(r.date && r.date !== d.date) || Boolean(r.slot && r.slot !== d.slot) || r.earliest || r.conditional || Boolean(r.question) || Boolean(r.phone) || Boolean(r.abroad)
      || has('discount', 'refund', 'cash', 'address_wrong', 'off_topic', 'no_phone', 'new_number') || (has('call_first') && !d.note) || (has('prepaid') && !d.prepaid)
      || (d.rto ? has('want', 'keep', 'prepaid') : wantsReturn);
    if (!changes && ((r.yes && r.source === 'rules') || (d.rto && wantsReturn && r.source === 'rules'))) return commit(p, d, io);
    if (r.no && !changes) {
      if (d.rto) { preface.push(say.kept(lang)); return askWhen({}); }
      return ask('what_change', d, say.whatChange(lang));
    }
  }

  // ---- how to reach the customer
  // The TMS has no field for a phone number, but every booking carries a note that the courier sees.
  if (r.phone) { io.record({ type: 'contact_noted', phone: r.phone }); preface.push(say.phoneNoted(lang, r.phone)); }
  else if (s.ask === 'phone' && /\d{5,}/.test(raw.replace(/[\s-]/g, '')) && !newAddress) { preface.push(say.badPhone(lang)); return ask('phone', s.draft, say.askNumber(lang), [chipsFor.noOther(lang)]); }
  else if (s.ask === 'phone' ? (r.no || has('no_phone')) && !actionable : has('no_phone') && (actionable || s.phase === 'confirming')) { io.record({ type: 'contact_noted', none: true }); preface.push(say.willKnock(lang)); }
  else if (has('no_phone')) return ask('phone', s.draft, say.askPhone(lang), [chipsFor.noOther(lang)]);
  else if (has('new_number') || (s.ask === 'phone' && r.yes && !actionable)) return ask('phone', s.draft, say.askNumber(lang), [chipsFor.noOther(lang)]);
  const contact = io.state().contact, contactNew = contact !== s.contact && JSON.stringify(contact) !== JSON.stringify(s.contact);
  if (contactNew && booked && !newVisit) {
    const why = contact?.phone ? `Tell the courier to call the customer's other number, ending ${tail(contact.phone)}` : 'Tell the courier that the customer has no phone and to knock';
    if (newAddress || has('address_wrong')) io.record({ type: 'flagged', note: why });
    else { io.record({ type: 'draft_changed', draft: {}, ask: null }); tell(say.teamTellsCourier(lang)); return io.record({ type: 'needs_human', why }); }
  }
  if (contactNew && !actionable) return s.draft.date && s.draft.slot ? propose(s.draft) : repeat(s.draft);

  // ---- somewhere we cannot go
  if (r.abroad && !newAddress && !wantsReturn) {
    preface.push(say.abroad(lang));
    return ask('address', { ...s.draft, newPlace: true, line1: undefined, landmark: undefined, pincode: undefined, pincodeOk: undefined }, say.wayOut(lang, oldWorks), wayOutChips);
  }
  if (has('away') && !newVisit && !has('address_wrong')) preface.push(say.canMove(lang));

  // ---- a bare yes or no, read against the last question
  if (!actionable && !r.question && !has('discount', 'refund', 'off_topic')) {
    if (r.no) {
      if (s.ask === 'still_want') return propose({ rto: 'refused' });
      if (s.ask === 'pay_or_when') return askWhen({});
      if (s.ask === 'after_fix') { io.record({ type: 'draft_changed', draft: {}, ask: null }); return tell(say.okLater(lang)); }
      if (s.ask === 'when' || s.ask === 'day' || s.ask === 'address') return ask('what_change', { ...s.draft, newPlace: undefined }, say.whatChange(lang));
    }
    if (r.yes && s.ask === 'pay_or_when') return propose({ prepaid: true });
  }
  if (s.ask === 'what_change' && !actionable) {
    const d = s.draft;
    if (/\bday\b|date|\bdin\b|दिन|तारीख|நாள்|தேதி/iu.test(raw)) return askWhen({ ...d, date: undefined });
    if (/time|slot|samay|समय|टाइम|நேரம்/iu.test(raw) && d.date) return ask('slot', { ...d, slot: undefined }, say.askSlot(lang, d.date, now), chipsFor.slots(lang));
    if (/address|\bpata\b|पता|முகவரி/iu.test(raw)) return askAddress({ ...d, newPlace: true, line1: undefined, landmark: undefined, pincode: undefined, pincodeOk: undefined });
  }

  // ---- merge what was said into the draft
  const d: Draft = { ...s.draft };
  if (wantsReturn) return propose({ rto: has('not_ordered') ? 'not_ordered' : 'refused' });
  if (actionable) delete d.rto;
  if (has('cash')) delete d.prepaid;
  if (has('prepaid') && !s.done.prepaid) d.prepaid = true;
  if (has('call_first')) d.note = 'Customer asks for a call before delivery';

  if (has('old_address') && !newAddress) {
    if (s.done.address) return handOver('Customer wants the parcel at the first address again');
    for (const k of ['line1', 'landmark', 'pincode', 'pincodeOk', 'city', 'newPlace'] as const) delete d[k];
    preface.push(say.oldKept(lang));
  } else if (has('address_wrong')) d.newPlace = true;
  if (has('address_ok') || newAddress) delete d.newPlace;

  if (a.line1) d.line1 = a.pincode && a.landmark ? a.line1 : completeLine(a.line1, d.line1 ?? p.address.line1); // all three parts: a new address, not a missing number
  if (a.landmark) d.landmark = a.landmark;
  if (r.noLandmark) d.landmark = null;
  if (a.pincode) { d.pincode = a.pincode; d.pincodeOk = false; }
  else if (a.badPincode) { delete d.pincode; return ask('pincode', d, say.badPincode(lang, a.badPincode)); }
  else if (r.samePincode && s.ask === 'pincode') { d.pincode = p.address.pincode; d.pincodeOk = false; }

  if (r.earliest && !r.date) d.date = firstOpen(now, r.slot ?? d.slot);
  if (r.date) d.date = r.date;
  if (r.slot) d.slot = r.slot;
  if (booked && newVisit && !r.dayProblem) { d.date ??= booked.date; d.slot ??= booked.slot; }
  if (r.anySlot && !r.slot) d.slot = d.date ? SLOTS.find((x) => !checkDate(d.date!, now, x)) ?? 'morning' : 'morning';
  if (r.dayProblem) { preface.push(say.badDay(lang, r.dayProblem)); delete d.date; }
  else if (d.date) {
    const bad = checkDate(d.date, now, d.slot);
    if (bad) { preface.push(say.badDay(lang, bad)); delete d.date; if (bad === 'slot_over') delete d.slot; }
  }
  const same = booked && d.date === booked.date && d.slot === booked.slot;
  if (same && (d.newPlace || newAddress)) { delete d.date; delete d.slot; } // moving the address needs no second booking
  else if (same && !d.prepaid && !d.note && !contactNew) return tell(s.waiting.length ? say.stillSaving(lang) : say.already(lang, booked.date, booked.slot, now));

  // ---- the address, field by field
  const addressStarted = Boolean(d.line1 || d.landmark || d.pincode);
  const addressWanted = Boolean(d.newPlace) || (s.ask === 'address' && !has('address_ok', 'old_address') && !s.done.address);
  if (addressStarted) {
    if (!d.line1) {
      if (/house number missing/i.test(p.remark) && !s.askedHouse) return ask('line1', d, say.askHouse(lang));
      d.line1 = p.address.line1;
    } else if (!/\d/.test(d.line1) && !s.askedHouse) return ask('line1', d, say.askHouse(lang));
    if (!d.pincode) {
      if (a.line1 || s.ask === 'pincode' || /pincode mismatch/i.test(p.remark) || s.askedHouse) return ask('pincode', d, say.askPincode(lang));
      d.pincode = p.address.pincode;
    }
    if (!d.pincodeOk) {
      const result = await io.checkPincode(d.pincode);
      io.record({ type: 'pincode_checked', pincode: d.pincode, result });
      if (result === 'not_served') { const bad = d.pincode; delete d.pincode; return ask('pincode', d, say.notServed(lang, bad, oldWorks), wayOutChips); }
      d.pincodeOk = true;
    }
    d.city = cityFor(d.pincode, (s.done.address ?? p.address).city);
    if (d.landmark === undefined) return ask('landmark', d, say.askLandmark(lang));
  } else if (addressWanted && !has('off_topic', 'discount', 'refund')) {
    // Asked once already and the customer only talks about the day: go with the address on file.
    const insisted = s.ask === 'address' && (s.draft.date || s.draft.slot) && !d.newPlace;
    if (!insisted) return isBlank(r) ? lost() : askAddress(d);
  }

  // ---- ask for what is missing, or propose
  const fix = Boolean(d.line1 || d.prepaid);
  if (d.date && !d.slot) return ask('slot', d, say.askSlot(lang, d.date, now), chipsFor.slots(lang));
  if (d.slot && !d.date) return ask('day', d, r.dayProblem ? say.askWhen(lang, dates, now) : say.askDay(lang, d.slot, dates, now), chipsFor.days(lang, dates, now));
  if (fix || (d.date && d.slot)) return propose(d);

  if (isBlank(r)) return lost();
  // "no" ends it. A sentence that only contains a "no" was about something else, and "goodbye" is no answer to that.
  if (s.done.reattempt && r.no && !has('thanks') && raw.trim().split(/\s+/).length > 3) return resume(true);
  if (s.done.reattempt) return tell(has('thanks') || r.no ? say.bye(lang) : say.already(lang, s.done.reattempt.date, s.done.reattempt.slot, now));
  if (has('thanks')) return tell(say.bye(lang));
  if (s.waiting.length) return tell(say.stillSaving(lang));
  return repeat(d);

  // ---- helpers that need this turn's context
  function lost() {
    // Two misses in a row are enough. A third guess costs more goodwill than a person's time.
    if (s.confused >= 2) return handOver('The assistant could not understand the customer');
    preface.push(say.unclear(lang));
    return resume(true);
  }
  /** Picks up where the conversation was. With a visit booked and nothing asked, that is the booking, not the first question again. */
  function resume(offerHelp = false) {
    if (s.phase === 'confirming') return propose(s.draft);
    if (booked && !s.ask) return tell([s.waiting.length ? say.stillSaving(lang) : say.already(lang, booked.date, booked.slot, now), ...(offerHelp ? [say.moreHelp(lang)] : [])].join('\n'));
    return repeat(s.draft);
  }
  function repeat(draft: Draft) {
    if ((s.ask === 'address' || (s.ask === 'phone' && p.reason === 'ADDRESS_ISSUE' && !s.done.address)) && !has('address_ok', 'old_address')) return askAddress(draft);
    if (!has('old_address')) {
      if (s.ask === 'pincode') return ask('pincode', draft, say.askPincode(lang));
      if (s.ask === 'landmark') return ask('landmark', draft, say.askLandmark(lang));
      if (s.ask === 'line1') return ask('line1', draft, say.askHouse(lang));
    }
    if (s.ask === 'phone' && !contactNew) return ask('phone', draft, say.askNumber(lang), [chipsFor.noOther(lang)]);
    if (s.ask === 'slot' && draft.date) return ask('slot', draft, say.askSlot(lang, draft.date, now), chipsFor.slots(lang));
    return askWhen(draft);
  }
  function propose(draft: Draft) {
    const needs: Permission[] = [...(draft.rto ? ['rto' as const] : []), ...(draft.line1 ? ['address' as const] : []), ...(draft.prepaid ? ['prepaid' as const] : []), ...(draft.date ? ['reattempt' as const] : [])];
    const refused = needs.find((n) => !rules.allow.includes(n));
    if (refused) { preface.push(say.notAllowed(lang)); return handOver(`${p.brand} does not let the assistant do this: ${refused}`); }
    if (draft.date && s.reschedules >= MAX_RESCHEDULES) return handOver('Customer has changed the slot several times');
    io.record({ type: 'proposed', draft });
    tell(say.propose(lang, draft, now, io.state().contact, (s.done.address ?? p.address).city), chipsFor.confirm(lang));
  }
}

/** Runs the writes for a draft the customer has just said yes to. Nothing else in the code base books, moves or cancels. */
async function commit(p: Parcel, d: Draft, io: AgentPorts): Promise<void> {
  const now = io.now(), lang = io.state().lang, dates = openDates(now);
  const tell = (text: string, chips: string[] = []) => io.record({ type: 'said', by: 'agent', text, chips });
  if (d.date) {
    const bad = checkDate(d.date, now, d.slot); // the yes may come a day later
    if (bad) {
      io.record({ type: 'draft_changed', draft: { ...d, date: undefined }, ask: 'day' });
      return tell(`${say.badDay(lang, bad)}\n${say.askWhen(lang, dates, now)}`, chipsFor.days(lang, dates, now));
    }
  }
  io.record({ type: 'confirmed_by_customer', draft: d });

  const contact = io.state().contact;
  const note = [...(contact?.phone ? [`Call the customer on ${contact.phone}`] : contact?.none ? [NO_PHONE_NOTE] : []), ...(d.note ? [d.note] : [])];
  const from = (io.state().done.address ?? p.address).city;
  if (d.line1 && d.city && d.city !== from) io.record({ type: 'flagged', note: `Address moves to another city: ${from} to ${d.city}` });
  const jobs: { kind: Permission; action: WriteAction; payload: Record<string, unknown> }[] = [];
  if (d.rto) jobs.push({ kind: 'rto', action: 'rto', payload: { reason: d.rto === 'not_ordered' ? 'Customer says they did not order this' : 'Customer does not want the parcel' } });
  if (d.line1) jobs.push({ kind: 'address', action: 'address', payload: { line1: d.line1, landmark: d.landmark ?? '', city: d.city!, pincode: d.pincode! } satisfies Address });
  if (d.prepaid) jobs.push({ kind: 'prepaid', action: 'payment-mode', payload: { mode: 'prepaid' } });
  if (d.date) jobs.push({ kind: 'reattempt', action: 'reattempt', payload: { date: d.date, slot: d.slot!, note: note.join('. ') || 'Confirmed by customer on chat' } });

  const lines: string[] = [];
  let waiting = false;
  const flush = (extra?: string) => { const t = [...lines.splice(0), ...(extra ? [extra] : [])].join('\n'); if (t) tell(t); };
  for (const [i, job] of jobs.entries()) {
    const res = await io.write(job.action, job.payload, describe(job.kind, d));
    if (res.status === 'waiting') { waiting = true; continue; }
    if (res.status === 'conflict') { flush(say.human(lang)); return io.record({ type: 'needs_human', why: res.why }); }
    if (res.status === 'rejected') {
      const left = jobs.slice(i).map((j) => j.kind);
      const keep: Draft = { ...(left.includes('address') && { line1: d.line1, landmark: d.landmark, city: d.city }), ...(left.includes('prepaid') && { prepaid: d.prepaid }), ...(left.includes('reattempt') && { date: d.date, slot: d.slot, note: d.note }) };
      if (job.kind === 'address' && /PINCODE|SERVICEABLE/.test(res.code)) {
        flush(say.notServed(lang, d.pincode!, p.reason !== 'ADDRESS_ISSUE' && !io.state().done.address));
        return io.record({ type: 'draft_changed', draft: keep, ask: 'pincode' });
      }
      if (job.kind === 'reattempt' && /DATE|SLOT/.test(res.code)) {
        flush(`${say.badDay(lang, 'too_far')}\n${say.askWhen(lang, dates, now)}`);
        return io.record({ type: 'draft_changed', draft: { ...keep, date: undefined, slot: undefined }, ask: 'when' });
      }
      flush(say.human(lang));
      return io.record({ type: 'needs_human', why: `The TMS refused the change (${res.code})` });
    }
    lines.push(doneLine(job.action, job.payload, res.shipment, io));
  }
  flush(waiting ? say.stillSaving(lang) : undefined);
  if (!d.rto && !d.date && !waiting && !io.state().done.reattempt) {
    io.record({ type: 'draft_changed', draft: {}, ask: 'after_fix' });
    tell(say.askAfterFix(lang, dates, now), chipsFor.days(lang, dates, now));
  }
}

export function doneLine(action: WriteAction, payload: Record<string, unknown>, shipment: TmsShipment, io: Pick<AgentPorts, 'state' | 'now'>): string {
  const lang = io.state().lang;
  switch (action) {
    case 'reattempt': return say.doneReattempt(lang, String(payload.date), payload.slot as Slot, io.now(), String(payload.note ?? '').includes(NO_PHONE_NOTE));
    case 'address': return say.doneAddress(lang);
    case 'payment-mode': return say.donePrepaid(lang, shipment.payment_link);
    case 'rto': return say.doneRto(lang);
    case 'opt-out': return '';
  }
}
