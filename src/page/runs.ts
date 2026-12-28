// Which runs the board knows of, and what waits. Pure, like view.ts.

import { isMerged } from "@acharapakha/factory-client/words";
import type { Board } from "../reads.ts";
import { openElsewhere } from "./queue-view.ts";
import { OVER, untold, waiting } from "./view.ts";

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
  readonly kind: "checks" | "code_host" | "run_slot";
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
  /** Runs that wait for somebody. */
  readonly waiting: readonly RunRow[];
  readonly other: readonly RunRow[];
  readonly automated: readonly AutomatedWait[];
  readonly held: readonly HeldItem[];
  readonly fresh: boolean;
  /** Only then are the running runs all there are. */
  readonly complete: boolean;
  /** Items whose tasks are unknown or not all listed. */
  readonly unlisted: readonly string[];
}

/** The phase is kept beside the count: preparing a workspace is not yet a turn. */
export const PREPARING = ["requested", "admitting", "provisioning"];
export const WORKING = ["in_turn", "idle", "recovering", ...PREPARING, "attached"];
const ASKING = ["awaiting_input", "awaiting_approval", "stopped"];
const FINISHED = ["done", "failed", "cancelled"];
/** In these an item waits before or between its runs. */
const RESTING = ["received", "triaging", "ready", "awaiting_type", "paused", "parked_migration", "parked_runtime"];

const placeOf = ({ ticket, status: { itemId, stage } }: Row): Place => ({
  itemId,
  ticket: ticket.key,
  ...(ticket.title !== undefined && { title: ticket.title }),
  ...(stage && { stage: stage.stageId }),
});

/** A merge can overtake its last wait, but not a missing workflow. */
function currentWait({ status, progress }: Row): HeldItem["wait"] {
  if (OVER.includes(status.status)) return undefined;
  const { waitsFor } = progress;
  return waitsFor?.kind !== "workflow_missing" && isMerged(progress) ? undefined : waitsFor;
}

type Group = "running" | "waiting" | "other";
function groupOf({ status: { status }, progress }: Row, taskState: string, phase: string): Group {
  if (status === "running" && taskState === "running" && WORKING.includes(phase)) return "running";
  if (OVER.includes(status) || isMerged(progress) || FINISHED.includes(taskState)) return "other";
  return ASKING.includes(phase) || (status === "paused" && WORKING.includes(phase)) ? "waiting" : "other";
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
function rests({ status: { itemId, status, stage, tasks }, progress }: Row, board: Board): boolean {
  if (OVER.includes(status) || isMerged(progress)) return false;
  const known = tasks.variant === "known" ? tasks.items : [];
  return (
    RESTING.includes(status) ||
    known.some(({ state, run }) => !run && !FINISHED.includes(state)) ||
    // A finished brief waits for its owner to choose a direction.
    (stage?.stageId === "brief" && known.some(({ run }) => run?.phase === "completed")) ||
    waiting(board).some((approval) => approval.itemId === itemId) ||
    (board.questions ?? board.partialQuestions ?? []).some((question) => question.itemId === itemId)
  );
}

// A second task can be unknown even when the first one explains the ticket.
const INACTIVE = [
  ...FINISHED,
  "pending",
  "ready",
  "waiting_capacity",
  "waiting_lease",
  "waiting_answer",
  "waiting_approval",
  "waiting_human_step",
  "waiting_linked_item",
  "waiting_quota",
  "waiting_credential",
];
const PHASES = [...WORKING, ...ASKING, "stopping", "completed", "suspended", "failed", "cancelled", "superseded"];

function knownTasks({ status, tasks }: Row["status"]) {
  return (
    status !== "running" ||
    (tasks.variant === "known" &&
      tasks.items.every(({ state, run }) =>
        state === "running" ? run && PHASES.includes(run.phase) : INACTIVE.includes(state),
      ))
  );
}

export function runsOf(board: Board, fresh: boolean): Runs {
  const runs = runRows(board.items);
  const automated: AutomatedWait[] = [];
  const held: HeldItem[] = [];
  for (const row of board.items) {
    const { itemId, status } = row.status;
    const wait = currentWait(row);
    const on = (rows: readonly RunRow[]) => rows.some((run) => run.itemId === itemId);
    const hold = () => held.push({ ...placeOf(row), status, ...(wait && { wait }) });
    switch (wait?.kind) {
      case "checks":
      case "code_host":
      case "run_slot":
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
        if (!on(runs.running) && !on(runs.waiting) && rests(row, board)) hold();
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
  const asOf = Date.parse(board.asOf);
  const complete =
    fresh &&
    openElsewhere(board) === 0 &&
    unlisted.length === 0 &&
    open.every((row) => row.status.status !== "unknown" && !untold(row, asOf) && knownTasks(row.status));
  return { ...runs, automated, held, fresh, complete, unlisted };
}
