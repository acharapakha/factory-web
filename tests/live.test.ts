import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import { createBoardController, scenarioSource } from "../src/page/client.ts";
import { liveOf } from "../src/page/live.ts";
import { BASE_NOW, fakeClock, itemRow, sampleActivity, sampleBoard } from "./examples.ts";

const show = (activity: ReturnType<typeof sampleActivity>, old = false) => liveOf({ state: "read", activity, old });

test("one line per call says what the agent does and how long it took", () => {
  const view = show(
    sampleActivity([
      ["read_file", 2, 5],
      ["run", 6, 40, "error"],
      [null, 41, 42],
      ["run", 50],
    ]),
  );
  assert.equal(view?.head, "Writer · turn 1 · 1:00");
  assert.deepEqual(
    view?.actions.map(({ at, text, state }) => `${at} ${text} (${state})`),
    [
      "0:02 Read a file, 0:03 (done)",
      "0:06 Tried to run a command, 0:34, failed (problem)",
      "0:41 Used another tool, 0:01 (done)",
      "0:50 Runs a command, for 0:10 (now)",
    ],
  );
});

// Why: the owner acts on this line. An agent that has gone silent must not look like one at work.
test("without news nothing is said to happen now", () => {
  const old = show(sampleActivity([["run", 50]]), true);
  assert.equal(old?.actions[0]?.text, "Began to run a command, end not known");
  assert.match(old?.note ?? "", /how it was before/);
  for (const freshness of ["stale", "absent"] as const)
    assert.match(show(sampleActivity([], { freshness, rows: [] }))?.note ?? "", /No news/);
  const between = { turn: null, role: null, startedAt: null, freshness: "absent" as const, rows: [], phase: "idle" };
  assert.match(show(sampleActivity([], between))?.head ?? "", /between two turns/);
  assert.match(show(sampleActivity([], between), true)?.head ?? "", /isn't known/);
});

// Why: rows can get lost between the runner and the factory. Then a command that has long ended would seem to run on.
test("a call that began before lost rows isn't said to go on", () => {
  const activity = sampleActivity([
    ["edit_file", 1],
    ["run", 50],
  ]);
  const rows = activity.rows.map((row) => (row.call === 2 ? { ...row, sequence: row.sequence + 5 } : row));
  assert.deepEqual(
    show({ ...activity, rows })?.actions.map(({ state }) => state),
    ["problem", "now"],
  );
});

// Why: the page asks every second, so it must stop when nobody looks, the agent is done or the page is left.
test("the page asks once a second only while the agent works and the page is in sight", async () => {
  const clock = fakeClock();
  const board = (phase: string) => ({
    ...sampleBoard(),
    items: [itemRow("item-1", "EX-1", "Keep export fast", "running", { stageId: "implement", phase })],
  });
  const source = scenarioSource({
    initial: { board: board("in_turn"), activity: { "run-item-1": sampleActivity([["run", 1]]) } },
    now: BASE_NOW,
  });
  const controller = createBoardController(source, clock);
  const asked = () => source.reads.filter(({ kind }) => kind === "activity").length;
  controller.start();
  await flush();
  await clock.tick(3_000);
  assert.equal(asked(), 0, "the list asks for no run");

  controller.setItemId("item-1");
  await flush();
  assert.equal(controller.getSnapshot().live.state, "read");
  await clock.tick(3_000);
  assert.equal(asked(), 4);

  const old = () => {
    const { live } = controller.getSnapshot();
    return live.state === "read" && live.old;
  };
  assert.equal(old(), false);
  controller.setVisible(false);
  assert.ok(old(), "whoever comes back must not see it as new");
  await clock.tick(5_000);
  assert.equal(asked(), 4);
  controller.setVisible(true);
  await flush();
  assert.equal(asked(), 5);

  source.update({ activity: {} }, false);
  await clock.tick(1_000);
  assert.ok(old(), "the last answer stays, as an old one");

  source.update({ board: board("completed") });
  await flush();
  assert.equal(controller.getSnapshot().live.state, "none");
  const before = asked();
  await clock.tick(3_000);
  assert.equal(asked(), before);
});

// Why: a slow factory gives no answer for a while, and the board can be out of reach when a run ends.
test("an answer grows old while the next one hangs, and a run that is over isn't asked for again", async () => {
  const clock = fakeClock();
  let hang = false;
  const items = [itemRow("item-1", "EX-1", "Keep export fast", "running", { stageId: "implement", phase: "in_turn" })];
  const source = scenarioSource({
    initial: { board: { ...sampleBoard(), items }, activity: { "run-item-1": sampleActivity([["run", 1]]) } },
    now: BASE_NOW,
    intercept: ({ kind }) => (hang && kind === "activity" ? new Promise(() => {}) : Promise.resolve(undefined)),
  });
  const controller = createBoardController(source, clock);
  controller.setItemId("item-1");
  controller.start();
  await flush();
  hang = true;
  await clock.tick(5_900);
  const old = () => {
    const { live } = controller.getSnapshot();
    return live.state === "read" && live.old;
  };
  assert.equal(old(), false);
  await clock.tick(200);
  assert.ok(old());

  hang = false;
  source.update(
    { activity: { "run-item-1": sampleActivity([], { phase: "completed", turn: null, rows: [] }) } },
    false,
  );
  await clock.tick(15_000);
  const asked = source.reads.filter(({ kind }) => kind === "activity").length;
  await clock.tick(20_000);
  assert.equal(source.reads.filter(({ kind }) => kind === "activity").length, asked);
});
