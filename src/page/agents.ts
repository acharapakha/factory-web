// Which running agents the factory hasn't heard from lately. Pure, like runs.ts.

import type { Activity } from "../reads.ts";
import type { Live } from "./controller.ts";
import { isAgentSilent, lastSignalAt, SILENT_AFTER_MS, withLiveSignals } from "./run-state.ts";
import type { RunRow, Runs } from "./runs.ts";

export { isAgentSilent, lastSignalAt, SILENT_AFTER_MS, withLiveSignals };

/** What the factory says of the last signal. None of the agent's words or actions. */
interface Answer extends Pick<Activity, "freshness" | "phase" | "turn" | "role" | "asOf"> {
  /** From the last observation of the turn to `asOf`. Absent when it isn't known. */
  readonly ageMs?: number;
}
export type Signal =
  /** `other_run`: the answer at hand is about another run and says nothing of this one. */
  | { readonly state: "none" | "loading" | "unreadable" | "other_run" }
  /** `old`: no new answer has renewed this one. That is no `stale` signal. */
  | ({ readonly state: "old" | "read" } & Answer);
export interface AgentRow extends RunRow {
  readonly signal: Signal;
}
export interface Agents {
  readonly rows: readonly AgentRow[];
  /** Only when `complete` can no other running agent be stale. */
  readonly stale: { readonly known: number; readonly complete: boolean };
}

/** In these a run does no work, whatever an older board says. */
const OVER = ["stopped", "completed", "failed", "cancelled", "superseded"];

function ageOf(activity: Activity): number | undefined {
  const last = lastSignalAt(activity);
  if (last === undefined) return undefined;
  return Math.max(0, Date.parse(activity.asOf) - last);
}

export function signalOf(runId: string, live: Live | undefined): Signal {
  if (live?.state !== "read") return { state: live?.state ?? "none" };
  const { activity, old } = live;
  if (activity.runId !== runId) return { state: "other_run" };
  const { freshness, phase, turn, role, asOf } = activity;
  const ageMs = ageOf(activity);
  return { state: old ? "old" : "read", freshness, phase, turn, role, asOf, ...(ageMs !== undefined && { ageMs }) };
}

const isStale = (signal: Signal) =>
  signal.state === "read" &&
  !OVER.includes(signal.phase) &&
  isAgentSilent(
    {
      silent: signal.freshness === "stale",
      ...(signal.ageMs !== undefined && {
        lastActiveAt: new Date(Date.parse(signal.asOf) - signal.ageMs).toISOString(),
      }),
    },
    Date.parse(signal.asOf),
  );

/** Whether a current answer settles if this agent is stale. */
const isSettled = (signal: Signal) =>
  signal.state === "read" && (signal.freshness !== "absent" || OVER.includes(signal.phase));

/** Below every known age, which is never negative. */
const ageRank = (signal: Signal) => ("ageMs" in signal ? (signal.ageMs ?? -1) : -1);

export function agentsOf(runs: Runs, live: ReadonlyMap<string, Live>): Agents {
  const all = runs.running.map((run): AgentRow => {
    const signal = signalOf(run.runId, live.get(run.runId));
    const over = signal.state === "read" && OVER.includes(signal.phase);
    return { ...run, ...(over && { phase: signal.phase }), signal };
  });
  const stale = all.filter(({ signal }) => isStale(signal)).sort((a, b) => ageRank(b.signal) - ageRank(a.signal));
  return {
    rows: [...stale, ...all.filter(({ signal }) => !isStale(signal))],
    stale: {
      // An old board can't say which agents run now.
      known: runs.fresh ? stale.length : 0,
      complete: runs.fresh && runs.complete && all.every(({ signal }) => isSettled(signal)),
    },
  };
}
