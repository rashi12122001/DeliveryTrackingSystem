import { createHmac } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import type { Service } from '../service.ts';
import { Problem } from '../service.ts';
import { Rejected, Unavailable } from '../tms/client.ts';
import { log, newSession, same, validSession } from '../core/safety.ts';
import { parseRules } from '../core/brands.ts';
import { fromWebhook } from '../feed.ts';
import { metrics } from '../metrics.ts';
import type { SQLInputValue } from 'node:sqlite';

type Handler = (c: Ctx) => unknown | Promise<unknown>;
interface Ctx { req: IncomingMessage; res: ServerResponse; url: URL; p: string[]; body: Record<string, unknown> }
const SENT = Symbol('sent');

const page = (name: string, type: string) => ({ type, body: readFileSync(new URL(`../../public/${name}`, import.meta.url)) });
const HTML = 'text/html; charset=utf-8', JS = 'text/javascript; charset=utf-8', CSS = 'text/css; charset=utf-8';
const HEADERS = {
  'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
const str = (v: unknown, name: string, max = 2_000): string => {
  if (typeof v !== 'string' || !v.trim()) throw new Problem(400, `${name} is required`);
  if (v.length > max) throw new Problem(400, `${name} is too long`);
  return v.trim();
};
export const webhookToken = (secret: string) => createHmac('sha256', secret).update('tms-webhook').digest('hex').slice(0, 32);

export function buildServer(svc: Service, feedTenant: () => string | undefined): Server {
  const { config, store } = svc;
  const files: Record<string, { type: string; body: Buffer }> = {
    '/': page('index.html', HTML), '/ops': page('ops.html', HTML), '/chat': page('chat.html', HTML),
    '/style.css': page('style.css', CSS), '/index.js': page('index.js', JS), '/ops.js': page('ops.js', JS), '/chat.js': page('chat.js', JS),
  };
  const routes: { method: string; re: RegExp; ops: boolean; h: Handler }[] = [];
  const on = (method: string, path: string, h: Handler, ops = false) => routes.push({ method, ops, h, re: new RegExp(`^${path.replace(/:\w+/g, '([\\w-]+)')}$`) });
  const desk = (method: string, path: string, h: Handler) => on(method, path, h, true);

  // Small per-address limits for the two endpoints a stranger could abuse.
  const hits = new Map<string, number[]>();
  const limit = (c: Ctx, name: string, max: number) => {
    const ip = String(c.req.headers['x-forwarded-for'] ?? '').split(',').at(-1)!.trim() || c.req.socket.remoteAddress || '';
    const key = `${name}:${ip}`, now = Date.now(), recent = (hits.get(key) ?? []).filter((t) => t > now - 60_000);
    if (recent.length >= max) throw new Problem(429, 'Too many tries. Wait a minute.');
    hits.set(key, [...recent, now]);
    if (hits.size > 5_000) hits.clear();
  };
  const stream = (c: Ctx, event: string) => {
    c.res.writeHead(200, { ...HEADERS, 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    c.res.write('retry: 2000\n\n');
    let queued: NodeJS.Timeout | undefined;
    const send = () => { queued ??= setTimeout(() => { queued = undefined; c.res.write('data: 1\n\n'); }, 60); }; // many events, one nudge
    const beat = setInterval(() => c.res.write(': beat\n\n'), 25_000);
    svc.bus.on(event, send);
    c.req.on('close', () => { svc.bus.off(event, send); clearInterval(beat); clearTimeout(queued); });
    return SENT;
  };

  // ---- test hooks (EVAL_HOOKS=1)
  if (config.evalHooks) {
    on('POST', '/api/eval/conversations', async (c) => {
      const r = await svc.openForKey(str(c.body.awb, 'awb', 60), str(c.body.tms_api_key, 'tms_api_key', 200), 'eval');
      return { conversation_id: r.id, messages: r.messages };
    });
    on('POST', '/api/eval/conversations/:id/messages', async (c) => ({ messages: await svc.hear(c.p[0]!, str(c.body.text, 'text', 10_000)) }));
  }

  // ---- the customer's chat. The conversation id is 128 random bits and works as the link's secret.
  on('GET', '/api/chat/:id', (c) => {
    const k = svc.need(c.p[0]!);
    return {
      brand: k.parcel.brand, lang: k.state.lang, closed: k.state.phase === 'opted_out', demo: k.source === 'demo',
      finished: ['opted_out', 'closed'].includes(k.state.phase) || (!k.state.ask && k.state.phase !== 'confirming' && Boolean(k.state.done.rto || k.state.done.reattempt)), ringing: svc.ringing(k.id),
      messages: store.events(k.id).flatMap((e): object[] => (e.type === 'said' ? [{ seq: e.seq, at: e.at, from: e.by, text: e.text, chips: e.chips ?? [] }] : e.type === 'heard' ? [{ seq: e.seq, at: e.at, from: 'customer', text: e.text, via: e.via }] : [])),
    };
  });
  on('POST', '/api/chat/:id', async (c) => ({ messages: await svc.hear(c.p[0]!, str(c.body.text, 'text'), { messageId: typeof c.body.message_id === 'string' ? c.body.message_id : undefined }) }));
  on('GET', '/api/chat/:id/live', (c) => { svc.need(c.p[0]!); return stream(c, `case:${c.p[0]}`); });
  on('POST', '/api/chat/:id/call/answer', (c) => svc.answer(c.p[0]!));
  on('POST', '/api/chat/:id/call/decline', async (c) => { await svc.decline(c.p[0]!); return { ok: true }; });
  on('POST', '/api/chat/:id/call/key', async (c) => {
    const id = c.p[0]!, key = str(c.body.key, 'key', 1), pressed = svc.script(id).keys.find((k) => k.key === key);
    if (!pressed) throw new Problem(400, 'That key has no option');
    const replies = await svc.hear(id, pressed.text, { via: 'call' }), s = svc.need(id).state;
    return { replies, more: s.phase === 'confirming' ? svc.script(id) : null };
  });
  if (config.demo) {
    on('POST', '/api/demo', async (c) => {
      limit(c, 'demo', 8);
      const tenant = feedTenant();
      if (!tenant) throw new Problem(503, 'Still connecting to the TMS. Try again in a few seconds.');
      const reasons = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY'], langs = ['en', 'hi', 'ta'];
      const reason = str(c.body.reason, 'reason', 40), language = str(c.body.language, 'language', 10);
      if (!reasons.includes(reason) || !langs.includes(language)) throw new Problem(400, 'Unknown reason or language');
      const ndr = await svc.tms(tenant).createNdr({ reason_code: reason, language, customer_name: 'Demo Customer' }, { idempotencyKey: `demo-${Date.now()}-${Math.random()}`, deadline: Date.now() + 20_000 });
      const r = await svc.openDemo(ndr, tenant);
      return { id: r };
    });
  }
  on('POST', '/api/webhooks/tms/:token', async (c) => {
    const tenant = feedTenant();
    if (!same(c.p[0]!, webhookToken(config.secret)) || !tenant) throw new Problem(404, 'Not found');
    void fromWebhook(svc, tenant, c.body).catch((e) => log('warn', 'webhook_failed', { error: String(e?.message) }));
    return { ok: true };
  });

  // ---- the desk
  on('POST', '/api/ops/login', (c) => {
    limit(c, 'login', 8);
    if (!same(str(c.body.password, 'password', 200), config.opsPassword)) throw new Problem(401, 'That password is not right');
    c.res.setHeader('set-cookie', `sk=${newSession(Date.now(), config.secret)}; Path=/api/ops; HttpOnly; SameSite=Strict; Max-Age=43200${config.production ? '; Secure' : ''}`);
    return { ok: true };
  });
  on('POST', '/api/ops/logout', (c) => { c.res.setHeader('set-cookie', 'sk=; Path=/api/ops; HttpOnly; SameSite=Strict; Max-Age=0'); return { ok: true }; });
  desk('GET', '/api/ops/live', (c) => stream(c, 'case'));
  desk('GET', '/api/ops/cases', (c) => {
    const q = c.url.searchParams, where = ['1 = 1'], args: SQLInputValue[] = [];
    for (const f of ['source', 'outcome', 'reason', 'lang', 'brand'] as const) if (q.get(f)) { where.push(`${f} = ?`); args.push(q.get(f)!); }
    if (q.get('q')) { where.push(`awb LIKE ? ESCAPE '\\'`); args.push(`%${q.get('q')!.trim().replace(/[\\%_]/g, '\\$&')}%`); }
    const pageNo = Math.max(1, Math.trunc(Number(q.get('page'))) || 1), sql = `FROM cases WHERE ${where.join(' AND ')}`;
    const total = store.one<{ n: number }>(`SELECT COUNT(*) n ${sql}`, ...args)!.n;
    const rows = store.all<Record<string, string | number>>(`SELECT id, awb, brand, reason, lang, outcome, source, opened_at, moved_at, state, parcel ${sql} ORDER BY outcome = 'needs_human' DESC, moved_at DESC, id LIMIT 40 OFFSET ?`, ...args, (pageNo - 1) * 40);
    return {
      total, page: pageNo, pages: Math.max(1, Math.ceil(total / 40)), brands: store.all<{ brand: string }>('SELECT DISTINCT brand FROM cases ORDER BY brand').map((b) => b.brand),
      cases: rows.map(({ state, parcel, ...r }) => ({ ...r, why: JSON.parse(String(state)).why, name: JSON.parse(String(parcel)).name })),
    };
  });
  desk('GET', '/api/ops/cases/:id', (c) => {
    const k = svc.need(c.p[0]!), { phoneHash: _drop, ...parcel } = k.parcel;
    return {
      id: k.id, source: k.source, ringing: svc.ringing(k.id), parcel, state: k.state, outcome: store.one<{ outcome: string }>('SELECT outcome FROM cases WHERE id = ?', k.id)!.outcome, events: store.events(k.id),
      writes: store.all('SELECT action, summary, status, tries, error, key, created_at, done_at FROM writes WHERE case_id = ? ORDER BY rowid', k.id),
    };
  });
  desk('POST', '/api/ops/cases/:id/takeover', async (c) => { await svc.takeover(c.p[0]!, 'Desk'); return { ok: true }; });
  desk('POST', '/api/ops/cases/:id/release', async (c) => { await svc.release(c.p[0]!, 'Desk'); return { ok: true }; });
  desk('POST', '/api/ops/cases/:id/say', async (c) => { await svc.opsSay(c.p[0]!, str(c.body.text, 'text')); return { ok: true }; });
  desk('POST', '/api/ops/cases/:id/ring', async (c) => { await svc.ring(c.p[0]!); return { ok: true }; });
  desk('GET', '/api/ops/metrics', (c) => { const s = c.url.searchParams.get('source'); return metrics(svc, s === 'feed' || s === 'demo' || s === 'eval' ? s : 'all'); });
  desk('GET', '/api/ops/brands', () => ({ brands: store.all<{ brand: string }>('SELECT DISTINCT brand FROM cases ORDER BY brand').map(({ brand }) => ({ brand, rules: store.rules(brand) })) }));
  desk('PUT', '/api/ops/brands', (c) => {
    const brand = str(c.body.brand, 'brand', 80);
    try { store.saveRules(brand, parseRules(c.body.rules)); } catch (e) { throw new Problem(400, (e as Error).message); }
    return { ok: true };
  });
  on('GET', '/healthz', () => { store.one('SELECT 1'); return { ok: true, tms: Boolean(feedTenant()) }; });

  const readBody = async (req: IncomingMessage): Promise<Record<string, unknown>> => {
    const parts: Buffer[] = []; let size = 0;
    for await (const b of req) { size += (b as Buffer).length; if (size > 64 * 1024) throw new Problem(413, 'The request is too large'); parts.push(b as Buffer); }
    if (!size) return {};
    // JSON only: a plain cross-site form cannot send this content type.
    if (!/^application\/json/i.test(req.headers['content-type'] ?? '')) throw new Problem(415, 'Send JSON');
    try { const j = JSON.parse(Buffer.concat(parts).toString('utf8')); if (j && typeof j === 'object' && !Array.isArray(j)) return j; } catch { /* reported below */ }
    throw new Problem(400, 'The body is not a JSON object');
  };

  return createServer(async (req, res) => {
    const reply = (status: number, body: unknown) => { if (!res.headersSent) { res.writeHead(status, { ...HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); } res.end(JSON.stringify(body)); };
    try {
      const url = new URL(req.url ?? '/', 'http://local'), method = req.method ?? 'GET';
      const file = files[url.pathname.startsWith('/c/') ? '/chat' : url.pathname];
      if (file && (method === 'GET' || method === 'HEAD')) { res.writeHead(200, { ...HEADERS, 'content-type': file.type, 'cache-control': 'no-cache' }); return void res.end(method === 'HEAD' ? undefined : file.body); }
      const fits = routes.filter((r) => r.re.test(url.pathname)), route = fits.find((r) => r.method === method);
      if (!route) throw new Problem(fits.length ? 405 : 404, fits.length ? 'Method not allowed' : 'Not found');
      if (route.ops && !validSession(/(?:^|;\s*)sk=([^;]+)/.exec(req.headers.cookie ?? '')?.[1], Date.now(), config.secret)) throw new Problem(401, 'Please sign in');
      const body = method === 'GET' ? {} : await readBody(req);
      const out = await route.h({ req, res, url, body, p: route.re.exec(url.pathname)!.slice(1) });
      if (out !== SENT) reply(200, out);
    } catch (e) {
      if (e instanceof Problem) return reply(e.status, { error: e.message });
      if (e instanceof Unavailable) return reply(503, { error: 'The TMS is not answering. Try again shortly.' });
      if (e instanceof Rejected) return reply(e.status === 404 ? 404 : e.status === 401 ? 401 : 502, { error: `The TMS refused the request (${e.code})` });
      log('error', 'request_failed', { error: e instanceof Error ? `${e.name}: ${e.message}` : 'unknown' });
      reply(500, { error: 'Something went wrong' });
    }
  });
}
