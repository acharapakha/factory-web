import assert from "node:assert/strict";
import { test } from "node:test";
import { type Path, pathLine, pathOf, withReview } from "../src/page/path.ts";
import type { Board } from "../src/reads.ts";
import { DIGEST_A, openApproval, sampleBoard } from "./examples.ts";

type Row = Board["items"][number];
type Facts = Parameters<typeof pathOf>[0];
interface Case {
  readonly kind?: string;
  readonly status?: string;
  readonly stage?: readonly [stageId: string, traversalSeq: number];
  readonly progress?: object;
  readonly reason?: object;
  readonly phases?: readonly string[];
  readonly facts?: Partial<Facts>;
}

function path({
  kind = "ticket_with_review",
  status = "running",
  stage,
  progress,
  reason,
  phases = ["completed", "completed"],
  facts,
}: Case) {
  const [row] = sampleBoard().items;
  assert.ok(row);
  const { stage: _, ...rest } = row.status;
  const changed = {
    ...row,
    status: {
      ...rest,
      workTypeId: kind,
      status,
      ...(stage && { stage: { stageId: stage[0], traversalSeq: stage[1], state: "unknown" } }),
      tasks: {
        variant: phases.length ? "known" : "unknown",
        items: phases.map((phase, n) => ({ assignmentId: `a${n}`, state: "unknown", run: { runId: `r${n}`, phase } })),
        omitted: 0,
      },
    },
    progress: { ...row.progress, ...progress },
    reason: { ...row.reason, ...reason },
  } as unknown as Row;
  const card = { state: "working", says: "What the card says." } as const;
  return pathOf({ row: changed, card, open: [], inboxRead: true, fresh: true, ...facts });
}
const states = (found: Path | undefined) => found?.parts.map(({ name, state }) => `${name}: ${state}`);
const pull = (merged = false) => ({
  pullRequest: { variant: "known", repository: "o/r", number: 7, ...(merged && { mergeRevision: "abc" }) },
});
const wait = (kind: string) => ({ waitsFor: { kind } });

// Why: the owner reads the solid part as done. A part that nothing recorded must never be in it.
test("only what a record proves is done, and what follows is expected", () => {
  const tail = ["Push and pull request: expected", "Checks: expected", "Merge: expected"];
  assert.deepEqual(states(path({ status: "received" })), [
    "Write: expected",
    "Review: expected",
    "Approval: expected",
    ...tail,
  ]);
  assert.deepEqual(states(path({ stage: ["review", 2] })), [
    "Write: done",
    "Review: now",
    "Approval: expected",
    ...tail,
  ]);
  const ship = (more: Omit<Case, "stage">, seq = 3) => states(path({ ...more, stage: ["ship", seq] }))?.slice(2);
  assert.deepEqual(ship({}), ["Approval: unknown", ...tail]);
  assert.deepEqual(ship({ facts: { open: [openApproval()] } }), ["Approval: needs_you", ...tail]);
  const sent = ["Approval: done", "Push and pull request: done"];
  assert.deepEqual(ship({ progress: { ...pull(), ...wait("checks") } }), [...sent, "Checks: now", "Merge: expected"]);
  const host = ["Code host: now", "Merge: expected"];
  assert.deepEqual(ship({ progress: { ...pull(), ...wait("code_host") } }), [...sent, ...host]);
  assert.deepEqual(ship({ progress: { pullRequest: { variant: "unknown" }, ...wait("code_host") } }), host);
  assert.deepEqual(ship({ progress: { ...pull(), ...wait("code_host") } }, 6), host);
  assert.deepEqual(ship({ progress: pull(true) }), [...sent, "Checks: done", "Merge: done"]);
});

// Why: the ticket goes on to the owner from a review that broke, and "done" would say that somebody had looked.
test("a review that the ticket went on from isn't called done", () => {
  assert.equal(states(path({ stage: ["ship", 3] }))?.[1], "Review: unknown");
  const merged = path({ status: "delivered", stage: ["ship", 3], progress: pull(true) });
  assert.ok(merged);
  assert.deepEqual(
    merged.parts.filter(({ state }) => state !== "done").map(({ name }) => name),
    ["Review"],
  );
});

// Why: the reviewer's words prove only that it finished. A review that broke must not look like one that found nothing.
test("the page says how the last review ended, and quotes it", () => {
  const review = { runId: "r", headRevision: "h" };
  const said = { ...review, diffDigest: DIGEST_A, summary: "Fine.", reasons: [], lookedAt: [] };
  const reasons = [{ code: "weaker_test", text: "The test checks less.", paths: ["name.test.js"] }];
  const part = (last: object | undefined, stage: Case["stage"] = ["ship", 3]) => {
    const found = path({ stage });
    assert.ok(found);
    return withReview(found, last as Parameters<typeof withReview>[1]).parts[1];
  };
  const approved = part({ ...said, variant: "answered", answer: "approve" });
  assert.deepEqual([approved?.state, approved?.quote], ["done", ["Fine."]]);
  assert.match(part({ ...said, variant: "answered", answer: "ask_owner", reasons })?.says ?? "", /wants you to look/);
  assert.equal(part({ ...review, variant: "unanswered" })?.state, "unfinished");
  assert.equal(part({ variant: "none" })?.state, "unknown");
  assert.equal(part(undefined)?.state, "unknown");
  // Another pass has begun: what was said is about the change before.
  assert.equal(part({ ...said, variant: "answered", answer: "approve" }, ["implement", 4])?.state, "expected");
});

// Why: after a return the pull request on record is that of the earlier change.
test("an earlier pull request proves nothing about the change of a later pass", () => {
  const later = path({ stage: ["ship", 6], progress: pull() });
  assert.equal(later?.again, true);
  assert.equal(states(later)?.[2], "Approval: unknown");
  assert.deepEqual(states(path({ stage: ["implement", 4], progress: pull() }))?.slice(0, 3), [
    "Write: now",
    "Review: expected",
    "Approval: expected",
  ]);
});

test("an ended ticket expects nothing, and says where it ended only if that is recorded", () => {
  const end = (reason: string, progress = {}) =>
    states(path({ status: "failed", stage: ["ship", 3], reason: { endReason: reason }, progress }))?.slice(2);
  const lost = ["Checks: not_reached", "Merge: not_reached"];
  assert.deepEqual(end("rejected"), ["Approval: ended", "Push and pull request: not_reached", ...lost]);
  assert.deepEqual(end("ci_failed", pull()), [
    "Approval: done",
    "Push and pull request: done",
    "Checks: ended",
    "Merge: not_reached",
  ]);
  assert.deepEqual(end("ci_failed")?.slice(0, 3), [
    "Approval: unknown",
    "Push and pull request: unknown",
    "Checks: ended",
  ]);
  assert.deepEqual(end("ci_returns_exhausted")?.slice(0, 2), ["Approval: done", "Push and pull request: done"]);
  assert.deepEqual(end("some_new_code"), [
    "Approval: unknown",
    "Push and pull request: unknown",
    "Checks: unknown",
    "Merge: unknown",
  ]);
  const writing = path({ status: "failed", stage: ["implement", 1] });
  assert.deepEqual([...new Set(writing?.parts.map(({ state }) => state))], ["ended", "not_reached"]);
});

test("a delivered ticket without a recorded merge doesn't say that it was merged", () => {
  assert.equal(states(path({ status: "delivered" }))?.at(-1), "Merge: unknown");
});

test("a research waits for the owner's direction between its two stages", () => {
  const facts = { card: { state: "needs_you", says: "The research brief is ready." } } as const;
  assert.deepEqual(states(path({ kind: "research", stage: ["brief", 1], phases: ["completed"], facts })), [
    "Brief: done",
    "Your direction: needs_you",
    "Research: expected",
  ]);
});

test("of an unknown kind of work only the present stage is shown", () => {
  const found = path({ kind: "later_kind", stage: ["polish", 2] });
  assert.deepEqual(states(found), ["Step “polish”: now"]);
  assert.ok(found);
  assert.match(pathLine(found), /what follows is unknown/);
  assert.equal(path({ kind: "later_kind" }), undefined);
});

test("a declined direction keeps the brief that was written", () => {
  const reason = { endReason: "direction_declined" };
  assert.deepEqual(
    states(path({ kind: "research", status: "failed", stage: ["brief", 1], phases: ["completed"], reason })),
    ["Brief: done", "Your direction: ended", "Research: not_reached"],
  );
});

// Why: an old answer must not say what an agent does now.
test("an old answer says how it was", () => {
  const old = path({ stage: ["implement", 1], facts: { fresh: false } });
  assert.ok(old);
  assert.equal(pathLine(old), "Write: was at work · 0 of 6 parts done");
  const shipping = path({ stage: ["ship", 3], facts: { fresh: false } });
  assert.doesNotMatch(shipping?.parts[2]?.says ?? "", /No request waits/);
});
