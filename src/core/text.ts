import type { Lang } from './types.ts';

/** One spelling per word: lower case, ASCII digits, no nukta, one kind of nasal sign, plain quotes. */
export function fold(s: string): string {
  return digits(s).normalize('NFC').toLowerCase()
    .replace(/\u093c/g, '').replace(/\u0901/g, '\u0902')
    .replace(/[\u2018\u2019\u02bc`]/g, "'").replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\s+/g, ' ').trim();
}

export const digits = (s: string) =>
  s.replace(/[\u0966-\u096f]/g, (c) => String(c.charCodeAt(0) - 0x966))
    .replace(/[\u0be6-\u0bef]/g, (c) => String(c.charCodeAt(0) - 0xbe6));

const L = '(?<![\\p{L}\\p{M}\\p{N}])';
const R = '(?![\\p{L}\\p{M}\\p{N}])';
const src = (parts: string[]) => parts.map(fold).join('|');

/** Whole-word matcher that also works for Devanagari and Tamil, where \b does not. */
export const words = (...parts: string[]) => new RegExp(`${L}(?:${src(parts)})${R}`, 'gu');
/** Matches at the start of a word, so inflected endings still match. */
export const stems = (...parts: string[]) => new RegExp(`${L}(?:${src(parts)})`, 'gu');
export const has = (s: string, re: RegExp) => { re.lastIndex = 0; return re.test(s); };

/** An Indian mobile number typed into a chat, with the usual spacing and prefixes. */
export function findMobile(raw: string): { number: string; rest: string } | null {
  const t = digits(raw), m = /(?<!\d)(?:\+?91[\s-]?|0)?([6-9]\d{9}|[6-9]\d{4}[\s-]\d{5}|[6-9]\d{2}[\s-]\d{3}[\s-]\d{4})(?!\d)/.exec(t);
  return m && { number: m[1]!.replace(/\D/g, ''), rest: `${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)}` };
}

const HINGLISH = words(
  'hai', 'hain', 'nahi', 'nahin', 'nhi', 'kal', 'parso', 'aaj', 'bhej', 'bhejo', 'bhejna', 'karo', 'kar', 'karna', 'kardo', 'mujhe', 'haan',
  'chahiye', 'chahie', 'shaam', 'sham', 'subah', 'dopahar', 'ghar', 'mein', 'ko', 'ke', 'ka', 'ki', 'kya', 'aap', 'bhai', 'bhaiya', 'theek',
  'thik', 'sahi', 'mat', 'wapas', 'maine', 'mera', 'meri', 'tha', 'thi', 'hoon', 'hun', 'kyun', 'kaun', 'pata', 'galat', 'paas', 'tum',
  'lunga', 'lungi', 'pehle', 'baje', 'accha', 'acha', 'batao', 'yaar', 'dena', 'hua', 'gaya', 'raha', 'rahe', 'abhi', 'baad', 'kab', 'kitna', 'bilkul', 'jao', 'ruko', 'baat',
  'purane', 'purana', 'pe', 'badalna', 'badal', 'doosra', 'dusra', 'mere', 'mereko', 'karti', 'karta', 'krti', 'krta', 'karni', 'kahan', 'kaha');
const TANGLISH = words(
  'naalai', 'nalai', 'naalaiku', 'naalaikku', 'nalaiku', 'venum', 'vendum', 'vendam', 'venam', 'illa', 'illai', 'pannunga', 'pannala',
  'anuppunga', 'anupunga', 'seri', 'aama', 'aamam', 'enna', 'irukku', 'iruku', 'maalai', 'kaalai', 'kaalaila', 'inniku', 'innaiku', 'epo', 'eppo',
  'naan', 'enakku', 'mudiyathu', 'kudunga', 'vaanga', 'marunaal', 'pakkathula', 'romba', 'panam', 'veetla', 'thaan');
const ENGLISH = words(
  'the', 'is', 'i', 'you', 'please', 'want', 'my', 'it', 'deliver', 'can', 'this', 'what', 'and', 'was', 'not', 'will', 'your', 'are', 'send',
  'tomorrow', 'today', 'works', "don't", 'dont', 'never', 'with', 'address', 'of', 'for', 'at', 'come', 'near', 'pay', "it's", "i'm");

/** The language of this message, or null when it is too short or neutral to tell ("ok", "STOP", "560038"). */
export function detectLang(raw: string): Lang | null {
  if (/[\u0b80-\u0bff]/.test(raw)) return 'ta';
  if (/[\u0900-\u097f]/.test(raw)) return 'hi';
  const t = fold(raw);
  const count = (re: RegExp) => [...t.matchAll(re)].length;
  const h = count(HINGLISH), ta = count(TANGLISH), en = count(ENGLISH);
  if (ta && ta >= h) return 'ta';
  if (h && (h >= 2 || h >= en)) return 'hinglish';
  return en ? 'en' : null;
}
