import { loadConfig } from './config.ts';
import { Store } from './store.ts';
import { Service } from './service.ts';
import { Interpreter } from './llm.ts';
import { TmsClient } from './tms/client.ts';
import { buildServer, webhookToken } from './http/server.ts';
import { sweep } from './feed.ts';
import { log } from './core/safety.ts';

const config = loadConfig();
const store = new Store(config.dbPath);
const svc = new Service({ store, config, interpreter: config.llmEnabled ? new Interpreter(config.llmModel, config.usdInr) : undefined });
let tenant: string | undefined;
let stopping = false;

const server = buildServer(svc, () => tenant);
server.requestTimeout = 120_000;
server.listen(config.port, () => log('info', 'listening', { port: config.port, evalHooks: config.evalHooks, feed: config.feed, demo: config.demo, model: config.llmEnabled ? config.llmModel : 'off' }));
if (!config.production && config.opsPassword === 'knock-knock') console.log('Desk password for local use: knock-knock');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Runs `job` forever. One failure is logged and the next round starts on time. */
async function loop(name: string, everyMs: number, job: () => Promise<unknown>) {
  while (!stopping) {
    try { await job(); } catch (e) { log('error', `${name}_failed`, { error: e instanceof Error ? e.message : 'unknown' }); }
    await sleep(everyMs);
  }
}

async function connect() {
  let key = config.tmsKey;
  if (!key) {
    // Reuse the sandbox tenant from the last run, or every restart would message 2,000 new customers.
    const saved = store.one<{ id: string }>(`SELECT id FROM tenants WHERE id = (SELECT value FROM meta WHERE name = 'feed_tenant')`);
    if (saved) { tenant = saved.id; return; }
    key = await TmsClient.newTenant(config.tmsUrl, 'second-knock');
  }
  tenant = svc.tenantFor(key);
  store.run(`INSERT INTO meta VALUES ('feed_tenant', ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value`, tenant);
}
if (config.feed || config.demo) {
  void (async () => {
    for (let n = 1; !tenant; n++) { try { await connect(); } catch (e) { log('warn', 'tms_connect_failed', { error: String(e) }); await sleep(Math.min(60_000, 1_000 * 2 ** n)); } }
    if (!config.feed) return;
    if (config.publicUrl) await svc.tms(tenant).webhook(`${config.publicUrl}/api/webhooks/tms/${webhookToken(config.secret)}`).catch((e) => log('warn', 'webhook_not_registered', { error: String(e) }));
    await loop('sweep', config.pollSeconds * 1000, async () => { const r = await sweep(svc, tenant!); if (r.opened) log('info', 'sweep', r); });
  })();
}
void loop('tick', 3_000, () => svc.tick());

const stop = () => {
  if (stopping) return;
  stopping = true;
  server.close(() => { store.db.close(); process.exit(0); });
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 8_000).unref(); // unfinished writes are in the ledger and resume on start
};
process.on('SIGTERM', stop); process.on('SIGINT', stop);
