import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { digits } from './text.ts';
import { readAddress } from './address.ts';
import type { Parcel } from './types.ts';

export const maskPhone = (phone: string) => `${'•'.repeat(6)}${phone.replace(/\D/g, '').slice(-4)}`;
export const hashPhone = (phone: string, secret: string) => createHmac('sha256', secret).update(phone.replace(/\D/g, '').slice(-10)).digest('hex');

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*/gu; // also catches UPI ids such as name@okbank
const LONG_NUMBER = /\+?\d(?:[\s().-]?\d){3,}/g;

/** Removes contact details, order ids and any known detail of this customer. Used for logs and for the model. */
export function mask(text: string, p?: Parcel): string {
  let t = digits(text).replace(EMAIL, '[EMAIL]').replace(/\b(?:DLV|NDR)[A-Z0-9]+\b/gi, '[ORDER]').replace(/tms_[a-z0-9]+/gi, '[KEY]');
  const known = p ? [p.address.line1, ...p.address.line1.split(','), p.address.landmark ?? '', p.address.pincode, p.name, ...p.name.split(' ')] : [];
  for (const k of known.map((x) => x.trim()).filter((x) => x.length > 2).sort((a, b) => b.length - a.length)) {
    t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'giu'), '[PRIVATE]');
  }
  return t.replace(LONG_NUMBER, '[NUMBER]');
}

/**
 * What may leave for a third-party model, or null when it must not leave at all.
 * New addresses cannot be masked reliably, so any message that looks like one is simply not sent.
 */
export function forModel(raw: string, p: Parcel): string | null {
  if (raw.length > 600) return null;
  const a = readAddress(raw, 'address');
  if (a.line1 || a.landmark || a.pincode || a.badPincode) return null;
  const t = mask(raw, p);
  return /\d{4,}/.test(t) ? null : t;
}

// ---- secrets at rest, sessions
const keyOf = (secret: string) => createHash('sha256').update(`second-knock:${secret}`).digest();
export function seal(plain: string, secret: string): string {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', keyOf(secret), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function unseal(sealed: string, secret: string): string {
  const b = Buffer.from(sealed, 'base64'), d = createDecipheriv('aes-256-gcm', keyOf(secret), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}
const sign = (v: string, secret: string) => createHmac('sha256', `session:${secret}`).update(v).digest('base64url');
export const newSession = (now: number, secret: string) => { const v = String(now + 12 * 3_600_000); return `${v}.${sign(v, secret)}`; };
export function validSession(token: string | undefined, now: number, secret: string): boolean {
  const [v, sig] = (token ?? '').split('.');
  return Boolean(v && sig) && same(sig!, sign(v!, secret)) && Number(v) > now;
}
export const same = (a: string, b: string) => {
  const h = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(h(a), h(b));
};

/** The only logger. Everything it prints is masked. */
export const log = (level: 'info' | 'warn' | 'error', event: string, data: Record<string, unknown> = {}) => {
  if (process.env.LOG === 'off') return;
  const line = JSON.stringify({ at: new Date().toISOString(), level, event, ...data }, (_k, v) => (typeof v === 'string' ? (/^\d{4}-\d\d-\d\dT/.test(v) ? v : mask(v)) : v));
  (level === 'error' ? console.error : console.log)(line);
};
