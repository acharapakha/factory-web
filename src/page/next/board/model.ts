import type { Board } from "../../../reads.ts";
import type { BoardSnapshot } from "../../controller.ts";
import type { Decision } from "../../decisions.ts";
import { type Filter, filteredLanes, filterRows } from "../../filters.ts";
import { isId } from "../../ids.ts";
import type { Group, Lane, LaneRow, Lanes } from "../../lanes.ts";
import { busyFor } from "../../presses.ts";
import { currentWait, isPaused, looks, type StatusPresentation, takesStarts } from "../../view.ts";
import type { Need } from "../overview/summary.ts";

/** The ways to see the board's tickets. `list` is what the address says of the choice. */
export const layouts = [
  { list: "", name: "Board", icon: "board" },
  { list: "1", name: "List", icon: "list" },
  { list: "2", name: "Graph", icon: "graph" },
] as const;

// The address keeps its original batch numbers when the columns move.
export const batchLanes: readonly (Lane | "list")[] = [
  "queue",
  "progress",
  "attention",
  "delivered",
  "list",
  "taken_over",
  "blocked",
];
export const names = {
  attention: "Needs you",
  progress: "In progress",
  queue: "Next up",
  blocked: "Waits for another ticket",
  taken_over: looks.taken_over.word,
  delivered: "Done",
} satisfies Record<Lane, string>;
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

/** The same status for a board row in every layout. */
export function rowPresentation({ card, group }: LaneRow): StatusPresentation {
  return card?.presentation ?? { word: labels[group], tone: group === "ready" ? "green" : "grey" };
}

/** What to say of the attempts older than the ones shown. Nothing when none of them is open. */
export function olderNotice(shown: number, open: number | undefined): string | undefined {
  if (open === 0) return;
  if (open === undefined) return `This board shows ${shown} attempts. Whether others are still open is unknown.`;
  const [still, they] = open === 1 ? ["attempt is", "It isn't"] : ["attempts are", "They aren't"];
  return `${open} other ${still} still open. ${they} on this board, which shows ${shown}.`;
}

/** The decisions with no ticket on the board. Manual steps are only counted, any other one is a warning. */
export function unplacedOf(needs: readonly Pick<Need, "kind" | "item">[], rows: readonly Pick<LaneRow, "itemId">[]) {
  const unplaced = needs.filter(({ item }) => !item || !rows.some((r) => r.itemId === item));
  const steps = unplaced.filter((n) => n.kind === "Manual step").length;
  return { warns: unplaced.length > steps, steps };
}

export function openTicketsReason(older: boolean, openElsewhere: number | undefined) {
  if (openElsewhere === undefined && older) return "Older tickets may still be open.";
  if (openElsewhere)
    return openElsewhere === 1 ? "1 open ticket isn't loaded." : `${openElsewhere} open tickets aren't loaded.`;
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
  return coverage.queue?.current ?? !!(tracker && !tracker.source && queue.readAt !== undefined && !queue.failed);
}

export function canStart(row: LaneRow, board: Board, queue: BoardSnapshot["queue"], coverage: Lanes["coverage"]) {
  return (
    row.state !== "taken_over" &&
    takesStarts(board) &&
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

export const FULL_PLACES_NOTICE = "All places are taken. These tickets start by themselves as soon as a place is free.";

/** Explains once under Next up when ready tickets wait only for a free place. */
export function nextUpNotice(
  board: Board,
  rows: readonly LaneRow[],
  fresh: boolean,
  paused = false,
): string | undefined {
  const { admission } = board;
  if (!fresh || paused || !takesStarts(board) || admission?.mode !== "auto") return undefined;
  if (!rows.some((r) => r.lane === "queue" && r.group === "ready")) return undefined;
  const active = new Set<string>(admission.activeItemIds);
  const occupied = rows.filter(
    (r) =>
      r.itemId !== undefined &&
      active.has(r.itemId) &&
      r.lane === "progress" &&
      !isPaused(r.card) &&
      r.record !== undefined &&
      !currentWait(r.record) &&
      (r.agentWork?.state === "working" || r.agentWork?.state === "quiet"),
  ).length;
  return occupied >= admission.maxOpen ? FULL_PLACES_NOTICE : undefined;
}

export const statuses = {
  all: "All states",
  ...names,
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
      taken_over: Number(choices.batch5),
      blocked: Number(choices.batch6),
      older: choices.older === "1",
    },
    selected,
  );
  return { pages, matches, folded, query, priority, status, filtered };
}
