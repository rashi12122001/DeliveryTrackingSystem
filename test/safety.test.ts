import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rig, WEDNESDAY } from './fake-tms.ts';
import { forModel, mask, newSession, seal, unseal, validSession } from '../src/core/safety.ts';
import { greeting, say } from '../src/core/phrases.ts';
import { mentionsPromise } from '../src/core/promises.ts';
import { Interpreter, toReading, type MessagesApi } from '../src/llm.ts';
import { apply, freshState, type CaseEvent } from '../src/core/state.ts';
import { sweep } from '../src/feed.ts';
import { ALL_LANGS } from '../src/core/brands.ts';
import type { Parcel } from '../src/core/types.ts';

const parcel: Parcel = { ndrId: 'NDR1', awb: 'DLV5947100000', brand: 'Plum', reason: 'CUSTOMER_REFUSED', remark: '', attemptNo: 1, attemptedAt: '', codAmount: 749, item: 'Kurta', name: 'Kavya Sharma', phoneMasked: '••••••1521', phoneHash: 'x', preferredLang: 'en', address: { line1: '108, Civil Lines', landmark: 'SBI ATM', city: 'Mumbai', pincode: '400013' } };

test('masking removes phones, emails, UPI ids, names, addresses and order ids in any digits', () => {
  const out = mask('Kavya here, call 91670 21521 or +91-9167021521, ९१६७०२१५२१, k.s@mail.com, kavya@okaxis, 108, Civil Lines near SBI ATM 400013, DLV5947100000', parcel);
  assert.doesNotMatch(out, /\d{4}|91670|kavya|civil|sbi|mail\.com|okaxis|DLV/i);
});

test('a message that looks like an address never leaves', () => {
  for (const m of ['Flat 302, Shanti Apartments', 'near Hanuman temple', 'pincode 560038', 'मकान 45, गांधी नगर', 'x'.repeat(700)]) assert.equal(forModel(m, parcel), null, m);
  assert.equal(forModel('I will be free once my exams finish', parcel), 'I will be free once my exams finish');
});

const model = (answer: object, sent: unknown[] = [], stop = 'end_turn') => new Interpreter('claude-opus-5-6', 90, { beta: { messages: { create: async (q: unknown) => { sent.push(q); return { stop_reason: stop, usage: { input_tokens: 500, output_tokens: 60 }, content: [{ type: 'text', text: JSON.stringify(answer) }] }; } } } } as unknown as MessagesApi);

test('the model helps understanding, but its "yes" cannot write', async () => {
  const sent: unknown[] = [], r = rig({ interpreter: model({ language: 'en', intents: [], answer: 'yes', day: 'none', slot: 'none' }, sent) });
  const awb = r.tms.add(), t = await r.talk(awb, 'tomorrow evening', 'that would be lovely, Kavya, ref 4455667788');
  assert.equal(sent.length, 1); assert.doesNotMatch(JSON.stringify(sent), /4455667788|Kavya/);
  assert.equal(r.tms.applied.length, 0); assert.equal(t.state.phase, 'confirming');
  await r.svc.hear(t.id, 'that would be lovely on 9167021521'); assert.equal(sent.length, 1); // a phone number is handled here and never sent
  await r.svc.hear(t.id, 'yes'); assert.equal(r.tms.applied.length, 1);
});

test('a refusal, bad output or a crash of the model leaves the rules in charge', async () => {
  const crash = new Interpreter('m', 90, { beta: { messages: { create: async () => { throw new Error('down'); } } } } as unknown as MessagesApi);
  for (const interpreter of [crash, model({}, [], 'refusal'), model({ nonsense: 1 })]) {
    const r = rig({ interpreter }), t = await r.talk(r.tms.add(), 'flurb', 'tomorrow evening', 'yes');
    assert.equal(t.ship.next_attempt!.slot, 'evening');
  }
  assert.equal(toReading({ intents: ['grant_refund', 'want'], day: 'sunday', slot: 'morning', answer: 'no', language: 'en' }, '', WEDNESDAY)!.intents.size, 1);
});

test('no phrase in any language promises money, and none asks for an OTP or card', () => {
  const d = { date: '2026-12-24', slot: 'evening' as const, line1: 'A 1', landmark: 'B', city: 'C', pincode: '400021', prepaid: true, note: 'x' }, all: string[] = [];
  for (const l of ALL_LANGS) {
    for (const reason of ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY'] as const) all.push(greeting({ ...parcel, reason }, l, 'formal'));
    all.push(say.propose(l, d, WEDNESDAY), say.propose(l, d, WEDNESDAY, { phone: '9876543210' }, 'D'), say.propose(l, d, WEDNESDAY, { none: true }), say.doneReattempt(l, '2026-12-24', 'evening', WEDNESDAY, true), say.wayOut(l, true), say.status(l, parcel, { ...freshState(), done: { reattempt: { date: '2026-12-24', slot: 'evening' }, prepaid: true } }, WEDNESDAY), say.propose(l, { rto: 'refused' }, WEDNESDAY), say.propose(l, { rto: 'not_ordered' }, WEDNESDAY));
    const args: Record<string, unknown[]> = { phoneNoted: ['9876543210'], whichLang: [ALL_LANGS], wayOut: [false], status: [parcel, freshState(), WEDNESDAY], badDay: ['sunday'], amount: [parcel, false], item: [parcel], who: [parcel], reminder: [parcel], badPincode: ['1'], notServed: ['1'], askSlot: ['2026-12-24', WEDNESDAY], askDay: ['evening', ['2026-12-24'], WEDNESDAY], askWhen: [['2026-12-24'], WEDNESDAY], askAfterFix: [['2026-12-24'], WEDNESDAY], doneReattempt: ['2026-12-24', 'evening', WEDNESDAY], already: ['2026-12-24', 'evening', WEDNESDAY] };
    for (const [name, fn] of Object.entries(say)) if (name !== 'propose') all.push((fn as (...a: unknown[]) => string)(l, ...(args[name] ?? [])));
  }
  for (const t of all) { assert.ok(t.length > 3 && !/undefined|null|NaN/.test(t), t); assert.ok(!mentionsPromise(t), t); }
  assert.ok(mentionsPromise('We will refund you')); assert.ok(mentionsPromise('10% off for you'));
});

test('STOP works during a human takeover, reaches the TMS, and silences everything', async () => {
  const r = rig(), awb = r.tms.add(), { id } = await r.svc.openForKey(awb, 'k', 'eval');
  await r.svc.takeover(id, 'Desk');
  assert.equal((await r.svc.hear(id, 'STOP')).length, 1); assert.ok(r.tms.ships.get(awb)!.opted_out);
  assert.deepEqual(await r.svc.hear(id, 'tomorrow evening'), []);
  await assert.rejects(r.svc.opsSay(id, 'hi'), /opted out|Take over/); await assert.rejects(r.svc.takeover(id, 'Desk'), /opted out/); await assert.rejects(r.svc.ring(id), /opted out/);
  assert.deepEqual((await r.svc.openForKey(awb, 'k', 'eval')).messages, []);
});

test('STOP holds for the person: other parcels now and new ones later', async () => {
  const r = rig(), tenant = r.svc.tenantFor('feed'), phone = '9876501234';
  r.tms.add({ phone }); r.tms.add({ phone }); await sweep(r.svc, tenant);
  const ids = r.store.all<{ id: string }>('SELECT id FROM cases ORDER BY rowid').map((c) => c.id);
  await r.svc.hear(ids[0]!, 'STOP'); assert.equal(r.svc.need(ids[1]!).state.phase, 'opted_out');
  r.tms.add({ phone }); await sweep(r.svc, tenant);
  const last = r.store.one<{ id: string }>('SELECT id FROM cases ORDER BY rowid DESC LIMIT 1')!.id;
  assert.equal(r.store.events(last).filter((e) => e.type === 'said').length, 0);
});

test('STOP counts even when the TMS is down, and is delivered later', async () => {
  const r = rig({ config: { turnBudgetMs: 200 } }), awb = r.tms.add(), { id } = await r.svc.openForKey(awb, 'k', 'eval');
  r.tms.down = true; assert.equal((await r.svc.hear(id, 'STOP')).length, 1); assert.equal(r.svc.need(id).state.phase, 'opted_out');
  r.tms.down = false; r.forward(1); await r.svc.tick();
  assert.ok(r.tms.ships.get(awb)!.opted_out); assert.equal(r.store.events(id).filter((e) => e.type === 'said').length, 2);
});

test('state is exactly the replay of the log, and the log cannot be edited', async () => {
  const r = rig(), awb = r.tms.add({ reason: 'ADDRESS_ISSUE' });
  const t = await r.talk(awb, 'Flat 9, Hill Road, near Post Office, 40002', '400021', 'yes', 'kal shaam', 'haan', 'thanks');
  const replay = r.store.events(t.id).reduce((s, { seq: _s, ...e }) => apply(s, e as CaseEvent), freshState());
  assert.deepEqual(JSON.parse(JSON.stringify(replay)), JSON.parse(JSON.stringify(r.svc.need(t.id).state)));
  assert.throws(() => r.store.run('UPDATE events SET at = 0'), /append-only/); assert.throws(() => r.store.run('DELETE FROM events'), /append-only/);
});

test('raw phone numbers and TMS keys are never stored', async () => {
  const r = rig(), awb = r.tms.add({ phone: '9167021521' }); await r.svc.openForKey(awb, 'tms_topsecret', 'eval');
  const dump = JSON.stringify(['cases', 'events', 'tenants', 'writes'].map((t) => r.store.all(`SELECT * FROM ${t}`)));
  assert.doesNotMatch(dump, /9167021521|topsecret/);
  assert.equal(unseal(seal('x', 's'), 's'), 'x');
  const token = newSession(1000, 's'); assert.ok(validSession(token, 2000, 's')); assert.ok(!validSession(token, 1e12, 's')); assert.ok(!validSession(token + 'x', 2000, 's'));
});

test('only the masked logger prints', () => {
  for (const f of ['service', 'feed', 'llm', 'core/agent', 'tms/client', 'tms/ledger', 'http/server']) assert.doesNotMatch(readFileSync(new URL(`../src/${f}.ts`, import.meta.url), 'utf8'), /console\./, f);
});
