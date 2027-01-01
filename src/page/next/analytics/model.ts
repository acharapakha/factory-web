import type { Cost, Numbers } from "../../../reads.ts";
import { calendarDays } from "../../delivery.ts";
import { ENDS, endWord, failureCode, failureReason, sum, usd } from "../../numbers.ts";
import {
  type Completion,
  dateOf,
  endsIn,
  type Interval,
  intervalsOf,
  type Period,
  periodsOf,
  type Range,
} from "../../periods.ts";
import { comparisonOf, statisticsOf } from "../../statistics.ts";
import { looks } from "../../view.ts";
import { duration } from "./time.ts";

export const ranges = { 1: "24 hours", 7: "7 days", 30: "30 days", 90: "90 days", custom: "Custom dates" };
export const intervals = { hour: "Hourly", six: "6 hours", day: "Daily", week: "Weekly" };
const stamp = (at: number) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const day = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
export const periodLabel = ({ from, until }: Period, rolling: boolean) =>
  rolling
    ? `${day(from)} ${stamp(from)} – ${day(until - 1)} ${stamp(until - 1)}`
    : dateOf(from) === dateOf(until - 1)
      ? dateOf(from)
      : `${day(from)} – ${day(until - 1)}, ${dateOf(until - 1).slice(0, 4)}`;

type Choices = Readonly<Record<string, string>>;
export function selection({ range, from = "", to = "", interval }: Choices, now: number) {
  const choice: Range =
    range === "custom" ? { from, to } : range === "1" ? 1 : range === "30" ? 30 : range === "90" ? 90 : 7;
  const periods = periodsOf(choice, now);
  if (!periods) return;
  const days = Math.round((periods.current.until - periods.current.from) / 86_400_000);
  const steps: Interval[] =
    days === 1 ? ["hour", "six"] : days <= 7 ? ["day", "six"] : days <= 30 ? ["day", "week"] : ["week", "day"];
  const step = steps.find((s) => s === interval) ?? steps[0] ?? "day";
  const choices =
    typeof choice === "number"
      ? { range: String(choice), interval: step }
      : { range: "custom", from, to, interval: step };
  return { ...periods, choices, steps, step, rolling: choice === 1 };
}

export interface Figure {
  id: string;
  label: string;
  value: string;
  rows: readonly Completion[];
}

export const tokenCount = (tokens: bigint, partial: boolean) =>
  `${partial ? "At least " : ""}${tokens.toLocaleString("en-US")}`;

const UNKNOWN_COST: Cost = { usd: null, atMost: false, unpriced: 1 };

function figures(numbers: Numbers, period: Period, usage: ReturnType<typeof usageOf>, prefix: string) {
  const cohort = endsIn(numbers, period);
  const stats = statisticsOf(cohort);
  const rows = cohort.completions;
  const times = new Map(stats.timed.map((t) => [t.itemId, t.durationMs]));
  const timed = rows
    .filter((r) => times.has(r.attempt.itemId))
    .sort((a, b) => (times.get(b.attempt.itemId) ?? 0) - (times.get(a.attempt.itemId) ?? 0));
  const measured = rows.filter((r) => usage.get(r.attempt.itemId)?.tokens != null);
  const costRows = rows.filter(({ end }) => end !== "taken_over");
  const priced = costRows.filter((r) => usage.get(r.attempt.itemId)?.cost.usd != null);
  const tokens = measured.reduce((n, r) => n + BigInt(usage.get(r.attempt.itemId)?.tokens ?? 0), 0n);
  const gaps = rows.some((r) => usage.get(r.attempt.itemId)?.gaps);
  const partial = gaps || measured.length !== rows.length;
  const { older, undated, unknown } = stats.coverage;
  const money = sum([
    ...costRows.map((r) => usage.get(r.attempt.itemId)?.cost ?? UNKNOWN_COST),
    // An attempt that couldn't be placed can belong to this period, so the sum is only a part.
    ...(older || undated || unknown ? [UNKNOWN_COST] : []),
  ]);
  const missingPrices =
    costRows.some((r) => usage.get(r.attempt.itemId)?.cost.unpriced) || priced.length !== costRows.length;
  const make = (key: string, label: string, rows: readonly Completion[], value = String(rows.length)): Figure => ({
    id: prefix + key,
    label,
    rows,
    value,
  });
  const delivered = rows.filter((r) => r.end === "delivered");
  const failed = rows.filter((r) => r.end === "failed");
  const longest = stats.longest;
  const values = {
    delivered: make("delivered", "Delivered attempts", delivered),
    tickets: make("tickets", "Tickets delivered", delivered, String(stats.tickets)),
    median:
      stats.medianMs === undefined ? undefined : make("median", "Median delivery", timed, duration(stats.medianMs)),
    p90: stats.p90Ms === undefined ? undefined : make("p90", "90th percentile", timed, duration(stats.p90Ms)),
    longest:
      longest &&
      make(
        "longest",
        "Longest delivery",
        timed.filter((r) => r.attempt.itemId === longest.itemId),
        duration(longest.durationMs),
      ),
    failed: make("failed", "Failed", failed),
    cancelled: make(
      "cancelled",
      "Cancelled",
      rows.filter((r) => r.end === "cancelled"),
    ),
    taken_over: make(
      "taken_over",
      looks.taken_over.word,
      rows.filter((r) => r.end === "taken_over"),
    ),
    tokens: measured.length ? make("tokens", "Reported tokens", measured, tokenCount(tokens, partial)) : undefined,
    cost: money && make("cost", "Estimated cost", priced, usd(money)),
  };
  return { stats, rows, values, failed, partial, missingPrices, bound: money?.bound };
}
function usageOf({ spend }: Numbers) {
  return new Map(
    [...(spend?.tickets.flatMap((t) => t.tries) ?? []), ...(spend?.unlinked ?? [])].map((t) => [t.itemId, t]),
  );
}

/** Overview uses the same figures as the seven-day report. */
export function weekFigures(numbers: Numbers) {
  const week = calendarDays(7, Date.parse(numbers.asOf));
  const { values, stats, missingPrices, bound } = figures(numbers, week, usageOf(numbers), "");
  const { older, undated, unknown } = stats.coverage;
  const gaps = [
    older && "Older starts weren’t read. Some endings may be missing.",
    undated > 0 && "Some end times are missing. Those attempts are excluded.",
    unknown > 0 && "Some states are unknown. Those attempts are excluded.",
    stats.untimed > 0 && "Deliveries without usable start times are excluded from the median.",
    values.cost && !!numbers.spend?.omitted && "The spending report left out some tickets or starts.",
    values.cost && missingPrices && "Some prices are missing. Only priced runs count toward the estimate.",
  ].filter(Boolean);
  const cost = values.cost
    ? `${values.cost.label} ${values.cost.value}`
    : numbers.spend
      ? "Cost unknown · No finished attempt has a price"
      : "Cost unknown · Prices unavailable";
  return {
    delivered: values.delivered.value,
    median: values.median?.value,
    cost,
    gaps: gaps.join(" "),
    atMost: bound === "at_most" || bound === "about",
  };
}

export function report(numbers: Numbers, options: NonNullable<ReturnType<typeof selection>>, old: boolean) {
  const usage = usageOf(numbers);
  const now = figures(numbers, options.current, usage, "");
  const before = figures(numbers, options.previous, usage, "previous-");
  const { stats, rows } = now;
  const comparison =
    old || stats.coverage.unknown || before.stats.coverage.unknown ? undefined : comparisonOf(stats, before.stats);
  // The rolling window includes the millisecond of the answer.
  const complete = options.current.until <= Date.parse(numbers.asOf) + 1;
  const previous = comparison && {
    median: before.values.median,
    ...(complete && {
      ...before.values,
      tokens: now.partial || before.partial ? undefined : before.values.tokens,
      cost: now.bound === "exact" && before.bound === "exact" ? before.values.cost : undefined,
    }),
  };
  const change = comparison?.differenceMs;
  const percent = comparison?.percent;
  const tone = change === undefined || change === 0 ? "muted" : change < 0 ? "green" : "orange";
  const speed =
    change === undefined
      ? undefined
      : change === 0
        ? "Steady"
        : `${percent === undefined || Math.abs(percent) < 1 ? duration(Math.abs(change)) : `${Math.round(Math.abs(percent))}%`} ${change < 0 ? "faster" : "slower"}`;
  const trend =
    speed === undefined
      ? undefined
      : {
          id: "trend",
          label: "Median delivery · both periods",
          value: speed,
          rows: [...(now.values.median?.rows ?? []), ...(before.values.median?.rows ?? [])],
        };
  const ends = ENDS.filter((end) => end !== "taken_over" || now.values.taken_over.rows.length > 0);
  const columns = intervalsOf(options.current, options.step).map(({ from, until }, i) => {
    // The last 24 hours move with every answer, so only the place of a bar in them stays.
    const key = options.rolling ? i : from;
    const matches = rows.filter((r) => r.at >= from && r.at < until);
    const hourly = options.step === "hour" || options.step === "six";
    const tick = hourly ? stamp(from) : day(from);
    const label = hourly
      ? `${day(from)} ${tick} – ${stamp(until)}`
      : options.step === "week"
        ? periodLabel({ from, until }, false)
        : tick;
    const groups = ends.map((end) => {
      const rows = matches.filter((r) => r.end === end);
      return {
        word: looks[end].word,
        id: `${end}-${key}`,
        label: `${label} · ${endWord(end)}`,
        value: String(rows.length),
        rows,
      };
    });
    return { tick, groups, id: `bin-${key}`, label, value: String(matches.length), rows: matches };
  });
  const buckets = stats.buckets.map(({ fromMs, untilMs, deliveries }, i) => {
    const ids = new Set(deliveries.map((d) => d.itemId));
    const label =
      fromMs === 0 ? "Under 15m" : untilMs === undefined ? "30m or more" : `${fromMs / 60000} – <${untilMs / 60000}m`;
    return {
      id: `time-${i}`,
      label,
      value: String(deliveries.length),
      rows: rows.filter((r) => ids.has(r.attempt.itemId)),
    };
  });
  const failures = [...Map.groupBy(now.failed, (r) => failureCode(r.attempt))]
    .map(([code, rows]) => ({
      id: `failure-${code}`,
      label: failureReason(code),
      value: String(rows.length),
      rows,
    }))
    .sort((a, b) => b.rows.length - a.rows.length);
  const all = [
    ...Object.values(now.values),
    ...Object.values(previous ?? {}),
    trend,
    ...columns,
    ...columns.flatMap((c) => c.groups),
    ...buckets,
    ...failures,
  ];
  const drills = new Map(all.flatMap((f) => (f ? [[f.id, f] as const] : [])));
  return { ...now, previous, trend, tone, columns, buckets, failures, drills, usage };
}
export type Report = ReturnType<typeof report>;
