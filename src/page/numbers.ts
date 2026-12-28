// What the numbers of a project say. Pure, so it can be tested without a browser.
import { reasonText } from "@acharapakha/factory-client/words";
import type { Attempt, Cost, Numbers } from "../reads.ts";
import { stagesToShip } from "./path.ts";

export const SPANS = {
  days: { label: "Last 14 days", unit: "day", columns: 14, days: 1 },
  weeks: { label: "Last 8 weeks", unit: "week", columns: 8, days: 7 },
} as const;
export type Span = keyof typeof SPANS;

export const ENDS = ["delivered", "failed", "cancelled"] as const;
export type End = (typeof ENDS)[number];

/** Attempts that ended on one day or in one week. */
export interface Column extends Readonly<Record<End, number>> {
  readonly label: string;
  readonly total: number;
}
export interface Money {
  readonly cents: number;
  /** What it says about the real sum at list prices. */
  readonly bound: "exact" | "at_least" | "at_most" | "about";
}
export interface TicketCost {
  readonly itemId: string;
  readonly ticket: string;
  readonly title?: string;
  /** The attempt that delivered it, and all its other ones. Undefined when none of them has a price. */
  readonly delivering?: Money;
  readonly others?: Money;
  readonly total: Money;
  readonly tries: number;
}
export interface Duration {
  readonly itemId: string;
  readonly ticket: string;
  readonly title?: string;
  /** From the start of the attempt to its end. */
  readonly minutes: number;
}
export interface Reason {
  readonly code: string;
  readonly text: string;
  readonly count: number;
}
export interface Figures {
  readonly period: string;
  readonly columns: readonly Column[];
  readonly ends: Readonly<Record<End, number>>;
  readonly attempts: number;
  readonly tickets: number;
  /** Ended attempts whose end has no known time. They are in no number. */
  readonly undated: number;
  /** Older attempts that weren't looked at could have ended in this period. */
  readonly partial: boolean;
  /** Delivered changes: those that nothing sent back, those that something did, and those that can't be told. */
  readonly changes: { readonly straight: number; readonly returned: number; readonly unknown: number };
  /** How long each delivered attempt of the period took. */
  readonly durations: { readonly delivered: readonly Duration[]; readonly median?: number };
  /** Undefined when the costs can't be read. */
  readonly costs?: {
    readonly tickets: readonly TicketCost[];
    /** Tickets that were delivered in the period and have no price at all. */
    readonly unpriced: number;
    readonly median?: Money;
    /** What attempts cost that ended without a delivery, and how many of them have a price. */
    readonly lost?: Money;
    readonly lostPriced: number;
    readonly priceListDate: string;
  };
  readonly reasons: readonly Reason[];
}

const OVER: Readonly<Record<string, End>> = {
  delivered: "delivered",
  closed: "delivered",
  failed: "failed",
  cancelled: "cancelled",
};
const endOf = ({ status }: Attempt): End | undefined => (Object.hasOwn(OVER, status) ? OVER[status] : undefined);

const DATE = { day: "numeric", month: "short" } as const;
const date = (at: Date) => at.toLocaleDateString("en-GB", DATE);

/** The first moments of the columns, and of what follows the last one. Weeks begin on Monday, where the browser is. */
function edges(span: Span, now: number): Date[] {
  const { columns, days } = SPANS[span];
  const today = new Date(now);
  const back = span === "weeks" ? (today.getDay() + 6) % 7 : 0;
  // Counted in days of the calendar, because not each has 24 hours.
  return Array.from(
    { length: columns + 1 },
    (_, index) =>
      new Date(today.getFullYear(), today.getMonth(), today.getDate() - back + (index + 1 - columns) * days),
  );
}

export function sum(costs: readonly Cost[]): Money | undefined {
  const priced = costs.filter(({ usd }) => usd !== null);
  if (priced.length === 0) return undefined;
  return {
    // The contract gives whole cents.
    cents: priced.reduce((total, { usd }) => total + Math.round(Number(usd) * 100), 0),
    bound: boundOf(
      costs.some(({ usd, unpriced }) => usd === null || unpriced > 0),
      priced.some(({ atMost }) => atMost),
    ),
  };
}
const boundOf = (least: boolean, most: boolean): Money["bound"] =>
  least ? (most ? "about" : "at_least") : most ? "at_most" : "exact";

/** The middle value, or half of the two in the middle. Undefined without values. */
function middleOf(values: readonly number[]): number | undefined {
  const sorted = values.toSorted((a, b) => a - b);
  const half = sorted.length / 2;
  const [low, high] = [sorted[Math.ceil(half) - 1], sorted[Math.floor(half)]];
  return low === undefined || high === undefined ? undefined : (low + high) / 2;
}

function median(all: readonly Money[]): Money | undefined {
  const middle = middleOf(all.map((money) => money.cents));
  if (middle === undefined) return undefined;
  const has = (...bounds: Money["bound"][]) => all.some(({ bound }) => bounds.includes(bound));
  const bound = boundOf(has("at_least", "about"), has("at_most", "about"));
  const round = bound === "at_least" ? Math.floor : bound === "at_most" ? Math.ceil : Math.round;
  return { cents: round(middle), bound };
}

export const failureCode = (attempt: Attempt) => attempt.endReason?.split(":")[0] ?? "";
export const failureReason = (code: string) => (code === "" ? "No reason is recorded." : reasonText(code));

export function figuresOf({ attempts, older, spend }: Numbers, span: Span, now: number): Figures {
  const starts = edges(span, now);
  const [from, until] = [starts.at(0)?.getTime() ?? 0, starts.at(-1)?.getTime() ?? 0];
  const inPeriod: { readonly attempt: Attempt; readonly end: End; readonly at: number }[] = [];
  let undated = 0;
  for (const attempt of attempts) {
    const end = endOf(attempt);
    if (!end) continue;
    // A start that failed before its first stage has no step, so its start is also its end.
    const ended =
      attempt.movedAt ?? (end === "failed" && attempt.entries === undefined ? attempt.startedAt : undefined);
    const at = ended === undefined ? Number.NaN : Date.parse(ended);
    if (Number.isNaN(at)) undated += 1;
    else if (at >= from && at < until) inPeriod.push({ attempt, end, at });
  }
  const count = (end: End, among = inPeriod) => among.filter((each) => each.end === end).length;
  const columns = starts.slice(0, -1).map((start, index): Column => {
    const next = starts[index + 1]?.getTime() ?? 0;
    const own = inPeriod.filter(({ at }) => at >= start.getTime() && at < next);
    return {
      label: date(start),
      delivered: count("delivered", own),
      failed: count("failed", own),
      cancelled: count("cancelled", own),
      total: own.length,
    };
  });

  const changes = { straight: 0, returned: 0, unknown: 0 };
  for (const { attempt, end } of inPeriod) {
    // Research ends with a report, which nothing can send back in this way.
    if (end !== "delivered" || attempt.kind === "research") continue;
    const stages = stagesToShip(attempt.kind);
    const { entries } = attempt;
    if (stages === undefined || entries === undefined || entries < stages) changes.unknown += 1;
    else if (entries === stages) changes.straight += 1;
    else changes.returned += 1;
  }

  const byReason = new Map<string, number>();
  for (const { attempt, end } of inPeriod) {
    if (end !== "failed") continue;
    // What follows a colon names the check or the run, so it would split one reason into many.
    const code = failureCode(attempt);
    byReason.set(code, (byReason.get(code) ?? 0) + 1);
  }
  const reasons = [...byReason]
    .map(([code, count]) => ({ code, text: failureReason(code), count }))
    .toSorted((a, b) => b.count - a.count || a.code.localeCompare(b.code));

  const last = attempts.at(-1);
  return {
    period: `${date(new Date(from))} to ${date(new Date(now))}`,
    columns,
    ends: { delivered: count("delivered"), failed: count("failed"), cancelled: count("cancelled") },
    attempts: inPeriod.length,
    tickets: new Set(inPeriod.map(({ attempt }) => attempt.ticket)).size,
    undated,
    partial: older && last !== undefined && Date.parse(last.startedAt) >= from,
    changes,
    durations: durationsOf(inPeriod),
    ...(spend && { costs: costsOf(spend, inPeriod) }),
    reasons,
  };
}

function durationsOf(
  inPeriod: readonly { readonly attempt: Attempt; readonly end: End; readonly at: number }[],
): Figures["durations"] {
  const delivered = inPeriod.flatMap(({ attempt: { itemId, ticket, title, startedAt }, end, at }): Duration[] => {
    const took = at - Date.parse(startedAt);
    // The clocks of two programs can differ, so an end can seem to be before its start.
    if (end !== "delivered" || !(took >= 0)) return [];
    return [{ itemId, ticket, ...(title !== undefined && { title }), minutes: Math.round(took / 60_000) }];
  });
  const middle = middleOf(delivered.map(({ minutes }) => minutes));
  return { delivered, ...(middle !== undefined && { median: Math.round(middle) }) };
}

function costsOf(
  { tickets, priceListDate }: NonNullable<Numbers["spend"]>,
  inPeriod: readonly { readonly attempt: Attempt; readonly end: End }[],
): NonNullable<Figures["costs"]> {
  const byItem = new Map(tickets.flatMap((ticket) => ticket.tries.map(({ itemId }) => [itemId, ticket] as const)));
  const shown: TicketCost[] = [];
  const seen = new Set<object>();
  let unpriced = 0;
  for (const { attempt, end } of inPeriod) {
    if (end !== "delivered") continue;
    const ticket = byItem.get(attempt.itemId);
    if (ticket && seen.has(ticket)) continue;
    if (ticket) seen.add(ticket);
    const tries = ticket?.tries ?? [];
    // The sum of rounded attempts can differ by some cents.
    const total = ticket && sum([ticket.total]);
    if (!total) {
      unpriced += 1;
      continue;
    }
    const delivering = sum(tries.filter(({ itemId }) => itemId === attempt.itemId).map(({ cost }) => cost));
    const others = sum(tries.filter(({ itemId }) => itemId !== attempt.itemId).map(({ cost }) => cost));
    shown.push({
      itemId: attempt.itemId,
      ticket: attempt.ticket,
      ...(attempt.title !== undefined && { title: attempt.title }),
      ...(delivering && { delivering }),
      ...(others && { others }),
      total,
      tries: tries.length,
    });
  }
  const lost = inPeriod.flatMap(({ attempt, end }) => {
    if (end === "delivered") return [];
    const cost = byItem.get(attempt.itemId)?.tries.find(({ itemId }) => itemId === attempt.itemId)?.cost;
    return [cost ?? { usd: null, atMost: false, unpriced: 1 }];
  });
  const middle = median(shown.map(({ total }) => total));
  const lostSum = sum(lost);
  return {
    tickets: shown,
    unpriced,
    ...(middle && { median: middle }),
    ...(lostSum && { lost: lostSum }),
    lostPriced: lost.filter(({ usd }) => usd !== null).length,
    priceListDate,
  };
}

const BOUNDS = { exact: "", at_least: "at least ", at_most: "at most ", about: "about " } as const;
export const usd = ({ cents, bound }: Money): string =>
  `${BOUNDS[bound]}$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function attemptCost(cost: Cost): string | undefined {
  const money = sum([cost]);
  return money && usd(money).replace(/^./, (first) => first.toUpperCase());
}

export const counted = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;
