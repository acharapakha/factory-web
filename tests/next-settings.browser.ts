import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { json } from "node:stream/consumers";
import { type TestContext, test } from "node:test";
import { AxeBuilder } from "@axe-core/playwright";
import type { Locator, Page } from "playwright-core";
import manifest from "../package.json" with { type: "json" };
import { environmentText } from "../src/environment.ts";
import { boardProjects, type ProjectList, type ProjectRow } from "../src/projects.ts";
import { HOST, serveBoard } from "../src/server.ts";
import { sessions } from "../src/sessions.ts";
import { openBrowser } from "./browser.ts";
import { scenarioPage } from "./scenario-page.ts";
import { freePort } from "./start-board.ts";

const shop = {
  projectId: "shop" as NonNullable<ProjectRow["projectId"]>,
  name: "Shop",
  state: "ready",
  revision: "one",
} as const;
const docs = { ...shop, projectId: "docs" as typeof shop.projectId, name: "Docs", revision: "two" };

async function explained(scope: Locator, text: string, reason: string) {
  await scope
    .getByText(text, { exact: true })
    .and(scope.getByTitle(reason, { exact: true }))
    .hover();
  assert.ok((await scope.ariaSnapshot()).includes(`${text}. ${reason}`));
}

/** Opens the folded cards: two on a phone, and the two that start folded everywhere. */
async function unfold(page: Page) {
  await page.locator("form#models").waitFor();
  const folded = page.locator('.settingsFold > [aria-expanded="false"]');
  while (await folded.count()) await folded.first().click();
}

const openCommands = (page: Page) => page.locator(".environmentAdvanced:not([open]) > summary").click();

// Serve the built assets under pageHeaders and keep the live transport, including its project headers.
async function setup(t: TestContext, width: number, rows: ProjectRow[]) {
  const address = await scenarioPage(t, readFileSync(new URL("../src/page/live-source.ts", import.meta.url), "utf8"));
  const browser = await openBrowser();
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width, height: 840 },
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  const page = await context.newPage();
  await page.clock.install();
  page.setDefaultTimeout(12000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const presses: Record<string, string>[] = [];
  const receipts: string[][] = [];
  const answers: unknown[] = [];
  const data = {
    list: { state: "listed", rows, defaultProjectId: "shop" } as ProjectList,
    receipt: { state: "unknown" },
    failed: false,
    partial: false,
    unavailable: "",
    missing: false,
    docsWork: false,
    open: [] as string[],
    restarting: false,
    operations: [] as string[],
    admission: undefined as { mode: string; maxOpen: number } | undefined,
    lead: undefined as { model: string; effort: string } | undefined,
    /** How far the clock of the page is ahead. */
    ahead: 0,
  };
  await page.route("**/data/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const projectId = request.headers()["x-board-project"] ?? rows[0]?.projectId ?? "shop";
    if (path === "/data/projects") return data.failed ? route.abort() : route.fulfill({ json: data.list });
    if (path === "/data/actions") {
      presses.push(request.postDataJSON());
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
    if (data.restarting || !rows.some((row) => row.projectId === projectId))
      return route.fulfill({ status: 404, json: { problem: "no_project" } });
    const work = projectId === "docs" && data.docsWork;
    return route.fulfill({
      json: {
        projectId,
        asOf: new Date(Date.now() + data.ahead).toISOString(),
        operations: data.operations,
        leadAgent: data.lead,
        items: [],
        older: false,
        approvals: [],
        allApprovals: !data.partial,
        questions: [],
        steps: work ? [{ stepId: "step-1", goal: "Check", createdAt: new Date().toISOString(), waitingCount: 1 }] : [],
        admission: data.missing
          ? undefined
          : {
              maxOpen: projectId === "shop" ? 3 : 8,
              activeItemIds: work ? ["one", "two"] : data.open,
              mode: projectId === "shop" ? "auto" : "manual",
              draining: projectId === "docs",
              ...data.admission,
            },
      },
    });
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const detached = () => page.locator("dialog").waitFor({ state: "detached" });
  const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  /** Lets the factory stay away for longer than an update takes. */
  const late = async () => {
    data.ahead += 180_000;
    await page.clock.fastForward(180_000);
  };
  return { page, late, base: `${address}/`, data, answers, presses, receipts, button, detached, fits };
}

test("a refreshed start policy keeps the draft until discarded", async (t) => {
  const { page, base, data } = await setup(t, 1440, [shop]);
  data.operations = ["SetAdmission"];
  await page.goto(`${base}#settings/project`);
  const limit = page.getByLabel("Open ticket limit");
  await limit.fill("5");
  data.admission = { mode: "manual", maxOpen: 4 };
  await Promise.all([page.waitForResponse("**/data/board"), page.clock.runFor(6000)]);
  assert.equal(await limit.inputValue(), "5");
  const starts = page.locator("#ticket-starts");
  await starts.getByRole("button", { name: "Discard", exact: true }).click();
  assert.equal(await limit.inputValue(), "4");
  assert.equal(await page.getByLabel("Start mode", { exact: true }).inputValue(), "manual");

  // Typing back the displayed value still keeps what was typed if another tab changes the policy before the next poll.
  await limit.fill("6");
  await limit.fill("4");
  assert.equal(await starts.getByRole("button", { name: "Discard", exact: true }).count(), 0);
  data.admission = { mode: "manual", maxOpen: 5 };
  await Promise.all([page.waitForResponse("**/data/board"), page.clock.runFor(6000)]);
  assert.equal(await limit.inputValue(), "4");
  await starts.getByRole("button", { name: "Discard", exact: true }).click();
  assert.equal(await limit.inputValue(), "5");
});

for (const width of [1440, 400]) {
  // Model changes use the offered efforts and keep refusal feedback visible on long lists.
  test(`project models and effort come from the factory’s list at ${width}px`, async (t) => {
    const rows: ProjectRow[] = [
      {
        ...shop,
        modelChoices: {
          models: [
            ...Array.from({ length: 8 }, (_, index) => ({
              id: `chosen-${index + 1}`,
              name: `Chosen ${index + 1}`,
              provider: "demo",
              efforts: ["medium"],
              selectedEffort: "medium",
            })),
            { id: "example", name: "Example", provider: "demo", efforts: ["medium", "high"] },
          ],
          providerProblems: [],
        },
      },
    ];
    const { page, base, data, button, presses } = await setup(t, width, rows);
    data.operations = ["ChangeProject", "SetAdmission"];
    await page.route("**/data/actions", (route) => {
      const press = route.request().postDataJSON();
      presses.push(press);
      if (press.kind === "set_admission") return route.fulfill({ json: { state: "refused", code: "forbidden" } });
      rows.push({
        name: "Shop",
        changeOf: shop.projectId,
        requestId: press.commandId,
        state: "refused",
        problem: { step: "checking", code: "provider_unavailable" },
      });
      return route.fulfill({ json: { state: "accepted" } });
    });
    await page.goto(`${base}#settings/project`);
    const model = page.getByRole("combobox", { name: "Add model" });
    await model.selectOption("demo/example");
    const effort = page.getByRole("combobox", { name: "Effort for Example" });
    assert.deepEqual(await effort.locator("option").allTextContents(), ["Medium", "High"]);
    await effort.selectOption("High");
    await button("Save models and effort").press("Enter");
    const reason = page.getByText("At least one requested provider has no usable models on this factory.", {
      exact: true,
    });
    await reason.waitFor();
    assert.equal(
      await reason.evaluate(
        (node) =>
          new Promise((resolve) => {
            const observer = new IntersectionObserver(([entry]) => {
              observer.disconnect();
              resolve(entry?.intersectionRatio);
            });
            observer.observe(node);
          }),
      ),
      1,
    );
    assert.equal(await effort.inputValue(), "high");
    assert.partialDeepStrictEqual(presses[0], {
      kind: "change_project",
      modelSelection: [
        ...Array.from({ length: 8 }, (_, index) => ({
          provider: "demo",
          model: `chosen-${index + 1}`,
          effort: "medium",
        })),
        { provider: "demo", model: "example", effort: "high" },
      ],
    });
    // Saving another card leaves the refusal as it is.
    await unfold(page);
    await page.getByLabel("Open ticket limit").fill("5");
    await button("Save start policy").press("Enter");
    await page
      .locator("#ticket-starts .settingsMessage")
      .getByText(/start policy|factory/i)
      .waitFor();
    assert.match(await page.locator("#models .settingsMessage").innerText(), /^Couldn’t save\. At least one requested/);
    // No chosen model is cut off, and removing one leaves the keyboard at the next step.
    assert.ok(
      await page.locator("#models").evaluate((card) => {
        const edge = card.getBoundingClientRect().bottom;
        return (
          [card, ...card.querySelectorAll("div")].every((node) => node.scrollHeight <= node.clientHeight + 1) &&
          [...card.querySelectorAll("select")].every((node) => node.getBoundingClientRect().bottom < edge)
        );
      }),
    );
    // A replacement that lacks the old effort says which one it takes.
    await button("Remove Chosen 8").click();
    await page.getByLabel("Model 8", { exact: true }).selectOption("demo/chosen-8");
    await page.getByRole("status").getByText("Effort changed to Medium").waitFor();
    await button("Remove Chosen 1").press("Enter");
    await model.and(page.locator(":focus")).waitFor();
    assert.equal(await page.getByRole("combobox", { name: /^Effort for/ }).count(), 7);
  });

  // The loading picture is the page to come: the same cards at the same place, as many rows as on the last visit.
  test(`cold project settings keep their card edges at ${width}px`, async (t) => {
    const rowWith = (models: number, teams: string[], waiting = false): ProjectRow => ({
      ...shop,
      ...(waiting && { modelPoolWaiting: true }),
      settings: {
        allowedTeamIds: { current: { value: teams, source: "file" } },
        workType: { current: { value: "ticket_with_review", source: "file" } },
      },
      modelChoices: {
        models: ["one", "two", "three", "four", "five"].map((id, index) => ({
          id,
          name: id,
          provider: "demo",
          efforts: ["medium", "high"],
          ...(index < models && { selectedEffort: "medium" }),
          ...(waiting && index < models + 1 && { waitingEffort: "high" }),
        })),
        providerProblems: [],
      },
    });
    const rows = [rowWith(2, ["writing"])];
    const { page, base, data } = await setup(t, width, rows);
    data.operations = ["ChangeProject", "SetAdmission"];
    let program = Promise.withResolvers<void>();
    let list = Promise.withResolvers<void>();
    let environment = Promise.withResolvers<void>();
    const answerAll = () => {
      program.resolve();
      list.resolve();
      environment.resolve();
    };
    await page.route("**/next/Factory-*.js", async (route) => {
      await program.promise;
      return route.fallback();
    });
    await page.route("**/data/projects", async (route) => {
      await list.promise;
      return route.fulfill({ json: data.list });
    });
    await page.route("**/data/environment", async (route) => {
      await environment.promise;
      return route.fulfill({ json: { revision: "one", environment: JSON.stringify({ tools: "A CLI" }) } });
    });
    const edges = () =>
      page.locator(".settingsCard").evaluateAll((nodes) =>
        nodes.slice(0, 4).map((node) => {
          const box = node.getBoundingClientRect();
          return [node.id, box.x, box.y + scrollY, box.width, box.height];
        }),
      );
    const loadsInPlace = async () => {
      await page.locator("#tracker-work").waitFor();
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const before = await edges();
      assert.deepEqual(
        before.map(([id]) => id),
        ["models", "ticket-starts", "project-options", "tracker-work"],
      );
      const waiting = page.waitForRequest("**/data/environment");
      program.resolve();
      await page.locator("#openProject, #setup").first().waitFor();
      assert.deepEqual(await edges(), before);
      list.resolve();
      await waiting;
      assert.deepEqual(await edges(), before);
      assert.equal(await page.getByText(/couldn’t be read|didn’t report/).count(), 0);
      environment.resolve();
      await page.locator("form#models").waitFor();
      assert.deepEqual(await edges(), before);
    };
    try {
      await page.goto(`${base}#settings/project`);
      await loadsInPlace();
      for (const [models, teams, held] of [
        [0, ["writing"], false],
        [1, ["writing", "pages", "studio"], false],
        [5, ["writing"], false],
        // Open tickets hold a chosen model back and add their link to the footers.
        [4, ["writing"], true],
        // An older factory names no models.
        [undefined, ["writing"], true],
      ] as const) {
        // One visit to learn how many rows there are, and the next one to use it.
        const { modelChoices, ...row } = rowWith(models ?? 0, [...teams], held && models !== undefined);
        rows[0] = { ...row, ...(models !== undefined && modelChoices && { modelChoices }) };
        data.open = held ? ["one", "two"] : [];
        await page.reload();
        await page.locator("form#models").waitFor();
        assert.equal(
          await page.getByRole("combobox", { name: /^Effort for/ }).count(),
          (models ?? -1) + (held ? 1 : 0),
        );
        program = Promise.withResolvers();
        list = Promise.withResolvers();
        environment = Promise.withResolvers();
        await page.reload();
        await loadsInPlace();
      }
    } finally {
      answerAll();
    }
  });

  // A held save keeps its draft across editing, an open-ticket check and a cancelled departure.
  test(`settings stay aligned and protect held changes at ${width}px`, async (t) => {
    const { page, base, data, button, presses, fits } = await setup(t, width, [
      {
        ...docs,
        modelChoices: { models: [], providerProblems: [] },
      },
    ]);
    data.operations = ["ChangeProject", "SetAdmission"];
    data.docsWork = true;
    await page.route("**/data/environment", (route) =>
      route.fulfill({ json: { revision: "two", environment: "null" } }),
    );
    await page.goto(`${base}?project=docs#settings/project`);
    const teams = page.getByLabel("Tracker teams");
    const tools = page.getByLabel("Tools and packages");
    const save = button("Save project settings");
    await page.getByText("Nothing set", { exact: true }).waitFor();
    await unfold(page);
    await page.locator("#tracker-work").getByRole("button", { name: "View 2 open tickets" }).waitFor();
    const placement = () =>
      save.evaluate((node) => {
        const button = node.getBoundingClientRect();
        const card = node.closest("form")?.getBoundingClientRect();
        return { x: button.x, y: button.y - (card?.y ?? 0), width: button.width };
      });
    const before = await placement();
    const fields = [page.getByLabel("Start mode"), page.getByLabel("Open ticket limit"), page.getByLabel("Work type")];
    assert.equal((await tools.boundingBox())?.x, (await fields[0]?.boundingBox())?.x);
    assert.equal((await teams.boundingBox())?.x, (await fields[0]?.boundingBox())?.x);
    const boxes = await Promise.all(fields.map((field) => field.boundingBox()));
    assert.ok(boxes[0]);
    for (const box of boxes) {
      assert.ok(box);
      assert.equal(box.x, boxes[0].x);
      assert.equal(box.width, boxes[0].width);
    }
    await teams.fill("Writing");
    assert.deepEqual(await placement(), before);
    assert.equal(await save.getAttribute("aria-disabled"), "true");
    await teams.press("Enter");
    assert.equal(presses.length, 0);
    const open = page.locator("#tracker-work").getByRole("button", { name: "View 2 open tickets" });
    await open.click();
    const dialog = page.getByRole("dialog", { name: "Open tickets" });
    const ticket = dialog.getByRole("link", { name: "one", exact: true });
    const [opened] = await Promise.all([page.waitForEvent("popup", { timeout: 5000 }), ticket.click()]);
    await opened.waitForURL(`${base}?project=docs#ticket/one/0`);
    await opened.close();
    assert.equal(page.url(), `${base}?project=docs#settings/project`);
    assert.equal(await teams.inputValue(), "Writing");
    await dialog.getByRole("button", { name: "Close" }).click();
    const leave = page.getByRole("link", { name: "All projects" }).first();
    page.once("dialog", (prompt) => {
      assert.match(prompt.message(), /Tracker and work/);
      return prompt.dismiss();
    });
    await leave.click();
    assert.equal(await teams.inputValue(), "Writing");
    await fits();
    page.once("dialog", (prompt) => prompt.accept());
    await leave.click();
    await page.waitForURL(/#settings$/);

    data.docsWork = false;
    await page.goto(`${base}?project=docs#settings/project`);
    await unfold(page);
    await teams.fill("Writing");
    await page.getByText("Unsaved changes", { exact: true }).waitFor();
    const ready = await placement();
    const response = Promise.withResolvers<void>();
    await page.route("**/data/actions", async (route) => {
      await response.promise;
      return route.fulfill({ json: { state: "refused", code: "invalid_request" } });
    });
    try {
      await save.click();
      await page.getByText("Sending project settings…", { exact: true }).waitFor();
      assert.deepEqual(await placement(), ready);
    } finally {
      response.resolve();
    }
    await page
      .getByRole("status")
      .filter({ hasText: "The factory refused these settings. Check the fields and try again." })
      .waitFor();
    assert.equal(await teams.inputValue(), "Writing");
  });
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
    if (ticket) await page.locator(".ticket .paper h1").waitFor();
    else {
      await page.getByText("New starts open").waitFor();
      await page
        .locator("main")
        .getByRole("link", { name: /^Shop\b/ })
        .click();
      await unfold(page);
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
  // The default board has no project header until it answers. The list always sends one.
  const release = Promise.withResolvers<void>();
  await page.route("**/data/board", async (route) => {
    if (!route.request().headers()["x-board-project"]) await release.promise;
    await route.fallback();
  });
  const selected = page.waitForRequest(
    (request) => request.url().endsWith("/data/board") && !request.headers()["x-board-project"],
  );
  rows[0] = { ...docs, requestId };
  const open = form.getByRole("link", { name: "Open project" });
  await Promise.all([selected, open.waitFor()]);
  // The list can already show counts. Only the selected board changes the name to a local link.
  const name = page.locator("main").getByRole("link", { name: /^Docs\b/ });
  assert.equal(await name.getAttribute("href"), "/?project=docs#settings/project");
  release.resolve();
  await name.and(page.locator('[href="#settings/project"]')).waitFor();
  await form.getByText("Docs is ready").waitFor();
  await open.focus();
  data.failed = true;
  await form.getByText(/This is an old answer/).waitFor();
  assert.equal(await open.count(), 0);
  await form.locator('[role="status"]:focus').filter({ hasText: "Docs is ready" }).waitFor();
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

// Why: without a first project each read of the board is refused. That takes away what the factory told, not the form.
test("a refusal on a first run hides the project being set up and keeps what is typed", async (t) => {
  const row = { requestId: "request-1", name: "secret", state: "setting_up" } as const;
  const { page, button, base, data, fits } = await setup(t, 400, [row]);
  await page.goto(base);
  await page.getByText("secret").first().waitFor();
  await button("Add project").click();
  await page.getByLabel("Repository").fill("acme/docs");
  data.failed = true;
  await page.clock.fastForward(60_000);
  await page.getByText("secret").first().waitFor({ state: "detached" });
  assert.equal(await page.getByLabel("Repository").inputValue(), "acme/docs");
  await fits();
  data.failed = false;
  await page.clock.fastForward(5_000);
  await page.getByText("secret").first().waitFor({ state: "attached" });
  assert.equal(await page.getByLabel("Repository").inputValue(), "acme/docs");
});

// Why: a list change invalidates an open confirmation and cannot settle a lost stop. Only its project receipt can.
test("a project press stays with its revision and receipt through list changes", async (t) => {
  const rows: ProjectRow[] = [shop, docs];
  const { page, base, data, presses, receipts, button, detached, answers } = await setup(t, 1280, rows);
  await page.goto(`${base}?project=docs#settings/project`);
  const stop = button("Stop project Docs");
  await unfold(page);
  await stop.click();
  await button("Stop").waitFor();
  await page.evaluate(() => {
    location.hash = "#overview";
  });
  await detached();
  await page.getByText("No active runs").waitFor();
  await page.goBack();
  await unfold(page);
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
  await button("Start").click();
  await detached();
  await sent;
  assert.partialDeepStrictEqual(presses[1], { kind: "start_project", projectId: "docs", revision: "four" });
  rows[1] = docs;
  answers.push({ state: "done" });
  await stop.click();
  // Why: the last ready row can't say how starts stand after Stop until a new list arrives.
  data.failed = true;
  await button("Stop").click();
  await detached();
  await page.locator("#entry-docs:focus").waitFor();
  await page.getByText(/Project controls wait for a new answer/).waitFor();
  await page.locator("dd").filter({ hasText: "Refreshing…" }).waitFor();
  assert.ok(await stop.isDisabled());
  await page.getByRole("link", { name: "All projects" }).click();
  // Shop keeps what was known of it. Docs waits for the list that follows its Stop.
  await page
    .locator("#entry-shop")
    .getByText(/Automatic · New starts open/)
    .waitFor();
  assert.equal(
    await page
      .locator("#entry-docs")
      .getByText(/New starts/)
      .count(),
    0,
  );
  assert.ok(await button("Add project").isDisabled());
  assert.equal(await page.getByText(/Connected · Last read/).count(), 0);
});

// Why: a failed first read has no previous list and needs a retry of the list itself.
test("project settings can retry a failed first project list read", async (t) => {
  const { page, base, data, button, fits, late } = await setup(t, 400, [shop, docs]);
  data.failed = true;
  const list = Promise.withResolvers<void>();
  await page.route("**/data/projects", async (route) => {
    await list.promise;
    return route.fallback();
  });
  await page.goto(`${base}?project=docs#settings/project`);
  await page.locator("main .skeleton").first().waitFor();
  list.resolve();
  await page.getByText("0 open · 8 places").waitFor();
  assert.equal(await page.getByText(/couldn't be read/).count(), 0);
  await late();
  await page.getByText("Projects couldn't be read.", { exact: true }).waitFor();
  assert.equal(await page.getByText(/Old project list|The project list is old/).count(), 0);
  assert.equal(await button("Stop project Docs").count(), 0);
  await fits();
  data.failed = false;
  await Promise.all([page.waitForRequest("**/data/projects"), button("Retry project list").click()]);
  await page.getByRole("heading", { name: "Docs", exact: true }).waitFor();
  await unfold(page);
  assert.ok(await button("Stop project Docs").isEnabled());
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
  // The home route loads its view and shared card components, then reads the week's cost.
  const later = /\/(Overview|RunResults|TicketCard|visits|Costs|model|periods)-/;
  for (const url of loaded.filter((url) => /\.(js|css)$/.test(url) && !later.test(url)))
    assert.ok(html.includes(new URL(url).pathname), url);
  assert.ok(!loaded.some((url) => url.includes("/Factory-")));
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
  await main.getByRole("link", { name: /^Shop\b/ }).click();
  await unfold(page);
  const tracker = main.locator("dd").filter({ hasText: /Linear .*No answer/ });
  const noSync = "The factory didn't report a successful sync.";
  await tracker.getByTitle(noSync).hover();
  assert.ok((await tracker.ariaSnapshot()).includes(`Last sync unknown. ${noSync}`));
  const setupCard = main.locator("section").filter({ has: page.getByRole("heading", { name: "Project details" }) });
  assert.deepEqual(await setupCard.locator("dt").allTextContents(), ["Repository", "Linear team"]);
  assert.equal(await setupCard.getByText("The factory doesn't tell the board.", { exact: true }).count(), 2);
  await page.getByText(/New starts open/).waitFor();
  await button("Sync now").click();
  await button("Sync now").and(page.locator(":focus")).waitFor();
  await page.getByText(/Try again at/).waitFor();
  assert.ok(await button("Sync now").isDisabled());
  await page.getByRole("link", { name: "All projects" }).click();
  await page.getByText("0 open · 3 places · 0 waiting for you").waitFor();
  loaded.length = 0;
  data.partial = true;
  // Becoming visible asks again for every active read, including the tracker if it was left running.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const unknown = main.getByText("0 open · 3 places · Waiting count unknown");
  const reason = "Incomplete information about approvals. More decisions may be waiting.";
  await unknown.getByTitle(reason).hover();
  assert.ok((await unknown.ariaSnapshot()).includes(`Waiting count unknown. ${reason}`));
  assert.ok(!loaded.some((url) => url.endsWith("/data/queue")));
  await main.getByRole("link", { name: /^Docs\b/ }).click();
  await page.waitForURL(`${base}?project=docs#settings/project`);
  await page.getByText(/New starts closed · Draining/).waitFor();
  await unfold(page);
  await fits();
  // Why: only an older factory can tell us about starts from the board alone.
  data.failed = true;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.getByText(/Project controls wait for a new answer/).waitFor();
  await main
    .locator("#starts")
    .getByText(/New starts closed · Draining/)
    .waitFor();
  assert.ok(await button("Stop project Docs").isDisabled());
  data.failed = false;
  data.list = { state: "listed", rows: [shop] };
  await page.reload();
  await page.locator("aside").getByRole("link", { name: "Shop", exact: true }).waitFor();
  const missingState = "The factory didn't report this project's state.";
  await explained(main, "State unavailable", missingState);
  await explained(main.locator("#starts"), "Starts couldn't be read", missingState);
  data.list = { state: "older", projectIds: ["shop", "docs"] };
  await page.setViewportSize({ width: 400, height: 820 });
  await page.goto(`${base}#/projects`);
  await page.getByText(/factory is older/).waitFor();
  await main.getByText(/Automatic · New starts open/).waitFor();
  await main.getByRole("link", { name: /^shop\b/ }).click();
  await main.getByText("New starts open", { exact: true }).waitFor();
  await main.getByRole("link", { name: "All projects" }).click();
  assert.equal(await button("Add project").count(), 0);
  assert.equal(await button("Stop project Shop").count(), 0);
  assert.equal(
    await main.getByRole("link", { name: /^docs\b/ }).getAttribute("href"),
    "/?project=docs#settings/project",
  );
  await fits();
  await page.goto(`${base}?project=missing#settings/project`);
  await main.getByRole("heading", { name: "Project not found" }).waitFor();
  assert.deepEqual(await main.locator("a, button, section").allInnerTexts(), ["All projects"]);
});

// Settings names the running factory version, including when an older factory cannot report it.
for (const width of [1280, 400]) {
  test(`Settings shows both versions and explains an unavailable factory version at ${width}px`, async (t) => {
    const { page, base, data, fits } = await setup(t, width, [shop]);
    const running = "a".repeat(40);
    const version = {
      state: "available",
      running,
      available: "b".repeat(40),
      waitingFor: [],
      sentence: "A newer version is available.",
      mayChoose: false,
    } as const;
    const list = data.list;
    data.list = { ...list, version: { ...version, waitingFor: [] } };

    await page.goto(`${base}#settings`);
    const main = page.locator("main");
    const board = main.getByText(`Board ${manifest.version}`, { exact: false });
    const factory = main.getByText(`Factory ${running}`, { exact: true });
    const unavailable = main.getByText("The factory didn’t report its version.", { exact: true });
    await board.waitFor();
    await factory.waitFor({ timeout: 3000 });
    await fits();

    data.list = { ...list, version: { ...version, state: "current", running: "unknown", waitingFor: [] } };
    await page.clock.runFor(6000);
    await unavailable.waitFor();
    await factory.waitFor({ state: "detached" });
    await board.waitFor();
    await fits();

    data.list = list;
    await page.reload();
    await main.getByRole("link", { name: /^Shop\b/ }).waitFor();
    await unavailable.waitFor();
    await board.waitFor();
  });
}

// Why: selecting a project must neither move it nor lend its numbers or a failed read to another row.
test("Settings keeps engine order and retries one project from an old System link", async (t) => {
  const { page, base, button, data, fits, late } = await setup(t, 1280, [shop, docs]);
  const main = page.locator("main");
  data.docsWork = true;
  const shopFacts = main.getByText("0 open · 3 places · 0 waiting for you · Automatic · New starts open");
  const docsFacts = main
    .getByText("2 open · 8 places · Waiting count unknown")
    .filter({ hasText: " · Manual · New starts closed" });
  // A missing board can't display the peek, so there is no ticket to close before reading the list.
  await page.goto(`${base}?project=missing#settings?peek=item-1`);
  await shopFacts.waitFor();
  await docsFacts.waitFor();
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
    await main.getByText(`Board ${manifest.version}`, { exact: false }).waitFor();
    const reason = "2 open tickets aren't loaded.";
    await docsFacts.getByTitle(reason).hover();
    assert.ok((await docsFacts.ariaSnapshot()).includes(`Waiting count unknown. ${reason}`));
    await button("Retry Docs").waitFor();
    assert.equal(await page.getByRole("link", { name: "System" }).count(), 0);
    assert.equal(await main.getByRole("button", { name: /Stop project/ }).count(), 0);
    assert.deepEqual(await main.getByRole("link").locator("strong").allInnerTexts(), ["Shop", "Docs"]);
    assert.equal(
      await main.getByRole("link", { name: id === "shop" ? /^Shop\b/ : /^Docs\b/ }).getAttribute("href"),
      "#settings/project",
    );
    await fits();
  }
  data.unavailable = "shop";
  await page.reload();
  await docsFacts.waitFor();
  await main.locator(".skeleton").first().waitFor();
  assert.equal(await main.getByText(/couldn't be read|Open count unknown/).count(), 0);
  await late();
  await main.getByText("This project couldn't be read.").waitFor();
  await explained(main, "Open count unknown", "The board couldn't be read.");
  await explained(main, "Waiting count unknown", "The board couldn't be read.");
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

// Why: a failed refresh leaves an earlier board in memory. It stays with its time, and only a long silence is a problem.
test("the project page keeps the last starts with their time and keeps focus after Retry on a phone", async (t) => {
  const { page, base, button, fits, data, late } = await setup(t, 400, [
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
  await page
    .getByRole("link", { name: /^Shop\b/ })
    .and(page.locator(":focus"))
    .waitFor();
  await page.keyboard.press("Enter");
  await page.waitForURL(`${base}#settings/project`);
  await page.locator("main h2:focus").filter({ hasText: "Project settings" }).waitFor();
  await unfold(page);
  assert.equal(
    await page.getByRole("link", { name: "acme/shop" }).getAttribute("href"),
    "https://github.com/acme/shop",
  );
  await page.getByText("From when the project was added.").waitFor();
  const starts = page.locator("#starts");
  const facts = starts.locator("dd");
  await starts.getByText("New starts open", { exact: true }).waitFor();
  assert.deepEqual(await facts.allInnerTexts(), ["0 open · 3 places", "Automatic", "New starts open"]);
  assert.equal(await starts.locator("button, input, select").count(), 0);
  data.unavailable = "shop";
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page
    .locator("main")
    .getByText(/^As of \d\d:\d\d\.$/)
    .waitFor();
  assert.deepEqual(await facts.allInnerTexts(), ["0 open · 3 places", "Automatic", "New starts open"]);
  assert.equal(await page.getByText(/Old board answer/).count(), 0);
  await late();
  await page.getByText(/Old board answer/).waitFor();
  assert.deepEqual(await facts.allInnerTexts(), ["0 open · 3 places", "Automatic", "New starts open"]);
  data.unavailable = "";
  await Promise.all([page.waitForRequest("**/data/board?retry=1"), button("Retry").press("Enter")]);
  await starts.getByText("New starts open").waitFor({ timeout: 3000 });
  await page.locator("main h2:focus").filter({ hasText: "Project settings" }).waitFor({ timeout: 1000 });
  await fits();
  assert.deepEqual(
    (await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id),
    [],
  );
  data.missing = true;
  await page.reload();
  const unreported = "The board didn't report capacity or start mode.";
  await explained(starts, "Starts couldn't be read", unreported);
  data.missing = false;
  await button("Retry").press("Enter");
  await page.getByText("0 open · 3 places").waitFor({ timeout: 3000 });
  await page.locator("section:focus").filter({ hasText: "Starts" }).waitFor({ timeout: 1000 });
  data.missing = true;
  await page.getByRole("link", { name: "All projects" }).click();
  const row = page.locator("main .projectEntry");
  await row.getByText(/^As of \d\d:\d\d · 0 open · 3 places/).waitFor();
  await late();
  await button("Retry Shop").waitFor();
  await explained(row, "Open count unknown", unreported);
  await explained(row, "Start mode unknown", unreported);
  await explained(row, "Starts couldn't be read", unreported);
  await row.getByText("0 waiting for you", { exact: true }).waitFor();
  data.missing = false;
  await Promise.all([page.waitForRequest("**/data/board?retry=1"), button("Retry Shop").click()]);
  await page.getByText(/0 open · 3 places/).waitFor({ timeout: 3000 });
});

// A list update can remove links or block additions while the owner is using the keyboard.
test("settings keep focus when the list withdraws a control", async (t) => {
  const rows: ProjectRow[] = [{ ...shop, repository: "acme/shop" }];
  const { page, base, data, button } = await setup(t, 1280, rows);
  const refresh = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const main = page.locator("main");
  await page.goto(`${base}#settings/project`);
  await unfold(page);
  await main.getByRole("link", { name: "acme/shop" }).focus();
  rows[0] = shop;
  await refresh();
  await main.locator("section:focus").filter({ hasText: "Project details" }).waitFor();
  await main.getByRole("link", { name: "Open", exact: true }).focus();
  rows[0] = { ...shop, state: "starting" };
  await refresh();
  await main.locator("h2:focus").filter({ hasText: "Project settings" }).waitFor();
  await main.getByRole("link", { name: "All projects" }).click();
  const add = button("Add project");
  await add.focus();
  data.failed = true;
  await refresh();
  await main.getByText(/Project controls wait for a new answer/).waitFor();
  assert.ok(await add.isDisabled());
  await page.keyboard.press("Enter");
  await add.and(page.locator(":focus")).waitFor();
  assert.equal(await page.getByRole("dialog").count(), 0);
  data.failed = false;
  data.list = { state: "older", projectIds: ["shop"] };
  await refresh();
  await main.locator("h2:focus").filter({ hasText: "Projects" }).waitFor();
});

test("archived projects stay readable with new starts closed", async (t) => {
  const rows: ProjectRow[] = [{ ...shop, state: "archived" }];
  const { page, base, data, button } = await setup(t, 1280, rows);
  await page.goto(`${base}#settings/project`);
  await page.getByText("New starts closed", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: /^(Stop|Start) project/ }).count(), 0);
  data.missing = true;
  await page.reload();
  const starts = page.locator("#starts");
  await starts.getByText("New starts closed").waitFor();
  await page.locator("#missingStarts").waitFor();
  const unknown = starts.locator(`dd [title="The board didn't report capacity or start mode."]`);
  assert.deepEqual(await unknown.allTextContents(), ["Unknown", "Unknown"]);
  // Retry can lose its whole section if the factory no longer serves this project.
  rows.length = 0;
  await button("Retry").press("Enter");
  await page.locator("main h2:focus").filter({ hasText: "Project not found" }).waitFor();
});

// Why: a failed first read leaves the tracker unknown. Only a successful answer can rule it out.
test("the project can retry an unreadable queue until the factory reports no tracker", async (t) => {
  const { page, base, button } = await setup(t, 400, [shop]);
  await page.route("**/data/queue", (route) => route.abort());
  await page.route("**/data/queue/now", (route) => route.fulfill({ json: { projectId: "shop", asking: false } }));
  await page.goto(`${base}?project=shop#settings/project`);
  await unfold(page);
  await explained(
    page.locator("main"),
    "Tracker couldn't be read",
    "The factory didn't return a usable tracker status for this project.",
  );
  await Promise.all([page.waitForRequest("**/data/queue/now"), button("Retry").press("Enter")]);
  await page.getByText("No readable tracker").waitFor();
  await page.locator("section:focus").filter({ hasText: "Tracker" }).waitFor();
  assert.equal(await page.getByRole("button", { name: /^(Retry|Sync now|Syncing…)$/ }).count(), 0);
});

// Admission and tracker changes save separately. Current tracker settings and their sources survive reload.
test("project settings save ticket starts and tracker settings separately", async (t) => {
  const rows: ProjectRow[] = [
    {
      ...shop,
      settings: {
        allowedTeamIds: { current: { value: ["pages"], source: "file" } },
        teams: { current: [{ id: "pages", name: "Pages" }] },
        workType: { current: { value: "ticket_with_review", source: "file" } },
      },
    },
  ];
  const { page, base, data, button, presses, fits } = await setup(t, 400, rows);
  data.operations = ["SetAdmission", "ChangeProject"];
  await page.route("**/data/actions", (route) => {
    const press = route.request().postDataJSON();
    presses.push(press);
    if (press.kind === "set_admission") {
      data.admission = { mode: press.mode, maxOpen: press.maxOpen };
      return route.fulfill({ json: { state: "done" } });
    }
    rows[0] = {
      ...shop,
      revision: "two",
      requestId: press.commandId,
      settings: {
        allowedTeamIds: { current: { value: ["writing"], source: "change" } },
        teams: { current: [{ id: "writing", name: "Writing" }] },
        workType: { current: { value: press.workType, source: "change" } },
      },
    };
    return route.fulfill({ json: { state: "accepted" } });
  });
  await page.goto(`${base}#settings/project`);
  const places = page.getByLabel("Open ticket limit");
  await unfold(page);
  const teams = page.getByLabel("Tracker teams");
  const work = page.getByLabel("Work type");
  assert.equal(await teams.inputValue(), "Pages");
  assert.equal(await work.inputValue(), "ticket_with_review");
  const tracker = page.locator("#tracker-work");
  assert.equal(await tracker.getByText("Current value from the project file.", { exact: true }).count(), 2);
  await places.fill("0");
  await button("Save start policy").click();
  assert.equal(await places.getAttribute("aria-invalid"), "true");
  assert.equal(presses.length, 0);
  await page.getByLabel("Tracker teams").fill("Writing");
  await page.getByLabel("Start mode").selectOption("manual");
  await places.fill("5");
  await button("Save start policy").click();
  await page.getByRole("status").filter({ hasText: "Start policy saved." }).waitFor();
  assert.equal(await page.getByLabel("Tracker teams").inputValue(), "Writing");
  await page.getByLabel("Work type").selectOption("Without agent review");
  await button("Save project settings").click();
  await page.getByText("Project settings saved.", { exact: true }).waitFor();
  assert.partialDeepStrictEqual(presses[1], {
    kind: "change_project",
    revision: "one",
    linearTeams: ["Writing"],
    workType: "ticket_without_validation",
  });
  await page.reload();
  await unfold(page);
  assert.equal(await page.getByLabel("Work type").inputValue(), "ticket_without_validation");
  assert.equal(await teams.inputValue(), "Writing");
  assert.equal(await tracker.getByText("Current value from a saved project change.", { exact: true }).count(), 2);
  assert.equal(await page.getByLabel("Start mode").inputValue(), "manual");
  assert.equal(await places.inputValue(), "5");
  await tracker.getByText("For the next ticket. The factory restarts the project automatically.").waitFor();
  await fits();

  await page.setViewportSize({ width: 1280, height: 840 });
  await page.reload();
  await tracker.getByText("Current value from a saved project change.", { exact: true }).first().waitFor();
  assert.equal(await teams.inputValue(), "Writing");
  assert.equal(await work.inputValue(), "ticket_without_validation");
  await fits();

  rows[0] = {
    ...shop,
    linearTeam: "Pages",
    setup: { workType: "ticket_with_review", baseBranch: "main", model: "demo", effort: "medium" },
  };
  await page.reload();
  await tracker.getByText("Current teams unknown. Enter every team that supplies tickets.").waitFor();
  await tracker.getByText("Choose whether a second agent reviews changes.").waitFor();
  assert.equal(await teams.inputValue(), "");
  assert.equal(await work.inputValue(), "");
});

// A later setup save and stop leave only the earlier refusal, with or without a reload.
test("project settings show why the factory refused a team change", async (t) => {
  const rows: ProjectRow[] = [shop];
  const { page, base, data, button, presses, fits } = await setup(t, 1280, rows);
  data.operations = ["ChangeProject"];
  data.lead = { model: "example-current", effort: "medium" };
  await page.route("**/data/actions", (route) => {
    const press = route.request().postDataJSON();
    presses.push(press);
    const { commandId } = press;
    if (press.kind === "stop_project") {
      const requestId = rows[0]?.requestId;
      assert.ok(requestId);
      rows[0] = { ...shop, revision: "three", requestId, state: "paused" };
      return route.fulfill({ json: { state: "done" } });
    }
    if (press.workType) {
      rows[0] = { ...shop, revision: "two", requestId: commandId, since: "2026-12-30T12:00:00Z" };
      return route.fulfill({ json: { state: "accepted" } });
    }
    rows.push({
      name: "Shop",
      changeOf: shop.projectId,
      requestId: commandId,
      state: "refused",
      since: "2026-12-30T11:00:00Z",
      problem: { step: "checking", code: "team_not_found", subject: "Missing" },
    });
    return route.fulfill({ json: { state: "accepted" } });
  });
  await page.goto(`${base}#settings/project`);
  const teamsField = page.getByLabel("Tracker teams");
  await teamsField.waitFor();
  assert.ok(
    await teamsField.evaluate((element: HTMLInputElement) => {
      const style = getComputedStyle(element);
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      if (!context) return false;
      context.font = style.font;
      return (
        context.measureText(element.placeholder).width <
        element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      );
    }),
  );
  await teamsField.fill("Writing");
  await button("Add team").press("Enter");
  await page.keyboard.type("Missing");
  await page.keyboard.press("Enter");
  await page
    .locator("#linearTeams-error")
    .filter({ hasText: /"Missing"/ })
    .waitFor();
  const added = page.getByLabel("Team 2");
  assert.equal(await added.inputValue(), "Missing");
  await added.and(page.locator(":focus")).waitFor();
  await added.fill("");
  await added.press("Enter");
  assert.equal(presses.length, 1);
  await page.locator("#linearTeams-error").filter({ hasText: "Enter a team name or remove this line." }).waitFor();
  await added.and(page.locator(":focus")).waitFor();
  await page.reload();
  await page
    .locator("#linearTeams-error")
    .filter({ hasText: /"Missing"/ })
    .waitFor({ timeout: 3000 });
  await page.getByRole("link", { name: "All projects" }).click();
  await page.getByText(/Change refused.*"Missing"/).waitFor();
  await page
    .locator("main")
    .getByRole("link", { name: /^Shop\b/ })
    .click();
  await page.getByLabel("Work type").selectOption("With agent review");
  await button("Save project settings").click();
  await page.getByRole("status").filter({ hasText: "Project settings saved." }).waitFor();
  await unfold(page);
  await button("Stop project Shop").click();
  await button("Stop").click();
  const earlier = page.getByText(/Earlier attempt.*"Missing"/);
  const warning = page.getByText(/didn’t report when the settings changed/);
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await button("Start project Shop").waitFor();
    assert.equal(await warning.count(), 0);
    await earlier.waitFor();
    await fits();
    await page.getByRole("link", { name: "All projects" }).click();
    const entry = page.locator(".projectEntry").filter({ hasText: "Shop" });
    await entry.getByText("Stopped", { exact: true }).waitFor();
    assert.equal(await warning.count(), 0);
    await earlier.waitFor();
    if (!reload) await entry.getByRole("link").click();
    else {
      await page.reload();
      await entry.getByText("Stopped", { exact: true }).waitFor();
      await earlier.waitFor();
      assert.equal(await warning.count(), 0);
    }
  }
});

// Saving start policy retires a refused team draft and keeps the dated refusal as history after reload.
test("a team refusal stays an earlier attempt after saving start policy and reloading", async (t) => {
  const rows: ProjectRow[] = [shop];
  const { page, base, data, button, fits } = await setup(t, 400, rows);
  data.operations = ["ChangeProject", "SetAdmission"];
  const refusedAt = "2026-12-30T11:00:00Z";
  await page.route("**/data/actions", (route) => {
    const press = route.request().postDataJSON();
    if (press.kind === "set_admission") {
      data.admission = { mode: press.mode, maxOpen: press.maxOpen };
      return route.fulfill({ json: { state: "done" } });
    }
    assert.equal(press.kind, "change_project");
    rows.push({
      name: "Shop",
      changeOf: shop.projectId,
      requestId: press.commandId,
      state: "refused",
      since: refusedAt,
      problem: { step: "checking", code: "team_not_found", subject: "Missing" },
    });
    return route.fulfill({ json: { state: "accepted" } });
  });

  await page.goto(`${base}#settings/project`);
  const teams = page.getByLabel("Tracker teams");
  await unfold(page);
  await teams.fill("Missing");
  await button("Save project settings").click();
  await teams.and(page.locator(":focus")).waitFor();
  assert.equal(await teams.getAttribute("aria-invalid"), "true");
  await page.getByLabel("Start mode").selectOption("manual");
  await button("Save start policy").click();
  await page.getByText("Start policy saved.", { exact: true }).waitFor();
  const earlier = page.getByText(/Earlier attempt.*"Missing"/);
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await earlier.waitFor({ timeout: 3000 });
    const time = earlier.locator(`time[datetime="${refusedAt}"]`);
    assert.ok(await time.innerText());
    assert.equal(await teams.inputValue(), reload ? "" : "Missing");
    assert.equal(await teams.getAttribute("aria-invalid"), "false");
    assert.equal(await teams.and(page.locator(":focus")).count(), 0);
    assert.equal(await page.getByText("Couldn’t save.", { exact: true }).count(), 0);
    assert.equal(await page.getByLabel("Start mode").inputValue(), "manual");
    await fits();
  }
});

// A choice made from the project file stays what is shown and sent, and a late refusal is never left in a fold.
test("a phone keeps a chosen work type in sight and opens the card for its refusal", async (t) => {
  const settings = {
    allowedTeamIds: { current: { value: ["writing"], source: "file" }, next: ["pages"] },
    workType: { current: { value: "ticket_with_review", source: "file" } },
  };
  const rows: ProjectRow[] = [
    { ...shop, settings: { ...settings, workType: { ...settings.workType, next: "own_checks" } } },
  ];
  const { page, base, data, button, late, fits } = await setup(t, 400, rows);
  data.operations = ["ChangeProject", "SetAdmission"];
  const answer = Promise.withResolvers<void>();
  const sent: Record<string, string>[] = [];
  await page.route("**/data/actions", async (route) => {
    const press = route.request().postDataJSON();
    sent.push(press);
    await answer.promise;
    rows.push({
      name: "Shop",
      changeOf: shop.projectId,
      requestId: press.commandId,
      state: "refused",
      since: "2026-12-30T11:00:00Z",
      problem: { step: "checking", code: "provider_unavailable" },
    });
    return route.fulfill({ json: { state: "accepted" } });
  });
  await page.goto(`${base}#settings/project`);
  await unfold(page);
  await page.getByText("pages · own_checks", { exact: true }).waitFor();
  await button("Project controls").click();
  await page.locator(".lifecycle :focus").waitFor();
  const work = page.getByLabel("Work type");
  await work.selectOption("own_checks");
  rows[0] = { ...shop, settings };
  await late();
  await page.getByText("pages", { exact: true }).waitFor();
  await page.getByText("pages · own_checks", { exact: true }).waitFor({ state: "detached" });
  assert.equal(await work.inputValue(), "own_checks");
  await work.press("Control+Enter");
  const fold = page.locator("#tracker-work .settingsFold button");
  await fold.click();
  assert.equal(await fold.getAttribute("aria-expanded"), "false");
  answer.resolve();
  await page.locator("#tracker-work").getByText("Couldn’t save.").waitFor();
  await page.locator("#tracker-work .settingsMessage:focus").waitFor();
  assert.equal(await page.locator("#models").getByText("Couldn’t save.").count(), 0);

  // The refusal of another card takes neither the words nor the keyboard of this one.
  const limit = page.getByLabel("Open ticket limit");
  await limit.fill("5");
  const startsAnswer = Promise.withResolvers<void>();
  await page.unroute("**/data/actions");
  await page.route("**/data/actions", async (route) => {
    await startsAnswer.promise;
    return route.fulfill({ json: { state: "refused", code: "forbidden" } });
  });
  await limit.press("Enter");
  const starts = page.locator("#ticket-starts");
  await starts.getByText("Saving start policy…").waitFor();
  await starts.locator(".settingsFold button").click();
  startsAnswer.resolve();
  await starts.locator(".settingsMessage:focus").waitFor();
  assert.equal(await fold.getAttribute("aria-expanded"), "true");
  assert.deepEqual(
    sent.map(({ workType }) => workType),
    ["own_checks"],
  );
  await fits();
});

// Reloading during a change still lets the later refusal replace the checking state.
test("project settings show a refusal that arrives after reloading during a check", async (t) => {
  const prior = { ...shop, requestId: "earlier-save", since: "2026-12-30T10:00:00Z" };
  const rows: ProjectRow[] = [{ ...prior, state: "starting", changeOf: shop.projectId, requestId: "latest-change" }];
  const { page, base, data, late } = await setup(t, 1280, rows);
  data.operations = ["ChangeProject"];
  data.restarting = true;
  await page.goto(`${base}#settings/project`);
  await page.locator("main .pill.blue").getByText("Starting", { exact: true }).waitFor();
  await page.reload();
  await page.locator("main .pill.blue").getByText("Starting", { exact: true }).waitFor();
  assert.ok(await page.getByLabel("Tracker teams").isDisabled());
  rows[0] = prior;
  rows.push({
    name: "Shop",
    changeOf: shop.projectId,
    requestId: "latest-change",
    state: "refused",
    since: "2026-12-30T11:00:00Z",
    problem: { step: "checking", code: "team_ambiguous", subject: "Writing" },
  });
  data.restarting = false;
  await late();
  await page
    .locator("#linearTeams-error")
    .filter({ hasText: /"Writing"/ })
    .waitFor();
});

// Board age and missing counts must leave the entire project row linked.
test("project row texts open settings with fresh and old answers", async (t) => {
  const { page, base, data } = await setup(t, 1280, [shop, docs]);
  data.partial = true;
  await page.goto(`${base}#settings`);
  const row = page.getByRole("list", { name: "Projects" }).getByRole("listitem").filter({ hasText: "Shop" });
  await row.locator("a .projectChevron").waitFor();
  for (const old of [false, true]) {
    for (const label of [
      "Shop",
      "Ready",
      "Waiting count unknown",
      /0 open/,
      "Automatic",
      "New starts open",
      ...(old ? [/As of /] : []),
    ]) {
      if (old) {
        data.unavailable = "shop";
        await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
        await row.getByText(/As of /).waitFor();
      }
      await row.getByText(label, { exact: true }).filter({ visible: true }).click({ timeout: 3000 });
      await page.waitForURL(`${base}#settings/project`, { timeout: 3000 });
      data.unavailable = "";
      await page.getByRole("link", { name: "All projects" }).click();
      await row.getByText("Waiting count unknown", { exact: true }).filter({ visible: true }).waitFor();
    }
  }
  await page.getByRole("button", { name: /^Find or do/ }).click();
  const palette = page.getByRole("dialog", { name: "Find or do" });
  await palette.getByRole("combobox").fill("shop settings");
  await palette.getByRole("option", { name: "Shop settings" }).click();
  await page.waitForURL(`${base}#settings/project`);
  await page.getByRole("button", { name: /^Find or do/ }).click();
  await palette.getByRole("combobox").fill("docs settings");
  await palette.getByRole("option", { name: "Docs settings" }).click();
  await page.waitForURL(`${base}?project=docs#settings/project`);
});

for (const width of [1440, 400]) {
  // A missing source value must be explained beside the focused control without sending the draft.
  test(`missing environment source values are explained in view at ${width}px`, async (t) => {
    const { page, base, data, button, presses, fits } = await setup(t, width, [shop]);
    data.operations = ["ChangeProject"];
    await page.route("**/data/environment", (route) =>
      route.fulfill({ json: { revision: "one", environment: "null" } }),
    );
    await page.goto(`${base}#settings/project`);

    await openCommands(page);
    const source = page.getByLabel("Sandbox source");
    const environment = page.locator("#project-options");
    await environment.getByText(/A model writes steps from your list/).waitFor();
    const command = environment.getByRole("textbox", { name: "Test command" });
    const labelBox = await environment.getByText("Test command", { exact: true }).boundingBox();
    const sourceBox = await source.boundingBox();
    const commandBox = await command.boundingBox();
    const introStatus = await environment.getByText("Nothing set", { exact: true }).boundingBox();
    assert.ok(labelBox && sourceBox && commandBox && introStatus);
    assert.ok(introStatus.x >= commandBox.x && introStatus.x < commandBox.x + 20);
    assert.equal(commandBox.height, sourceBox.height);
    if (width === 400) assert.ok(labelBox.y < commandBox.y);
    else assert.ok(labelBox.x + labelBox.width < commandBox.x);
    const instructions = page.getByLabel("Dockerfile instructions");
    const save = button("Save environment");
    for (const [option, label, example, message] of [
      ["image", "Container image", "node:24", "Enter a container image."],
      ["dockerfile", "Dockerfile path", "docker/Dockerfile", "Enter a Dockerfile path."],
      ["devcontainer", "Dev container path", ".devcontainer/devcontainer.json", "Enter a dev container path."],
    ] as const) {
      await source.selectOption(option);
      const field = page.getByRole("textbox", { name: label, exact: true });
      await save.click();
      await field.and(page.locator(":focus")).waitFor();
      assert.equal(await field.getAttribute("aria-invalid"), "true", label);
      const error = page.getByRole("alert").filter({ hasText: message });
      const fieldBox = await field.boundingBox();
      const errorBox = await error.boundingBox();
      assert.ok(fieldBox && errorBox);
      assert.ok(fieldBox.y >= 0 && errorBox.y + errorBox.height <= 840);
      assert.ok(errorBox.y >= fieldBox.y + fieldBox.height && errorBox.y - fieldBox.y - fieldBox.height <= 12);
      assert.ok(
        (await field.getAttribute("aria-describedby"))?.split(" ").includes((await error.getAttribute("id")) ?? ""),
      );
      assert.equal(await field.getAttribute("placeholder"), example);
      assert.equal(await instructions.count(), option === "dockerfile" ? 1 : 0);
      await field.fill(example);
      await error.waitFor({ state: "detached" });
    }
    await source.selectOption("");
    assert.equal(await instructions.count(), 0);
    assert.deepEqual(presses, []);
    await fits();
  });
}

test("a refused Dockerfile environment change keeps the owner's draft and shows why", async (t) => {
  const rows: ProjectRow[] = [shop];
  const { page, base, data, button, fits } = await setup(t, 400, rows);
  const instructions = "RUN printf '%s\\n' broken\nRUN exit 1";
  data.operations = ["ChangeProject"];
  await page.route("**/data/environment", (route) => route.fulfill({ json: { revision: "one", environment: "null" } }));
  await page.route("**/data/actions", (route) => {
    const press = route.request().postDataJSON();
    assert.deepEqual(JSON.parse(press.environment), { run: "container", dockerfile: "Dockerfile", instructions });
    rows.push({
      name: "Shop",
      changeOf: shop.projectId,
      requestId: press.commandId,
      state: "refused",
      problem: { step: "checking", code: "project_files_invalid" },
    });
    return route.fulfill({ json: { state: "accepted" } });
  });

  await page.goto(`${base}#settings/project`);
  await openCommands(page);
  await page.getByLabel("Sandbox source").selectOption("dockerfile");
  await page.getByLabel("Dockerfile path").fill("Dockerfile");
  const field = page.getByLabel("Dockerfile instructions");
  await field.fill(instructions);
  const save = button("Save environment");
  await save.click();
  await save
    .locator("..")
    .getByRole("status")
    .filter({ hasText: /project file/i })
    .waitFor();
  assert.equal(await field.inputValue(), instructions);
  assert.equal(await page.getByLabel("Dockerfile path").inputValue(), "Dockerfile");
  await save.and(page.locator(":focus")).waitFor();
  await fits();
});

test("an accepted Dockerfile change shows the saved revision's build failure", async (t) => {
  const projectId = "00000000-0000-4000-8000-000000000001" as typeof shop.projectId;
  const project = { ...shop, projectId, name: "shop" };
  const rows: ProjectRow[] = [project];
  const { page, base, data, button, fits } = await setup(t, 400, rows);
  data.operations = ["ChangeProject"];
  let environment = "null";
  const reason = "Step 2/3: RUN exit 1\n\tERROR: exit code 1. <b>Build stopped.</b>";
  const visibleReason = "Step 2/3: RUN exit 1\n  ERROR: exit code 1. <b>Build stopped.</b>";
  const failedBuild = { state: "failed", since: "2027-01-01T10:00:00.000Z", untrustedOutput: reason };
  let build = failedBuild;
  const engine = createServer((request, response) => {
    const current = rows[0];
    const answer = request.url?.startsWith("/v1/capabilities")
      ? {
          versions: { bootstrap: 1, families: [{ family: "public", majors: [1], current: 1, deprecated: [] }] },
          authorizedChoices: [projectId],
          operations: ["ListInstanceProjects"],
        }
      : {
          acceptsProjects: true,
          projects: [
            {
              ...current,
              environment,
              ...(current?.revision === "two" && {
                environmentBuild: build,
              }),
            },
          ],
        };
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(answer));
  }).listen(0, "127.0.0.1");
  t.after(() => {
    engine.close();
    engine.closeAllConnections();
  });
  await once(engine, "listening");
  const address = engine.address();
  assert.ok(address && typeof address === "object");
  const projects = boardProjects({ baseUrl: `http://127.0.0.1:${address.port}`, token: "test", projectId }, 0);
  const folder = mkdtempSync(join(realpathSync(tmpdir()), "board-environment-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const known = sessions(folder);
  const entry = known.enter(known.newCode());
  assert.ok(entry.ok);
  const port = Number(await freePort());
  t.after(await serveBoard({ port, files: new Map(), sessions: known, projects }));
  const readBoard = (path: string) =>
    new Promise<unknown>((resolve, reject) => {
      const headers = {
        Host: `${HOST}:${port}`,
        "Sec-Fetch-Site": "same-origin",
        Cookie: `board-${port}=${entry.session}`,
        "X-Board-Key": entry.key,
        "X-Board-Project": projectId,
      };
      request({ host: "127.0.0.1", port, path, headers }, (response) => resolve(json(response)))
        .on("error", reject)
        .end();
    });
  await page.route("**/data/projects", async (route) => route.fulfill({ json: await readBoard("/data/projects") }));
  await page.route("**/data/environment", async (route) =>
    route.fulfill({ json: await readBoard("/data/environment") }),
  );
  await page.route("**/data/actions", (route) => {
    const press = route.request().postDataJSON();
    assert.equal(press.revision, "one");
    assert.deepEqual(JSON.parse(press.environment), {
      run: "container",
      dockerfile: "Dockerfile",
      instructions: "RUN exit 1",
    });
    environment = press.environment;
    rows[0] = { ...project, revision: "two", requestId: press.commandId };
    return route.fulfill({ json: { state: "accepted" } });
  });

  await page.goto(`${base}?project=${projectId}#settings/project`);
  await openCommands(page);
  await page.getByLabel("Sandbox source").selectOption("dockerfile");
  await page.getByLabel("Dockerfile path").fill("Dockerfile");
  await page.getByLabel("Dockerfile instructions").fill("RUN exit 1");
  await button("Save environment").click();
  await page.getByText("Environment settings saved.", { exact: true }).waitFor();
  await page.getByText("Build failed", { exact: true }).waitFor();
  // The notice at the top says what to change and leads there.
  await page.getByText("Sandbox build failed.", { exact: true }).waitFor();
  await page.getByText("Correct the sandbox source and save again.", { exact: true }).first().waitFor();
  await button("View setup").click();
  await page.locator("#project-options h2:focus").waitFor();
  const output = page.locator("pre").filter({ hasText: "<b>Build stopped.</b>" });
  assert.equal(await output.textContent(), visibleReason);
  assert.ok(!JSON.stringify(await readBoard("/data/projects")).includes("environmentBuild"));
  await fits();
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.reload();
  assert.equal(await output.textContent(), visibleReason);
  await fits();

  build = { ...failedBuild, state: "future_state" };
  const reported = await readBoard("/data/environment");
  assert.partialDeepStrictEqual(reported, { revision: "two", environment });
  assert.ok(reported && typeof reported === "object" && !Object.hasOwn(reported, "environmentBuild"));
});

for (const stop of [false, true]) {
  test(`a refused environment command shows the stored value after ${stop ? "stopping" : "saving start policy"}`, async (t) => {
    const rows: ProjectRow[] = [shop];
    const { page, base, data, button } = await setup(t, stop ? 1280 : 400, rows);
    data.operations = ["ChangeProject", "SetAdmission"];
    const environment = JSON.stringify({ run: "container", commands: { test: "pnpm test", build: "pnpm build" } });
    await page.route("**/data/environment", (route) =>
      route.fulfill({ json: { revision: rows[0]?.revision, environment } }),
    );
    await page.route("**/data/actions", (route) => {
      const press = route.request().postDataJSON();
      if (press.kind === "stop_project") {
        rows[0] = { ...shop, revision: "two", state: "paused" };
        return route.fulfill({ json: { state: "done" } });
      }
      if (press.kind === "set_admission") {
        data.admission = { mode: press.mode, maxOpen: press.maxOpen };
        return route.fulfill({ json: { state: "done" } });
      }
      assert.equal(JSON.parse(press.environment).commands.test, "pnpm bad");
      rows.push({
        name: "Shop",
        changeOf: shop.projectId,
        requestId: press.commandId,
        state: "refused",
        problem: { step: "checking", code: "project_files_invalid" },
      });
      return route.fulfill({ json: { state: "accepted" } });
    });
    await page.goto(`${base}#settings/project`);
    await openCommands(page);
    const command = page.getByLabel("Test command");
    await command.fill("pnpm bad");
    await button("Save environment").click();
    await page.getByText("Couldn’t save.", { exact: true }).waitFor();
    assert.equal(await command.inputValue(), "pnpm bad");
    const build = page.getByLabel("Build command");
    await build.fill("pnpm compile");

    await unfold(page);
    if (stop) {
      await button("Stop project Shop").click();
      await button("Stop").click();
      await button("Start project Shop").waitFor();
    } else {
      await page.getByLabel("Start mode").selectOption("manual");
      await button("Save start policy").click();
      await page.getByText("Start policy saved.", { exact: true }).waitFor();
    }
    const earlier = page.getByText(/Earlier attempt.*project file/i);
    await earlier.waitFor();
    assert.equal(await command.inputValue(), "pnpm bad");
    assert.equal(await build.inputValue(), "pnpm compile");
    await page.reload();
    await earlier.waitFor();
    await openCommands(page);
    assert.equal(await command.inputValue(), "pnpm test");
  });
}

for (const width of [1280, 400]) {
  test(`an owner approves only the displayed setup at ${width}px`, async (t) => {
    const rows: ProjectRow[] = [shop];
    const { page, base, data, button, fits } = await setup(t, width, rows);
    data.operations = ["ChangeProject"];
    const first = `RUN printf 'setup ✓' # \u202eabc\u202c \\u{200b}\nRUN echo \u200b${"package".repeat(90)}\n`;
    const next = "RUN echo replacement\n";
    let proposal: string | undefined = first;
    const approvals: string[] = [];
    await page.route("**/data/environment", (route) =>
      route.fulfill({
        json: {
          revision: rows[0]?.revision,
          environment: environmentText(
            JSON.stringify({ run: "container", tools: "A CLI", proposedInstructions: proposal }),
          ),
        },
      }),
    );
    await page.route("**/data/actions", (route) => {
      const press = route.request().postDataJSON();
      const { approveSetup } = JSON.parse(press.environment);
      assert.equal(press.kind, "change_project");
      assert.equal(press.projectId, shop.projectId);
      assert.equal(press.revision, "one");
      approvals.push(approveSetup);
      if (width === 400 && approvals.length === 1) proposal = next;
      if (approveSetup !== proposal) return route.fulfill({ json: { state: "refused", code: "stale_revision" } });
      proposal = undefined;
      rows[0] = { ...shop, revision: "two", requestId: press.commandId };
      return route.fulfill({ json: { state: "accepted" } });
    });
    await page.goto(`${base}#settings/project`);
    const waiting = page.getByText("Setup needs approval.", { exact: true });
    const text = page.locator("pre");
    await waiting.waitFor();
    assert.equal(
      await text.textContent(),
      `RUN printf 'setup ✓' # \\u{202e}abc\\u{202c} \\u{5c}u{200b}\nRUN echo \\u{200b}${"package".repeat(90)}\n`,
    );
    assert.deepEqual(approvals, []);
    await fits();
    const approve = async () => {
      await button("Approve setup").click();
      const question = page.getByRole("dialog", { name: "Approve this setup for Shop?" });
      await question.getByText(/The next ticket uses these steps/).waitFor();
      await question.getByRole("button", { name: "Approve setup" }).click();
    };
    await button("Review setup").click();
    await page.locator("#setup-proposal:focus").waitFor();
    await button("Approve setup").click();
    await page.keyboard.press("Escape");
    assert.deepEqual(approvals, []);
    await approve();
    if (width === 400) {
      await text.filter({ hasText: "RUN echo replacement" }).waitFor();
      assert.equal(await text.textContent(), next);
      assert.deepEqual(approvals, [first]);
      await approve();
    }
    await page.getByText("Setup approved.", { exact: true }).waitFor();
    await waiting.waitFor({ state: "detached" });
    assert.deepEqual(approvals, width === 400 ? [first, next] : [first]);
  });
}

for (const width of [1280, 400]) {
  const changeTools = width === 400;
  test(`an environment save ${changeTools ? "replaces" : "keeps"} the setup when tools ${changeTools ? "change" : "stay the same"}`, async (t) => {
    const { page, base, data, presses, button, fits } = await setup(t, width, [shop]);
    data.operations = ["ChangeProject"];
    const manual = "RUN echo owner";
    const approved = `${manual}\n# factory setup ${"a".repeat(64)} ${"b".repeat(64)}\nRUN echo generated\n`;
    const tools = "A CLI";
    await page.route("**/data/environment", (route) =>
      route.fulfill({
        json: {
          revision: "one",
          environment: environmentText(JSON.stringify({ dockerfile: "Dockerfile", tools, instructions: approved })),
        },
      }),
    );
    await page.goto(`${base}#settings/project`);
    const toolField = page.getByLabel("Tools and packages");
    const warning = page.getByText("Unsaved · Approval needed", { exact: true });
    await openCommands(page);
    assert.equal(await page.getByLabel("Dockerfile instructions").inputValue(), manual);
    await toolField.fill("Another CLI");
    await warning.waitFor();
    if (!changeTools) {
      await toolField.fill(tools);
      await warning.waitFor({ state: "detached" });
    }
    await page.getByLabel("Test command").fill("pnpm test");
    await fits();
    await button("Save environment").click();
    await page.getByText(/has not confirmed/).waitFor();
    assert.deepEqual(JSON.parse(presses[0]?.environment ?? "null"), {
      run: "container",
      dockerfile: "Dockerfile",
      tools: changeTools ? "Another CLI" : tools,
      instructions: changeTools ? manual : approved,
      commands: { test: "pnpm test" },
    });
  });
}

test("saving a command does not approve a proposed setup", async (t) => {
  const { page, base, data, presses, button } = await setup(t, 400, [shop]);
  data.operations = ["ChangeProject"];
  await page.route("**/data/environment", (route) =>
    route.fulfill({
      json: {
        revision: "one",
        environment: environmentText(JSON.stringify({ tools: "A CLI", proposedInstructions: "RUN echo proposed" })),
      },
    }),
  );
  await page.goto(`${base}#settings/project`);
  await page.getByRole("heading", { name: "Proposed setup" }).waitFor();
  await openCommands(page);
  await page.getByLabel("Test command").fill("pnpm test");
  await button("Save environment").click();
  await page.getByText(/has not confirmed/).waitFor();
  assert.deepEqual(JSON.parse(presses[0]?.environment ?? "null"), {
    run: "container",
    tools: "A CLI",
    commands: { test: "pnpm test" },
  });
});

test("an unreadable stored setup blocks an environment save", async (t) => {
  const { page, base, data, presses, button } = await setup(t, 400, [shop]);
  data.operations = ["ChangeProject"];
  let instructions = "RUN echo owner";
  await page.route("**/data/environment", (route) =>
    route.fulfill({
      json: { revision: "one", environment: environmentText(JSON.stringify({ instructions })) },
    }),
  );
  await page.goto(`${base}#settings/project`);
  await openCommands(page);
  await page.getByLabel("Test command").fill("pnpm test");
  instructions = "RUN echo owner\n# factory setup incomplete\nRUN echo generated";
  await page.clock.runFor(6000);
  await page.getByText("The factory didn’t report the current environment.", { exact: true }).waitFor();
  assert.equal(await button("Save environment").isDisabled(), true);
  assert.deepEqual(presses, []);
});

test("removing tools saves only the owner's Dockerfile instructions", async (t) => {
  const { page, base, data, presses, button } = await setup(t, 1280, [shop]);
  data.operations = ["ChangeProject"];
  await page.route("**/data/environment", (route) =>
    route.fulfill({
      json: {
        revision: "one",
        environment: environmentText(
          JSON.stringify({
            run: "container",
            dockerfile: "Dockerfile",
            tools: "A CLI",
            instructions: `RUN echo owner\n# factory setup ${"a".repeat(64)} ${"b".repeat(64)}\nRUN echo generated`,
          }),
        ),
      },
    }),
  );
  await page.goto(`${base}#settings/project`);
  await openCommands(page);
  assert.equal(await page.getByLabel("Dockerfile instructions").inputValue(), "RUN echo owner");
  await page.getByLabel("Tools and packages").fill("");
  await button("Save environment").click();
  await page.getByText(/has not confirmed/).waitFor();
  assert.deepEqual(JSON.parse(presses[0]?.environment ?? "null"), {
    run: "container",
    dockerfile: "Dockerfile",
    instructions: "RUN echo owner",
  });
});

test("machine commands are editable and save in machine mode", async (t) => {
  const { page, base, data, presses, button, fits } = await setup(t, 400, [shop]);
  data.operations = ["ChangeProject"];
  const commands = { install: "pnpm install", build: "pnpm build", test: "pnpm test" };
  await page.route("**/data/environment", (route) =>
    route.fulfill({ json: { revision: "one", environment: JSON.stringify({ run: "machine", commands }) } }),
  );
  await page.goto(`${base}#settings/project`);
  await page.getByText("Directly on this Mac", { exact: true }).waitFor();
  assert.equal(await page.getByLabel("Tools and packages").count(), 0);
  await openCommands(page);
  assert.equal(await page.getByLabel("Install command").inputValue(), commands.install);
  assert.equal(await page.getByLabel("Build command").inputValue(), commands.build);
  assert.equal(await page.getByLabel("Test command").inputValue(), commands.test);
  await page.getByLabel("Test command").fill("pnpm test:browser");
  await fits();
  await button("Save environment").click();
  await page.getByText(/has not confirmed/).waitFor();
  assert.deepEqual(JSON.parse(presses[0]?.environment ?? "null"), {
    run: "machine",
    commands: { ...commands, test: "pnpm test:browser" },
  });
});

for (const { width, workType, message } of [
  {
    width: 1280,
    workType: undefined,
    message: "Environment settings saved.",
  },
  {
    width: 400,
    workType: "ticket_without_validation",
    message: "Environment settings saved.",
  },
]) {
  test(`an environment save ${workType ? "with other settings" : "on its own"} keeps its status on return`, async (t) => {
    const rows: ProjectRow[] = [shop];
    const { page, base, data, button, fits } = await setup(t, width, rows);
    data.operations = ["ChangeProject"];
    const original = {
      run: "container",
      dockerfile: "Dockerfile",
      instructions: "RUN node --version",
      tools: "A CLI for querying JSON",
      commands: { test: "pnpm test", install: "corepack enable\npnpm install", build: "pnpm build" },
    };
    let environment = JSON.stringify(original);
    await page.route("**/data/environment", (route) =>
      route.fulfill({ json: { revision: rows[0]?.revision, environment } }),
    );
    await page.route("**/data/actions", (route) => {
      const press = route.request().postDataJSON();
      assert.equal(press.workType, undefined);
      assert.deepEqual(JSON.parse(press.environment), {
        ...original,
        instructions: "RUN exit 1",
        commands: { ...original.commands, test: "pnpm test:browser" },
      });
      environment = press.environment;
      rows[0] = { ...shop, revision: "two", requestId: press.commandId };
      return route.fulfill({ json: { state: "accepted" } });
    });
    await page.goto(`${base}#settings/project`);
    await openCommands(page);
    const command = page.getByLabel("Test command");
    await command.waitFor();
    assert.equal(await command.inputValue(), "pnpm test");
    await command.fill("pnpm test:browser");
    const instructions = page.getByLabel("Dockerfile instructions");
    await instructions.fill("RUN exit 1");
    if (workType) {
      await unfold(page);
      await page.getByLabel("Work type").selectOption(workType);
    }
    await button("Save environment").click();
    const status = page.getByRole("status").getByText(message, { exact: true });
    await status.waitFor();
    if (workType) {
      assert.equal(await page.getByLabel("Work type").inputValue(), workType);
      await page.locator("#tracker-work").getByRole("button", { name: "Discard" }).click();
    }
    await page.evaluate(() => {
      location.hash = "#overview";
    });
    await status.waitFor({ state: "detached" });
    await page.goBack();
    await status.waitFor();
    await fits();
    await page.reload();
    await openCommands(page);
    await command.waitFor();
    assert.equal(await command.inputValue(), "pnpm test:browser");
    assert.equal(await instructions.inputValue(), "RUN exit 1");
    assert.equal(await page.getByLabel("Dockerfile path").inputValue(), "Dockerfile");
    await fits();
  });
}
