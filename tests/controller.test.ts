import assert from "node:assert/strict";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import { build } from "vite";
import type { Outcome, Press } from "../src/actions.ts";
import { againLabel, outcomeText } from "../src/page/action-words.ts";
import { cachedSource } from "../src/page/cache.ts";
import { createBoardController, type ReadResult, scenarioSource } from "../src/page/client.ts";
import { keptRunActions } from "../src/page/next/ui/detail.ts";
import { mayStop } from "../src/page/presses.ts";
import { unready } from "../src/page/project-words.ts";
import { createProjectsStore } from "../src/page/projects-store.ts";
import { evaluateQueue, isFresh, queueOf } from "../src/page/view.ts";
import type { ProjectRow } from "../src/projects.ts";
import {
  BASE_NOW,
  DIGEST_A,
  DIGEST_B,
  fakeClock,
  itemRow,
  openApproval,
  sampleActivity,
  sampleApprovalDetail,
  sampleBoard,
  sampleQueue,
  sampleUsage,
} from "./examples.ts";

test("the client exposes only the controller and scenario factories at runtime", async () => {
  assert.deepEqual(Object.keys(await import("../src/page/client.ts")), ["createBoardController", "scenarioSource"]);
});

// Why: sign-in must happen through the source without views touching HTTP, and a late read from before sign-out must not revive the old session.
test("controller handles sign-in, wrong codes, and discards a late read after sign-out", async () => {
  const clock = fakeClock();
  const held = Promise.withResolvers<ReadResult<"board">>();
  let holdNextBoard = false;
  const source = scenarioSource({
    initial: { board: sampleBoard(), queue: sampleQueue() },
    now: BASE_NOW,
    signInCode: "ABCD-EFGH",
    intercept: async (query) => {
      if (query.kind === "board" && holdNextBoard) {
        holdNextBoard = false;
        return held.promise;
      }
      return undefined;
    },
  });
  const controller = createBoardController(source, clock);
  controller.start();
  await flush();
  assert.deepEqual(controller.getSnapshot().connection, { state: "signed_out" });

  assert.deepEqual(await controller.signIn("WRONG"), { ok: false, problem: "wrong_code" });
  assert.deepEqual(await controller.signIn("abcd efgh"), { ok: true });
  await flush();
  assert.equal(controller.getSnapshot().connection.state, "shown");

  // Trigger a board read that hangs, sign out via another path, then resolve the old read late.
  holdNextBoard = true;
  await clock.tick(5_000);
  assert.equal(holdNextBoard, false);
  const snapshots: ReturnType<typeof controller.getSnapshot>[] = [];
  controller.subscribe(() => snapshots.push(controller.getSnapshot()));
  source.signOut("WXYZ-2345");
  assert.ok(snapshots.length > 0, "sign-out is immediate");
  held.resolve({ ok: true, value: sampleBoard(), at: new Date(BASE_NOW).toISOString() });
  await flush();
  await clock.tick(10_000);
  for (const snapshot of snapshots) {
    assert.deepEqual(snapshot.connection, { state: "signed_out", ended: true });
    assert.equal(snapshot.queue.queue, undefined);
  }

  controller.stop();
  assert.equal(clock.pendingCount, 0);
});

test("sign-out waits for confirmation and clears the project without losing the item address", async (t) => {
  const source = scenarioSource({ initial: { board: sampleBoard() } });
  const controller = createBoardController(source, fakeClock());
  t.after(() => controller.stop());
  controller.setItemId("item-1");
  controller.start();
  await flush();
  const failure = t.mock.method(source, "endSession", async () => false);
  assert.equal(await controller.signOut(), false);
  assert.equal(controller.getSnapshot().connection.state, "shown");
  failure.mock.restore();
  assert.equal(await controller.signOut(), true);
  assert.deepEqual(controller.getSnapshot().connection, { state: "signed_out", ended: true });
  assert.equal(controller.getSnapshot().itemId, "item-1");
  assert.deepEqual(await source.read({ kind: "board" }, new AbortController().signal), {
    ok: false,
    problem: "signed_out",
  });
});

// A rejected detail read must invalidate the whole session, including another read already in flight.
test("an approval refused by the session clears the item and cancels its usage read", async () => {
  const clock = fakeClock();
  let usageSignal: AbortSignal | undefined;
  const source = scenarioSource({
    initial: { board: sampleBoard(), approvals: { "appr-2": { ok: false, problem: "signed_out" } } },
    intercept: async (query, signal) => {
      if (query.kind !== "usage") return undefined;
      usageSignal = signal;
      return new Promise(() => {});
    },
  });
  const controller = createBoardController(source, clock);
  controller.setItemId("item-2");
  controller.start();
  await flush();
  assert.equal(controller.getSnapshot().connection.state, "signed_out");
  assert.deepEqual(controller.getSnapshot().approvals, {});
  assert.ok(usageSignal?.aborted);
  controller.stop();
  assert.equal(clock.pendingCount, 0);
});

test("board polling survives a timeout, a late success and a rejected promise", async () => {
  const clock = fakeClock();
  const held = Promise.withResolvers<ReadResult<"board">>();
  let attempts = 0;
  const source = scenarioSource({
    initial: { board: sampleBoard() },
    intercept: async ({ kind }) => {
      if (kind !== "board") return;
      attempts += 1;
      if (attempts === 1) return held.promise;
      if (attempts === 2) throw new Error("offline");
      return undefined;
    },
  });
  const controller = createBoardController(source, clock);
  controller.start();
  await clock.tick(15_000);
  assert.deepEqual(controller.getSnapshot().connection, { state: "failed", problem: "offline" });
  held.resolve({ ok: true, value: sampleBoard(), at: new Date(BASE_NOW).toISOString() });
  await flush();
  assert.equal(controller.getSnapshot().connection.state, "failed");
  await clock.tick(5_000);
  assert.equal(attempts, 2);
  await clock.tick(5_000);
  assert.equal(controller.getSnapshot().connection.state, "shown");
  controller.stop();
});

test("a new project with matching IDs and revisions inherits neither approval nor late usage", async () => {
  const clock = fakeClock();
  const held = Promise.withResolvers<ReadResult<"usage">>();
  let first = true;
  const source = scenarioSource({
    initial: { board: sampleBoard(), approvals: { "appr-2": sampleApprovalDetail() } },
    intercept: async ({ kind }) => {
      if (kind !== "usage" || !first) return undefined;
      first = false;
      return held.promise;
    },
  });
  const controller = createBoardController(source, clock);
  controller.setItemId("item-2");
  controller.start();
  await flush();
  const approval = () => Object.values(controller.getSnapshot().approvals)[0];
  assert.equal(approval()?.state, "read");
  const states: string[] = [];
  controller.subscribe(() => states.push(approval()?.state ?? "absent"));
  source.set({ board: { ...sampleBoard(), projectId: "proj-2" } });
  await flush();
  held.resolve({ ok: true, value: sampleUsage, at: new Date(BASE_NOW).toISOString() });
  await flush();
  assert.equal(controller.getSnapshot().usage.state, "unreadable");
  assert.equal(approval()?.state, "unreadable");
  assert.ok(!states.includes("read"), "no old approval even while the new answer loads");
  controller.stop();
});

test("stopping clears private data and restarting publishes the current time before the next answer", async () => {
  const clock = fakeClock();
  const source = scenarioSource({
    initial: {
      board: sampleBoard(),
      approvals: { "appr-2": sampleApprovalDetail() },
      usage: { "item-2": sampleUsage },
    },
  });
  const controller = createBoardController(source, clock);
  controller.setItemId("item-2");
  controller.start();
  await flush();
  assert.equal(controller.getSnapshot().usage.state, "read");
  controller.stop();
  assert.equal(controller.getSnapshot().connection.state, "loading");
  assert.deepEqual(controller.getSnapshot().approvals, {});
  assert.equal(controller.getSnapshot().usage.state, "loading");
  source.signOut();
  controller.setItemId(undefined);
  clock.jump(60_000);
  controller.start();
  assert.equal(controller.getSnapshot().now, clock.now());
  await flush();
  assert.equal(controller.getSnapshot().connection.state, "signed_out");
  assert.deepEqual(controller.getSnapshot().approvals, {});
  assert.equal(controller.getSnapshot().usage.state, "loading");
  controller.stop();
});

// Why: hidden tabs must stop polling; returning after an outage must update `now` at once before any reply, and failed refreshes keep the last board.
test("controller pauses board polling when hidden, refreshes clock on return, and keeps last board on failure", async () => {
  const clock = fakeClock();
  const source = scenarioSource({
    initial: { board: sampleBoard(), queue: sampleQueue() },
    now: BASE_NOW,
  });
  const controller = createBoardController(source, clock);
  controller.start();
  await flush();
  controller.setItemId("item-2");
  await flush();
  const approvalReads = () => source.reads.filter((q) => q.kind === "approval").length;
  assert.equal(approvalReads(), 1);
  const initialReads = source.reads.filter((q) => q.kind === "board").length;
  assert.equal(initialReads, 1);

  controller.setVisible(false);
  await clock.tick(60_000);
  assert.equal(source.reads.filter((q) => q.kind === "board").length, 1, "no board polls while hidden");
  assert.equal(approvalReads(), 1, "no approval polls while hidden");

  // Simulate sleeping tab returning 2 hours later while the next read fails.
  source.update({ board: { ok: false, problem: "no_answer" } }, false);
  clock.jump(2 * 3_600_000);
  controller.setVisible(true);
  // Immediately after visibilitychange, `now` has already advanced before the read resolves.
  assert.equal(controller.getSnapshot().now, BASE_NOW + 60_000 + 2 * 3_600_000);
  await flush();
  assert.equal(approvalReads(), 2, "resume incomplete approval immediately");
  const afterFailure = controller.getSnapshot().connection;
  assert.equal(afterFailure.state, "shown");
  if (afterFailure.state === "shown") assert.equal(afterFailure.problem, "no_answer");

  controller.stop();
});

// Why: an approval whose digest changes while a read is in flight must discard the stale response, and an incomplete approval must retry until whole.
test("controller retries incomplete approvals and discards a late reply when the request is replaced", async () => {
  const clock = fakeClock();
  const held = Promise.withResolvers<ReadResult<"approval">>();
  let holdFirstApproval = true;
  let abortedFirst = false;

  const source = scenarioSource({
    initial: {
      board: sampleBoard(),
      approvals: { "appr-2": sampleApprovalDetail({ scopeDigest: DIGEST_A, decidable: false }) },
      usage: { "item-2": sampleUsage },
    },
    now: BASE_NOW,
    intercept: async (query, signal) => {
      if (query.kind === "approval" && holdFirstApproval) {
        holdFirstApproval = false;
        signal.addEventListener("abort", () => {
          abortedFirst = true;
        });
        return held.promise;
      }
      return undefined;
    },
  });

  const controller = createBoardController(source, clock);
  controller.setItemId("item-2");
  controller.start();
  await flush();
  const approvals = () => Object.values(controller.getSnapshot().approvals);
  assert.deepEqual(approvals()[0], { state: "loading" });

  // Scripted replacement arrives via `changes()` while the old approval read is still pending.
  source.update({
    board: sampleBoard({ approvals: [openApproval({ scopeDigest: DIGEST_B, decidable: true })] }),
    approvals: { "appr-2": sampleApprovalDetail({ scopeDigest: DIGEST_B, decidable: false }) },
  });
  await flush();
  assert.equal(abortedFirst, true, "superseded approval read was aborted");

  const firstB = approvals()[0];
  assert.equal(firstB?.state, "read");
  if (firstB?.state === "read") assert.equal(firstB.detail.decidable, false);

  // Late reply for digest A resolves now and must be ignored.
  held.resolve({
    ok: true,
    value: sampleApprovalDetail({ scopeDigest: DIGEST_A }),
    at: new Date(BASE_NOW).toISOString(),
  });
  await flush();
  assert.deepEqual(approvals(), [firstB]);

  // Because board says decidable=true while detail says decidable=false, controller retries after 5s.
  source.update({ approvals: { "appr-2": sampleApprovalDetail({ scopeDigest: DIGEST_B, decidable: true }) } }, false);
  await clock.tick(5_000);
  const wholeB = approvals()[0];
  assert.equal(wholeB?.state, "read");
  if (wholeB?.state === "read") assert.equal(wholeB.detail.decidable, true);

  // Once whole, no further approval polls occur.
  const readsBefore = source.reads.filter((q) => q.kind === "approval").length;
  await clock.tick(20_000);
  assert.equal(source.reads.filter((q) => q.kind === "approval").length, readsBefore);

  controller.stop();
});

// Why: usage reads cost a sum over all turns; the board list must never ask, and an item must ask once per step only.
test("controller reads usage only on an open item, once per step, and clears it on failure without retrying", async () => {
  const clock = fakeClock();
  const source = scenarioSource({
    initial: {
      board: sampleBoard(),
      approvals: { "appr-2": sampleApprovalDetail() },
      usage: { "item-2": sampleUsage },
      queue: sampleQueue(),
    },
    now: BASE_NOW,
  });

  const controller = createBoardController(source, clock);
  controller.start();
  await flush();
  assert.equal(source.reads.filter((q) => q.kind === "usage").length, 0, "board list reads no usage");

  controller.setItemId("item-2");
  await flush();
  assert.equal(source.reads.filter((q) => q.kind === "usage").length, 1);
  assert.equal(controller.getSnapshot().usage.state, "read");

  // Multiple board polls on the same revision must not trigger another usage read.
  await clock.tick(15_000);
  assert.equal(source.reads.filter((q) => q.kind === "usage").length, 1);

  const previous = controller.getSnapshot().usage;
  const duringRefresh: (typeof previous)[] = [];
  controller.subscribe(() => duringRefresh.push(controller.getSnapshot().usage));
  // Item advances to revision 2 and usage fails: previous numbers are cleared and not retried.
  source.update({
    board: sampleBoard({ revision2: "2" }),
    usage: { "item-2": { ok: false, problem: "no_answer" } },
  });
  await flush();
  assert.equal(source.reads.filter((q) => q.kind === "usage").length, 2);
  assert.deepEqual(duringRefresh[0], previous, "keep the timestamped reading while the new step loads");
  assert.deepEqual(controller.getSnapshot().usage, { state: "unreadable" });

  await clock.tick(15_000);
  assert.equal(source.reads.filter((q) => q.kind === "usage").length, 2, "failed usage read is not retried");

  duringRefresh.length = 0;
  source.update({ board: sampleBoard({ revision2: "3" }), usage: { "item-2": sampleUsage } });
  await flush();
  assert.deepEqual(duringRefresh[0], { state: "unreadable" });
  assert.equal(controller.getSnapshot().usage.state, "read");

  controller.stop();
});

test("slow usage settles before one read for the newest step, keeping a failure visible until recovery", async (t) => {
  const first = Promise.withResolvers<ReadResult<"usage">>();
  const next = Promise.withResolvers<ReadResult<"usage">>();
  const pending = [first, next];
  const source = scenarioSource({
    initial: { board: sampleBoard() },
    intercept: async ({ kind }) => (kind === "usage" ? pending.shift()?.promise : undefined),
  });
  const controller = createBoardController(source, fakeClock());
  t.after(() => controller.stop());
  controller.setItemId("item-2");
  controller.start();
  await flush();
  for (const revision2 of ["2", "3"]) {
    source.update({ board: sampleBoard({ revision2 }) });
    await flush();
  }
  const reads = () => source.reads.filter((q) => q.kind === "usage").length;
  assert.equal(reads(), 1);
  first.resolve({ ok: false, problem: "no_answer" });
  await flush();
  assert.equal(reads(), 2);
  assert.equal(controller.getSnapshot().usage.state, "unreadable");
  next.resolve({ ok: true, value: sampleUsage, at: new Date(BASE_NOW).toISOString() });
  await flush();
  assert.equal(controller.getSnapshot().usage.state, "read");
  assert.equal(reads(), 2);
});

// Why: queue polling belongs to the board, slows down to 10s (2s while asking), stops when hidden or on an item, and aborts in-flight reads on manual refresh.
test("controller manages queue cadence, manual refresh cancellation, and pauses on item pages or when hidden", async () => {
  const clock = fakeClock();
  const heldQueue = Promise.withResolvers<ReadResult<"queue">>();
  let holdRegular = false;
  let regularAborted = false;
  let nowAsks = 0;

  const source = scenarioSource({
    initial: {
      board: sampleBoard(),
      queue: (askNow) => {
        if (askNow) {
          nowAsks += 1;
          return sampleQueue({ refreshFrom: new Date(BASE_NOW + 60_000).toISOString() });
        }
        return sampleQueue({ asking: false });
      },
    },
    now: BASE_NOW,
    intercept: async (query, signal) => {
      if (query.kind === "queue" && !query.askNow && holdRegular) {
        holdRegular = false;
        signal.addEventListener("abort", () => {
          regularAborted = true;
        });
        return heldQueue.promise;
      }
      return undefined;
    },
  });

  const controller = createBoardController(source, clock);
  controller.setQueueOpen(true);
  controller.start();
  await flush();
  assert.equal(controller.getSnapshot().queue.queue?.source, "linear");
  assert.equal(source.reads.filter((q) => q.kind === "queue").length, 1);

  // Start a regular poll at 10s that hangs, then press manual refresh.
  holdRegular = true;
  await clock.tick(10_000);
  controller.refreshQueue();
  assert.equal(regularAborted, true, "manual refresh aborts in-flight regular queue poll");
  await flush();
  assert.equal(nowAsks, 1);
  assert.equal(controller.getSnapshot().queue.refreshFrom, new Date(BASE_NOW + 60_000).toISOString());
  heldQueue.resolve({ ok: true, value: sampleQueue(), at: new Date(BASE_NOW).toISOString() });
  await flush();

  // Opening a full ticket leaves the board.
  controller.setQueueOpen(false);
  const queueReadsBeforeItem = source.reads.filter((q) => q.kind === "queue").length;
  controller.setItemId("item-2");
  await clock.tick(30_000);
  assert.equal(source.reads.filter((q) => q.kind === "queue").length, queueReadsBeforeItem);

  controller.stop();
});

test("All projects cancels the queue until the board returns", async (t) => {
  const clock = fakeClock();
  const held = Promise.withResolvers<ReadResult<"queue">>();
  const source = scenarioSource({
    initial: { board: sampleBoard(), queue: sampleQueue() },
    intercept: async (query) => (query.kind === "queue" && query.askNow ? held.promise : undefined),
  });
  const controller = createBoardController(source, clock);
  t.after(() => controller.stop());
  const asked = () => source.reads.filter(({ kind }) => kind === "queue").length;
  controller.setQueueOpen(true);
  controller.start();
  await flush();
  controller.refreshQueue();
  controller.setQueueOpen(false);
  held.resolve({ ok: false, problem: "login_refused" });
  await flush();
  await clock.tick(20_000);
  assert.equal(controller.getSnapshot().connection.state, "shown");
  assert.equal(asked(), 2);
  controller.setQueueOpen(true);
  await flush();
  assert.equal(asked(), 3);
  assert.ok(controller.getSnapshot().queue.queue);
});

// Why: production bundles must omit scenario selection, invented answers and test credentials.
test("production page bundle omits scenarioSource", async () => {
  const built = await build({
    root: join(import.meta.dirname, ".."),
    configFile: false,
    logLevel: "error",
    build: { write: false, assetsInlineLimit: 0 },
  });
  const chunks = (Array.isArray(built) ? built : "output" in built ? [built] : [])
    .flatMap((part) => part.output)
    .flatMap((file) => (file.type === "chunk" && file.fileName.endsWith(".js") ? [file] : []));
  assert.ok(chunks.length > 0);
  const moduleIds = chunks.flatMap((chunk) => chunk.moduleIds);
  assert.equal(
    moduleIds.some((id) => id.includes("scenario-source")),
    false,
    "scenario-source.ts must not enter the production bundle",
  );
  const js = chunks.map((chunk) => chunk.code).join("\n");
  assert.equal(js.includes("signInCode"), false);
});

// The board may return first when the page wakes up. The tracker timestamp is still young.
test("a fresh board cannot renew the queue after two minutes out of sight", async (t) => {
  const clock = fakeClock();
  const held = Promise.withResolvers<ReadResult<"queue">>();
  const queue = sampleQueue();
  const source = scenarioSource({
    initial: { board: sampleBoard(), queue },
    intercept: async ({ kind }) => (kind === "queue" && clock.now() > BASE_NOW ? held.promise : undefined),
  });
  const controller = createBoardController(source, clock);
  t.after(() => controller.stop());
  function page() {
    const { connection, queue, now } = controller.getSnapshot();
    assert.equal(connection.state, "shown");
    assert.ok(Date.parse(connection.board.asOf) > now - 60_000);
    assert.ok(queue.queue);
    return evaluateQueue(queue.queue, { boardFresh: true, readAt: queue.readAt, failed: queue.failed, now });
  }
  controller.setQueueOpen(true);
  controller.start();
  await flush();
  assert.equal(page()?.ready[0]?.state, "ready");
  controller.setVisible(false);
  clock.jump(120_000);
  const at = new Date(clock.now()).toISOString();
  source.update({ board: sampleBoard({ asOf: at }) }, false);
  controller.setVisible(true);
  await flush();
  assert.equal(page()?.ready[0]?.state, "was_ready");
  assert.equal(page()?.current, false);
  held.resolve({ ok: true, value: queue, at });
  await flush();
  assert.equal(page()?.ready[0]?.state, "ready");
});

const refused = { ok: false, problem: "login_refused" } as const;

function checkRefusal(controller: ReturnType<typeof createBoardController>) {
  const snapshot = controller.getSnapshot();
  assert.deepEqual(snapshot.connection, { state: "failed", problem: "login_refused" });
  assert.equal(snapshot.itemId, undefined);
  assert.deepEqual(snapshot.approvals, {});
  assert.deepEqual(snapshot.usage, { state: "loading" });
  assert.deepEqual(snapshot.queue, { failed: false, refreshing: false });
}

test("a late board answer cannot clear a refused queue login", async (t) => {
  const held = Promise.withResolvers<ReadResult<"board">>();
  const board = sampleBoard();
  const queue = sampleQueue();
  let hold = false;
  let pending: AbortSignal | undefined;
  const source = scenarioSource({
    initial: { board, queue },
    intercept: async ({ kind }, signal) => {
      if (kind !== "board" || !hold) return;
      hold = false;
      pending = signal;
      return held.promise;
    },
  });
  const controller = createBoardController(source, fakeClock());
  t.after(() => controller.stop());
  controller.setQueueOpen(true);
  controller.start();
  await flush();
  assert.equal(controller.getSnapshot().queue.queue, queue);
  hold = true;
  source.update({ queue: refused });
  await flush();
  checkRefusal(controller);
  assert.ok(pending?.aborted);
  held.resolve({ ok: true, value: board, at: board.asOf });
  await flush();
  checkRefusal(controller);
  // Why: the queue isn't asked on the page of an item, and opening one made an old board look current again.
  controller.setQueueOpen(false);
  controller.setItemId("item-1");
  const fresh = sampleBoard({ revision2: "2" });
  source.update({ board: fresh, queue: { ok: false, problem: "no_answer" } }, "board");
  await flush();
  checkRefusal(controller);
  controller.stop();
  controller.start();
  await flush();
  checkRefusal(controller);
  source.update({ queue }, "queue");
  await flush();
  assert.deepEqual(controller.getSnapshot().connection, { state: "shown", board: fresh });
  assert.equal(controller.getSnapshot().itemId, "item-1");
});

test("a board login refusal drops an open item, its change and usage, and still allows sign-out", async (t) => {
  const clock = fakeClock();
  const source = scenarioSource({
    initial: {
      board: sampleBoard(),
      approvals: { "appr-2": sampleApprovalDetail() },
      usage: { "item-2": sampleUsage },
    },
  });
  const controller = createBoardController(source, clock);
  t.after(() => controller.stop());
  controller.setItemId("item-2");
  controller.start();
  await flush();
  assert.equal(Object.values(controller.getSnapshot().approvals)[0]?.state, "read");
  assert.equal(controller.getSnapshot().usage.state, "read");
  source.update({ board: refused });
  await flush();
  checkRefusal(controller);
  source.update({ board: { ok: false, problem: "no_answer" } }, false);
  await clock.tick(5_000);
  checkRefusal(controller);
  assert.equal(await controller.signOut(), true);
  assert.deepEqual(controller.getSnapshot().connection, { state: "signed_out", ended: true });
});

for (const kind of ["approval", "usage"] as const) {
  test(`a login refused on ${kind} cancels the other read and recovers even if the item is gone`, async (t) => {
    const clock = fakeClock();
    let pending: AbortSignal | undefined;
    const source = scenarioSource({
      initial: { board: sampleBoard(), approvals: { "appr-2": refused }, usage: { "item-2": refused } },
      intercept: async (query, signal) => {
        if (query.kind === "board" || query.kind === kind) return;
        pending = signal;
        return new Promise(() => {});
      },
    });
    const controller = createBoardController(source, clock);
    t.after(() => controller.stop());
    controller.setItemId("item-2");
    controller.start();
    await flush();
    checkRefusal(controller);
    assert.ok(pending?.aborted);
    controller.setItemId(undefined);
    source.update({ board: refused }, false);
    await clock.tick(5_000);
    checkRefusal(controller);
    const board = { ...sampleBoard({ approvals: [] }), items: [] };
    const missing = { ok: false, problem: "no_answer" } as const;
    source.update({ board, approvals: { "appr-2": missing }, usage: { "item-2": missing } }, false);
    await clock.tick(5_000);
    assert.deepEqual(controller.getSnapshot().connection, { state: "shown", board });
  });
}

test("a complete list with only healthy started tickets has no tickets left to do", () => {
  const { answer } = sampleQueue();
  assert.ok(answer);
  const tickets = answer.list.tickets.map((ticket) => ({ ...ticket, state: "started" as const }));
  const view = queueOf({ ...answer.list, tickets }, true);
  assert.equal(view.empty, true);
  assert.equal(view.inProgress, 2);
  assert.equal(queueOf({ ...answer.list, tickets, complete: false }, true).empty, false);
});

test("started tickets with unresolved dependencies need attention and cannot be started again", () => {
  const { answer } = sampleQueue();
  assert.ok(answer);
  for (const state of ["open", "cancelled", "unknown"] as const) {
    const tickets = answer.list.tickets.map((ticket, i) => ({
      ...ticket,
      state: "started" as const,
      ready: false,
      dependsOn: [{ key: state === "open" ? (i ? "EX-31" : "EX-33") : "EX-41", state }],
    }));
    const view = queueOf({ ...answer.list, tickets }, true);
    assert.deepEqual(
      view.startedIssues.map(({ key, state }) => [key, state]),
      [
        ["EX-31", "look"],
        ["EX-33", "look"],
      ],
    );
    assert.equal(view.ready.length, 0);
    assert.equal(view.empty, false);
    assert.equal(view.inProgress, 2);
    if (state === "open") assert.deepEqual(view.startedIssues[0]?.circle, ["EX-31", "EX-33"]);
    else assert.equal(view.startedIssues[0]?.blockers[0]?.state, "look");
  }
});

test("an incomplete or missing queue cannot give an exact zero in progress", () => {
  const { answer } = sampleQueue();
  assert.ok(answer);
  assert.equal(evaluateQueue({}, { boardFresh: true, readAt: BASE_NOW, failed: false, now: BASE_NOW }), undefined);
  const partial = queueOf({ ...answer.list, complete: false }, true);
  assert.equal(partial.inProgress, 0);
  assert.equal(partial.countSuffix, "+");
});

/** A board whose presses are answered by the test, one by one. */
async function pressed(t: TestContext, options: Partial<Parameters<typeof scenarioSource>[0]["initial"]> = {}) {
  const presses: Press[] = [];
  let answer = Promise.withResolvers<Outcome>();
  const clock = fakeClock();
  let held: Promise<void> | undefined;
  const initial = { board: sampleBoard(), approvals: { "appr-2": sampleApprovalDetail() }, ...options };
  const source = scenarioSource({
    initial,
    intercept: async (query) => {
      if (query.kind === "board") await held;
      return undefined;
    },
    act: (press) => {
      presses.push(press);
      return answer.promise;
    },
  });
  const controller = createBoardController(source, clock);
  t.after(() => controller.stop());
  controller.start();
  await flush();
  return {
    clock,
    source,
    controller,
    presses,
    /** The boards that are asked for from now on come after this. */
    hold(until: Promise<void> | undefined) {
      held = until;
    },
    only: () => {
      const [entry, ...others] = Object.entries(controller.getSnapshot().sent);
      assert.ok(entry && others.length === 0);
      return { key: entry[0], ...entry[1] };
    },
    async settle(outcome: Outcome) {
      answer.resolve(outcome);
      await flush();
      answer = Promise.withResolvers();
    },
    /** The board as of now, so that it is not old. */
    async show(more: Parameters<typeof source.update>[0] = {}, board: Parameters<typeof sampleBoard>[0] = {}) {
      source.update({ board: sampleBoard({ asOf: new Date(clock.now()).toISOString(), ...board }), ...more });
      await clock.tick(5_000);
      await flush();
    },
  };
}
const CANCEL = { kind: "cancel", itemId: "item-1", revision: "1" } as const;
const APPROVE = { kind: "approve", approvalId: "appr-2", digest: DIGEST_A } as const;
const LOST = { state: "unknown" } as const;

// Why: a double click must not act twice, a repeat after a lost answer must be the same press, and nothing may look done
// before the factory has said so.
test("one press is one command, and only a lost answer is asked about with the same one", async (t) => {
  const { controller, presses, only, settle } = await pressed(t);
  const press = () => controller.act(CANCEL, "item-1");
  press();
  press();
  assert.equal(presses.length, 1);
  assert.equal(only().outcome, "sending");
  await settle(LOST);
  assert.deepEqual([only().outcome, only().again], [LOST, true]);
  press();
  assert.equal(presses.length, 1, "the ordinary button makes no second command while the first can have arrived");
  controller.sendAgain(only().key);
  assert.deepEqual(presses[1], presses[0]);
  await settle({ state: "done" });
  press();
  assert.notEqual(presses[2]?.commandId, presses[0]?.commandId);
});

test("a stopped project checks a lost start by receipt and sends no repeat", async (t) => {
  const { controller, presses, only, settle, show } = await pressed(t);
  const ticket = "ticket";
  controller.act({ kind: "start", ticket }, ticket);
  await settle(LOST);
  const { key, commandId, again } = only();
  assert.equal(again, true);
  const project = { projectId: sampleBoard().projectId, name: "shop", state: "paused" } as ProjectRow;
  controller.setProjects({ state: "listed", rows: [project] });
  const offered = only().again;
  controller.sendAgain(key);
  assert.deepEqual([presses.length, offered], [1, false]);
  await show({ receipts: { [commandId]: { state: "done" } } });
  assert.deepEqual(only().outcome, { state: "done" });
});

test("a late ticket answer cannot end a new session and the receipt still settles the press", async (t) => {
  const { controller, source, only, settle, show } = await pressed(t);
  controller.act(CANCEL, "item-1");
  const { commandId } = only();
  source.signOut("next");
  assert.deepEqual(await controller.signIn("next"), { ok: true });
  await flush();
  await settle({ state: "refused", code: "signed_out" });
  assert.equal(controller.getSnapshot().connection.state, "shown");
  assert.deepEqual(only().outcome, LOST);
  assert.ok(source.reads.some((query) => query.kind === "receipt" && query.commandId === commandId));
  await show({ receipts: { [commandId]: { state: "done" } } });
  assert.deepEqual(only().outcome, { state: "done" });
});

// Why: the board that is shown can be from before the start. It still calls the ticket ready, so a second press is close.
test("after a start that worked its ticket gets no other one until the board was read again", async (t) => {
  const old = Promise.withResolvers<void>();
  const { controller, presses, only, settle, show, clock, hold } = await pressed(t);
  const press = () => controller.act({ kind: "start", ticket: "EX-31" }, "EX-31");
  press();
  // This board is asked for before the answer, so it says nothing about the start.
  hold(old.promise);
  await clock.tick(5_000);
  await settle({ state: "done", itemId: "item-31" });
  controller.outcomesShown([only().commandId]);
  controller.setItemId("item-1");
  press();
  hold(undefined);
  old.resolve();
  // The next one is asked for at once, and it doesn't come yet.
  const next = Promise.withResolvers<void>();
  hold(next.promise);
  await flush();
  press();
  assert.equal(presses.length, 1);
  next.resolve();
  hold(undefined);
  await show();
  press();
  assert.equal(presses.length, 2);
});

// Why: the first try can have arrived. A refusal of the second one, or of the login, says nothing about it.
test("after a lost answer only a receipt settles a press", async (t) => {
  const { controller, presses, only, settle, show } = await pressed(t);
  controller.act(CANCEL, "item-1");
  await settle(LOST);
  controller.sendAgain(only().key);
  await settle({ state: "refused", code: "unauthenticated" });
  assert.deepEqual([only().outcome, only().again], [LOST, true]);
  controller.sendAgain(only().key);
  assert.equal(presses[2]?.commandId, presses[0]?.commandId);
  await settle(LOST);
  const refusal = { state: "refused", code: "stale_revision", receipt: true } as const;
  await show({ receipts: { [only().commandId]: refusal } });
  assert.deepEqual(only().outcome, refusal);
});

// Why: the factory can take a while. Whoever gets no end of it presses again, and then both count.
test("an accepted press stays until its receipt is final, also on another page", async (t) => {
  const { controller, presses, only, settle, show, clock } = await pressed(t);
  controller.act(CANCEL, "item-1");
  await settle({ state: "accepted" });
  controller.setItemId("item-2");
  controller.act(CANCEL, "item-1");
  assert.equal(presses.length, 1);
  await show({ receipts: { [only().commandId]: LOST } });
  assert.deepEqual(only().outcome, { state: "accepted" });
  for (let minutes = 0; minutes < 6; minutes += 1) await clock.tick(60_000);
  await show();
  assert.match(
    outcomeText(only(), clock.now()),
    /^The factory has had your cancellation for 6 min and has not carried it out\./,
  );
  await show({ receipts: { [only().commandId]: { state: "done" } } });
  assert.deepEqual(only().outcome, { state: "done" });
});

// Why: only one answer to a request can count. A second, other one while the first is open can turn it round.
test("while one answer to a request is open, no other one can be sent", async (t) => {
  const answers = [
    APPROVE,
    { ...APPROVE, kind: "reject", text: "No" },
    { ...APPROVE, kind: "send_back", text: "No" },
  ] as const;
  for (const first of answers)
    for (const open of [LOST, { state: "accepted" }] as const) {
      const { controller, presses, only, settle } = await pressed(t);
      controller.act(first, "item-2");
      await settle(open);
      for (const next of answers) controller.act(next, "item-2");
      assert.equal(presses.length, 1, `${first.kind} ${open.state}`);
      assert.deepEqual(only().action, first);
      controller.act({ ...APPROVE, digest: DIGEST_B }, "item-2");
      assert.equal(presses.length, 2, "another request is another matter");
    }
});

// Why: a read that the refused login cut off was never made again, so the press stayed open for good.
test("receipts are read again once the factory accepts the login", async (t) => {
  const { controller, only, settle, show } = await pressed(t);
  controller.act(CANCEL, "item-1");
  await settle({ state: "accepted" });
  const { commandId } = only();
  await show({ receipts: { [commandId]: { ok: false, problem: "login_refused" } } });
  assert.equal(controller.getSnapshot().connection.state, "failed");
  await show({ receipts: { [commandId]: LOST } });
  assert.deepEqual(only().outcome, { state: "accepted" });
  await show({ receipts: { [commandId]: { state: "done" } } });
  assert.deepEqual(only().outcome, { state: "done" });
});

// Why: a refusal that nobody saw looks like a press that worked.
test("how a press ended stays until the page of its item has shown it", async (t) => {
  const { controller, only, settle, show } = await pressed(t);
  controller.setItemId("item-1");
  controller.act(CANCEL, "item-1");
  await settle({ state: "accepted" });
  controller.outcomesShown([only().commandId]);
  controller.setItemId("item-2");
  const refusal = { state: "refused", code: "stale_revision", receipt: true } as const;
  await show({ receipts: { [only().commandId]: refusal } });
  controller.setItemId("item-1");
  assert.deepEqual(only().outcome, refusal);
  controller.outcomesShown([only().commandId]);
  assert.deepEqual(only().outcome, refusal, "it stays while the page is open");
  controller.setItemId("item-2");
  assert.deepEqual(controller.getSnapshot().sent, {});
});

// Why: without it the owner takes "stop waiting" for "take it back".
test("wherever the owner may stop waiting, the page says what that means", () => {
  const press = {
    action: { ...APPROVE, kind: "reject", text: "No" },
    commandId: "c",
    about: "item-2",
    doubt: false,
  } as const;
  const means = /that doesn't take it back\..* a new press may count as well\.$/;
  for (const lost of [
    { again: true },
    ...(["waits", "changed", "gone", "unknown"] as const).map((request) => ({ again: false, request })),
  ]) {
    assert.equal(mayStop({ ...press, outcome: LOST }, 0), true);
    assert.match(outcomeText({ ...press, outcome: LOST, ...lost }, 0), means);
    assert.match(outcomeText({ ...press, outcome: LOST, ...lost }, 0), /got your rejection\./);
  }
  const accepted = { ...press, outcome: { state: "accepted" }, again: false, acceptedAt: 0 } as const;
  for (const [now, may] of [
    [299_999, false],
    [300_000, true],
  ] as const) {
    assert.equal(mayStop(accepted, now), may);
    assert.equal(means.test(outcomeText(accepted, now)), may);
  }
  assert.equal(againLabel(press.action), "Send your rejection again");
});

test("the owner can stop waiting for a press that nobody can tell about", async (t) => {
  const { controller, presses, only, settle } = await pressed(t);
  controller.act(CANCEL, "item-1");
  await settle(LOST);
  controller.stopWaiting(only().key);
  controller.act(CANCEL, "item-1");
  assert.equal(presses.length, 2);
  assert.notEqual(presses[1]?.commandId, presses[0]?.commandId);
});

// Why: a lost approval that is sent again later could approve what no longer stands on the page.
test("a decision is sent again only while its own buttons may stand there", async (t) => {
  const { controller, presses, only, settle, show, clock } = await pressed(t);
  controller.setItemId("item-2");
  await flush();
  controller.act(APPROVE, "item-2");
  await settle(LOST);
  assert.equal(only().again, true);
  const { change } = sampleApprovalDetail();
  assert.ok(change.state === "shown");
  const stuck = (request: string) => {
    assert.deepEqual([only().outcome, only().again, only().request], [LOST, false, request]);
    controller.sendAgain(only().key);
    assert.equal(presses.length, 1, request);
  };
  // Reopened, so that the page reads the change anew.
  const reopen = async (detail: Partial<ReturnType<typeof sampleApprovalDetail>>) => {
    controller.setItemId(undefined);
    await show({ approvals: { "appr-2": sampleApprovalDetail(detail) } });
    controller.setItemId("item-2");
    await flush();
  };
  await reopen({ change: { state: "unreadable" } });
  stuck("waits");
  await reopen({ change: { ...change, binaryFiles: 1 } });
  stuck("waits");
  await reopen({ decidable: false });
  stuck("waits");
  await show(
    { approvals: { "appr-2": sampleApprovalDetail({ scopeDigest: DIGEST_B }) } },
    {
      approvals: [openApproval({ scopeDigest: DIGEST_B })],
    },
  );
  stuck("changed");
  await show({}, { approvals: [] });
  stuck("gone");
  await show({}, { approvals: null });
  stuck("unknown");
  await reopen({});
  assert.equal(only().again, true);
  // The factory's last answer is old, whatever stood in it.
  for (let minutes = 0; minutes < 2; minutes += 1) await clock.tick(60_000);
  controller.refreshClock();
  stuck("unknown");
});

// Why: without the returns the button to send a change back is missing, and it stayed so when the factory was back.
test("an approval is read again until it is known whether it can go back", async (t) => {
  const { returns: _, ...detail } = sampleApprovalDetail();
  const { controller, clock, source } = await pressed(t, { approvals: { "appr-2": detail } });
  controller.setItemId("item-2");
  await flush();
  const reads = () => source.reads.filter(({ kind }) => kind === "approval").length;
  const before = reads();
  source.update({ approvals: { "appr-2": sampleApprovalDetail() } });
  await clock.tick(5_000);
  await flush();
  assert.equal(reads(), before + 1);
  const [asked] = Object.values(controller.getSnapshot().approvals);
  assert.ok(asked?.state === "read" && asked.detail.returns);
  await clock.tick(20_000);
  assert.equal(reads(), before + 1, "a full answer stays true");
});

// Why: the list of projects is read beside the board. A session that ends there must not leave the board open.
test("a session that ends beside the board ends the board, too", async (t) => {
  const source = scenarioSource({ initial: { board: sampleBoard() } });
  const controller = createBoardController(source, fakeClock());
  t.after(() => controller.stop());
  controller.start();
  await flush();
  controller.refused("signed_out");
  assert.deepEqual(controller.getSnapshot().connection, { state: "signed_out", ended: true });
});

test("whoever sees no board can still sign out", async (t) => {
  const source = scenarioSource({ initial: { board: { ok: false, problem: "no_project" } } });
  const controller = createBoardController(source, fakeClock());
  t.after(() => controller.stop());
  controller.start();
  await flush();
  assert.equal(await controller.signOut(), true);
  assert.equal(controller.getSnapshot().connection.state, "signed_out");
});

// Why: a login that lost the page's own project gets no more of it, also not as an old answer.
for (const kind of ["board", "usage"] as const)
  test(`a project that the factory no longer names loses its last board at once, told by its ${kind}`, async (t) => {
    const clock = fakeClock();
    const source = scenarioSource({ initial: { board: sampleBoard() }, now: BASE_NOW });
    const told: string[] = [];
    const controller = createBoardController(source, clock);
    controller.onRefusal((problem) => told.push(problem));
    t.after(() => controller.stop());
    controller.start();
    await flush();
    assert.equal(controller.getSnapshot().connection.state, "shown");
    const missing = { ok: false, problem: "no_project" } as const;
    source.update(kind === "board" ? { board: missing } : { usage: { "item-2": missing } }, false);
    if (kind === "board") await clock.tick(5_000);
    else controller.setItemId("item-2");
    await flush();
    assert.deepEqual(controller.getSnapshot().connection, { state: "failed", problem: "no_project" });
    assert.deepEqual(told, ["no_project"]);
    if (kind === "usage") return;
    // Each refusal empties the page, so the same one must not come every few seconds.
    await clock.tick(50_000);
    assert.deepEqual(told, ["no_project"]);
    await clock.tick(10_000);
    assert.deepEqual(told, ["no_project", "no_project"]);
  });

// Why: on a first run the page waits for the board of the project that is being set up.
test("the first project that a list names has the missing board asked for at once", async (t) => {
  const clock = fakeClock();
  const source = scenarioSource({ initial: { board: { ok: false, problem: "no_project" } }, now: BASE_NOW });
  const controller = createBoardController(source, clock);
  t.after(() => controller.stop());
  controller.start();
  await flush();
  const row = { name: "docs", state: "ready" } as const;
  controller.setProjects({ state: "listed", rows: [row] });
  source.update({ board: sampleBoard() }, false);
  await clock.tick(5_000);
  assert.equal(controller.getSnapshot().connection.state, "failed");
  const projectId = sampleBoard().projectId as NonNullable<ProjectRow["projectId"]>;
  controller.setProjects({ state: "listed", rows: [{ ...row, projectId }] });
  await flush();
  assert.equal(controller.getSnapshot().connection.state, "shown");
});

// Why: whoever writes a link knows the ticket's key, not the ID that the factory gave its attempt.
test("a ticket's key opens its latest attempt, and an item ID exactly that one", async (t) => {
  const items = [
    itemRow("item-a", "EX-7", undefined, "closed", { minutesAgo: 60 }),
    itemRow("item-b", "EX-7", undefined, "failed", { minutesAgo: 10 }),
  ];
  const source = scenarioSource({ initial: { board: { ...sampleBoard(), items } } });
  const clock = fakeClock();
  const controller = createBoardController(source, clock);
  t.after(() => controller.stop());
  controller.setItemId("EX-7");
  controller.start();
  await flush();
  assert.equal(controller.getSnapshot().itemId, "item-b");
  const asked = source.reads.flatMap((query) => (query.kind === "usage" ? [query.itemId] : []));
  assert.deepEqual(asked, ["item-b"]);

  const failed = [
    itemRow("item-c", "EX-8", undefined, "failed", { minutesAgo: 60 }),
    itemRow("item-d", "EX-8", undefined, "failed", { minutesAgo: 10 }),
  ];
  source.update({ board: { ...sampleBoard(), items: [...items, ...failed] } });
  await clock.tick(5_000);
  for (const [name, opened] of [
    ["EX-8", "item-d"],
    ["item-c", "item-c"],
    ["EX-9", "EX-9"],
  ] as const) {
    controller.setItemId(name);
    assert.equal(controller.getSnapshot().itemId, opened);
  }
});

// Why: a factory that stops or starts can give the list of its work without the inbox. Its number would become unknown.
test("an answer that lost a part counts as none until the silence is longer than an update", async (t) => {
  const clock = fakeClock();
  const board = sampleBoard();
  const { admission: _, ...rest } = { ...board, admission: undefined };
  const cut = { ...rest, approvals: null };
  const source = scenarioSource({ initial: { board }, now: BASE_NOW });
  const controller = createBoardController(source, clock);
  t.after(() => controller.stop());
  controller.start();
  await flush();
  source.update({ board: cut }, false);
  await clock.tick(5_000);
  const first = controller.getSnapshot();
  assert.deepEqual(first.connection, { state: "shown", board, problem: "no_answer" });
  assert.equal(first.silentSince, BASE_NOW + 5_000);
  source.update({ board: { ok: false, problem: "offline" } }, false);
  await clock.tick(60_000);
  assert.equal(controller.getSnapshot().silentSince, first.silentSince);
  source.update({ board: cut }, false);
  await clock.tick(120_000);
  assert.deepEqual(controller.getSnapshot().connection, { state: "shown", board: cut });
  assert.equal(controller.getSnapshot().silentSince, undefined);
});

// Why: the queue and the numbers are read only while a page shows them. Coming back must not lose what was known.
test("a page that is opened again while the factory is away finds the last queue and numbers", async (t) => {
  const clock = fakeClock();
  t.mock.method(Date, "now", () => clock.now());
  const numbers = { asOf: new Date(BASE_NOW).toISOString(), attempts: [], older: false, spend: null };
  const source = scenarioSource({ initial: { board: sampleBoard(), queue: sampleQueue(), numbers }, now: BASE_NOW });
  const cache = cachedSource(source, "proj-1");
  t.after(() => cache.forget?.());
  const controller = createBoardController(cache, clock);
  t.after(() => controller.stop());
  controller.start();
  await flush();
  controller.setQueueOpen(true);
  controller.setNumbersOpen(true);
  await flush();
  controller.setQueueOpen(false);
  controller.setNumbersOpen(false);
  await clock.tick(10_000);
  const silent = { ok: false, problem: "no_answer" } as const;
  source.update({ board: silent, queue: silent, numbers: silent }, false);
  controller.setQueueOpen(true);
  controller.setNumbersOpen(true);
  // They stand there before any new answer, and stay unrenewed until read again.
  assert.deepEqual(controller.getSnapshot().queue.queue, sampleQueue());
  assert.equal(controller.getSnapshot().queue.readAt, undefined);
  assert.deepEqual(controller.getSnapshot().numbers, { state: "read", numbers, failed: false });
  await flush();
  const { queue, numbers: shown } = controller.getSnapshot();
  assert.deepEqual([queue.queue, queue.failed], [sampleQueue(), true]);
  assert.deepEqual(shown, { state: "read", numbers, failed: true });

  // A new controller after switching projects and back finds them in the shared cache too.
  controller.stop();
  const returned = createBoardController(cache, clock);
  t.after(() => returned.stop());
  returned.setQueueOpen(true);
  returned.setNumbersOpen(true);
  returned.start();
  assert.deepEqual(returned.getSnapshot().queue.queue, sampleQueue());
  assert.deepEqual(returned.getSnapshot().numbers, { state: "read", numbers, failed: true });

  // Another login finds nothing of it.
  source.signOut("ABCD-EFGH");
  await clock.tick(5_000);
  assert.notEqual(returned.getSnapshot().queue.queue?.projectId, "proj-1");
});

// Why: without the approvals nobody knows whether the owner is needed, and a factory that starts soon has them.
test("a first answer without the approvals counts as none until the silence is longer than an update", async (t) => {
  const clock = fakeClock();
  const board = { ...sampleBoard(), approvals: null };
  const controller = createBoardController(scenarioSource({ initial: { board }, now: BASE_NOW }), clock);
  t.after(() => controller.stop());
  controller.start();
  await flush();
  assert.deepEqual(controller.getSnapshot().connection, { state: "failed", problem: "no_answer" });
  await clock.tick(180_000);
  assert.deepEqual(controller.getSnapshot().connection, { state: "shown", board });
});

// Why: a refusal takes the project away in every case. That the factory restarts stays known, so the page can say so.
test("a refused login takes the board away at once, also while the factory restarts as it said", async (t) => {
  const clock = fakeClock();
  const source = scenarioSource({ initial: { board: sampleBoard() }, now: BASE_NOW });
  const controller = createBoardController(source, clock);
  t.after(() => controller.stop());
  controller.start();
  await flush();
  controller.setRestart({ toldAt: BASE_NOW, begun: true });
  source.update({ board: refused }, false);
  await clock.tick(5_000);
  checkRefusal(controller);
  assert.equal(controller.getSnapshot().restarting, true);
  // Flip back to healthy so recovery clears the refusal state cleanly.
  source.update({ board: sampleBoard() }, false);
  await clock.tick(5_000);
  assert.equal(controller.getSnapshot().connection.state, "shown");
});

// Why: switching projects and back must keep non-sensitive summaries per project without saving agent words or commands.
test("offlineSession keeps unsynced queues, activity without agent words, and run-actions without commands per project", async () => {
  const store = new Map<string, string>();
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  });
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { documentElement: { dataset: {} }, addEventListener: () => {} },
  });
  try {
    const { offlineSession } = await import("../src/page/offline-answers.ts");
    const { sampleActivity } = await import("./examples.ts");
    const key = "session-1";
    const idle = () =>
      ({
        draft: false,
        sent: {},
        projects: {
          awaitingList: [],
          adding: { state: "none" },
          control: { state: "none" },
          choosing: { state: "none" },
        },
      }) as const;
    const first = offlineSession("proj-1", () => key, idle);
    await first.enable(key);
    const at = new Date().toISOString();
    const { answer: _, ...unsynced } = sampleQueue({ asking: true, refreshFrom: at });
    first.read({ kind: "queue", askNow: false }, "proj-1")?.(unsynced, at);
    const activity = sampleActivity([["edit_file", 5]], {
      said: {
        state: "text",
        omitted: false,
        messages: [{ sequence: 1, at, cut: false, lines: ["Secret turn output"] }],
      },
    });
    first.read({ kind: "activity", runId: "run-1" }, "proj-1")?.(activity, at);
    first.read({ kind: "run-actions", id: "run-1" }, "proj-1")?.(
      { canOpen: true, attachCommand: "factory --project proj-1 attach 'run-1'" },
      at,
    );

    const raw = store.get("board-answers-v1") ?? "";
    assert.equal(raw.includes("Secret turn output"), false);
    assert.equal(raw.includes("factory --project"), false);
    assert.equal(raw.includes("refreshFrom"), false);

    const other = offlineSession("proj-2", () => key, idle);
    await other.enable(key);
    const { source: _source, ...noTracker } = { ...unsynced, projectId: "proj-2" as typeof unsynced.projectId };
    other.read({ kind: "queue", askNow: false }, "proj-2")?.(noTracker, at);
    assert.equal(other.kept({ kind: "queue", askNow: false }, "proj-2"), undefined);
    assert.equal(other.kept({ kind: "activity", runId: "run-1" }, "proj-2"), undefined);
    assert.equal(other.kept({ kind: "run-actions", id: "run-1" }, "proj-2"), undefined);

    const back = offlineSession("proj-1", () => key, idle);
    await back.enable(key);
    assert.deepEqual(back.kept({ kind: "queue", askNow: false }, "proj-1")?.value, {
      projectId: "proj-1",
      source: "linear",
      asking: false,
    });
    const keptActivity = back.kept({ kind: "activity", runId: "run-1" }, "proj-1")?.value;
    assert.equal(keptActivity?.runId, "run-1");
    assert.equal(keptActivity && "said" in keptActivity, false);
    assert.deepEqual(back.kept({ kind: "run-actions", id: "run-1" }, "proj-1")?.value, {
      canOpen: true,
      attachCommand: " ",
    });
    const { source: _removed, ...droppedTracker } = unsynced;
    back.read({ kind: "queue", askNow: false }, "proj-1")?.(droppedTracker, at);
    assert.equal(back.kept({ kind: "queue", askNow: false }, "proj-1"), undefined);

    back.forget();
    assert.equal(back.kept({ kind: "activity", runId: "run-1" }, "proj-1"), undefined);
  } finally {
    if (previousStorage) Object.defineProperty(globalThis, "localStorage", previousStorage);
    if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

// Why: a restored queue or run-actions summary must stay unrenewed until its own read answers, and clear on refusal.
test("restored queue and kept run-actions wait for live renewal and clear on refusal", async (t) => {
  const clock = fakeClock();
  const at = new Date(BASE_NOW).toISOString();
  const board = sampleBoard({ asOf: at });
  const { answer: _, ...unsynced } = sampleQueue();
  const holdQueue = Promise.withResolvers<undefined>();
  const base = scenarioSource({
    now: BASE_NOW,
    initial: {
      board,
      queue: unsynced,
      runActions: { "run-1": { canOpen: true, attachCommand: "factory attach run-1" } },
    },
    intercept: async (q) => {
      if (q.kind === "queue") return holdQueue.promise;
      return undefined;
    },
  });
  let forgotten = false;
  const source = {
    ...base,
    forget() {
      forgotten = true;
    },
    kept<Q extends { kind: string }>(query: Q) {
      if (forgotten) return undefined;
      if (query.kind === "board") return { ok: true as const, value: board, at };
      if (query.kind === "queue") return { ok: true as const, value: unsynced, at };
      if (query.kind === "run-actions") return { ok: true as const, value: { canOpen: false, attachCommand: " " }, at };
      return undefined;
    },
  } as typeof base;
  const cache = cachedSource(source, "proj-1");
  t.after(() => cache.forget?.());
  const controller = createBoardController(cache, clock);
  t.after(() => controller.stop());
  controller.start();
  assert.deepEqual(keptRunActions(controller, "run-1"), {
    value: { canOpen: false, attachCommand: " " },
    at,
  });
  controller.setQueueOpen(true);
  assert.deepEqual(controller.getSnapshot().queue, {
    queue: unsynced,
    savedAt: at,
    failed: false,
    refreshing: false,
  });
  // Board answers before queue: queue stays unfailed and unrenewed until its own read finishes.
  await flush();
  const afterBoard = controller.getSnapshot().connection;
  assert.equal(afterBoard.state, "shown");
  if (afterBoard.state === "shown") assert.equal(afterBoard.restored, undefined);
  assert.deepEqual(controller.getSnapshot().queue, {
    queue: unsynced,
    savedAt: at,
    failed: false,
    refreshing: false,
  });
  holdQueue.resolve(undefined);
  await flush();
  assert.equal(controller.getSnapshot().queue.readAt, BASE_NOW);
  assert.equal(controller.getSnapshot().queue.savedAt, undefined);
  assert.equal(controller.getSnapshot().queue.failed, false);

  let seen: unknown;
  controller.readDetail({ kind: "run-actions", id: "run-1" }, (result) => {
    seen = result;
  });
  await flush();
  assert.ok(seen);
  assert.deepEqual(keptRunActions(controller, "run-1"), {
    value: { canOpen: true, attachCommand: " " },
    at: controller.cached?.({ kind: "run-actions", id: "run-1" })?.at ?? at,
  });
  controller.refused("login_refused");
  assert.equal(keptRunActions(controller, "run-1"), undefined);
});

// Why: coming back after "Show all" could not read the whole change must show the readable preview instead of an unreadable whole change.
test("an unreadable whole change falls back to the cached readable preview on return", async (t) => {
  const preview = sampleApprovalDetail({ scopeDigest: DIGEST_A });
  assert.equal(preview.change.state, "shown");
  const partial = { ...preview, change: { ...preview.change, leftOut: 12 } };
  const unreadableWhole = { ...preview, change: { state: "unreadable" as const } };
  let holdApprovals = false;
  const askedWhole: boolean[] = [];
  const inner = scenarioSource({
    initial: { board: sampleBoard(), approvals: { "appr-2": partial } },
    now: BASE_NOW,
    intercept: async (query) => {
      if (query.kind !== "approval") return undefined;
      askedWhole.push(query.whole === true);
      if (holdApprovals) return new Promise<never>(() => {});
      return query.whole
        ? { ok: true, value: unreadableWhole, at: new Date(BASE_NOW).toISOString() }
        : { ok: true, value: partial, at: new Date(BASE_NOW).toISOString() };
    },
  });
  const cache = cachedSource(inner, "proj-1");
  t.after(() => cache.forget?.());
  const first = createBoardController(cache, fakeClock());
  first.setItemId("item-2");
  first.start();
  await flush();
  first.showWhole("appr-2", DIGEST_A);
  await flush();
  const [afterShowAll] = Object.values(first.getSnapshot().approvals);
  assert.equal(afterShowAll?.state, "read");
  if (afterShowAll?.state === "read") assert.equal(afterShowAll.detail.change.state, "unreadable");
  first.stop();

  holdApprovals = true;
  const returned = createBoardController(cache, fakeClock());
  t.after(() => returned.stop());
  returned.setItemId("item-2");
  returned.start();
  const [onReturn] = Object.values(returned.getSnapshot().approvals);
  assert.equal(onReturn?.state, "read");
  if (onReturn?.state === "read") {
    assert.equal(onReturn.detail.change.state, "shown");
    if (onReturn.detail.change.state === "shown") assert.equal(onReturn.detail.change.leftOut, 12);
  }
  assert.equal(askedWhole.at(-1), false);
});

// Why: returning to an open ticket after switching projects shows its last live output at once as old until renewed.
test("a new controller on the same cache begins with the ticket's last live output as old while asking anew", async (t) => {
  const at = new Date(BASE_NOW).toISOString();
  const activity = sampleActivity([["run", 1]], {
    runId: "run-item-1" as ReturnType<typeof sampleActivity>["runId"],
    asOf: at,
    said: { state: "text", omitted: false, messages: [{ sequence: 1, at, cut: false, lines: ["Checking tests"] }] },
  });
  let holdLive = false;
  const inner = scenarioSource({
    initial: {
      board: sampleBoard({ asOf: at }),
      activity: { "run-item-1": activity },
      runHistory: { "item-1": { runs: [], reviews: [] } },
    },
    now: BASE_NOW,
    intercept: async (query) =>
      holdLive && (query.kind === "activity" || query.kind === "run-history")
        ? new Promise<never>(() => {})
        : undefined,
  });
  const cache = cachedSource(inner, "proj-1");
  t.after(() => cache.forget?.());
  const first = createBoardController(cache, fakeClock());
  first.setItemId("item-1");
  first.start();
  await flush();
  assert.equal(first.getSnapshot().live.state, "read");
  first.stop();

  holdLive = true;
  const second = createBoardController(cache, fakeClock());
  t.after(() => second.stop());
  second.setItemId("item-1");
  second.start();
  const { live, runHistory } = second.getSnapshot();
  assert.deepEqual(live, { state: "read", activity, old: true });
  assert.equal(runHistory?.ok, true);
});

// Why: coming back to a ticket must not hide a change that was just read. Only the same request is known by its digest.
test("an approval begins with its last answer only while the digest is the same", async () => {
  for (const scopeDigest of [DIGEST_A, DIGEST_B]) {
    const scenario = scenarioSource({
      initial: { board: sampleBoard() },
      now: BASE_NOW,
      intercept: (query) => (query.kind === "approval" ? new Promise(() => {}) : Promise.resolve(undefined)),
    });
    const value = sampleApprovalDetail({ scopeDigest });
    const cached = (query: { kind: string }) =>
      query.kind === "approval" ? { ok: true, value, at: "before", failed: false } : undefined;
    const controller = createBoardController({ ...scenario, cached: cached as never }, fakeClock());
    controller.setItemId("item-2");
    controller.start();
    await flush();
    const [asked] = Object.values(controller.getSnapshot().approvals);
    assert.equal(asked?.state, scopeDigest === DIGEST_A ? "read" : "loading");
    controller.stop();
  }
});

// Why: a cached board or project list shown on return must not enable controls before the renewed answer confirms them.
test("a cached board and project list stay unrenewed for controls until the live read returns", async (t) => {
  const at = new Date(BASE_NOW).toISOString();
  const board = sampleBoard({ asOf: at });
  const heldBoard = Promise.withResolvers<undefined>();
  const heldProjects = Promise.withResolvers<undefined>();
  let hold = false;
  const presses: Press[] = [];
  const inner = scenarioSource({
    initial: {
      board,
      projects: {
        state: "listed",
        rows: [{ projectId: board.projectId, name: "Alpha", state: "ready", revision: "r1" } as ProjectRow],
      },
    },
    now: BASE_NOW,
    act: async (press) => {
      presses.push(press);
      return { state: "done" };
    },
    intercept: async (query) => {
      if (hold && query.kind === "board") return heldBoard.promise;
      if (hold && query.kind === "projects") return heldProjects.promise;
      return undefined;
    },
  });
  const cache = cachedSource(inner, "proj-1");
  t.after(() => cache.forget?.());
  const first = createBoardController(cache, fakeClock());
  const firstProjects = createProjectsStore(cache, first);
  first.start();
  firstProjects.run("page");
  await flush();
  firstProjects.run("off");
  first.stop();

  hold = true;
  const returned = createBoardController(cache, fakeClock());
  const returnedProjects = createProjectsStore(cache, returned);
  t.after(() => {
    returnedProjects.run("off");
    returned.stop();
  });
  returned.start();
  returnedProjects.run("page");

  const beforeBoard = returned.getSnapshot().connection;
  assert.equal(beforeBoard.state, "shown");
  if (beforeBoard.state === "shown") assert.equal(isFresh(beforeBoard, BASE_NOW), false);
  returned.act({ kind: "cancel", itemId: "item-1", revision: "1" }, "item-1");
  assert.equal(presses.length, 0);
  assert.equal(unready(returnedProjects.getSnapshot(), BASE_NOW), "old");

  heldBoard.resolve(undefined);
  await flush();
  const afterBoard = returned.getSnapshot().connection;
  assert.equal(afterBoard.state, "shown");
  if (afterBoard.state === "shown") assert.equal(isFresh(afterBoard, BASE_NOW), true);
  assert.equal(unready(returnedProjects.getSnapshot(), BASE_NOW), "old");

  heldProjects.resolve(undefined);
  await flush();
  assert.equal(unready(returnedProjects.getSnapshot(), BASE_NOW), undefined);
});
