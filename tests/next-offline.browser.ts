import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { type TestContext, test } from "node:test";
import { pageFiles } from "../src/page-files.ts";
import { pageHeaders, pagePath } from "../src/server.ts";
import { openBrowser } from "./browser.ts";
import { itemRow, sampleActivity, sampleBoard, sampleQueue, visit } from "./examples.ts";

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
  let boardRefused = false;
  let release: (() => void) | undefined;
  let delay: Promise<void> | undefined;
  let heldPaths: string[] = [];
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
    if (heldPaths.includes(path)) await delay;
    const projectId = req.headers["x-board-project"] === "proj-2" ? "proj-2" : "proj-1";
    if (path === "/data/queue" && projectId === "proj-2") return json({ ...sampleQueue(), projectId });
    if (path === "/data/board") {
      if (boardRefused) return json({ problem: "login_refused" }, 403);
      const board = sampleBoard({ approvals: [], asOf: new Date().toISOString() });
      return json({
        ...board,
        projectId,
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
        defaultProjectId: "proj-1",
        rows: [
          {
            projectId: "proj-1",
            name: "Shop",
            state: "ready",
            revision: "project-revision",
            modelChoices: {
              models: [{ id: "example", name: "Example", provider: "demo", efforts: ["medium"] }],
              providerProblems: [],
            },
          },
          { projectId: "proj-2", name: "Studio", state: "ready", revision: "project-revision" },
        ],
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
    hold(...paths: string[]) {
      heldPaths = paths.length ? paths : ["/data/board"];
      delay = new Promise((resolve) => {
        release = resolve;
      });
    },
    answer() {
      release?.();
    },
    refuseBoard() {
      boardRefused = true;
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

test("a switch shows stored project names and reads the queue and list before the board answers", async (t) => {
  for (const width of [1280, 400]) {
    const board = await open(t, width);
    const { page } = board;
    await board.signIn();
    await page.getByText("Last ticket").first().waitFor();
    await page.waitForFunction(() => localStorage.getItem("board-answers-v1")?.includes('"projects"'));
    board.hold("/data/board", "/data/projects");
    const address = `${board.address}?project=proj-2#board`;
    await Promise.all([
      page.waitForRequest((request) => new URL(request.url()).pathname === "/data/projects"),
      page.waitForResponse((response) => new URL(response.url()).pathname === "/data/queue" && response.ok()),
      page.goto(address),
      page.getByRole("button", { name: "Project · Studio" }).waitFor(),
    ]);
    if (width === 400) await page.getByRole("button", { name: "Open navigation" }).first().click();
    await page.getByRole("link", { name: "Shop", exact: true }).filter({ visible: true }).waitFor();
    assert.ok(await page.locator("main .skeleton").count());
    board.answer();
    await page.getByText("Last ticket").first().waitFor();
    await page.waitForFunction(() => {
      const saved = JSON.parse(localStorage.getItem("board-answers-v1") ?? "{}");
      return saved.entries?.['["proj-2","queue"]'];
    });
    board.hold("/data/board", "/data/projects", "/data/queue");
    await page.reload();
    await page.getByText("Last ticket").first().waitFor();
    await page
      .locator("header")
      .getByText(/^As of /)
      .waitFor();
    assert.equal(await page.locator("main .skeleton").count(), 0);
    if (width === 400) await page.getByRole("button", { name: "Filter & sync" }).click();
    assert.equal(await page.locator(".admission").getByRole("button").isDisabled(), true);
    board.refuseBoard();
    await page.locator("main.alone").waitFor();
    assert.equal(await page.getByText("Last ticket").count(), 0);
    assert.equal(await page.getByRole("link", { name: "Shop", exact: true }).count(), 0);
    assert.equal(await page.evaluate(() => localStorage.getItem("board-answers-v1")), null);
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
  await page.getByRole("combobox", { name: "Add model" }).selectOption("demo/example");
  const effort = page.getByRole("combobox", { name: "Effort for Example" });
  await effort.waitFor();
  await board.upgrade();
  await page.evaluate(async () => {
    const changed = new Promise((resolve) =>
      navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }),
    );
    await (await navigator.serviceWorker.getRegistration())?.update();
    await changed;
  });
  await page.waitForTimeout(1400);
  assert.equal(await effort.inputValue(), "medium");
  const next = await page.context().newPage();
  await next.goto(board.address);
  assert.equal(await next.locator('meta[name="test-version"]').getAttribute("content"), "second");
  await page.goto(board.address);
  await page.locator('meta[name="test-version"][content="second"]').waitFor({ state: "attached" });
});

// Why: the network already served the newer page while its worker could not be stored. Reloading cannot help there.
test("a fresh page stays usable when a newer worker cannot be stored", async (t) => {
  const board = await open(t, 1280);
  const { page } = board;
  await board.signIn();
  await page.getByText("Last ticket").first().waitFor();
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller);
  await board.upgrade(true);
  const rejected = await page.evaluate(async () => {
    const { controller, ready } = navigator.serviceWorker;
    const registration = await ready;
    // An update that brings no worker, or one that never settles, has to fail here and not hang.
    const late = AbortSignal.timeout(10_000);
    const found = new Promise<ServiceWorker | null>((resolve) => {
      late.addEventListener("abort", () => resolve(null));
      registration.addEventListener("updatefound", () => resolve(registration.installing), { once: true });
    });
    await registration.update();
    const worker = await found;
    if (!worker) return "no replacement";
    await new Promise<void>((resolve) => {
      late.addEventListener("abort", () => resolve());
      const settled = () => {
        if (worker.state === "redundant" || worker.state === "activated") resolve();
      };
      worker.addEventListener("statechange", settled);
      settled();
    });
    if (worker.state !== "redundant") return "replacement installed";
    return navigator.serviceWorker.controller === controller ? "old worker kept" : "old worker replaced";
  });
  assert.equal(rejected, "old worker kept");
  // The fresh page says when it has read the network's answer to its reload question, and holds back any reload.
  await page.addInitScript(() => {
    const seen = { answered: false, reloads: 0 };
    Object.assign(window, { seen });
    navigation.addEventListener("navigate", (event) => {
      if (event.navigationType !== "reload") return;
      seen.reloads++;
      event.preventDefault();
    });
    const request = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const response = await request(input, init);
      if (input === "/") {
        const text = response.text.bind(response);
        response.text = async () => {
          const body = await text();
          // A task later, whoever read the text has acted on it.
          setTimeout(() => {
            seen.answered = true;
          });
          return body;
        };
      }
      return response;
    };
  });
  await page.reload();
  await page.locator('meta[name="test-version"][content="second"]').waitFor({ state: "attached" });
  await page.getByText("Last ticket").first().waitFor();
  // A slow worker's reply is dropped, and the page asks again with its next update check, 15 seconds later.
  const seen = await page.waitForFunction(
    () => {
      const { seen } = window as unknown as { seen: { answered: boolean; reloads: number } };
      return seen.answered && seen;
    },
    undefined,
    { timeout: 30_000 },
  );
  assert.deepEqual(await seen.jsonValue(), { answered: true, reloads: 0 });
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

// Why: returning to Agents or switching projects and back with slow answers must show last known activity and keep prior controls disabled in place without leaking across projects.
test("slow answers keep previous agent activity, tracker sync, and run controls across views and project switches", async (t) => {
  const files = await pageFiles();
  let tool: "edit_file" | "run" = "edit_file";
  let allowOpen = true;
  let failNextRunActions = false;
  const gates = new Map<string, PromiseWithResolvers<void>>();
  const hold = (...paths: string[]) => {
    for (const path of paths) gates.set(path, Promise.withResolvers<void>());
  };
  const release = (...paths: string[]) => {
    for (const path of paths) {
      gates.get(path)?.resolve();
      gates.delete(path);
    }
  };
  const server = createServer(async (req, res) => {
    const path = pagePath(req.url ?? "");
    const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
      res
        .writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers })
        .end(JSON.stringify(value));
    if (path === "/login")
      return json({ key: "test-kept-session" }, 200, {
        "Set-Cookie": "test-session=valid; HttpOnly; SameSite=Strict; Path=/",
      });
    if (
      path.startsWith("/data/") &&
      (!req.headers["x-board-key"] || !req.headers.cookie?.includes("test-session=valid"))
    )
      return json({}, 401);
    const gate = gates.get(path) ?? (path.startsWith("/next/Dock-") ? gates.get("dock") : undefined);
    if (gate) await gate.promise;
    const projectId = req.headers["x-board-project"] === "proj-2" ? "proj-2" : "proj-1";
    const asOf = new Date().toISOString();
    if (path === "/data/projects")
      return json({
        state: "listed",
        defaultProjectId: "proj-1",
        rows: [
          { projectId: "proj-1", name: "Shop", state: "ready", revision: "rev-1" },
          { projectId: "proj-2", name: "Studio", state: "ready", revision: "rev-2" },
        ],
      });
    if (path === "/data/board") {
      const base = sampleBoard({ approvals: [], asOf });
      if (projectId === "proj-2") {
        const other = itemRow("other-1", "EX-3", "Studio archive", "failed", { phase: "completed" });
        return json({
          ...base,
          projectId,
          questions: [],
          admission: { mode: "auto", maxOpen: 4, draining: false, activeItemIds: [] },
          items: [other],
        });
      }
      const running = itemRow("work-1", "TICKET-12", "Export catalogue", "running", {
        stageId: "implement",
        phase: "in_turn",
      });
      const firstTask = running.status.tasks.variant === "known" ? running.status.tasks.items[0] : undefined;
      if (firstTask) (firstTask as { state: string }).state = "running";
      const stopped = itemRow("stopped-1", "EX-2", "Pause nightly import", "parked_runtime", {
        stageId: "implement",
        phase: "stopped",
      });
      return json({
        ...base,
        projectId,
        questions: [],
        runTools: true,
        admission: { mode: "auto", maxOpen: 4, draining: false, activeItemIds: ["work-1", "stopped-1"] },
        operations: ["StopWork", "ResumeWork", "CancelWork"],
        items: [running, stopped],
      });
    }
    if (path === "/data/queue") {
      if (projectId === "proj-2") return json({ projectId, asking: false });
      const { answer: _, ...unsynced } = sampleQueue();
      return json({ ...unsynced, projectId });
    }
    if (path === "/data/activity/run-work-1" && projectId === "proj-1") {
      return json(
        sampleActivity([[tool, 5]], {
          runId: "run-work-1" as ReturnType<typeof sampleActivity>["runId"],
          asOf,
          said: {
            state: "text",
            omitted: false,
            messages: [{ sequence: 1, at: asOf, cut: false, lines: ["Private turn note"] }],
          },
        }),
      );
    }
    if (path === "/data/run-actions/run-work-1" && projectId === "proj-1") {
      if (failNextRunActions) {
        failNextRunActions = false;
        return json({ problem: "no_answer" }, 503);
      }
      return json({
        canOpen: allowOpen,
        attachCommand: "factory --project proj-1 attach 'run-work-1'",
      });
    }
    if (path.startsWith("/data/checkpoints/")) return json([]);
    if (path.startsWith("/data/usage/")) return json({ quantitiesByUnit: [] });
    if (path.startsWith("/data/talk/")) return json({ remarks: [] });
    const file = files.get(path);
    if (file) return res.writeHead(200, pageHeaders(path, file.type)).end(file.bytes);
    return json({ problem: "no_answer" }, 404);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const binding = server.address();
  assert.ok(binding && typeof binding === "object");
  const browser = await openBrowser();
  t.after(async () => {
    for (const gate of gates.values()) gate.resolve();
    gates.clear();
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const base = `http://factory.localhost:${binding.port}`;

  for (const width of [1280, 400]) {
    tool = "edit_file";
    allowOpen = true;
    const context = await browser.newContext({
      viewport: { width, height: 840 },
      reducedMotion: "reduce",
      colorScheme: width === 400 ? "dark" : "light",
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);

    await page.goto(`${base}/?project=proj-1#agents`);
    await page.getByLabel("One-time code").fill("ABCD-EFGH");
    await page.getByRole("button", { name: "Sign in" }).click();
    const worker = page.locator(".worker").filter({ hasText: "Export catalogue" });
    await worker.getByText(/Changes a file/).waitFor();

    const nav = async (label: string) => {
      if (width === 400) {
        await page.getByRole("button", { name: "Open navigation" }).click();
        await page.locator("dialog.mobile").getByRole("link", { name: label, exact: true }).click();
      } else {
        await page.locator("aside").getByRole("link", { name: label, exact: true }).click();
      }
    };

    // Leave Agents and come back within the same project while activity answers slowly.
    hold("/data/activity/run-work-1");
    tool = "run";
    await nav("Overview");
    await page.getByRole("heading", { name: "In progress" }).waitFor();
    await nav("Agents");
    await worker.getByText(/Changes a file/).waitFor();
    await worker
      .locator(".snippet.old")
      .getByText(/^As of /)
      .waitFor();
    assert.equal(await worker.locator(".skeleton").count(), 0);
    release("/data/activity/run-work-1");
    await worker.getByText(/Runs a command/).waitFor();
    assert.equal(await worker.locator(".snippet.old").count(), 0);

    // Switch to another project on Agents and back with slow answers.
    await page.goto(`${base}/?project=proj-2#agents`);
    await page.getByText("No agents working").waitFor();
    assert.doesNotMatch(await page.locator("main").innerText(), /Export catalogue|Runs a command/);

    hold("/data/board", "/data/activity/run-work-1");
    tool = "edit_file";
    await page.goto(`${base}/?project=proj-1#agents`);
    await worker.getByText(/Runs a command/).waitFor();
    assert.equal(await page.locator("main .skeleton").count(), 0);
    release("/data/board");
    await worker
      .locator(".snippet.old")
      .getByText(/^As of /)
      .waitFor();
    assert.equal(await worker.locator(".skeleton").count(), 0);
    release("/data/activity/run-work-1");
    await worker.getByText(/Changes a file/).waitFor();

    // Visit Board and open ticket run controls on proj-1.
    const openTools = async () => {
      if (width === 400) await page.getByRole("button", { name: "Filter & sync" }).click();
    };
    await nav("Board");
    await openTools();
    const sync = page.locator(".admission").getByRole("button", { name: "Sync Linear" });
    const cancel = page.locator(".runActions").getByRole("button", { name: "Cancel run" });
    await sync.waitFor();
    await page.locator(".runActions button.red:enabled").waitFor();
    assert.equal(await sync.isDisabled(), false);
    assert.equal(await cancel.isDisabled(), false);

    if (width === 400) await page.getByLabel("Lane").selectOption("progress");
    const workLink = page.locator(".projectBoard").getByRole("link", { name: /Export catalogue/ });
    await workLink.click();
    const ticket = page.locator("dialog.ticket");
    const copy = ticket.getByRole("button", { name: "Copy attach command" });
    const folder = ticket.getByRole("button", { name: "Open run folder" });
    await copy.waitFor();
    await folder.waitFor();
    assert.equal(await copy.isDisabled(), false);
    assert.equal(await folder.isDisabled(), false);

    // Close peek and reopen within the same project when the first run-actions read fails.
    failNextRunActions = true;
    await page.keyboard.press("Escape");
    await ticket.waitFor({ state: "hidden" });
    const failedActions = page.waitForResponse(
      (res) => new URL(res.url()).pathname === "/data/run-actions/run-work-1" && res.status() === 503,
    );
    await workLink.click();
    await failedActions;
    await copy.waitFor();
    await folder.waitFor();
    await ticket
      .locator(".runTools.old")
      .getByText(/^As of /)
      .waitFor();
    assert.equal(await copy.isDisabled(), true);
    assert.equal(await folder.isDisabled(), true);
    await page.waitForFunction(
      () =>
        !document.querySelector<HTMLButtonElement>(".ticket .copyCommand")?.disabled &&
        !Array.from(document.querySelectorAll<HTMLButtonElement>(".ticket .runTools button")).some((b) => b.disabled),
    );
    assert.equal(await ticket.locator(".runTools.old").count(), 0);

    // Switch to another project on Board and verify nothing of proj-1 is shown there.
    await page.goto(`${base}/?project=proj-2#board`);
    await openTools();
    await page.getByText("No readable tracker").waitFor();
    await page.getByRole("button", { name: "Start again EX-3" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Sync Linear" }).count(), 0);
    assert.doesNotMatch(await page.locator("main").innerText(), /Export catalogue|Pause nightly import/);

    // Switch back to proj-1 Board with slow board, queue, and Dock chunk.
    hold("/data/board", "/data/queue", "dock");
    await page.goto(`${base}/?project=proj-1#board`);
    await openTools();
    await sync.waitFor();
    await cancel.waitFor();
    assert.equal(await page.locator("main .skeleton").count(), 0);
    assert.equal(await sync.isDisabled(), true);
    assert.equal(await cancel.isDisabled(), true);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    // Board and Dock arrive first; tracker sync stays marked old and disabled until the queue answers.
    release("/data/board", "dock");
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>(".runActions button.red")?.disabled);
    await page
      .locator(".admission .old")
      .getByText(/No tracker answer yet · As of /)
      .waitFor();
    assert.equal(await sync.isDisabled(), true);
    release("/data/queue");
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>(".admission button")?.disabled);
    assert.equal(await page.locator(".admission .old").count(), 0);

    // Returning to no-tracker proj-2 with the queue held must not offer Start again before the live queue answers.
    hold("/data/queue");
    await page.goto(`${base}/?project=proj-2#board`);
    await openTools();
    await page.getByText("Studio archive").waitFor();
    await page.locator("main:not(.old)").waitFor();
    assert.equal(await page.getByRole("button", { name: "Start again EX-3" }).count(), 0);
    release("/data/queue");
    await page.getByText("No readable tracker").waitFor();
    await page.getByRole("button", { name: "Start again EX-3" }).waitFor();

    // Switch back directly to the open ticket on proj-1 with slow board and run-actions.
    allowOpen = false;
    hold("/data/board", "/data/run-actions/run-work-1");
    await page.goto(`${base}/?project=proj-1#ticket/work-1/0`);
    const fullTicket = page.locator(".ticket");
    const fullCopy = fullTicket.getByRole("button", { name: "Copy attach command" });
    const fullFolder = fullTicket.getByRole("button", { name: "Open run folder" });
    await fullCopy.waitFor();
    await fullFolder.waitFor();
    assert.equal(await fullTicket.locator(".skeleton").count(), 0);
    assert.equal(await fullCopy.isDisabled(), true);
    assert.equal(await fullFolder.isDisabled(), true);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    // Board arrives first; run tools stay marked old and disabled until run-actions answers.
    release("/data/board");
    await fullTicket.locator(".paper:not(.old)").waitFor();
    await fullTicket
      .locator(".runTools.old")
      .getByText(/^As of /)
      .waitFor();
    assert.equal(await fullCopy.isDisabled(), true);
    assert.equal(await fullFolder.isDisabled(), true);

    release("/data/run-actions/run-work-1");
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>(".ticket .copyCommand")?.disabled);
    assert.equal(await fullTicket.locator(".runTools.old").count(), 0);
    // Open run folder is no longer allowed by the new answer and leaves.
    await fullFolder.waitFor({ state: "detached" });

    // Private output and exact attach commands stay out of browser storage.
    const stored = await page.evaluate(() => JSON.stringify(localStorage));
    assert.equal(stored.includes("Private turn note"), false);
    assert.equal(stored.includes("factory --project"), false);

    await context.close();
  }
});
