import assert from "node:assert/strict";
import { test } from "node:test";
import { createBoardController, type Live } from "../src/page/controller.ts";
import { lasted } from "../src/page/live.ts";
import { activityList, activityText, asRead } from "../src/page/next/agents/activity.ts";
import { scenarioSource } from "../src/page/scenario-source.ts";
import { fakeClock, noTurn, sampleActivity, sampleBoard } from "./examples.ts";

// Why: the first six requests can still be on their way when a run ends or the owner leaves.
test("a free place goes to the next run and leaving aborts the remaining reads", async () => {
  const clock = fakeClock();
  const ids = Array.from({ length: 10 }, (_, i) => `run-${i}`);
  const gates = new Map<string, PromiseWithResolvers<undefined>>();
  const aborted: string[] = [];
  const source = scenarioSource({
    initial: { board: sampleBoard() },
    intercept: async (q, signal) => {
      if (q.kind !== "activity") return;
      const gate = Promise.withResolvers<undefined>();
      gates.set(q.runId, gate);
      signal.addEventListener("abort", () => aborted.push(q.runId));
      return gate.promise;
    },
  });
  const controller = createBoardController(source, clock);
  controller.start();
  await clock.tick(0);
  const follow = activityList(controller.readActivity, () => {}, clock);
  follow(ids);
  follow(ids);
  assert.deepEqual([...gates.keys()], ids.slice(0, 6));
  gates.get("run-4")?.resolve(undefined);
  await clock.tick(0);
  assert.equal(gates.size, 7);
  follow(ids.slice(1));
  assert.deepEqual(aborted, ["run-0"]);
  assert.equal(gates.size, 8);
  follow([]);
  assert.equal(aborted.length, 7);
  await clock.tick(20000);
  assert.equal(source.reads.filter((q) => q.kind === "activity").length, 8);
  controller.stop();
});

// Why: a missing, mismatched or late answer gives no evidence of silence.
test("activity retries at Live's pace, drops private output, and checks a stopped run again once the answer ages", async () => {
  const clock = fakeClock();
  const runId = "run-1";
  const current = sampleActivity([["search", 1]], { said: null });
  const source = scenarioSource({ initial: { board: sampleBoard(), activity: { [runId]: current, other: current } } });
  const controller = createBoardController(source, clock);
  controller.start();
  await clock.tick(0);
  let live: ReadonlyMap<string, Live> = new Map();
  const follow = activityList(
    controller.readActivity,
    (answers) => {
      live = answers;
    },
    clock,
  );
  const asked = () => source.reads.filter((q) => q.kind === "activity" && q.runId === runId).length;
  follow([runId, "other", "missing"]);
  await clock.tick(999);
  assert.equal(asked(), 1);
  assert.equal(live.get("missing")?.state, "unreadable");
  assert.equal(live.get("other")?.state, "unreadable");
  const read = () => {
    const result = live.get(runId);
    assert.ok(result?.state === "read");
    return result;
  };
  assert.equal(read().old, false);
  assert.ok(!("said" in read().activity));
  source.update({ activity: {} }, false);
  follow([runId]);
  await clock.tick(1);
  assert.equal(asked(), 2);
  assert.equal(read().old, true);
  source.update({ activity: { [runId]: { ...noTurn("stopped"), runId: current.runId } } }, false);
  await clock.tick(1000);
  assert.equal(read().activity.phase, "stopped");
  assert.equal(read().old, false);
  source.update({ activity: { [runId]: current } }, false);
  await clock.tick(5999);
  follow([runId]);
  assert.equal(asked(), 3);
  await clock.tick(1);
  assert.ok(read().old);
  follow([runId]);
  follow([runId]);
  await clock.tick(0);
  assert.equal(asked(), 4);
  assert.equal(read().activity.phase, "in_turn");
  assert.equal(read().old, false);
  follow([]);
  controller.stop();
});

// Why: an activity read has the same authority as a ticket read.
test("a refused activity read clears the board and cancels other reads", async () => {
  const clock = fakeClock();
  let aborted = false;
  const source = scenarioSource({
    initial: { board: sampleBoard() },
    intercept: async (q, signal) => {
      if (q.kind !== "activity") return;
      if (q.runId === "refused") return { ok: false, problem: "login_refused" };
      return new Promise<undefined>((resolve) =>
        signal.addEventListener("abort", () => {
          aborted = true;
          resolve(undefined);
        }),
      );
    },
  });
  const controller = createBoardController(source, clock);
  controller.start();
  await clock.tick(0);
  const follow = activityList(controller.readActivity, () => assert.fail("no row should receive an answer"), clock);
  follow(["refused", "slow"]);
  await clock.tick(0);
  assert.deepEqual(controller.getSnapshot().connection, { state: "failed", problem: "login_refused" });
  assert.ok(aborted);
  follow([]);
  controller.stop();
});

// Why: a newer activity answer can overtake a board that still lists the run.
test("only a present turn describes work in progress", () => {
  const activity = sampleActivity([
    ["search", 1],
    ["read_file", 2, 3],
    ["edit_file", 5, 6],
  ]);
  const live = { state: "read", activity, old: false } as const;
  assert.match(activityText(live) ?? "", /Searches the files/);
  assert.equal(activityText({ ...live, old: true }), "Changed a file, 1s\nSearches the files, for 59s");
  // Without a board the last answer stands, and the page says from when it is.
  assert.deepEqual(
    [
      ...asRead(
        new Map([
          ["run", { ...live, old: true }],
          ["other", { state: "unreadable" }],
        ]),
      ),
    ],
    [["run", live]],
  );
  for (const phase of ["stopped", "completed", "cancelled"]) {
    assert.doesNotMatch(activityText({ ...live, activity: { ...activity, phase } }) ?? "", /Searches/);
  }
});

// Why: crossing a minute must never round up the measured silence.
test("the signal uses only completed seconds, minutes and hours", () => {
  assert.deepEqual([0, 59999, 60000, 195000, 3600000].map(lasted), ["0s", "59s", "1m 0s", "3m 15s", "1h 0m"]);
});

// Why: the first agent to answer on return must not erase the other agents' last reported turns.
test("paused activity stays marked old until each run answers", async () => {
  const clock = fakeClock();
  const activity = sampleActivity([]);
  let live: ReadonlyMap<string, Live> = new Map();
  const follow = activityList(
    (id, receive) => {
      const timer = clock.setTimeout(
        () =>
          receive(
            id === activity.runId
              ? { ok: true, value: activity, at: activity.asOf }
              : { ok: false, problem: "no_answer" },
          ),
        id === activity.runId ? 2 : 1,
      );
      return () => clock.clearTimeout(timer);
    },
    (next) => {
      live = next;
    },
    clock,
  );
  const ids = [activity.runId, "other"];
  follow(ids);
  await clock.tick(2);
  follow(ids, true);
  follow(ids);
  await clock.tick(1);
  const paused = live.get(activity.runId);
  assert.equal(paused?.state, "read");
  if (paused?.state === "read") assert.equal(paused.old, true);
  assert.equal(activityText(paused), "No action of this turn is on record here. The agent may think or write.");
  follow([]);
});
