import test from 'node:test';
import assert from 'node:assert/strict';
import { understand, type Expecting } from '../src/core/understand.ts';
import { completeLine } from '../src/core/address.ts';
import { detectLang } from '../src/core/text.ts';
import { checkDate, openDates } from '../src/core/calendar.ts';
import { WEDNESDAY } from './fake-tms.ts';

const read = (m: string, e: Expecting = null) => understand(m, WEDNESDAY, e);

test('languages, including short neutral messages that must not switch it', () => {
  for (const [m, l] of [['Please deliver tomorrow', 'en'], ['kal shaam ko bhej do', 'hinglish'], ['कल शाम को', 'hi'], ['நாளை மாலை', 'ta'], ['naalai maalai anuppunga', 'ta'], ['STOP', null], ['ok', null], ['560038', null]] as const) assert.equal(detectLang(m), l, m);
});

test('days: today is Wednesday 23 December', () => {
  const day = (m: string) => { const r = read(m); return r.date?.slice(8) ?? r.dayProblem ?? null; };
  for (const [m, want] of [
    ['tomorrow', '24'], ['day after tomorrow', '25'], ['on friday', '25'], ['26 dec', '26'], ['dec 26', '26'], ['26/12', '26'], ['26th', '26'], ['26 ko aana', '26'], ['in 2 days', '25'], ['3 din baad', '26'],
    ['kal phone band tha, parso bhej do', '25'], ['kal ghar pe nahi tha', null], ['aaj nahi kal', '24'], ['not tomorrow, friday', '25'], ['kal ya parso', '24'], ['kal ya parso? parso', '25'], ['tomorrow, actually friday', '25'],
    ['26 th dec 2 pm', '26'], ['dec 26 2 pm', '26'], ['26th december at 2pm', '26'], ['25 dec 11 am', '25'], ['26 th', '26'], ['sunday', 'sunday'], ['next week', 'too_far'], ['30 dec', 'too_far'], ['20 dec', 'past'], ['tommorow', '24'], ['நாளை மறுநாள்', '25'], ['வெள்ளிக்கிழமை', '25'], ['शुक्रवार', '25'], ['do not come tomorrow', null],
  ] as const) assert.equal(day(m), want, m);
});

test('slots, clock times and greetings', () => {
  const slot = (m: string) => read(m).slot ?? (read(m).anySlot ? 'any' : null);
  for (const [m, want] of [['5 baje ke baad', 'evening'], ['after 6 pm', 'evening'], ['11 am', 'morning'], ['before 12', 'afternoon'], ['2 pm', 'afternoon'], ['not morning, evening', 'evening'], ['good morning', null], ['good morning, come in the evening', 'evening'], ['anytime', 'any'], ['मதியம்'.replace('म', 'ம'), 'afternoon']] as const) assert.equal(slot(m), want, m);
});

test('"cancel" and its opposites', () => {
  const back = (m: string) => read(m).intents.has('return') || read(m).intents.has('not_ordered');
  for (const m of ['cancel it', "I don't want it", 'nahi chahiye', 'वापस ले जाइए', 'வேண்டாம்', 'maine order nahi kiya', 'I never ordered this']) assert.ok(back(m), m);
  for (const m of ["don't cancel", 'cancel mat karo', 'रद्द मत करो', 'ரத்து செய்யாதீர்கள்', "I don't want to return it", 'I refuse to pay online', 'discount nahi chahiye', 'pls dont stop delivery', 'cancel that, make it friday']) assert.ok(!back(m), m);
});

test('STOP is recognised in every language and not in lookalikes', () => {
  const stop = (m: string) => read(m).intents.has('opt_out');
  for (const m of ['STOP', 'stop.', 'Please stop', 'unsubscribe', 'stop messaging me', "don't text me", 'message mat bhejo', 'band karo messages', 'मैसेज बंद करो', 'நிறுத்து', 'மெசேஜ் வேண்டாம்', 'STOP. I am serious']) assert.ok(stop(m), m);
  for (const m of ['near the bus stop', 'stop wasting my time', "don't stop the delivery", 'Stop by tomorrow evening', "Stop! Don't return it", 'परेशान मत करो', 'phone band tha']) assert.ok(!stop(m), m);
});

test('phone, place and language remarks are not read as something else', () => {
  const is = (m: string, i: string) => read(m).intents.has(i as never);
  for (const m of ['mai phone use nhi krti', 'mere paas phone nahi hai', 'my phone is broken', 'फ़ोन नहीं है', 'போன் இல்லை']) { assert.ok(is(m, 'no_phone'), m); assert.ok(!is(m, 'problem') && !is(m, 'return'), m); }
  for (const m of ['phone band tha', 'माफ़ कीजिए, फ़ोन बंद था', 'nobody called my phone', 'phone nahi kiya kisi ne']) assert.ok(!is(m, 'no_phone'), m);
  for (const m of ['send it to my office', 'deliver to Pune', 'office pe bhej do', 'dusre address pe bhejo', 'different address please']) assert.ok(is(m, 'address_wrong'), m);
  for (const m of ['send it to me tomorrow', 'deliver to my home', 'please deliver', 'delivery to be done tomorrow', 'bring it to my door', 'deliver to the same address']) assert.ok(!is(m, 'address_wrong'), m);
  for (const [m, l] of [['hi , change language to english', 'en'], ['English please', 'en'], ['tamil la pesunga', 'ta'], ['हिंदी में बात करो', 'hi'], ['speak in Telugu', 'other'], ['change language', 'which'], ['deliver to tamil nagar', undefined], ['kal shaam', undefined]] as const) assert.equal(read(m).setLang, l, m);
  assert.ok(read('i am in Dubai').abroad); assert.ok(!read('I am in Dubai, bring it tomorrow evening').abroad); assert.ok(read('deliver it to dubai tomorrow').abroad);
});

test('a yes with strings attached is not a yes', () => {
  for (const m of ['yes', 'haan ji', 'theek hai', 'हाँ, सही है', 'ஆம், சரி', '👍', 'ok done']) assert.ok(read(m).yes, m);
  for (const m of ['yes if you give me discount', 'agar discount doge toh haan', 'not correct', 'sahi nahi hai', 'ji nahi']) assert.ok(!read(m).yes, m);
});

test('addresses: parts, digits, talk around them, and names that look like times', () => {
  const a = (m: string, e: Expecting = 'address') => { const { rest: _r, ...x } = read(m, e).address; return x; };
  assert.deepEqual(a('The address is wrong. It is B-17, Green Park Extension, near SBI ATM, pincode 560038'), { line1: 'B-17, Green Park Extension', landmark: 'SBI ATM', pincode: '560038' });
  assert.deepEqual(a('मकान नंबर ४५, गांधी नगर, शिव मंदिर के पास, पिनकोड २२६०१०'), { line1: 'मकान नंबर 45, गांधी नगर', landmark: 'शिव मंदिर', pincode: '226010' });
  assert.deepEqual(a('Address galat hai. Plot 9, Lane 4, SBI ATM ke paas, pincode 40002'), { line1: 'Plot 9, Lane 4', landmark: 'SBI ATM', badPincode: '40002' });
  assert.equal(a('old pincode 400013 is wrong, it is 400021').pincode, '400021');
  assert.equal(a('my number is 9876543210').pincode, undefined);
  const r = read('Flat 5, Evening Star Apartments, near Morning Glory School, 560 038. Deliver tomorrow afternoon', 'address');
  assert.equal(r.address.line1, 'Flat 5, Evening Star Apartments'); assert.equal(r.slot, 'afternoon'); assert.equal(r.address.pincode, '560038');
  assert.equal(completeLine('Flat 302', '108, Civil Lines'), 'Flat 302, Civil Lines');
});

test('re-attempt window follows the TMS rule in Indian time', () => {
  assert.deepEqual(openDates(WEDNESDAY), ['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26']);
  const saturday2am = Date.parse('2026-12-25T20:30:00Z'); // still Friday in UTC
  assert.deepEqual(openDates(saturday2am), ['2026-12-26', '2026-12-28', '2026-12-29']);
  assert.equal(checkDate('2026-12-23', Date.parse('2026-12-23T08:00:00Z'), 'morning'), 'slot_over');
});

test('long or hostile input is read quickly', () => {
  const t0 = performance.now();
  for (const m of ['near '.repeat(400), '1 '.repeat(1000), 'a'.repeat(2000), 'flat, '.repeat(330), 'नहीं '.repeat(400), 'pin 1 '.repeat(330), '@.'.repeat(1000)]) read(m, 'address');
  assert.ok(performance.now() - t0 < 1500, `${performance.now() - t0} ms`);
});
