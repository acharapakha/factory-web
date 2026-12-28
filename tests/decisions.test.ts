import assert from "node:assert/strict";
import { test } from "node:test";
import { type Decisions, decisionsOf } from "../src/page/decisions.ts";
import type { Board, OpenQuestion, OpenStep } from "../src/reads.ts";
import { BASE_NOW, DIGEST_A, DIGEST_B, itemRow, openApproval, sampleBoard } from "./examples.ts";

const ago = (minutes: number) => new Date(BASE_NOW - minutes * 60_000).toISOString();
const question = (id: string, extra: Partial<OpenQuestion> = {}): OpenQuestion => ({
  itemId: "item-1",
  id,
  pipelineId: "pipeline-1",
  runId: "run-item-1",
  revision: `rev-${id}`,
  sequence: 1,
  openedAt: ago(10),
  text: "Which table?",
  options: [],
  waitUntil: ago(-60),
  ...extra,
});
const step = (stepId: string, extra: Partial<OpenStep> = {}): OpenStep => ({
  stepId,
  goal: "Add the key",
  createdAt: ago(40),
  waitingCount: 1,
  ...extra,
});
const atWork = itemRow("item-1", "EX-1", "Keep export fast", "running", { stageId: "implement", phase: "in_turn" });
const stuck = itemRow("item-5", "EX-5", "Move the files", "parked_runtime");
/** A board on which every read is complete and nothing waits. */
const quiet = (extra: Partial<Board> = {}): Board => ({
  ...sampleBoard({ approvals: [] }),
  items: [atWork],
  ...extra,
});
const read = (board: Board, order?: "critical" | "oldest", fresh = true) => decisionsOf(board, BASE_NOW, fresh, order);
const names = ({ rows }: Decisions) =>
  rows.map((row) =>
    row.kind === "approval"
      ? row.record.approvalId
      : row.kind === "question"
        ? row.record.id
        : row.kind === "step"
          ? row.record.stepId
          : row.record.itemId,
  );
const complete = ({ counts, total }: Decisions) => [
  counts.approval.complete,
  counts.question.complete,
  counts.step.complete,
  counts.attention.complete,
  total.complete,
];

// Why: a request that may be critical must not stand behind one that has only waited longer.
test("what may be critical comes first, unless the oldest is asked for", () => {
  const board = quiet({
    approvals: [
      openApproval({ approvalId: "ordinary", createdAt: ago(90), critical: { state: "not_critical" } }),
      openApproval({ approvalId: "unknown", createdAt: ago(20), critical: { state: "unknown" } }),
      openApproval({ approvalId: "critical", createdAt: ago(30) }),
    ],
    steps: [step("step-1", { createdAt: ago(100) })],
  });
  assert.deepEqual(names(read(board)), ["critical", "unknown", "step-1", "ordinary"]);
  assert.deepEqual(names(read(board, "oldest")), ["step-1", "ordinary", "critical", "unknown"]);
  const unknown = read(board).rows[1];
  assert.equal(unknown?.kind === "approval" && unknown.record.critical.state, "unknown");
  assert.equal(unknown?.ageMs, 20 * 60_000);
});

test("equal times give the same rows however the records arrive, and questions keep their order", () => {
  const openedAt = ago(40);
  const approvals = [openApproval({ approvalId: "b", createdAt: openedAt }), openApproval({ approvalId: "a" })];
  const questions = [question("a", { sequence: 2, openedAt }), question("z", { sequence: 1, openedAt })];
  const steps = [step("step-2"), step("step-1")];
  const one = read(quiet({ approvals, questions, steps }), "oldest");
  const other = read(
    quiet({ approvals: approvals.toReversed(), questions: questions.toReversed(), steps: steps.toReversed() }),
    "oldest",
  );
  assert.deepEqual(one.rows, other.rows);
  assert.deepEqual(names(one), ["b", "z", "a", "step-1", "step-2", "a"]);
});

test("each request and question of one item is one row, once", () => {
  const approvals = [
    openApproval({ approvalId: "one", itemId: "item-5" }),
    openApproval({ approvalId: "one", itemId: "item-5", scopeDigest: DIGEST_B }),
  ];
  const questions = [
    question("q-1", { itemId: "item-5" }),
    question("q-2", { itemId: "item-5", sequence: 2 }),
    question("late", { itemId: "item-4" }),
  ];
  const ended = itemRow("item-4", "EX-4", "Fix welcome mail", "closed");
  const found = read(
    quiet({
      items: [stuck, ended],
      approvals: [...approvals, openApproval({ approvalId: "one", itemId: "item-5", scopeDigest: DIGEST_A })],
      questions: [...questions, question("q-1", { itemId: "item-5", text: "Which one?" })],
      steps: [step("step-1"), step("step-1", { waitingCount: 3 })],
    }),
  );
  assert.deepEqual(names(found).toSorted(), ["one", "one", "q-1", "q-2", "step-1"]);
  assert.equal(new Set(found.rows.map(({ id }) => id)).size, 5);
  assert.deepEqual(
    Object.values(found.counts).map(({ known }) => known),
    [2, 2, 1, 0],
  );
  assert.equal(found.total.known, 5);
});

test("an ID doesn't change with words, places or ticket keys", () => {
  const before = quiet({ items: [stuck], questions: [question("q-1")], steps: [step("step-1")] });
  const after = quiet({
    items: [atWork, itemRow("item-5", "EX-50", "Another name", "parked_runtime")],
    questions: [question("q-1", { text: "Which one?", sequence: 7 })],
    steps: [step("step-1", { goal: "Other words", waitingCount: 4 })],
  });
  assert.deepEqual(
    read(after).rows.map(({ id }) => id),
    read(before).rows.map(({ id }) => id),
  );
});

test("work without a ticket or off the board is kept, and a failed attempt alone is no decision", () => {
  const failed = itemRow("item-6", "EX-6", "Send the mail", "failed");
  const found = read(
    quiet({
      items: [stuck, failed],
      approvals: [openApproval({ itemId: "item-far" })],
      steps: [step("step-1", { waitingCount: 0 })],
    }),
  );
  assert.deepEqual(
    found.rows.map(({ kind, itemId, ticket }) => [kind, itemId, ticket]),
    [
      ["approval", "item-far", undefined],
      ["step", undefined, undefined],
      ["attention", "item-5", "EX-5"],
    ],
  );
  const attention = found.rows[2];
  assert.ok(attention?.kind === "attention");
  assert.ok(attention.record.at);
  assert.equal(attention.since, undefined);
  assert.equal(attention.ageMs, undefined);
});

test("a stopped run and a research brief without a direction need the owner", () => {
  const found = read(
    quiet({
      items: [
        itemRow("item-7", "EX-7", "Look into it", "running", { stageId: "brief", phase: "completed" }),
        itemRow("item-8", "EX-8", "Stopped", "running", { stageId: "implement", phase: "stopped" }),
      ],
    }),
  );
  assert.deepEqual(names(found), ["item-7", "item-8"]);
});

test("only a complete and present answer can say that nothing waits", () => {
  const none = read(quiet());
  assert.deepEqual(none.rows, []);
  assert.deepEqual(none.total, { known: 0, complete: true });
  assert.deepEqual(complete(none), [true, true, true, true, true]);
  assert.equal(none.fresh, true);

  const old = read(quiet({ steps: [step("step-1")] }), "critical", false);
  assert.deepEqual(complete(old), [false, false, false, false, false]);
  assert.deepEqual(old.counts.step, { known: 1, complete: false });
  assert.equal(old.fresh, false);
});

test("rows that are known stay when there may be more", () => {
  const { questions: _, steps: __, ...board } = quiet({ allApprovals: false, approvals: [openApproval()] });
  const found = read({ ...board, partialQuestions: [question("q-1")], partialSteps: [step("step-1")] });
  assert.equal(found.total.known, 3);
  assert.deepEqual(complete(found), [false, false, false, true, false]);
});

test("a list that can't be read is not an empty one", () => {
  const { questions: _, steps: __, ...board } = quiet({ approvals: null, allApprovals: false });
  const found = read(board);
  assert.deepEqual(found.total, { known: 0, complete: false });
  assert.deepEqual(complete(found), [false, false, false, true, false]);
});

test("work that isn't on the board can hide questions and other attention", () => {
  const open = (...activeItemIds: string[]) =>
    ({ mode: "auto", maxOpen: 3, draining: false, activeItemIds }) as unknown as NonNullable<Board["admission"]>;
  const admission = open("item-1");
  const elsewhere = open("item-1", "item-far");
  const hidden = [true, false, true, false, false];
  const all = [true, true, true, true, true];
  assert.deepEqual(complete(read(quiet({ older: true }))), hidden);
  assert.deepEqual(complete(read(quiet({ older: true, admission }))), all);
  assert.deepEqual(complete(read(quiet({ admission: elsewhere }))), hidden);
  assert.deepEqual(complete(read(quiet({ older: true, admission: elsewhere }))), hidden);
});

test("an item whose state is unknown can hide questions and other attention", () => {
  const unsaid = itemRow("item-3", "EX-3", undefined, "unknown");
  assert.deepEqual(complete(read(quiet({ items: [unsaid] }))), [true, false, true, false, false]);
});

test("an old board doesn't go on ageing, and a time that can't be right gives no age", () => {
  const board = quiet({
    asOf: ago(5),
    steps: [step("old"), step("broken", { createdAt: "soon" }), step("ahead", { createdAt: ago(-10) })],
  });
  const found = read(board, "critical", false);
  assert.deepEqual(names(found), ["old", "ahead", "broken"]);
  assert.deepEqual(
    found.rows.map(({ ageMs }) => ageMs),
    [35 * 60_000, undefined, undefined],
  );
  assert.equal(found.rows[2]?.since, undefined);
});

// Why: the owner has to know that answering will still leave the work stopped.
test("every question and request carries the underlying warning without an extra decision", () => {
  const paused = itemRow("item-1", "TICKET-12", "Move the files", "paused");
  const approval = openApproval({ itemId: "item-1" });
  for (const items of [[paused], [atWork]]) {
    const { rows } = read(quiet({ items, approvals: [approval], questions: [question("one"), question("two")] }));
    assert.equal(rows.length, 3);
    for (const row of rows) {
      if (items[0] === paused) assert.match(row.warning ?? "", /paused/);
      else assert.equal(row.warning, undefined);
    }
  }
});
