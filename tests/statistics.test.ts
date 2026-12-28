// How long the delivered attempts of a period took, and which of them gave each number.
import assert from "node:assert/strict";
import { test } from "node:test";
import { endsIn, type Period } from "../src/page/periods.ts";
import { comparisonOf, type Statistics, statisticsOf } from "../src/page/statistics.ts";
import type { Attempt, Numbers } from "../src/reads.ts";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const START = Date.parse("2030-01-10T12:00:00Z");
const PERIOD: Period = { from: Date.parse("2030-01-10T00:00:00Z"), until: Date.parse("2030-01-17T00:00:00Z") };
const iso = (at: number) => new Date(at).toISOString();

let made = 0;
const attempt = (ticket: string, status: string, extra: Partial<Attempt> = {}): Attempt => ({
  itemId: `item-${++made}`,
  ticket,
  startedAt: iso(START),
  movedAt: iso(START + MINUTE),
  status,
  ...extra,
});
/** A delivery that took this many milliseconds. */
const took = (ms: number, extra: Partial<Attempt> = {}) =>
  attempt(`EX-${made + 1}`, "delivered", { movedAt: iso(START + ms), ...extra });
const statistics = (attempts: readonly Attempt[], extra: Partial<Numbers> = {}) =>
  statisticsOf(endsIn({ asOf: "2030-01-16T15:00:00Z", attempts, older: false, spend: null, ...extra }, PERIOD));
const lasting = (...durations: number[]) => statistics(durations.map((ms) => took(ms)));
const ids = (deliveries: readonly { readonly itemId: string }[]) => deliveries.map(({ itemId }) => itemId);
const durations = (deliveries: Statistics["deliveries"]) => deliveries.map(({ durationMs }) => durationMs);
const five = (ms: number) => lasting(ms, ms, ms, ms, ms);

// Why: nothing measured must not look like a time of zero.
test("an empty period has no time statistics, and four buckets without a delivery", () => {
  const found = statistics([]);
  assert.deepEqual([found.deliveries, found.timed, found.untimed, found.tickets], [[], [], 0, 0]);
  for (const key of ["meanMs", "medianMs", "p90Ms", "longest"]) assert.equal(key in found, false, key);
  assert.deepEqual(
    found.buckets.map(({ fromMs, untilMs, deliveries }) => [fromMs, untilMs, deliveries]),
    [
      [0, 15 * MINUTE, []],
      [15 * MINUTE, 20 * MINUTE, []],
      [20 * MINUTE, 30 * MINUTE, []],
      [30 * MINUTE, undefined, []],
    ],
  );
});

test("one and two deliveries keep their direct evidence", () => {
  const only = took(10 * SECOND, { title: "A title", kind: "research" });
  const one = statistics([only]);
  const delivery = {
    itemId: only.itemId,
    ticket: only.ticket,
    title: "A title",
    kind: "research",
    at: START + 10 * SECOND,
    durationMs: 10 * SECOND,
  };
  assert.deepEqual(one.deliveries, [delivery]);
  assert.deepEqual(one.timed, [delivery]);
  assert.deepEqual(one.longest, delivery);
  assert.deepEqual(one.buckets[0].deliveries, [delivery]);
  assert.deepEqual([one.meanMs, one.medianMs, one.p90Ms], [10 * SECOND, 10 * SECOND, undefined]);

  const two = lasting(13 * SECOND, 10 * SECOND);
  assert.deepEqual(durations(two.timed), [13 * SECOND, 10 * SECOND]);
  assert.equal(two.medianMs, 11.5 * SECOND);
  assert.equal(two.meanMs, 11.5 * SECOND);
});

// Why: an outlier moves the mean and the high percentile, and must be open to a look.
test("the mean, the median, the nearest-rank p90 and the longest delivery are exact with an outlier", () => {
  // As text these would sort in another order than as numbers.
  const attempts = [9_000, 10_000_000, 100_000, 20_000, 3_000].map((ms) => took(ms));
  const found = statistics(attempts);
  assert.equal(found.meanMs, 10_132_000 / 5);
  assert.equal(found.medianMs, 20_000);
  assert.equal(found.p90Ms, 10_000_000);
  assert.equal(found.longest?.itemId, attempts[1]?.itemId);
  assert.deepEqual(ids(found.timed), ids(attempts));

  const ten = lasting(...[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((minutes) => minutes * MINUTE));
  assert.equal(ten.p90Ms, 9 * MINUTE);
  assert.equal(ten.medianMs, 5.5 * MINUTE);
});

test("four measured durations give no p90, five give one, and unmeasured deliveries don't count", () => {
  const four = [1, 2, 3, 4].map((ms) => took(ms));
  assert.equal("p90Ms" in statistics([...four, took(-1)]), false);
  assert.equal(statistics([...four, took(5)]).p90Ms, 5);
});

test("of two equally long deliveries the first is the longest", () => {
  const attempts = [took(1), took(2), took(2)];
  assert.equal(statistics(attempts).longest?.itemId, attempts[1]?.itemId);
});

// Why: opening a bar must show exactly what it counted.
test("each timed delivery is in exactly one bucket, and the boundaries belong to the later one", () => {
  const [quarter, third, half] = [15 * MINUTE, 20 * MINUTE, 30 * MINUTE];
  const found = lasting(half, quarter - 1, third, 0, quarter, half - 1, third - 1, 90 * MINUTE, -1);
  assert.deepEqual(
    found.buckets.map(({ deliveries }) => durations(deliveries)),
    [
      [quarter - 1, 0],
      [quarter, third - 1],
      [third, half - 1],
      [half, 90 * MINUTE],
    ],
  );
  const inBuckets = found.buckets.flatMap(({ deliveries }) => ids(deliveries));
  assert.deepEqual(inBuckets.toSorted(), ids(found.timed).toSorted());
  assert.equal(new Set(inBuckets).size, inBuckets.length);
  for (const { fromMs, untilMs = Number.POSITIVE_INFINITY, deliveries } of found.buckets)
    assert.equal(
      deliveries.length,
      found.timed.filter(({ durationMs }) => durationMs >= fromMs && durationMs < untilMs).length,
    );

  // An empty bucket beside measured ones.
  const short = lasting(MINUTE);
  assert.deepEqual([short.timed.length, short.buckets[1].deliveries.length], [1, 0]);
});

test("attempts, tickets and gaps are counted apart", () => {
  const first = attempt("EX-90", "delivered");
  const second = attempt("EX-90", "delivered", { movedAt: iso(START) });
  const closed = attempt("EX-91", "closed");
  const research = attempt("EX-92", "delivered", { kind: "research" });
  const unknownStart = attempt("EX-93", "delivered", { startedAt: "not a time" });
  const reversed = attempt("EX-94", "delivered", { movedAt: iso(START - 1) });
  const attempts = [
    first,
    second,
    closed,
    research,
    attempt("EX-95", "failed"),
    attempt("EX-96", "cancelled"),
    unknownStart,
    reversed,
    attempt("EX-97", "delivered", { movedAt: "not a time" }),
    attempt("EX-98", "a_later_status"),
  ];
  const found = statistics(attempts, { older: true });
  assert.deepEqual(ids(found.deliveries), ids([first, second, closed, research, unknownStart, reversed]));
  assert.deepEqual(ids(found.timed), ids([first, second, closed, research]));
  assert.deepEqual(durations(found.deliveries), [MINUTE, 0, MINUTE, MINUTE, undefined, undefined]);
  assert.equal(found.deliveries.filter((delivery) => "durationMs" in delivery).length, 4);
  assert.deepEqual([found.untimed, found.tickets], [2, 5]);
  assert.deepEqual(found.coverage, { undated: 1, unknown: 1, older: true, asOf: "2030-01-16T15:00:00Z" });
});

test("a comparison gives the signed difference of the medians and the change against the previous one", () => {
  assert.deepEqual(comparisonOf(five(15 * SECOND), five(10 * SECOND)), { differenceMs: 5 * SECOND, percent: 50 });
  assert.deepEqual(comparisonOf(five(5 * SECOND), five(10 * SECOND)), { differenceMs: -5 * SECOND, percent: -50 });
  assert.deepEqual(comparisonOf(five(10 * SECOND), five(0)), { differenceMs: 10 * SECOND });
});

// Why: a trend from a small or incomplete sample would claim more than is known.
test("a small or incomplete sample gives no comparison, and keeps its own coverage", () => {
  const complete = five(MINUTE);
  const attempts = [1, 2, 3, 4, 5].map(() => took(MINUTE));
  const incomplete = [
    lasting(1, 2, 3, 4),
    statistics(attempts, { older: true }),
    statistics([...attempts, attempt("EX-80", "delivered", { movedAt: "not a time" })]),
    statistics([...attempts, took(-1)]),
  ];
  for (const sample of incomplete) {
    assert.equal(comparisonOf(sample, complete), undefined);
    assert.equal(comparisonOf(complete, sample), undefined);
  }
  assert.deepEqual(
    incomplete.map(({ medianMs, coverage, untimed }) => [medianMs, coverage.older, coverage.undated, untimed]),
    [
      [2.5, false, 0, 0],
      [MINUTE, true, 0, 0],
      [MINUTE, false, 1, 0],
      [MINUTE, false, 0, 1],
    ],
  );
});

test("the inputs keep their order", () => {
  const attempts = [took(3), took(1), took(2)];
  const cohort = endsIn({ asOf: "2030-01-16T15:00:00Z", attempts, older: false, spend: null }, PERIOD);
  const before = structuredClone(cohort);
  const found = statisticsOf(cohort);
  const kept = structuredClone(found);
  comparisonOf(found, found);
  assert.deepEqual(cohort, before);
  assert.deepEqual(found, kept);
  assert.deepEqual(durations(found.deliveries), [3, 1, 2]);
  assert.deepEqual(durations(found.timed), [3, 1, 2]);
});
