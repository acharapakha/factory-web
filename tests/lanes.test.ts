import assert from "node:assert/strict";
import { test } from "node:test";
import capabilities from "@acharapakha/factory-client/examples/projects/ProjectCapabilities/available.json" with {
  type: "json",
};
import work from "@acharapakha/factory-client/examples/work/WorkList/two-items.json" with { type: "json" };
import { createClient } from "@acharapakha/factory-client/sdk";
import type { Board, TicketQueue } from "../src/page/client.ts";
import type { QueueState } from "../src/page/controller.ts";
import { type Lane, type LaneRow, type Lanes, laneOrder, lanesOf } from "../src/page/lanes.ts";
import { names, startOf } from "../src/page/next/board/model.ts";
import { graphOf } from "../src/page/next/graph/model.ts";
import { summary } from "../src/page/next/overview/summary.ts";
import { itemNamed, looks, takesStarts } from "../src/page/view.ts";
import { boardReads } from "../src/reads.ts";
import { BASE_NOW, itemRow, openApproval, sampleBoard, sampleQueue } from "./examples.ts";

type Ticket = NonNullable<TicketQueue["answer"]>["list"]["tickets"][number];

const boardOf = (items: Board["items"], extra: Partial<Board> = {}): Board => ({
  ...sampleBoard({ approvals: [] }),
  items,
  ...extra,
});

const answered = (queue: TicketQueue = sampleQueue(), extra: Partial<QueueState> = {}): QueueState => ({
  queue,
  readAt: BASE_NOW,
  failed: false,
  refreshing: false,
  ...extra,
});

const ticket = (key: string, extra: Partial<Ticket> = {}): Ticket => ({
  key,
  title: `Title of ${key}`,
  url: `https://linear.app/example/issue/${key}/x`,
  state: "unstarted",
  priority: "low",
  createdAt: new Date(BASE_NOW - 3_600_000).toISOString(),
  ready: true,
  dependsOn: [],
  ...extra,
});

function queueWith(tickets: Ticket[], complete = true): TicketQueue {
  const queue = sampleQueue();
  assert.ok(queue.answer);
  const list = { ...queue.answer.list, complete, tickets };
  return { ...queue, answer: { ...queue.answer, list } };
}

const lanes = (board: Board, queue = answered(), fresh = true): Lanes => lanesOf(board, queue, BASE_NOW, fresh);

const rowsOf = ({ rows }: Lanes, key: string): readonly LaneRow[] => rows.filter((row) => row.key === key);
function only(result: Lanes, key: string): LaneRow {
  const [row, ...others] = rowsOf(result, key);
  assert.ok(row, `a row for ${key}`);
  assert.equal(others.length, 0, `one row for ${key}`);
  return row;
}
const place = ({ lane, group }: LaneRow): [Lane, string] => [lane, group];

test("the released client reads a takeover even when the queue and approval still say otherwise", async (t) => {
  const { projectId, items } = work.value;
  const [item] = items;
  assert.ok(item);
  const taken = { ...item, status: { ...item.status, status: "taken_over" } };
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    if (pathname.endsWith("/work")) return Response.json({ projectId, items: [taken] });
    if (pathname.endsWith("/capabilities"))
      return Response.json({ ...capabilities.value, operations: ["TakeOverWork"] });
    return new Response("", { status: 500 });
  });
  const login = { projectId, baseUrl: "http://127.0.0.1:1", token: "synthetic" };
  const reads = boardReads(login, 0);
  const result = await reads.board();
  assert.deepEqual(result.operations, "takeOverWork" in createClient(login) ? ["TakeOverWork"] : []);
  const board = boardOf(result.items, { approvals: [openApproval({ itemId: item.status.itemId })] });
  const { work: progress, needs, runs } = summary(board, BASE_NOW, true);
  assert.deepEqual(
    [progress[0]?.state, needs.length, runs.running.length, takesStarts(board)],
    [undefined, 0, 0, true],
  );
  const { key } = item.ticket;
  const row = only(lanes(board, answered(queueWith([ticket(key)]))), key);
  assert.deepEqual(place(row), ["taken_over", "taken_over"]);
  assert.equal(looks[row.card?.state ?? "unknown"].word, "Taken over");
  assert.equal(row.tracker, undefined);
  assert.equal(row.card?.start, undefined);
  assert.equal(graphOf([row], []).nodes[0]?.state, "taken_over");
});

test("a taken-over ticket has its own lane even when named by a tracker dependency", () => {
  const key = "TICKET-12";
  const board = boardOf([itemRow("item-1", key, "One", "taken_over")]);
  const queue = queueWith([ticket("TICKET-13", { dependsOn: [{ key, state: "closed" }] })]);
  assert.deepEqual(place(only(lanes(board, answered(queue)), key)), ["taken_over", "taken_over"]);
});

test("Overview excludes takeovers from active work and factory deliveries", () => {
  const board = boardOf([
    itemRow("item-1", "TICKET-12", "One", "taken_over"),
    itemRow("item-2", "TICKET-13", "Two", "closed", { minutesAgo: 1 }),
  ]);
  const result = summary(board, BASE_NOW, true);
  assert.deepEqual(result.work, []);
  assert.equal(result.active, "0");
  assert.equal(result.deliveries, "1");
});

test("taking over an older attempt keeps later attempts in history", () => {
  const key = "TICKET-12";
  const taken = itemRow("item-1", key, "One", "taken_over", { minutesAgo: 60 });
  const cancelled = itemRow("item-2", key, "One", "cancelled", { minutesAgo: 30 });
  const failed = itemRow("item-3", key, "One", "failed", { minutesAgo: 1 });
  for (const items of [
    [failed, cancelled, taken],
    [taken, failed, cancelled],
  ]) {
    const board = boardOf(items);
    const row = only(lanes(board), key);
    assert.deepEqual(place(row), ["taken_over", "taken_over"]);
    assert.equal(row.itemId, "item-1");
    assert.deepEqual(
      row.history.map((card) => card.itemId),
      ["item-3", "item-2"],
    );
    assert.equal(itemNamed(board, key), "item-1");
    assert.deepEqual(summary(board, BASE_NOW, true).failed, []);
  }
});

test("lanes stand in the shared six-group order with matching names", () => {
  assert.deepEqual(
    laneOrder.map((lane) => [lane, names[lane]]),
    [
      ["attention", "Needs you"],
      ["progress", "In progress"],
      ["queue", "Next up"],
      ["blocked", "Waits for another ticket"],
      ["taken_over", "Taken over"],
      ["delivered", "Done"],
    ],
  );
});

test("ready work that already runs stands once, and its dependent sees it in progress", () => {
  const board = boardOf([
    itemRow("item-1", "EX-31", "Leave a project", "running", { stageId: "implement", phase: "in_turn" }),
  ]);
  const result = lanes(board);
  const row = only(result, "EX-31");
  assert.deepEqual(place(row), ["progress", "working"]);
  assert.deepEqual([row.itemId, row.state, row.priority], ["item-1", "working", "urgent"]);
  assert.equal(row.tracker, undefined, "a started ticket without a problem has no tracker card");
  const dependent = only(result, "EX-33");
  assert.deepEqual(place(dependent), ["blocked", "blocked"]);
  assert.equal(dependent.itemId, undefined);
  assert.equal(dependent.card, undefined);
  assert.deepEqual(
    dependent.tracker?.blockers.map(({ key, state }) => [key, state]),
    [["EX-31", "working"]],
  );
});

test("a cancelled dependency and a started ticket with a problem keep their explanations", () => {
  const dependsOn: Ticket["dependsOn"] = [{ key: "EX-9", state: "cancelled" }];
  const queue = queueWith([
    ticket("EX-40", { ready: false, dependsOn }),
    ticket("EX-41", { state: "started", ready: false, dependsOn, priority: "none" }),
    ticket("EX-42", { state: "started" }),
    ticket("EX-1", { state: "started", ready: false, dependsOn }),
  ]);
  const result = lanes(boardOf(sampleBoard().items.slice(0, 1)), answered(queue));
  assert.deepEqual(place(only(result, "EX-40")), ["blocked", "blocked"]);
  const started = only(result, "EX-41");
  assert.deepEqual(place(started), ["progress", "started_problem"]);
  assert.equal(started.priority, "none");
  for (const row of [only(result, "EX-40"), started, only(result, "EX-1")])
    assert.match(row.tracker?.blockers[0]?.says ?? "", /Cancelled/);
  assert.equal(only(result, "EX-1").lane, "progress");
  assert.deepEqual(rowsOf(result, "EX-42"), [], "the tracker alone doesn't prove that an agent is at work");
});

test("a tracker-only problem stands in progress before active work and ahead of the queue", () => {
  const dependsOn: Ticket["dependsOn"] = [{ key: "EX-9", state: "cancelled" }];
  const queue = queueWith([ticket("TICKET-12", { state: "started", ready: false, dependsOn }), ticket("EX-50")]);
  const board = boardOf([
    itemRow("item-1", "EX-1", "a", "running", { stageId: "implement", phase: "in_turn" }),
    itemRow("item-2", "EX-2", "b", "ready", { minutesAgo: 0 }),
  ]);
  const result = lanes(board, answered(queue));
  const row = only(result, "TICKET-12");
  assert.deepEqual(place(row), ["progress", "started_problem"]);
  assert.deepEqual([row.itemId, row.card, row.state, row.history], [undefined, undefined, undefined, []]);
  assert.deepEqual(
    result.rows.map(({ key, lane }) => [key, lane]),
    [
      ["EX-2", "progress"],
      ["TICKET-12", "progress"],
      ["EX-1", "progress"],
      ["EX-50", "queue"],
    ],
  );
  assert.equal(startOf(row, board, { queue: answered(queue), sent: {} }, result.coverage, true), undefined);
});

test("two approvals on one item give one work card", () => {
  const board = sampleBoard({
    approvals: [openApproval(), openApproval({ approvalId: "appr-3" }), openApproval({ itemId: "item-99" })],
  });
  const result = lanes(board);
  const row = only(result, "EX-2");
  assert.deepEqual(place(row), ["attention", "approval"]);
  assert.deepEqual(row.approvals.map(({ approvalId }) => approvalId).sort(), ["appr-2", "appr-3"]);
  assert.equal(result.rows.filter(({ itemId }) => itemId === "item-99").length, 0);
});

test("current cards keep critical approvals ahead of harmless approvals", () => {
  const harmless = itemRow("harmless", "TICKET-12", "Harmless work", "running", { stageId: "ship" });
  const critical = itemRow("critical", "TICKET-13", "Critical work", "running", { stageId: "ship" });
  const result = lanes(
    boardOf([harmless, critical], {
      approvals: [
        openApproval({ approvalId: "approval-harmless", itemId: "harmless", critical: { state: "not_critical" } }),
        openApproval({ approvalId: "approval-critical", itemId: "critical" }),
      ],
    }),
  );
  assert.deepEqual(
    result.rows.filter(({ lane }) => lane === "attention").map(({ itemId }) => itemId),
    ["critical", "harmless"],
  );
});

test("a later delivery replaces its failed attempts on the board", () => {
  const first = itemRow("item-1", "TICKET-12", "One", "failed", { minutesAgo: 60 });
  const second = itemRow("item-2", "TICKET-12", "One", "closed", { minutesAgo: 1 });
  const row = only(lanes(boardOf([second, first])), "TICKET-12");
  assert.deepEqual([row.itemId, row.lane], ["item-2", "delivered"]);
  assert.deepEqual(
    row.history.map(({ itemId }) => itemId),
    ["item-1"],
  );
});

test("a latest failure is shown even after an earlier delivery", () => {
  const older = itemRow("item-1", "TICKET-12", "One", "closed", { minutesAgo: 60 });
  const newer = itemRow("item-2", "TICKET-12", "One", "failed", { minutesAgo: 1 });
  const row = only(lanes(boardOf([older, newer])), "TICKET-12");
  assert.deepEqual([row.itemId, row.group, row.folded], ["item-2", "failed", undefined]);
});

test("a failure is folded only when the tracker knows it is done", () => {
  const failure = itemRow("item-1", "TICKET-12", "One", "failed", { minutesAgo: 10 });
  const board = boardOf([failure]);
  const done = only(lanes(board, answered(queueWith([]))), "TICKET-12");
  assert.deepEqual([done.group, done.folded], ["past_failure", true]);
  const unknown = only(lanes(board, answered(queueWith([], false))), "TICKET-12");
  assert.deepEqual([unknown.group, unknown.folded], ["failed", undefined]);
});

test("earlier attempts do not hide a stuck ticket or make it look active", () => {
  const first = itemRow("item-1", "TICKET-12", "One", "running", {
    phase: "in_turn",
    stageId: "implement",
    minutesAgo: 60,
  });
  const second = itemRow("item-2", "TICKET-12", "One", "parked_runtime", { minutesAgo: 1 });
  const result = lanes(boardOf([first, second]));
  const row = only(result, "TICKET-12");
  assert.deepEqual([row.itemId, row.lane, row.group, row.agentWork?.state], ["item-2", "attention", "stuck", "idle"]);
  assert.deepEqual(
    row.history.map(({ itemId }) => itemId),
    ["item-1"],
  );
  assert.deepEqual(
    graphOf(result.rows, undefined)
      .nodes.filter(({ key }) => key === "TICKET-12")
      .map(({ state }) => state),
    ["owner"],
  );
});

test("a tracker ticket still started after a cancellation stays visible", () => {
  const first = itemRow("item-1", "TICKET-12", "One", "failed", { minutesAgo: 60 });
  const second = itemRow("item-2", "TICKET-12", "One", "cancelled", { minutesAgo: 1 });
  const tracker = answered(queueWith([ticket("TICKET-12", { state: "started" })]));
  const row = only(lanes(boardOf([first, second]), tracker), "TICKET-12");
  assert.deepEqual([row.group, row.agentWork?.state, row.folded], ["cancelled", "idle", undefined]);
});

test("two failed starts keep the latest first and the other accessible", () => {
  const older = itemRow("item-1", "EX-31", "One", "failed", { minutesAgo: 60 });
  const newer = itemRow("item-2", "EX-31", "One", "failed", { minutesAgo: 1 });
  // An unrelated item whose ID is the key can't win.
  const other = itemRow("EX-31", "EX-50", "Other", "cancelled", { minutesAgo: 1 });
  const result = lanes(boardOf([older, newer, other]));
  const row = only(result, "EX-31");
  assert.deepEqual([row.itemId, row.history.map(({ itemId }) => itemId)], ["item-2", ["item-1"]]);
  assert.deepEqual(place(row), ["queue", "failed"]);
  assert.equal(row.tracker?.state, "ready", "the tracker says that a retry is ready");
  assert.equal(only(result, "EX-50").itemId, "EX-31");
});

test("an earlier item with a decision remains accessible in history", () => {
  const asks = itemRow("item-1", "EX-2", "One", "awaiting_type", { minutesAgo: 60 });
  const runs = itemRow("item-2", "EX-2", "One", "running", { stageId: "implement", phase: "in_turn" });
  const row = only(lanes(boardOf([asks, runs])), "EX-2");
  assert.deepEqual([row.itemId, row.lane, row.history[0]?.itemId], ["item-2", "progress", "item-1"]);
});

test("waiting, working, failed, cancelled, unknown, taken-over and delivered work stand in canonical order", () => {
  const result = lanes(
    boardOf([
      itemRow("item-1", "EX-1", "a", "closed"),
      itemRow("item-2", "EX-2", "b", "unknown"),
      itemRow("item-3", "EX-3", "c", "cancelled"),
      itemRow("item-4", "EX-4", "d", "failed"),
      itemRow("item-5", "EX-5", "e", "running", { stageId: "implement", phase: "in_turn" }),
      itemRow("item-6", "EX-6", "f", "ready", { minutesAgo: 0 }),
      itemRow("item-7", "EX-7", "g", "paused"),
      itemRow("item-8", "EX-8", "h", "taken_over"),
    ]),
  );
  assert.deepEqual(
    result.rows.map((row) => [row.key, row.lane, row.group, row.state]),
    [
      ["EX-6", "progress", "waiting", "waiting"],
      ["EX-7", "progress", "waiting", "waiting"],
      ["EX-5", "progress", "working", "working"],
      ["EX-31", "queue", "ready", undefined],
      ["EX-3", "queue", "cancelled", "cancelled"],
      ["EX-2", "queue", "unknown", "unknown"],
      ["EX-4", "queue", "past_failure", "failed"],
      ["EX-33", "blocked", "blocked", undefined],
      ["EX-8", "taken_over", "taken_over", "taken_over"],
      ["EX-1", "delivered", "delivered", "delivered"],
    ],
  );
  assert.equal(only(result, "EX-6").record?.status.status, "ready");
  assert.equal(only(result, "EX-4").priority, undefined);
});

test("four deliveries give three recent ones and all four in the list", () => {
  const delivered = (n: number, minutesAgo: number) =>
    itemRow(`item-${n}`, `EX-${n}`, "Done", "closed", { minutesAgo });
  const dated = delivered(4, 1);
  const { lastTransitionAt: _, ...status } = dated.status;
  const result = lanes(
    boardOf([
      { ...dated, status: status as typeof dated.status },
      delivered(1, 30),
      delivered(2, 10),
      delivered(3, 20),
    ]),
  );
  const keys = (rows: readonly LaneRow[]) => rows.map(({ key }) => key);
  assert.deepEqual(keys(result.delivered), ["EX-2", "EX-3", "EX-1", "EX-4"]);
  assert.deepEqual(keys(result.recent), ["EX-2", "EX-3", "EX-1"]);
  assert.deepEqual(keys(result.rows.filter(({ lane }) => lane === "delivered")), keys(result.delivered));
  for (const row of result.delivered) {
    assert.equal(row.card?.pullRequest, undefined);
    assert.equal(row.record?.progress.pullRequest.variant, "none", "nothing says that it was merged");
  }
});

test("a queue of another project supplies no title, priority or readiness", () => {
  const board = boardOf([itemRow("item-1", "EX-31", undefined, "failed")]);
  const result = lanes(board, answered({ ...sampleQueue(), projectId: "proj-2" as TicketQueue["projectId"] }));
  assert.equal(result.rows.length, 1);
  const row = only(result, "EX-31");
  assert.deepEqual([row.title, row.priority, row.tracker], [undefined, undefined, undefined]);
  assert.equal(result.coverage.queue, undefined);
});

test("missing, old, partial and failed answers give no false ready count", () => {
  const board = boardOf([], { older: true });
  const ready = (result: Lanes) => result.rows.filter(({ group }) => group === "ready").length;
  const missing = lanes(board, { failed: false, refreshing: false });
  assert.deepEqual([missing.rows.length, missing.coverage.queue], [0, undefined]);
  assert.deepEqual(missing.coverage.work, { older: true, openElsewhere: undefined });

  const aged = queueWith([ticket("EX-31")]);
  assert.ok(aged.answer);
  const old = { ...aged, answer: { ...aged.answer, at: new Date(BASE_NOW - 13 * 60_000).toISOString() } };
  const failure = { ...sampleQueue(), failure: { at: new Date(BASE_NOW).toISOString(), reason: "unavailable" } };
  for (const result of [
    lanes(board, answered(old)),
    lanes(board, answered(sampleQueue(), { failed: true })),
    lanes(board, answered(failure as TicketQueue)),
    lanes(board, answered(sampleQueue(), { readAt: BASE_NOW - 60_000 })),
    lanes(board, answered(), false),
  ]) {
    assert.equal(ready(result), 0);
    assert.equal(only(result, "EX-31").group, "was_ready");
    assert.deepEqual(result.coverage.queue, { current: false, complete: true });
  }

  const partial = lanes(board, answered(queueWith([ticket("EX-31")], false)));
  assert.deepEqual(partial.coverage.queue, { current: true, complete: false });
  assert.equal(ready(partial), 1);
});

test("the work's coverage counts open items that are not on the board", () => {
  const admission = { mode: "auto", maxOpen: 3, draining: false, activeItemIds: ["item-1", "item-77"] } as const;
  const board = boardOf(sampleBoard().items, { admission: admission as unknown as NonNullable<Board["admission"]> });
  assert.equal(lanes(board).coverage.work.openElsewhere, 1);
});

// Why: a ticket whose last attempt failed or was cancelled still waits for another ticket when the tracker reports an open dependency.
test("a failed or cancelled attempt whose ticket now waits on an open dependency stands under blocked", () => {
  const queue = queueWith([
    ticket("EX-1", { state: "started" }),
    ticket("TICKET-12", { ready: false, dependsOn: [{ key: "EX-1", state: "open" }] }),
    ticket("TICKET-13", { ready: false, dependsOn: [{ key: "EX-1", state: "open" }] }),
  ]);
  const board = boardOf([
    itemRow("run-1", "EX-1", "Blocker", "running", { stageId: "implement", phase: "in_turn" }),
    itemRow("fail-1", "TICKET-12", "Failed dependent", "failed", { minutesAgo: 5 }),
    itemRow("cancel-1", "TICKET-13", "Cancelled dependent", "cancelled", { minutesAgo: 5 }),
  ]);
  const result = lanes(board, answered(queue));
  const failedDep = only(result, "TICKET-12");
  const cancelledDep = only(result, "TICKET-13");
  assert.deepEqual([failedDep.lane, failedDep.folded], ["blocked", undefined]);
  assert.equal(failedDep.tracker?.blockers[0]?.key, "EX-1");
  assert.deepEqual([cancelledDep.lane, cancelledDep.folded], ["blocked", undefined]);
  assert.equal(result.rows.filter((r) => r.lane === "queue").length, 0);
  assert.equal(result.rows.filter((r) => r.lane === "blocked").length, 2);
});
