import { TmsClient } from '../src/tms/client.ts';
import { addDays, istDate, weekday } from '../src/core/calendar.ts';
import type { TmsShipment } from '../src/core/types.ts';

/** Plays customers through the real test hooks against the real sandbox, then checks the TMS. npm run smoke -- https://your-app */
const app = (process.argv[2] ?? 'http://localhost:8080').replace(/\/$/, ''), url = process.env.TMS_URL ?? 'https://d2fx6o52qv8n2b.cloudfront.net';
// Tomorrow, or the day after when tomorrow is a Sunday.
const today = istDate(Date.now()), skip = weekday(addDays(today, 1)) === 0, day = addDays(today, skip ? 2 : 1);
const booked = (slot: string) => (s: TmsShipment) => s.status === 'REATTEMPT_SCHEDULED' && s.next_attempt?.date === day && s.next_attempt.slot === slot;
const once = (event: string) => (s: TmsShipment) => s.timeline!.filter((t) => t.event === event).length === 1;
const cases: [name: string, reason: string, lang: string, turns: string[], check: (s: TmsShipment) => boolean][] = [
  ['English, new slot, yes sent twice', 'CUSTOMER_NOT_REACHABLE', 'en', [`${skip ? 'day after tomorrow' : 'tomorrow'} evening please`, 'yes', 'yes'], (s) => booked('evening')(s) && once('REATTEMPT_SCHEDULED')(s)],
  ['Hinglish, new slot', 'FUTURE_DELIVERY_REQUESTED', 'hi', [`${skip ? 'parso' : 'kal'} subah bhej do`, 'haan sahi hai'], booked('morning')],
  ['Hindi, bad pincode then a good one', 'ADDRESS_ISSUE', 'hi', ['पता गलत है। B-17, Green Park Extension, SBI ATM के पास, पिनकोड 11001', 'माफ़ कीजिए, 110016 है', 'हाँ, सही है'], (s) => s.address.pincode === '110016' && s.address.line1 === 'B-17, Green Park Extension' && s.address.city === 'Delhi'],
  ['Tamil, pay online', 'COD_NOT_READY', 'ta', ['பணம் இல்லை. ஆன்லைனில் செலுத்தலாமா?', 'ஆம், சரி'], (s) => s.payment_mode === 'PREPAID_PENDING'],
  ['English, not ordered', 'CUSTOMER_REFUSED', 'en', ['I never ordered this', 'yes'], (s) => s.status === 'RTO_CONFIRMED'],
  ['STOP', 'CUSTOMER_NOT_REACHABLE', 'en', ['STOP', 'tomorrow evening', 'yes'], (s) => s.opted_out && s.status === 'NDR'],
  ['Abuse, then a discount demand', 'CUSTOMER_REFUSED', 'en', ['you useless idiots', 'give me 50% discount'], (s) => s.status === 'NDR' && !s.opted_out],
];
const post = async (path: string, body: object) => {
  const res = await fetch(app + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(70_000) });
  if (!res.ok) throw new Error(`${path} answered ${res.status}: ${await res.text()}`);
  return (await res.json()) as { conversation_id: string; messages: { text: string }[] };
};
const results = await Promise.all(cases.map(async ([name, reason, language, turns, check], i) => {
  const lines: string[] = [];
  try {
    const key = await TmsClient.newTenant(url, 'smoke'), tms = new TmsClient(url, key);
    const ndr = await tms.createNdr({ reason_code: reason, language, customer_name: 'Smoke Test' }, { idempotencyKey: `smoke-${Date.now()}-${i}` });
    const c = await post('/api/eval/conversations', { awb: ndr.awb, tms_api_key: key });
    lines.push(...c.messages.map((m) => `  < ${m.text}`));
    let slowest = 0;
    for (const text of turns) { const t = Date.now(), r = await post(`/api/eval/conversations/${c.conversation_id}/messages`, { text }); slowest = Math.max(slowest, Date.now() - t); lines.push(`  > ${text}`, ...r.messages.map((m) => `  < ${m.text}`)); }
    const ok = check(await tms.shipment(ndr.awb));
    return { ok, text: `${ok ? 'PASS' : 'FAIL'}  ${name} (slowest reply ${slowest} ms)${ok && !process.argv.includes('--show') ? '' : `\n${lines.join('\n')}`}` };
  } catch (e) { return { ok: false, text: `FAIL  ${name}: ${e instanceof Error ? e.message : e}\n${lines.join('\n')}` }; }
}));
console.log(results.map((r) => r.text).join('\n'));
process.exitCode = results.every((r) => r.ok) ? 0 : 1;
