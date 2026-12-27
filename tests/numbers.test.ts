// What the numbers of a project say, and when they are asked for.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import workList from "@acharapakha/factory-client/examples/work/WorkList/two-items.json" with { type: "json" };
import { type Attempt, type Cost, createBoardController, type Numbers, scenarioSource } from "../src/page/client.ts";
import { figuresOf, usd } from "../src/page/numbers.ts";
import { boardReads } from "../src/reads.ts";
import { BASE_NOW, fakeClock, sampleBoard } from "./examples.ts";

// A Wednesday at noon, where the test runs.
const NOW = new Date(2030, 0, 16, 12).getTime();
const day = (date: number, hour = 12) => new Date(2030, 0, date, hour).toISOString();
let made = 0;
const attempt = (ticket: string, status: string, extra: Partial<Attempt> = {}): Attempt => ({
  itemId: `item-${++made}`,
  ticket,
  startedAt: day(3),
  movedAt: day(15),
  status,
  kind: "ticket_with_review",
  ...extra,
});
const untimed = (ticket: string, status: string, startedAt: string): Attempt => {
  const { movedAt: _, ...rest } = attempt(ticket, status, { startedAt });
  return rest;
};
const cost = (usd: string | null, extra: Partial<Cost> = {}): Cost => ({ usd, atMost: false, unpriced: 0, ...extra });
const numbers = (attempts: readonly Attempt[], extra: Partial<Numbers> = {}): Numbers => ({
  asOf: day(16),
  attempts,
  older: false,
  spend: null,
  ...extra,
});

// Why: a number that counts too much or too little is worse than none, and nobody would notice it.
test("each ended attempt counts on the day of its end, and one without a time is named instead", () => {
  const attempts = [
    attempt("EX-1", "running"),
    attempt("EX-2", "delivered", { movedAt: day(16, 1) }),
    attempt("EX-2", "failed", { movedAt: day(3, 0) }),
    attempt("EX-3", "closed", { movedAt: day(15, 23) }),
    attempt("EX-4", "cancelled", { movedAt: day(2, 23) }),
    untimed("EX-5", "failed", day(10)),
    untimed("EX-6", "delivered", day(10)),
  ];
  const days = figuresOf(numbers(attempts), "days", NOW);
  assert.equal(days.period, "3 Jan to 16 Jan");
  assert.deepEqual(
    days.columns.filter(({ total }) => total > 0).map(({ label, delivered, failed }) => [label, delivered, failed]),
    [
      ["3 Jan", 0, 1],
      ["10 Jan", 0, 1],
      ["15 Jan", 1, 0],
      ["16 Jan", 1, 0],
    ],
  );
  assert.deepEqual(days.ends, { delivered: 2, failed: 2, cancelled: 0 });
  assert.deepEqual([days.attempts, days.tickets, days.undated], [4, 3, 1]);

  const weeks = figuresOf(numbers(attempts), "weeks", NOW);
  assert.deepEqual(
    weeks.columns.slice(-3).map(({ label, total }) => [label, total]),
    [
      ["31 Dec", 2],
      ["7 Jan", 1],
      ["14 Jan", 2],
    ],
  );
  assert.equal(weeks.columns.length, 8);
});

// Why: a list that was cut off can miss ends of the period, and then every count is too low.
test("a period is partial only when attempts that weren't read can belong to it", () => {
  const partial = (startedAt: string, older: boolean) =>
    figuresOf(numbers([attempt("EX-1", "delivered", { startedAt })], { older }), "days", NOW).partial;
  assert.deepEqual([partial(day(3), true), partial(day(3), false), partial(day(1), true)], [true, false, false]);
});

// Why: the owner judges the quality of the work by this share. What can't be told must not look flawless.
test("a change without a return went through each stage once, and an unknown one is not counted as such", () => {
  const { changes } = figuresOf(
    numbers([
      attempt("EX-1", "delivered", { entries: 3 }),
      attempt("EX-2", "delivered", { entries: 5 }),
      attempt("EX-3", "delivered", { entries: 2, kind: "ticket_without_validation" }),
      attempt("EX-4", "delivered", { entries: 3, kind: "ticket_without_validation" }),
      attempt("EX-5", "delivered"),
      attempt("EX-6", "delivered", { entries: 2 }),
      attempt("EX-7", "delivered", { entries: 3, kind: "a_new_kind" }),
      attempt("EX-8", "delivered", { entries: 2, kind: "research" }),
      attempt("EX-9", "failed", { entries: 3 }),
    ]),
    "days",
    NOW,
  );
  assert.deepEqual(changes, { straight: 2, returned: 2, unknown: 3 });
});

// Why: a missing price that counts as zero makes the work look cheaper than it is.
test("the cost of a ticket holds all its attempts, and says when a part has no price", () => {
  const first = attempt("EX-1", "failed", { movedAt: day(1) });
  const second = attempt("EX-1", "delivered");
  const third = attempt("EX-2", "delivered");
  const fourth = attempt("EX-3", "delivered");
  const lost = attempt("EX-4", "failed");
  const cancelled = attempt("EX-5", "cancelled");
  const { costs } = figuresOf(
    numbers([cancelled, lost, fourth, third, second, first], {
      spend: {
        priceListDate: "2030-01-01",
        tickets: [
          {
            ticket: "EX-1",
            tries: [
              { itemId: second.itemId, cost: cost("2.10") },
              { itemId: first.itemId, cost: cost("0.95", { unpriced: 1 }) },
            ],
          },
          { ticket: "EX-2", tries: [{ itemId: third.itemId, cost: cost("5.00", { atMost: true }) }] },
          { ticket: "EX-3", tries: [{ itemId: fourth.itemId, cost: cost(null, { unpriced: 2 }) }] },
          { ticket: "EX-4", tries: [{ itemId: lost.itemId, cost: cost("1.00") }] },
        ],
      },
    }),
    "days",
    NOW,
  );
  assert.ok(costs?.median && costs.lost);
  assert.deepEqual(
    costs.tickets.map(({ ticket, delivering, others, total }) => [
      ticket,
      delivering && usd(delivering),
      others && usd(others),
      usd(total),
    ]),
    [
      ["EX-2", "at most $5.00", undefined, "at most $5.00"],
      ["EX-1", "$2.10", "at least $0.95", "at least $3.05"],
    ],
  );
  assert.equal(costs.unpriced, 1);
  assert.equal(usd(costs.median), "about $4.03");
  assert.deepEqual([usd(costs.lost), costs.lostPriced], ["at least $1.00", 1]);
  assert.equal(figuresOf(numbers([second]), "days", NOW).costs, undefined);
});

test("reasons are counted without what they name after the colon, the most frequent first", () => {
  const failed = (endReason?: string) => attempt("EX-1", "failed", { ...(endReason !== undefined && { endReason }) });
  const { reasons } = figuresOf(
    numbers([failed("rejected"), failed("ci_failed:lint"), failed("ci_failed:test"), failed()]),
    "days",
    NOW,
  );
  assert.deepEqual(
    reasons.map(({ code, count }) => [code, count]),
    [
      ["ci_failed", 2],
      ["", 1],
      ["rejected", 1],
    ],
  );
});

const flush = async () => {
  for (let i = 0; i < 5; i += 1) await setImmediate();
};

// Why: this read goes through all tickets, so it must run only for somebody who looks at it.
test("the numbers are asked for only while their page is open and in sight, and stay when an answer fails", async () => {
  const clock = fakeClock();
  const source = scenarioSource({ initial: { board: sampleBoard(), numbers: numbers([]) }, now: BASE_NOW });
  const controller = createBoardController(source, clock);
  const asked = () => source.reads.filter(({ kind }) => kind === "numbers").length;
  controller.start();
  await flush();
  await clock.tick(120_000);
  assert.equal(asked(), 0);
  controller.setNumbersOpen(true);
  await flush();
  assert.equal(controller.getSnapshot().numbers.state, "read");
  source.update({ numbers: { ok: false, problem: "no_answer" } }, false);
  await clock.tick(60_000);
  await flush();
  assert.equal(asked(), 2);
  const { numbers: counted } = controller.getSnapshot();
  assert.ok(counted.state === "read" && counted.failed);
  controller.setVisible(false);
  await clock.tick(180_000);
  const hidden = asked();
  assert.ok(hidden <= 3);
  controller.setVisible(true);
  await flush();
  assert.equal(asked(), hidden + 1);
  controller.setNumbersOpen(false);
  await clock.tick(180_000);
  assert.equal(asked(), hidden + 1);
  assert.equal(controller.getSnapshot().numbers.state, "closed");
});

// Why: a page of the list left out would make every number too small.
test("the server reads the list to its end, once for all tabs, and goes on without the costs", async (t) => {
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    paths.push(`${url.pathname.split("/").at(-1)}${url.search}`);
    const headers = { "Cache-Control": "no-store" };
    if (!url.pathname.endsWith("/work")) return new Response("", { status: 500 });
    const [item] = workList.value.items;
    const second = url.searchParams.has("cursor");
    return Response.json({ projectId: "proj-1", items: [item], ...(!second && { next: "more" }) }, { headers });
  });
  t.mock.method(console, "error", () => {});
  const reads = boardReads({ baseUrl: "http://127.0.0.1:1", token: "t".repeat(43), projectId: "proj-1" }, 0);
  const [first, second] = await Promise.all([reads.numbers(), reads.numbers()]);
  assert.equal(first, second);
  assert.deepEqual([first.attempts.length, first.older, first.spend], [2, false, null]);
  assert.deepEqual(paths.slice(0, 2), ["work?limit=100", "work?limit=100&cursor=more"]);
  const count = paths.length;
  clock = 59_000;
  await reads.numbers();
  assert.equal(paths.length, count);
  clock = 61_000;
  await reads.numbers();
  assert.ok(paths.length > count);
});
