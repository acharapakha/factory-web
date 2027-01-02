import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { statusSentence } from "@acharapakha/factory-client/words";
import { filterRows } from "../src/page/filters.ts";
import { lanesOf } from "../src/page/lanes.ts";
import { together } from "../src/page/next/all/boards.ts";
import {
  caughtUp,
  countText,
  decisionKey,
  firstNeeds,
  nextNeed,
  overviewGroups,
  summary,
} from "../src/page/next/overview/summary.ts";
import { entries } from "../src/page/next/shell/entries.ts";
import { destinations } from "../src/page/next/shell/tickets.ts";
import { itemOf } from "../src/page/view.ts";
import { pagePath } from "../src/server.ts";
import { BASE_NOW, itemRow, openApproval, sampleBoard, sampleQueue } from "./examples.ts";

// Why: a kept link of any age has to open the board, whatever other parameters it carries.
test("every page address opens the board", () => {
  for (const path of ["/", "/?", "/?project=one", "/?extra=1&project=one", "/?project=a%26b"])
    assert.equal(pagePath(path), "/");
  assert.equal(pagePath("/data/board"), "/data/board");
});

const board = {
  ...sampleBoard(),
  items: sampleBoard()
    .items.filter((row) => row.status.status !== "unknown")
    .map((row) =>
      row.status.status === "running" && row.status.tasks.variant === "unknown"
        ? { ...row, status: { ...row.status, tasks: { variant: "known" as const, items: [], omitted: 0 } } }
        : row,
    ),
};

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

// Why: the rail marks the open page once, and a full ticket is none of its pages.
test("the rail's entries stand in order and mark only the open page", () => {
  const pages = ["overview", "inbox", "board", "agents", "analytics"] as const;
  for (const page of pages) {
    const rail = entries(page, false, "");
    assert.deepEqual(
      rail.map((e) => e.label),
      ["Overview", "Inbox", "Board", "Agents", "Analytics"],
    );
    assert.deepEqual(
      rail.filter((e) => e.marked).map((e) => e.page),
      [page],
    );
    assert.deepEqual(
      entries(page, true, "").filter((e) => e.marked),
      [],
    );
  }
  assert.deepEqual(
    entries("overview", false, "?all=1").map((e) => e.href),
    ["#overview?all=1", "#inbox?all=1", "#board", "#agents?all=1", "#analytics?range=7&interval=day"],
  );
});

// Why: one ticket can wait for several different decisions.
test("the overview preserves separate requests, risk and quoted questions on the same item", () => {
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
      critical: { state: "not_critical" },
      createdAt: "2029-01-01T10:00:00Z",
    }),
    openApproval({
      approvalId: "unknown",
      title: "Publish this version",
      decidable: false,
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
  assert.deepEqual(
    data.needs.map((n) => n.reason),
    [
      "Yours to decide: whether this change is approved. Owner only. A revert does not bring the data back. In db/2.sql.",
      "Yours to decide: whether this change is approved. Whether this change is critical is unknown. The board can’t take this decision. Check the terminal.",
      "Yours to decide: whether this change is approved.",
      "Answer the agent’s question in the terminal.",
      "Answer the agent’s question in the terminal.",
      "Do this step and report the result in the terminal.",
    ],
  );
  assert.equal(data.needs[4]?.title, "“Which date?”");
  assert.equal(data.needs[5]?.item, undefined);
  assert.deepEqual(
    data.work.map((c) => c.itemId),
    ["item-1"],
  );
  assert.equal(data.work[0]?.path?.parts[0]?.state, "now");
});

// Why: a row has room for one file, and must not hide that the rule found more.
test("a critical row names the first file and counts the others once", () => {
  const reasonOf = (...found: [subjects: string[], subjectCount: number][]) => {
    const hits = found.map(([subjects, subjectCount]) => ({
      rule: "stored_data",
      reason: "A revert does not bring the data back.",
      subjects,
      subjectCount,
    }));
    const approvals = [openApproval({ critical: { state: "critical", hits } })];
    return summary({ ...board, approvals }, BASE_NOW, true).needs[0]?.reason ?? "";
  };
  const three: [string[], number] = [["db/2.sql", "db/3.sql", "db/4.sql"], 3];
  assert.match(reasonOf(three), /In db\/2\.sql and 2 more\./);
  assert.match(reasonOf(three, [["db/2.sql"], 1]), /and 2 more\./);
  assert.match(reasonOf([["db/2.sql"], 60]), /and 59 more\./);
  assert.doesNotMatch(reasonOf([[], 0]), / In |more/);
});

test("a stopped run leaves the ticket Stopped unless another run needs the owner", () => {
  const paused = itemRow("work", "work", "Work", "paused");
  paused.status.tasks = { variant: "known", items: [], omitted: 0 };
  const stopped = itemRow("work", "work", "Work", "running", { stageId: "implement", phase: "stopped" });
  const waiting = itemRow("work", "work", "Work", "running", { stageId: "ship", phase: "stopping" });
  waiting.progress.waitsFor = { kind: "resume" };
  const both = { ...stopped, progress: waiting.progress };
  const slot = { ...stopped, progress: { ...stopped.progress, waitsFor: { kind: "run_slot" } } };
  for (const row of [paused, stopped, waiting, both, slot]) {
    const data = { ...covered, items: [row], approvals: [] };
    const { card } = itemOf(data, "work", BASE_NOW);
    assert.ok(card);
    assert.equal(card.presentation.word, "Stopped");
    assert.equal(card.agentWork?.state, "idle");
    assert.deepEqual(card.resume, {
      kind: "resume",
      itemId: "work",
      revision: "1",
      ...(row !== paused && { runId: "run-work" }),
    });
    const { rows } = lanesOf(data, { failed: false, refreshing: false }, BASE_NOW, true);
    assert.equal(rows[0]?.lane, "progress");
    assert.equal(filterRows(rows, { query: "", status: "paused" }).length, 1);
    const project = { id: data.projectId, name: "Example", href: "/" };
    const all = together([project], new Map([[project.id, { board: data }]]), BASE_NOW, false);
    const { questions, ...unread } = data;
    for (const partial of [unread, { ...data, approvals: null }]) {
      const result = together([project], new Map([[project.id, { board: partial }]]), BASE_NOW, false);
      assert.equal(result.known[0]?.data.held, "?");
      assert.deepEqual([result.known[0]?.data.active, result.active], ["?", "?"]);
    }
    const local = all.known[0]?.data;
    assert.ok(local?.work[0]);
    if (row === paused) assert.equal(local.held, "1");
    assert.equal(local.work[0]?.presentation.word, "Stopped");
    for (const scope of [local, all]) {
      assert.equal(scope.active, "1");
      assert.equal(scope.total, "0");
      assert.deepEqual(scope.needs, []);
    }
  }
  const { tasks } = stopped.status;
  assert.ok(tasks.variant === "known" && tasks.items[0]?.run);
  const first = tasks.items[0].run;
  const run = { ...first, runId: "second" as typeof first.runId };
  tasks.items.push({ ...tasks.items[0], run });
  for (const phase of ["awaiting_input", "awaiting_approval"]) {
    run.phase = phase;
    for (const row of [stopped, both, slot]) {
      const data = { ...board, items: [row], approvals: [] };
      const { card } = itemOf(data, "work", BASE_NOW);
      assert.equal(card?.state, "needs_you");
      assert.match(card.says, phase === "awaiting_input" ? /question/ : /permission/);
      assert.equal(summary(data, BASE_NOW, true).needs[0]?.card?.says, card.says);
    }
  }
});

// Why: an incomplete inbox can name some decisions or none.
test("the inbox gives a number only for a complete answer", () => {
  const partial = { ...board, older: true };
  assert.equal(countText(summary(board, BASE_NOW, true).total), "1");
  assert.equal(countText(summary(partial, BASE_NOW, true).total), "unknown");
  assert.equal(countText(summary(partial, BASE_NOW, false).total), "unknown");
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
  // An old answer keeps its number for the page, which says from when it is. `caughtUp` doesn't take it.
  assert.equal(summary(empty, BASE_NOW, false).total, "0");
  assert.equal(summary({ ...board, older: true }, BASE_NOW, true).total, "?");
});

const covered = { ...board, admission: { mode: "manual" as const, activeItemIds: [], maxOpen: 4, draining: false } };

for (const stageId of ["review", "ship"]) {
  test(`a fresh ${stageId} stage can be waiting for its first run`, () => {
    const item = itemRow("work", "TICKET-12", "Work", "running", { stageId });
    const data = { ...covered, items: [item], approvals: [] };
    const { card } = itemOf(data, "work", BASE_NOW);
    assert.ok(card);
    assert.notEqual(card.state, "unknown");
    assert.deepEqual(card.agentWork, { state: "idle", reason: card.says });
    assert.equal(itemOf(data, "work", BASE_NOW, false).card?.agentWork?.state, "unknown");
  });
}

test("a reviewer is working from the request until the factory takes over", () => {
  const item = itemRow("work", "TICKET-12", "Work", "running", { stageId: "review", phase: "requested" });
  const tasks = item.status.tasks;
  assert.ok(tasks.variant === "known" && tasks.items[0]?.run);
  const data = { ...covered, items: [item], approvals: [] };
  const card = () => itemOf(data, "work", BASE_NOW).card;
  assert.equal(card()?.state, "working");
  assert.equal(card()?.agentWork?.state, "working");
  assert.equal(summary(data, BASE_NOW, true).agents, "1");
  tasks.items[0].state = "running";
  tasks.items[0].run.phase = "finishing";
  // A client that doesn't know this phase says so. Then the board has its own words.
  for (const stageId of ["review", "ship"]) {
    item.status.stage = { stageId, traversalSeq: 1, state: "running" };
    const { now, next } = statusSentence(
      { work: item.status, reason: item.reason, progress: item.progress, openApprovals: 0, openQuestion: false },
      BASE_NOW,
    );
    assert.equal(card()?.says, next === "Unknown." ? "The factory is preparing the next step." : now);
  }
  assert.equal(card()?.agentWork?.state, "idle");
});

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
  assert.equal(summary({ ...board, items: [active] }, BASE_NOW, true).agents, "?", "no complete list of open tickets");
  assert.deepEqual(
    data.today.map((c) => c.itemId),
    ["done"],
  );
  tasks.omitted = 1;
  delete delivered.status.lastTransitionAt;
  const partial = summary({ ...covered, items: [active, delivered] }, BASE_NOW, true);
  assert.equal(partial.agents, "?");
  assert.equal(partial.deliveries, "0");
  assert.equal(partial.deliveriesComplete, false);
  // An old board is told as it was when it was read. Only `fresh` lets something be decided from it.
  const old = summary({ ...covered, items: [active] }, BASE_NOW + 600_000, false);
  assert.deepEqual([old.fresh, old.now, old.work[0]?.path?.fresh], [false, Date.parse(covered.asOf), true]);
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

// Why: only a question has a deadline, so a short list must neither hide it nor put it behind other decisions.
test("the overview shows up to five decisions, questions first, and counts the others", () => {
  const shown = (approvals: number) => {
    const { needs } = summary(
      {
        ...board,
        approvals: Array.from({ length: approvals }, (_, i) => openApproval({ approvalId: `approval-${i}` })),
        questions: [question],
        items: [],
      },
      BASE_NOW,
      true,
    );
    const { first, more } = firstNeeds(needs);
    return [first.map((n) => n.kind), more];
  };
  const critical = "Critical approval";
  assert.deepEqual(shown(3), [["Question", critical, critical, critical], 0]);
  assert.deepEqual(shown(4), [["Question", critical, critical, critical, critical], 0]);
  assert.deepEqual(shown(5), [["Question", critical, critical, critical, critical], 1]);
});

// Why: the row must not send the owner to the terminal when the ticket's page has the buttons.
test("a question names the terminal only when the board can't send the answer", () => {
  const reason = (operations: string[]) =>
    summary({ ...board, operations, approvals: [], questions: [question] }, BASE_NOW, true).needs[0]?.reason;
  assert.equal(reason(["AnswerAsk"]), "Answer the agent’s question.");
  assert.equal(reason([]), "Answer the agent’s question in the terminal.");
});

// Why: a newer factory can name states that this page doesn't know, and they may hide an agent or a decision.
test("a state without a meaning here leaves the counts open, also beside a question", () => {
  const strange = itemRow("work", "TICKET-12", "Work", "new_state");
  const data = summary({ ...covered, items: [strange], approvals: [], questions: [question] }, BASE_NOW, true);
  assert.deepEqual([data.agents, data.total, data.active, data.needs.length], ["?", "?", "?", 1]);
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
  const pausedNeeds = summary({ ...data, items: [paused] }, BASE_NOW, true).needs;
  assert.equal(pausedNeeds[0]?.reason, "The work is paused. Answer the agent’s question in the terminal.");
  assert.deepEqual(
    pausedNeeds.map((n) => n.kind),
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
    const { needs, rows } = summary({ ...data, approvals }, BASE_NOW, true);
    assert.equal(needs.length, approvals.length + 1);
    for (const row of rows) assert.match(row.warning ?? "", /time to wait/);
    for (const need of needs)
      assert.match(need.reason, /^.*time to wait.* (Yours to decide:|Answer the agent’s question)/);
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
  assert.equal(result.total, "?");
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
test("a shipping item leaves work unknown without changing the listed deliveries", () => {
  for (const inbox of [{ approvals: null }, { approvals: [], allApprovals: false }]) {
    for (const phase of ["", "in_turn", "finishing"]) {
      const ship = itemRow("ship", "TICKET-12", "Shipping", "running", { stageId: "ship", phase });
      const alone = summary({ ...board, ...inbox, items: [ship] }, BASE_NOW, true);
      assert.deepEqual([alone.unknown.length, alone.active, alone.deliveries], [1, "?", "0"]);
      assert.match(alone.unknown[0]?.note ?? "", /may wait for your approval/);
    }
    const beside = summary({ ...board, ...inbox }, BASE_NOW, true);
    assert.deepEqual([beside.active, beside.deliveries], ["?", "1"]);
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

const waits = (approvalId: string, itemId: string | undefined, hour: number) => {
  const { itemId: _, ...approval } = openApproval({
    approvalId,
    critical: { state: "not_critical" },
    createdAt: `2029-01-01T1${hour}:00:00Z`,
  });
  return itemId === undefined ? approval : { ...approval, itemId };
};
const inboxOf = (approvals: ReturnType<typeof waits>[], fresh = true) =>
  summary({ ...covered, items: [], approvals, questions: [], steps: [] }, BASE_NOW, fresh);
const keyOf = (data: ReturnType<typeof inboxOf>, item: string) => {
  const key = data.needs.find((n) => n.item === item)?.decides;
  assert.ok(key);
  return key;
};

// Why: the owner goes on down the inbox from the decided row, and no row above it gets lost.
test("the next decision follows the decided row and starts again after the last", () => {
  const data = inboxOf([waits("a", "one", 0), waits("b", "two", 1), waits("c", "three", 2)]);
  assert.equal(nextNeed(data, keyOf(data, "two"))?.item, "three");
  assert.equal(nextNeed(data, keyOf(data, "three"))?.item, "one");
  const taken = new Set([keyOf(data, "three"), keyOf(data, "one")]);
  assert.equal(nextNeed(data, keyOf(data, "one"), taken)?.item, "two", "an old board still has decided rows");
});

// Why: the next board no longer has the decided row, but its place in the list still counts.
test("the next decision keeps the place of a row that left the board", () => {
  const before = inboxOf([waits("a", "one", 0), waits("b", "two", 1), waits("c", "three", 2)]);
  const now = inboxOf([waits("a", "one", 0), waits("c", "three", 2), waits("d", "new", 3)]);
  const decided = keyOf(before, "two");
  assert.equal(nextNeed(now, decided, undefined, before.needs)?.item, "three");
  assert.equal(nextNeed(inboxOf([waits("d", "new", 3)]), decided, undefined, before.needs)?.item, "new");
});

// Why: a row without a ticket can't be opened, and it still waits for the owner.
test("rows without a ticket are skipped and still count as waiting", () => {
  const data = inboxOf([waits("a", "one", 0), waits("b", undefined, 1), waits("c", "three", 2)]);
  assert.equal(nextNeed(data, keyOf(data, "one"))?.item, "three");
  const rest = inboxOf([waits("b", undefined, 1)]);
  assert.equal(nextNeed(rest, "decided"), undefined);
  assert.equal(caughtUp(rest, new Set()), false);
});

// Why: "All caught up" says that nobody is needed, so only a whole and fresh answer may say it.
test("there is no next decision when none is left or the answer is old", () => {
  const last = inboxOf([waits("a", "one", 0)]);
  const decided = keyOf(last, "one");
  assert.equal(nextNeed(last, decided), undefined);
  assert.equal(caughtUp(last, new Set([decided])), true);
  const old = inboxOf([waits("a", "one", 0), waits("b", "two", 1)], false);
  assert.equal(nextNeed(old, keyOf(old, "one")), undefined);
  assert.equal(caughtUp(inboxOf([], false), new Set()), false);
  const partial = summary({ ...covered, items: [], approvals: [], allApprovals: false }, BASE_NOW, true);
  assert.equal(caughtUp(partial, new Set()), false);
});

// Why: a hidden task can still wait for the owner even when every other Inbox read is complete.
test("unknown and truncated task lists prevent a caught-up Inbox", () => {
  const unknown = itemRow("work", "TICKET-12", "Work", "running", { stageId: "implement" });
  const known = itemRow("work", "TICKET-12", "Work", "running", { stageId: "implement", phase: "in_turn" });
  const { tasks } = known.status;
  assert.equal(tasks.variant, "known");
  const truncated = { ...known, status: { ...known.status, tasks: { ...tasks, omitted: 1 } } };
  const read = { ...covered, approvals: [], questions: [], steps: [] };
  for (const item of [unknown, truncated]) {
    const data = summary({ ...read, items: [item] }, BASE_NOW, true);
    assert.equal(caughtUp(data, new Set()), false);
    assert.deepEqual(data.missingTasks, ["TICKET-12"]);
    const approval = openApproval({ itemId: "work" });
    const withApproval = summary({ ...read, items: [item], approvals: [approval] }, BASE_NOW, true);
    assert.equal(withApproval.needs.length, 1);
    assert.equal(caughtUp(withApproval, new Set([keyOf(withApproval, "work")])), false);
  }
  assert.equal(caughtUp(summary({ ...read, items: [known] }, BASE_NOW, true), new Set()), true);
});

// Why: a chosen direction answers one brief, so only the row of that revision may be passed over.
test("a direction row is decided by the revision of its item", () => {
  const item = itemRow("study", "TICKET-12", "Study", "running", { stageId: "brief", phase: "completed" });
  const data = summary({ ...covered, items: [item], approvals: [] }, BASE_NOW, true);
  const chosen = decisionKey({
    kind: "direction",
    itemId: "study",
    revision: "1",
    traversalId: "visit",
    digest: "sha256:brief",
    choice: "1",
  });
  assert.deepEqual(
    data.needs.map((n) => [n.kind, n.decides]),
    [["Direction", chosen]],
  );
});

// Why: Overview, Board and List must agree on the six groups, their order and their numbers.
test("Overview shares the six canonical groups, counts, queue preview and full-capacity notice with Board and List", () => {
  const fullBoard = {
    ...sampleBoard({
      approvals: [openApproval({ itemId: "ask-1" })],
      questions: [],
    }),
    steps: [],
    items: [
      itemRow("ask-1", "EX-10", "Approve release", "running", { stageId: "ship", phase: "awaiting_approval" }),
      itemRow("run-1", "EX-11", "Build feature", "running", { stageId: "implement", phase: "in_turn" }),
      itemRow("run-2", "EX-12", "Write tests", "running", { stageId: "implement", phase: "in_turn" }),
      itemRow("take-1", "EX-13", "External fix", "taken_over"),
      itemRow("done-1", "EX-14", "Shipped yesterday", "closed", { minutesAgo: 1500 }),
      itemRow("done-2", "EX-15", "Shipped today", "closed", { minutesAgo: 5 }),
    ],
    admission: {
      mode: "auto" as const,
      maxOpen: 2,
      draining: false,
      activeItemIds: ["ask-1", "run-1", "run-2"] as never,
    },
  };
  const baseQueue = sampleQueue();
  assert.ok(baseQueue.answer);
  const [template] = baseQueue.answer.list.tickets;
  assert.ok(template);
  const readyTickets = Array.from({ length: 6 }, (_, i) => ({
    ...template,
    key: `EX-2${i}`,
    title: `Queued ${i}`,
    ready: true,
    dependsOn: [],
  }));
  const blockedTicket = {
    ...template,
    key: "EX-30",
    title: "Blocked work",
    ready: false,
    dependsOn: [{ key: "EX-11", state: "open" as const }],
  };
  const queueState = {
    queue: {
      ...baseQueue,
      answer: {
        ...baseQueue.answer,
        list: { ...baseQueue.answer.list, tickets: [...readyTickets, blockedTicket] },
      },
    },
    readAt: BASE_NOW,
    failed: false,
    refreshing: false,
  };
  const data = summary(fullBoard, BASE_NOW, true);
  const groups = overviewGroups(fullBoard, queueState, data);
  const lanes = lanesOf(fullBoard, queueState, BASE_NOW, true);

  assert.deepEqual(
    [
      data.total,
      groups.progressCount,
      groups.nextUpCount,
      groups.blockedCount,
      groups.takenOverCount,
      groups.doneCount,
    ],
    ["1", "2", "6", "1", "1", "2"],
  );
  assert.deepEqual(
    (["attention", "progress", "queue", "blocked", "taken_over", "delivered"] as const).map((lane) =>
      String(lanes.rows.filter((r) => r.lane === lane && !r.folded).length),
    ),
    ["1", "2", "6", "1", "1", "2"],
  );
  assert.equal(groups.nextUpShown.length, 5);
  assert.equal(groups.nextUpMore, 1);
  assert.equal(
    groups.fullNotice,
    "All places are taken. Ready tickets start by themselves as soon as a place is free.",
  );
  assert.equal(groups.takenOver[0]?.card?.says, "The work goes on outside the factory.");
});

// Why: two open approvals on one ticket count as one ticket needing you across Overview, Board and List, and ready tickets stand ahead of failures in Overview's queue preview.
test("Overview counts Needs you by ticket while keeping all approvals and previews ready tickets ahead of failures", () => {
  const multiBoard = {
    ...sampleBoard({
      approvals: [
        openApproval({ approvalId: "appr-a", itemId: "ask-1" }),
        openApproval({ approvalId: "appr-b", itemId: "ask-1", scopeDigest: `sha256:${"b".repeat(64)}` }),
      ],
      questions: [],
    }),
    steps: [],
    items: [
      itemRow("ask-1", "EX-10", "Approve release", "running", { stageId: "ship", phase: "awaiting_approval" }),
      ...Array.from({ length: 5 }, (_, i) =>
        itemRow(`fail-${i}`, `EX-4${i}`, `Failed ${i}`, "failed", { minutesAgo: i + 1 }),
      ),
    ],
    admission: {
      mode: "manual" as const,
      maxOpen: 2,
      draining: false,
      activeItemIds: ["ask-1"] as never,
    },
  };
  const baseQueue = sampleQueue();
  assert.ok(baseQueue.answer);
  const [template] = baseQueue.answer.list.tickets;
  assert.ok(template);
  const queueState = {
    queue: {
      ...baseQueue,
      answer: {
        ...baseQueue.answer,
        list: {
          ...baseQueue.answer.list,
          tickets: [
            { ...template, key: "EX-99", title: "Ready next", ready: true, dependsOn: [] },
            ...Array.from({ length: 5 }, (_, i) => ({
              ...template,
              key: `EX-4${i}`,
              title: `Failed ${i}`,
              ready: true,
              dependsOn: [],
            })),
          ],
        },
      },
    },
    readAt: BASE_NOW,
    failed: false,
    refreshing: false,
  };
  const data = summary(multiBoard, BASE_NOW, true);
  const groups = overviewGroups(multiBoard, queueState, data);
  const lanes = lanesOf(multiBoard, queueState, BASE_NOW, true);
  assert.equal(data.needs.length, 2, "both approval requests remain accessible");
  assert.equal(groups.attentionCount, "1");
  assert.equal(String(lanes.rows.filter((r) => r.lane === "attention").length), "1");
  assert.equal(groups.nextUpCount, "6");
  assert.equal(groups.nextUpShown[0]?.key, "EX-99", "the ready ticket stands first in the five-row preview");
  assert.deepEqual([groups.blockedCount, groups.takenOverCount, groups.doneCount], ["0", "0", "0"]);
});

// Why: the moving stripes show that work goes on, and must stand still for a person who asked for less motion.
test("the current step moves only for a person who has not asked for less motion", () => {
  const css = readFileSync(new URL("../src/page/next/overview/work.css", import.meta.url), "utf8");
  const calm = /@media \(prefers-reduced-motion: no-preference\) \{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g;
  const moving = (css.match(calm) ?? []).join("\n");
  const name = /\.progress \.current::before \{[^{}]*\banimation:\s*([\w-]+)/.exec(moving)?.[1];
  assert.ok(name, "the current step has an animation");
  assert.match(css, new RegExp(`@keyframes ${name} \\{\\s*to \\{\\s*transform: translateX\\(`));
  assert.doesNotMatch(css.replace(calm, ""), /\banimation(-[a-z]+)?\s*:/);
});

// Why: the stripes are drawn on ::before, so a rule for the part itself would lie hidden under them.
test("a silent worker's current step has its own stripes, which stand still", () => {
  const css = readFileSync(new URL("../src/page/next/agents/agents.css", import.meta.url), "utf8");
  const rule = /\.worker\.silent \.progress \.current::before \{([^{}]*)\}/.exec(css)?.[1];
  assert.ok(rule, "the rule for the silent worker targets the stripes");
  assert.match(rule, /\bbackground:[^;]*var\(--wait\)/);
  assert.match(rule, /\banimation: none;/);
});

// Why: amber says something is wrong, and an unknown part is normal for a delivered ticket.
test("an unfinished part of the bar is amber, an unknown part is not", () => {
  const css = readFileSync(new URL("../src/page/next/overview/work.css", import.meta.url), "utf8");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  const bodies = (name: string) => rules.filter((r) => r[1]?.includes(name)).map((r) => r[2]);
  assert.match(bodies(".progress .unfinished").join(), /var\(--wait\)/);
  assert.ok(bodies(".progress .unknown").length, "the unknown part has its own rule");
  assert.doesNotMatch(bodies(".progress .unknown").join(), /var\(--wait\)/);
});
