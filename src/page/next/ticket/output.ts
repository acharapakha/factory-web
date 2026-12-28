import type { Activity } from "../../../reads.ts";
import type { Live } from "../../controller.ts";
import { type Action, liveOf } from "../../live.ts";
import { type Message, saidOf } from "../../said.ts";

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
