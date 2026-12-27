import assert from "node:assert/strict";
import { test } from "node:test";
import cases from "@acharapakha/factory-client/cases/words.json" with { type: "json" };
import openapi from "@acharapakha/factory-client/http/openapi.public.v1.json" with { type: "json" };
import { itemOf, type State, type View, viewOf } from "../src/page/view.ts";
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
test("the board says the same as the terminal in every case of the client package", () => {
  assert.ok(status.length > 0);
  for (const { facts, now: says, next } of status) {
    const example = JSON.stringify(facts);
    const board = boardOf(facts);
    const { card, cancel } = itemOf(board, "item", NOW);
    const view = viewOf(board, NOW);
    const listed =
      view.approvals[0]?.card ?? [...view.look, ...view.failed, ...view.underWay, ...view.ended, ...view.unknown][0];
    assert.ok(card && listed, example);
    assert.deepEqual([card.says, card.next], [says, next], example);
    assert.equal(listed.says, says, example);
    const phases = facts.tasks?.map(({ phase }) => phase) ?? [];
    // The list leaves the second line out where it is no news. Whoever lets a stopped run go on must know what is lost.
    if (listed.next !== undefined || (phases[0] === "stopped" && !facts.openApprovals))
      assert.equal(listed.next, next, example);
    // Such a question can't be answered here, but the owner can still end the item.
    if (phases.includes("awaiting_input") || phases.includes("awaiting_approval"))
      assert.equal(cancel, "node apps/cli/src/main.ts --project proj-1 cancel item --revision 1", example);
    // The same words on both sides don't show a false reassurance.
    if (phases.length === 1 && [undefined, "a_new_phase", "unknown", "suspended"].includes(phases[0]))
      assert.deepEqual([card.state, card.next], ["unknown", "Unknown."], example);
  }
});

// Why: a wait that the board doesn't know stands among the unknown items, although the factory knows it.
test("every kind of wait has its part of the board, also one that only the contract names", () => {
  const parts: Readonly<Record<string, readonly [State, keyof View]>> = {
    workflow_missing: ["stuck", "look"],
    run_slot: ["waiting", "underWay"],
    checks: ["waiting", "underWay"],
    code_host: ["waiting", "underWay"],
    resume: ["needs_you", "look"],
  };
  const named = openapi.components.schemas.WorkProgress_v1.properties.waitsFor.properties.kind["x-extensible-enum"];
  assert.ok(named.length > 0);
  const placeOf = (kind: string) => {
    const board = boardOf({ status: "running", stage: "ship", waitsFor: { kind }, openApprovals: 0 });
    const view = viewOf(board, NOW);
    const sections = (["approvals", "look", "underWay", "unknown", "ended"] as const).flatMap((name) =>
      view[name].map(() => name),
    );
    return [itemOf(board, "item", NOW).card?.state, ...sections];
  };
  for (const kind of new Set([...named, ...Object.keys(parts)])) assert.deepEqual(placeOf(kind), parts[kind], kind);
  assert.deepEqual(placeOf("from_a_newer_factory"), ["unknown", "unknown"]);
});
