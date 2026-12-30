import assert from "node:assert/strict";
import { test } from "node:test";
import cases from "@acharapakha/factory-client/cases/words.json" with { type: "json" };
import openapi from "@acharapakha/factory-client/http/openapi.public.v1.json" with { type: "json" };
import { lanesOf } from "../src/page/lanes.ts";
import { summary } from "../src/page/next/overview/summary.ts";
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
      pullRequest: facts.merged
        ? { variant: "known", repository: "owner/repository", number: 1, mergeRevision: "revision" }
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
test("the board uses the client’s words except for what follows a failed check or an elapsed wait", () => {
  assert.ok(status.length > 0);
  for (const { facts, now: says, next } of status) {
    const example = JSON.stringify(facts);
    const board = boardOf(facts);
    const { card } = itemOf(board, "item", NOW);
    const view = viewOf(board, NOW);
    const listed =
      view.approvals[0]?.card ?? [...view.look, ...view.failed, ...view.underWay, ...view.ended, ...view.unknown][0];
    assert.ok(card && listed, example);
    assert.equal(card.says, says, example);
    assert.equal(listed.says, says, example);
    if (card.state === "waiting" && facts.waitUntil && Date.parse(facts.waitUntil) <= NOW) {
      assert.match(card.next ?? "", /Waiting for the factory to report/, example);
    } else if (facts.waitsFor?.reason?.split(":")[0] === "ci_failed") {
      assert.match(card.next ?? "", /factory waits.*for a new run.*back to the agent/, example);
      assert.doesNotMatch(card.next ?? "", /rerun|you/i, example);
    } else assert.equal(card.next, next, example);
    const phases = facts.tasks?.map(({ phase }) => phase) ?? [];
    // The list leaves the second line out where it is no news. Whoever lets a stopped run go on must know what is lost.
    if (listed.next !== undefined || (phases[0] === "stopped" && !facts.openApprovals))
      assert.equal(listed.next, card.next, example);
    // Such a question can't be answered here, but the owner can still end the item.
    if (phases.includes("awaiting_input") || phases.includes("awaiting_approval"))
      assert.deepEqual(card.cancel, { kind: "cancel", itemId: "item", revision: "1" }, example);
    // The same words on both sides don't show a false reassurance.
    if (phases.length === 1 && [undefined, "a_new_phase", "unknown", "suspended"].includes(phases[0]))
      assert.deepEqual([card.state, card.next], ["unknown", "Unknown."], example);
  }
});

// The open enum in the released client names only some of the waits the API can return.
test("every wait has the same place on the board, in the inbox and on the ticket", () => {
  const parts: Record<string, State> = {
    workflow_missing: "stuck",
    resume: "needs_you",
    run_slot: "waiting",
    checks: "waiting",
    code_host: "waiting",
    approval: "waiting",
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
    if (!waiting) assert.equal(needs[0]?.card?.cancel?.kind, "cancel", kind);
  }
});

test("a failed check never asks for a decision, even between the deadline and the next poll", () => {
  for (const waitUntil of [undefined, now, new Date(NOW + 60_000).toISOString()]) {
    const board = boardOf({
      status: "running",
      stage: "ship",
      waitsFor: { kind: "checks", reason: "ci_failed:build" },
      ...(waitUntil && { waitUntil }),
      openApprovals: 0,
    });
    const { total, work } = summary(board, NOW, true);
    assert.equal(total, "0");
    assert.equal(work[0]?.state, "waiting");
    assert.equal(work[0]?.resume, undefined);
    assert.equal(work[0]?.next?.includes("until"), !!waitUntil && waitUntil !== now);
    const approval = openApproval({ itemId: "item" });
    const pending = { ...board, approvals: [approval] };
    assert.equal(summary(pending, NOW, true).total, "1");
    assert.doesNotMatch(itemOf(pending, "item", NOW).card?.next ?? "", /rerun/);
  }
});
