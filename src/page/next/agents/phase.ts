import { PREPARING } from "../../runs.ts";

const phases = new Map(
  Object.entries({
    in_turn: "In turn",
    idle: "Between turns",
    recovering: "Recovering",
    attached: "Attached",
    awaiting_input: "Waiting for input",
    awaiting_approval: "Waiting for approval",
    stopped: "Stopped",
    stopping: "Stopping",
    completed: "Completed",
    failed: "Failed",
    cancelled: "Cancelled",
    superseded: "Superseded",
    suspended: "Suspended",
  }),
);

export const phaseName = (current: string) =>
  PREPARING.includes(current) ? "Preparing" : (phases.get(current) ?? "Phase unknown");

export const automated = { checks: "Checks", code_host: "Code host", run_slot: "Free place", main_repair: "Repair" };
