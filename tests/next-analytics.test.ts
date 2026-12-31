import assert from "node:assert/strict";
import { test } from "node:test";
import { weekOf } from "../src/page/delivery.ts";
import { report, selection, weekCost } from "../src/page/next/analytics/model.ts";
import type { Attempt, Cost, Numbers } from "../src/reads.ts";
import { BASE_NOW, itemRow, sampleBoard } from "./examples.ts";

// The addresses below hold instants, so the zone is fixed. The periods have tests of their own in another one.
process.env.TZ = "UTC";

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
function read(extra: Partial<Numbers> = {}, old = false, choices: Record<string, string> = {}) {
  const options = selection(choices, Date.parse(extra.asOf ?? asOf));
  assert.ok(options);
  return report({ attempts, spend: null, asOf, older: false, ...extra }, options, old);
}

// Why: a pasted address can carry impossible dates or an interval from a different range.
test("range choices keep their valid intervals and reject invalid dates", () => {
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
  assert.deepEqual(data.drills.get(`failed-${Date.parse("2030-01-14T00:00Z")}`)?.rows, data.failures[0]?.rows);
  assert.equal(data.failures[0]?.value, "2");
  assert.equal(data.trend?.rows.length, 14);
  assert.equal(data.previous?.median?.value, "40m 0s");
});

// Why: the same address must survive another failure or midnight without changing its meaning.
test("reason codes and interval starts identify the same attempts after refresh", () => {
  const failed = { ...attempt(1, 1, "failed"), endReason: "ci_failed:test" };
  const initial = read({ attempts: [failed] });
  const reason = initial.failures[0]?.id;
  assert.equal(reason, "failure-ci_failed");
  const next = read({
    attempts: [{ ...failed, itemId: "new", endReason: "ci_failed:build" }, failed],
    asOf: "2030-01-16T00:01Z",
  });
  assert.equal(next.drills.get(reason)?.value, "2");
  const start = Date.parse("2030-01-14T00:00Z");
  for (const prefix of ["bin", "failed"]) {
    const id = `${prefix}-${start}`;
    assert.equal(initial.drills.get(id)?.label, next.drills.get(id)?.label);
    assert.equal(next.drills.get(id)?.value, "2");
    const expired = `${prefix}-${start - 5 * day}`;
    assert.ok(initial.drills.has(expired));
    assert.equal(next.drills.has(expired), false);
    assert.equal(next.drills.has(`${prefix}-5`), false);
  }
  const hourly = read({}, false, { range: "1" });
  // Every answer moves the last 24 hours. An open list and the focus must stay with their bar.
  const moved = read({ asOf: "2030-01-15T12:00:30Z" }, false, { range: "1" });
  assert.deepEqual([...moved.drills.keys()], [...hourly.drills.keys()]);
});

test("slower medians are orange and faster medians are green", () => {
  const slower = read({ attempts: attempts.map((_, i) => attempt(i, i < 7 ? 30 : 20)) });
  assert.equal(slower.trend?.value, "50% slower");
  assert.equal(slower.tone, "orange");
  assert.equal(read().tone, "green");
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

const cost = { usd: "1.01", atMost: false, unpriced: 0 };
const tries = attempts.map(({ itemId }) => ({ itemId, cost, tokens: "1", gaps: 0 }));
const spend = { priceListDate: "2030-01-01", tickets: [{ ticket: "TICKET-12", tries, total: cost }] };
const week = { range: "custom", from: "2030-01-09", to: "2030-01-15" };
const midnight = "2030-01-16T00:00Z";

test("a takeover contributes no delivery time or cost to the factory totals", () => {
  const delivered = attempt(0, 14);
  const taken = attempt(1, 180, "taken_over");
  const { values } = read({ attempts: [delivered, taken], spend });
  assert.equal(values.taken_over.value, "1");
  assert.equal(values.delivered.value, "1");
  assert.equal(values.median?.value, "14m 0s");
  assert.equal(values.cost?.value, "$1.01");
});

// Why: equal daily output looks like a drop when the last day has barely started.
test("only completed periods compare totals, including the rolling 24 hours", () => {
  for (const choices of [{ range: "7" }, week, { ...week, from: "2030-01-10", to: "2030-01-16" }]) {
    const open = read({ spend }, false, choices);
    assert.ok(open.trend);
    assert.ok(open.previous?.median);
    assert.deepEqual(
      [...open.drills.keys()].filter((id) => id.startsWith("previous-")),
      ["previous-median"],
    );
    for (const key of ["delivered", "tickets", "failed", "cancelled", "tokens", "cost"] as const)
      assert.equal(open.previous?.[key], undefined);
  }
  for (const days of [30, 90]) {
    const open = read({ attempts: Array.from({ length: days * 2 }, (_, i) => attempt(i, 20)) }, false, {
      range: String(days),
    });
    assert.ok(open.previous?.median);
    assert.equal(open.previous?.delivered, undefined);
  }
  const hours = attempts.map((a, i) => ({
    ...a,
    movedAt: new Date(now - i * 4 * 3600000).toISOString(),
    startedAt: new Date(now - i * 4 * 3600000 - 60000).toISOString(),
  }));
  const rolling = read({ attempts: hours, spend }, false, { range: "1" });
  assert.equal(rolling.previous?.delivered?.value, "6");
  assert.equal(rolling.previous?.tokens?.value, "6");
  assert.equal(rolling.previous?.cost?.value, "$6.06");
  const closed = read({ spend, asOf: midnight }, false, week);
  assert.equal(closed.previous?.delivered?.value, "7");
  assert.equal(closed.previous?.cost?.value, "$7.07");
});

test("a gap alone makes the token count a lower bound and prevents a comparison", () => {
  const partial = read(
    {
      asOf: midnight,
      spend: {
        ...spend,
        unlinked: [{ itemId: "item-0", cost, tokens: "1", gaps: 2 }],
        tickets: [{ ticket: "TICKET-12", total: cost, tries: tries.slice(1) }],
      },
    },
    false,
    week,
  );
  assert.equal(partial.partial, true);
  assert.equal(partial.values.tokens?.value, "At least 7");
  assert.equal(partial.previous?.tokens, undefined);
  assert.equal(partial.previous?.cost?.value, "$7.07");
});

// Why: the project total can include open and earlier attempts. Token strings may exceed Number precision.
test("only reported usage and priced starts contribute, preserving bounds and gaps", () => {
  const complete = read({ spend, asOf: midnight }, false, week);
  assert.equal(complete.values.cost?.value, "$7.07");
  assert.equal(complete.previous?.tokens?.value, "7");
  const large = { itemId: "item-0", cost, tokens: "9007199254740993", gaps: 1 };
  const partial = read(
    {
      asOf: midnight,
      spend: {
        ...spend,
        tickets: [{ ticket: "TICKET-12", total: cost, tries: tries.slice(2) }],
        unlinked: [large, { itemId: "item-1", cost: { ...cost, usd: null }, tokens: null }],
      },
    },
    false,
    week,
  );
  assert.equal(partial.values.tokens?.value, "At least 9,007,199,254,740,998");
  assert.equal(partial.values.cost?.value, "at least $6.06");
  assert.equal(partial.values.cost?.rows.length, 6);
  assert.equal(partial.previous?.tokens, undefined);
  assert.equal(partial.previous?.cost, undefined);
  assert.equal(read().values.cost, undefined);
});

// Why: two pages with different sums for the same days would make both worthless.
test("the week's cost on Overview is the one in Analytics and says why it isn't whole", () => {
  const same = (extra: Partial<Numbers>, value: string, gaps?: string, atMost = false) => {
    assert.equal(read({ spend, ...extra }).values.cost?.value, value);
    assert.deepEqual(weekCost({ attempts, spend, asOf, older: false, ...extra }), {
      text: `Estimated cost ${value}`,
      ...(gaps && { gaps }),
      atMost,
    });
  };
  const first = (extra: Partial<Cost>) => ({
    spend: { ...spend, unlinked: [{ itemId: "item-0", cost: { ...cost, ...extra } }] },
  });
  same({}, "$7.07");
  same({ older: true }, "at least $7.07", "Older starts weren’t read");
  same(first({ usd: null }), "at least $6.06", "Some prices are missing");
  same(first({ atMost: true }), "at most $7.07", undefined, true);
  const { movedAt: _, ...undated } = { ...attempt(0, 1), itemId: "undated" };
  same({ attempts: [...attempts, undated] }, "at least $7.07", "Some end times are missing");
  const odd = { ...attempt(0, 1, "new_status"), itemId: "odd" };
  same({ attempts: [...attempts, odd] }, "at least $7.07", "Some states are unknown");
  assert.equal(weekCost({ attempts, spend: null, asOf, older: false }).text, "Cost unknown · Prices unavailable");
  assert.equal(
    weekCost({ attempts: [], spend, asOf, older: false }).text,
    "Cost unknown · No finished attempt has a price",
  );
});

test("Overview marks the partial week and leaves out older endings", () => {
  const items = [0, 7].map((i) => itemRow(`item-${i}`, "TICKET-12", undefined, "closed", { minutesAgo: i * 1440 + 1 }));
  assert.deepEqual(weekOf({ ...sampleBoard({ asOf: new Date(BASE_NOW).toISOString() }), items, older: true }), {
    count: 1,
    medianMs: 1500000,
    partial: true,
  });
});

// Why: failed and cancelled attempts cost money too, so the strip must stay without a delivery.
test("Overview keeps the week when nothing was delivered", () => {
  const items = [itemRow("item-0", "TICKET-12", undefined, "failed", { minutesAgo: 1 })];
  assert.deepEqual(weekOf({ ...sampleBoard(), items }), { count: 0, medianMs: undefined, partial: false });
});

test("Overview marks the strip Partial when a delivery has no end time", () => {
  const known = itemRow("timed", "TICKET-12", undefined, "closed");
  const other = itemRow("undated", "TICKET-12", undefined, "delivered");
  const { lastTransitionAt: _, ...status } = other.status;
  const board = sampleBoard();
  assert.equal(weekOf({ ...board, items: [known] }).partial, false);
  assert.deepEqual(weekOf({ ...board, items: [known, { ...other, status }] }), {
    count: 1,
    medianMs: 1500000,
    partial: true,
  });
});
