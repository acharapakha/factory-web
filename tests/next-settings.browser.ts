import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { type TestContext, test } from "node:test";
import { AxeBuilder } from "@axe-core/playwright";
import { chromium } from "playwright-core";
import type { ProjectList, ProjectRow } from "../src/projects.ts";
import { scenarioPage } from "./scenario-page.ts";

const shop = {
  projectId: "shop" as NonNullable<ProjectRow["projectId"]>,
  name: "Shop",
  state: "ready",
  revision: "one",
} as const;
const docs = { ...shop, projectId: "docs" as typeof shop.projectId, name: "Docs", revision: "two" };

// Serve the built assets under pageHeaders and keep the live transport, including its project headers.
async function setup(t: TestContext, width: number, rows: ProjectRow[]) {
  const address = await scenarioPage(t, readFileSync(new URL("../src/page/live-source.ts", import.meta.url), "utf8"));
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width, height: 840 },
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const presses: Record<string, string>[] = [];
  const receipts: string[][] = [];
  const answers: unknown[] = [];
  const data = {
    list: { state: "listed", rows } as ProjectList,
    receipt: { state: "unknown" },
    failed: false,
    partial: false,
    unavailable: "",
    mode: "auto",
    maxOpen: 3,
    draining: false,
    operations: ["SetAdmission", "DrainAdmission"],
    missing: false,
    docsWork: false,
  };
  await page.route("**/data/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const projectId = request.headers()["x-board-project"] ?? rows[0]?.projectId ?? "shop";
    if (path === "/data/projects") return data.failed ? route.abort() : route.fulfill({ json: data.list });
    if (path === "/data/actions") {
      const press = request.postDataJSON();
      presses.push(press);
      if (answers.length && press.kind === "set_starts") {
        data.mode = press.mode;
        data.maxOpen = press.maxOpen;
      }
      if (answers.length && press.kind === "close_starts") data.draining = true;
      return route.fulfill({ json: answers.shift() ?? { state: "unknown" } });
    }
    if (path.startsWith("/data/receipts/")) {
      receipts.push([projectId, path]);
      return route.fulfill({ json: data.receipt });
    }
    if (path.startsWith("/data/queue"))
      return route.fulfill({
        json: {
          projectId,
          source: "linear",
          refreshFrom: path.endsWith("/now") ? new Date(Date.now() + 60000).toISOString() : undefined,
          asking: false,
          failure: { at: new Date().toISOString(), reason: "timeout" },
        },
      });
    if (path !== "/data/board") return route.abort();
    if (data.unavailable === projectId) return route.abort();
    if (!rows.some((row) => row.projectId === projectId))
      return route.fulfill({ status: 404, json: { problem: "no_project" } });
    const work = projectId === "docs" && data.docsWork;
    return route.fulfill({
      json: {
        projectId,
        asOf: new Date().toISOString(),
        items: [],
        older: false,
        approvals: [],
        allApprovals: !data.partial,
        questions: [],
        steps: work ? [{ stepId: "step-1", goal: "Check", createdAt: new Date().toISOString(), waitingCount: 1 }] : [],
        operations: data.operations,
        admission: data.missing
          ? undefined
          : {
              maxOpen: projectId === "shop" ? data.maxOpen : 8,
              activeItemIds: work ? ["one", "two"] : [],
              mode: projectId === "shop" ? data.mode : "manual",
              draining: projectId === "docs" || data.draining,
            },
      },
    });
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const detached = () => page.locator("dialog").waitFor({ state: "detached" });
  const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  return { page, base: `${address}/`, data, answers, presses, receipts, button, detached, fits };
}

// Why: a missing chunk must leave a way out, even on a phone where a full ticket hides the list.
test("a failed page or ticket load keeps navigation and never repeats a press", async (t) => {
  const { page, base, button, detached, presses, fits } = await setup(t, 1280, [shop]);
  await page.goto(base);
  await page.getByText("No active runs").waitFor();
  for (const chunk of ["Factory", "Ticket"]) {
    const ticket = chunk === "Ticket";
    const pattern = `**/next/${chunk}-*`;
    const refused: string[] = [];
    await page.route(pattern, (route) => {
      refused.push(route.request().url());
      return route.abort();
    });
    if (ticket) {
      await page.setViewportSize({ width: 400, height: 820 });
      await page.evaluate(() => {
        location.hash = "#ticket/item-1/0";
      });
    } else await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByText(/couldn’t be loaded/).waitFor();
    await fits();
    if (ticket) await button("Open navigation").click();
    await button("Sign out").waitFor();
    await page.getByRole("link", { name: ticket ? "Settings" : "Overview", exact: true }).click();
    await detached();
    await page.getByText(ticket ? /No answer about Shop/ : /No active runs/).waitFor();
    assert.equal(await button("Reload").count(), 0);
    await page.goBack();
    await button("Reload").waitFor();
    assert.ok(refused.some((url) => url.endsWith(".js")));
    assert.equal(refused.length, new Set(refused).size);
    assert.equal(presses.length, ticket ? 1 : 0);
    await page.unroute(pattern);
    await Promise.all([page.waitForRequest((request) => request.isNavigationRequest()), button("Reload").click()]);
    if (ticket) await page.locator(".ticket h1").waitFor();
    else {
      await page.getByText("New starts open").waitFor();
      await page.locator("main").getByRole("link", { name: "Shop", exact: true }).click();
      await button("Stop project Shop").click();
      await button("Stop").click();
      await detached();
      await page.getByText(/No answer about Shop/).waitFor();
    }
  }
  assert.equal(presses.length, 1);
});

// Why: an unknown addition can be sent again only under its own ID. A refused field starts a different request.
test("first run keeps the draft, corrects a refusal, retries a lost reply and opens only the ready project", async (t) => {
  const rows: ProjectRow[] = [];
  const { page, button, base, presses, answers, fits, data, detached } = await setup(t, 400, rows);
  await page.goto(base);
  await page.getByText("Add your first project").waitFor();
  await button("Add project").click();
  const form = page.getByRole("dialog");
  const submit = () => form.getByRole("button", { name: "Add project", exact: true }).click();
  await submit();
  await form.locator("#repository:focus").waitFor();
  assert.equal(presses.length, 0);
  await page.getByLabel("Repository").fill(" acme/docs ");
  await page.getByLabel("Linear team").fill("Writing");
  answers.push({ state: "refused", code: "invalid_request", fields: ["linearTeam"] });
  await submit();
  await form.locator('#linearTeam[aria-invalid="true"]:focus').waitFor();
  await page.getByLabel("Linear team").fill("Docs");
  await submit();
  await form.getByText("Outcome unknown").waitFor();
  assert.ok(await page.getByLabel("Repository").evaluate((el) => (el as HTMLInputElement).readOnly));
  await fits();
  answers.push({ state: "accepted" });
  const requestId = presses[1]?.commandId;
  assert.ok(requestId);
  rows.push({ requestId, name: "docs", state: "setting_up", repository: "acme/docs", linearTeam: "Docs" });
  await button("Send the same request again").click();
  await form.getByText(/Setting up/).waitFor();
  assert.equal(await form.getByRole("link").count(), 0);
  assert.notEqual(presses[0]?.commandId, requestId);
  assert.deepEqual(presses[1], {
    kind: "add_project",
    commandId: requestId,
    repository: "acme/docs",
    linearTeam: "Docs",
  });
  assert.deepEqual(presses[2], presses[1]);
  rows[0] = { ...docs, requestId };
  const open = form.getByRole("link", { name: "Open project" });
  await open.waitFor();
  // The first board has arrived behind the dialog. Its arrival must not dismiss the result.
  await page.getByText(/Manual · New starts closed/).waitFor();
  data.failed = true;
  await form.getByText(/This is an old answer/).waitFor();
  assert.equal(await open.count(), 0);
  data.failed = false;
  await open.waitFor();
  await page.keyboard.press("Escape");
  await detached();
  await page.getByText("Docs is ready").waitFor();
  // Overview already has this address. Choosing it still leaves the setup result.
  await button("Open navigation").click();
  await page.getByRole("link", { name: "Overview" }).click();
  await detached();
  await page.getByText("No active runs").waitFor();
  await button("Open navigation").click();
  await page.locator("dialog").getByRole("link", { name: "Inbox" }).click();
  await detached();
  await page.getByText("✓ All caught up").waitFor();
  await page.goBack();
  await page.getByText("No active runs").waitFor();
  await button("Open navigation").click();
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await detached();
  await button("View request").click();
  await open.click();
  await page.waitForURL(`${base}?project=docs`);
  await page.getByRole("heading", { level: 1, name: "Overview" }).waitFor();
});

// Why: a list change invalidates an open confirmation and cannot settle a lost stop. Only its project receipt can.
test("a project press stays with its revision and receipt through list changes", async (t) => {
  const rows: ProjectRow[] = [shop, docs];
  const { page, base, data, presses, receipts, button, detached, answers } = await setup(t, 1280, rows);
  await page.goto(`${base}?project=docs#settings/project`);
  const stop = button("Stop project Docs");
  await stop.click();
  await button("Stop").waitFor();
  await page.evaluate(() => {
    location.hash = "#overview";
  });
  await detached();
  await page.getByText("No active runs").waitFor();
  await page.goBack();
  await stop.waitFor();
  assert.equal(await page.locator("dialog").count(), 0);
  await stop.click();
  await page.keyboard.press("Escape");
  await detached();
  await stop.focus();
  await page.keyboard.press("Enter");
  await button("Stop").waitFor();
  rows[1] = { ...docs, revision: "three" };
  await detached();
  await page.getByText(/question about Docs is closed/).waitFor();
  assert.equal(presses.length, 0);
  await button("OK").click();
  await stop.click();
  await button("Stop").click();
  await detached();
  await page.getByText(/No answer about Docs/).waitFor();
  assert.partialDeepStrictEqual(presses[0], { kind: "stop_project", projectId: "docs", revision: "three" });
  rows[1] = { ...docs, state: "paused", revision: "four" };
  const start = button("Start project Docs");
  await start.waitFor();
  assert.ok(await start.isDisabled());
  assert.deepEqual(receipts[0], ["docs", `/data/receipts/${presses[0]?.commandId}`]);
  data.receipt = { state: "done" };
  answers.push({ state: "done" });
  await start.click();
  const sent = page.waitForResponse((r) => r.url().endsWith("/data/actions"));
  await button("Start").press("Enter");
  await detached();
  await sent;
  assert.partialDeepStrictEqual(presses[1], { kind: "start_project", projectId: "docs", revision: "four" });
  rows[1] = docs;
  answers.push({ state: "done" });
  await page.locator('main [aria-label="Stop project Docs"]:focus').waitFor();
  await stop.click();
  // Why: the last ready row can't say how starts stand after Stop until a new list arrives.
  data.failed = true;
  await button("Stop").click();
  await detached();
  await page.getByText(/Old project list/).waitFor();
  await page.locator("dd").filter({ hasText: "Refreshing…" }).waitFor();
  assert.ok(await stop.isDisabled());
  await page.getByRole("link", { name: "All projects" }).click();
  await page.getByText(/Automatic · Starts couldn't be read/).waitFor();
  assert.equal(await page.getByText(/New starts open/).count(), 0);
  assert.ok(await button("Add project").isDisabled());
  assert.equal(await page.getByText(/Connected · Last read/).count(), 0);
});

// Why: a stopped tracker must be visible even when the board answers. Project links must start a new document.
test("settings load on demand and the tracker follows the named project, including an older factory", async (t) => {
  const rows: ProjectRow[] = [
    shop,
    docs,
    { name: "guide", state: "refused", repository: "acme/guide", linearTeam: "Docs" },
  ];
  const { page, base, button, data, fits, detached, answers, presses } = await setup(t, 1280, rows);
  const loaded: string[] = [];
  page.on("request", (r) => loaded.push(r.url()));
  const response = await page.goto(base);
  assert.match(response?.headers()["content-security-policy"] ?? "", /font-src 'self'/);
  await page.locator("aside .projects a").first().waitFor();
  const html = (await response?.text()) ?? "";
  for (const url of loaded.filter((url) => /\.(js|css)$/.test(url)))
    assert.ok(html.includes(new URL(url).pathname), url);
  assert.ok(!loaded.some((url) => url.includes("/Factory-") || url.endsWith("/data/queue")));
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByText(/Automatic · New starts open/).waitFor();
  assert.ok(loaded.some((url) => url.includes("/Factory-")));
  await button("Light").click();
  await page.reload();
  await page.locator('html[data-theme="light"]').waitFor();
  await button("Correct and ask again").click();
  assert.equal(await page.getByLabel("Repository").inputValue(), "acme/guide");
  assert.equal(await page.getByLabel("Name (optional)").inputValue(), "");
  await page.getByLabel("Name (optional)").fill("guide-new");
  answers.push({ state: "accepted" });
  await page.getByRole("dialog").getByRole("button", { name: "Add project" }).click();
  await page.getByText(/The factory has the request for acme/).waitFor();
  await page.keyboard.press("Escape");
  await detached();
  await page.getByRole("link", { name: "Overview" }).click();
  await page.getByText("No active runs").waitFor();
  await page.goBack();
  await button("View request").waitFor();
  const requestId = presses[0]?.commandId;
  assert.ok(requestId);
  rows[2] = { requestId, name: "guide-new", state: "refused" };
  await button("Correct request").click();
  assert.equal(await page.getByLabel("Repository").inputValue(), "acme/guide");
  assert.equal(await page.getByLabel("Linear team").inputValue(), "Docs");
  assert.equal(await page.getByLabel("Name (optional)").inputValue(), "guide-new");
  await page.keyboard.press("Escape");
  await detached();
  const main = page.locator("main");
  await main.getByRole("link", { name: "Shop", exact: true }).click();
  await page.getByText(/Linear .*No answer/).waitFor();
  const setupCard = main.locator("section").filter({ has: page.getByRole("heading", { name: "Setup" }) });
  assert.deepEqual(await setupCard.locator("dt").allTextContents(), ["Repository", "Linear team", "Agents"]);
  assert.equal(await setupCard.getByText("The factory doesn't tell the board.", { exact: true }).count(), 3);
  await page.getByText(/New starts open/).waitFor();
  await button("Sync now").click();
  await page.getByText(/Try again at/).waitFor();
  assert.ok(await button("Sync now").isDisabled());
  await page.getByRole("link", { name: "All projects" }).click();
  await page.getByText("0 of 3 open · 0 waiting for you").waitFor();
  loaded.length = 0;
  data.partial = true;
  // Becoming visible asks again for every active read, including the tracker if it was left running.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const unknown = main.getByText("0 of 3 open · Waiting count couldn't be read");
  const reason = "Incomplete information about approvals. More decisions may be waiting.";
  await unknown.getByTitle(reason).hover();
  assert.ok((await unknown.ariaSnapshot()).includes(`Waiting count couldn't be read. ${reason}`));
  assert.ok(!loaded.some((url) => url.endsWith("/data/queue")));
  await main.getByRole("link", { name: "Docs", exact: true }).click();
  await page.waitForURL(`${base}?project=docs#settings/project`);
  await page.getByText(/New starts closed · Draining/).waitFor();
  await fits();
  // Why: only an older factory can tell us about starts from the board alone.
  data.failed = true;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.getByText(/Old project list/).waitFor();
  await main.getByText("Starts couldn't be read", { exact: true }).waitFor();
  data.failed = false;
  data.list = { state: "listed", rows: [shop] };
  await page.reload();
  await page.getByRole("link", { name: "Shop", exact: true }).waitFor();
  await main.getByText("State unavailable").waitFor();
  await main.getByText("Starts couldn't be read", { exact: true }).waitFor();
  data.list = { state: "older", projectIds: ["shop", "docs"] };
  await page.setViewportSize({ width: 400, height: 820 });
  await page.goto(`${base}#/projects`);
  await page.getByText(/factory is older/).waitFor();
  await main.getByText(/Automatic · New starts open/).waitFor();
  await main.getByRole("link", { name: "shop", exact: true }).click();
  await main.getByText("New starts open", { exact: true }).waitFor();
  await main.getByRole("link", { name: "All projects" }).click();
  assert.equal(await button("Add project").count(), 0);
  assert.equal(await button("Stop project Shop").count(), 0);
  assert.equal(await page.getByRole("link", { name: "Open Docs" }).getAttribute("href"), "/?project=docs");
  await fits();
  await page.goto(`${base}?project=missing#settings/project`);
  await main.getByRole("heading", { name: "Project not found" }).waitFor();
  assert.deepEqual(await main.locator("a, button, section").allInnerTexts(), ["All projects"]);
});

// Why: the project button survives the poll, but its label and action can reverse.
test("a palette entry for Stop expires when the same button becomes Start", async (t) => {
  const rows: ProjectRow[] = [shop, docs];
  const { page, base, button, presses } = await setup(t, 1280, rows);
  await page.goto(`${base}?project=docs#settings/project`);
  await button("Stop project Docs").waitFor();
  await page.keyboard.press("Control+k");
  await page.locator(".palette input:focus").fill("Stop project Docs");
  const selected = page.getByRole("option", { name: "Stop project Docs" });
  await selected.waitFor();
  assert.ok(await selected.isEnabled());
  // Keep the node and revision so only the label gives away the change.
  rows[1] = { ...docs, state: "paused" };
  await page.locator('main [aria-label="Start project Docs"]').waitFor();
  await page.locator(".palette button:disabled").waitFor();
  assert.ok(await selected.isDisabled());
  await page.keyboard.press("Enter");
  await page.locator(".palette input:focus").waitFor();
  assert.equal(await page.getByText("Start this project?").count(), 0);
  assert.deepEqual(presses, []);
});

// Why: selecting a project must neither move it nor lend its numbers or a failed read to another row.
test("Settings keeps engine order and retries one project from an old System link", async (t) => {
  const { page, base, button, data, fits } = await setup(t, 1280, [shop, docs]);
  const main = page.locator("main");
  data.docsWork = true;
  const shopFacts = main.getByText("0 of 3 open · 0 waiting for you · Automatic · New starts open");
  const docsFacts = main
    .getByText("2 of 8 open · at least 1 waiting for you")
    .filter({ hasText: " · Manual · New starts closed" });
  // Why: a ticket cancels the other project's read. Closing it must start that read again.
  await page.goto(`${base}#settings?peek=item-1`);
  await shopFacts.waitFor();
  await button("Close peek").click();
  await docsFacts.waitFor({ timeout: 3000 });
  for (const id of ["shop", "docs"]) {
    await page.goto(`${base}?project=${id}#system?old=1`);
    await page.getByRole("heading", { name: "Settings" }).waitFor();
    await shopFacts.waitFor();
    await docsFacts.waitFor();
    assert.equal(await shopFacts.locator("[title]").count(), 0);
    const reason = "2 open tickets aren't loaded.";
    await docsFacts.getByTitle(reason).hover();
    assert.ok((await docsFacts.ariaSnapshot()).includes(`at least 1 waiting for you. ${reason}`));
    // Why: a lower bound is an answer, so the row needs no retry.
    assert.equal(await button("Retry Docs").count(), 0);
    assert.equal(await page.getByRole("link", { name: "System" }).count(), 0);
    assert.equal(await main.getByRole("button", { name: /Stop project/ }).count(), 0);
    assert.deepEqual(await main.getByRole("link").allInnerTexts(), ["Shop", "Open", "Docs", "Open"]);
    assert.equal(
      await main.getByRole("link", { name: id === "shop" ? "Shop" : "Docs", exact: true }).getAttribute("href"),
      "#settings/project",
    );
    await fits();
  }
  data.unavailable = "shop";
  await page.reload();
  await main.getByText("This project couldn't be read.").waitFor();
  await docsFacts.waitFor();
  data.unavailable = "";
  await Promise.all([page.waitForRequest("**/data/board?retry=1"), button("Retry Shop").click()]);
  await shopFacts.waitFor({ timeout: 3000 });
  await docsFacts.waitFor();
  assert.deepEqual(
    (await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id),
    [],
  );
});

// Why: the name must work from the keyboard, and a policy change must neither stop the project nor change its drain.
test("the project page saves and closes starts on a phone", async (t) => {
  const { page, base, button, presses, answers, fits, data } = await setup(t, 400, [
    {
      ...shop,
      repository: "acme/shop",
      linearTeam: "Shop",
      setup: { model: "example", effort: "high", workType: "code", baseBranch: "main" },
    },
  ]);
  await page.goto(`${base}#settings/projects`);
  await button("Add project").waitFor();
  await page.locator("main h2:focus").waitFor();
  await fits();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.waitForURL(`${base}#settings/project`);
  await page.locator("main h2:focus").filter({ hasText: "Shop" }).waitFor();
  assert.equal(
    await page.getByRole("link", { name: "acme/shop" }).getAttribute("href"),
    "https://github.com/acme/shop",
  );
  await page.getByText("When it was added").waitFor();
  const limit = page.getByLabel("Open tickets at most");
  const save = button("Save");
  assert.ok(await save.isDisabled());
  for (const value of ["0", "1.5", "2147483648"]) {
    await limit.fill(value);
    assert.ok(await save.isDisabled());
  }
  await button("Manual").click();
  await limit.fill("7");
  data.maxOpen = 5;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.getByText("0 of 5 open").waitFor();
  assert.equal(await limit.inputValue(), "7");
  await page.route(
    "**/data/actions",
    async (route) => {
      await button("Saving…").waitFor();
      return route.fulfill({ json: { state: "refused", code: "invalid_request" } });
    },
    { times: 1 },
  );
  await save.click();
  await page.getByText("Couldn't save start settings for Shop").waitFor();
  assert.equal(await limit.inputValue(), "7");
  assert.equal(await button("Manual").getAttribute("aria-pressed"), "true");
  await button("OK").click();
  answers.push({ state: "done" }, { state: "done" });
  // Why: an earlier read can finish after Save succeeds. Enter must wait for the next board.
  const close = button("Close new starts");
  const earlier = Promise.withResolvers<void>();
  const saved = Promise.withResolvers<void>();
  const first = page.waitForRequest("**/data/board");
  let reads = 0;
  await page.route(
    "**/data/board",
    async (route) => {
      await (++reads === 1 ? earlier : saved).promise;
      return route.fallback();
    },
    { times: 2 },
  );
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await first;
  const next = page.waitForRequest("**/data/board");
  await save.press("Enter");
  await save.and(page.locator(":focus")).waitFor();
  earlier.resolve();
  await next;
  assert.ok(await save.isDisabled());
  assert.ok(await close.isDisabled());
  await page.keyboard.press("Enter");
  await limit.press("Enter");
  saved.resolve();
  await page.getByText("0 of 7 open").waitFor();
  assert.ok(await save.isDisabled());
  data.maxOpen = 8;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.getByText("0 of 8 open").waitFor();
  assert.equal(await limit.inputValue(), "8");
  await page.route(
    "**/data/actions",
    async (route) => {
      await button("Sending…").waitFor();
      return route.fallback();
    },
    { times: 1 },
  );
  // Why: if the first board after the change fails, the next good board must free the controls.
  data.unavailable = "shop";
  await close.click();
  await page.getByText(/Old board answer/).waitFor();
  const tickets = page.locator("#starts dd").first();
  const reason = "Waiting for the new start settings.";
  assert.equal(await tickets.getByTitle(reason).innerText(), "Unknown");
  assert.ok((await tickets.ariaSnapshot()).includes(`Unknown. ${reason}`));
  assert.ok(await close.isDisabled());
  assert.equal(await page.getByText("New starts open").count(), 0);
  assert.equal(await page.getByText("0 of 8 open").count(), 0);
  assert.ok(await close.evaluate((node) => node === document.activeElement));
  data.unavailable = "";
  await button("Retry").press("Enter");
  await button("Open new starts").waitFor();
  await page.locator("main h2:focus").filter({ hasText: "Shop" }).waitFor({ timeout: 1000 });
  assert.ok(await button("Open new starts").isEnabled());
  assert.partialDeepStrictEqual(presses, [
    { kind: "set_starts", projectId: "shop", mode: "manual", maxOpen: 7 },
    { kind: "close_starts", projectId: "shop" },
  ]);
  assert.equal(presses.length, 2);
  await fits();
  assert.deepEqual(
    (await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id),
    [],
  );
  data.operations = [];
  await page.reload();
  await page.getByText("Manual", { exact: true }).waitFor();
  assert.equal(await limit.count(), 0);
  assert.equal(await button("Open new starts").count(), 0);
  data.missing = true;
  await page.reload();
  await page.getByText("Starts couldn't be read.").waitFor();
  data.missing = false;
  await button("Retry").press("Enter");
  await page.getByText("0 of 8 open").waitFor({ timeout: 3000 });
  await page.locator("section:focus").filter({ hasText: "Starts" }).waitFor({ timeout: 1000 });
  data.missing = true;
  await page.getByRole("link", { name: "All projects" }).click();
  await button("Retry Shop").waitFor();
  data.missing = false;
  await Promise.all([page.waitForRequest("**/data/board?retry=1"), button("Retry Shop").click()]);
  await page.getByText(/0 of 8 open/).waitFor({ timeout: 3000 });
});

// Why: another tab can change the untouched field while this page holds an edit.
test("Save combines each edit with the latest policy", async (t) => {
  const { page, base, button, data, answers, presses } = await setup(t, 1280, [shop]);
  await page.goto(`${base}#settings/project`);
  const limit = page.getByLabel("Open tickets at most");
  await limit.fill("7");
  data.mode = "manual";
  data.maxOpen = 5;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.getByText("0 of 5 open").waitFor();
  answers.push({ state: "done" }, { state: "done" });
  await button("Save").click();
  await page.getByText("0 of 7 open").waitFor();
  assert.equal(presses[0]?.mode, "manual");
  await button("Automatic").click();
  data.maxOpen = 8;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.getByText("0 of 8 open").waitFor();
  await Promise.all([page.waitForResponse("**/data/actions"), button("Save").click()]);
  assert.equal(presses[1]?.maxOpen, 8);
});

test("archived settings stay readable even if the board still offers writes", async (t) => {
  const { page, base, button } = await setup(t, 1280, [{ ...shop, state: "archived" }]);
  await page.goto(`${base}#settings/project`);
  await page.getByText("New starts closed", { exact: true }).waitFor();
  assert.equal(await button("Save").count(), 0);
  assert.equal(await button("Close new starts").count(), 0);
});
