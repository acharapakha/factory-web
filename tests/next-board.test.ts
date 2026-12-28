import assert from "node:assert/strict";
import { test } from "node:test";
import { type Board, createBoardController, scenarioSource } from "../src/page/client.ts";
import { lanesOf } from "../src/page/lanes.ts";
import { resultsOf, startOf } from "../src/page/next/board/model.ts";
import { visitText } from "../src/page/next/overview/visits.ts";
import { actionKey, type Sent } from "../src/page/presses.ts";
import { BASE_NOW, fakeClock, itemRow, sampleBoard, sampleQueue, visit } from "./examples.ts";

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
test("only an eligible failed attempt may restart", () => {
  const failed = { ...board, items: [itemRow("last", key, "Test a change", "failed")] };
  assert.deepEqual(start(failed), action);
  assert.equal(start({ ...board, items: [itemRow("closed", key, "Finished", "closed")] }), undefined);
  const q = structuredClone(current);
  q.queue.answer.list.tickets[0] = { ...ready, state: "started" };
  assert.equal(start(failed, q), undefined);
  q.queue.answer.list.tickets[0] = { ...ready, ready: false, dependsOn: [{ key: "other", state: "cancelled" }] };
  assert.equal(start(failed, q), undefined);
});

// Why: only a ticket read can prove a repeat, and leaving the board must end queue polling.
test("the queue survives a peek and a visit is never invented", async () => {
  const clock = fakeClock();
  const source = scenarioSource({ initial: { board: sampleBoard(), queue } });
  const controller = createBoardController(source, clock);
  controller.setQueueOpen(false);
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
