import type { Slot } from './types.ts';

const DAY = 86_400_000;
const IST = 5.5 * 3_600_000;
const SLOT_ENDS: Record<Slot, number> = { morning: 12, afternoon: 16, evening: 21 };
export const SLOTS: Slot[] = ['morning', 'afternoon', 'evening'];

export const istDate = (now: number) => new Date(now + IST).toISOString().slice(0, 10);
export const istHour = (now: number) => new Date(now + IST).getUTCHours();
export const addDays = (date: string, n: number) =>
  new Date(Date.parse(date + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
export const weekday = (date: string) => new Date(date + 'T00:00:00Z').getUTCDay();
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / DAY);

export type DayProblem = 'past' | 'sunday' | 'too_far' | 'slot_over';

/** The re-attempt rule: today to three days ahead (IST), never a Sunday, never a slot that has ended. */
export function checkDate(date: string, now: number, slot?: Slot): DayProblem | null {
  const ahead = daysBetween(istDate(now), date);
  if (ahead < 0) return 'past';
  if (ahead <= 7 && weekday(date) === 0) return 'sunday'; // the more useful reason, so it comes first
  if (ahead > 3) return 'too_far';
  if (ahead === 0 && istHour(now) >= SLOT_ENDS[slot ?? 'evening']) return 'slot_over';
  return null;
}

export const openDates = (now: number) =>
  [0, 1, 2, 3].map((n) => addDays(istDate(now), n)).filter((d) => !checkDate(d, now));

export const isQuiet = (now: number) => istHour(now) >= 21 || istHour(now) < 9;
