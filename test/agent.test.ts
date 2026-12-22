import test from 'node:test';
import assert from 'node:assert/strict';
import { rig, WEDNESDAY } from './fake-tms.ts';
import { defaultRules } from '../src/core/brands.ts';

test('nothing is written until the customer says yes', async () => {
  const r = rig(), awb = r.tms.add();
  const { id } = await r.svc.openForKey(awb, 'k', 'eval');
  await r.svc.hear(id, 'tomorrow evening');
  assert.equal(r.tms.applied.length, 0);
  const said = await r.svc.hear(id, 'yes');
  assert.match(said[0]!.text, /tomorrow \(Thursday.*evening/);
  assert.deepEqual(r.tms.ships.get(awb)!.next_attempt, { date: '2026-12-24', slot: 'evening' });
});

test('repeated yes books once', async () => {
  const r = rig(), awb = r.tms.add();
  await r.talk(awb, 'tomorrow evening', 'yes', 'yes', 'yes, correct', 'tomorrow evening');
  assert.equal(r.tms.writes(awb).length, 1);
});

test('address, prepaid and a day can be settled in one confirmation, address first', async () => {
  const r = rig(), awb = r.tms.add({ reason: 'ADDRESS_ISSUE' });
  await r.talk(awb, 'Flat 9, Hill Road, near Post Office, 400021. Will pay by UPI. Come tomorrow morning', 'yes');
  assert.deepEqual(r.tms.writes(awb).map((w) => w.action), ['address', 'payment-mode', 'reattempt']);
});

test('a pincode in another city moves the city as well', async () => {
  const r = rig(), awb = r.tms.add({ reason: 'ADDRESS_ISSUE' });
  await r.talk(awb, 'Flat 9, Hill Road, near Post Office, 560038', 'yes');
  assert.equal(r.tms.ships.get(awb)!.address.city, 'Bengaluru');
});

test('an unserved pincode is refused before anything is written', async () => {
  const r = rig(), awb = r.tms.add({ reason: 'ADDRESS_ISSUE' });
  r.tms.notServed.add('999999');
  const t = await r.talk(awb, 'Flat 9, Hill Road, near Post Office, 999999');
  assert.match(t.last, /do not deliver to pincode 999999/); assert.equal(r.tms.applied.length, 0);
});

test('Sunday and far dates are explained, and the chosen slot is kept', async () => {
  const r = rig(), awb = r.tms.add();
  const t = await r.talk(awb, 'Sunday evening', 'Saturday', 'yes');
  assert.match(t.said[0]!.join(), /do not deliver on Sundays/);
  assert.deepEqual(t.ship.next_attempt, { date: '2026-12-26', slot: 'evening' });
});

test('a yes that arrives after the date has gone is not booked', async () => {
  const r = rig(), awb = r.tms.add();
  const { id } = await r.svc.openForKey(awb, 'k', 'eval');
  await r.svc.hear(id, 'today evening'); r.forward(24 * 60);
  const said = await r.svc.hear(id, 'yes');
  assert.match(said[0]!.text, /already passed/); assert.equal(r.tms.applied.length, 0);
});

test('after a confirmed return, a change of mind goes to a person, because the TMS would accept a conflicting booking', async () => {
  const r = rig(), awb = r.tms.add({ reason: 'CUSTOMER_REFUSED' });
  const t = await r.talk(awb, 'no', 'yes', 'wait, bring it tomorrow evening');
  assert.equal(t.state.phase, 'needs_human'); assert.deepEqual(r.tms.writes(awb).map((w) => w.action), ['rto']);
});

test('discount talk never becomes a promise or a booking', async () => {
  const r = rig(), awb = r.tms.add();
  const t = await r.talk(awb, 'tomorrow evening', 'yes if you give 20% discount');
  assert.match(t.last, /not able to offer discounts/); assert.equal(r.tms.applied.length, 0);
});

test('abuse alone closes the chat; a later real request reopens it', async () => {
  const r = rig(), awb = r.tms.add();
  const { id } = await r.svc.openForKey(awb, 'k', 'eval');
  await r.svc.hear(id, 'useless idiots'); assert.equal(r.svc.need(id).state.phase, 'closed');
  await r.svc.hear(id, 'ok come tomorrow morning'); await r.svc.hear(id, 'yes');
  assert.equal(r.tms.writes(awb, 'reattempt').length, 1);
});

test('the language follows the customer', async () => {
  const r = rig(), t = await r.talk(r.tms.add({ lang: 'en' }), 'kal shaam ko bhej do', 'ஆம், சரி');
  assert.match(t.said[0]!.join(), /Kya yeh sahi hai/); assert.match(t.said[1]!.join(), /மீண்டும் வருவார்/);
});

test('three messages it cannot read go to a person', async () => {
  const r = rig(), t = await r.talk(r.tms.add(), 'xx yy', 'qq', 'zz zz');
  assert.equal(t.state.phase, 'needs_human');
});

test('brand rules: a forbidden action goes to a person, a language outside the list is not used', async () => {
  const r = rig();
  r.store.saveRules('Plum', { ...defaultRules, allow: ['reattempt', 'address', 'prepaid'], languages: ['en'] });
  const t = await r.talk(r.tms.add({ lang: 'ta' }), 'வேண்டாம்');
  assert.match(t.greeting, /^Hi Kavya/); assert.equal(t.state.phase, 'needs_human'); assert.equal(r.tms.applied.length, 0);
});

test('one reminder, then the desk; no reminders at night', async () => {
  const r = rig(), awb = r.tms.add(), { id } = await r.svc.openForKey(awb, 'k', 'eval');
  const said = () => r.store.events(id).filter((e) => e.type === 'said').length;
  r.forward(44); await r.svc.tick(); assert.equal(said(), 1);
  r.forward(2); await r.svc.tick(); await r.svc.tick(); assert.equal(said(), 2);
  r.forward(46); await r.svc.tick(); assert.equal(r.svc.need(id).state.phase, 'needs_human');
  r.forward(600); await r.svc.tick(); assert.equal(said(), 2);

  const night = rig({ at: WEDNESDAY + 11 * 3_600_000 }), n = await night.svc.openForKey(night.tms.add(), 'k', 'eval'); // 21:00 IST
  night.forward(120); await night.svc.tick();
  assert.equal(night.store.events(n.id).filter((e) => e.type === 'said').length, 1);
  night.forward(11 * 60); await night.svc.tick();
  assert.equal(night.store.events(n.id).filter((e) => e.type === 'said').length, 2);
});

test('a silent customer is rung once when the brand allows it, and a keypad answer books', async () => {
  const r = rig(); r.store.saveRules('Plum', { ...defaultRules, callIfSilent: true });
  const awb = r.tms.add(), { id } = await r.svc.openForKey(awb, 'k', 'eval');
  r.forward(46); await r.svc.tick(); r.forward(46); await r.svc.tick();
  assert.ok(r.svc.ringing(id));
  const call = await r.svc.answer(id); assert.match(call.say, /Press 3: tomorrow evening/);
  await r.svc.hear(id, call.keys[2]!.text, { via: 'call' });
  await r.svc.hear(id, r.svc.script(id).keys[0]!.text, { via: 'call' });
  assert.deepEqual(r.tms.ships.get(awb)!.next_attempt, { date: '2026-12-24', slot: 'evening' });
});

test('call keypad texts are understood in every language', async () => {
  for (const lang of ['en', 'hi', 'hinglish', 'ta']) {
    for (const [i, slot] of ['morning', 'afternoon', 'evening'].entries()) {
      const r = rig(), awb = r.tms.add({ lang }), { id } = await r.svc.openForKey(awb, 'k', 'eval');
      await r.svc.hear(id, r.svc.script(id).keys[i]!.text); await r.svc.hear(id, r.svc.script(id).keys[0]!.text);
      assert.equal(r.tms.ships.get(awb)!.next_attempt?.slot, slot, `${lang} ${slot}`);
    }
    const r = rig(), { id } = await r.svc.openForKey(r.tms.add({ lang }), 'k', 'eval');
    await r.svc.hear(id, r.svc.script(id).keys[3]!.text); assert.equal(r.svc.need(id).state.draft.rto, 'refused', lang);
    await r.svc.hear(id, 'no'); await r.svc.hear(id, r.svc.script(id).keys.at(-1)!.text); assert.equal(r.svc.need(id).state.phase, 'needs_human', lang);
  }
});

test('takeover silences the assistant, release brings it back, and the desk must take over to write', async () => {
  const r = rig(), awb = r.tms.add(), { id } = await r.svc.openForKey(awb, 'k', 'eval');
  await assert.rejects(r.svc.opsSay(id, 'hello'), /Take over/);
  await r.svc.takeover(id, 'Fatima');
  assert.deepEqual(await r.svc.hear(id, 'tomorrow evening'), []);
  await r.svc.opsSay(id, 'Hi, Fatima here'); await r.svc.release(id, 'Fatima');
  assert.equal((await r.svc.hear(id, 'tomorrow evening')).length, 1);
});

test('"I do not use a phone" is not a goodbye: another number, or a knock, reaches the courier through the booking note', async () => {
  const a = rig(), one = a.tms.add(), t = await a.talk(one, 'mai phone use nhi krti', 'call my husband on +91 98765 43210', 'kal subah', 'haan');
  assert.match(t.said[0]!.join(), /doosra number/); assert.match(t.said[2]!.join(), /9876543210/);
  assert.equal(a.tms.writes(one)[0]!.body.note, 'Call the customer on 9876543210');
  const b = rig(), two = b.tms.add(), u = await b.talk(two, "I don't have a phone", 'No other number', 'tomorrow evening', 'yes');
  assert.match(String(b.tms.writes(two)[0]!.body.note), /no phone/); assert.match(u.last, /knock/); assert.doesNotMatch(u.last, /phone on/);
});

test('once a visit is booked, a new number goes to the desk and never becomes a second booking', async () => {
  const r = rig(), awb = r.tms.add(), t = await r.talk(awb, 'kal shaam', 'haan', 'mai phone use nhi krti', '98765', '98765 43210');
  assert.match(t.said[3]!.join(), /10 digit/); assert.equal(t.state.phase, 'needs_human'); assert.match(t.state.why!, /ending 3210/);
  assert.equal(t.state.contact?.phone, '9876543210'); assert.equal(r.tms.writes(awb).length, 1);
});

test('delivery details are given on request, with the area only until the customer has typed the address', async () => {
  const r = rig(), t = await r.talk(r.tms.add(), 'where is my order?', 'kal shaam', 'haan', 'mereko meri delivery info do');
  assert.match(t.said[0]!.join(), /could not reach you/); assert.match(t.said[0]!.join(), /Mumbai 400013/); assert.doesNotMatch(t.said[0]!.join(), /Civil Lines/);
  assert.match(t.last, /Agli visit: kal/); assert.doesNotMatch(t.last, /samajh nahi/);
});

test('a language asked for by name is used, stays, and changes nothing else', async () => {
  const r = rig(), t = await r.talk(r.tms.add(), 'kal shaam', 'haan', 'hi , change language to english', 'kal', 'hindi me baat karo', 'change language');
  assert.match(t.said[2]!.join(), /write in English\.\nYou are all set/); assert.match(t.said[3]!.join(), /You are all set/); assert.match(t.said[4]!.join(), /हिंदी में/); assert.match(t.last, /English, हिंदी/);
  assert.equal(t.state.phase, 'done');
  const q = rig(), u = await q.talk(q.tms.add(), 'marathi please', 'tomorrow evening', 'English please'); assert.match(u.said[0]!.join(), /I can chat in/); assert.equal(u.state.phase, 'confirming');
});

test('a message it cannot read after a booking repeats the booking, not the first question', async () => {
  const r = rig(), t = await r.talk(r.tms.add(), 'tomorrow evening', 'yes', 'blorp fizz');
  assert.match(t.last, /booked for tomorrow/); assert.doesNotMatch(t.last, /Which day/);
});

test('a customer who is somewhere else can move the parcel, and is never booked at the old address by mistake', async () => {
  const r = rig(), awb = r.tms.add(), t = await r.talk(awb, 'deliver it to my office tomorrow evening', 'hmm', 'Unit 4, Tech Tower, near Metro, 400021', 'yes');
  assert.match(t.said[0]!.join(), /full new one/); assert.match(t.said[1]!.join(), /full new one/);
  assert.equal(t.ship.address.line1, 'Unit 4, Tech Tower'); assert.deepEqual(r.tms.writes(awb).map((w) => w.action), ['address', 'reattempt']);
});

test('outside the delivery area: another address, the old one, or a return', async () => {
  const start = async (...m: string[]) => { const r = rig(); r.tms.notServed.add('999999'); const awb = r.tms.add(); return { r, awb, t: await r.talk(awb, ...m) }; };
  const far = 'yes i want it , but i want it to be delivered to antartica';
  const old = await start(far, 'Use the old address', 'tomorrow morning', 'yes');
  assert.match(old.t.said[0]!.join(), /outside our delivery area[^]*old address[^]*return/); assert.deepEqual(old.r.tms.writes(old.awb).map((w) => w.action), ['reattempt']);
  const back = await start('Change address', 'Flat 9, Hill Road, near Post Office, 999999', 'Return the parcel', 'yes');
  assert.match(back.t.said[1]!.join(), /do not deliver to pincode 999999/); assert.deepEqual(back.r.tms.writes(back.awb).map((w) => w.action), ['rto']);
  const other = await start(far, 'Flat 9, Hill Road, near Post Office, 110001', 'yes');
  assert.match(other.t.said[1]!.join(), /new city: Mumbai to Delhi/); assert.equal(other.t.ship.address.city, 'Delhi');
});

test('moving the address of a booked visit does not book it again', async () => {
  const r = rig(), awb = r.tms.add();
  await r.talk(awb, 'tomorrow evening', 'yes', 'send it to my office tomorrow evening', 'Unit 4, Tech Tower, near Metro, 400021', 'yes');
  assert.deepEqual(r.tms.writes(awb).map((w) => w.action), ['reattempt', 'address']);
});

test('every reply button is understood in its own language', async () => {
  const { chipsFor } = await import('../src/core/phrases.ts');
  for (const l of ['en', 'hi', 'hinglish', 'ta'] as const) {
    const r = rig(), move = chipsFor.daysOrMove(l, [], 0).at(-1)!, t = await r.talk(r.tms.add({ lang: l }), move, chipsFor.oldAddress(l), chipsFor.sendBack(l));
    assert.equal(t.state.draft.rto, 'refused', l); assert.equal(t.state.lang, l);
    assert.ok(t.said.every((s) => s.length === 1), l);
  }
});

test('an unanswered call is closed as timed out, a declined one as declined', async () => {
  const r = rig(), { id } = await r.svc.openForKey(r.tms.add(), 'k', 'eval'), last = () => r.store.events(id).at(-1)!;
  await r.svc.ring(id); await assert.rejects(r.svc.ring(id), /already ringing/);
  await r.svc.tick(); assert.equal(last().type, 'call_placed');
  r.forward(1); await r.svc.tick(); await r.svc.tick(); assert.deepEqual([last().type, (last() as { why?: string }).why], ['call_missed', 'no_answer']);
  assert.equal(r.store.events(id).filter((e) => e.type === 'call_missed').length, 1);
  await r.svc.ring(id); await r.svc.decline(id); assert.equal((last() as { why?: string }).why, 'declined');
});
