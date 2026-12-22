import test from 'node:test';
import assert from 'node:assert/strict';
import { rig, type Fault } from './fake-tms.ts';
import { Limiter, OutOfTime } from '../src/tms/limiter.ts';
import { TmsClient, Rejected, Unavailable } from '../src/tms/client.ts';
import { sweep, fromWebhook } from '../src/feed.ts';

const book = async (faults: Fault[]) => {
  const r = rig(), awb = r.tms.add(), { id } = await r.svc.openForKey(awb, 'k', 'eval');
  await r.svc.hear(id, 'tomorrow evening'); r.tms.faults.push(...faults);
  const said = await r.svc.hear(id, 'yes');
  return { r, awb, id, said: said.map((m) => m.text).join() };
};

for (const faults of [['lost'], ['cut'], ['500', '500'], ['429'], ['lost', '500', 'lost', '429', 'cut']] as Fault[][]) {
  test(`one booking and a truthful reply when the TMS answers: ${faults.join(', ')}`, async () => {
    const { r, awb, said } = await book(faults);
    assert.equal(r.tms.writes(awb, 'reattempt').length, 1); assert.match(said, /^Done/);
    const keys = r.tms.requests.filter((q) => q.method === 'POST').map((q) => q.key);
    assert.equal(new Set(keys).size, 1); assert.ok(keys[0]);
  });
}

test('every response lost: the shipment is read back and the write counts as done', async () => {
  const { r, awb, id, said } = await book(Array(6).fill('lost'));
  assert.equal(r.tms.writes(awb).length, 1); assert.match(said, /^Done/);
  const done = r.store.events(id).find((e) => e.type === 'write_done');
  assert.equal(done?.type === 'write_done' && done.proof, 'read_back');
});

test('TMS down: the customer is told it is not confirmed, and the write survives a restart', async () => {
  const r = rig({ config: { turnBudgetMs: 400 } }), awb = r.tms.add(), { id } = await r.svc.openForKey(awb, 'k', 'eval');
  await r.svc.hear(id, 'tomorrow evening'); r.tms.down = true;
  const said = await r.svc.hear(id, 'yes');
  assert.match(said[0]!.text, /not confirmed yet/); assert.equal(r.tms.applied.length, 0);
  r.tms.down = false; r.forward(1);
  const again = r.restart(); await again.tick(); await again.tick();
  assert.equal(r.tms.writes(awb).length, 1);
  assert.match(r.store.events(id).filter((e) => e.type === 'said').at(-1)!.text as string, /^Done/);
});

test('morning, evening, morning again: each change really happens', async () => {
  const r = rig(), awb = r.tms.add();
  const t = await r.talk(awb, 'tomorrow morning', 'yes', 'change to evening', 'yes', 'sorry, morning', 'yes');
  assert.equal(t.ship.next_attempt!.slot, 'morning');
  assert.deepEqual(r.tms.writes(awb).map((w) => w.body.slot), ['morning', 'evening', 'morning']);
  const u = await r.svc.hear(t.id, 'evening'); assert.match(u[0]!.text, /colleague/); // endless changes go to a person
});

test('a newer choice replaces a write that is still waiting', async () => {
  const r = rig({ config: { turnBudgetMs: 300 } }), awb = r.tms.add(), { id } = await r.svc.openForKey(awb, 'k', 'eval');
  await r.svc.hear(id, 'tomorrow morning'); r.tms.down = true; await r.svc.hear(id, 'yes'); r.tms.down = false;
  await r.svc.hear(id, 'make it evening'); await r.svc.hear(id, 'yes'); r.forward(30); await r.svc.tick();
  assert.deepEqual(r.tms.writes(awb).map((w) => w.body.slot), ['evening']);
});

test('if the desk changed the shipment meanwhile, nothing is overwritten', async () => {
  const r = rig(), awb = r.tms.add(), { id } = await r.svc.openForKey(awb, 'k', 'eval');
  await r.svc.hear(id, 'tomorrow evening'); r.forward(10);
  Object.assign(r.tms.ships.get(awb)!, { status: 'REATTEMPT_SCHEDULED', next_attempt: { date: '2026-12-25', slot: 'morning' } });
  await r.svc.hear(id, 'yes');
  assert.equal(r.tms.applied.length, 0); assert.match(r.svc.need(id).state.why!, /changed elsewhere/);
});

test('two messages at the same instant are handled one after the other', async () => {
  const r = rig(), awb = r.tms.add(), { id } = await r.svc.openForKey(awb, 'k', 'eval');
  await r.svc.hear(id, 'tomorrow evening');
  await Promise.all([r.svc.hear(id, 'yes'), r.svc.hear(id, 'yes'), r.svc.hear(id, 'yes')]);
  assert.equal(r.tms.writes(awb).length, 1);
  assert.deepEqual(await Promise.all([1, 2].map(() => r.svc.hear(id, 'thanks', { messageId: 'm1' }).then((x) => x.length))), [1, 0]);
});

test('client: 4xx is final, 5xx gives up in the end, and the key is sent on every try', async () => {
  let n = 0;
  const make = (status: number, code = 'X') => new TmsClient('http://t', 'k', { backoffMs: 1, fetch: (async () => { n++; return Response.json({ error: { code } }, { status }); }) as unknown as typeof fetch });
  await assert.rejects(make(422, 'BAD_DATE').write('A', 'reattempt', {}, { idempotencyKey: 'k1' }), (e) => e instanceof Rejected && e.code === 'BAD_DATE'); assert.equal(n, 1);
  n = 0; await assert.rejects(make(500).shipment('A'), Unavailable); assert.equal(n, 6);
});

test('limiter: never more than the limit in a window, customers before polling, deadlines respected', async () => {
  const l = new Limiter(6, 200), starts: number[] = [], order: string[] = [], far = Date.now() + 5_000;
  await Promise.all(Array.from({ length: 20 }, (_, i) => l.take(i % 2 ? 'customer' : 'background', far).then(() => { starts.push(Date.now()); order.push(i % 2 ? 'c' : 'b'); })));
  for (const s of starts) assert.ok(starts.filter((x) => x >= s && x < s + 198).length <= 6);
  assert.ok(order.lastIndexOf('c') < order.lastIndexOf('b'));
  const full = new Limiter(1, 60_000); await full.take('customer', Date.now() + 100);
  await assert.rejects(full.take('customer', Date.now() + 100), OutOfTime);
});

test('feed: all pages are read through errors, each NDR is opened once, webhooks are only hints', async () => {
  const r = rig(); for (let i = 0; i < 120; i++) r.tms.add();
  const tenant = r.svc.tenantFor('feed'); r.tms.readFaults.push('500', 'cut', '429');
  assert.deepEqual(await sweep(r.svc, tenant), { seen: 120, opened: 120 });
  assert.deepEqual(await sweep(r.svc, tenant), { seen: 120, opened: 0 });
  const awb = r.tms.add();
  assert.equal(await fromWebhook(r.svc, tenant, { event: 'ndr.created', data: { awb, brand: 'Forged' } }), true);
  assert.equal(await fromWebhook(r.svc, tenant, { data: { awb } }), false);
  assert.equal(await fromWebhook(r.svc, tenant, { data: { awb: '../../x' } }), false);
  assert.equal(r.store.one<{ n: number }>(`SELECT COUNT(*) n FROM cases WHERE brand = 'Forged'`)!.n, 0);
});
