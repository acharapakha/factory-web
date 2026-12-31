// The small part of delivery statistics that Overview needs on first load.
import type { Board } from "../reads.ts";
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

// Overview already knows the newest starts. Never open a second read for the strip.
export function weekOf({ items, asOf, older }: Board) {
  const { from, until } = calendarDays(7, Date.parse(asOf));
  const times: number[] = [];
  let count = 0;
  let partial = older;
  for (const { status, startedAt } of items) {
    if (status.status !== "delivered" && status.status !== "closed") continue;
    const at = Date.parse(status.lastTransitionAt ?? "");
    if (Number.isNaN(at)) partial = true;
    if (at >= from && at < until) {
      count++;
      const elapsed = at - Date.parse(startedAt);
      if (elapsed >= 0) times.push(elapsed);
      else partial = true;
    }
  }
  return { count, medianMs: middleTime(times.sort((a, b) => a - b)), partial };
}
