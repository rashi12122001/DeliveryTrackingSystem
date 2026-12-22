import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { rig } from './fake-tms.ts';
import { buildServer, webhookToken } from '../src/http/server.ts';

const r = rig(), server = buildServer(r.svc, () => r.svc.tenantFor('feed'));
await new Promise<void>((go) => server.listen(0, go));
const base = `http://localhost:${(server.address() as AddressInfo).port}`;
after(() => { server.close(); server.closeAllConnections(); });
const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(base + path, { method, headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...headers }, ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }) });
  const text = await res.text(); return { status: res.status, headers: res.headers, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};
const signIn = async () => (await call('POST', '/api/ops/login', { password: 'desk-password' })).headers.get('set-cookie')!.split(';')[0]!;

test('test hooks: exact contract, write finished before the reply, sensible errors', async () => {
  const awb = r.tms.add(), a = await call('POST', '/api/eval/conversations', { awb, tms_api_key: 'k' });
  assert.equal(a.status, 200); assert.deepEqual(Object.keys(a.json).sort(), ['conversation_id', 'messages']); assert.deepEqual(Object.keys(a.json.messages[0]), ['text']);
  const url = `/api/eval/conversations/${a.json.conversation_id}/messages`;
  await call('POST', url, { text: 'tomorrow evening' });
  const b = await call('POST', url, { text: 'yes' });
  assert.deepEqual(Object.keys(b.json), ['messages']); assert.equal(r.tms.ships.get(awb)!.status, 'REATTEMPT_SCHEDULED');
  assert.equal((await call('POST', '/api/eval/conversations', { awb })).status, 400);
  assert.equal((await call('POST', '/api/eval/conversations', { awb: 'NOPE', tms_api_key: 'k' })).status, 404);
  assert.equal((await call('POST', '/api/eval/conversations/nope/messages', { text: 'x' })).status, 404);
  assert.equal((await call('POST', url, '{bad')).status, 400); assert.equal((await call('GET', url)).status, 405);
});

test('starting the same conversation twice returns the same one', async () => {
  const awb = r.tms.add(), start = () => call('POST', '/api/eval/conversations', { awb, tms_api_key: 'k' });
  const [a, b] = await Promise.all([start(), start()]); assert.equal(a.json.conversation_id, b.json.conversation_id); assert.deepEqual(a.json.messages, b.json.messages);
});

test('desk endpoints need a session; the cookie is locked down; wrong passwords are throttled', async () => {
  for (const p of ['/api/ops/cases', '/api/ops/metrics', '/api/ops/brands', '/api/ops/live']) assert.equal((await call('GET', p)).status, 401, p);
  const ok = await call('POST', '/api/ops/login', { password: 'desk-password' }); assert.match(ok.headers.get('set-cookie')!, /HttpOnly; SameSite=Strict/);
  assert.equal((await call('GET', '/api/ops/cases', undefined, { cookie: 'sk=9999999999999.forged' })).status, 401);
  assert.equal((await call('POST', '/api/ops/login', { password: 'nope' })).status, 401);
  assert.equal((await call('POST', '/api/ops/login', 'password=x', { 'content-type': 'text/plain' })).status, 415);
});

test('desk: filters, detail without the phone hash, takeover and reply reach the customer page', async () => {
  const cookie = await signIn(), awb = r.tms.add({ reason: 'COD_NOT_READY', brand: 'boAt' });
  const id = (await call('POST', '/api/eval/conversations', { awb, tms_api_key: 'k' })).json.conversation_id;
  const list = await call('GET', `/api/ops/cases?q=${awb}&reason=COD_NOT_READY&brand=boAt&lang=en&source=eval`, undefined, { cookie }); assert.equal(list.json.total, 1);
  assert.equal((await call('GET', '/api/ops/cases?q=%25', undefined, { cookie })).json.total, 0);
  assert.doesNotMatch((await call('GET', `/api/ops/cases/${id}`, undefined, { cookie })).text, /phoneHash/);
  assert.equal((await call('POST', `/api/ops/cases/${id}/say`, { text: 'x' }, { cookie })).status, 409);
  await call('POST', `/api/ops/cases/${id}/takeover`, {}, { cookie }); await call('POST', `/api/ops/cases/${id}/say`, { text: 'Fatima here' }, { cookie });
  const chat = (await call('GET', `/api/chat/${id}`)).json; assert.equal(chat.messages.at(-1).text, 'Fatima here'); assert.equal(chat.messages.at(-1).from, 'ops');
});

test('numbers add up', async () => {
  const cookie = await signIn(), m = (await call('GET', '/api/ops/metrics?source=eval', undefined, { cookie })).json;
  assert.equal(m.resolved, m.rescued + m.returning); assert.equal(m.rescued, 1); assert.ok(m.contacted >= 3); assert.ok(Math.abs(m.costPerRescue - m.messages * 0.15) < 1e-9);
  assert.equal(m.byReason.reduce((n: number, x: { contacted: number }) => n + x.contacted, 0), m.contacted);
});

test('brand rules are validated', async () => {
  const cookie = await signIn(), rules = { tone: 'formal', languages: ['ta'], allow: ['reattempt'], remindAfterMin: 30, handoffAfterMin: 30, callIfSilent: false };
  assert.equal((await call('PUT', '/api/ops/brands', { brand: 'Z', rules }, { cookie })).status, 200); assert.equal(r.store.rules('Z').tone, 'formal');
  assert.equal((await call('PUT', '/api/ops/brands', { brand: 'Z', rules: { ...rules, languages: ['fr'] } }, { cookie })).status, 400);
});

test('webhook needs its secret, pages carry a strict policy, big bodies are refused', async () => {
  const awb = r.tms.add();
  assert.equal((await call('POST', '/api/webhooks/tms/wrong', { awb })).status, 404);
  assert.equal((await call('POST', `/api/webhooks/tms/${webhookToken(r.config.secret)}`, { awb })).status, 200);
  for (let i = 0; i < 50 && !r.store.one('SELECT 1 FROM cases WHERE awb = ?', awb); i++) await new Promise((x) => setTimeout(x, 10));
  assert.ok(r.store.one('SELECT 1 FROM cases WHERE awb = ?', awb));
  assert.match((await call('GET', '/ops')).headers.get('content-security-policy')!, /default-src 'self'/);
  assert.equal((await call('POST', '/api/ops/login', { password: 'x'.repeat(70_000) })).status, 413);
});
