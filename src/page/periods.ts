// Which time a period spans, and which work ended in it. All in UTC and in milliseconds, and pure.

import type { Attempt, Numbers } from "../reads.ts";
import { calendarDays } from "./delivery.ts";
import type { ENDS } from "./numbers.ts";

/** A number of days up to now, or two dates as YYYY-MM-DD, both included. */
export type Range = 1 | 7 | 30 | 90 | { readonly from: string; readonly to: string };
export type Interval = "hour" | "six" | "day" | "week";
/** `from` is part of it, `until` is not. */
export interface Period {
  readonly from: number;
  readonly until: number;
}
export interface Periods {
  readonly current: Period;
  /** As long as the current one, and ends where that begins. */
  readonly previous: Period;
}
export interface Completion {
  readonly attempt: Attempt;
  readonly end: (typeof ENDS)[number];
  readonly at: number;
}
export interface Cohort {
  readonly completions: readonly Completion[];
  /** Ended attempts whose end has no known time. They can belong to any period. */
  readonly undated: number;
  /** Attempts whose status doesn't tell whether they have ended. */
  readonly unknown: number;
  /** Older starts weren't read. Any of them can have ended in this period. */
  readonly older: boolean;
  readonly asOf: string;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LONGEST_DAYS = 90;
const STEPS: Readonly<Record<Interval, number>> = { hour: HOUR, six: 6 * HOUR, day: DAY, week: 7 * DAY };

/** The first moment of a date. Undefined when it isn't spelled so or the calendar doesn't have it. */
function midnightOf(date: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
  const at = Date.parse(`${date}T00:00:00.000Z`);
  // Read back, because some dates that don't exist are taken as later ones.
  return !Number.isNaN(at) && new Date(at).toISOString().startsWith(date) ? at : undefined;
}

function currentOf(range: Range, now: number): Period | undefined {
  if (range === 1) return { from: now + 1 - DAY, until: now + 1 };
  if (typeof range === "number") return calendarDays(range, now);
  const [from, last] = [midnightOf(range.from), midnightOf(range.to)];
  if (from === undefined || last === undefined || last < from || last - from >= LONGEST_DAYS * DAY) return undefined;
  return { from, until: last + DAY };
}

export function periodsOf(range: Range, now: number): Periods | undefined {
  if (Number.isNaN(new Date(now).getTime())) return undefined;
  const current = currentOf(range, now);
  if (!current) return undefined;
  const { from, until } = current;
  return { current, previous: { from: from - (until - from), until: from } };
}

const OVER: Readonly<Record<string, Completion["end"]>> = {
  delivered: "delivered",
  closed: "delivered",
  failed: "failed",
  cancelled: "cancelled",
  taken_over: "taken_over",
};
const UNFINISHED = new Set([
  "received",
  "triaging",
  "ready",
  "awaiting_type",
  "running",
  "paused",
  "parked_migration",
  "parked_runtime",
  "stopping",
]);

export function recordedEnd(attempt: Attempt) {
  const end = Object.hasOwn(OVER, attempt.status) ? OVER[attempt.status] : undefined;
  // A start that failed before its first stage has no step, so its start is also its end.
  const ended = attempt.movedAt ?? (end === "failed" && attempt.entries === undefined ? attempt.startedAt : undefined);
  const at = ended === undefined ? Number.NaN : Date.parse(ended);
  return { end, at };
}

export function endsIn({ attempts, older, asOf }: Numbers, period: Period): Cohort {
  const completions: Completion[] = [];
  let undated = 0;
  let unknown = 0;
  for (const attempt of attempts) {
    const { end, at } = recordedEnd(attempt);
    if (!end) {
      if (!UNFINISHED.has(attempt.status)) unknown += 1;
      continue;
    }
    if (Number.isNaN(at)) undated += 1;
    else if (at >= period.from && at < period.until) completions.push({ attempt, end, at });
  }
  return { completions, undated, unknown, older, asOf };
}

/** The period in steps from its first moment. The last one ends with the period. */
export function intervalsOf({ from, until }: Period, interval: Interval): readonly Period[] {
  const step = STEPS[interval];
  return Array.from({ length: Math.ceil((until - from) / step) }, (_, index) => ({
    from: from + index * step,
    until: Math.min(from + (index + 1) * step, until),
  }));
}
