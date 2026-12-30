// Which runs the board knows of, and what waits. Pure, like view.ts.

import { isMerged } from "@acharapakha/factory-client/words";
import type { Board } from "../reads.ts";
import { openElsewhere } from "./queue-view.ts";
import { FINISHED, knownTasks, WAITING, WAITS_FOR_ANSWER, WORKING, workingRun } from "./run-state.ts";
import { currentWait, itemOf, OVER, untold } from "./view.ts";

export { PREPARING, WORKING } from "./run-state.ts";

type Row = Board["items"][number];

/** What both a run and a waiting item say of their ticket. */
interface Place {
  readonly itemId: string;
  readonly ticket: string;
  readonly title?: string;
  readonly stage?: string;
}
export interface RunRow extends Place {
  readonly assignmentId: string;
  readonly runId: string;
  readonly taskState: string;
  readonly phase: string;
  readonly taskFailure?: string;
  readonly runFailure?: string;
}
/** A wait that nobody has to end. */
export interface AutomatedWait extends Place {
  readonly kind: "checks" | "code_host" | "run_slot" | "main_repair";
  readonly reason?: string;
}
/** An item that waits, where no known run accounts for it. */
export interface HeldItem extends Place {
  readonly status: string;
  /** As recorded, also a code that this program doesn't know. */
  readonly wait?: { readonly kind: string; readonly reason?: string };
}
export interface Runs {
  readonly running: readonly RunRow[];
  /** What waits for somebody: runs, and items that need a person where no waiting run accounts for it. */
  readonly waiting: readonly (RunRow | HeldItem)[];
  readonly other: readonly RunRow[];
  readonly automated: readonly AutomatedWait[];
  readonly held: readonly HeldItem[];
  readonly fresh: boolean;
  /** Only then are the running runs all there are. */
  readonly complete: boolean;
  /** Items whose tasks are unknown or not all listed. */
  readonly unlisted: readonly string[];
}

/** In these an item waits before or between its runs. */
const RESTING = ["received", "triaging", "ready", "awaiting_type", "paused", "parked_migration", "parked_runtime"];

const placeOf = ({ ticket, status: { itemId, stage } }: Row): Place => ({
  itemId,
  ticket: ticket.key,
  ...(ticket.title !== undefined && { title: ticket.title }),
  ...(stage && { stage: stage.stageId }),
});

type Group = "running" | "waiting" | "other";
function groupOf({ status: { status }, progress }: Row, taskState: string, phase: string): Group {
  if (status === "running" && workingRun(taskState, phase)) return "running";
  if (OVER.includes(status) || isMerged(progress) || FINISHED.includes(taskState)) return "other";
  return WAITING.includes(phase) || taskState === WAITS_FOR_ANSWER || (status === "paused" && WORKING.includes(phase))
    ? "waiting"
    : "other";
}

/** Each run once, also when more than one assignment holds it. The one that runs now counts before a retained one. */
function runRows(items: Board["items"]) {
  const found = new Map<string, { readonly group: Group; readonly rank: number; readonly run: RunRow }>();
  for (const row of items) {
    const { status, tasks } = row.status;
    if (tasks.variant !== "known") continue;
    for (const { assignmentId, state, failureReason, run } of tasks.items) {
      if (!run) continue;
      const group = groupOf(row, state, run.phase);
      const current = status === "running" && state === "running";
      const rank = (current ? 0 : 3) + ["running", "waiting", "other"].indexOf(group);
      const known = found.get(run.runId);
      if (known && known.rank <= rank) continue;
      found.set(run.runId, {
        group,
        rank,
        run: {
          ...placeOf(row),
          assignmentId,
          runId: run.runId,
          taskState: state,
          phase: run.phase,
          ...(failureReason !== undefined && { taskFailure: failureReason }),
          ...(run.failureReason !== undefined && { runFailure: run.failureReason }),
        },
      });
    }
  }
  const of = (wanted: Group) => [...found.values()].flatMap(({ group, run }) => (group === wanted ? [run] : []));
  return { running: of("running"), waiting: of("waiting"), other: of("other") };
}

/** Whether an item without a recorded wait still waits, when none of its runs is at work or asks. */
function rests({ status: { status, stage, tasks }, progress }: Row): boolean {
  if (OVER.includes(status) || isMerged(progress)) return false;
  const known = tasks.variant === "known" ? tasks.items : [];
  return (
    RESTING.includes(status) ||
    known.some(({ state, run }) => !run && !FINISHED.includes(state)) ||
    // A finished brief waits for its owner to choose a direction.
    (stage?.stageId === "brief" && known.some(({ run }) => run?.phase === "completed"))
  );
}

export function runsOf(board: Board, fresh: boolean): Runs {
  const runs = runRows(board.items);
  const automated: AutomatedWait[] = [];
  const held: HeldItem[] = [];
  const asking: HeldItem[] = [];
  const asOf = Date.parse(board.asOf);
  for (const row of board.items) {
    const { itemId, status } = row.status;
    const wait = currentWait(row);
    const on = (rows: readonly RunRow[]) => rows.some((run) => run.itemId === itemId);
    const item: HeldItem = { ...placeOf(row), status, ...(wait && { wait }) };
    const hold = () => held.push(item);
    const over = OVER.includes(status) || isMerged(row.progress);
    if (!over && itemOf(board, itemId, asOf, fresh).card?.state === "needs_you") {
      // A run at work doesn't answer for it: the question can be newer than what was read of the run.
      if (!on(runs.waiting)) asking.push(item);
      continue;
    }
    switch (wait?.kind) {
      case "checks":
      case "code_host":
      case "run_slot":
      case "main_repair":
        automated.push({
          ...placeOf(row),
          kind: wait.kind as AutomatedWait["kind"],
          ...(wait.reason !== undefined && { reason: wait.reason }),
        });
        break;
      case "resume":
        // It says neither who stopped a run nor when. A run that is known to wait stands for it.
        if (!on(runs.waiting)) hold();
        break;
      case undefined:
        if (!on(runs.running) && !on(runs.waiting) && rests(row)) hold();
        break;
      default:
        // Nothing tells whether a known run accounts for a code that is new here.
        hold();
    }
  }
  const open = board.items.filter(({ status }) => !OVER.includes(status.status));
  const unlisted = open.flatMap(({ status: { itemId, tasks } }) =>
    tasks.variant !== "known" || tasks.omitted > 0 ? [itemId] : [],
  );
  const complete =
    fresh &&
    openElsewhere(board) === 0 &&
    unlisted.length === 0 &&
    open.every((row) => row.status.status !== "unknown" && !untold(row, asOf) && knownTasks(row.status));
  return { ...runs, waiting: [...runs.waiting, ...asking], automated, held, fresh, complete, unlisted };
}
