// What an agent does in its present turn, in words. Pure, so it can be tested without a browser.
import type { Activity } from "../reads.ts";
import type { Live } from "./controller.ts";

/** What it does now, what it did, and what it tried to do. */
type Words = readonly [now: string, past: string, tried: string];
const TOOLS: Readonly<Record<string, Words>> = {
  read_file: ["Reads a file", "Read a file", "read a file"],
  write_file: ["Writes a file", "Wrote a file", "write a file"],
  edit_file: ["Changes a file", "Changed a file", "change a file"],
  search: ["Searches the files", "Searched the files", "search the files"],
  run: ["Runs a command", "Ran a command", "run a command"],
  checkpoint: ["Tells its step", "Told its step", "tell its step"],
  evidence_read: ["Reads evidence", "Read evidence", "read evidence"],
  get_work_context: ["Reads the ticket", "Read the ticket", "read the ticket"],
  pipeline_read: ["Reads the state of the ticket", "Read the state of the ticket", "read the state of the ticket"],
  record_evidence: ["Records evidence", "Recorded evidence", "record evidence"],
};
const OTHER: Words = ["Uses another tool", "Used another tool", "use another tool"];
const ENDS: Readonly<Record<string, string>> = {
  denied: "refused",
  error: "failed",
  limit: "stopped at a limit",
  interrupted: "interrupted",
};
const ROLES: Readonly<Record<string, string>> = { writer: "Writer", reviewer: "Reviewer", researcher: "Researcher" };
const PHASES: Readonly<Record<string, string>> = {
  requested: "The agent's run is about to begin.",
  admitting: "The agent's run is about to begin.",
  provisioning: "The agent's workspace is being prepared.",
  idle: "The agent is between two turns.",
  recovering: "The agent's run is being picked up again.",
  completed: "The agent's run is over.",
  failed: "The agent's run is over.",
  cancelled: "The agent's run is over.",
  superseded: "The agent's run is over.",
};

export interface Action {
  readonly key: number;
  /** Since the turn began. */
  readonly at: string;
  readonly text: string;
  readonly state: "now" | "done" | "problem";
}
export interface LiveView {
  readonly head: string;
  /** What stands in the way of a present picture. */
  readonly note?: string;
  readonly actions: readonly Action[];
  /** The turn that they belong to, or null between two turns. Absent before the first answer. */
  readonly turn?: number | null;
}

/** `0:07`, `12:30` or `1:02:03`. */
export function lasted(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  const two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** One line per call: its end takes the place of its start. */
function actionsOf({ rows, startedAt, asOf, freshness }: Activity, old: boolean): Action[] {
  const elapsed = startedAt === null ? undefined : Date.parse(asOf) - Date.parse(startedAt);
  const calls = new Map<number, { readonly from?: number; readonly row: Activity["rows"][number] }>();
  // Rows can get lost on their way. The end of a call that began before such a gap may be among them.
  let gapBefore = 0;
  let last: number | undefined;
  for (const row of rows) {
    if (last !== undefined && row.sequence !== last + 1) gapBefore = row.sequence;
    last = row.sequence;
    if (row.phase !== "tool" || row.call === null) continue;
    const from = row.status === "working" ? row.elapsedMs : calls.get(row.call)?.from;
    calls.set(row.call, { row, ...(from !== undefined && { from }) });
  }
  return [...calls].map(([key, { from, row }]): Action => {
    const { tool, status, elapsedMs, sequence } = row;
    const [present, past, tried] = tool !== null && Object.hasOwn(TOOLS, tool) ? (TOOLS[tool] ?? OTHER) : OTHER;
    const at = lasted(from ?? elapsedMs);
    if (status === "working") {
      if (freshness !== "running" || old || sequence < gapBefore)
        return { key, at, text: `Began to ${tried}, end not known`, state: "problem" };
      const since = elapsed === undefined ? "" : `, for ${lasted(elapsed - elapsedMs)}`;
      return { key, at, text: `${present}${since}`, state: "now" };
    }
    const took = from === undefined ? "" : `, ${lasted(elapsedMs - from)}`;
    if (status === "finished") return { key, at, text: `${past}${took}`, state: "done" };
    const end = ENDS[status] ?? "ended in an unknown way";
    return { key, at, text: `Tried to ${tried}${took}, ${end}`, state: "problem" };
  });
}

/** Nothing while no agent is at work. */
export function liveOf(live: Live): LiveView | undefined {
  if (live.state === "none") return undefined;
  if (live.state !== "read")
    return {
      head: live.state === "loading" ? "Asking what the agent does…" : "What the agent does can't be read.",
      ...(live.state === "unreadable" && { note: "The page asks again every second." }),
      actions: [],
    };
  const { activity, old } = live;
  const { role, turn, startedAt, asOf, freshness, phase, rows } = activity;
  const actions = actionsOf(activity, old);
  const who = (role !== null && Object.hasOwn(ROLES, role) && ROLES[role]) || "Agent";
  if (turn === null && old) return { head: "What the agent does now isn't known.", actions, turn };
  if (turn === null) return { head: PHASES[phase] ?? "The agent isn't in a turn.", actions, turn };
  const time = startedAt === null ? "" : ` · ${lasted(Date.parse(asOf) - Date.parse(startedAt))}`;
  const first = rows[0]?.sequence ?? 1;
  const note = old
    ? "No new answer has come, so this is how it was before."
    : freshness === "stale" || freshness === "absent"
      ? "No news from the agent at the moment. It may still be at work."
      : freshness === "finished"
        ? "This turn is over."
        : first > 1
          ? "Earlier actions of this turn are no longer here."
          : actions.length === 0
            ? "No action of this turn is on record here. The agent may think or write."
            : undefined;
  return { head: `${who} · turn ${turn}${time}`, ...(note && { note }), actions, turn };
}
