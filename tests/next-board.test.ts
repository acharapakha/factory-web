import assert from "node:assert/strict";
import { test } from "node:test";
import { type Board, createBoardController, scenarioSource } from "../src/page/client.ts";
import { decisionsOf } from "../src/page/decisions.ts";
import { lanesOf } from "../src/page/lanes.ts";
import {
  layouts,
  nextUpNotice,
  olderNotice,
  resultsOf,
  startOf,
  startWarning,
  trackerOf,
  unplacedOf,
  waitOf,
} from "../src/page/next/board/model.ts";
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

// Why: new starts can close while confirmation is open. Another open ticket doesn't close them.
test("board starts require fresh answers, open starts and a free press", () => {
  assert.deepEqual(start(), action);
  assert.equal(start({ ...board, closed: "Stopped" }), undefined);
  assert.ok(board.admission);
  assert.equal(start({ ...board, admission: { ...board.admission, draining: true } }), undefined);
  assert.deepEqual(
    start({
      ...board,
      admission: { ...board.admission, activeItemIds: [itemRow("busy", "busy", "Work", "running").status.itemId] },
    }),
    action,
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
  const noTracker = { projectId: board.projectId, asking: false } as typeof queue;
  assert.equal(start(failed, { queue: noTracker, failed: false, refreshing: false } as typeof current), undefined);
  assert.deepEqual(
    start(failed, { queue: noTracker, readAt: BASE_NOW, failed: false, refreshing: false } as typeof current),
    action,
  );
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
  assert.equal(olderNotice(25, 1), "1 other attempt is still open. It isn't on this board, which shows 25.");
  assert.equal(olderNotice(25, 2), "2 other attempts are still open. They aren't on this board, which shows 25.");
  assert.equal(olderNotice(25, undefined), "This board shows 25 attempts. Whether others are still open is unknown.");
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

// Why: when every place is taken in automatic mode, Next up explains that ready tickets start automatically while manual Start stays available.
test("Next up explains when all places are taken in automatic mode and keeps manual starts open", () => {
  const running = itemRow("busy", "EX-1", "Busy work", "running", { stageId: "implement", phase: "in_turn" });
  const autoAdmission = {
    mode: "auto" as const,
    activeItemIds: [running.status.itemId],
    maxOpen: 1,
    draining: false,
  };
  const autoFull: Board = {
    ...board,
    items: [running],
    admission: autoAdmission,
  };
  const { rows, coverage } = lanesOf(autoFull, current, BASE_NOW, true);
  assert.equal(
    nextUpNotice(autoFull, rows, true),
    "All places are taken. These tickets start by themselves as soon as a place is free.",
  );
  const readyRow = rows.find((r) => r.key === key);
  assert.ok(readyRow);
  assert.deepEqual(startOf(readyRow, autoFull, { queue: current, sent: {} }, coverage, true), action);

  // A free place, manual mode, draining, paused update, stale board or an approval-only open item gives no full-capacity notice.
  const freePlace: Board = { ...autoFull, admission: { ...autoAdmission, maxOpen: 2 } };
  assert.equal(nextUpNotice(freePlace, lanesOf(freePlace, current, BASE_NOW, true).rows, true), undefined);
  const manualFull: Board = { ...autoFull, admission: { ...autoAdmission, mode: "manual" } };
  assert.equal(nextUpNotice(manualFull, lanesOf(manualFull, current, BASE_NOW, true).rows, true), undefined);
  const draining: Board = { ...autoFull, admission: { ...autoAdmission, draining: true } };
  assert.equal(nextUpNotice(draining, lanesOf(draining, current, BASE_NOW, true).rows, true), undefined);
  assert.equal(nextUpNotice(autoFull, rows, false), undefined);
  assert.equal(nextUpNotice(autoFull, rows, true, true), undefined);
  const waitingApproval: Board = {
    ...autoFull,
    approvals: [openApproval({ itemId: running.status.itemId })],
  };
  assert.equal(nextUpNotice(waitingApproval, lanesOf(waitingApproval, current, BASE_NOW, true).rows, true), undefined);

  // Open items that only wait on checks or a run slot hold no place.
  const checkOnly = itemRow("checks", "EX-2", "Verify checks", "running", { stageId: "implement" });
  checkOnly.status.tasks = { variant: "known", items: [], omitted: 0 };
  checkOnly.progress.waitsFor = { kind: "checks" };
  const checkAndOneAgent: Board = {
    ...board,
    items: [running, checkOnly],
    admission: {
      mode: "auto",
      activeItemIds: [running.status.itemId, checkOnly.status.itemId],
      maxOpen: 2,
      draining: false,
    },
  };
  assert.equal(
    nextUpNotice(checkAndOneAgent, lanesOf(checkAndOneAgent, current, BASE_NOW, true).rows, true),
    undefined,
  );
  const slotWait = itemRow("slot", "EX-3", "Wait for slot", "running", { stageId: "implement" });
  slotWait.status.tasks = { variant: "known", items: [], omitted: 0 };
  slotWait.progress.waitsFor = { kind: "run_slot" };
  const slotOnly: Board = {
    ...board,
    items: [slotWait],
    admission: { mode: "auto", activeItemIds: [slotWait.status.itemId], maxOpen: 1, draining: false },
  };
  assert.equal(nextUpNotice(slotOnly, lanesOf(slotOnly, current, BASE_NOW, true).rows, true), undefined);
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
