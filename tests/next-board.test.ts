import assert from "node:assert/strict";
import { test } from "node:test";
import { type Board, createBoardController, type Numbers, scenarioSource } from "../src/page/client.ts";
import type { Counted } from "../src/page/controller.ts";
import { decisionsOf } from "../src/page/decisions.ts";
import { lanesOf } from "../src/page/lanes.ts";
import {
  laneCount,
  layouts,
  olderNotice,
  resultsOf,
  startOf,
  startWarning,
  trackerOf,
  unplacedOf,
  waitOf,
} from "../src/page/next/board/model.ts";
import { count as countOf, countText } from "../src/page/next/overview/summary.ts";
import { visitText } from "../src/page/next/overview/visits.ts";
import { actionKey, type Sent } from "../src/page/presses.ts";
import { trackerUrl } from "../src/page/queue-rules.ts";
import { hashOf, routeOf } from "../src/page/routes.ts";
import { queueLinks } from "../src/queue-read.ts";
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

test("a started ticket keeps its tracker link after leaving the queue without becoming ready again", () => {
  const remember = queueLinks(board.projectId);
  const q = structuredClone(current);
  q.queue.answer.list.tickets = [{ ...ready, state: "started" }];
  const running = { ...board, items: [itemRow("active", key, "Work", "running")] };
  assert.equal(lanesOf(running, q, BASE_NOW, true).rows[0]?.tracker, undefined);
  assert.equal(trackerUrl(remember(q.queue), key), ready.url);
  q.queue.answer.list.tickets = [];
  const empty = { ...q, queue: remember(q.queue) };
  const finished = { ...board, items: [itemRow("active", key, "Work", "closed")] };
  const delivered = lanesOf(finished, empty, BASE_NOW, true).delivered[0];
  assert.equal(trackerUrl(trackerOf(finished, empty), delivered?.key), ready.url);
  assert.equal(lanesOf(board, empty, BASE_NOW, true).rows.length, 0);
  assert.equal(trackerUrl(trackerOf({ ...board, projectId: "other" }, empty), key), undefined);
  assert.equal(trackerUrl(q.queue, key), undefined);
  q.queue.answer.list.tickets = [{ ...ready, url: "https://example.org/untrusted" }];
  assert.equal(trackerUrl(remember(q.queue), key), undefined);
});

test("a tracker address reassigned to another key stops linking the old ticket", () => {
  const remember = queueLinks(board.projectId);
  remember(current.queue);
  const renamed = remember(queue);
  assert.equal(trackerUrl(renamed, key), undefined);
  assert.equal(trackerUrl(renamed, ticket.key), ready.url);
});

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
  assert.equal(resultsOf(all, { filter: "failed" }).matches.length, 0);
  assert.equal(resultsOf(all, {}).pages.list.total, 1);
  assert.deepEqual(
    resultsOf(all, {}).folded.map(({ itemId }) => itemId),
    ["last"],
  );
  const unresolved = lanesOf(
    {
      ...board,
      items: [
        itemRow("early", "failed", "Failed work", "failed", { minutesAgo: 20 }),
        itemRow("last", "failed", "Failed work", "failed", { minutesAgo: 1 }),
      ],
    },
    { ...current, failed: true },
    BASE_NOW,
    true,
  );
  assert.deepEqual(
    resultsOf(unresolved, { filter: "failed" }).matches.map(({ itemId }) => itemId),
    ["last"],
  );
});

test("an unresolved failure stays on the first queue page full of ready tickets", () => {
  const backlog = structuredClone(current);
  backlog.queue.answer.list.tickets.push(
    ...Array.from({ length: 50 }, (_, index) => ({ ...ready, key: `task-${index}` })),
  );
  const items = [itemRow("last", key, "Failed work", "failed")];
  const all = lanesOf({ ...board, items }, backlog, BASE_NOW, true);
  const { queue } = resultsOf(all, {}).pages;
  assert.equal(queue.total, 51);
  assert.equal(queue.rows[0]?.itemId, "last");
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

function headings(
  b: Board,
  queue: Parameters<typeof lanesOf>[1] = current,
  choices: Record<string, string> = {},
  fresh = true,
) {
  const all = lanesOf(b, queue, BASE_NOW, fresh);
  const { matches, filtered, priority } = resultsOf(all, choices);
  return (["queue", "progress", "attention", "delivered"] as const).map((lane) => {
    const { total, reason } = laneCount(lane, {
      board: b,
      all,
      matches,
      filtered,
      priority,
      fresh,
      numbers: { state: "closed" },
      now: BASE_NOW,
      incomplete: false,
      unplaced: false,
    });
    return countText(countOf(total, !!reason));
  });
}

// Why: a page of ended attempts can hide deliveries even when every open ticket is here.
test("only missing open work leaves the first three counts in doubt", () => {
  const older = { ...board, older: true };
  const { admission, ...withoutList } = board;
  assert.ok(admission);
  assert.deepEqual(headings(older), ["1", "0", "0", "unknown"]);
  assert.deepEqual(headings(withoutList), ["1", "0", "0", "0"]);
  const missing = itemRow("elsewhere", key, "Work", "running").status.itemId;
  const open = { ...admission, activeItemIds: [missing] };
  const partial = ["at least 1", "unknown", "unknown", "unknown"];
  assert.deepEqual(headings({ ...older, admission: open }), partial);
  assert.deepEqual(headings({ ...withoutList, older: true }), partial);
  assert.deepEqual(headings({ ...board, admission: open }), [...partial.slice(0, 3), "0"]);
  assert.deepEqual(headings(board, current, {}, false), partial);
});

// Why: a cancellation can stand outside the fold when the tracker still calls it started.
test("the queue counts neither cancellations nor settled failures, even with a filter", () => {
  const items = [itemRow("last", key, "Cancelled work", "cancelled"), itemRow("past", "past", "Old work", "failed")];
  const started = structuredClone(current);
  started.queue.answer.list.tickets[0] = { ...ready, state: "started" };
  for (const q of [current, started]) {
    assert.equal(headings({ ...board, items }, q)[0], "0");
    assert.equal(headings({ ...board, items }, q, { filter: "cancelled" })[0], "0");
  }
});

// Why: a missing tracker entry can hide a matching approval even when the board has every open ticket.
test("filtering by priority needs a current, complete tracker list in every lane", () => {
  const waiting = {
    ...board,
    items: [itemRow("waiting", key, "Review work", "paused")],
    approvals: [openApproval({ itemId: "waiting" })],
  };
  const choices = { priority: "urgent" };
  assert.deepEqual(headings(waiting, current, choices), ["0", "0", "1", "0"]);
  const incomplete = structuredClone(current);
  incomplete.queue.answer.list.complete = false;
  incomplete.queue.answer.list.tickets = [];
  assert.deepEqual(headings(waiting, incomplete, choices), ["unknown", "unknown", "unknown", "unknown"]);
  assert.deepEqual(headings(waiting, { ...current, failed: true }, choices), [
    "unknown",
    "unknown",
    "at least 1",
    "unknown",
  ]);
});

// Why: without the whole, current tracker list, work outside the factory may be missing from an exact number.
test("lanes that hold tracker tickets are complete only with a current, complete list", () => {
  const incomplete = structuredClone(current);
  incomplete.queue.answer.list.complete = false;
  const { queue: _, ...missing } = current;
  assert.deepEqual(headings(board), ["1", "0", "0", "0"]);
  assert.deepEqual(headings(board, missing), ["unknown", "unknown", "0", "0"]);
  for (const q of [{ ...current, readAt: BASE_NOW - 60001 }, incomplete]) {
    assert.deepEqual(headings(board, q), ["at least 1", "unknown", "0", "0"]);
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
  const untyped = { ...board, items: [itemRow("asks", key, "Work", "awaiting_type")] };
  const { rows } = decisionsOf(untyped, BASE_NOW, true);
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

function multiPageBoard() {
  const at = (minutesAgo: number) => new Date(BASE_NOW - minutesAgo * 60_000).toISOString();
  const loaded = [
    itemRow("recent-open", "open-1", "Still running", "running", {
      stageId: "implement",
      phase: "in_turn",
      minutesAgo: 1,
    }),
    itemRow("reopened-now", "reopened", "Second pass", "running", {
      stageId: "implement",
      phase: "in_turn",
      minutesAgo: 2,
    }),
    itemRow("just-done", key, "Newest delivery", "delivered", { minutesAgo: 3 }),
    itemRow("earlier-done", key, "First delivery", "closed", { minutesAgo: 40 }),
    ...Array.from({ length: 5 }, (_, i) =>
      itemRow(`loaded-${i}`, `done-${i}`, `Delivery ${i}`, "closed", { minutesAgo: i + 4 }),
    ),
  ];
  const attempts: Numbers["attempts"] = [
    { itemId: "recent-open", ticket: "open-1", startedAt: at(26), status: "running" },
    { itemId: "reopened-now", ticket: "reopened", startedAt: at(27), status: "running" },
    // Still running when the full list was read, now delivered on the board.
    { itemId: "just-done", ticket: key, startedAt: at(28), status: "running" },
    { itemId: "earlier-done", ticket: key, startedAt: at(65), status: "closed", movedAt: at(40) },
    { itemId: "reopened-old", ticket: "reopened", startedAt: at(900), status: "delivered", movedAt: at(880) },
    ...Array.from({ length: 119 }, (_, i) => ({
      itemId: `all-${i}`,
      ticket: `done-${i}`,
      startedAt: at(100 + i * 5),
      status: i % 2 === 0 ? "closed" : "delivered",
      movedAt: at(95 + i * 5),
    })),
    { itemId: "extra-try", ticket: "done-10", startedAt: at(800), status: "closed", movedAt: at(790) },
    { itemId: "failed-try", ticket: "done-11", startedAt: at(810), status: "failed", movedAt: at(805) },
  ];
  const paged: Board = { ...board, items: loaded, older: true };
  const read = (extra: Partial<Numbers> = {}, failed = false): Extract<Counted, { state: "read" }> => ({
    state: "read",
    numbers: { asOf: at(0), attempts, older: false, spend: null, ...extra },
    failed,
  });
  const count = (numbers: Counted, choices: Record<string, string> = {}, b: Board = paged, fresh = true) => {
    const all = lanesOf(b, current, BASE_NOW, fresh);
    const { pages, matches, filtered, priority } = resultsOf(all, choices);
    const { total, reason } = laneCount("delivered", {
      board: b,
      all,
      matches,
      filtered,
      priority,
      numbers,
      now: BASE_NOW,
      fresh,
      incomplete: false,
      unplaced: false,
    });
    return { heading: countText(countOf(total, !!reason)), more: pages.delivered.more };
  };
  return { at, paged, read, count };
}

// Why: one page of the board holds only the newest work, while the project can have delivered many pages of tickets.
test("the delivered heading counts each delivered ticket once across all pages and keeps loaded folding", () => {
  const { at, paged, read, count } = multiPageBoard();
  assert.deepEqual(count(read()), { heading: "121", more: 3 });
  assert.equal(count(read(), {}, paged, false).heading, "at least 121");
  assert.equal(count(read({ older: true })).heading, "at least 121");
  assert.equal(count(read(), { q: "done-" }).heading, "at least 5");
  const finishedLater = read({
    attempts: read().numbers.attempts.map((a) =>
      a.itemId === "recent-open" ? { ...a, status: "delivered", movedAt: at(0) } : a,
    ),
  });
  assert.equal(count(finishedLater, {}, { ...paged, asOf: at(1) }).heading, "122");
  const mysterious = read({
    attempts: [
      { itemId: "mystery", ticket: "mystery", startedAt: at(950), status: "mystery" },
      ...read().numbers.attempts,
    ],
  });
  assert.equal(count(mysterious).heading, "at least 121");
});

// Why: the board opens before the full list arrives, and without a current full count it counts all loaded attempts.
test("the delivered heading counts all loaded attempts until a current full count is read", () => {
  const { paged, read, count } = multiPageBoard();
  const expired = read({ asOf: new Date(BASE_NOW - 60_001).toISOString() });
  for (const numbers of [
    { state: "closed" },
    { state: "loading" },
    { state: "unreadable" },
    read({}, true),
    expired,
  ] as const) {
    assert.equal(count(numbers).heading, "at least 6");
  }
  const withFoldedDelivery: Board = {
    ...paged,
    items: [...paged.items, itemRow("reopened-old", "reopened", "First pass", "delivered", { minutesAgo: 90 })],
  };
  assert.deepEqual(count({ state: "loading" }, {}, withFoldedDelivery), { heading: "at least 7", more: 3 });
  assert.deepEqual(count({ state: "closed" }, {}, { ...withFoldedDelivery, older: false }), { heading: "7", more: 3 });
  const noneLoaded: Board = { ...paged, items: paged.items.slice(0, 2) };
  assert.equal(count({ state: "loading" }, {}, noneLoaded).heading, "unknown");
  assert.equal(count(read({}, true), {}, noneLoaded).heading, "unknown");
  const runningWithoutDetails: Board = {
    ...paged,
    approvals: null,
    items: [
      itemRow("recent-open", "open-1", "Shipping", "running", { stageId: "ship" }),
      itemRow("reopened-now", "reopened", "Starting", "running"),
      ...paged.items.slice(2),
    ],
  };
  assert.equal(count(read(), {}, runningWithoutDetails).heading, "121");
  assert.equal(count({ state: "closed" }, {}, { ...runningWithoutDetails, older: false }).heading, "at least 6");
});
