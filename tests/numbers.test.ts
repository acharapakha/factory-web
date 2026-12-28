// What the numbers of a project say, and when they are asked for.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import projectSpend from "@acharapakha/factory-client/examples/usage/ProjectSpend/estimate.json" with { type: "json" };
import workList from "@acharapakha/factory-client/examples/work/WorkList/two-items.json" with { type: "json" };
import waiting from "@acharapakha/factory-client/examples/work/WorkStatus/waiting.json" with { type: "json" };
import { type Attempt, type Cost, createBoardController, type Numbers, scenarioSource } from "../src/page/client.ts";
import { attemptCost, figuresOf, numbersAreOld, usd } from "../src/page/numbers.ts";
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
    { ...untimed("EX-7", "failed", day(10)), entries: 2 },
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
  assert.deepEqual([days.attempts, days.tickets, days.undated], [4, 3, 2]);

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
            // The factory adds before it rounds, so its sum can be a cent off.
            total: cost("3.06", { unpriced: 1 }),
            tries: [
              { itemId: second.itemId, cost: cost("2.10") },
              { itemId: first.itemId, cost: cost("0.95", { unpriced: 1 }) },
            ],
          },
          {
            ticket: "EX-2",
            total: cost("5.00", { atMost: true }),
            tries: [{ itemId: third.itemId, cost: cost("5.00", { atMost: true }) }],
          },
          {
            ticket: "EX-3",
            total: cost(null, { unpriced: 2 }),
            tries: [{ itemId: fourth.itemId, cost: cost(null, { unpriced: 2 }) }],
          },
          { ticket: "EX-4", total: cost("1.00"), tries: [{ itemId: lost.itemId, cost: cost("1.00") }] },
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
      ["EX-1", "$2.10", "at least $0.95", "at least $3.06"],
    ],
  );
  assert.equal(costs.unpriced, 1);
  assert.equal(usd(costs.median), "about $4.03");
  assert.deepEqual([usd(costs.lost), costs.lostPriced], ["at least $1.00", 1]);
  assert.equal(figuresOf(numbers([second]), "days", NOW).costs, undefined);
});

// Why: an owner reads from these times whether the work gets faster, so a wrong one would mislead.
test("only a delivered attempt of the period has a time, and the middle one is told", () => {
  const took = (ticket: string, status: string, minutes: number, end = day(15)) =>
    attempt(ticket, status, { startedAt: new Date(Date.parse(end) - minutes * 60_000).toISOString(), movedAt: end });
  const durations = (...attempts: Attempt[]) => figuresOf(numbers(attempts), "days", NOW).durations;

  const { delivered, median } = durations(
    took("EX-1", "delivered", 12),
    took("EX-2", "closed", 200),
    took("EX-3", "failed", 50),
    took("EX-4", "delivered", 31),
    took("EX-5", "delivered", 60, day(2)),
    took("EX-6", "delivered", -5),
  );
  assert.deepEqual(
    delivered.map(({ ticket, minutes }) => [ticket, minutes]),
    [
      ["EX-1", 12],
      ["EX-2", 200],
      ["EX-4", 31],
    ],
  );
  assert.equal(median, 31);
  assert.equal(durations(took("EX-1", "delivered", 10), took("EX-2", "delivered", 13)).median, 12);
  assert.deepEqual(durations(took("EX-3", "failed", 50)), { delivered: [] });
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
  await clock.tick(29_999);
  assert.equal(asked(), 1);
  await clock.tick(1);
  await flush();
  assert.equal(asked(), 2);
  const { numbers: counted } = controller.getSnapshot();
  assert.ok(counted.state === "read" && counted.failed);
  controller.setVisible(false);
  const hidden = asked();
  await clock.tick(180_000);
  assert.equal(asked(), hidden);
  controller.setVisible(true);
  await flush();
  assert.equal(asked(), hidden + 1);
  controller.setNumbersOpen(false);
  await clock.tick(180_000);
  assert.equal(asked(), hidden + 1);
  assert.equal(controller.getSnapshot().numbers.state, "closed");
});

// A second tab can start with a shared answer, then return while another read is still pending.
test("numbers stay fresh on return through one minute, unless the read failed", async () => {
  const clock = fakeClock();
  const cached = numbers([], { asOf: new Date(BASE_NOW - 20_000).toISOString() });
  let calls = 0;
  const source = scenarioSource({
    initial: { board: sampleBoard(), numbers: cached },
    intercept: async ({ kind }) => {
      if (kind !== "numbers") return;
      if (++calls > 1) return new Promise(() => {});
      // Even if delivery takes time, start the next read 30 seconds after the first started.
      await new Promise<void>((resolve) => clock.setTimeout(resolve, 5_000));
    },
  });
  const controller = createBoardController(source, clock);
  const old = () => {
    const { numbers, now } = controller.getSnapshot();
    assert.equal(numbers.state, "read");
    return numbersAreOld(numbers, now);
  };
  controller.start();
  controller.setNumbersOpen(true);
  await clock.tick(30_000);
  assert.equal(calls, 2);
  assert.equal(old(), false);
  controller.setVisible(false);
  await clock.tick(10_000);
  controller.setVisible(true);
  assert.equal(calls, 3);
  assert.equal(old(), false);
  controller.setVisible(false);
  await clock.tick(1);
  controller.setVisible(true);
  assert.equal(calls, 4);
  assert.equal(old(), true);
  assert.equal(numbersAreOld({ state: "read", numbers: cached, failed: true }, BASE_NOW), true);
  controller.stop();
});

test("an answer that is still awaited is given up when the page goes out of sight", async () => {
  const signals: AbortSignal[] = [];
  const intercept: Parameters<typeof scenarioSource>[0]["intercept"] = async ({ kind }, signal) => {
    if (kind !== "numbers") return undefined;
    signals.push(signal);
    return new Promise(() => {});
  };
  const source = scenarioSource({ initial: { board: sampleBoard(), numbers: numbers([]) }, now: BASE_NOW, intercept });
  const controller = createBoardController(source, fakeClock());
  controller.start();
  controller.setNumbersOpen(true);
  await flush();
  controller.setVisible(false);
  assert.deepEqual(
    signals.map(({ aborted }) => aborted),
    [true],
  );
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
  clock = 20_000;
  await reads.numbers();
  assert.equal(paths.length, count);
  clock = 20_001;
  await reads.numbers();
  assert.ok(paths.length > count);
});

// Why: both numbers rest on fields of the factory's answers, and a wrong one would look like a real number.
test("the server takes the stage entries and the sums from the factory's answers", async (t) => {
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    const [item] = workList.value.items;
    const { stage, workTypeId } = waiting.value;
    const items = [{ ...item, status: { ...item?.status, stage, workTypeId } }];
    const spend = structuredClone(projectSpend.value);
    const ticket = spend.tickets[0];
    const start = ticket?.starts[0];
    assert.ok(ticket && start);
    for (const total of [ticket.total, start.total])
      Object.assign(total, { pendingAttempts: 1, missingAttempts: 2, legacyTurnsWithoutReports: 3 });
    const answer = pathname.endsWith("/work") ? { projectId: "proj-1", items } : spend;
    return Response.json(answer, { headers: { "Cache-Control": "no-store" } });
  });
  const { attempts, spend } = await boardReads(
    { baseUrl: "http://127.0.0.1:1", token: "t".repeat(43), projectId: "proj-1" },
    0,
  ).numbers();
  assert.deepEqual(
    attempts.map(({ entries, kind }) => [entries, kind]),
    [[waiting.value.stage.traversalSeq, waiting.value.workTypeId]],
  );
  const [ticket] = projectSpend.value.tickets;
  assert.equal(spend?.tickets[0]?.tries[0]?.tokens, "500000");
  assert.equal(spend?.tickets[0]?.tries[0]?.gaps, 6);
  assert.deepEqual(
    spend?.tickets.map(({ ticket, total, tries }) => [ticket, total, tries.map(({ cost }) => cost)]),
    [
      [
        "EX-1",
        { usd: "2.00", atMost: true, unpriced: 6 },
        ticket?.starts.map(() => ({ usd: "2.00", atMost: true, unpriced: 6 })),
      ],
    ],
  );
});

// Why: an upper bound on the priced runs cannot cap the cost of the missing ones.
test("an attempt uses the same cost bounds as the project", () => {
  assert.equal(attemptCost(cost(null)), undefined);
  assert.equal(attemptCost(cost("1.23")), "$1.23");
  assert.equal(attemptCost(cost("1.23", { atMost: true })), "At most $1.23");
  assert.equal(attemptCost(cost("1.23", { unpriced: 1 })), "At least $1.23");
  assert.equal(attemptCost(cost("1.23", { unpriced: 1, atMost: true })), "About $1.23");
});
