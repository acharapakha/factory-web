import assert from "node:assert/strict";
import { test } from "node:test";
import { type Filter, filteredLanes, filterRows, type Pages, pageOf } from "../src/page/filters.ts";
import { type Lane, type LaneRow, type Lanes, lanesOf } from "../src/page/lanes.ts";
import { BASE_NOW, itemRow, sampleBoard, sampleQueue } from "./examples.ts";

const row = (id: string, extra: Partial<LaneRow> = {}): LaneRow => ({
  id,
  lane: "queue",
  group: "ready",
  key: `EX-${id}`,
  title: `Work ${id}`,
  approvals: [],
  history: [],
  ...extra,
});
const many = (count: number, extra: Partial<LaneRow> = {}, from = 1): LaneRow[] =>
  Array.from({ length: count }, (_, index) => row(String(from + index), extra));
const delivery = (id: string, extra: Partial<LaneRow> = {}) =>
  row(id, { lane: "delivered", group: "delivered", state: "delivered", ...extra });

const lanesWith = (rows: readonly LaneRow[], coverage?: Lanes["coverage"]): Lanes => {
  const delivered = rows.filter(({ lane }) => lane === "delivered");
  return {
    rows,
    delivered,
    recent: delivered.slice(0, 3),
    coverage: coverage ?? { work: { older: false, openElsewhere: 0 } },
  };
};

const all: Filter = { query: "", status: "all" };
const text = (query: string): Filter => ({ query, status: "all" });
const first: Pages = {
  queue: 0,
  blocked: 0,
  progress: 0,
  attention: 0,
  delivered: 0,
  taken_over: 0,
  list: 0,
  older: false,
};
const ids = (rows: readonly LaneRow[]) => rows.map(({ id }) => id);

/** A record with only what the filters read. */
function record(status: Parameters<typeof itemRow>[3], extra: Parameters<typeof itemRow>[4] = {}, wait?: string) {
  const made = itemRow("item-1", "EX-1", "a", status, extra);
  return wait === undefined ? made : { ...made, progress: { ...made.progress, waitsFor: { kind: wait } } };
}

test("537 rows are paged by 50, and search finds a row of the last page from the first", () => {
  const rows = many(537);
  const start = pageOf(rows, 0);
  assert.deepEqual(
    [start.rows.length, start.total, start.from, start.to, start.hasPrevious, start.hasNext],
    [50, 537, 1, 50, false, true],
  );
  const end = pageOf(rows, 10);
  assert.deepEqual(
    [end.rows.length, end.page, end.from, end.to, end.hasPrevious, end.hasNext],
    [37, 10, 501, 537, true, false],
  );
  const found = filteredLanes(lanesWith(rows), text("EX-537"), first);
  assert.deepEqual(ids(found.list.rows), ["537"]);
  assert.deepEqual(ids(found.queue.rows), ["537"]);
});

test("an invalid page goes back to the first, and an empty result is 0–0", () => {
  const rows = many(60);
  for (const page of [-1, 2, 0.5, Number.NaN, Number.POSITIVE_INFINITY])
    assert.equal(pageOf(rows, page).page, 0, String(page));
  assert.deepEqual(pageOf([], 3, "1"), {
    rows: [],
    page: 0,
    total: 0,
    from: 0,
    to: 0,
    hasPrevious: false,
    hasNext: false,
  });
});

test("text is a trimmed literal substring without regard to case", () => {
  const word = "a".repeat(200);
  const rows = [
    row("1", { title: "Fix the Export" }),
    row("2", { title: `Long ${word} word` }),
    row("3", { title: "What (is) a.b*? [x] $^|\\ +{}" }),
    row("4", { title: "aXb" }),
  ];
  assert.deepEqual(ids(filterRows(rows, text("  eXPORt  "))), ["1"]);
  assert.deepEqual(ids(filterRows(rows, text("ex-2"))), ["2"]);
  assert.deepEqual(ids(filterRows(rows, text(word.toUpperCase()))), ["2"]);
  assert.deepEqual(ids(filterRows(rows, text(`${word}a`))), []);
  for (const query of ["(is)", "a.b", "*?", "[x]", "$^|\\", "+{}"])
    assert.deepEqual(ids(filterRows(rows, text(query))), ["3"], query);
  assert.deepEqual(ids(filterRows(rows, text(".*"))), []);
});

test("missing titles and priorities are not invented, and recorded facts are found", () => {
  const { title: _, ...untitled } = row("1");
  const rows: LaneRow[] = [
    untitled,
    row("2", { priority: "none" }),
    row("3", { priority: "urgent", lane: "progress", group: "working", state: "working", itemId: "item-abc" }),
    row("4", { record: record("running", { stageId: "review" }) }),
    row("5", { record: record("running", { stageId: "mystery" }) }),
  ];
  for (const query of ["undefined", "untitled", "null", "mystery"])
    assert.deepEqual(ids(filterRows(rows, text(query))), [], query);
  assert.deepEqual(ids(filterRows(rows, text("none"))), ["2"]);
  assert.deepEqual(ids(filterRows(rows, text("URGENT"))), ["3"]);
  assert.deepEqual(ids(filterRows(rows, text("working"))), ["3"]);
  assert.deepEqual(ids(filterRows(rows, text("item-abc"))), ["3"]);
  assert.deepEqual(ids(filterRows(rows, text("review"))), ["4"]);
});

test("each status keeps what the records say, together with the text, and cleared filters keep all", () => {
  const card = sampleQueue().answer?.list.tickets[0];
  assert.ok(card);
  const tracker = (state: "waiting" | "look" | "ready", blocked = false): NonNullable<LaneRow["tracker"]> => ({
    key: card.key,
    title: card.title,
    priority: card.priority,
    createdAt: card.createdAt,
    state,
    blockers: blocked ? [{ key: "EX-9", shown: false, state: "waiting", says: "Open" }] : [],
    circle: [],
    done: 0,
    holdsUp: [],
  });
  const rows: LaneRow[] = [
    row("waits", { lane: "blocked", group: "blocked", tracker: tracker("waiting") }),
    row("blocker", { lane: "progress", group: "started_problem", tracker: tracker("look", true) }),
    row("look", { lane: "blocked", group: "blocked", tracker: tracker("look") }),
    row("asks", { lane: "attention", group: "needs_you", state: "needs_you", record: record("awaiting_type") }),
    row("paused", { lane: "progress", group: "waiting", state: "waiting", record: record("paused") }),
    row("stopped", {
      lane: "progress",
      group: "waiting",
      state: "waiting",
      record: record("running", { stageId: "implement", phase: "stopped" }),
    }),
    row("resume", { lane: "progress", group: "waiting", record: record("running", {}, "resume") }),
    row("over", { group: "failed", state: "failed", record: record("failed", { phase: "stopped" }) }),
    row("cancelled", { group: "cancelled", state: "cancelled" }),
    row("unknown", { group: "unknown", state: "unknown" }),
    row("busy", { lane: "progress", group: "working", state: "working" }),
    delivery("done"),
  ];
  const of = (status: Filter["status"], query = "") => ids(filterRows(rows, { status, query }));
  assert.deepEqual(of("blocked"), ["waits", "look"]);
  assert.deepEqual(of("paused"), ["paused"]);
  assert.deepEqual(of("stopped"), ["stopped", "resume"]);
  assert.deepEqual(of("failed"), ["over"]);
  assert.deepEqual(of("cancelled"), ["cancelled"]);
  assert.deepEqual(of("unknown"), ["unknown"]);
  assert.deepEqual(of("queue"), ["over", "cancelled", "unknown"]);
  assert.deepEqual(of("progress"), ["blocker", "paused", "stopped", "resume", "busy"]);
  assert.deepEqual(of("attention"), ["asks"]);
  assert.deepEqual(of("delivered"), ["done"]);
  assert.deepEqual(of("stopped", "resume"), ["resume"]);
  assert.deepEqual(of("failed", "resume"), []);
  assert.deepEqual(of("all"), ids(rows));
});

test("the columns and the list page independently", () => {
  const rows = [...many(60), ...many(60, { lane: "progress", group: "working" }, 101)];
  const result = filteredLanes(lanesWith(rows), all, { ...first, progress: 1, list: 2 });
  assert.deepEqual([result.queue.page, result.queue.rows.length], [0, 50]);
  assert.deepEqual([result.progress.page, result.progress.rows.length], [1, 10]);
  assert.deepEqual([result.attention.page, result.attention.total], [0, 0]);
  assert.deepEqual([result.list.page, result.list.from, result.list.to, result.list.total], [2, 101, 120, 120]);
});

test("the recent deliveries come from the filtered result, and opening the older ones shows all", () => {
  const rows = [
    ...[1, 2, 3].map((n) => delivery(String(n), { title: "Other" })),
    ...Array.from({ length: 55 }, (_, index) => delivery(String(index + 4), { title: "Wanted" })),
  ];
  const closed = filteredLanes(lanesWith(rows), text("wanted"), { ...first, delivered: 1 });
  assert.deepEqual(ids(closed.delivered.rows), ["4", "5", "6"]);
  assert.deepEqual(
    [closed.delivered.more, closed.delivered.total, closed.delivered.from, closed.delivered.to],
    [52, 55, 1, 3],
  );
  assert.deepEqual([closed.delivered.hasPrevious, closed.delivered.hasNext], [false, false]);
  assert.equal(closed.list.rows.length, 50);

  const open = filteredLanes(lanesWith(rows), text("wanted"), { ...first, older: true });
  const next = filteredLanes(lanesWith(rows), text("wanted"), { ...first, older: true, delivered: 1 });
  assert.deepEqual([open.delivered.more, next.delivered.more], [0, 0]);
  assert.deepEqual(
    ids([...open.delivered.rows, ...next.delivered.rows]),
    ids(rows).filter((id) => Number(id) > 3),
  );

  const none = filteredLanes(lanesWith(rows), text("absent"), first);
  assert.deepEqual([none.delivered.total, none.delivered.more, none.delivered.from, none.delivered.to], [0, 0, 0, 0]);
});

test("a selected row is followed through inserts, reordering and across a page boundary", () => {
  const rows = many(60);
  for (const changed of [[...many(10, {}, 100), ...rows], rows.toReversed()]) {
    const result = filteredLanes(lanesWith(changed), all, first, "45");
    for (const page of [result.list, result.queue]) {
      assert.equal(page.selected, "45");
      assert.ok(ids(page.rows).includes("45"));
    }
    assert.equal(result.progress.selected, undefined);
  }
  assert.equal(pageOf([...many(10, {}, 100), ...rows], 0, "45").page, 1);
  assert.equal(pageOf(rows, 1).selected, undefined);
  assert.equal(pageOf(rows, 1).page, 1);
});

test("an excluded or removed row loses the selection, and no other row takes it", () => {
  const rows = many(60);
  const removed = pageOf(
    rows.filter(({ id }) => id !== "55"),
    1,
    "55",
  );
  assert.deepEqual([removed.page, removed.selected], [1, undefined]);
  assert.equal("selected" in removed, false);
  const excluded = filteredLanes(lanesWith(rows), text("EX-1"), first, "55");
  assert.equal(excluded.list.selected, undefined);
  assert.equal(excluded.queue.selected, undefined);
});

test("a selected delivery that is folded away stays selected", () => {
  const rows = [1, 2, 3, 4].map((n) => delivery(String(n)));
  const { delivered, list } = filteredLanes(lanesWith(rows), all, first, "4");
  assert.deepEqual([ids(delivered.rows), delivered.more, delivered.selected], [["1", "2", "3"], 1, "4"]);
  assert.equal(list.selected, "4");
});

test("an empty result of an incomplete read stays partial", () => {
  const coverage: Lanes["coverage"] = {
    work: { older: true, openElsewhere: undefined },
    queue: { current: false, complete: false },
  };
  const result = filteredLanes(lanesWith(many(3), coverage), text("absent"), first);
  assert.equal(result.list.total, 0);
  assert.deepEqual(result.coverage, coverage);
});

test("the rows of the lanes are searched as they come", () => {
  const board = {
    ...sampleBoard({ approvals: [] }),
    items: [itemRow("item-1", "EX-31", "Leave a project", "running", { stageId: "implement", phase: "in_turn" })],
  };
  const queue = { queue: sampleQueue(), readAt: BASE_NOW, failed: false, refreshing: false };
  const lanes = lanesOf(board, queue, BASE_NOW, true);
  const keys = (query: string, lane: Lane) => filteredLanes(lanes, text(query), first)[lane].rows.map(({ key }) => key);
  assert.deepEqual(keys("write", "progress"), ["EX-31"]);
  assert.deepEqual(keys("invoice", "blocked"), ["EX-33"]);
  assert.deepEqual(ids(filterRows(lanes.rows, { query: "", status: "blocked" })), ["ticket:EX-33"]);
});
