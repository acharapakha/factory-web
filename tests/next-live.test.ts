import assert from "node:assert/strict";
import { test } from "node:test";
import { findIn } from "../src/page/find.ts";
import {
  advance,
  type CommandSnapshot,
  commandTiming,
  observeCommand,
  outputOf,
} from "../src/page/next/ticket/output.ts";
import { BASE_NOW, sampleActivity } from "./examples.ts";

const message = (sequence: number, ...lines: string[]) => ({
  sequence,
  lines,
  cut: false,
  at: new Date(BASE_NOW - 60000 + sequence * 1000).toISOString(),
});
const output = (...messages: ReturnType<typeof message>[]) =>
  outputOf({
    state: "read",
    old: false,
    activity: sampleActivity(
      [
        ["read_file", 2, 4],
        ["run", 12],
      ],
      { said: { state: "text", messages, omitted: false } },
    ),
  });

// Why: calls and messages have independent sequence numbers and may overlap in time.
test("one search visits both kinds of line in turn order", () => {
  const { lines } = output(message(1, "Read first"), message(11, "Read again"));
  assert.deepEqual(
    lines.map((l) => l.text),
    ["Read first", "Read a file, 2s", "Read again", "Runs a command, for 48s"],
  );
  const found = findIn(lines, "read");
  assert.equal(new Set(found.hits).size, 3);
  assert.equal(found.pieces.size, 4);
});

// Why: losing the head of the window, rewriting a tool result or restoring output after a failed read isn't new work.
test("only newly received lines add to the count while reading above the end", () => {
  const start = advance(output(message(1, "one"), message(2, "two")).lines);
  assert.equal(start.count, 0);
  const added = advance(output(message(2, "two", "more"), message(3, "three", "")).lines, start);
  assert.equal(added.count, 3);
  const missing = advance([], added);
  assert.equal(advance(output(message(3, "three", "")).lines, missing).count, 3);
  const done = outputOf({
    state: "read",
    old: false,
    activity: sampleActivity([
      ["read_file", 2, 4],
      ["run", 12, 16],
      ["search", 20],
    ]),
  });
  assert.equal(advance(done.lines, missing).count, 4);
});

// Why: the last words of a finished turn are its own, and a missing capability provides no evidence of silence.
test("Live distinguishes last words, an unknown answer and no messages yet", () => {
  const note = (activity: ReturnType<typeof sampleActivity>) =>
    outputOf({ state: "read", activity, old: false }).note ?? "";
  assert.match(note(sampleActivity([])), /unavailable/);
  assert.equal(
    note(
      sampleActivity([], {
        freshness: "finished",
        said: { state: "text", omitted: false, messages: [message(1, "Last")] },
      }),
    ),
    "",
  );
  assert.match(output().note ?? "", /here yet/);
});

// Why: the display is sorted by time, but the factory numbers messages in arrival order.
test("a later sequence with an earlier timestamp doesn't hide another new line", () => {
  const start = advance(output(message(1, "one")).lines);
  const added = output(message(2, "two"), { ...message(3, "three"), at: message(1).at });
  assert.equal(advance(added.lines, start).count, 2);
});

// Why: one failed read must not take the text away from its reader, nor pass old text off as present.
test("text stays through a failed read and is called old", () => {
  const said = { state: "text" as const, omitted: false, messages: [message(1, "one")] };
  const failed = { state: "read" as const, old: false, activity: sampleActivity([], { said: null }) };
  assert.deepEqual(
    outputOf(failed, said).lines,
    output(message(1, "one")).lines.filter((line) => !line.state),
  );
  assert.match(outputOf(failed, said).note ?? "", /can't be read.*how it was before/);
  assert.deepEqual(outputOf(failed).lines, []);
  const withheld = { ...failed, activity: sampleActivity([], { said: { ...said, state: "withheld", messages: [] } }) };
  assert.deepEqual(outputOf(withheld, said).lines, []);
});

// Why: a silent command and an unreachable factory must not look like active work or pretend output just arrived.
test("command timing counts up to the last answer, tracks seen lines and stops when stale", () => {
  const iso = (seconds: number) => new Date(BASE_NOW + seconds * 1000).toISOString();
  const visible = (
    lines: string[],
    extra?: { cut?: boolean; partial?: boolean; idleMs?: number },
  ): { readonly turn: number; readonly snapshot: CommandSnapshot } => ({
    turn: 1,
    snapshot: {
      startedAt: iso(0),
      ...(extra?.idleMs !== undefined && { idleMs: extra.idleMs }),
      view: {
        variant: "visible",
        command: "pnpm test",
        lines,
        cut: extra?.cut ?? false,
        partial: extra?.partial ?? false,
      },
      end: null,
    },
  });

  const empty = visible([]);
  let seen = observeCommand(undefined, empty, iso(4));
  assert.deepEqual(commandTiming(empty.snapshot, seen, iso(4), false), {
    status: "Running for 4s",
    outputAge: undefined,
  });

  const first = visible(["Suite 1"]);
  seen = observeCommand(seen, first, iso(10));
  assert.deepEqual(commandTiming(first.snapshot, seen, iso(10), false), {
    status: "Running for 10s",
    outputAge: "Last output 0s ago.",
  });

  seen = observeCommand(seen, first, iso(252));
  assert.deepEqual(commandTiming(first.snapshot, seen, iso(252), false), {
    status: "Running for 4m 12s",
    outputAge: "Last output 4m 2s ago.",
  });
  assert.deepEqual(commandTiming(first.snapshot, seen, iso(252), true), {
    status: "Running for 4m 12s at last read",
    outputAge: "Last output 4m 2s before last read.",
  });

  const rolled = visible(["Suite 2"], { cut: true });
  seen = observeCommand(seen, rolled, iso(260));
  assert.deepEqual(commandTiming(rolled.snapshot, seen, iso(260), false), {
    status: "Running for 4m 20s",
    outputAge: "Last output 0s ago.",
  });

  // Opening mid-command with lines already present never claims those lines arrived just now.
  const mid = observeCommand(undefined, first, iso(120));
  assert.deepEqual(commandTiming(first.snapshot, mid, iso(120), false), {
    status: "Running for 2m 0s",
    outputAge: "No new output since opening.",
  });
  const midLater = observeCommand(mid, first, iso(125));
  assert.deepEqual(commandTiming(first.snapshot, midLater, iso(125), false), {
    status: "Running for 2m 5s",
    outputAge: "No new output for 5s.",
  });
  assert.deepEqual(commandTiming(first.snapshot, midLater, iso(125), true), {
    status: "Running for 2m 5s at last read",
    outputAge: "No new output for 5s at last read.",
  });

  const firstSeen = observeCommand(observeCommand(undefined, empty, iso(4)), first, iso(10));
  assert.deepEqual(commandTiming(empty.snapshot, firstSeen, iso(12), false), {
    status: "Running for 12s",
    outputAge: "Last output 2s ago.",
  });
});
