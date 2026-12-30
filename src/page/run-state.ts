import type { Board } from "../reads.ts";

/** The phase is kept beside the count: preparing a workspace is not yet a turn. */
export const PREPARING = ["requested", "admitting", "provisioning"];
export const WORKING = ["in_turn", "idle", "recovering", ...PREPARING, "attached"];
export const ASKING = ["awaiting_input", "awaiting_approval"];
/** The state of a task. Its run can be in any phase then, or gone. */
export const WAITS_FOR_ANSWER = "waiting_answer";
export const WAITING = [...ASKING, "stopped"];
export const FINISHED = ["done", "failed", "cancelled"];

// A second task can be unknown even when the first one explains the ticket.
const INACTIVE = [
  ...FINISHED,
  "pending",
  "ready",
  "waiting_capacity",
  "waiting_lease",
  WAITS_FOR_ANSWER,
  "waiting_approval",
  "waiting_human_step",
  "waiting_linked_item",
  "waiting_quota",
  "waiting_credential",
];
const PHASES = [
  ...WORKING,
  ...WAITING,
  "stopping",
  "finishing",
  "completed",
  "suspended",
  "failed",
  "cancelled",
  "superseded",
];

// The factory can name the run phase even when the assignment state is unknown.
export const workingRun = (state: string, phase: string) =>
  (state === "running" || state === "unknown") && WORKING.includes(phase);

export function knownTasks({ status, tasks }: Board["items"][number]["status"]) {
  return (
    status !== "running" ||
    (tasks.variant === "known" &&
      tasks.omitted === 0 &&
      tasks.items.every(({ state, run }) =>
        state === "running" || state === "unknown" ? run && PHASES.includes(run.phase) : INACTIVE.includes(state),
      ))
  );
}
