import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { type TestContext, test } from "node:test";
import { pageFiles } from "../src/page-files.ts";
import { pageHeaders, pagePath } from "../src/server.ts";
import { openBrowser } from "./browser.ts";
import { sampleBoard, visit } from "./examples.ts";

async function open(t: TestContext, width: number, research = false) {
  let version = "first";
  const build = () =>
    pageFiles([
      {
        name: "test-version",
        transformIndexHtml: () => [{ tag: "meta", attrs: { name: "test-version", content: version } }],
      },
    ]);
  let files = await build();
  let label = "Last ticket";
  let rejectInstall = false;
  let sensitive = false;
  let release: (() => void) | undefined;
  let delay: Promise<void> | undefined;
  let heldPath: string | undefined;
  let findings = "Kept findings";
  const server = createServer(async (req, res) => {
    const path = pagePath(req.url ?? "");
    const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
      res
        .writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers })
        .end(JSON.stringify(value));
    if (path === "/login")
      return json({ key: "test-browser-session" }, 200, {
        "Set-Cookie": "test-session=valid; HttpOnly; SameSite=Strict; Path=/",
      });
    if (path === "/logout")
      return json({}, 200, { "Set-Cookie": "test-session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0" });
    if (
      path.startsWith("/data/") &&
      (!req.headers["x-board-key"] || !req.headers.cookie?.includes("test-session=valid"))
    )
      return json({}, 401);
    if (path === heldPath) await delay;
    if (path === "/data/board") {
      const board = sampleBoard({ approvals: [], asOf: new Date().toISOString() });
      return json({
        ...board,
        questions: [],
        operations: ["ChangeProject", ...(research ? ["GetResearchResult"] : [])],
        items: board.items.slice(0, 1).map((row) => ({
          ...row,
          ticket: { ...row.ticket, title: label, ...(sensitive && { labels: { sensitive: true } }) },
          status: research ? { ...row.status, workTypeId: "research" } : row.status,
        })),
      });
    }
    if (path === "/data/checkpoints/item-1")
      return json([visit("first", "implement", "run-item-1", [[2, "Reading the export"]])]);
    if (path === "/data/research/item-1")
      return json({
        variant: "report",
        findings: [findings],
        recommendations: [],
        unverified: [],
        followUps: [],
        references: [],
      });
    if (path === "/data/usage/item-1") return json({ quantitiesByUnit: [{ unit: "tokens", quantity: 120 }] });
    if (path === "/data/projects")
      return json({
        state: "listed",
        rows: [{ projectId: "proj-1", name: "Shop", state: "ready", revision: "project-revision" }],
      });
    const file = files.get(path);
    if (file) {
      res.writeHead(200, pageHeaders(path, file.type));
      if (rejectInstall && path === "/board-worker.js")
        res.write('Cache.prototype.addAll = async () => { throw new DOMException("Full", "QuotaExceededError"); };\n');
      return res.end(file.bytes);
    }
    return json({ problem: "no_answer" }, 404);
  });
  const start = async (port: number) => {
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
  };
  const stop = () => new Promise<void>((resolve) => server.close(() => resolve()));
  await start(0);
  const binding = server.address();
  assert.ok(binding && typeof binding === "object");
  const browser = await openBrowser();
  t.after(async () => {
    release?.();
    await browser.close();
    await stop();
  });
  const context = await browser.newContext({ viewport: { width, height: 840 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const address = `http://factory.localhost:${binding.port}/`;
  await page.goto(address);
  assert.equal(await page.evaluate(() => isSecureContext && "serviceWorker" in navigator), true);
  return {
    address,
    page,
    stop,
    start: () => start(binding.port),
    hold(path = "/data/board") {
      heldPath = path;
      delay = new Promise((resolve) => {
        release = resolve;
      });
    },
    answer() {
      release?.();
    },
    label(next: string) {
      label = next;
    },
    findings(next: string) {
      findings = next;
    },
    markSensitive() {
      sensitive = true;
      label = "Restricted ticket";
    },
    async upgrade(fail = false) {
      rejectInstall = fail;
      version = "second";
      files = await build();
    },
    async signIn() {
      await page.getByLabel("One-time code").fill("ABCD-EFGH");
      await page.getByRole("button", { name: "Sign in" }).click();
    },
  };
}

test("a cold first read uses skeletons and the heading stays put", async (t) => {
  for (const width of [1280, 400]) {
    const board = await open(t, width);
    const { page } = board;
    board.hold();
    await board.signIn();
    const heading = page.getByRole("heading", { name: "In progress" });
    await heading.waitFor();
    const skeleton = page.locator("main .skeleton.cards").first();
    await skeleton.waitFor();
    const top = (await heading.boundingBox())?.y;
    board.answer();
    await page.getByText("Last ticket").first().waitFor();
    await skeleton.waitFor({ state: "hidden" });
    assert.equal((await heading.boundingBox())?.y, top);
  }
});

test("reloading Overview during downtime preserves its counts and layout", async (t) => {
  const board = await open(t, 400);
  const { page } = board;
  await board.signIn();
  await page.getByText("Last ticket").first().waitFor();
  const progress = page.getByRole("heading", { name: "In progress" });
  await page.getByText("All caught up").waitFor();
  const top = (await progress.boundingBox())?.y;
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller);
  await board.stop();
  await page.reload();
  await page.getByText(/^Nothing needed you at /).waitFor();
  assert.equal((await progress.boundingBox())?.y, top);
  await board.start();
  await page.getByText("All caught up").waitFor();
  assert.equal((await progress.boundingBox())?.y, top);
});

test("reloading a ticket during downtime shows its last answer and renews it when the server returns", async (t) => {
  const board = await open(t, 400);
  const { page } = board;
  await board.signIn();
  await page.getByText("Last ticket").first().waitFor();
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller);
  await page.evaluate(() => {
    location.hash = "#ticket/item-1";
  });
  const step = page.getByText("Reading the export", { exact: false }).last();
  await step.waitFor();
  await board.stop();
  await page.reload();
  await step.waitFor();
  const visitTime = page.getByText(/^Visits read at /);
  await visitTime.waitFor();
  const stepTop = (await step.boundingBox())?.y;
  await board.start();
  await page.locator(".paper.old").waitFor({ state: "hidden" });
  await page.waitForFunction(() => {
    const time = [...document.querySelectorAll(".stream p")].find((line) =>
      line.textContent.startsWith("Visits read at "),
    );
    return time && !time.classList.contains("orange");
  });
  assert.equal((await step.boundingBox())?.y, stepTop);
  await page.evaluate(() => {
    location.hash = "#ticket/item-1/3";
  });
  await page.getByRole("heading", { name: "Last ticket" }).waitFor();
  await page.getByText(/^Usage read at /).waitFor();
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller);
  await board.stop();
  await page.reload();
  await page.getByRole("heading", { name: "Last ticket" }).waitFor();
  await page
    .locator(".paper")
    .getByText(/^As of .*Actions wait/)
    .waitFor();
  await page.getByText(/^Usage read at /).waitFor();
  assert.equal(await page.getByRole("button", { name: "Send", exact: true }).count(), 0);
  board.label("Current ticket");
  await board.start();
  await page.getByRole("heading", { name: "Current ticket" }).waitFor();
  await page.locator(".paper.old").waitFor({ state: "hidden" });
});

test("reopening Activity keeps the saved visit time and row positions through the next read", async (t) => {
  for (const width of [1280, 400]) {
    const board = await open(t, width);
    const { page } = board;
    await board.signIn();
    await page.getByText("Last ticket").first().waitFor();
    await page.goto(`${board.address}#ticket/item-1`);
    const step = page.getByText("Reading the export", { exact: false }).last();
    await step.waitFor();
    await page.getByRole("button", { name: "Back" }).click();
    await page.getByRole("heading", { name: "In progress" }).waitFor();
    board.hold("/data/checkpoints/item-1");
    await page.goto(`${board.address}#ticket/item-1`);
    const time = page.getByText(/^Visits read at /);
    await time.waitFor();
    assert.equal(await time.getAttribute("class"), "orange");
    const top = (await step.boundingBox())?.y;
    assert.notEqual(top, undefined);
    board.answer();
    await page
      .locator(".stream p:not(.orange)")
      .filter({ hasText: /^Visits read at / })
      .waitFor();
    assert.equal((await step.boundingBox())?.y, top);
  }
});

test("an opened research report stays readable until its own answer returns", async (t) => {
  const board = await open(t, 400, true);
  const { page } = board;
  await page.clock.install();
  await board.signIn();
  await page.getByText("Last ticket").first().waitFor();
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller);
  await page.goto(`${board.address}#ticket/item-1`);
  const findings = page.getByText("Kept findings");
  const report = page.getByRole("heading", { name: /^Research report/ });
  const tabs = page.getByRole("tablist", { name: "Ticket" });
  const distanceToTabs = async () => {
    const reportBox = await report.boundingBox();
    const tabsBox = await tabs.boundingBox();
    assert.ok(reportBox && tabsBox);
    return tabsBox.y - reportBox.y;
  };
  await findings.waitFor();
  await board.stop();
  const researchFailed = page.waitForEvent("requestfailed", {
    predicate: (request) => new URL(request.url()).pathname === "/data/research/item-1",
  });
  await page.reload();
  await researchFailed;
  await findings.waitFor();
  const distance = await distanceToTabs();
  await page.clock.fastForward(181_000);
  await page
    .getByRole("dialog")
    .getByText(/The board doesn't answer/)
    .waitFor();
  assert.equal(await findings.isVisible(), true);
  assert.equal(await distanceToTabs(), distance);

  await page.clock.setSystemTime(new Date());
  board.hold("/data/research/item-1");
  board.findings("Current findings");
  const renewed = page.waitForRequest((request) => new URL(request.url()).pathname === "/data/research/item-1");
  await board.start();
  await page.locator(".paper.old").waitFor({ state: "hidden" });
  await renewed;
  assert.equal(await findings.isVisible(), true);
  assert.equal(await distanceToTabs(), distance);
  board.answer();
  await page.getByText("Current findings").waitFor();
  assert.equal(await distanceToTabs(), distance);
  board.markSensitive();
  await page.getByRole("heading", { name: "Restricted ticket" }).waitFor();
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes("Current findings")), false);
});

test("an installed update waits while project settings contain an unsaved edit", async (t) => {
  const board = await open(t, 1280);
  const { page } = board;
  await board.signIn();
  await page.getByText("Last ticket").first().waitFor();
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller);
  await page.goto(`${board.address}#settings/project`);
  const model = page.getByRole("textbox", { name: "Model", exact: true });
  await model.fill("new-model");
  await board.upgrade();
  await page.evaluate(async () => {
    const changed = new Promise((resolve) =>
      navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }),
    );
    await (await navigator.serviceWorker.getRegistration())?.update();
    await changed;
  });
  await page.waitForTimeout(1400);
  assert.equal(await model.inputValue(), "new-model");
  const next = await page.context().newPage();
  await next.goto(board.address);
  assert.equal(await next.locator('meta[name="test-version"]').getAttribute("content"), "second");
  await page.goto(board.address);
  await page.locator('meta[name="test-version"][content="second"]').waitFor({ state: "attached" });
});

test("a fresh page stays usable when a newer worker cannot be stored", async (t) => {
  const board = await open(t, 1280);
  const { page } = board;
  await board.signIn();
  await page.getByText("Last ticket").first().waitFor();
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller);
  await board.upgrade(true);
  await page.reload();
  await page.locator('meta[name="test-version"][content="second"]').waitFor({ state: "attached" });
  const marker = await page.evaluate(() => {
    document.title = "Original document";
    return document.title;
  });
  await page.waitForTimeout(1400);
  assert.equal(await page.title(), marker);
});

test("a new installation opens the new shell and sign-out discards the saved program and answers", async (t) => {
  const board = await open(t, 1280);
  const { page } = board;
  await board.signIn();
  await page.getByText("Last ticket").first().waitFor();
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller);
  await board.upgrade();
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update().then(() => {}));
  await page.locator('meta[name="test-version"][content="second"]').waitFor({ state: "attached" });
  await page.reload();
  assert.equal(await page.locator('meta[name="test-version"]').getAttribute("content"), "second");
  await page.getByText("Last ticket").first().waitFor();
  const other = await page.context().newPage();
  await other.goto(board.address);
  await other.getByText("Last ticket").first().waitFor();
  await page.getByRole("button", { name: "Sign out" }).click();
  await other.getByLabel("One-time code").waitFor();
  assert.deepEqual(await page.context().cookies(), []);
  await page.getByLabel("One-time code").waitFor();
  assert.deepEqual(
    await page.evaluate(async () => ({
      keys: Object.keys(localStorage),
      caches: await caches.keys(),
      workers: (await navigator.serviceWorker.getRegistrations()).length,
    })),
    { keys: [], caches: [], workers: 0 },
  );
});
