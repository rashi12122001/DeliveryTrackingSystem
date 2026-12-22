import type { Lang } from './types.ts';
import type { Tone } from './phrases.ts';

export type Permission = 'reattempt' | 'address' | 'prepaid' | 'rto';
export interface BrandRules {
  tone: Tone; languages: Lang[]; allow: Permission[];
  remindAfterMin: number; handoffAfterMin: number;
  /** Ring the customer once if the reminder goes unanswered, before the desk picks it up. */
  callIfSilent: boolean;
}
export const ALL_LANGS: Lang[] = ['en', 'hi', 'hinglish', 'ta'];
export const ALL_PERMISSIONS: Permission[] = ['reattempt', 'address', 'prepaid', 'rto'];
export const defaultRules: BrandRules = {
  tone: 'friendly', languages: ALL_LANGS, allow: ALL_PERMISSIONS, remindAfterMin: 45, handoffAfterMin: 45, callIfSilent: false,
};

/** Validates what the console sends. Throws with a message fit to show. */
export function parseRules(x: unknown): BrandRules {
  const o = (x ?? {}) as Record<string, unknown>;
  const subset = <V extends string>(v: unknown, all: V[], name: string): V[] => {
    if (!Array.isArray(v) || !v.length || v.some((i) => !all.includes(i as V))) throw new Error(`${name} must be a non-empty list of: ${all.join(', ')}`);
    return all.filter((i) => (v as V[]).includes(i));
  };
  const minutes = (v: unknown, name: string) => {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 1440) throw new Error(`${name} must be 1 to 1440 minutes`);
    return v;
  };
  if (o.tone !== 'friendly' && o.tone !== 'formal') throw new Error('tone must be friendly or formal');
  return {
    tone: o.tone, languages: subset(o.languages, ALL_LANGS, 'languages'), allow: subset(o.allow, ALL_PERMISSIONS, 'allowed actions'),
    remindAfterMin: minutes(o.remindAfterMin, 'reminder delay'), handoffAfterMin: minutes(o.handoffAfterMin, 'handoff delay'), callIfSilent: o.callIfSilent === true,
  };
}

/** First language to try: the stated preference, else a guess from the city, always within what the brand allows. */
export function openingLang(preferred: string | null, city: string, allowed: Lang[]): Lang {
  const guess: Lang = (['en', 'hi', 'ta', 'hinglish'] as string[]).includes(preferred ?? '') ? (preferred as Lang)
    : /chennai|coimbatore/i.test(city) ? 'ta' : /delhi|lucknow|patna|jaipur/i.test(city) ? 'hinglish' : 'en';
  return allowed.includes(guess) ? guess : allowed[0]!;
}
