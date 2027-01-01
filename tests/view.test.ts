import assert from "node:assert/strict";
import { test } from "node:test";
import { statusSentence } from "@acharapakha/factory-client/words";
import { ticketsToDo } from "../src/page/queue-view.ts";
import { segmentsOf } from "../src/page/segments.ts";
import { itemOf, viewOf } from "../src/page/view.ts";
import { itemRow, sampleBoard, sampleQueue } from "./examples.ts";

// The sentences name the browser's own time, and a machine in UTC would not show the difference.
process.env.TZ = "Europe/Berlin";
const NOW = Date.parse("2030-01-01T10:00:00Z");
const LATER = "2030-01-01T11:00:00Z";
const EARLIER = "2030-01-01T09:00:00Z";

test("a stalled start can still be cancelled", () => {
  const board = sampleBoard();
  const [row] = board.items;
  assert.ok(row);
  const status = { ...row.status, status: "received" as const, lastTransitionAt: EARLIER };
  const { card } = itemOf({ ...board, items: [{ ...row, status }] }, status.itemId, NOW);
  const facts = { work: status, reason: row.reason, progress: row.progress, openApprovals: 0, openQuestion: false };
  assert.equal(card?.state, "stuck");
  assert.equal(card.next, statusSentence(facts, NOW).next);
  assert.deepEqual(card.cancel, { kind: "cancel", itemId: "item-1", revision: status.revision });
});

test("the board offers an explicit decision at the revision whose workflow was missing", () => {
  const board = sampleBoard();
  const [row] = board.items;
  assert.ok(row);
  const progress = { ...row.progress, waitsFor: { kind: "workflow_missing" } };
  const status = { ...row.status, status: "received" as const, revision: "0" };
  const item = itemOf({ ...board, items: [{ ...row, status, progress }] }, status.itemId, NOW);
  assert.match(item.card?.says ?? "", /could not find a workflow/);
  assert.deepEqual(item.card?.cancel, {
    kind: "cancel",
    itemId: "item-1",
    revision: "0",
    reason: "End item-1 even though its workflows may still run and publish",
  });
});

// Why: the button of an old row must not cancel or resume work that has moved on since.
test("the buttons of a stopped run name the revision of its item", () => {
  const board = sampleBoard();
  const [row] = board.items;
  assert.ok(row);
  const progress = { ...row.progress, waitsFor: { kind: "resume" as const } };
  const acts = (revision: string, runs: readonly string[], omitted = 0) => {
    const items = runs.map((runId) => ({ assignmentId: runId, state: "active", run: { runId, phase: "stopped" } }));
    const status = { ...row.status, revision, tasks: { variant: "known", items, omitted } } as typeof row.status;
    const { card } = itemOf({ ...board, items: [{ ...row, status, progress }] }, status.itemId, NOW);
    assert.equal(card?.note !== undefined, card?.resume === undefined, "a missing button is explained");
    return [card?.resume, card?.cancel];
  };
  const target = { itemId: "item-1", revision: "7" };
  const cancel = { ...target, kind: "cancel" };
  assert.deepEqual(acts("7", ["run-1"]), [{ ...target, kind: "resume", runId: "run-1" }, cancel]);
  assert.deepEqual(acts("7", ["run-1", "run-2"]), [undefined, cancel], "nobody can say which of the two is meant");
  assert.deepEqual(acts("7", ["run-1"], 1), [undefined, cancel], "the one that is left out can be stopped, too");
  assert.deepEqual(acts("7; exit", ["run-1"]), [undefined, undefined]);
});

// A wait left over from a run says nothing about an item without a type. A paused item has a resume of its own.
test("a paused item offers only to go on, and one without a type offers nothing", () => {
  const board = sampleBoard();
  const [row] = board.items;
  assert.ok(row);
  const progress = { ...row.progress, waitsFor: { kind: "resume" } };
  for (const [status, says, way] of [
    ["paused", "The work is paused.", "resume"],
    ["awaiting_type", "The kind of work is not chosen yet.", undefined],
  ] as const) {
    const items = [{ ...row, status: { ...row.status, status }, progress }];
    const item = itemOf({ ...board, items }, row.status.itemId, NOW);
    assert.deepEqual([item.card?.says, item.card?.way, item.card?.cancel], [says, way, undefined]);
    assert.equal(item.card?.resume !== undefined, way === "resume");
  }
});

// Why: a finished brief waits for the owner, so it must not stand among the work that goes on by itself.
test("a ready research brief needs the owner", () => {
  const board = sampleBoard();
  const [row] = board.items;
  assert.ok(row);
  const task = { assignmentId: "a", state: "done", run: { runId: "r", phase: "completed" } };
  const status = {
    ...row.status,
    status: "running",
    stage: { stageId: "brief", traversalSeq: 1, state: "running" },
    tasks: { variant: "known", items: [task], omitted: 0 },
  } as unknown as typeof row.status;
  const progress = { itemId: row.progress.itemId, projectId: row.progress.projectId, pullRequest: { variant: "none" } };
  const items = [{ ...row, status, progress: progress as typeof row.progress }];
  const { card } = itemOf({ ...board, items, approvals: [] }, status.itemId, NOW);
  assert.deepEqual([card?.state, card?.says, card?.way], ["needs_you", "The research brief is ready.", undefined]);
});

/** The card of a running item in its last stage, with only what the words of a wait are made of. */
function card(kind: "checks" | "code_host", reason?: string, ciWaitUntil?: string) {
  const row = {
    ticket: { key: "EX-1" },
    startedAt: EARLIER,
    status: { itemId: "item-1", status: "running", stage: { stageId: "ship" }, tasks: { variant: "unknown" } },
    progress: { waitsFor: { kind, reason }, pullRequest: { variant: "unknown" } },
    reason: { ciWaitUntil },
  };
  const board = { items: [row], approvals: [] } as unknown as Parameters<typeof viewOf>[0];
  const view = viewOf(board, NOW);
  return [...view.look, ...view.underWay, ...view.unknown][0];
}

// Why: the owner has to see what a change still waits for, and that the wait ends without a merge.
test("a card says which check is missing, and until when the factory waits", () => {
  const waits = "Waiting for the checks on the pull request.";
  for (const [reason, detail] of [
    [undefined, ""],
    ["ci_check_missing:build", " A check that the merge needs has not passed yet: build."],
    ["ci_check_missing", " A check that the merge needs has not passed yet."],
    ["ci_only_skipped", " So far every check was skipped or neutral."],
    ["ci_never_started", " No check has appeared for the commit yet."],
  ] as const) {
    const told = card("checks", reason, LATER);
    assert.deepEqual([told?.state, told?.says], ["waiting", waits + detail]);
    assert.match(told?.next ?? "", /If they are not green by 1 Jan 2030, 12:00, nothing is merged and the item ends\./);
  }
  const host = card("code_host", undefined, LATER);
  assert.equal(host?.state, "waiting");
  assert.match(host.next ?? "", /the factory asks again until 1 Jan 2030, 12:00/);
  assert.equal(
    card("checks", "ci_check_missing:test: unit")?.says,
    `${waits} A check that the merge needs has not passed yet: test: unit.`,
  );
});

test("a code host wait explains the card and ticket even with an unreadable pull request and inbox", () => {
  const item = itemRow("work", "TICKET-12", "Work", "running", { stageId: "ship", traversalSeq: 3 });
  item.progress.waitsFor = { kind: "code_host" };
  item.progress.pullRequest = { variant: "unknown" };
  const board = { ...sampleBoard({ approvals: null }), items: [item] };
  for (const card of [viewOf(board, NOW).underWay[0], itemOf(board, "work", NOW).card]) {
    assert.equal(card?.state, "waiting");
    assert.match(card.says, /Waiting for the code host/);
    assert.deepEqual(card.agentWork, { state: "idle", reason: card.says });
    assert.equal(card.path?.parts.find((part) => part.state === "now")?.says, card.says);
    const path = segmentsOf(card.path);
    assert.match(path?.line ?? "", /^Code host: now/);
    assert.deepEqual(
      path?.parts.map(({ word }) => word),
      ["Done", "Unconfirmed", "Now", "Expected"],
    );
    assert.doesNotMatch(card.next ?? "", /Nobody/);
  }
});

test("a failed check and a wait that is over keep their own words", () => {
  const failed = card("checks", "ci_failed:build", LATER);
  assert.equal(failed?.state, "waiting");
  assert.equal(failed.way, undefined);
  assert.equal(failed.says, "A check on the pull request failed: build.");
  assert.match(failed.next ?? "", /may rerun the check once or send the change back to the agent/);
  const over = card("checks", "ci_failed:build", new Date(NOW).toISOString());
  assert.equal(over?.state, "stuck");
  assert.match(over.says, /was over at 1 Jan 2030, 11:00\. Nothing newer is recorded\./);
  assert.doesNotMatch(over.next ?? "", /rerun/);
});

// The deadline can pass between polls, before the server clears the wait.
test("every expired check or code host wait is stuck", () => {
  for (const told of [
    card("checks", undefined, EARLIER),
    card("checks", "ci_check_missing:build", EARLIER),
    card("checks", "ci_only_skipped", EARLIER),
    card("checks", "ci_never_started", EARLIER),
    card("code_host", undefined, EARLIER),
  ]) {
    assert.equal(told?.state, "stuck");
    assert.match(told.says, /was over at 1 Jan 2030, 10:00/);
    assert.match(told.next ?? "", /check that the factory's worker runs/);
  }
});

test("an open approval cannot extend a rerun window", () => {
  const board = sampleBoard();
  const row = board.items[1];
  assert.ok(row);
  const reason = { ...row.reason, ciWaitUntil: EARLIER };
  const progress = { ...row.progress, waitsFor: { kind: "checks", reason: "ci_failed:build" } };
  const answer = { ...board, items: [{ ...row, reason, progress }] };
  const view = viewOf(answer, NOW);
  assert.equal(view.look.length, 0);
  for (const told of [view.approvals[0]?.card, itemOf(answer, row.status.itemId, NOW).card]) {
    assert.equal(told?.state, "stuck");
    assert.match(told.says, /Nothing newer is recorded/);
    assert.doesNotMatch(told.next ?? "", /rerun/);
  }
});

test("backoff shows a stuck ticket in progress and gives the next retry time", () => {
  const board = sampleBoard({ approvals: [] });
  const row = board.items[1];
  assert.ok(row);
  row.reason.endReason = `round_retry:${Date.parse(LATER)}:sent_back`;
  const item = itemOf(board, row.status.itemId, NOW).card;
  assert.equal(item?.state, "stuck");
  assert.match(item.next ?? "", /^The factory retries at 1 Jan 2030, 12:00\.$/);
  assert.equal(item.resume, undefined);
  const view = viewOf(board, NOW);
  assert.equal(view.look.length, 0);
  assert.equal(view.underWay.find((card) => card.itemId === row.status.itemId)?.state, "stuck");
});

// The tab slept past both the start grace period and the deadline for a check.
test("an old board keeps the attention count and item status at the time of the read", () => {
  const board = sampleBoard({ approvals: [] });
  const [start, ship] = board.items;
  assert.ok(start && ship);
  const status = { ...start.status, status: "received", lastTransitionAt: board.asOf };
  const reason = { ...ship.reason, ciWaitUntil: LATER };
  const progress = { ...ship.progress, waitsFor: { kind: "checks", reason: "ci_failed:build" } };
  const answer = {
    ...board,
    items: [
      { ...start, status },
      { ...ship, reason, progress },
    ],
  };
  const later = Date.parse(LATER);
  const old = viewOf(answer, later, false);
  assert.equal(old.approvals.length + old.look.length, 0);
  assert.equal(old.now, NOW);
  assert.equal(old.underWay.length, 2);
  for (const listed of old.underWay) {
    assert.equal(listed.state, "waiting");
    assert.ok(listed);
    const item = itemOf(answer, listed.itemId, later, false);
    assert.equal(item.now, NOW);
    assert.equal(item.card?.says, itemOf(answer, listed.itemId, NOW).card?.says);
    assert.deepEqual(item.card, listed);
  }
  assert.equal(viewOf(answer, later).look.length, 2);
});

/** The card of an item that has ended, with only what the words of an end are made of. */
function endedCard(status: "failed" | "cancelled" | "closed", endReason?: string) {
  const row = {
    ticket: { key: "EX-1" },
    startedAt: EARLIER,
    status: { itemId: "item-1", status },
    progress: { pullRequest: { variant: "unknown" } },
    reason: { endReason },
  };
  const board = { items: [row], approvals: [] } as unknown as Parameters<typeof viewOf>[0];
  const view = viewOf(board, NOW);
  return view.ended[0] ?? view.failed[0];
}

// Why: a cancel can leave a merged or half shipped change behind, and the owner has to learn that from the board.
test("a cancelled card says why, as far as a reason is stored", () => {
  assert.match(endedCard("closed", "workflow_end_unproven:op-1")?.says ?? "", /may still run.*op-1/);
  const cases = [
    ["owner_cancelled", "You cancelled it. (owner_cancelled)"],
    ["cancelled_after_merge", "You cancelled it after the change was merged. (cancelled_after_merge)"],
    [
      "cancelled_with_ship_operation_in_progress",
      "You cancelled it while it was shipping. Check the repository. (cancelled_with_ship_operation_in_progress)",
    ],
    [undefined, "The reason is unknown."],
  ] as const;
  for (const [reason, says] of cases) {
    const told = endedCard("cancelled", reason);
    assert.deepEqual([told?.state, told?.says], ["cancelled", `Cancelled. ${says}`]);
  }
});

// Why: the board said that two tickets needed the owner, though their changes were delivered long since.
test("a failed attempt stands apart only while it is the ticket's last one and the ticket is still to do", () => {
  const board = sampleBoard({ approvals: [] });
  const [row] = board.items;
  assert.ok(row);
  const attempt = (id: string, startedAt: string, status: "failed" | "delivered" | "running") => ({
    ...row,
    startedAt,
    status: { ...row.status, itemId: id as typeof row.status.itemId, status },
  });
  const first = attempt("item-9", EARLIER, "failed");
  const ids = (items: typeof board.items, toDo?: Parameters<typeof viewOf>[3]) => {
    const view = viewOf({ ...board, items }, NOW, true, toDo);
    assert.equal(view.look.length, 0, "a failed attempt never counts as waiting for the owner");
    return [view.failed, view.ended].map((cards) => cards.map(({ itemId }) => itemId));
  };
  assert.deepEqual(ids([first]), [["item-9"], []]);
  assert.deepEqual(ids([attempt("item-10", row.startedAt, "delivered"), first])[0], []);
  assert.deepEqual(ids([first, attempt("item-10", row.startedAt, "running")]), [[], ["item-9"]]);
  for (const status of ["running", "delivered"] as const)
    assert.deepEqual(ids([attempt("item-10", row.startedAt, "failed"), attempt("item-9", EARLIER, status)])[0], [
      "item-10",
    ]);

  // The tracker no longer has it to do. That counts only when the answer is complete, as it is now, and from after the end.
  const end = new Date(NOW - 5 * 60_000).toISOString();
  const ended = { ...first, status: { ...first.status, lastTransitionAt: end } };
  const sample = sampleQueue({ at: new Date(NOW - 60_000).toISOString() });
  const { answer } = sample;
  assert.ok(answer);
  const state = { queue: sample, readAt: NOW, failed: false };
  const now = { projectId: "proj-1", fresh: true, now: NOW };
  const before = new Date(NOW - 6 * 60_000).toISOString();
  const partial = { ...sample, answer: { ...answer, list: { ...answer.list, complete: false } } };
  const place = (queue: Parameters<typeof ticketsToDo>[0]) =>
    ids([ended], ticketsToDo(queue, now))[0]?.length === 0 ? "ended" : "failed today";
  assert.equal(place(state), "ended");
  assert.equal(place({ ...state, queue: partial }), "failed today");
  assert.equal(place({ ...state, failed: true }), "failed today");
  assert.equal(place({ ...state, readAt: NOW - 60_000 }), "failed today");
  assert.equal(place({ ...state, queue: sampleQueue({ at: before }) }), "failed today");
});

test("only today's failures stand apart from what has ended, until local midnight", () => {
  const board = sampleBoard({ approvals: [] });
  const [row, start] = board.items;
  assert.ok(row && start);
  const at = new Date(2030, 0, 1, 23, 59, 59);
  const status = { ...row.status, status: "failed" as const, lastTransitionAt: at.toISOString() };
  // A start can fail before the first transition is recorded.
  const { lastTransitionAt, ...intake } = start.status;
  const failedStart = { ...start, startedAt: at.toISOString(), status: { ...intake, status: "failed" as const } };
  const failed = { ...board, items: [{ ...row, status }, failedStart] };
  const today = viewOf(failed, at.getTime());
  assert.deepEqual(
    today.failed.map((card) => card.itemId),
    [status.itemId, intake.itemId],
  );
  assert.equal(today.ended.length, 0);
  const tomorrow = viewOf(failed, at.getTime() + 1000);
  assert.equal(tomorrow.failed.length, 0);
  assert.deepEqual(
    tomorrow.ended.map((card) => card.at),
    [at.toISOString(), at.toISOString()],
  );
});

test("a failed card says why, or that the reason is unknown", () => {
  assert.equal(endedCard("failed", "ci_failed")?.says, "Failed. CI failed. Nothing was merged. (ci_failed)");
  assert.equal(endedCard("failed")?.says, "Failed. The reason is unknown.");
});

// Why: an old list or an incomplete inbox cannot rule out a request, even on an otherwise ordinary run.
test("only a fresh, complete answer says that nobody is needed", () => {
  const board = sampleBoard({ approvals: [] });
  assert.match(itemOf(board, "item-1", NOW).card?.next ?? "", /Nobody has to do anything now/);
  assert.equal(itemOf(board, "item-1", NOW, false).card?.next, undefined);
  // Whether an agent asks something is a part of that.
  const { questions: _, ...unasked } = board;
  assert.doesNotMatch(itemOf(unasked, "item-1", NOW).card?.next ?? "", /Nobody/);
  const partial = { ...board, allApprovals: false };
  assert.doesNotMatch(itemOf(partial, "item-1", NOW).card?.next ?? "", /Nobody/);
  assert.equal(itemOf(partial, "item-2", NOW).card?.state, "unknown");
  for (const answer of [partial, sampleBoard({ approvals: null })]) {
    const ship = viewOf(answer, NOW).unknown.find(({ itemId }) => itemId === "item-2");
    assert.equal(ship?.note, "The change may wait for your approval. The inbox can't be read in full.");
  }
  const pending = itemOf(sampleBoard({ allApprovals: false }), "item-2", NOW);
  assert.equal(pending.card?.says, "The change is ready and waits for an approval.");
  assert.equal(pending.card?.cancel, undefined);
});

// Why: the merge can be visible before the last wait is cleared. Neither rerunning nor cancelling can undo it.
test("a merged change takes precedence over an old failed check", () => {
  const board = sampleBoard();
  const [row] = board.items;
  assert.ok(row);
  const progress = {
    ...row.progress,
    waitsFor: { kind: "checks", reason: "ci_failed:build" },
    pullRequest: { variant: "known" as const, repository: "owner/repo", number: 1, mergeRevision: "revision" },
  };
  const item = itemOf({ ...board, items: [{ ...row, progress }] }, row.status.itemId, NOW);
  assert.equal(item.card?.says, "The change is merged.");
  assert.equal(item.card?.cancel, undefined);
});

// Why: an agent that waits for an answer stops all work on its ticket, so it must not stand among what goes on by itself.
test("a question of an agent needs the owner until its item has ended", () => {
  const question = {
    itemId: "item-1",
    id: "question-1",
    pipelineId: "pipeline-1",
    runId: "run-1",
    revision: "1",
    sequence: 1,
    openedAt: "2030-01-01T09:00:00.000Z",
    text: "Which table?",
    options: [],
    waitUntil: "2030-01-01T11:00:00.000Z",
  };
  const board = sampleBoard({ questions: [question, { ...question, itemId: "item-4" }] });
  assert.deepEqual(
    viewOf(board, NOW).look.map(({ itemId, state }) => [itemId, state]),
    [["item-1", "needs_you"]],
  );
  assert.equal(itemOf(board, "item-1", NOW).question, question);
  // Paused work can still go on.
  const [row, ...others] = board.items;
  assert.ok(row);
  const paused = { ...row, status: { ...row.status, status: "paused" as const } };
  assert.equal(itemOf({ ...board, items: [paused, ...others] }, "item-1", NOW).card?.resume?.kind, "resume");
});

// Why: an open ticket can be one that only waits, so it must not hide the start of another.
test("a failed ticket can start again while another one is open", () => {
  const board = sampleBoard({ approvals: [] });
  const [row, other] = board.items;
  assert.ok(row && other);
  const failed = { ...row, status: { ...row.status, status: "failed" as const } };
  const start = (items: typeof board.items) => itemOf({ ...board, items }, "item-1", NOW).card?.start;
  assert.deepEqual(start([failed]), { kind: "start", ticket: "EX-1" });
  assert.deepEqual(start([failed, other]), { kind: "start", ticket: "EX-1" });
});
