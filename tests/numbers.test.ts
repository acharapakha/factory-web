// What the numbers of a project say, and when they are asked for.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import projectSpend from "@acharapakha/factory-client/examples/usage/ProjectSpend/estimate.json" with { type: "json" };
import workList from "@acharapakha/factory-client/examples/work/WorkList/two-items.json" with { type: "json" };
import waiting from "@acharapakha/factory-client/examples/work/WorkStatus/waiting.json" with { type: "json" };
import { type Cost, createBoardController, type Numbers, scenarioSource } from "../src/page/client.ts";
import { attemptCost, costNote, numbersAreOld, ticketCost } from "../src/page/numbers.ts";
import { boardReads } from "../src/reads.ts";
import { BASE_NOW, fakeClock, sampleBoard } from "./examples.ts";

const cost = (usd: string | null, extra: Partial<Cost> = {}): Cost => ({ usd, atMost: false, unpriced: 0, ...extra });
const numbers = (attempts: Numbers["attempts"], extra: Partial<Numbers> = {}): Numbers => ({
  asOf: new Date(BASE_NOW).toISOString(),
  attempts,
  older: false,
  spend: null,
  ...extra,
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

// Why: a ticket opened over Overview shows costs too, and closing it must not take them from Overview.
test("the numbers stay for a view that still shows them when another one closes", async () => {
  const source = scenarioSource({ initial: { board: sampleBoard(), numbers: numbers([]) }, now: BASE_NOW });
  const controller = createBoardController(source, fakeClock());
  controller.start();
  controller.setNumbersOpen(true);
  await flush();
  controller.setNumbersOpen(true);
  controller.setNumbersOpen(false);
  assert.equal(controller.getSnapshot().numbers.state, "read");
  controller.setNumbersOpen(false);
  assert.equal(controller.getSnapshot().numbers.state, "closed");
});

// Why: an unknown cost must never look like zero, and a bound says nothing without its reason.
test("a delivered ticket shows what all its tries cost, or why that isn't known", () => {
  const costOf = (total: Cost, count = 1, itemId = "item-0") => {
    const tries = Array.from({ length: count }, (_, i) => ({ itemId: `item-${i}`, cost: cost("1.00") }));
    const unlinked = [{ itemId: "alone", cost: cost("0.40") }];
    const spend = { priceListDate: "2030-01-01", unlinked, tickets: [{ ticket: "TICKET-12", total, tries }] };
    return ticketCost(numbers([], { spend }), itemId);
  };
  assert.equal(costOf(cost("4.20")), "Est. cost $4.20");
  assert.equal(costOf(cost("4.20"), 3), "Est. cost $4.20 for 3 tries");
  assert.equal(costOf(cost("4.20", { unpriced: 2 })), "Est. cost at least $4.20 · 2 runs without a price");
  assert.equal(costOf(cost("4.20", { atMost: true })), "Est. cost at most $4.20");
  assert.equal(costOf(cost("4.20", { atMost: true, unpriced: 1 })), "Est. cost about $4.20 · 1 run without a price");
  assert.equal(costOf(cost(null, { unpriced: 1 })), "Cost unknown · No run has a price");
  assert.equal(costOf(cost("4.20"), 1, "alone"), "Est. cost $0.40");
  assert.equal(costOf(cost("4.20"), 1, "missing"), "Cost unknown · Not in the spending report");
  assert.equal(ticketCost(numbers([]), "item-0"), "Cost unknown");
  assert.equal(costNote(numbers([]), ["item-0"]), "Prices unavailable");
  const total = cost("4.20", { atMost: true });
  const spend = { priceListDate: "2030-01-01", tickets: [], unlinked: [{ itemId: "item-0", cost: total }] };
  const note = "“At most” and “about” · A higher rate may have been counted";
  assert.equal(costNote(numbers([], { spend }), ["other", "item-0"]), note);
  assert.equal(costNote(numbers([], { spend }), ["other"]), undefined);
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
  let hidden = false;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    paths.push(`${url.pathname.split("/").at(-1)}${url.search}`);
    const headers = { "Cache-Control": "no-store" };
    if (!url.pathname.endsWith("/work")) return new Response("", { status: 500 });
    const [item] = workList.value.items;
    const started = (itemId: string, startedAt: string) => ({
      ...item,
      startedAt,
      status: { ...item?.status, itemId },
      reason: { ...item?.reason, itemId },
      progress: { ...item?.progress, itemId },
    });
    const open = started("open", "2030-01-01T00:00:00.000Z");
    const ended = started("ended", "2030-01-02T00:00:00.000Z");
    if (url.searchParams.has("cursor"))
      return Response.json({ projectId: "proj-1", items: [ended, open] }, { headers });
    const counts = { ...headers, "Factory-Work-List-Open-Count": hidden ? "1/2" : "1" };
    return Response.json({ projectId: "proj-1", items: [open], next: "more" }, { headers: counts });
  });
  t.mock.method(console, "error", () => {});
  const reads = boardReads({ baseUrl: "http://127.0.0.1:1", token: "t".repeat(43), projectId: "proj-1" }, 0);
  const [first, second] = await Promise.all([reads.numbers(), reads.numbers()]);
  assert.equal(first, second);
  // The factory puts open items first, and one that ends between two pages comes twice.
  assert.deepEqual(
    first.attempts.map(({ itemId }) => itemId),
    ["ended", "open"],
  );
  assert.deepEqual([first.older, first.spend], [false, null]);
  assert.deepEqual(paths.slice(0, 2), ["work?limit=100", "work?limit=100&cursor=more"]);
  const count = paths.length;
  clock = 20_000;
  await reads.numbers();
  assert.equal(paths.length, count);
  clock = 20_001;
  hidden = true;
  assert.equal((await reads.numbers()).older, true, "an open item is on no page");
  assert.ok(paths.length > count);
});

// Why: an item that comes twice makes room for one more page, and what is then cut must not look complete.
test("Analytics gets the 500 newest attempts, and says so when it leaves some out", async (t) => {
  const [item] = workList.value.items;
  const all = Array.from({ length: 599 }, (_, i) => {
    const itemId = `item-${i}`;
    const startedAt = new Date(BASE_NOW - i * 1_000).toISOString();
    const of = (part: object | undefined) => ({ ...part, itemId });
    return { ...item, startedAt, status: of(item?.status), reason: of(item?.reason), progress: of(item?.progress) };
  });
  // The last of the first page comes again on the second.
  const rows = [...all.slice(0, 100), ...all.slice(99)];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (!url.pathname.endsWith("/work")) return new Response("", { status: 500 });
    const from = Number(url.searchParams.get("cursor") ?? 0);
    const next = from + 100 < rows.length ? { next: String(from + 100) } : {};
    const answer = { projectId: "proj-1", items: rows.slice(from, from + 100), ...next };
    return Response.json(answer, { headers: { "Cache-Control": "no-store" } });
  });
  t.mock.method(console, "error", () => {});
  const login = { baseUrl: "http://127.0.0.1:1", token: "t".repeat(43), projectId: "proj-1" };
  const { attempts, older } = await boardReads(login, 0).numbers();
  assert.deepEqual([attempts.length, attempts.at(-1)?.itemId, older], [500, "item-499", true]);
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
