// Which time a period spans, and which work ended in it. Days are those where the browser is.

import type { Attempt, Numbers } from "../reads.ts";
import { calendarDays, dayStart } from "./delivery.ts";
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
  /** As many days as the current one, and ends where that begins. */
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
const daysIn = ({ from, until }: Period) => Math.round((until - from) / DAY);

/** The date where the browser is, as YYYY-MM-DD. */
export function dateOf(at: number): string {
  const day = new Date(at);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`;
}

/** The first moment of a date. Undefined when it isn't spelled so or the calendar doesn't have it. */
function midnightOf(date: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
  const at = Date.parse(`${date}T00:00:00.000`);
  // Read back, because some dates that don't exist are taken as later ones.
  return !Number.isNaN(at) && dateOf(at) === date ? at : undefined;
}

function currentOf(range: Range, now: number): Period | undefined {
  if (range === 1) return { from: now + 1 - DAY, until: now + 1 };
  if (typeof range === "number") return calendarDays(range, now);
  const [from, last] = [midnightOf(range.from), midnightOf(range.to)];
  if (from === undefined || last === undefined || last < from) return undefined;
  const period = { from, until: dayStart(last, 1) };
  return daysIn(period) > LONGEST_DAYS ? undefined : period;
}

export function periodsOf(range: Range, now: number): Periods | undefined {
  if (Number.isNaN(new Date(now).getTime())) return undefined;
  const current = currentOf(range, now);
  if (!current) return undefined;
  const { from } = current;
  const start = range === 1 ? from - DAY : dayStart(from, -daysIn(current));
  return { current, previous: { from: start, until: from } };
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
  const steps: Period[] = [];
  for (let at = from; at < until; ) {
    const next =
      interval === "hour" || interval === "six"
        ? at + (interval === "six" ? 6 : 1) * HOUR
        : dayStart(at, interval === "week" ? 7 : 1);
    steps.push({ from: at, until: Math.min(next, until) });
    at = next;
  }
  return steps;
}
