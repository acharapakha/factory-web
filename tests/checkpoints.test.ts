import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import workList from "@acharapakha/factory-client/examples/work/WorkList/two-items.json" with { type: "json" };
import workPath from "@acharapakha/factory-client/examples/work/WorkPath/step.json" with { type: "json" };
import { checkpointsOf } from "../src/page/checkpoints.ts";
import { type Board, createBoardController, scenarioSource } from "../src/page/client.ts";
import { itemOf, viewOf } from "../src/page/view.ts";
import { boardReads, type Visits } from "../src/reads.ts";
import { BASE_NOW, fakeClock, itemRow, noTurn, sampleActivity, sampleBoard, visit } from "./examples.ts";

const RUN = "run-item-1";
const read = (visits: Visits, old = false) => ({ state: "read", visits, old }) as const;

// Why: a step called present after its agent has stopped would say that somebody is still at it.
test("a step is present only while the run that told it is at work", () => {
  const write = visit("v1", "implement", RUN, [
    [9, "Reading the export"],
    [4, "Writing the tests"],
  ]);
  const now = (visits: Visits, run?: string, old = false) => checkpointsOf(read(visits, old), run)?.now;
  assert.equal(now([write], RUN), true);
  assert.equal(now([write]), false);
  assert.equal(now([write], RUN, true), false);
  assert.equal(now([write], "run-after-a-restart"), false);
  assert.equal(now([{ ...write, endedAt: write.startedAt }], RUN), false);
  assert.equal(
    now([visit("v0", "implement", RUN, [[30, "Before"]], 20), visit("v2", "implement", "r", [])], RUN),
    false,
  );
});

test("the checkpoint view keeps every visit from a successful read", () => {
  const first = visit("v1", "implement", "run-a", [[60, "Reading"]], 50);
  const review = visit("v2", "review", "run-b", [], 40);
  const again = visit("v3", "implement", "run-c", []);
  const shown = checkpointsOf(read([first, review, again]), "run-c");
  assert.deepEqual([shown?.earlier.map(({ key }) => key), shown?.last?.key], [["v1", "v2"], "v3"]);
  // Why: a visit with no words still belongs on the full timeline.
  assert.equal(checkpointsOf(read([first, review]), undefined)?.last?.key, "v2");
  assert.equal(checkpointsOf(read([]), undefined)?.last, undefined);
  assert.equal(checkpointsOf({ state: "none" }, RUN), undefined);
  assert.deepEqual(
    checkpointsOf(read([visit("v1", null, "r", []), visit("v2", "deploy", "r", [])]), undefined)?.earlier[0]?.name,
    "Unknown part",
  );
});

test("the card says what the agent at work told, and nothing from an old answer or another run", () => {
  const board: Board = { ...sampleBoard(), checkpoints: [{ runId: RUN, now: "Writing the tests" }] };
  const saying = (each: Board, fresh = true) => viewOf(each, BASE_NOW, fresh).underWay.map((card) => card.saying);
  assert.deepEqual(saying(board), ["Writing the tests"]);
  assert.deepEqual(saying(board, false), [undefined]);
  assert.deepEqual(saying({ ...board, checkpoints: [{ runId: "run-before", now: "Reading" }] }), [undefined]);
  assert.deepEqual(saying(sampleBoard()), [undefined]);
  const [first] = board.items;
  assert.ok(first);
  const items = [{ ...first, progress: { ...first.progress, waitsFor: { kind: "resume" as const } } }];
  assert.deepEqual(saying({ ...board, items }), [undefined], "a stopped run says nothing now");
  assert.equal(itemOf(board, "item-1", BASE_NOW).run, RUN);
});

// Why: a missing read must not take anything from the page, and an answer that stops must not stay present.
test("the page asks while the agent works and is in sight, and keeps the last answer when no new one comes", async (t) => {
  const clock = fakeClock();
  const visits = [visit("v1", "implement", RUN, [[4, "Writing the tests"]])];
  const board = (status: "running" | "failed") => ({
    ...sampleBoard(),
    items: [itemRow("item-1", "EX-1", "Title", status, { stageId: "implement", phase: "in_turn", revision: status })],
  });
  const source = scenarioSource({ initial: { board: board("running") }, now: BASE_NOW });
  const controller = createBoardController(source, clock);
  t.after(() => controller.stop());
  const asked = () => source.reads.filter(({ kind }) => kind === "checkpoints").length;
  const state = () => controller.getSnapshot().checkpoints;
  controller.start();
  await flush();
  assert.equal(asked(), 0);
  controller.setItemId("item-1");
  await flush();
  assert.deepEqual([asked(), state()], [1, { state: "unreadable" }]);
  await clock.tick(55_000);
  assert.equal(asked(), 1, "a factory without an answer is not asked all the time");
  source.update({ checkpoints: { "item-1": visits } }, false);
  await clock.tick(5_000);
  assert.deepEqual([asked(), state()], [2, { state: "read", visits, at: "2030-01-01T10:00:00.000Z", old: false }]);
  source.advance(5_000);
  await clock.tick(5_000);
  assert.equal(asked(), 3);
  controller.setVisible(false);
  source.advance(60_000);
  await clock.tick(60_000);
  const old = { state: "read", visits, at: "2030-01-01T10:00:05.000Z", old: true };
  assert.deepEqual([asked(), state()], [3, old]);
  source.update({ checkpoints: {} }, false);
  controller.setVisible(true);
  await flush();
  assert.deepEqual([asked(), state()], [4, { ...old, failed: true }]);
  source.update({ board: board("failed"), checkpoints: { "item-1": visits } }, false);
  source.advance(5_000);
  await clock.tick(5_000);
  assert.deepEqual([asked(), state()], [5, { state: "read", visits, at: "2030-01-01T10:01:10.000Z", old: false }]);
  await clock.tick(120_000);
  assert.equal(asked(), 5, "an item that has ended tells nothing new");
  controller.setItemId("item-2");
  assert.deepEqual(state(), { state: "none" });
});

test("when Live sees the run end its step stops being present and is read once more", async (t) => {
  const clock = fakeClock();
  const visits = [visit("v1", "implement", RUN, [[4, "Writing the tests"]])];
  const last = Promise.withResolvers<undefined>();
  let asked = 0;
  const source = scenarioSource({
    initial: { board: sampleBoard(), activity: { [RUN]: sampleActivity([]) }, checkpoints: { "item-1": visits } },
    intercept: async ({ kind }) => {
      if (kind === "checkpoints" && ++asked === 2) return last.promise;
      return undefined;
    },
  });
  const controller = createBoardController(source, clock);
  t.after(() => controller.stop());
  const present = () => checkpointsOf(controller.getSnapshot().checkpoints, RUN)?.now;
  controller.setItemId("item-1");
  controller.start();
  await flush();
  assert.equal(present(), true);
  source.update({ activity: { [RUN]: noTurn("completed") } }, false);
  await clock.tick(1_000);
  assert.deepEqual([present(), asked], [false, 2]);
  last.resolve(undefined);
  await flush();
  await clock.tick(15_000);
  assert.deepEqual([present(), asked], [false, 2]);
});

// Why: the words on a card are an addition. An older factory refuses this read, and a slow one must not hold the board.
test("the board has the last step of an agent at work, and does without it", { timeout: 20_000 }, async (t) => {
  let path: "answers" | "ended" | "access_denied" | "POLICY_STORE_UNAVAILABLE" | "silent" = "answers";
  const asked: string[] = [];
  const headers = { "Cache-Control": "no-store" };
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    if (pathname.endsWith("/path")) {
      asked.push(pathname);
      if (path === "silent") {
        const signal = input instanceof Request ? input.signal : init?.signal;
        return new Promise<Response>((_, fail) => signal?.addEventListener("abort", () => fail(signal.reason)));
      }
      if (path !== "answers" && path !== "ended") {
        const status = path === "access_denied" ? 404 : 503;
        const type = `urn:factory:problem:${path}`;
        const problem = { type, title: "No", status, code: path, retryable: false, correlationId: "corr-1" };
        return Response.json(problem, { status, headers: { "Content-Type": "application/problem+json" } });
      }
      const passes = workPath.value.passes.map((pass) => ({
        ...pass,
        ...(path === "ended" && { endedAt: pass.startedAt }),
      }));
      return Response.json({ ...workPath.value, itemId: pathname.split("/").at(-2), passes }, { headers });
    }
    if (!pathname.endsWith("/work")) return new Response("", { status: 500 });
    const items = workList.value.items.map((item) => ({
      ...item,
      status: {
        ...item.status,
        tasks: {
          variant: "known",
          items: [{ assignmentId: "a-1", state: "running", run: { runId: "run-1", phase: "in_turn" } }],
          omitted: 0,
        },
      },
    }));
    return Response.json({ projectId: "proj-1", items }, { headers });
  });
  const reads = boardReads({ baseUrl: "http://127.0.0.1:1", token: "t".repeat(43), projectId: "proj-1" }, -1);
  assert.deepEqual((await reads.board()).checkpoints, [{ runId: "run-1", now: "Checking the parser" }]);
  assert.deepEqual(asked, ["/v1/projects/proj-1/work/item-2/path"], "one that has ended is not asked about");
  // The page of that ticket is open beside the board. It takes the same answer, until that is old or was none.
  let later = 0;
  const clock = performance.now.bind(performance);
  t.mock.method(performance, "now", () => clock() + later);
  assert.deepEqual(await reads.checkpoints("item-2"), workPath.value.passes);
  assert.equal(asked.length, 1);
  later = 7_000;
  await reads.checkpoints("item-2");
  assert.equal(asked.length, 2);
  path = "POLICY_STORE_UNAVAILABLE";
  await reads.board();
  path = "answers";
  assert.deepEqual(await reads.checkpoints("item-2"), workPath.value.passes);
  assert.deepEqual(await reads.checkpoints("item-1"), workPath.value.passes);
  for (const answer of ["ended", "access_denied", "POLICY_STORE_UNAVAILABLE", "silent"] as const) {
    path = answer;
    const began = performance.now();
    const { items, checkpoints } = await reads.board();
    assert.ok(performance.now() - began < 6_000, answer);
    assert.deepEqual([items.length, checkpoints], [2, []], answer);
  }
});
