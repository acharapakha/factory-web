// Which time a period spans, and which work ended in it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { endsIn, intervalsOf, type Period, periodsOf, type Range } from "../src/page/periods.ts";
import type { Attempt, Numbers } from "../src/reads.ts";

// A zone with daylight saving: a day where the browser is can have 23 or 25 hours.
process.env.TZ = "Europe/Berlin";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const utc = (text: string) => Date.parse(`${text}Z`);
const local = (date: string) => new Date(`${date}T00:00:00`).getTime();
const NOW = utc("2030-01-16T15:30:00.123");
const iso = ({ from, until }: Period) => [new Date(from).toISOString(), new Date(until).toISOString()];
const periods = (range: Range, now = NOW) => {
  const found = periodsOf(range, now);
  assert.ok(found);
  return found;
};

let made = 0;
const attempt = (ticket: string, status: string, extra: Partial<Attempt> = {}): Attempt => ({
  itemId: `item-${++made}`,
  ticket,
  startedAt: "2030-01-03T12:00:00Z",
  movedAt: "2030-01-15T12:00:00Z",
  status,
  ...extra,
});
const untimed = (ticket: string, status: string, extra: Partial<Attempt> = {}): Attempt => {
  const { movedAt: _, ...rest } = attempt(ticket, status, extra);
  return rest;
};
const numbers = (attempts: readonly Attempt[], extra: Partial<Numbers> = {}): Numbers => ({
  asOf: "2030-01-16T15:00:00Z",
  attempts,
  older: false,
  spend: null,
  ...extra,
});
const tickets = (attempts: readonly Attempt[], period: Period) =>
  endsIn(numbers(attempts), period).completions.map(({ attempt }) => attempt.ticket);

// Why: a comparison of two lengths of time says nothing.
test("a rolling day spans 24 hours, several days span local days, and the period before has as many", () => {
  const day = periods(1);
  assert.deepEqual(day.current, { from: NOW + 1 - DAY, until: NOW + 1 });
  assert.deepEqual(day.previous, { from: NOW + 1 - 2 * DAY, until: NOW + 1 - DAY });
  for (const [range, from, before] of [
    [7, "2030-01-10", "2030-01-03"],
    [30, "2029-12-18", "2029-11-18"],
    [90, "2029-10-19", "2029-07-21"],
  ] as const) {
    const { current, previous } = periods(range);
    assert.deepEqual(current, { from: local(from), until: utc("2030-01-16T23:00:00") });
    assert.deepEqual(previous, { from: local(before), until: current.from });
  }
  assert.equal(periods(7, utc("2030-01-15T23:00:00")).current.until, utc("2030-01-16T23:00:00"));
});

// Why: the owner picks dates, and another period than the chosen one would mislead.
test("chosen dates are both included, and dates that don't exist or don't fit are refused", () => {
  const one = periods({ from: "2030-01-05", to: "2030-01-05" });
  assert.deepEqual(iso(one.current), ["2030-01-04T23:00:00.000Z", "2030-01-05T23:00:00.000Z"]);
  assert.deepEqual(iso(one.previous), ["2030-01-03T23:00:00.000Z", "2030-01-04T23:00:00.000Z"]);
  const last = attempt("EX-1", "delivered", { movedAt: "2030-01-05T22:59:59.999Z" });
  assert.deepEqual(tickets([last], one.current), ["EX-1"]);

  for (const [from, to, hours, before] of [
    ["2028-02-28", "2028-03-01", 72, "2028-02-25"],
    ["2030-01-31", "2030-02-01", 48, "2030-01-29"],
    ["2030-03-31", "2030-03-31", 23, "2030-03-30"],
    ["2030-10-27", "2030-10-27", 25, "2030-10-26"],
    ["2030-01-01", "2030-03-31", 90 * 24 - 1, "2029-10-03"],
  ] as const) {
    const { current, previous } = periods({ from, to });
    assert.equal(current.from, local(from));
    assert.equal(current.until - current.from, hours * HOUR);
    assert.deepEqual(previous, { from: local(before), until: current.from });
  }

  for (const [from, to] of [
    ["2030-02-29", "2030-03-01"],
    ["2030-04-01", "2030-04-31"],
    ["2030-13-01", "2030-13-02"],
    ["2030-1-05", "2030-01-06"],
    ["2030-01-05", "2030-01-06T00:00:00Z"],
    ["", "2030-01-06"],
    ["2030-01-06", "2030-01-05"],
    ["2030-01-01", "2030-04-01"],
  ] as const)
    assert.equal(periodsOf({ from, to }, NOW), undefined, `${from} to ${to}`);
  for (const now of [Number.NaN, Number.POSITIVE_INFINITY, 9e15])
    for (const range of [1, 7, { from: "2030-01-05", to: "2030-01-05" }] as const)
      assert.equal(periodsOf(range, now), undefined);
});

// Why: work counted twice or in the wrong period turns a comparison around.
test("an end counts once, in the period that holds it, however early its start was", () => {
  const { current, previous } = periods(7);
  const attempts = [
    attempt("EX-1", "delivered", { movedAt: new Date(current.from).toISOString() }),
    attempt("EX-2", "closed", { startedAt: "2029-11-01T00:00:00Z" }),
    attempt("EX-3", "running", { startedAt: "2030-01-15T00:00:00Z" }),
    attempt("EX-4", "failed", { movedAt: new Date(current.from - 1).toISOString() }),
    attempt("EX-5", "cancelled", { movedAt: new Date(current.until).toISOString() }),
  ];
  const found = endsIn(numbers(attempts), current);
  assert.deepEqual(
    found.completions.map(({ attempt, end, at }) => [attempt, end, at]),
    [
      [attempts[0], "delivered", current.from],
      [attempts[1], "delivered", utc("2030-01-15T12:00:00")],
    ],
  );
  assert.deepEqual([found.undated, found.unknown, found.older, found.asOf], [0, 0, false, "2030-01-16T15:00:00Z"]);
  assert.deepEqual(tickets(attempts, previous), ["EX-4"]);

  const atClock = attempt("EX-6", "delivered", { movedAt: new Date(NOW).toISOString() });
  assert.deepEqual(tickets([atClock], periods(1).current), ["EX-6"]);
});

test("a start that failed before its first stage ended when it began", () => {
  const startedAt = "2030-01-15T08:00:00Z";
  const found = endsIn(numbers([untimed("EX-1", "failed", { startedAt })]), periods(7).current);
  assert.deepEqual(
    found.completions.map(({ end, at }) => [end, at]),
    [["failed", Date.parse(startedAt)]],
  );
  assert.equal(found.undated, 0);
});

// Why: what can't be told must not look like nothing.
test("an end without a readable time, an unknown status and omitted starts stay visible", () => {
  const attempts = [
    untimed("EX-1", "failed", { entries: 2 }),
    untimed("EX-2", "delivered"),
    untimed("EX-3", "cancelled"),
    attempt("EX-4", "closed", { movedAt: "not a time" }),
    attempt("EX-5", "failed", { movedAt: "not a time" }),
    attempt("EX-6", "unknown"),
    attempt("EX-7", "a_later_status"),
    untimed("EX-8", "running"),
    attempt("EX-9", "paused"),
  ];
  const { current, previous } = periods(7);
  for (const period of [current, previous]) {
    const found = endsIn(numbers(attempts, { older: true }), period);
    assert.deepEqual([found.completions.length, found.undated, found.unknown, found.older], [0, 5, 2, true]);
  }
});

// Why: a gap or an overlap would lose work or count it twice.
test("intervals cover a period exactly once, and those before have the same boundaries", () => {
  const { current, previous } = periods(30);
  for (const [interval, step, count] of [
    ["hour", HOUR, 720],
    ["six", 6 * HOUR, 120],
    ["day", DAY, 30],
    ["week", 7 * DAY, 5],
  ] as const) {
    const parts = intervalsOf(current, interval);
    assert.equal(parts.length, count);
    assert.equal(parts[0]?.from, current.from);
    assert.equal(parts.at(-1)?.until, current.until);
    for (const [index, { from, until }] of parts.entries()) {
      assert.equal(from, current.from + index * step);
      assert.equal(until, Math.min(from + step, current.until));
    }
    assert.deepEqual(
      intervalsOf(previous, interval),
      parts.map(({ from, until }) => ({ from: from - 30 * DAY, until: until - 30 * DAY })),
    );
  }
  const short = intervalsOf(current, "week").at(-1);
  assert.equal(short && short.until - short.from, 2 * DAY);
  assert.equal(intervalsOf(periods(1).current, "hour").length, 24);
  // The clocks change on 31 March, and each bar still holds one day of the calendar.
  assert.deepEqual(
    intervalsOf(periods({ from: "2030-03-30", to: "2030-04-01" }).current, "day"),
    ["2030-03-30", "2030-03-31", "2030-04-01"].map((date, i, all) => ({
      from: local(date),
      until: local(all[i + 1] ?? "2030-04-02"),
    })),
  );
});
