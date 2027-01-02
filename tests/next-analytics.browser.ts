import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { type TestContext, test } from "node:test";
import { AxeBuilder } from "@axe-core/playwright";
import type { Board, Numbers } from "../src/reads.ts";
import { openBrowser } from "./browser.ts";
import { itemRow, sampleBoard } from "./examples.ts";
import { scenarioPage } from "./scenario-page.ts";

async function setup(t: TestContext, width: number) {
  const address = await scenarioPage(t, readFileSync(new URL("../src/page/live-source.ts", import.meta.url), "utf8"));
  const browser = await openBrowser();
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width, height: 840 },
    hasTouch: width < 500,
    timezoneId: "America/Los_Angeles",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (/Content Security Policy/i.test(msg.text())) errors.push(msg.text());
  });
  t.after(() => assert.deepEqual(errors, []));
  const now = Date.parse("2030-01-15T12:00Z");
  await page.clock.install({ time: new Date(now + 20_000) });
  const asOf = new Date(now).toISOString();
  const title = "<em>Restore settings</em>";
  const attempts = Array.from({ length: 15 }, (_, i) => {
    const at = now - (i % 14) * 86400000;
    return {
      itemId: `item-${i}`,
      ticket: "TICKET-12",
      title,
      startedAt: new Date(at - (i < 7 ? 16 : 32) * 60000).toISOString(),
      movedAt: new Date(at).toISOString(),
      ...(i === 14 && { endReason: "ci_failed:test" }),
      status: i === 14 ? "failed" : "closed",
    };
  });
  // The failed attempt is still in Analytics after it leaves the board.
  const items: Board["items"] = attempts.slice(0, 14).map((a) => {
    const item = itemRow(a.itemId, a.ticket, title, "closed");
    return { ...item, startedAt: a.startedAt, status: { ...item.status, lastTransitionAt: a.movedAt } };
  });
  const reads: string[] = [];
  const board = { ...sampleBoard({ asOf, approvals: [] }), items };
  const data = { attempts, asOf, older: false, spend: null as Numbers["spend"] };
  await page.route("**/data/**", (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === "/data/projects") return route.fulfill({ json: { state: "older", projectIds: ["proj-1", "shop"] } });
    if (path === "/data/board") return route.fulfill({ json: board });
    if (path === "/data/numbers") {
      reads.push(req.headers()["x-board-project"] ?? "");
      return route.fulfill({ json: data });
    }
    return route.fulfill({ status: 404, json: { problem: "no_answer" } });
  });
  const base = `${address}/?project=proj-1`;
  const detached = () => page.locator("dialog.modal").waitFor({ state: "detached" });
  const list = page.locator("dialog a.evidence");
  const ids = async () => {
    await list.first().waitFor();
    return list.evaluateAll((links) =>
      links.map((a) => new URLSearchParams((a as HTMLAnchorElement).hash.split("?")[1]).get("peek")),
    );
  };
  return { base, page, detached, reads, data, ids, title, list, board };
}

// Why: a chart can look right while its keys, table or links refer to different attempts.
test("analytics opens exact chart contributors and returns to them from the ticket", async (t) => {
  const { base, page, detached, reads, ids, title, list } = await setup(t, 1280);
  const deferred: string[] = [];
  page.on("request", (request) => {
    if (/\/next\/(Analytics|facts|live)-/.test(request.url())) deferred.push(request.url());
  });
  await page.goto(`${base}#board`);
  await page.locator(".projectBoard").waitFor();
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await page.locator(".week").waitFor();
  await page.locator(".week").getByText("Cost unknown · Prices unavailable").waitFor();
  assert.deepEqual(deferred, []);
  assert.deepEqual(reads, ["proj-1"]);
  await page.getByRole("link", { name: "Analytics", exact: true }).click();
  await page.getByRole("button", { name: "50% faster" }).waitFor();
  assert.deepEqual(reads, ["proj-1", "proj-1"]);
  await page.getByRole("button", { name: "Tickets delivered 1", exact: true }).click();
  assert.equal((await ids()).length, 7);
  await page.keyboard.press("Escape");
  await detached();
  const bars = page.locator(".bars button");
  assert.equal(await bars.count(), 7);
  assert.match((await bars.last().getAttribute("aria-label")) ?? "", /^2 Jan 15 · 1 Delivered/);
  await bars.last().focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  assert.deepEqual(await ids(), ["item-1"]);
  await page.keyboard.press("Escape");
  await detached();
  await page.locator(".bars button:focus").waitFor();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  assert.deepEqual(await ids(), ["item-0", "item-14"]);
  await page.keyboard.press("Escape");
  await detached();
  await bars.last().locator('[data-group^="failed-"]').click();
  assert.deepEqual(await ids(), ["item-14"]);
  await page.keyboard.press("Escape");
  await detached();
  await page.locator("summary").first().click();
  const last = page.getByRole("table", { name: "Finished work" }).locator("tbody tr").last();
  assert.deepEqual(await last.locator("button").allTextContents(), ["1", "1", "0", "2"]);
  await last.locator("button").nth(1).click();
  assert.deepEqual(await ids(), ["item-14"]);
  assert.ok((await list.innerText()).includes(title));
  assert.equal(await list.locator("em").count(), 0);
  await list.click();
  await detached();
  await page.locator(".ticket h1").waitFor();
  for (const mode of ["peek", "full"]) {
    if (mode === "full") await page.getByRole("button", { name: "Open ticket page" }).click();
    const ticket = page.locator(`.ticket.${mode}`);
    await ticket.waitFor();
    assert.equal(await ticket.locator("h1").innerText(), title);
    assert.match(await ticket.locator(".crumb").innerText(), /TICKET-12/);
    assert.match(await ticket.innerText(), /failed · 04:00$/m);
    assert.doesNotMatch(await ticket.innerText(), /state is unknown/);
    assert.equal(await page.title(), "TICKET-12 · Factory");
  }
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.locator(".ticket.peek").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("dialog.ticket").waitFor({ state: "detached" });
  assert.deepEqual(await ids(), ["item-14"]);
  await page.keyboard.press("Escape");
  await detached();
  await page.locator(".distribution button").first().focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.equal((await ids()).length, 7);
  await page.keyboard.press("Escape");
  await detached();
});

test("Metrics keeps its prices when the last project leaves Analytics during a peek", async (t) => {
  const { base, page, reads } = await setup(t, 1280);
  const usage = Promise.withResolvers<void>();
  await page.route("**/data/usage/item-0", async (route) => {
    await usage.promise;
    await route.fallback();
  });
  await page.goto(`${base}#analytics?peek=item-0&tab=3`);
  const prices = page.locator(".ticket").getByText(/Prices read at/);
  await prices.waitFor();
  await page.locator(".historyViewport").waitFor();
  // The chart styles must leave the usage lines stacked.
  const lines = page.locator(".ticket .skeleton.bars > div");
  assert.ok(
    await lines.evaluateAll(([a, b]) => a && b && b.getBoundingClientRect().top > a.getBoundingClientRect().top),
  );
  usage.resolve();
  await page.route("**/data/projects", (route) => route.fulfill({ json: { state: "listed", rows: [] } }));
  await page.clock.fastForward(5_000);
  await page.locator(".welcome").waitFor();
  assert.ok(await prices.isVisible());
  assert.deepEqual(reads, ["proj-1"]);
});

// Why: both pages and the ticket share one read. Closing a ticket or leaving a page must not lose or change a cost.
for (const width of [1280, 400])
  test(`Overview shows the cost of the week and of each ticket delivered today at ${width} pixels`, async (t) => {
    const { base, page, data } = await setup(t, width);
    const cost = { usd: "1.01", atMost: false, unpriced: 0 };
    const tries = data.attempts.slice(1).map(({ itemId }) => ({ itemId, cost }));
    const total = { usd: "14.14", atMost: false, unpriced: 2 };
    data.spend = { priceListDate: "2030-01-01", tickets: [{ ticket: "TICKET-12", total, tries }] };
    await page.goto(`${base}#overview`);
    const row = page.locator(".ticketrow");
    await row.getByText("Cost unknown · Not in the spending report").waitFor();
    data.spend = {
      ...data.spend,
      tickets: [{ ticket: "TICKET-12", total, tries: [{ itemId: "item-0", cost: { ...cost, usd: null } }, ...tries] }],
    };
    await page.reload();
    const ticket = row.getByText("Est. cost at least $14.14 for 15 tries · 2 runs without a price");
    await ticket.waitFor();
    const week = page.locator(".week");
    await week.getByText("Estimated cost at least $7.07", { exact: true }).waitFor();
    assert.equal(await page.getByText(/7 days ·/).count(), 0);
    const summary = week.locator("summary");
    assert.equal(await summary.count(), 1);
    assert.equal(await summary.innerText(), "Some attempts are excluded");
    const reason = week.getByText(/Some prices are missing\. Only priced runs count/);
    assert.equal(await reason.isVisible(), false);
    await summary.click();
    await reason.waitFor();
    assert.equal(new URL(page.url()).hash, "#overview");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual((await new AxeBuilder({ page }).include(".week").analyze()).violations, []);
    await summary.click();
    await reason.waitFor({ state: "hidden" });
    await row.locator("a.attempt").click();
    await page.getByRole("tab", { name: "Metrics" }).click();
    await page.getByRole("heading", { name: "This ticket" }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("heading", { name: "This ticket" }).waitFor({ state: "detached" });
    await ticket.waitFor();
    await week.click();
    await page.getByRole("button", { name: "Estimated cost at least $7.07", exact: true }).waitFor();
  });

// Why: exclusions from the weekly counts or median belong inside the weekly card itself, and vanish when complete.
for (const width of [1280, 400])
  test(`Overview notes excluded attempts once inside the weekly card at ${width} pixels and shows none when complete`, async (t) => {
    const { base, page, data } = await setup(t, width);
    const cost = { usd: "1.01", atMost: false, unpriced: 0 };
    data.spend = {
      priceListDate: "2030-01-01",
      tickets: [
        {
          ticket: "TICKET-12",
          total: { usd: "15.15", atMost: false, unpriced: 0 },
          tries: data.attempts.map(({ itemId }) => ({ itemId, cost })),
        },
      ],
    };
    const originalMovedAt = data.attempts[1]?.movedAt;
    assert.ok(data.attempts[1] && originalMovedAt);
    Reflect.deleteProperty(data.attempts[1], "movedAt");
    data.older = true;

    await page.goto(`${base}#overview`);
    const week = page.locator(".week");
    await week.getByText("6 delivered", { exact: true }).waitFor();
    assert.equal(await page.getByText(/7 days ·/).count(), 0);
    const summary = week.locator("summary");
    assert.equal(await summary.count(), 1);
    assert.equal(await summary.innerText(), "Some attempts are excluded");
    const reason = week.getByText(
      /Older starts weren’t read\. Some endings may be missing\. Some end times are missing\. Those attempts are excluded\./,
    );
    assert.equal(await reason.isVisible(), false);
    await summary.click();
    await reason.waitFor();
    assert.equal(new URL(page.url()).hash, "#overview");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual((await new AxeBuilder({ page }).include(".week").analyze()).violations, []);

    data.attempts[1].movedAt = originalMovedAt;
    data.older = false;
    await page.reload();
    await week.getByText("7 delivered", { exact: true }).waitFor();
    await week.getByText("Estimated cost $8.08", { exact: true }).waitFor();
    assert.equal(await week.locator("details").count(), 0);
    assert.equal(await page.getByText(/Some attempts are excluded|7 days ·/).count(), 0);

    await page.route("**/data/numbers", (route) => route.abort(), { times: 1 });
    await page.clock.fastForward(30_000);
    const stale = week.locator("time", { hasText: "Out of date" });
    await stale.waitFor();
    await stale.scrollIntoViewIfNeeded();
    assert.match((await stale.getAttribute("title")) ?? "", /^As of \d\d:\d\d$/);
    assert.equal(
      await stale.evaluate((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return document.elementFromPoint(x + width / 2, y + height / 2) === el;
      }),
      true,
    );
    await stale.click();
    await page.getByRole("button", { name: "Estimated cost $8.08", exact: true }).waitFor();
  });

// Why: the first board page can omit deliveries that change both the count and the median.
for (const width of [1280, 400])
  test(`Overview matches Analytics beyond the first board page at ${width} pixels`, async (t) => {
    const { base, page, data, board, reads } = await setup(t, width);
    const movedAt = "2030-01-14T12:00Z";
    data.attempts = Array.from({ length: 101 }, (_, i) => ({
      itemId: `delivery-${i}`,
      ticket: "TICKET-12",
      title: "Delivered work",
      startedAt: i < 50 ? "2030-01-14T11:50Z" : "2030-01-14T11:30Z",
      movedAt,
      status: "closed",
    }));
    board.older = true;
    board.items = [
      { ...itemRow("open", "TICKET-13", "Open work", "running"), startedAt: board.asOf },
      ...data.attempts.slice(0, 99).map((a) => {
        const item = itemRow(a.itemId, a.ticket, a.title, "closed");
        return { ...item, startedAt: a.startedAt, status: { ...item.status, lastTransitionAt: movedAt } };
      }),
    ];
    const release = Promise.withResolvers<void>();
    await page.route(
      "**/data/numbers",
      async (route) => {
        await release.promise;
        await route.fallback();
      },
      { times: 1 },
    );
    await page.goto(`${base}#overview`);
    const week = page.locator(".week");
    await page.getByText("Open work", { exact: true }).waitFor();
    await week.locator(".skeleton").first().waitFor();
    const before = await week.boundingBox();
    release.resolve();
    await week.getByText("101 delivered", { exact: true }).waitFor();
    await week.getByText("Median 30m 0s", { exact: true }).waitFor();
    assert.deepEqual(await week.boundingBox(), before);
    assert.deepEqual(reads, ["proj-1"]);
    await week.click();
    await page.getByRole("button", { name: "Delivered attempts 101", exact: true }).waitFor();
    await page.getByRole("button", { name: "Median delivery 30m 0s", exact: true }).waitFor();
  });

// Why: a failed numbers request leaves the open tickets and weekly strip in place.
test("Overview keeps the weekly strip in place when numbers fail", async (t) => {
  const { base, page, board } = await setup(t, 400);
  board.items = [itemRow("open", "TICKET-12", "Open work", "running")];
  const release = Promise.withResolvers<void>();
  await page.route(
    "**/data/numbers",
    async (route) => {
      await release.promise;
      await route.abort();
    },
    { times: 1 },
  );
  await page.goto(`${base}#overview`);
  const week = page.locator(".week");
  const work = page.getByText("Open work", { exact: true });
  await work.waitFor();
  await week.locator(".skeleton").waitFor();
  await page.route("**/data/board", (route) => route.abort(), { times: 1 });
  await page.clock.fastForward(5_000);
  await page
    .locator("header")
    .getByText(/^As of/)
    .waitFor();
  const before = await week.boundingBox();
  release.resolve();
  await week.getByText(/Can’t read weekly numbers/).waitFor();
  assert.deepEqual(await week.boundingBox(), before);
  assert.ok(await work.isVisible());
  await page.clock.fastForward(30_000);
  await week.getByText("7 delivered", { exact: true }).waitFor();
});

// Why: a week with only failed attempts still cost money, and Analytics shows it.
test("Overview shows the cost of a week without deliveries", async (t) => {
  const { base, page, data, board, reads } = await setup(t, 400);
  board.items = [];
  data.attempts = data.attempts.slice(0, 1).map((a) => ({ ...a, status: "failed" }));
  const cost = { usd: "1.01", atMost: false, unpriced: 0 };
  data.spend = { priceListDate: "2030-01-01", tickets: [], unlinked: [{ itemId: "item-0", cost }] };
  await page.goto(`${base}#overview`);
  const week = page.locator(".week");
  await week.getByText("Estimated cost $1.01").waitFor();
  await week.getByText("0 delivered").waitFor();
  await page.route("**/data/board", (route) => route.abort(), { times: 1 });
  await page.clock.fastForward(5_000);
  // Why: a missing answer takes nothing away that was known before.
  await page
    .locator("header")
    .getByText(/^As of/)
    .waitFor();
  await week.getByText("Estimated cost $1.01").waitFor();
  await page.clock.fastForward(5_000);
  await page.locator("header").getByText("Live", { exact: true }).waitFor();
  await week.getByText("Estimated cost $1.01").waitFor();
  assert.deepEqual(reads, ["proj-1"]);
  await week.click();
  await page.getByRole("button", { name: "Estimated cost $1.01", exact: true }).waitFor();
});

// Why: range changes, refreshes and partial answers must remain honest on a narrow touch screen.
test("analytics keeps dates and interval on Back and reload, marks incomplete data and suppresses trends", async (t) => {
  const { base, page, data, ids, detached } = await setup(t, 400);
  await page.goto(`${base}#analytics?range=7&interval=day`);
  const range = page.getByLabel("Range", { exact: true });
  const interval = page.getByLabel("Interval", { exact: true });
  await range.selectOption("1");
  await page.locator(".bars button").nth(23).waitFor();
  assert.ok(
    await page
      .locator(".bars button")
      .last()
      .evaluate((el) => el.getBoundingClientRect().right <= innerWidth && el.getBoundingClientRect().left >= 0),
  );
  assert.match((await page.locator(".bars button").first().getAttribute("aria-label")) ?? "", /^0 04:00 /);
  await range.selectOption("7");
  await interval.selectOption("six");
  await range.selectOption("custom");
  await page.getByLabel("From", { exact: true }).fill("2010-01-02");
  await page.getByLabel("To", { exact: true }).fill("2010-01-01");
  await page.getByText("Apply dates").tap();
  await page.getByText(/Choose dates in order/).waitFor();
  await page.getByLabel("To", { exact: true }).fill("2010-01-04");
  await page.getByText("Apply dates").tap();
  await detached();
  await page.reload();
  await page.getByText("Nothing ended in this period.").waitFor();
  assert.match(page.url(), /range=custom&from=2010-01-02&to=2010-01-04&interval=day/);
  await page.goBack();
  await page.locator(".bars").waitFor();
  assert.equal(await interval.inputValue(), "six");
  assert.equal(await range.inputValue(), "7");
  await page.locator(".distribution button").nth(1).tap();
  assert.equal((await ids()).length, 7);
  await page.keyboard.press("Escape");
  await detached();
  data.attempts.push({
    ...(data.attempts[0] as (typeof data.attempts)[number]),
    itemId: "unknown",
    status: "new_state",
  });
  await page.reload();
  await page.getByText(/states are unknown/).waitFor();
  assert.equal(await page.getByText(/faster/).count(), 0);
  data.older = true;
  data.asOf = new Date(Date.parse(data.asOf) - 90000).toISOString();
  await page.reload();
  await page.getByText(/Analytics out of date/).waitFor();
  await page.getByText(/Older starts/).waitFor();
  await page.getByText(/Usage and prices unavailable/).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

// Why: a new failure must update the open list without changing its address or losing the trend.
test("analytics refreshes an open reason, preserves cost and token bounds and colours both trends", async (t) => {
  const { base, page, data, list, ids, detached, reads } = await setup(t, 400);
  const cost = { usd: "12.34", atMost: false, unpriced: 2 };
  data.spend = {
    priceListDate: "2030-01-01",
    tickets: [],
    unlinked: [{ itemId: "item-14", cost, tokens: "123456", gaps: 2 }],
  };
  await page.goto(`${base}#analytics`);
  const colour = (name: string) => page.getByRole("button", { name }).evaluate((node) => getComputedStyle(node).color);
  assert.equal(await colour("50% faster"), "rgb(8, 121, 82)");
  assert.equal(
    await page
      .locator(".totals")
      .getByRole("button", { name: /^Previous/ })
      .count(),
    0,
  );
  await page.getByRole("button", { name: "Reported tokens At least 123,456" }).click();
  await page.getByRole("heading", { name: "Reported tokens · At least 123,456" }).waitFor();
  assert.match(await list.innerText(), /At least 123,456 tokens · Est. At least \$12\.34/);
  await page.keyboard.press("Escape");
  await detached();
  await page.locator(".failure").click();
  assert.deepEqual(await ids(), ["item-14"]);
  const address = page.url();
  assert.match(address, /drill=failure-ci_failed/);
  const failed = data.attempts.at(-1);
  assert.ok(failed);
  for (const a of data.attempts.slice(0, 7)) a.startedAt = new Date(Date.parse(a.movedAt) - 48 * 60000).toISOString();
  data.attempts.unshift({ ...failed, itemId: "new", endReason: "ci_failed:build" });
  data.asOf = "2030-01-15T12:00:50Z";
  await page.clock.fastForward(30_000);
  await list.nth(1).waitFor();
  assert.deepEqual(await ids(), ["new", "item-14"]);
  assert.equal(page.url(), address);
  assert.deepEqual(reads, ["proj-1", "proj-1"]);
  await page.keyboard.press("Escape");
  await detached();
  assert.equal(await colour("50% slower"), "rgb(152, 80, 0)");
  await page.goto(address);
  await page.reload();
  assert.deepEqual(await ids(), ["new", "item-14"]);
});

// Why: the last 24 hours begin at another moment with every answer. An open bar must not count as gone.
test("the last 24 hours keep the open list and the focused bar when a new answer arrives", async (t) => {
  const { base, page, data, ids, detached, reads } = await setup(t, 1280);
  await page.goto(`${base}#analytics?range=1&interval=hour`);
  const bar = page.locator(".bars > button").last();
  await bar.focus();
  await page.keyboard.press("Enter");
  assert.deepEqual(await ids(), ["item-0", "item-14"]);
  data.asOf = "2030-01-15T12:01:00Z";
  const before = reads.length;
  await page.clock.fastForward(30_000);
  await page.getByRole("heading", { name: /03:01 – 04:01/ }).waitFor();
  assert.equal(reads.length, before + 1);
  assert.deepEqual(await ids(), ["item-0", "item-14"]);
  await page.keyboard.press("Escape");
  await detached();
  data.asOf = "2030-01-15T12:02:00Z";
  await page.clock.fastForward(30_000);
  await page
    .getByText(/03:02 – 04:02/)
    .first()
    .waitFor();
  assert.equal(await bar.evaluate((node) => node === document.activeElement), true);
});

test("Overview explains an undated delivery and an expired bar says it is gone", async (t) => {
  const { base, page, data, ids } = await setup(t, 1280);
  const undated = data.attempts[1];
  assert.ok(undated);
  Reflect.deleteProperty(undated, "movedAt");
  await page.goto(`${base}#overview`);
  const week = page.locator(".week");
  await week.locator("summary", { hasText: "Some attempts are excluded" }).click();
  await week.getByText(/Some end times are missing. Those attempts are excluded/).waitFor();
  await week.click();
  const first = page.locator(".bars button").first();
  await first.focus();
  await page.keyboard.press("Enter");
  assert.deepEqual(await ids(), ["item-6"]);
  data.asOf = "2030-01-16T08:01Z";
  await page.reload();
  await page.getByRole("heading", { name: "Group unavailable" }).waitFor();
  assert.equal(await page.locator("dialog a.evidence").count(), 0);
});

// Why: an answer shared with another tab still has time left when the owner returns.
test("a pending read on return keeps the trend open and gives an expired answer its time", async (t) => {
  const { base, page, data, ids } = await setup(t, 1280);
  await page.goto(`${base}#analytics`);
  await page.getByRole("button", { name: "50% faster" }).click();
  assert.equal((await ids()).length, 14);
  const hide = (value: boolean) =>
    page.evaluate((hidden) => {
      Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
      document.dispatchEvent(new Event("visibilitychange"));
    }, value);
  const stale = page.getByRole("main").getByText(/^As of \d\d:\d\d$/);
  for (const elapsed of [15_000, 65_000]) {
    await hide(true);
    await page.clock.fastForward(elapsed);
    const release = Promise.withResolvers<void>();
    await page.route(
      "**/data/numbers",
      async (route) => {
        await release.promise;
        await route.fulfill({ json: data });
      },
      { times: 1 },
    );
    const pending = page.waitForRequest("**/data/numbers");
    await hide(false);
    const request = await pending;
    try {
      if (elapsed < 60_000) {
        assert.equal(await stale.count(), 0);
        assert.equal((await ids()).length, 14);
      } else {
        await stale.waitFor();
        assert.equal((await ids()).length, 14);
      }
    } finally {
      data.asOf = await page.evaluate(() => new Date().toISOString());
      release.resolve();
    }
    await (await request.response())?.finished();
    await stale.waitFor({ state: "detached" });
    assert.equal((await ids()).length, 14);
  }
});
