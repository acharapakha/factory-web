// What the page says of an agent's own words, and how the server gets them and forgets them.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import capabilities from "@acharapakha/factory-client/examples/projects/ProjectCapabilities/available.json" with {
  type: "json",
};
import activityExample from "@acharapakha/factory-client/examples/session/RunActivity/start.json" with { type: "json" };
import outputExample from "@acharapakha/factory-client/examples/session/RunOutput/live.json" with { type: "json" };
import { createBoardController, scenarioSource } from "../src/page/client.ts";
import { saidOf } from "../src/page/said.ts";
import { boardReads, type Said } from "../src/reads.ts";
import { BASE_NOW, fakeClock, itemRow, sampleActivity, sampleBoard, visit } from "./examples.ts";

const said = (extra: Partial<Said> = {}): Said => ({ state: "none", omitted: false, messages: [], ...extra });
const message = {
  sequence: 4,
  at: new Date(BASE_NOW - 30_000).toISOString(),
  lines: ["I read it.", "", "Then I test."],
  cut: true,
};

// Why: "nothing" must not hide that something was held back, lost or never checked.
test("each way of having no text has a line of its own", () => {
  const note = (value: Said | null, freshness: "running" | "finished" = "running") =>
    saidOf(sampleActivity([], { said: value, freshness }))?.note ?? "";
  assert.match(note(said({ state: "withheld" })), /may contain a secret/);
  assert.match(note(said({ state: "unavailable" })), /couldn't be checked/);
  assert.match(note(said({ omitted: true })), /missing here/);
  assert.match(note(said()), /Nothing .* is here yet/);
  assert.match(note(said(), "finished"), /no longer here/);
  assert.match(note(null), /can't be read/);
  assert.equal(saidOf(sampleActivity([])), undefined);
  const view = saidOf(sampleActivity([], { said: said({ state: "text", messages: [message] }) }));
  assert.deepEqual(view, { messages: [{ key: 4, at: "0:30", text: "I read it.\n\nThen I test.", cut: true }] });
});

// Why: the text is private. After a sign-out nobody at this screen may still read it.
test("the words of the agent are gone with the sign-out and with the ticket", async () => {
  const items = ["item-1", "item-2"].map((id) =>
    itemRow(id, `EX-${id}`, "Keep export fast", "running", { stageId: "implement", phase: "in_turn" }),
  );
  const activity = sampleActivity([], { said: said({ state: "text", messages: [message] }) });
  const steps = [visit("v1", "implement", "run-item-1", [[1, "Reading the parser"]], undefined, BASE_NOW)];
  const source = scenarioSource({
    initial: {
      board: { ...sampleBoard(), items },
      activity: { "run-item-1": activity },
      checkpoints: { "item-1": steps },
    },
    now: BASE_NOW,
  });
  const controller = createBoardController(source, fakeClock());
  const kept = () => /Then I test\.|Reading the parser/.test(JSON.stringify(controller.getSnapshot()));
  controller.setItemId("item-1");
  controller.start();
  await flush();
  assert.ok(kept());
  controller.setItemId("item-2");
  await flush();
  assert.equal(kept(), false);
  controller.setItemId("item-1");
  await flush();
  assert.ok(kept());
  await controller.signOut();
  await flush();
  assert.equal(kept(), false);
});

type Answer = Record<string, unknown>;
function factory(t: TestContext, answers: Record<string, () => Answer | number>) {
  const asked: string[] = [];
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const name = new URL(input instanceof Request ? input.url : input).pathname.split("/").at(-1) ?? "";
    asked.push(name);
    const answer = answers[name]?.() ?? 500;
    return typeof answer === "number"
      ? new Response("", { status: answer })
      : Response.json(answer, { headers: { "Cache-Control": "no-store" } });
  });
  const reads = boardReads({ baseUrl: "http://127.0.0.1:1", token: "t".repeat(43), projectId: "proj-1" }, 0);
  return { reads, asked };
}
const withOutput = { ...capabilities.value, operations: [...capabilities.value.operations, "GetRunOutput"] };
const activityNow = () => ({ ...activityExample.value, turn: 1 });

// Why: a line break, a tab and the sign after an emoji are normal in such text, and would be written out as codes.
test("the server sends the words as lines, and only those of the present turn", async (t) => {
  let turn = 1;
  const text = "One\r\n\tTwo \u26a0\ufe0f <b>";
  const { reads } = factory(t, {
    capabilities: () => withOutput,
    activity: activityNow,
    output: () => ({ ...outputExample.value, turn, messages: [{ ...outputExample.value.messages[0], text }] }),
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.deepEqual((await reads.activity("run-1")).said?.messages[0]?.lines, ["One", "  Two \u26a0 <b>"]);
  // Nobody asks again, and the server forgets it all the same.
  t.mock.timers.tick(1_000);
  turn = 2;
  assert.deepEqual((await reads.activity("run-1")).said, said());
});

// Why: the board is often newer than the factory, and what the agent does must stay visible then.
test("an older factory isn't asked for words, and a failed answer leaves the actions", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const older = factory(t, { capabilities: () => capabilities.value, activity: activityNow });
  assert.equal("said" in (await older.reads.activity("run-1")), false);
  for (const [at, times] of [
    [59_000, 1],
    [61_000, 2],
  ] as const) {
    now = at;
    await older.reads.activity("run-1");
    assert.equal(older.asked.filter((name) => name === "capabilities").length, times, `after ${at} ms`);
  }
  assert.equal(older.asked.includes("output"), false);
  const failing = factory(t, { capabilities: () => withOutput, activity: activityNow, output: () => 500 });
  const activity = await failing.reads.activity("run-1");
  assert.equal(activity.said, null);
  assert.ok(activity.rows.length > 0);
});

// Why: the activity can advance before the separate output read does. Don't pass on words from the previous turn.
test("an earlier output answer is identified without disclosing its text", async (t) => {
  let output = { ...outputExample.value, turn: 1 };
  const { reads } = factory(t, {
    capabilities: () => withOutput,
    activity: () => ({ ...activityNow(), turn: 2 }),
    output: () => output,
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.deepEqual((await reads.activity("run-1")).said, { ...said(), earlierTurn: 1 });
  t.mock.timers.tick(1_000);
  output = { ...output, state: "withheld", messages: [] };
  assert.deepEqual((await reads.activity("run-1")).said, said({ state: "withheld", earlierTurn: 1 }));
});
