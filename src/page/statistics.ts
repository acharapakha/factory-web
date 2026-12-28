// How long the delivered attempts of a period took, and which of them gave each number. In milliseconds, and pure.
import type { Cohort, Completion } from "./periods.ts";

/** One delivered attempt. */
export interface Delivery {
  readonly itemId: string;
  readonly ticket: string;
  readonly title?: string;
  readonly kind?: string;
  /** When it ended. */
  readonly at: number;
  /** From its start to its end. Absent when the start can't be read or is after the end. */
  readonly durationMs?: number;
}
export type TimedDelivery = Delivery & { readonly durationMs: number };
/** One bar of the distribution. `fromMs` is part of it, `untilMs` is not. The last one has no upper bound. */
export interface Bucket {
  readonly fromMs: number;
  readonly untilMs?: number;
  readonly deliveries: readonly TimedDelivery[];
}
export interface Statistics {
  /** One per delivered attempt, in the order of the cohort. */
  readonly deliveries: readonly Delivery[];
  /** Those with a duration. All numbers about time come from these. */
  readonly timed: readonly TimedDelivery[];
  /** Delivered attempts without a usable duration. */
  readonly untimed: number;
  /** Distinct ticket keys among the deliveries. */
  readonly tickets: number;
  /** What the cohort couldn't see or tell. */
  readonly coverage: Pick<Cohort, "undated" | "unknown" | "older" | "asOf">;
  readonly meanMs?: number;
  readonly medianMs?: number;
  /** By nearest rank. Absent below five measured durations. */
  readonly p90Ms?: number;
  /** The first of the longest ones. */
  readonly longest?: TimedDelivery;
  readonly buckets: readonly [Bucket, Bucket, Bucket, Bucket];
}
/** How the current median differs from the previous one. */
export interface Comparison {
  readonly differenceMs: number;
  /** Of the previous median. Absent when that is zero. */
  readonly percent?: number;
}

const MINUTE = 60_000;
/** Fewer measurements say too little for a high percentile or a trend. */
const ENOUGH = 5;

function deliveryOf({ attempt: { itemId, ticket, title, kind, startedAt }, at }: Completion): Delivery {
  const took = at - Date.parse(startedAt);
  return {
    itemId,
    ticket,
    ...(title !== undefined && { title }),
    ...(kind !== undefined && { kind }),
    at,
    // The clocks of two programs can differ, so an end can seem to be before its start.
    ...(took >= 0 && { durationMs: took }),
  };
}

const isTimed = (delivery: Delivery): delivery is TimedDelivery => delivery.durationMs !== undefined;

function timesOf(
  timed: readonly TimedDelivery[],
): Pick<Statistics, "meanMs" | "medianMs" | "p90Ms" | "longest"> | undefined {
  const sorted = timed.map(({ durationMs }) => durationMs).toSorted((a, b) => a - b);
  const count = sorted.length;
  const low = sorted[Math.ceil(count / 2) - 1];
  const high = sorted[Math.floor(count / 2)];
  if (low === undefined || high === undefined) return undefined;
  const p90 = count >= ENOUGH ? sorted[Math.ceil(0.9 * count) - 1] : undefined;
  return {
    meanMs: sorted.reduce((sum, each) => sum + each, 0) / count,
    medianMs: (low + high) / 2,
    ...(p90 !== undefined && { p90Ms: p90 }),
    longest: timed.reduce((longest, each) => (each.durationMs > longest.durationMs ? each : longest)),
  };
}

function bucketOf(timed: readonly TimedDelivery[], fromMs: number, untilMs?: number): Bucket {
  return {
    fromMs,
    ...(untilMs !== undefined && { untilMs }),
    deliveries: timed.filter(
      ({ durationMs }) => durationMs >= fromMs && (untilMs === undefined || durationMs < untilMs),
    ),
  };
}

export function statisticsOf({ completions, undated, unknown, older, asOf }: Cohort): Statistics {
  const deliveries = completions.filter(({ end }) => end === "delivered").map(deliveryOf);
  const timed = deliveries.filter(isTimed);
  return {
    deliveries,
    timed,
    untimed: deliveries.length - timed.length,
    tickets: new Set(deliveries.map(({ ticket }) => ticket)).size,
    coverage: { undated, unknown, older, asOf },
    ...timesOf(timed),
    buckets: [
      bucketOf(timed, 0, 15 * MINUTE),
      bucketOf(timed, 15 * MINUTE, 20 * MINUTE),
      bucketOf(timed, 20 * MINUTE, 30 * MINUTE),
      bucketOf(timed, 30 * MINUTE),
    ],
  };
}

/** The median to compare. Undefined when the sample is small or misses anything that could change it. */
const comparable = ({ timed, untimed, coverage: { undated, older }, medianMs }: Statistics): number | undefined =>
  timed.length >= ENOUGH && untimed === 0 && undated === 0 && !older ? medianMs : undefined;

export function comparisonOf(current: Statistics, previous: Statistics): Comparison | undefined {
  const now = comparable(current);
  const before = comparable(previous);
  if (now === undefined || before === undefined) return undefined;
  const differenceMs = now - before;
  return { differenceMs, ...(before > 0 && { percent: (differenceMs / before) * 100 }) };
}
