import type { Activity, LatestCommand } from "../../../reads.ts";
import type { Live } from "../../controller.ts";
import { type Action, lasted, liveOf } from "../../live.ts";
import { type Message, saidOf } from "../../said.ts";

export type CommandReply = Exclude<LatestCommand, { readonly unsupported: true }>;
export type CommandSnapshot = NonNullable<CommandReply["snapshot"]>;

export interface CommandSeen {
  readonly turn: number | null;
  readonly startedAt: string | undefined;
  readonly watched?: boolean;
  readonly linesAt?: string;
  readonly lines?: readonly string[];
  readonly cut?: boolean;
  readonly partial?: boolean;
}

export interface Line extends Message {
  readonly state?: Action["state"];
}

export type Answer = Extract<Live, { state: "read" }>;

/**
 * Use call starts, as liveOf does. Keep undated words together when there's no turn clock.
 * `kept` is the last text of this turn. It stays, and is called old, while a read of the text fails.
 */
export function outputOf(live: Answer, kept?: Activity["said"]) {
  const { startedAt, rows } = live.activity;
  const old = live.activity.said === null && Boolean(kept?.messages.length);
  const activity = old && kept ? { ...live.activity, said: kept } : live.activity;
  const { said } = activity;
  const view = liveOf(live);
  const words = saidOf(activity);
  const times = new Map<number, number>();
  for (const { call, elapsedMs } of rows) {
    if (call !== null && !times.has(-call)) times.set(-call, elapsedMs);
  }
  if (startedAt && said)
    for (const { sequence, at } of said.messages) times.set(sequence, Date.parse(at) - Date.parse(startedAt));

  // Call numbers and message sequences each start at one. Use negative keys for calls throughout search and scroll.
  const lines: Line[] = [
    ...(view?.actions ?? []).map((action) => ({ ...action, key: -action.key, cut: false })),
    ...(words?.messages ?? []),
  ];
  lines.sort((a, b) => (times.get(a.key) ?? Infinity) - (times.get(b.key) ?? Infinity));

  const note =
    said?.earlierTurn !== undefined
      ? `The output is from an earlier turn (${said.earlierTurn}). Its text isn’t shown.`
      : !words
        ? "Agent text is unavailable."
        : old
          ? "What the agent says can't be read at the moment. This is how it was before."
          : words.note;
  return { head: view?.head, activityNote: view?.note, note, lines };
}

interface Position {
  call: number;
  message: number;
  length: number;
  count: number;
}

/** Count received lines, not sequence gaps, wrapped rows or a call changing from working to finished. */
export function advance(lines: readonly Line[], before?: Position): Position {
  const seen = before ?? { call: 0, message: -1, length: 0, count: 0 };
  const next = { ...seen };
  for (const { key, state, text } of lines) {
    if (state) {
      if (-key > seen.call) next.count++;
      next.call = Math.max(next.call, -key);
    } else if (key >= seen.message) {
      const length = text.split("\n").length;
      next.count += key === seen.message ? Math.max(0, length - seen.length) : length;
      if (key > next.message) {
        next.message = key;
        next.length = length;
      } else if (key === next.message) next.length = Math.max(next.length, length);
    }
  }
  if (!before) next.count = 0;
  return next;
}

const ENDS = {
  exited: "Exited",
  memory_limit: "Reached the memory limit",
  time_limit: "Reached the time limit",
  idle: "Stopped while idle",
  output_limit: "Reached the output limit",
  cancelled: "Cancelled",
  container_lost: "Lost its container",
  unknown: "Ended for an unknown reason",
} satisfies Record<NonNullable<CommandSnapshot["end"]>["reason"], string>;

export function observeCommand(
  before: CommandSeen | undefined,
  { turn, snapshot }: CommandReply,
  at: string,
): CommandSeen {
  if (!snapshot) return { turn, startedAt: undefined };
  const { startedAt, view } = snapshot;
  const same = before?.turn === turn && before.startedAt === startedAt;
  const watched = same
    ? Boolean(before.watched)
    : before !== undefined || Date.parse(at) - Date.parse(startedAt) < 1_000;
  if (view.variant !== "visible") return { turn, startedAt, watched };
  if (!view.lines.length && !view.cut && !view.partial) return { turn, startedAt, watched: true };
  if (same && before.lines !== undefined) {
    const changed =
      view.cut !== before.cut ||
      view.partial !== before.partial ||
      view.lines.length !== before.lines.length ||
      view.lines.some((line, index) => line !== before.lines?.[index]);
    return {
      turn,
      startedAt,
      watched: watched || changed,
      linesAt: changed ? at : (before.linesAt ?? at),
      lines: view.lines,
      cut: view.cut,
      partial: view.partial,
    };
  }
  return {
    turn,
    startedAt,
    watched,
    linesAt: at,
    lines: view.lines,
    cut: view.cut,
    partial: view.partial,
  };
}

export function commandTiming(
  { startedAt, view, end, idleMs }: CommandSnapshot,
  seen: CommandSeen | undefined,
  at: string,
  old: boolean,
): { readonly status: string; readonly outputAge: string | undefined } {
  if (end) {
    return {
      status: `${ENDS[end.reason]}${end.exitCode === null ? "" : ` with code ${end.exitCode}`} · ${lasted(end.durationMs)}`,
      outputAge: undefined,
    };
  }
  const elapsed = lasted(Date.parse(at) - Date.parse(startedAt));
  const status = old ? `Running for ${elapsed} at last read` : `Running for ${elapsed}`;
  const currentSeen = seen?.startedAt === startedAt ? seen : undefined;
  const hasOutput =
    Boolean(view.variant === "visible" && (view.lines.length || view.cut || view.partial)) ||
    Boolean(currentSeen?.lines?.length || currentSeen?.cut || currentSeen?.partial);
  if (view.variant !== "visible" || !hasOutput) {
    return { status, outputAge: undefined };
  }
  const sinceSeen = currentSeen?.linesAt ? Math.max(0, Date.parse(at) - Date.parse(currentSeen.linesAt)) : 0;
  const quietMs = Math.max(sinceSeen, idleMs ?? 0);
  const outputAge = currentSeen?.watched
    ? old
      ? `Last output ${lasted(quietMs)} before last read.`
      : `Last output ${lasted(quietMs)} ago.`
    : quietMs < 1_000
      ? old
        ? "No new output at last read."
        : "No new output since opening."
      : old
        ? `No new output for ${lasted(quietMs)} at last read.`
        : `No new output for ${lasted(quietMs)}.`;
  return { status, outputAge };
}
