import type { Activity, AgentSignal, Board } from "../reads.ts";
import type { Live } from "./controller.ts";

/** An agent that gave a sign of life within these minutes is never shown as waiting or silent. */
export const SILENT_AFTER_MS = 5 * 60_000;

/** Drops private turn text while keeping the timestamp of the latest live message for signal ageing. */
export function withoutSaid(activity: Activity): Activity {
  const { said, ...rest } = activity;
  const lastMessageAt =
    said?.earlierTurn === undefined && said?.state === "text" ? said.messages.at(-1)?.at : activity.lastMessageAt;
  return lastMessageAt !== undefined ? { ...rest, lastMessageAt } : rest;
}

/** Overlays live activity read at or after `board.asOf` onto `board.agentSignals` so every view agrees. */
export function withLiveSignals(board: Board, live: ReadonlyMap<string, Live>): Board {
  if (!board.agentSignals || !live.size) return board;
  const boardAt = Date.parse(board.asOf);
  let changed = false;
  const byRun = new Map(board.agentSignals.map((s) => [s.runId, s]));
  for (const [runId, entry] of live) {
    if (entry.state !== "read" || entry.activity.runId !== runId) continue;
    const { activity } = entry;
    const activityAt = Date.parse(activity.asOf);
    if (Number.isFinite(boardAt) && (!Number.isFinite(activityAt) || activityAt < boardAt)) continue;
    const existing = byRun.get(runId);
    if (activity.phase !== "in_turn" || activity.turn === null || activity.freshness === "finished") {
      if (existing) {
        byRun.delete(runId);
        changed = true;
      }
      continue;
    }
    const last = lastSignalAt(activity);
    const next: AgentSignal = {
      runId,
      ...(last !== undefined
        ? { lastActiveAt: new Date(last).toISOString() }
        : existing?.lastActiveAt !== undefined && { lastActiveAt: existing.lastActiveAt }),
      ...(activity.freshness === "stale" && { silent: true }),
      ...(existing?.report && { report: existing.report }),
    };
    byRun.set(runId, next);
    changed = true;
  }
  return changed ? { ...board, agentSignals: [...byRun.values()] } : board;
}

/** Latest observed turn action or live message timestamp of the current turn. */
export function lastSignalAt(
  {
    freshness,
    turn,
    startedAt,
    asOf,
    rows,
    said,
    lastMessageAt,
  }: Pick<Activity, "freshness" | "turn" | "startedAt" | "asOf" | "rows" | "said" | "lastMessageAt">,
  messages: readonly { readonly at: string }[] | undefined = said?.earlierTurn === undefined && said?.state === "text"
    ? said.messages
    : undefined,
): number | undefined {
  if (freshness === "absent" || freshness === "finished" || turn === null) return undefined;
  const end = Date.parse(asOf);
  if (!Number.isFinite(end)) return undefined;
  const last = rows.at(-1);
  const rowAt = startedAt !== null && last && last.elapsedMs >= 0 ? Date.parse(startedAt) + last.elapsedMs : Number.NaN;
  const validRowAt = Number.isFinite(rowAt) && rowAt <= end ? rowAt : Number.NaN;
  const messageTime = messages?.length ? messages.at(-1)?.at : lastMessageAt;
  const msgAt = messageTime === undefined ? Number.NaN : Date.parse(messageTime);
  const candidates = [validRowAt, msgAt].filter(Number.isFinite);
  return candidates.length ? Math.max(...candidates) : undefined;
}

export function isAgentSilent(
  signal:
    | { readonly silent?: boolean; readonly lastActiveAt?: string; readonly report?: { readonly at: string } }
    | undefined,
  now: number,
): boolean {
  if (!signal?.silent) return false;
  const times = [signal.lastActiveAt, signal.report?.at]
    .map((at) => (at === undefined ? Number.NaN : Date.parse(at)))
    .filter(Number.isFinite);
  return !times.length || now - Math.max(...times) >= SILENT_AFTER_MS;
}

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
