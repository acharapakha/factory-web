import assert from "node:assert/strict";
import { test } from "node:test";
import { summary } from "../src/page/next/overview/summary.ts";
import { destinations } from "../src/page/next/shell/tickets.ts";
import { pagePath } from "../src/server.ts";
import { BASE_NOW, itemRow, openApproval, sampleBoard, sampleQueue } from "./examples.ts";

// Why: the build filename must not become a second public address.
test("only the root with an explicit preview selector changes page", () => {
  for (const path of ["/", "/?project=next", "/?ui=other", "/?project=a%26ui=next"]) assert.equal(pagePath(path), "/");
  for (const path of ["/?ui=next", "/?project=one&ui=next", "/?ui=next&project=one"])
    assert.equal(pagePath(path), "/next.html");
  assert.equal(pagePath("/next.html"), "");
  assert.equal(pagePath("/data/board?ui=next"), "/data/board?ui=next");
});

const board = { ...sampleBoard(), items: sampleBoard().items.filter((row) => row.status.status !== "unknown") };

const question = {
  itemId: "work",
  id: "first",
  pipelineId: "pipeline",
  runId: "run",
  revision: "1",
  sequence: 1,
  text: "Which date?",
  options: [],
  openedAt: board.asOf,
  waitUntil: board.asOf,
};

// Why: one ticket can wait for several different decisions.
test("the preview preserves separate requests, risk and quoted questions on the same item", () => {
  const questions = ["Which file?", "Which date?"].map((text, i) => ({
    ...question,
    id: `question-${i}`,
    itemId: "item-2",
    text,
    options: [],
    waitUntil: board.asOf,
  }));
  const approvals = [
    openApproval({
      approvalId: "ordinary",
      title: "Publish this version",
      critical: { state: "not_critical" },
      createdAt: "2029-01-01T10:00:00Z",
    }),
    openApproval({
      approvalId: "unknown",
      title: "Apply this migration",
      critical: { state: "unknown" },
      createdAt: board.asOf,
    }),
    openApproval(),
  ];
  const data = summary(
    {
      ...board,
      questions,
      approvals,
      steps: [{ stepId: "step", goal: "Inspect the release", createdAt: board.asOf, waitingCount: 1 }],
    },
    BASE_NOW,
    true,
  );
  assert.equal(data.total, "6");
  assert.deepEqual(
    data.needs.map((n) => n.kind),
    ["Critical approval", "Approval (risk unknown)", "Approval", "Question", "Question", "Manual step"],
  );
  assert.deepEqual(
    data.needs.slice(0, 3).map((n) => n.request),
    [3, 2, 1],
  );
  assert.match(data.needs[0]?.reason ?? "", /A revert does not bring the data back/);
  assert.match(data.needs[1]?.reason ?? "", /unknown/);
  assert.match(data.needs[1]?.reason ?? "", /Apply this migration/);
  assert.match(data.needs[2]?.reason ?? "", /Publish this version/);
  assert.match(data.needs[2]?.reason ?? "", /If no program approves/);
  assert.match(data.needs[4]?.reason ?? "", /“Which date\?”/);
  assert.equal(data.needs[5]?.item, undefined);
  assert.deepEqual(
    data.work.map((c) => c.itemId),
    ["item-1"],
  );
  assert.equal(data.work[0]?.path?.parts[0]?.state, "now");
});

// Why: missing reads must never promise the owner there is nothing to do.
test("only complete, fresh answers can clear the inbox", () => {
  const empty = { ...board, items: [], approvals: [] };
  const { questions, steps, ...missing } = empty;
  assert.equal(summary(empty, BASE_NOW, true).total, "0");
  for (const partial of [
    missing,
    { ...empty, allApprovals: false },
    { ...empty, approvals: null },
    { ...empty, older: true },
    { ...empty, items: [itemRow("lost", "example", undefined, "unknown")] },
  ]) {
    assert.equal(summary(partial, BASE_NOW, true).total, "?");
  }
  assert.equal(summary(empty, BASE_NOW, false).total, "?");
  assert.equal(summary({ ...board, older: true }, BASE_NOW, true).total, "1+");
});

const covered = { ...board, admission: { mode: "manual" as const, activeItemIds: [], maxOpen: 4, draining: false } };

// Why: an assignment can be omitted and a delivery can lack a recorded time.
test("agent counts use running assignments, deliveries use known dates, gaps stay visible", () => {
  const active = itemRow("work", "work", "Work", "running", { phase: "in_turn", stageId: "implement" });
  const tasks = active.status.tasks;
  assert.ok(tasks.variant === "known" && tasks.items[0]?.run);
  tasks.items.push({
    ...tasks.items[0],
    run: { ...tasks.items[0].run, runId: "second" as NonNullable<(typeof tasks.items)[0]["run"]>["runId"] },
  });
  const delivered = itemRow("done", "done", "Delivered", "closed");
  const yesterday = itemRow("past", "past", "Delivered earlier", "delivered", { minutesAgo: 1441 });
  const data = summary({ ...covered, items: [active, delivered, yesterday] }, BASE_NOW, true);
  assert.equal(data.agents, "2");
  assert.equal(summary({ ...board, items: [active] }, BASE_NOW, true).agents, "2+", "no complete list of open tickets");
  assert.deepEqual(
    data.today.map((c) => c.itemId),
    ["done"],
  );
  tasks.omitted = 1;
  delete delivered.status.lastTransitionAt;
  const partial = summary({ ...covered, items: [active, delivered] }, BASE_NOW, true);
  assert.equal(partial.agents, "2+");
  assert.equal(partial.deliveries, "?");
  assert.equal(summary({ ...covered, items: [active] }, BASE_NOW, false).work[0]?.path?.fresh, false);
});

// Why: a run occupies a place even while its workspace is being prepared.
test("preparing counts as work and unrecognised states leave a gap", () => {
  const item = itemRow("work", "TICKET-12", "Work", "running", { phase: "in_turn", stageId: "implement" });
  const tasks = item.status.tasks;
  assert.ok(tasks.variant === "known" && tasks.items[0]?.run);
  const task = tasks.items[0];
  const agents = () => summary({ ...covered, items: [item], approvals: [] }, BASE_NOW, true).agents;
  for (const phase of [
    "failed",
    "awaiting_approval",
    "awaiting_input",
    "stopping",
    "stopped",
    "cancelled",
    "superseded",
    "completed",
  ]) {
    tasks.items[0].run.phase = phase;
    assert.equal(agents(), "0", phase);
  }
  for (const phase of ["requested", "admitting", "provisioning", "in_turn", "idle", "attached", "recovering"]) {
    tasks.items[0].run.phase = phase;
    assert.equal(agents(), "1", phase);
    const data = summary({ ...covered, items: [item], approvals: [] }, BASE_NOW, true);
    assert.equal(data.preparing.has("work"), ["requested", "admitting", "provisioning"].includes(phase));
  }
  for (const phase of ["suspended", "unknown", "new_phase"]) {
    tasks.items[0].run.phase = phase;
    assert.equal(agents(), "?", phase);
  }
  delete task.run;
  assert.equal(agents(), "?");
});

// Why: a newer factory can name states that this page doesn't know, and they may hide an agent or a decision.
test("a state without a meaning here leaves the counts open, also beside a question", () => {
  const strange = itemRow("work", "TICKET-12", "Work", "new_state");
  const data = summary({ ...covered, items: [strange], approvals: [], questions: [question] }, BASE_NOW, true);
  assert.deepEqual([data.agents, data.total, data.active, data.needs.length], ["?", "1+", "?", 1]);
  const item = itemRow("work", "TICKET-12", "Work", "running", { phase: "in_turn", stageId: "implement" });
  const tasks = item.status.tasks;
  assert.ok(tasks.variant === "known" && tasks.items[0]);
  tasks.items[0].state = "new_state";
  assert.equal(summary({ ...covered, items: [item], approvals: [] }, BASE_NOW, true).agents, "?");
});

// Why: a lingering question must not turn a finished attempt into work for the owner.
test("ended items have no questions and only today's failed attempts have their own section", () => {
  for (const state of ["stopping", "delivered", "closed", "failed", "cancelled"]) {
    const row = itemRow("work", "TICKET-12", "Work", state);
    const data = summary({ ...board, items: [row], approvals: [], questions: [question] }, BASE_NOW, true);
    assert.equal(data.total, "0", state);
    assert.equal(data.needs.length, 0);
    assert.equal(data.failed.length, state === "failed" ? 1 : 0);
    // One that is being cancelled still stands among the work.
    assert.equal(data.active, state === "stopping" ? "1" : "0", state);
  }
  const old = itemRow("work", "TICKET-12", "Work", "failed", { minutesAgo: 1441 });
  assert.deepEqual(summary({ ...board, items: [old] }, BASE_NOW, true).failed, []);
});

// Why: the writer's question can take precedence over a pause or an expired wait in the shared sentence.
test("a question carries a stop or stuck warning, including alongside an approval", () => {
  const row = itemRow("work", "TICKET-12", "Work", "running", { stageId: "implement", phase: "in_turn" });
  const data = { ...board, items: [row], approvals: [], questions: [question] };
  assert.deepEqual(
    summary(data, BASE_NOW, true).needs.map((n) => n.kind),
    ["Question"],
  );
  const waiting = itemRow("work", "TICKET-12", "Work", "running", { stageId: "implement", phase: "awaiting_input" });
  assert.deepEqual(
    summary({ ...data, items: [waiting] }, BASE_NOW, true).needs.map((n) => n.kind),
    ["Question"],
  );
  const paused = itemRow("work", "TICKET-12", "Work", "paused");
  assert.deepEqual(
    summary({ ...data, items: [paused] }, BASE_NOW, true).needs.map((n) => n.kind),
    ["Question"],
  );
  assert.deepEqual(
    summary({ ...data, items: [paused], approvals: [openApproval({ itemId: "work" })] }, BASE_NOW, true).needs.map(
      (n) => n.kind,
    ),
    ["Critical approval", "Question"],
  );
  row.progress.waitsFor = { kind: "checks" };
  row.reason.ciWaitUntil = board.asOf;
  for (const approvals of [[], [openApproval({ itemId: "work" })]]) {
    const { needs } = summary({ ...data, approvals }, BASE_NOW, true);
    assert.equal(needs.length, approvals.length + 1);
    for (const need of needs) assert.match(need.reason, /time to wait/);
    assert.equal(needs.at(-1)?.kind, "Question");
  }
});

// Why: one missing conversation or another page of steps must not erase known decisions or reset their identity.
test("partial lists retain ages and stable keys while the count stays open", () => {
  const { questions, steps, ...rest } = board;
  const step = { stepId: "manual", goal: "Check the result", createdAt: "2030-01-01T09:30:00Z", waitingCount: 1 };
  const item = itemRow("work", "TICKET-12", "Work", "running", { stageId: "implement", phase: "in_turn" });
  const data = { ...rest, items: [item], approvals: [], partialQuestions: [question], partialSteps: [step] };
  const result = summary(data, BASE_NOW, true);
  assert.equal(result.total, "2+");
  assert.match(result.incomplete, /questions, manual steps/);
  assert.deepEqual(
    result.needs.map((n) => [n.kind, n.at]),
    [
      ["Manual step", step.createdAt],
      ["Question", question.openedAt],
    ],
  );
  const changed = summary({ ...data, partialQuestions: [{ ...question, id: "other" }, question] }, BASE_NOW, true);
  assert.equal(changed.needs[1]?.id, result.needs[1]?.id);
});

// Why: shipping can be waiting for approval even when the item itself reports no obstacle.
test("an incomplete inbox leaves work and delivery counts open for a shipping item", () => {
  const ship = itemRow("ship", "TICKET-12", "Shipping", "running", { stageId: "ship" });
  for (const inbox of [{ approvals: null }, { approvals: [], allApprovals: false }]) {
    const alone = summary({ ...board, ...inbox, items: [ship] }, BASE_NOW, true);
    assert.deepEqual([alone.unknown.length, alone.active, alone.deliveries], [1, "?", "?"]);
    const beside = summary({ ...board, ...inbox }, BASE_NOW, true);
    assert.deepEqual([beside.active, beside.deliveries], ["1+", "1+"]);
  }
});

// Why: searching must not mix in a different project's queue or invent a ticket page for an unstarted row.
test("commands distinguish attempts and keep queue results in this project", () => {
  const queue = sampleQueue();
  const item = (id: string) => itemRow(id, "TICKET-12", "<b>title</b>", "closed");
  const board = { ...sampleBoard(), items: [item("first"), item("last")] };
  const links = destinations(board, queue);
  assert.equal(links[0]?.hash, "#ticket/first/0");
  assert.notEqual(links[0]?.label, links[1]?.label);
  assert.match(links[2]?.hash ?? "", /^#board\?list=1&q=/);
  assert.equal(destinations({ ...board, projectId: "other" }, queue).length, 2);
});
