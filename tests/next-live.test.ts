import assert from "node:assert/strict";
import { test } from "node:test";
import { findIn } from "../src/page/find.ts";
import { advance, outputOf } from "../src/page/next/ticket/output.ts";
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
    ["Read first", "Read a file, 0:02", "Read again", "Runs a command, for 0:48"],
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
