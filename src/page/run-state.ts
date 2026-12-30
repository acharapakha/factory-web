import type { Board } from "../reads.ts";

/** The phase is kept beside the count: preparing a workspace is not yet a turn. */
export const PREPARING = ["requested", "admitting", "provisioning"];
export const WORKING = ["in_turn", "idle", "recovering", ...PREPARING, "attached"];
export const ASKING = ["awaiting_input", "awaiting_approval", "stopped"];
export const FINISHED = ["done", "failed", "cancelled"];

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

export function knownTasks({ status, tasks }: Board["items"][number]["status"]) {
  return (
    status !== "running" ||
    (tasks.variant === "known" &&
      tasks.items.every(({ state, run }) =>
        state === "running" ? run && PHASES.includes(run.phase) : INACTIVE.includes(state),
      ))
  );
}
