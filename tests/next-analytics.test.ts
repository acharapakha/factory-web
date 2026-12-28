import assert from "node:assert/strict";
import { test } from "node:test";
import { weekOf } from "../src/page/delivery.ts";
import { report, selection } from "../src/page/next/analytics/model.ts";
import type { Attempt, Numbers } from "../src/reads.ts";
import { BASE_NOW, itemRow, sampleBoard } from "./examples.ts";

const now = Date.parse("2030-01-15T12:00Z");
const asOf = new Date(now).toISOString();
const day = 86400000;
function attempt(i: number, minutes: number, status = "delivered"): Attempt {
  const at = now - i * day;
  return {
    itemId: `item-${i}`,
    ticket: "TICKET-12",
    startedAt: new Date(at - minutes * 60000).toISOString(),
    movedAt: new Date(at).toISOString(),
    status,
  };
}
const attempts = Array.from({ length: 14 }, (_, i) => attempt(i, i >= 7 ? 40 : ([14, 15, 20, 30, 10, 26, 19][i] ?? 0)));
function read(extra: Partial<Numbers> = {}, old = false) {
  const options = selection({}, now);
  assert.ok(options);
  return report({ attempts, spend: null, asOf, older: false, ...extra }, options, old);
}

// Why: a pasted address can carry impossible dates or an interval from a different range.
test("UTC range choices keep their valid intervals and reject invalid dates", () => {
  const custom = { range: "custom", from: "2030-01-01", to: "2030-01-02", interval: "six" };
  assert.deepEqual(selection(custom, now)?.choices, custom);
  assert.equal(selection({ ...custom, to: "2030-02-31" }, now), undefined);
  assert.equal(selection({ ...custom, to: "2030-04-01" }, now), undefined);
  assert.equal(selection({ range: "1", interval: "week" }, now)?.step, "hour");
  assert.equal(selection({ range: "90", interval: "hour" }, now)?.step, "week");
  assert.equal(selection({ range: "30", interval: "week" }, now)?.step, "week");
});

// Why: retries, failures and exact bucket edges must lead back to the right attempts.
test("the figures, bins and named failures have the same contributors", () => {
  const failed = { ...attempt(1, 1, "failed"), itemId: "failed", endReason: "ci_failed:test" };
  const data = read({
    attempts: [
      ...attempts,
      failed,
      { ...failed, itemId: "other", endReason: "ci_failed:build" },
      { ...attempt(2, 1, "cancelled"), itemId: "cancelled" },
    ],
  });
  assert.equal(data.values.tickets.value, "1");
  assert.equal(data.values.tickets.rows.length, 7);
  assert.deepEqual(
    data.buckets.map((b) => b.rows.map((r) => r.attempt.itemId)),
    [["item-0", "item-4"], ["item-1", "item-6"], ["item-2", "item-5"], ["item-3"]],
  );
  assert.equal(data.values.longest?.rows[0]?.attempt.itemId, "item-3");
  assert.equal(data.values.p90?.value, "30m 0s");
  assert.equal(data.columns[4]?.groups[2]?.value, "1");
  assert.deepEqual(data.drills.get("failed-5")?.rows, data.failures[0]?.rows);
  assert.equal(data.failures[0]?.value, "2");
  assert.equal(data.trend?.rows.length, 14);
  assert.equal(data.previous?.median?.value, "40m 0s");
});

// Why: a status outside the known vocabulary can hide a delivery in either window.
test("a trend requires two comparable periods and a current answer", () => {
  assert.equal(read().trend?.value, "53% faster");
  assert.equal(read({}, true).trend, undefined);
  assert.equal(read({ older: true }).previous, undefined);
  for (const i of [1, 8])
    assert.equal(read({ attempts: [...attempts, { ...attempt(i, 20, "later"), itemId: "extra" }] }).trend, undefined);
  const small = read({ attempts: attempts.slice(3) });
  assert.equal(small.trend, undefined);
  assert.equal(small.values.p90, undefined);
  assert.equal(read({ attempts: attempts.slice(0, 10) }).trend, undefined);
});

// Why: the project total can include open and earlier attempts. Token strings may exceed Number precision.
test("only reported usage and priced starts contribute, preserving bounds and gaps", () => {
  const cost = { usd: "1.01", atMost: false, unpriced: 0 };
  const tries = attempts.map(({ itemId }) => ({ itemId, cost, tokens: "1", gaps: 0 }));
  const spend = { priceListDate: "2030-01-01", tickets: [{ ticket: "TICKET-12", tries, total: cost }] };
  const complete = read({ spend });
  assert.equal(complete.values.cost?.value, "$7.07");
  assert.equal(complete.previous?.tokens?.value, "7");
  tries[0] = { itemId: "item-0", cost, tokens: "9007199254740993", gaps: 1 };
  const partial = read({
    spend: {
      ...spend,
      tickets: [{ ticket: "TICKET-12", total: cost, tries: tries.slice(2) }],
      unlinked: [tries[0], { itemId: "item-1", cost: { ...cost, usd: null }, tokens: null }],
    },
  });
  assert.equal(partial.values.tokens?.value, "9,007,199,254,740,998");
  assert.equal(partial.values.cost?.value, "at least $6.06");
  assert.equal(partial.values.cost?.rows.length, 6);
  assert.equal(partial.previous?.tokens, undefined);
  assert.equal(partial.previous?.cost, undefined);
  assert.equal(read().values.cost, undefined);
});

// Why: crossing UTC midnight changes the strip even in a browser on the previous local day.
test("Overview marks the partial week and leaves out older endings", () => {
  const items = [0, 7].map((i) => itemRow(`item-${i}`, "TICKET-12", undefined, "closed", { minutesAgo: i * 1440 + 1 }));
  assert.deepEqual(weekOf({ ...sampleBoard({ asOf: new Date(BASE_NOW).toISOString() }), items, older: true }), {
    count: 1,
    medianMs: 1500000,
    partial: true,
  });
});
