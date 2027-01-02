import assert from "node:assert/strict";
import { test } from "node:test";
import cases from "@acharapakha/factory-client/cases/words.json" with { type: "json" };
import openapi from "@acharapakha/factory-client/http/openapi.public.v1.json" with { type: "json" };
import { lanesOf } from "../src/page/lanes.ts";
import { summary } from "../src/page/next/overview/summary.ts";
import { runsOf } from "../src/page/runs.ts";
import { itemOf, type State, viewOf } from "../src/page/view.ts";
import type { Board } from "../src/reads.ts";
import { openApproval, sampleBoard } from "./examples.ts";

/** What is known of an item, as the client package writes it. */
interface Facts {
  readonly status: string;
  readonly lastChange?: string;
  readonly stage?: string;
  /** Absent when the tasks are unknown. */
  readonly tasks?: readonly { readonly state: string; readonly phase?: string }[];
  readonly endReason?: string;
  readonly waitUntil?: string;
  readonly waitsFor?: { readonly kind: string; readonly reason?: string };
  readonly merged?: boolean;
  readonly hasPullRequest?: boolean;
  /** Null when the inbox can't be read in full. */
  readonly openApprovals: number | null;
}
interface StatusCase {
  readonly facts: Facts;
  /** The terminal's two lines. */
  readonly now: string;
  readonly next: string;
}
const { now, status } = cases as unknown as { readonly now: string; readonly status: readonly StatusCase[] };
const NOW = Date.parse(now);

/** The board's answer with this one item. */
function boardOf(facts: Facts): Board {
  const board = sampleBoard({ asOf: now, allApprovals: facts.openApprovals !== null });
  const ids = { projectId: board.projectId, itemId: "item" };
  const item = {
    ticket: board.items[0]?.ticket,
    startedAt: now,
    status: {
      ...ids,
      status: facts.status,
      revision: "1",
      ...(facts.lastChange && { lastTransitionAt: facts.lastChange }),
      ...(facts.stage && { stage: { stageId: facts.stage, traversalSeq: 1, state: "running" } }),
      tasks: facts.tasks
        ? {
            variant: "known",
            items: facts.tasks.map(({ state, phase }) => ({
              assignmentId: "assignment",
              state,
              ...(phase && { run: { runId: "run", phase } }),
            })),
            omitted: 0,
          }
        : { variant: "unknown" },
      openSteers: { variant: "unknown" },
      spend: { variant: "unknown" },
    },
    reason: {
      ...ids,
      ...(facts.endReason && { endReason: facts.endReason }),
      ...(facts.waitUntil && { ciWaitUntil: facts.waitUntil }),
    },
    progress: {
      ...ids,
      pullRequest:
        facts.merged || facts.hasPullRequest
          ? {
              variant: "known",
              repository: "owner/repository",
              number: 1,
              ...(facts.merged && { mergeRevision: "revision" }),
            }
          : { variant: "none" },
      ...(facts.waitsFor && { waitsFor: facts.waitsFor }),
    },
  };
  const approvals =
    facts.openApprovals === null
      ? null
      : Array.from({ length: facts.openApprovals }, (_, index) =>
          openApproval({ approvalId: `a-${index}`, itemId: "item" }),
        );
  return { ...board, items: [item], approvals } as unknown as Board;
}

// Why: both take their words from one place, but the board could still give it other facts or another time.
// The client gives its times in UTC and the board where the browser is. The tests of a card hold the times themselves.
const untimed = (text: string | undefined) =>
  text?.replace(/\d{4}-\d\d-\d\d \d\d:\d\d UTC|(\d{1,2} [A-Z][a-z]+( \d{4})?, )?\d\d:\d\d(?! UTC)/g, "<time>");

test("the board uses the client’s words except for taken-over work and what follows a failed check", () => {
  assert.ok(status.length > 0);
  for (const { facts, now: says, next } of status) {
    const example = JSON.stringify(facts);
    const board = boardOf(facts);
    const { card } = itemOf(board, "item", NOW);
    const view = viewOf(board, NOW);
    const listed =
      view.approvals[0]?.card ?? [...view.look, ...view.failed, ...view.underWay, ...view.ended, ...view.unknown][0];
    assert.ok(card && listed, example);
    if (facts.status === "taken_over") {
      assert.equal(card.says, "The work goes on outside the factory.", example);
      assert.equal(listed.says, card.says, example);
      assert.equal(card.next, undefined, example);
      assert.equal(listed.next, undefined, example);
      continue;
    }
    assert.equal(untimed(card.says), untimed(says), example);
    assert.equal(listed.says, card.says, example);
    if (card.state === "waiting" && facts.waitsFor?.reason?.split(":")[0] === "ci_failed") {
      assert.match(card.next ?? "", /may rerun the check once or send the change back to the agent/, example);
    } else assert.equal(untimed(card.next), untimed(next), example);
    const phases = facts.tasks?.map(({ phase }) => phase) ?? [];
    // The list leaves the second line out where it is no news. Whoever lets a stopped run go on must know what is lost.
    if (listed.next !== undefined || (phases[0] === "stopped" && !facts.openApprovals))
      assert.equal(listed.next, card.next, example);
    // Such a question can't be answered here, but the owner can still end the item.
    if (phases.includes("awaiting_input") || phases.includes("awaiting_approval")) {
      assert.equal(card.state, "needs_you", example);
      assert.deepEqual(card.cancel, { kind: "cancel", itemId: "item", revision: "1" }, example);
    }
    // The same words on both sides don't show a false reassurance.
    if (phases.length === 1 && [undefined, "a_new_phase", "unknown", "suspended"].includes(phases[0]))
      assert.deepEqual([card.state, card.next], ["unknown", "Unknown."], example);
  }
});

// The open enum in the released client names only some of the waits the API can return.
test("every wait has the same place on the board, in the inbox and on the ticket", () => {
  const parts: Record<string, State> = {
    workflow_missing: "stuck",
    resume: "waiting",
    run_slot: "waiting",
    checks: "waiting",
    code_host: "waiting",
    approval: "needs_you",
    main_repair: "waiting",
    from_a_newer_factory: "waiting",
  };
  const named = openapi.components.schemas.WorkProgress_v1.properties.waitsFor.properties.kind["x-extensible-enum"];
  for (const kind of named) assert.ok(parts[kind], kind);
  for (const [kind, state] of Object.entries(parts)) {
    const board = boardOf({
      status: "running",
      stage: "ship",
      waitsFor: { kind },
      tasks: [],
      merged: kind === "main_repair",
      openApprovals: 0,
    });
    const waiting = state === "waiting";
    const { total, needs, work } = summary(board, NOW, true);
    const { rows } = lanesOf(board, { failed: false, refreshing: false }, NOW, true);
    assert.equal(rows[0]?.lane, waiting ? "progress" : "attention", kind);
    assert.equal(itemOf(board, "item", NOW).card?.state, state, kind);
    assert.equal(total, waiting ? "0" : "1", kind);
    assert.equal(work.length, waiting ? 1 : 0, kind);
    if (kind === "resume") assert.equal(work[0]?.cancel?.kind, "cancel", kind);
    if (!waiting) assert.equal(needs[0]?.card?.cancel?.kind, "cancel", kind);
  }
});

// Why: such a plan stood under "In progress", so nobody saw that something was asked.
test("a plan that waits for a person needs you on every page", () => {
  const publication = (reason: string) => ({ waitsFor: { kind: "plan_publication", reason }, tasks: [] });
  const idle = [{ state: "waiting_answer", phase: "idle" }];
  const cases = [
    [{ tasks: idle }, /question/, /cancel this run/],
    [{ tasks: [{ state: "waiting_answer" }] }, /question/, /cancel this run/],
    [{ tasks: idle, waitsFor: { kind: "from_a_newer_factory" } }, /question/, /cancel this run/],
    [publication("3:5:confirm_absent:fourth"), /3 of 5/, /Check the tracker for fourth/],
    [publication("3:5:repair:fourth"), /3 of 5/, /Check the plan publisher log/],
  ] as const;
  for (const [facts, says, reason] of cases) {
    const example = JSON.stringify(facts);
    const board = boardOf({ status: "running", stage: "plan", openApprovals: 0, ...facts });
    const { needs, total, work } = summary(board, NOW, true);
    assert.deepEqual([total, work.length], ["1", 0], example);
    assert.match(needs[0]?.reason ?? "", reason, example);
    assert.equal(lanesOf(board, { failed: false, refreshing: false }, NOW, true).rows[0]?.lane, "attention", example);
    const { card } = itemOf(board, "item", NOW);
    assert.deepEqual([card?.state, card?.presentation.word], ["needs_you", "Needs you"], example);
    assert.match(card?.says ?? "", says, example);
    const { waiting, held } = runsOf(board, true);
    assert.deepEqual([waiting.map(({ itemId }) => itemId), held], [["item"], []], example);
  }
  for (const [reason, state] of [
    ["lost", "needs_you"],
    ["review", "needs_you"],
    ["restart", "waiting"],
    ["answer", "waiting"],
    ["unknown", "waiting"],
  ] as const) {
    const board = boardOf({ status: "running", openApprovals: 0, waitsFor: { kind: "standstill", reason }, tasks: [] });
    const { card } = itemOf(board, "item", NOW);
    assert.equal(card?.state, state, reason);
    if (state !== "needs_you") continue;
    assert.match(card?.next ?? "", /cancel the item and start the ticket again/, reason);
    assert.equal(summary(board, NOW, true).needs[0]?.reason, card?.next, reason);
  }
  for (const step of ["retry", "search"]) {
    const board = boardOf({ status: "running", openApprovals: 0, ...publication(`3:5:${step}:fourth`) });
    assert.equal(itemOf(board, "item", NOW).card?.state, "waiting", step);
  }
});

// Why: the step stood in the inbox while its ticket stood in the queue. After the report the factory goes on by itself.
test("a ticket that waits for a manual step needs you only while a person has the step", () => {
  const board = boardOf({
    status: "running",
    stage: "implement",
    tasks: [{ state: "waiting_human_step" }],
    openApprovals: 0,
  });
  const step = { stepId: "step", goal: "Add the key", createdAt: now, waitingCount: 1 };
  const lane = (steps: NonNullable<Board["steps"]>) =>
    lanesOf({ ...board, steps }, { failed: false, refreshing: false }, NOW, true).rows[0]?.lane;
  assert.equal(lane([{ ...step, itemIds: ["item"] }]), "attention");
  assert.equal(lane([{ ...step, itemIds: ["other"] }]), "queue");
  const asked = { ...board, steps: [{ ...step, itemIds: ["item"] }] };
  const { card } = itemOf(asked, "item", NOW);
  assert.deepEqual([card?.presentation.word, card?.says], ["Needs you", "A step that only a person can do is open."]);
  assert.deepEqual(
    runsOf(asked, true).waiting.map(({ itemId }) => itemId),
    ["item"],
  );
  // The step and its ticket are one thing to do.
  assert.deepEqual(
    summary(asked, NOW, true).needs.map(({ kind }) => kind),
    ["Manual step"],
  );
});

// The step is done at the factory's own computer, so the board can only name it.
test("a plan whose tickets can't all be created says what to do and offers no button for it", () => {
  const facts = {
    status: "running",
    waitsFor: { kind: "plan_publication", reason: "3:5:confirm_absent:fourth" },
    tasks: [],
    openApprovals: 0,
  };
  const board = boardOf(facts);
  const { card } = itemOf(board, "item", NOW);
  assert.match(card?.says ?? "", /3 of 5 tickets created/);
  assert.match(card?.next ?? "", /Check the tracker for fourth/);
  const question = { itemId: "item", id: "q-1", pipelineId: "p", runId: "run", revision: "1", sequence: 1 };
  const questions = [{ ...question, openedAt: now, text: "Which one?", options: [], waitUntil: now }];
  const asked = itemOf({ ...board, questions }, "item", NOW).card;
  assert.equal(asked?.state, "needs_you");
  for (const one of [card, asked]) assert.deepEqual([one?.way, one?.resume], [undefined, undefined]);
});

test("a held approval offers only cancellation unless a request is open", () => {
  const facts = { status: "running", stage: "ship", waitsFor: { kind: "approval" } };
  const held = summary(boardOf({ ...facts, openApprovals: 0 }), NOW, true).needs[0];
  assert.match(held?.reason ?? "", /approval.*cancel this run/);
  assert.deepEqual(held?.card?.cancel, { kind: "cancel", itemId: "item", revision: "1" });
  assert.equal(held?.card?.resume, undefined);
  const pending = boardOf({ ...facts, openApprovals: 1 });
  assert.equal(summary(pending, NOW, true).needs[0]?.request, 1);
  assert.equal(itemOf(pending, "item", NOW).card?.cancel, undefined);
});

test("a failed check can be rerun or sent back without a decision", () => {
  for (const reason of ["ci_failed:build", "ci_return", "ci_return:build:lint"]) {
    const board = boardOf({
      status: "running",
      stage: "ship",
      waitsFor: { kind: "checks", reason },
      tasks: [],
      waitUntil: new Date(NOW + 60_000).toISOString(),
      openApprovals: 0,
    });
    const { total, work } = summary(board, NOW, true);
    assert.equal(total, "0");
    assert.equal(work[0]?.state, "waiting");
    assert.match(work[0]?.says ?? "", /failed/);
    assert.equal(work[0]?.resume, undefined);
    if (reason.startsWith("ci_return"))
      assert.equal(work[0]?.next, "The factory is sending the failed check back to the agent.");
    else assert.match(work[0]?.next ?? "", /may rerun the check once/);
    const pending = { ...board, approvals: [openApproval({ itemId: "item" })] };
    assert.equal(summary(pending, NOW, true).total, "1");
    assert.doesNotMatch(itemOf(pending, "item", NOW).card?.next ?? "", /rerun|back to the agent/);
  }
});

test("expired checks and code host waits need attention", () => {
  for (const kind of ["checks", "code_host", undefined]) {
    const board = boardOf({
      status: "running",
      stage: "ship",
      ...(kind && { waitsFor: { kind } }),
      waitUntil: now,
      openApprovals: 0,
    });
    const { needs, work } = summary(board, NOW, true);
    assert.equal(work.length, 0);
    assert.equal(needs[0]?.card?.state, "stuck");
    assert.match(needs[0]?.reason ?? "", /worker/);
  }
});

test("the list and ticket agree on normal waits, failed checks, silence and stops", () => {
  const cases = [
    [{ waitsFor: { kind: "checks" } }, "Waiting for checks", "grey"],
    [{ waitsFor: { kind: "checks", reason: "ci_failed:build" } }, "Check failed", "red"],
    [{ waitsFor: { kind: "checks", reason: "ci_return" } }, "Check failed", "red"],
    [{ waitsFor: { kind: "main_repair" }, merged: true }, "Check failed", "red"],
    [{ tasks: [{ state: "running", phase: "in_turn" }] }, "Silent", "orange"],
    [{ waitsFor: { kind: "resume" } }, "Stopped", "orange"],
  ] as const;
  for (const [facts, word, tone] of cases) {
    const board: Board = {
      ...boardOf({ status: "running", stage: "ship", openApprovals: 0, tasks: [], ...facts }),
      agentSignals: [{ runId: "run", silent: true }],
    };
    const { card } = itemOf(board, "item", NOW);
    const overview = summary(board, NOW, true).work[0];
    const { rows } = lanesOf(board, { failed: false, refreshing: false }, NOW, true);
    for (const shown of [card, overview, rows[0]?.card]) {
      assert.deepEqual(shown?.presentation, { word, tone }, word);
    }
    assert.equal(summary(board, NOW, true).total, "0", word);
  }
});
