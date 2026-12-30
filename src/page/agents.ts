// Which running agents the factory hasn't heard from lately. Pure, like runs.ts.

import type { Activity } from "../reads.ts";
import type { Live } from "./controller.ts";
import type { RunRow, Runs } from "./runs.ts";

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

function ageOf({ freshness, turn, startedAt, asOf, rows }: Activity): number | undefined {
  const last = rows.at(-1);
  if (freshness === "absent" || freshness === "finished" || turn === null || startedAt === null || !last)
    return undefined;
  const age = Date.parse(asOf) - (Date.parse(startedAt) + last.elapsedMs);
  // A bad date gives NaN, which fails both.
  return last.elapsedMs >= 0 && age >= 0 ? age : undefined;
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
  signal.state === "read" && signal.freshness === "stale" && !OVER.includes(signal.phase);

/** Whether a current answer settles if this agent is stale. */
const isSettled = (signal: Signal) =>
  signal.state === "read" && (signal.freshness !== "absent" || OVER.includes(signal.phase));

/** Ages are measured at different poll times. Order by the signal itself, unknown last. */
const lastSignal = (signal: Signal) =>
  "ageMs" in signal && signal.ageMs !== undefined ? Date.parse(signal.asOf) - signal.ageMs : Infinity;

export function agentsOf(runs: Runs, live: ReadonlyMap<string, Live>): Agents {
  const all = runs.running.map((run): AgentRow => {
    const signal = signalOf(run.runId, live.get(run.runId));
    const over = signal.state === "read" && OVER.includes(signal.phase);
    return { ...run, ...(over && { phase: signal.phase }), signal };
  });
  const stale = all.filter(({ signal }) => isStale(signal)).sort((a, b) => lastSignal(a.signal) - lastSignal(b.signal));
  return {
    rows: [...stale, ...all.filter(({ signal }) => !isStale(signal))],
    stale: {
      // An old board can't say which agents run now.
      known: runs.fresh ? stale.length : 0,
      complete: runs.fresh && runs.complete && all.every(({ signal }) => isSettled(signal)),
    },
  };
}
