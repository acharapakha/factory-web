import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { type TestContext, test } from "node:test";
import { chromium } from "playwright-core";
import { itemRow, sampleBoard } from "./examples.ts";
import { scenarioPage } from "./scenario-page.ts";

async function setup(t: TestContext, width: number) {
  const address = await scenarioPage(t, readFileSync(new URL("../src/page/live-source.ts", import.meta.url), "utf8"));
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width, height: 840 },
    hasTouch: width < 500,
    timezoneId: "America/Los_Angeles",
  });
  page.setDefaultTimeout(10000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (/Content Security Policy/i.test(msg.text())) errors.push(msg.text());
  });
  t.after(() => assert.deepEqual(errors, []));
  const now = Date.now();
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
      status: i === 14 ? "failed" : "closed",
    };
  });
  const items = attempts.map((a) => {
    const item = itemRow(a.itemId, a.ticket, title, a.status === "failed" ? "failed" : "closed");
    return { ...item, startedAt: a.startedAt, status: { ...item.status, lastTransitionAt: a.movedAt } };
  });
  const reads: string[] = [];
  const data = { attempts, asOf, older: false, spend: null };
  await page.route("**/data/**", (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === "/data/projects") return route.fulfill({ json: { state: "older", projectIds: ["proj-1", "shop"] } });
    if (path === "/data/board") return route.fulfill({ json: { ...sampleBoard({ asOf, approvals: [] }), items } });
    if (path === "/data/numbers") {
      reads.push(req.headers()["x-board-project"] ?? "");
      return route.fulfill({ json: data });
    }
    return route.fulfill({ status: 404, json: { problem: "no_answer" } });
  });
  const base = `${address}/?ui=next&project=proj-1`;
  const detached = () => page.locator("dialog.modal").waitFor({ state: "detached" });
  const list = page.locator("dialog a.evidence");
  const ids = async () => {
    await list.first().waitFor();
    return list.evaluateAll((links) =>
      links.map((a) => new URLSearchParams((a as HTMLAnchorElement).hash.split("?")[1]).get("peek")),
    );
  };
  return { base, page, detached, reads, data, ids, title, list };
}

// Why: a chart can look right while its keys, table or links refer to different attempts.
test("analytics opens exact chart contributors and returns to them from the ticket", async (t) => {
  const { base, page, detached, reads, ids, title, list } = await setup(t, 1280);
  await page.clock.install();
  const deferred: string[] = [];
  page.on("request", (request) => {
    if (/\/next\/(Analytics|facts|live|numbers)-/.test(request.url())) deferred.push(request.url());
  });
  await page.goto(`${base}#board`);
  await page.locator(".projectBoard").waitFor();
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await page.locator(".week").waitFor();
  assert.deepEqual(deferred, []);
  assert.equal(reads.length, 0);
  await page.getByRole("link", { name: "Analytics", exact: true }).click();
  await page.getByRole("button", { name: "50% faster" }).waitFor();
  assert.deepEqual(reads, ["proj-1"]);
  await page.getByRole("button", { name: "Tickets delivered 1", exact: true }).click();
  assert.equal((await ids()).length, 7);
  await page.keyboard.press("Escape");
  await detached();
  const bars = page.locator(".bars button");
  assert.equal(await bars.count(), 7);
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
  await bars.last().locator('[data-group="failed-6"]').click();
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
  assert.equal(await page.locator(".ticket h1").innerText(), title);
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
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await page.locator(".week").waitFor();
  await page.clock.fastForward(65000);
  assert.deepEqual(reads, ["proj-1"]);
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
  data.asOf = new Date(Date.now() - 90000).toISOString();
  await page.reload();
  await page.getByText(/Analytics out of date/).waitFor();
  await page.getByText(/Older starts/).waitFor();
  await page.getByText(/Usage and prices unavailable/).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});
