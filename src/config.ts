import { randomBytes } from 'node:crypto';

const env = process.env;
const num = (name: string, fallback: number) => {
  const n = Number(env[name] ?? fallback);
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number`);
  return n;
};
const on = (name: string) => ['1', 'true', 'yes'].includes((env[name] ?? '').toLowerCase());

export interface Config {
  port: number; dbPath: string; production: boolean; secret: string; opsPassword: string;
  evalHooks: boolean; demo: boolean; feed: boolean;
  tmsUrl: string; tmsKey: string; publicUrl: string; pollSeconds: number;
  llmModel: string; llmEnabled: boolean;
  usdInr: number; messageInr: number; rtoInr: number;
  /** How long one customer message may wait on the TMS before the write moves to the background. */
  turnBudgetMs: number;
}

export function loadConfig(): Config {
  const production = env.NODE_ENV === 'production';
  const secret = env.APP_SECRET ?? '';
  const opsPassword = env.OPS_PASSWORD ?? '';
  if (production && (secret.length < 24 || opsPassword.length < 10)) {
    throw new Error('In production set APP_SECRET (24+ characters) and OPS_PASSWORD (10+ characters).');
  }
  return {
    port: num('PORT', 8080),
    dbPath: env.DB_PATH ?? 'data/second-knock.db',
    production,
    secret: secret || (production ? randomBytes(32).toString('hex') : 'local-development-secret-only'),
    opsPassword: opsPassword || 'knock-knock',
    evalHooks: on('EVAL_HOOKS'),
    demo: on('DEMO'),
    feed: on('FEED'),
    tmsUrl: (env.TMS_URL ?? 'https://d2fx6o52qv8n2b.cloudfront.net').replace(/\/$/, ''),
    tmsKey: env.TMS_API_KEY ?? '',
    publicUrl: (env.PUBLIC_URL ?? '').replace(/\/$/, ''),
    pollSeconds: num('POLL_SECONDS', 60),
    llmModel: env.LLM_MODEL ?? 'claude-opus-5-6',
    llmEnabled: Boolean(env.ANTHROPIC_API_KEY),
    usdInr: num('USD_INR', 90),
    messageInr: num('MESSAGE_INR', 0.15),
    rtoInr: num('RTO_INR', 175),
    turnBudgetMs: num('TURN_BUDGET_MS', 45_000),
  };
}
