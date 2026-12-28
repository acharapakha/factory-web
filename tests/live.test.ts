import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import { createBoardController, type Review, scenarioSource } from "../src/page/client.ts";
import { liveOf } from "../src/page/live.ts";
import { boardReads } from "../src/reads.ts";
import { BASE_NOW, DIGEST_A, fakeClock, itemRow, noTurn, sampleActivity, sampleBoard } from "./examples.ts";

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
  assert.match(show(sampleActivity([], { freshness: "stale", rows: [] }))?.note ?? "", /No news/);
  assert.match(show(noTurn("idle"))?.head ?? "", /between two turns/);
  assert.match(show(noTurn("idle"), true)?.head ?? "", /isn't known/);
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
test("an answer grows old from its question on, and a run that does nothing isn't asked for again", async () => {
  const items = [itemRow("item-1", "EX-1", "Keep export fast", "running", { stageId: "implement", phase: "in_turn" })];
  for (const phase of ["completed", "stopped"] as const) {
    const clock = fakeClock();
    let held: PromiseWithResolvers<undefined> | undefined;
    const source = scenarioSource({
      initial: { board: { ...sampleBoard(), items }, activity: { "run-item-1": sampleActivity([["run", 1]]) } },
      now: BASE_NOW,
      intercept: async ({ kind }) => (kind === "activity" ? held?.promise : undefined),
    });
    const controller = createBoardController(source, clock);
    const live = () => {
      const { live } = controller.getSnapshot();
      assert.ok(live.state === "read");
      return live;
    };
    controller.setItemId("item-1");
    controller.start();
    await flush();
    held = Promise.withResolvers();
    await clock.tick(5_900);
    assert.equal(live().old, false);
    await clock.tick(200);
    assert.ok(live().old);
    await clock.tick(3_000);
    held.resolve(undefined);
    await flush();
    assert.ok(live().old, "the late answer is no news");

    held = undefined;
    source.update({ activity: { "run-item-1": noTurn(phase) } }, false);
    await clock.tick(1_000);
    assert.equal(live().activity.phase, phase);
    const asked = () => source.reads.filter(({ kind }) => kind === "activity").length;
    const before = asked();
    controller.setVisible(false);
    controller.setVisible(true);
    await clock.tick(20_000);
    assert.equal(asked(), before);
  }
});

// Why: a page in the background can miss that the change was sent back and written anew.
test("what a review said is gone as soon as the ticket is a step on, also out of sight", async () => {
  const clock = fakeClock();
  const board = (traversalSeq: number) => ({
    ...sampleBoard(),
    items: [
      itemRow("item-1", "EX-1", "Title", "running", { stageId: "ship", traversalSeq, revision: `${traversalSeq}` }),
    ],
  });
  const review = {
    variant: "answered",
    runId: "run-1",
    headRevision: "a".repeat(40),
    diffDigest: DIGEST_A,
    answer: "approve",
    summary: "Fine.",
    reasons: [],
    lookedAt: [],
  } as unknown as Review;
  const held = Promise.withResolvers<undefined>();
  let boards = 0;
  const source = scenarioSource({
    initial: { board: board(3), reviews: { "item-1": review } },
    now: BASE_NOW,
    intercept: async ({ kind }) => (kind === "board" && ++boards === 2 ? held.promise : undefined),
  });
  const controller = createBoardController(source, clock);
  controller.setItemId("item-1");
  controller.start();
  await flush();
  assert.equal(controller.getSnapshot().review?.variant, "answered");
  source.update({ board: board(6), reviews: {} }, false);
  await clock.tick(5_000);
  assert.equal(boards, 2);
  // The question is on its way when the page goes out of sight.
  controller.setVisible(false);
  held.resolve(undefined);
  await flush();
  assert.equal(controller.getSnapshot().review, undefined);
});

// Why: each open tab asks every second. The factory must not get a question from each.
test("tabs that ask within a second share one answer", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  let count = 0;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    if (new URL(input instanceof Request ? input.url : input).pathname.endsWith("/activity")) count += 1;
    return Response.json(
      { projectId: "proj-1", attemptId: "attempt-1", ...sampleActivity([["run", 1]]) },
      { headers: { "Cache-Control": "no-store" } },
    );
  });
  const { activity } = boardReads({ baseUrl: "http://127.0.0.1:1", token: "t".repeat(43), projectId: "proj-1" }, 0);
  for (const [at, asked] of [
    [0, 1],
    [950, 1],
    [1_001, 2],
  ] as const) {
    now = at;
    assert.equal((await activity("run-1")).turn, 1);
    assert.equal(count, asked, `after ${at} ms`);
  }
});
