import assert from "node:assert/strict";
import { test } from "node:test";
import { agentsOf, signalOf } from "../src/page/agents.ts";
import type { Live } from "../src/page/controller.ts";
import type { RunRow, Runs } from "../src/page/runs.ts";
import type { Activity } from "../src/reads.ts";
import { noTurn, sampleActivity } from "./examples.ts";

const run = (runId: string): RunRow => ({
  itemId: `item-${runId}`,
  ticket: "TICKET-12",
  assignmentId: "task-1",
  runId,
  taskState: "running",
  phase: "in_turn",
});

const runsWith = (ids: readonly string[], extra: Partial<Runs> = {}): Runs => ({
  running: ids.map(run),
  waiting: [],
  other: [],
  automated: [],
  held: [],
  fresh: true,
  complete: true,
  unlisted: [],
  ...extra,
});

/** A turn that begins at 10:00, was last observed `seen` seconds later and is read at 10:01. */
function activity(runId: string, seen = 20, extra: Partial<Activity> = {}): Activity {
  return sampleActivity([], {
    runId: runId as Activity["runId"],
    startedAt: "2030-01-01T10:00:00Z",
    asOf: "2030-01-01T10:01:00Z",
    rows: [{ sequence: 1, phase: "turn", tool: null, call: null, callCount: 0, elapsedMs: seen * 1000 }] as never,
    ...extra,
  });
}

const read = (answer: Activity, old = false): Live => ({ state: "read", activity: answer, old });
const lives = (...answers: readonly Activity[]) => new Map(answers.map((each) => [each.runId as string, read(each)]));
const ids = ({ rows }: ReturnType<typeof agentsOf>) => rows.map(({ runId }) => runId);
const ageOf = (answer: Activity) => {
  const signal = signalOf("a", read(answer));
  return "ageMs" in signal ? signal.ageMs : "omitted";
};

test("stale signals come first, the longest known silence first and unknown ones after", () => {
  const live = lives(
    activity("running"),
    activity("short", 50, { freshness: "stale" }),
    activity("unknown-1", 20, { freshness: "stale", startedAt: null }),
    activity("long", 5, { freshness: "stale" }),
    activity("unknown-2", 20, { freshness: "stale", rows: [] }),
    activity("finished", 1, { freshness: "finished" }),
  );
  const found = agentsOf(runsWith(["running", "short", "unknown-1", "long", "unknown-2", "finished"]), live);
  assert.deepEqual(ids(found), ["long", "short", "unknown-1", "unknown-2", "running", "finished"]);
  assert.deepEqual(found.stale, { known: 4, complete: true });
});

test("polling one silent agent later leaves both in order of last signal", () => {
  const runs = runsWith(["a", "b"]);
  const a = activity("a", 20, { freshness: "stale" });
  const b = activity("b", 20.5, { freshness: "stale" });
  assert.deepEqual(ids(agentsOf(runs, lives(a, b))), ["a", "b"]);
  assert.deepEqual(ids(agentsOf(runs, lives(a, { ...b, asOf: "2030-01-01T10:01:01Z" }))), ["a", "b"]);
});

test("a read keeps what the factory says, and the age is that of the last observation", () => {
  assert.deepEqual(signalOf("a", read(activity("a"))), {
    state: "read",
    freshness: "running",
    phase: "in_turn",
    turn: 1,
    role: "writer",
    asOf: "2030-01-01T10:01:00Z",
    ageMs: 40_000,
  });
  const later = sampleActivity([["run", 30]], { runId: "a" as Activity["runId"], role: null });
  const signal = signalOf("a", read({ ...later, startedAt: "2030-01-01T10:00:00Z", asOf: "2030-01-01T10:01:00Z" }));
  assert.ok(signal.state === "read");
  assert.deepEqual([signal.role, signal.ageMs], [null, 30_000]);
  assert.equal(ageOf(activity("a", 60)), 0);
});

test("missing, wrong, old, absent, finished and unknown stay different and none is a silence of zero", () => {
  for (const [live, state] of [
    [undefined, "none"],
    [{ state: "none" }, "none"],
    [{ state: "loading" }, "loading"],
    [{ state: "unreadable" }, "unreadable"],
  ] as const)
    assert.deepEqual(signalOf("a", live), { state });
  assert.deepEqual(signalOf("a", read(activity("b"))), { state: "other_run" });

  const old = signalOf("a", read(activity("a"), true));
  assert.ok(old.state === "old");
  assert.deepEqual([old.freshness, old.ageMs], ["running", 40_000]);

  assert.equal(ageOf(activity("a", 20, { freshness: "absent" })), "omitted");
  assert.equal(ageOf(activity("a", 20, { freshness: "finished" })), "omitted");
  assert.equal(ageOf(activity("a", 20, { startedAt: null })), "omitted");
  assert.equal(ageOf(activity("a", 20, { startedAt: "no date" })), "omitted");
  assert.equal(ageOf(activity("a", 20, { asOf: "no date" })), "omitted");
  assert.equal(ageOf(activity("a", 20, { rows: [] })), "omitted");
  assert.equal(ageOf(activity("a", 20, { turn: null })), "omitted");
  assert.equal(ageOf(activity("a", 61)), "omitted");
  assert.equal(ageOf(activity("a", -1)), "omitted");

  const none = signalOf("a", read({ ...noTurn("idle"), runId: "a" as Activity["runId"] }));
  assert.ok(none.state === "read");
  assert.deepEqual([none.turn, none.role, "ageMs" in none], [null, null, false]);
});

test("a stopped or ended run isn't a working agent, whatever an older board row says", () => {
  for (const phase of ["stopped", "completed", "failed", "cancelled", "superseded"] as const) {
    const found = agentsOf(runsWith(["a"]), lives(activity("a", 20, { phase, freshness: "stale" })));
    assert.equal(found.rows[0]?.phase, phase);
    assert.deepEqual(found.stale, { known: 0, complete: true });
  }
});

test("missing signals, old answers and incomplete work give no all-clear", () => {
  const fine = lives(activity("a"));
  assert.deepEqual(agentsOf(runsWith(["a"]), fine).stale, { known: 0, complete: true });

  const absent = lives(activity("a"), { ...noTurn("idle"), runId: "b" as Activity["runId"] });
  for (const [runs, live] of [
    [runsWith(["a"], { complete: false }), fine],
    [runsWith(["a", "b"]), fine],
    [runsWith(["a", "b"]), absent],
    [runsWith(["a", "b"]), new Map([...fine, ["b", { state: "loading" } as const]])],
    [runsWith(["a", "b"]), new Map([...fine, ["b", read(activity("a"))]])],
    [runsWith(["a", "b"]), new Map([...fine, ["b", read(activity("b", 5, { freshness: "stale" }), true)]])],
  ] as const) {
    const found = agentsOf(runs, live);
    assert.deepEqual(found.stale, { known: 0, complete: false });
    assert.deepEqual(
      ids(found),
      runs.running.map(({ runId }) => runId),
    );
  }

  const stale = lives(activity("a", 5, { freshness: "stale" }));
  assert.deepEqual(agentsOf(runsWith(["a"], { fresh: false, complete: false }), stale).stale, {
    known: 0,
    complete: false,
  });
});

test("no message text or activity rows come out, and the inputs stay as they were", () => {
  const said: Activity["said"] = {
    state: "live",
    omitted: false,
    messages: [{ sequence: 1, at: "2030-01-01T10:00:00Z", cut: false, lines: ["private words"] }],
  } as never;
  const runs = runsWith(["a", "b"]);
  const live = lives(activity("a", 20, { said }), activity("b", 5, { said, freshness: "stale" }));
  const before = structuredClone({ runs, live });
  const found = agentsOf(runs, live);
  assert.deepEqual({ runs, live }, before);
  assert.doesNotMatch(JSON.stringify(found), /private words|"said"|"rows":\[\{"sequence"|elapsedMs/);
  assert.ok(found.rows.every(({ signal }) => !("said" in signal) && !("rows" in signal)));
});
