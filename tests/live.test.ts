import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import { createBoardController, scenarioSource } from "../src/page/client.ts";
import { liveOf } from "../src/page/live.ts";
import { BASE_NOW, fakeClock, itemRow, sampleActivity, sampleBoard } from "./examples.ts";

const show = (activity: ReturnType<typeof sampleActivity>, failed = false) =>
  liveOf({ state: "read", activity, failed });

test("one line per call says what the agent does and how long it took", () => {
  const view = show(
    sampleActivity([
      ["read_file", 2, 5],
      ["run", 6, 40, "error"],
      ["a_new_tool", 41, 42],
      ["run", 50],
    ]),
  );
  assert.equal(view?.head, "Writer · turn 1 · 1:00");
  assert.deepEqual(
    view?.actions.map(({ at, text, state }) => `${at} ${text} (${state})`),
    [
      "0:02 Read a file, 0:03 (done)",
      "0:06 Ran a command, 0:34, failed (problem)",
      "0:41 Used another tool, 0:01 (done)",
      "0:50 Runs a command, for 0:10 (now)",
    ],
  );
});

// Why: the owner acts on this line. An agent that has gone silent must not look like one at work.
test("without news nothing is said to happen now", () => {
  const calls = [["run", 50]] as const;
  for (const view of [show(sampleActivity(calls), true), show(sampleActivity(calls, { freshness: "stale" }))]) {
    assert.ok(view?.note);
    assert.ok(view.actions.every(({ state }) => state !== "now"));
  }
  assert.match(show(sampleActivity([], { freshness: "absent" }))?.note ?? "", /No news/);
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

  controller.setVisible(false);
  await clock.tick(5_000);
  assert.equal(asked(), 4);
  controller.setVisible(true);
  await flush();
  assert.equal(asked(), 5);

  source.update({ activity: {} }, false);
  await clock.tick(1_000);
  const { live } = controller.getSnapshot();
  assert.ok(live.state === "read" && live.failed, "the last answer stays, as an old one");

  source.update({ board: board("completed") });
  await flush();
  assert.equal(controller.getSnapshot().live.state, "none");
  const before = asked();
  await clock.tick(3_000);
  assert.equal(asked(), before);
});
