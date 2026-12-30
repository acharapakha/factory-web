import type { Board, Numbers } from "../../../reads.ts";
import { type BoardSnapshot, type Counted, numbersAreOld } from "../../controller.ts";
import type { Decision } from "../../decisions.ts";
import { type Filter, filteredLanes, filterRows } from "../../filters.ts";
import { isId } from "../../ids.ts";
import type { Group, Lane, LaneRow, Lanes } from "../../lanes.ts";
import { busyFor } from "../../presses.ts";
import { ENDED, hasRoom, looks } from "../../view.ts";
import type { Need } from "../overview/summary.ts";

/** The ways to see the board's tickets. `list` is what the address says of the choice. */
export const layouts = [
  { list: "", name: "Board", icon: "board" },
  { list: "1", name: "List", icon: "list" },
  { list: "2", name: "Graph", icon: "graph" },
] as const;

// The address keeps its original batch numbers when the columns move.
export const batchLanes: readonly Lane[] = ["queue", "progress", "attention", "delivered"];
export const names = { queue: "Queue", progress: "In progress", attention: "Needs you", delivered: "Delivered" };
export const labels: Record<Group, string> = {
  started_problem: "Outside the factory",
  ready: "Ready",
  was_ready: "Previously ready",
  blocked: "Blocked",
  failed: "Failed",
  past_failure: "Earlier failure",
  cancelled: "Cancelled",
  taken_over: looks.taken_over.word,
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

const isDelivered = (status: string) => status === "delivered" || status === "closed";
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

function deliveredIn(board: Pick<Board, "asOf" | "items">, full: Numbers) {
  const loaded = board.items.map(({ ticket, status }) => ({
    itemId: status.itemId,
    ticket: ticket.key,
    status: status.status,
  }));
  const [first, second] =
    Date.parse(full.asOf) > Date.parse(board.asOf) ? [loaded, full.attempts] : [full.attempts, loaded];
  const byId = new Map<string, { ticket: string; status: string }>();
  for (const { itemId, ticket, status } of first) byId.set(itemId, { ticket, status });
  for (const { itemId, ticket, status } of second) {
    const previous = byId.get(itemId);
    if (!previous || !ENDED.includes(previous.status) || ENDED.includes(status)) byId.set(itemId, { ticket, status });
  }
  const delivered = new Set<string>();
  const uncertain: string[] = [];
  for (const { ticket, status } of byId.values()) {
    if (isDelivered(status)) delivered.add(ticket);
    else if (!ENDED.includes(status) && !UNFINISHED.has(status)) uncertain.push(ticket);
  }
  const unknown = uncertain.some((ticket) => !delivered.has(ticket));
  return { total: delivered.size, unknown, older: full.older };
}

export function openTicketsReason(older: boolean, openElsewhere: number | undefined) {
  if (openElsewhere === undefined && older) return "Older tickets may still be open.";
  if (openElsewhere)
    return openElsewhere === 1 ? "1 open ticket isn't loaded." : `${openElsewhere} open tickets aren't loaded.`;
}

/** What the heading of a lane says of its total. */
export function laneCount(
  lane: Lane,
  {
    board,
    all,
    matches,
    filtered,
    priority,
    numbers,
    now,
    fresh,
    incomplete,
    unplaced,
  }: {
    board: Pick<Board, "asOf" | "items">;
    all: Lanes;
    matches: readonly LaneRow[];
    filtered: boolean;
    priority: string;
    numbers: Counted;
    now: number;
    fresh: boolean;
    incomplete: boolean;
    unplaced: boolean;
  },
) {
  const deliveries = lane === "delivered" && !filtered;
  const full =
    deliveries && numbers.state === "read" && !numbersAreOld(numbers, now)
      ? deliveredIn(board, numbers.numbers)
      : undefined;
  const total = deliveries
    ? (full?.total ??
      new Set(board.items.flatMap(({ ticket, status }) => (isDelivered(status.status) ? [ticket.key] : []))).size)
    : matches.filter((r) => r.lane === lane && r.group !== "cancelled" && r.group !== "past_failure").length;

  function reason() {
    if (!fresh) return "The board is out of date.";
    const {
      work: { older, openElsewhere },
      queue,
    } = all.coverage;
    // Only the tracker knows priorities, even for tickets already on the board.
    const tracker =
      queue?.current && queue.complete
        ? undefined
        : "The tracker's list is out of date or incomplete, so there may be more.";
    if (priority && tracker) return tracker;
    if (lane === "delivered") {
      if (full?.older ?? older) return "Older deliveries may be missing.";
    } else {
      const missing = openTicketsReason(older, openElsewhere);
      if (missing) return missing;
    }
    if (lane === "progress" || lane === "delivered") {
      if (full?.unknown ?? all.rows.some((r) => r.group === "unknown")) return "Some tickets have an unknown state.";
    }
    if (lane === "attention") {
      if (unplaced) return "Some decisions have no ticket on this board.";
      if (incomplete) return "Some decisions may be missing.";
    }
    if (lane === "queue" || lane === "progress") return tracker;
  }
  return { total, reason: reason() };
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
    row.state !== "taken_over" &&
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
  taken_over: looks.taken_over.word,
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
  const filter = { query, status };
  const matches = filterRows(rows, filter);
  const folded = matches.filter((row) => row.folded);
  const pages = filteredLanes(
    { ...all, rows: rows.filter((row) => !row.folded) },
    filter,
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
  return { pages, matches, folded, query, priority, status, filtered };
}
