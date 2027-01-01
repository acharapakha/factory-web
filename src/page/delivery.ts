import type { Period } from "./periods.ts";

/** The first moment of the day, where the browser is, that many days after `at`. A day can have 23 or 25 hours. */
export function dayStart(at: number, days = 0): number {
  const day = new Date(at);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + days).getTime();
}

export function calendarDays(days: 7 | 30 | 90, now: number): Period {
  return { from: dayStart(now, 1 - days), until: dayStart(now, 1) };
}

export function middleTime(sorted: readonly number[]) {
  const half = sorted.length / 2;
  const low = sorted[Math.ceil(half) - 1];
  const high = sorted[Math.floor(half)];
  return low === undefined || high === undefined ? undefined : (low + high) / 2;
}
