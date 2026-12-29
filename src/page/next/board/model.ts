import type { Board, Numbers } from "../../../reads.ts";
import type { BoardSnapshot, Counted } from "../../controller.ts";
import type { Decision } from "../../decisions.ts";
import { type Filter, filteredLanes, filterRows } from "../../filters.ts";
import { isId } from "../../ids.ts";
import type { Group, Lane, LaneRow, Lanes } from "../../lanes.ts";
import { busyFor } from "../../presses.ts";
import { hasRoom } from "../../view.ts";
import type { Need } from "../overview/summary.ts";

/** The ways to see the board's tickets. `list` is what the address says of the choice. */
export const layouts = [
  { list: "", name: "Board", icon: "board" },
  { list: "1", name: "List", icon: "list" },
  { list: "2", name: "Graph", icon: "graph" },
] as const;

export const names = { queue: "Queue", progress: "In progress", attention: "Needs you", delivered: "Delivered" };
export const labels: Record<Group, string> = {
  started_problem: "Outside the factory",
  ready: "Ready",
  was_ready: "Previously ready",
  blocked: "Blocked",
  failed: "Failed",
  cancelled: "Cancelled",
  unknown: "State unknown",
  working: "Working",
  waiting: "Waiting",
  approval: "Approval",
  needs_you: "Needs you",
  stuck: "Stuck",
  delivered: "Delivered",
};

/** What to say of the attempts older than the ones shown. Nothing when none of them is open. */
export function olderNotice(shown: number, open: number | undefined): string | undefined {
  if (open === 0) return;
  if (open === undefined)
    return `This board shows the latest ${shown} attempts. Whether older ones are still open is unknown.`;
  const [still, they] = open === 1 ? ["attempt is", "It isn't"] : ["attempts are", "They aren't"];
  return `${open} older ${still} still open. ${they} on this board, which shows the latest ${shown}.`;
}

/** The decisions with no ticket on the board. Manual steps are only counted, any other one is a warning. */
export function unplacedOf(needs: readonly Pick<Need, "kind" | "item">[], rows: readonly Pick<LaneRow, "itemId">[]) {
  const unplaced = needs.filter(({ item }) => !item || !rows.some((r) => r.itemId === item));
  const steps = unplaced.filter((n) => n.kind === "Manual step").length;
  return { warns: unplaced.length > steps, steps };
}

/** Whether a lane may hold more than its number says. */
export function partialLane(
  lane: Lane,
  {
    coverage,
    fresh,
    unknown,
    incomplete,
    unplaced,
  }: { coverage: Lanes["coverage"]; fresh: boolean; unknown: boolean; incomplete: boolean; unplaced: boolean },
) {
  return (
    !fresh ||
    coverage.work.older ||
    ((lane === "progress" || lane === "delivered") && unknown) ||
    (lane === "attention" && (incomplete || unplaced)) ||
    // Both hold tickets that only the tracker knows of.
    ((lane === "queue" || lane === "progress") && (!coverage.queue?.current || !coverage.queue.complete))
  );
}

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

function deliveredIn(all: Lanes, { attempts, older }: Numbers) {
  const loaded = new Set<string>();
  const latest = new Map<string, { readonly at: number; readonly delivered: boolean }>();
  let unknown = false;
  const take = (key: string, startedAt: string, state: "delivered" | "open" | "lost" | "unknown", shown = false) => {
    if (state === "unknown") unknown = true;
    if (state === "lost") return;
    const at = Date.parse(startedAt);
    const known = latest.get(key);
    if (!known || (shown ? at >= known.at : at > known.at)) latest.set(key, { at, delivered: state === "delivered" });
  };
  for (const row of all.rows) {
    if (row.card) {
      loaded.add(row.card.itemId);
      const delivered = row.lane === "delivered";
      const state = delivered
        ? "delivered"
        : row.state === "failed" || row.state === "cancelled"
          ? "lost"
          : row.group === "unknown"
            ? "unknown"
            : "open";
      take(row.key, row.card.startedAt, state, delivered);
    }
    for (const card of row.history) {
      loaded.add(card.itemId);
      take(row.key, card.startedAt, card.state === "delivered" ? "delivered" : "lost");
    }
  }
  for (const { itemId, ticket, startedAt, status } of attempts) {
    if (loaded.has(itemId)) continue;
    const state =
      status === "delivered" || status === "closed"
        ? "delivered"
        : status === "failed" || status === "cancelled"
          ? "lost"
          : UNFINISHED.has(status)
            ? "open"
            : "unknown";
    take(ticket, startedAt, state);
  }
  let total = 0;
  for (const { delivered } of latest.values()) if (delivered) total += 1;
  return { total, partial: older || unknown };
}

const FRESH_NUMBERS_MS = 60_000;
const countText = (total: number, partial: boolean) => (partial ? (total ? `${total}+` : "?") : String(total));

/** What the heading of a lane says of its total. */
export function laneCount(
  lane: Lane,
  {
    all,
    total,
    filtered,
    numbers,
    now,
    fresh,
    incomplete,
    unplaced,
  }: {
    all: Lanes;
    total: number;
    filtered: boolean;
    numbers: Counted;
    now: number;
    fresh: boolean;
    incomplete: boolean;
    unplaced: boolean;
  },
): string {
  if (lane === "delivered" && !filtered && all.coverage.work.older && numbers.state === "read") {
    const counted = deliveredIn(all, numbers.numbers);
    const stale = numbers.failed || now - Date.parse(numbers.numbers.asOf) > FRESH_NUMBERS_MS;
    return countText(counted.total, !fresh || stale || counted.partial);
  }
  const unknown = all.rows.some((r) => r.group === "unknown");
  return countText(total, partialLane(lane, { coverage: all.coverage, fresh, unknown, incomplete, unplaced }));
}

/** Since when the oldest open approval or question of an item waits. */
export function waitOf(decisions: readonly Decision[], itemId: string): string | undefined {
  return decisions
    .flatMap((d) => (d.itemId === itemId && (d.kind === "approval" || d.kind === "question") ? (d.since ?? []) : []))
    .toSorted((a, b) => Date.parse(a) - Date.parse(b))[0];
}

export function trackerOf(board: Board, { queue }: BoardSnapshot["queue"]) {
  return queue?.projectId === board.projectId ? queue : undefined;
}

export function startWarning(row: LaneRow, board: Board, queue: BoardSnapshot["queue"]) {
  const answer = trackerOf(board, queue)?.answer;
  if (!answer?.list.tickets.some((t) => t.key === row.key && t.state === "started")) return;
  return row.card?.at && Date.parse(answer.at) < Date.parse(row.card.at)
    ? "The queue was read before this attempt failed. Sync first."
    : "In progress in the tracker";
}

function queueAllows(board: Board, queue: BoardSnapshot["queue"], coverage: Lanes["coverage"]) {
  const tracker = trackerOf(board, queue);
  return coverage.queue?.current ?? !!(tracker && !tracker.source && !queue.failed);
}

export function canStart(row: LaneRow, board: Board, queue: BoardSnapshot["queue"], coverage: Lanes["coverage"]) {
  return (
    hasRoom(board) &&
    queueAllows(board, queue, coverage) &&
    (!row.tracker || row.tracker.state === "ready") &&
    !startWarning(row, board, queue)
  );
}

export function startButton(
  row: LaneRow,
  board: Board,
  { queue, sent }: Pick<BoardSnapshot, "queue" | "sent">,
  coverage: Lanes["coverage"],
  fresh: boolean,
) {
  const restart = row.group === "failed" || (row.group === "cancelled" && row.tracker?.state === "ready");
  if (!fresh || (row.group !== "ready" && !restart) || !isId(row.key) || !canStart(row, board, queue, coverage)) return;
  const action = row.group === "ready" ? ({ kind: "start", ticket: row.key } as const) : row.card?.start;
  return action && { action, disabled: busyFor(sent, row.key)(action) };
}

export function startOf(...args: Parameters<typeof startButton>) {
  const button = startButton(...args);
  return button && !button.disabled ? button.action : undefined;
}

export const statuses = {
  all: "All states",
  ...names,
  blocked: "Blocked",
  paused: "Paused",
  stopped: "Stopped",
  failed: "Failed",
  cancelled: "Cancelled",
  unknown: "Unknown",
} satisfies Record<Filter["status"], string>;
export const priorities = {
  urgent: "Urgent",
  high: "High",
  medium: "Medium",
  low: "Low",
  none: "No priority",
} satisfies Record<NonNullable<LaneRow["priority"]>, string>;

export function resultsOf(all: Lanes, choices: Readonly<Record<string, string>>, selected?: string) {
  const status = (Object.keys(statuses) as Filter["status"][]).find((k) => k === choices.filter) ?? "all";
  const priority = Object.keys(priorities).find((k) => k === choices.priority) ?? "";
  const query = choices.q ?? "";
  const filtered = !!(query || status !== "all" || priority);
  const rows = priority ? all.rows.filter((r) => r.priority === priority) : all.rows;
  const pages = filteredLanes(
    { ...all, rows },
    { query, status },
    {
      queue: Number(choices.batch0),
      progress: Number(choices.batch1),
      attention: Number(choices.batch2),
      delivered: Number(choices.batch3),
      list: Number(choices.batch4),
      older: choices.older === "1",
    },
    selected,
  );
  const matches = filterRows(rows, { query, status });
  return { pages, matches, query, priority, status, filtered };
}
