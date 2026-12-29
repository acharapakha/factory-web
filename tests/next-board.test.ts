import assert from "node:assert/strict";
import { test } from "node:test";
import { type Board, createBoardController, scenarioSource } from "../src/page/client.ts";
import { decisionsOf } from "../src/page/decisions.ts";
import { lanesOf } from "../src/page/lanes.ts";
import {
  laneCount,
  layouts,
  olderNotice,
  partialLane,
  resultsOf,
  startOf,
  startWarning,
  unplacedOf,
  waitOf,
} from "../src/page/next/board/model.ts";
import { visitText } from "../src/page/next/overview/visits.ts";
import { actionKey, type Sent } from "../src/page/presses.ts";
import { hashOf, routeOf } from "../src/page/routes.ts";
import { BASE_NOW, fakeClock, itemRow, openApproval, sampleBoard, sampleQueue, visit } from "./examples.ts";

const key = "TICKET-12";
const board: Board = {
  ...sampleBoard({ approvals: [] }),
  items: [],
  admission: { mode: "manual", activeItemIds: [], maxOpen: 1, draining: false },
};
const queue = sampleQueue();
assert.ok(queue.answer);
const ticket = queue.answer.list.tickets[0];
assert.ok(ticket);
const ready = { ...ticket, key };
const current = {
  queue: { ...queue, answer: { ...queue.answer, list: { ...queue.answer.list, tickets: [ready] } } },
  readAt: BASE_NOW,
  failed: false,
  refreshing: false,
};
const action = { kind: "start", ticket: key } as const;
function start(b = board, q = current, sent: Record<string, Sent> = {}, fresh = true) {
  const { rows, coverage } = lanesOf(b, q, BASE_NOW, fresh);
  const row = rows[0];
  assert.ok(row);
  return startOf(row, b, { queue: q, sent }, coverage, fresh);
}

// Why: a ready ticket can lose its place while confirmation is open.
test("board starts require fresh answers, capacity and a free press", () => {
  assert.deepEqual(start(), action);
  assert.equal(start({ ...board, closed: "Stopped" }), undefined);
  assert.ok(board.admission);
  assert.equal(start({ ...board, admission: { ...board.admission, draining: true } }), undefined);
  assert.equal(
    start({
      ...board,
      admission: { ...board.admission, activeItemIds: [itemRow("busy", "busy", "Work", "running").status.itemId] },
    }),
    undefined,
  );
  assert.equal(start(board, current, {}, false), undefined);
  assert.equal(start(board, { ...current, failed: true }), undefined);
  assert.equal(start(board, { ...current, readAt: BASE_NOW - 60001 }), undefined);
  const lost: Sent = { commandId: "once", action, about: key, outcome: { state: "unknown" }, doubt: true, again: true };
  for (const press of [lost, { ...lost, outcome: { state: "done" } as const }]) {
    assert.equal(start(board, current, { [actionKey(action)]: press }), undefined);
  }
});

// Why: a tracker can still know the reason for waiting after the factory recorded a failure.
test("only an eligible failed or cancelled attempt may restart", () => {
  const failed = { ...board, items: [itemRow("last", key, "Test a change", "failed")] };
  assert.deepEqual(start(failed), action);
  const cancelled = { ...board, items: [itemRow("last", key, "Test a change", "cancelled")] };
  assert.deepEqual(start(cancelled), action);
  assert.equal(start({ ...board, items: [itemRow("closed", key, "Finished", "closed")] }), undefined);
  const q = structuredClone(current);
  q.queue.answer.list.tickets[0] = { ...ready, state: "started" };
  assert.equal(start(failed, q), undefined);
  const row = lanesOf(failed, q, BASE_NOW, true).rows[0];
  assert.ok(row);
  assert.equal(startWarning(row, failed, q), "In progress in the tracker");
  q.queue.answer.at = new Date(BASE_NOW - 6 * 60_000).toISOString();
  assert.match(startWarning(row, failed, q) ?? "", /Sync first/);
  assert.equal(start(failed, q), undefined);
  q.queue.answer.list.tickets = [];
  assert.equal(start(cancelled, q), undefined);
  q.queue.answer.list.tickets[0] = { ...ready, ready: false, dependsOn: [{ key: "other", state: "cancelled" }] };
  assert.equal(start(failed, q), undefined);
  assert.equal(start(cancelled, q), undefined);
});

// Why: leaving the board for Overview changes no item ID, so a shown refusal must be cleared there too.
test("closing the queue forgets shown results and preserves unresolved starts", async () => {
  const clock = fakeClock();
  const controller = createBoardController(
    scenarioSource({
      initial: { board, queue },
      act: async ({ action }) =>
        action.kind === "start" && action.ticket === key
          ? { state: "refused", code: "access_denied" }
          : { state: "unknown" },
    }),
    clock,
  );
  controller.setQueueOpen(true);
  controller.start();
  await clock.tick(1);
  controller.act(action, key);
  controller.act({ ...action, ticket: "other" }, "other");
  await clock.tick(1);
  const sent = Object.values(controller.getSnapshot().sent);
  assert.equal(sent.length, 2);
  controller.outcomesShown(sent.map((p) => p.commandId));
  controller.setQueueOpen(false);
  assert.deepEqual(
    Object.values(controller.getSnapshot().sent).map((p) => p.about),
    ["other"],
  );
  controller.stop();
});

// Why: only a ticket read can prove a repeat, and leaving the board must end queue polling.
test("the queue survives a peek and a visit is never invented", async () => {
  const clock = fakeClock();
  const source = scenarioSource({ initial: { board: sampleBoard(), queue } });
  const controller = createBoardController(source, clock);
  controller.start();
  await clock.tick(1);
  const reads = () => source.reads.filter((r) => r.kind === "queue").length;
  assert.equal(reads(), 0);
  controller.setQueueOpen(true);
  await clock.tick(1);
  assert.equal(reads(), 1);
  controller.setItemId("item-1");
  assert.deepEqual(controller.getSnapshot().queue.queue, queue);
  controller.setQueueOpen(false);
  await clock.tick(65_000);
  assert.equal(reads(), 1);
  assert.equal(controller.getSnapshot().queue.queue, undefined);
  controller.stop();
  assert.equal(visitText(undefined, "none"), "");
  assert.equal(visitText([], "read"), "");
  assert.match(
    visitText([visit("first", "implement", "one", []), visit("second", "implement", "two", [])], "old"),
    /Visited again.*earlier read/,
  );
});

// Why: filtering by priority must narrow the same loaded rows before either layout pages them.
test("board filters combine real priority, state and text before paging", () => {
  const all = lanesOf(
    { ...board, items: [itemRow("last", "failed", "Failed work", "failed")] },
    current,
    BASE_NOW,
    true,
  );
  const choices = { filter: "queue", q: "ticket", priority: "urgent", batch4: "9" };
  const { pages } = resultsOf(all, choices);
  assert.equal(pages.list.rows[0]?.key, key);
  assert.deepEqual(pages.list.rows, pages.queue.rows);
  assert.equal(pages.list.page, 0);
  assert.equal(resultsOf(all, { ...choices, filter: "blocked" }).pages.list.total, 0);
  assert.equal(resultsOf(all, { priority: "none" }).pages.list.total, 0);
  assert.equal(resultsOf(all, { filter: "failed" }).pages.list.total, 1);
  assert.equal(resultsOf(all, {}).pages.list.total, 2);
});

// Why: an address that was kept or shared must open the same view of the board again.
test("the board offers a graph, and each view keeps its address", () => {
  const views = layouts.map(({ name, list }) => {
    const choices: Record<string, string> = list ? { list } : {};
    const hash = hashOf({ kind: "page", page: "board", choices });
    assert.deepEqual(routeOf(hash), { kind: "page", page: "board", choices });
    return [name, hash];
  });
  assert.deepEqual(views, [
    ["Board", "#board"],
    ["List", "#board?list=1"],
    ["Graph", "#board?list=2"],
  ]);
});

// Why: the board warns of older attempts only when some are open, or nobody can tell.
test("the notice on older attempts speaks only of open or unknown ones", () => {
  assert.equal(olderNotice(25, 0), undefined);
  assert.equal(olderNotice(25, 1), "1 older attempt is still open. It isn't on this board, which shows the latest 25.");
  assert.equal(
    olderNotice(25, 2),
    "2 older attempts are still open. They aren't on this board, which shows the latest 25.",
  );
  assert.equal(
    olderNotice(25, undefined),
    "This board shows the latest 25 attempts. Whether older ones are still open is unknown.",
  );
});

// Why: without the whole, current tracker list, work outside the factory may be missing from an exact number.
test("lanes that hold tracker tickets are complete only with a current, complete list", () => {
  const partial = (q: Parameters<typeof lanesOf>[1]) => {
    const { coverage } = lanesOf(board, q, BASE_NOW, true);
    const known = { coverage, fresh: true, unknown: false, incomplete: false, unplaced: false };
    return (["queue", "progress", "attention", "delivered"] as const).map((lane) => partialLane(lane, known));
  };
  const incomplete = structuredClone(current);
  incomplete.queue.answer.list.complete = false;

  const { queue: _, ...missing } = current;

  assert.deepEqual(partial(current), [false, false, false, false]);
  for (const q of [missing, { ...current, readAt: BASE_NOW - 60001 }, incomplete]) {
    assert.deepEqual(partial(q), [true, true, false, false]);
  }
});

// Why: the time on a card must be that of the request that waits longest, and never a guess.
test("a card waits since its oldest open approval or question", () => {
  const at = (minutes: number) => new Date(BASE_NOW - minutes * 60_000).toISOString();
  const approval = (approvalId: string, minutes: number) =>
    openApproval({ approvalId, itemId: "asks", createdAt: at(minutes) });
  const question = {
    itemId: "asks",
    id: "question-1",
    pipelineId: "pipeline-1",
    runId: "run-1",
    revision: "1",
    sequence: 1,
    openedAt: at(42),
    text: "Which file?",
    options: [],
    waitUntil: at(-60),
  };
  const since = (approvals: ReturnType<typeof approval>[], questions: (typeof question)[] = []) => {
    const items = [itemRow("asks", key, "Work", "running")];
    return waitOf(decisionsOf({ ...board, items, approvals, questions }, BASE_NOW, true).rows, "asks");
  };
  assert.equal(since([approval("new", 5), approval("old", 30)]), at(30));
  assert.equal(since([], [question]), at(42));
  assert.equal(since([approval("new", 5)], [question]), at(42));
  const stopped = { ...board, items: [itemRow("asks", key, "Work", "paused")] };
  const { rows } = decisionsOf(stopped, BASE_NOW, true);
  assert.equal(rows[0]?.kind, "attention");
  assert.equal(waitOf(rows, "asks"), undefined);
});

// Why: a manual step often has no ticket. A warning for it would mark the whole board as incomplete.
test("only a decision other than a manual step warns when its ticket is missing", () => {
  const step = { kind: "Manual step" };
  const approval = { kind: "Approval" };
  assert.deepEqual(unplacedOf([step], []), { warns: false, steps: 1 });
  assert.deepEqual(unplacedOf([approval], []), { warns: true, steps: 0 });
  assert.deepEqual(unplacedOf([step, approval], []), { warns: true, steps: 1 });
  const placed = [
    { ...step, item: "here" },
    { ...approval, item: "here" },
  ];
  assert.deepEqual(unplacedOf(placed, [{ itemId: "here" }]), { warns: false, steps: 0 });
});

// Why: the heading counts delivered tickets across pages, including older deliveries of retried tickets.
test("the Delivered count uses the complete history and counts each ticket once", () => {
  const asOf = new Date(BASE_NOW).toISOString();
  const attempts = [
    ...Array.from({ length: 116 }, (_, i) => ({
      itemId: `delivery-${i}`,
      ticket: `TICKET-${i + 12}`,
      startedAt: asOf,
      status: i === 115 ? "closed" : "delivered",
    })),
    { itemId: "repeat", ticket: key, startedAt: asOf, status: "delivered" },
    { itemId: "failure", ticket: "TICKET-999", startedAt: asOf, status: "failed" },
  ];
  const numbers = { asOf, attempts, older: false, spend: null };
  const read = { state: "read", numbers, failed: false } as const;
  assert.equal(laneCount(8, true, { numbers: read, now: BASE_NOW }), 116);
  assert.equal(laneCount(8, true, { numbers: { ...read, numbers: { ...numbers, older: true } }, now: BASE_NOW }), "8+");
});

// Why: while the total is unavailable, the heading can only report the loaded deliveries.
test("the Delivered count falls back to the loaded number with a plus", () => {
  for (const state of ["loading", "unreadable"] as const) {
    assert.equal(laneCount(8, true, { numbers: { state }, now: BASE_NOW }), "8+");
  }
});
