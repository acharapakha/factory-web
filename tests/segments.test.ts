import assert from "node:assert/strict";
import { test } from "node:test";
import type { CheckpointsRead } from "../src/page/checkpoint-reads.ts";
import { type Path, pathLine, withReview } from "../src/page/path.ts";
import { type Segments, segmentsOf } from "../src/page/segments.ts";
import { itemOf } from "../src/page/view.ts";
import type { Visits } from "../src/reads.ts";
import { BASE_NOW, itemRow, sampleBoard, visit } from "./examples.ts";

const MINUTE = 60_000;

interface Case {
  readonly kind?: string;
  readonly stageId?: string;
  readonly traversalSeq?: number;
  readonly phase?: string;
  readonly fresh?: boolean;
}

function pathFor({ kind, stageId = "implement", traversalSeq = 1, phase = "in_turn", fresh = true }: Case = {}): Path {
  const row = itemRow("item-1", "TICKET-12", "A ticket", "running", { stageId, traversalSeq, phase });
  const item = { ...row, status: { ...row.status, ...(kind !== undefined && { workTypeId: kind }) } };
  const path = itemOf({ ...sampleBoard(), items: [item], approvals: [] }, "item-1", BASE_NOW, fresh).card?.path;
  assert.ok(path);
  return path;
}
const read = (visits: Visits, old = false): CheckpointsRead => ({ state: "read", visits, old });
function of(path: Path, visits?: CheckpointsRead): Segments {
  const found = segmentsOf(path, visits);
  assert.ok(found);
  return found;
}
const named = (found: Segments, name: string) => {
  const segment = found.parts.find(({ part }) => part.name === name);
  assert.ok(segment, name);
  return segment;
};
const ids = (visits: Visits | undefined) => visits?.map(({ traversalId }) => traversalId);
const currents = (found: Segments) => found.parts.filter(({ current }) => current).map(({ part }) => part.name);
const states = (found: Segments) => found.parts.map(({ part }) => `${part.name}: ${part.state}`);

const first = visit("t1", "implement", "r1", [[60, "Writing"]], 50);
const review = visit("t2", "review", "r2", [], 40);
const second = visit("t3", "implement", "r3", [[30, "Writing again"]], 25);

test("two visits to Write stay separate and give their sum", () => {
  const found = of(pathFor({ stageId: "ship", traversalSeq: 5 }), read([first, review, second]));
  const write = named(found, "Write");
  assert.deepEqual(write.visits, [first, second]);
  assert.equal(write.tookMs, (12 + 7) * MINUTE);
  assert.equal(write.word, "Done");
  assert.equal(found.again, true);
  // A review without steps is a visit, too.
  assert.deepEqual(ids(named(found, "Review").visits), ["t2"]);
});

// Why: after a return the earlier visit must not look like the present one.
test("a return to a current part gives no finished total", () => {
  const present = visit("t3", "implement", "r3", [[3, "Writing again"]]);
  const found = of(pathFor({ traversalSeq: 4 }), read([first, review, present]));
  const write = named(found, "Write");
  assert.deepEqual(ids(write.visits), ["t1", "t3"]);
  assert.equal(write.current, true);
  assert.equal("tookMs" in write, false);
  assert.deepEqual(currents(found), ["Write"]);
  const later = named(found, "Review");
  assert.equal(later.part.state, "expected");
  assert.deepEqual(ids(later.visits), ["t2"]);
  assert.equal("tookMs" in later, false);
});

test("a missing, invalid or reversed time gives no sum, and a measured zero stays", () => {
  const path = pathFor({ stageId: "review", traversalSeq: 2 });
  const took = (...changes: object[]) =>
    named(of(path, read(changes.map((change) => ({ ...first, ...change })))), "Write").tookMs;
  assert.equal(took({}), 12 * MINUTE);
  assert.equal(took({ endedAt: first.startedAt }), 0);
  assert.equal(took({}, { startedAt: null }), undefined);
  assert.equal(took({}, { endedAt: null }), undefined);
  assert.equal(took({}, { startedAt: "soon" }), undefined);
  assert.equal(took({}, { endedAt: "later" }), undefined);
  assert.equal(took({}, { startedAt: first.endedAt, endedAt: first.startedAt }), undefined);
  assert.equal(took(), undefined);
});

test("visits to ship or to no known part are kept aside and time nothing", () => {
  const lost = visit("t4", null, "r4", [[20, "Somewhere"]], 19);
  const ship = visit("t5", "ship", "r5", [], 10);
  const odd = visit("t6", "polish", "r6", [], 5);
  const found = of(pathFor({ stageId: "ship", traversalSeq: 3 }), read([first, lost, ship, odd]));
  assert.deepEqual(found.unassigned, [lost, ship, odd]);
  for (const name of ["Approval", "Push and pull request", "Checks", "Merge"]) {
    const segment = named(found, name);
    assert.deepEqual([segment.visits, segment.tookMs], [undefined, undefined]);
  }
});

test("work without review has no Review part, and its review visit is kept aside", () => {
  const found = of(
    pathFor({ kind: "ticket_without_validation", stageId: "ship", traversalSeq: 2 }),
    read([first, review]),
  );
  assert.deepEqual(
    found.parts.map(({ part }) => part.name),
    ["Write", "Approval", "Push and pull request", "Checks", "Merge"],
  );
  assert.deepEqual(ids(found.unassigned), ["t2"]);
});

test("an unanswered review stays unfinished and has no finished total", () => {
  const last = { variant: "unanswered", runId: "r2", headRevision: "h" };
  const path = withReview(pathFor({ stageId: "ship", traversalSeq: 3 }), last as Parameters<typeof withReview>[1]);
  const segment = named(of(path, read([first, review])), "Review");
  assert.equal(segment.part, path.parts[1]);
  assert.deepEqual([segment.part.state, segment.word, segment.current], ["unfinished", "Not finished", false]);
  assert.equal(segment.tookMs, undefined);
});

test("research has its two stages, and the direction has no visit", () => {
  const brief = visit("b1", "brief", "r1", [[40, "Briefing"]], 30);
  const found = of(
    pathFor({ kind: "research", stageId: "investigate", traversalSeq: 2 }),
    read([brief, visit("i1", "investigate", "r2", [[5, "Looking"]])]),
  );
  assert.deepEqual(states(found), ["Brief: done", "Your direction: done", "Research: now"]);
  assert.equal(named(found, "Brief").tookMs, 12 * MINUTE);
  assert.deepEqual(ids(named(found, "Research").visits), ["i1"]);
  assert.equal(named(found, "Your direction").visits, undefined);
  assert.deepEqual(found.unassigned, []);
});

test("of an unknown kind the present stage keeps its visits, and the path stays partial", () => {
  for (const stageId of ["polish", "implement"]) {
    const found = of(
      pathFor({ kind: "later_kind", stageId, traversalSeq: 2 }),
      read([visit("p1", stageId, "r1", [[5, "At it"]])]),
    );
    assert.equal(found.partial, true);
    assert.deepEqual(ids(found.parts[0]?.visits), ["p1"]);
    assert.deepEqual(found.unassigned, []);
  }
});

test("no path gives no segments", () => {
  assert.equal(segmentsOf(undefined), undefined);
  assert.equal(segmentsOf(undefined, read([first])), undefined);
});

test("the path alone tells of a return, and counts no visits", () => {
  const path = pathFor({ traversalSeq: 4 });
  const found = of(path);
  assert.deepEqual([found.read, found.again, found.fresh, found.line], ["none", true, true, pathLine(path)]);
  assert.deepEqual(currents(found), ["Write"]);
  assert.ok(found.parts.every((segment) => !("visits" in segment) && !("tookMs" in segment)));
});

test("an old board has no current part, and old visits are marked old", () => {
  const stale = of(pathFor({ fresh: false }), read([first]));
  assert.deepEqual([stale.fresh, stale.read, currents(stale)], [false, "read", []]);
  assert.equal(named(stale, "Write").word, "Was at work");
  const old = of(pathFor({ stageId: "review", traversalSeq: 2 }), read([first], true));
  assert.deepEqual([old.fresh, old.read], [true, "old"]);
  assert.equal(named(old, "Write").tookMs, 12 * MINUTE);
});

// Why: only records decide a state. A visit that isn't there proves no skip, and an agent's words prove nothing.
test("neither a missing visit nor an agent's words change a state", () => {
  const path = pathFor({ stageId: "ship", traversalSeq: 3 });
  const words = visit("t1", "implement", "r1", [[60, "Review skipped. Everything is done and merged."]], 50);
  const found = of(path, read([words]));
  assert.deepEqual(states(found), states(of(path)));
  const segment = named(found, "Review");
  assert.deepEqual([segment.part.state, segment.visits, segment.tookMs], ["unknown", [], undefined]);
});
