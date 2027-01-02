import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { type TestContext, test } from "node:test";
import { AxeBuilder } from "@axe-core/playwright";
import type { Locator } from "playwright-core";
import type { Version } from "../src/new-version.ts";
import { openBrowser } from "./browser.ts";
import { itemRow, openApproval, sampleBoard, sampleQueue } from "./examples.ts";
import { scenarioPage } from "./scenario-page.ts";

const RUNS = "a".repeat(40);
const NEXT = "b".repeat(40);
const CALM = "The factory is updating and comes back in about a minute.";
const available = {
  state: "available",
  running: RUNS,
  available: NEXT,
  changes: ["Starts are faster", "A stopped run keeps its last words"],
  waitingFor: [],
  sentence: "A newer version is available.",
  mayChoose: true,
} as Version;
const waiting = {
  ...available,
  state: "waiting",
  waitingFor: [
    { projectId: "proj-1", itemId: "work", ticket: "TICKET-12" },
    { projectId: "second", itemId: "other", ticket: "TICKET-20" },
  ],
} as Version;

/** The page with its live transport, and a factory behind it that can go away. */
async function setup(t: TestContext, width: number, version: Version | null = available) {
  const address = await scenarioPage(t, readFileSync(new URL("../src/page/live-source.ts", import.meta.url), "utf8"));
  const browser = await openBrowser();
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width, height: 840 },
    reducedMotion: "reduce",
    colorScheme: width === 400 ? "dark" : "light",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.clock.install();
  let ahead = 0;
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const factory = {
    version,
    /** What every read gets instead of an answer. */
    away: undefined as "offline" | "no_answer" | "login_refused" | "pending" | undefined,
    /** An answer to a press. Without one the connection breaks. */
    answer: undefined as object | undefined,
    presses: [] as { commandId: string; kind: string; choice: string }[],
    loads: 0,
    /** The factory no longer has the project of the page. */
    missing: false,
    /** The login may no longer read this project. */
    refuses: undefined as string | undefined,
    /** The list of projects alone gets no answer. */
    listAway: false,
  };
  page.on("load", () => factory.loads++);
  const work = itemRow("work", "TICKET-12", "Keep export fast", "running", { stageId: "implement", phase: "in_turn" });
  const queue = sampleQueue({ at: new Date().toISOString() });
  await page.route("**/data/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/data/actions") {
      factory.presses.push(route.request().postDataJSON());
      return factory.answer ? route.fulfill({ json: factory.answer }) : route.abort();
    }
    if (factory.away === "pending") return;
    if (factory.away === "offline") return route.abort();
    if (factory.away) return route.fulfill({ status: 502, json: { problem: factory.away } });
    const asOf = new Date(Date.now() + ahead).toISOString();
    if (path === "/data/projects" && factory.listAway)
      return route.fulfill({ status: 502, json: { problem: "no_answer" } });
    if (path === "/data/board" && factory.refuses === (route.request().headers()["x-board-project"] ?? "proj-1"))
      return route.fulfill({ status: 502, json: { problem: "login_refused" } });
    if (path === "/data/projects")
      return route.fulfill({
        json: {
          state: "listed",
          rows: ["proj-1", "second"].map((projectId) => ({ projectId, name: `Name of ${projectId}`, state: "ready" })),
          version: factory.version,
        },
      });
    if (path === "/data/board" && factory.missing)
      return route.fulfill({ status: 404, json: { problem: "no_project" } });
    if (path === "/data/board") {
      const projectId = route.request().headers()["x-board-project"] ?? "proj-1";
      const board = sampleBoard({ asOf, approvals: [openApproval({ itemId: "work" })], questions: [] });
      const operations = ["ListHumanSteps", "GetHumanStepDetails", "HumanReport"];
      const admission = { mode: "auto", maxOpen: 3, draining: false, activeItemIds: ["work"] };
      return route.fulfill({
        json: { ...board, projectId, steps: [], items: [work], older: false, admission, operations },
      });
    }
    if (path === "/data/queue")
      return route.fulfill({ json: { ...queue, projectId: route.request().headers()["x-board-project"] ?? "proj-1" } });
    if (path === "/data/numbers") {
      const attempts = [{ itemId: "past", ticket: "TICKET-12", startedAt: asOf, movedAt: asOf, status: "failed" }];
      const cost = { usd: "1.01", atMost: false, unpriced: 0 };
      const spend = { priceListDate: "2030-01-01", tickets: [], unlinked: [{ itemId: "past", cost }] };
      return route.fulfill({ json: { attempts, asOf, older: false, spend } });
    }
    return route.fulfill({ status: 404, json: { problem: "no_answer" } });
  });
  const notice = page.getByRole("region", { name: "Factory update" });
  const button = (name: string) => notice.getByRole("button", { name, exact: true });
  /** Lets the page ask again. */
  const next = (ms = 5_000) => {
    ahead += ms;
    return page.clock.fastForward(ms);
  };
  const usable = async () => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const { violations } = await new AxeBuilder({ page }).analyze();
    assert.deepEqual(
      violations.map(({ id, nodes }) => [id, nodes.map((n) => n.html)]),
      [],
    );
  };
  return { page, base: address, factory, notice, button, next, usable };
}
const seen = (target: Locator) => target.waitFor({ state: "visible" });

for (const width of [1280, 400]) {
  // Why: the owner has to find the update on each page, choose with either hand, and never take a lost press for a start.
  test(`a newer version can be chosen, put away and waited for at ${width} px`, async (t) => {
    const { page, base, factory, notice, button, next, usable } = await setup(t, width);
    for (const hash of ["inbox", "board", "agents", "analytics", "settings", "ticket/work/0", "overview?all=1", ""]) {
      await page.goto(`${base}/#${hash}`);
      await seen(notice.getByText(`Version ${NEXT.slice(0, 12)} of the factory is available`));
      if (width === 400 && hash === "board") {
        await page.setViewportSize({ width: 400, height: 800 });
        const firstTicket = page.locator(".entryRow:visible").first();
        await seen(firstTicket);
        const boardTop = (await firstTicket.boundingBox())?.y ?? 800;
        assert.ok(boardTop < 400, `expected board ticket top < 400 with update notice, got ${boardTop}`);
        await notice.getByText("Details").click();
        await seen(notice.getByText("Starts are faster"));
        await notice.getByText("Details").click();
        await page.getByRole("button", { name: "List", exact: true }).click();
        await seen(firstTicket);
        const listTop = (await firstTicket.boundingBox())?.y ?? 800;
        assert.ok(listTop < 400, `expected list ticket top < 400 with update notice, got ${listTop}`);
        await usable();
        await page.setViewportSize({ width: 400, height: 840 });
      }
    }
    await seen(notice.getByText("Starts are faster"));
    await seen(notice.getByText("Open tickets are interrupted for about a minute and go on afterwards."));
    await seen(notice.getByText(/^No new tickets start\. The update begins when no agent works/));
    // It covers nothing.
    const box = await notice.boundingBox();
    const heading = await page.getByRole("heading", { name: "Needs you" }).boundingBox();
    assert.ok(box && heading && box.y + box.height <= heading.y);
    await usable();

    // Put away and back, by keyboard.
    await button("Put away").focus();
    await page.keyboard.press("Enter");
    await notice.waitFor({ state: "detached" });
    await page.reload();
    await seen(page.getByRole("heading", { name: "Needs you" }));
    if (width === 400) await page.getByRole("button", { name: "Open navigation" }).click();
    const back = page.getByRole("button", { name: "Update available" });
    await back.focus();
    assert.equal(await notice.count(), 0);
    await page.keyboard.press("Enter");
    await seen(page.locator(".update:focus"));

    // Nothing answers. The notice stays as it is, and the same press again keeps its ID.
    await button("Update now").click();
    await seen(notice.getByText(/^No answer came to “Update now”/));
    assert.equal(await page.getByText(CALM).count(), 0);
    await seen(notice.getByText(/is available$/));
    await usable();
    await button("Update now").focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector(".update .answer")?.textContent?.startsWith("No answer"));
    await assert.doesNotReject(async () => {
      while (factory.presses.length < 2) await page.waitForTimeout(20);
    });
    assert.equal(factory.presses[1]?.commandId, factory.presses[0]?.commandId);
    factory.answer = { state: "refused", code: "access_denied" };
    await button("Update once idle").click();
    await seen(notice.getByText(/refused “Update once idle”, so nothing was done/));

    // The factory has the choice, and each page says what it waits for.
    factory.version = waiting;
    factory.answer = { state: "done", version: waiting };
    await button("Update once idle").focus();
    await page.keyboard.press("Enter");
    await seen(notice.getByText(/updates to version .* once it is idle/));
    await seen(page.locator(".update:focus"));
    assert.equal(factory.presses.at(-1)?.choice, "once-idle");
    await seen(notice.getByText(/The queue is paused for this/));
    assert.equal(await notice.getByRole("link", { name: "TICKET-12" }).getAttribute("href"), "#ticket/work/0");
    assert.match(
      (await notice.getByRole("link", { name: "TICKET-20" }).getAttribute("href")) ?? "",
      /^\/\?project=second#ticket\/other/,
    );
    assert.equal(await button("Update once idle").count(), 0);
    await seen(button("Update now"));
    await usable();
    await page.evaluate(() => {
      location.hash = "#board";
    });
    await seen(page.getByText("Paused until the factory has updated"));
    assert.equal(await page.getByRole("button", { name: /^Start / }).count(), 0);
    if (width === 400) {
      await page.setViewportSize({ width: 400, height: 800 });
      const top = (await page.locator(".entryRow:visible").first().boundingBox())?.y ?? 800;
      assert.ok(top < 400, `expected board ticket top < 400 while paused for update, got ${top}`);
      await page.setViewportSize({ width: 400, height: 840 });
    }
    await usable();
    factory.version = available;
    factory.answer = { state: "done", version: available };
    await button("Cancel").click();
    await seen(button("Update once idle"));
    if (width === 1280) await seen(page.getByRole("button", { name: /^Start EX-31/ }));
    assert.equal(await page.getByText("Paused until the factory has updated").count(), 0);
    await next();
    assert.equal(factory.presses.at(-1)?.choice, "cancel");
  });

  // Why: a planned restart needs nobody. The page has to come back by itself and say what runs then.
  test(`a planned update stays calm and names what runs afterwards at ${width} px`, async (t) => {
    const { page, base, factory, notice, button, next, usable } = await setup(t, width);
    await page.goto(base);
    await seen(button("Update now"));
    factory.version = { ...available, state: "updating" };
    factory.answer = { state: "done", version: factory.version };
    await button("Update now").click();
    await seen(notice.getByText(CALM));
    for (const problem of ["offline", "no_answer"] as const) {
      factory.away = problem;
      await next();
      await seen(page.getByRole("main").getByText("Keep export fast").first());
      await seen(notice.getByText(CALM));
    }
    assert.equal(await notice.getByRole("button").count(), 0);
    assert.doesNotMatch(await page.locator("body").innerText(), /terminal|unknown|doesn't answer/i);
    await usable();
    // A request that was never read sends nobody to a terminal either.
    await page.evaluate(() => {
      location.hash = "#ticket/work/2";
    });
    await seen(page.locator("#panel .skeleton").first());
    await seen(notice.getByText(CALM));
    await next();
    assert.doesNotMatch(await page.locator("#panel").innerText(), /terminal|verified/i);
    await page.evaluate(() => {
      location.hash = "";
    });
    // The new factory can refuse the login until it is ready. What it refuses goes at once, and the page stays calm.
    factory.away = "login_refused";
    await next();
    await page.getByText("Keep export fast").first().waitFor({ state: "detached" });
    await seen(notice.getByText(CALM));
    assert.doesNotMatch(await page.locator("body").innerText(), /terminal|unknown|pnpm/i);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    factory.away = undefined;
    factory.version = { state: "current", running: NEXT, waitingFor: [], sentence: "Nothing newer.", mayChoose: true };
    await next(30_000);
    await seen(notice.getByText(`The factory now runs version ${NEXT.slice(0, 12)}`));
    await seen(page.getByText("Keep export fast").first());
    assert.equal(factory.loads, 1);
    await usable();
    await button("Put away").click();
    await notice.waitFor({ state: "detached" });

    factory.version = { ...available, state: "failed", sentence: "The new version didn't start in time." };
    await next();
    await seen(notice.getByText(/failed\. The previous version runs\./));
    await seen(notice.getByText("The new version didn't start in time."));
    await seen(button("Update now"));
    await usable();
    factory.version = { ...available, mayChoose: false };
    await next();
    await seen(notice.getByText(/is available$/));
    assert.deepEqual(await notice.getByRole("button").allInnerTexts(), [""], "only Put away");
    await usable();
  });

  // Why: the last agent can finish between two reads, so nothing says that the scheduled update begins now.
  test(`a scheduled update is announced once the factory goes, and other views keep their content at ${width} px`, async (t) => {
    const { page, base, factory, notice, next, usable } = await setup(t, width, waiting);
    const open = (hash: string) =>
      page.evaluate((to) => {
        location.hash = to;
      }, hash);
    const totals = page.locator(".projectTotals");
    await page.goto(`${base}/#overview?all=1`);
    await seen(notice.getByText(/once it is idle/));
    await page.waitForFunction(() => document.querySelectorAll(".projectTotals .skeleton").length === 0);
    const before = (await totals.innerText()).replace(/\n?\s*· As of \d\d:\d\d/g, "");
    assert.match(before, /Name of second/);
    await open("#board");
    await seen(page.getByRole("main").getByText("Keep export fast").first());
    factory.away = "offline";
    await next();
    await seen(notice.getByText(CALM));
    await seen(page.getByRole("main").getByText("Keep export fast").first());
    // What was read before the silence has its time at once, also while the next answer is on its way.
    factory.away = "pending";
    await open("#settings");
    await seen(page.locator(".projectEntry .old").nth(1));
    await open("#overview?all=1");
    await seen(totals.getByText(/As of/).nth(2));
    factory.away = "offline";
    await next(20_000);
    await seen(totals.getByText(/As of/).nth(2));
    assert.equal((await totals.innerText()).replace(/\n?\s*· As of \d\d:\d\d/g, ""), before);
    assert.doesNotMatch(await page.locator("body").innerText(), /unknown|terminal/i);
    await usable();
    factory.away = undefined;
    factory.version = { state: "current", running: NEXT, waitingFor: [], sentence: "Nothing newer.", mayChoose: true };
    await next();
    await seen(notice.getByText(`The factory now runs version ${NEXT.slice(0, 12)}`));
    assert.equal(factory.loads, 1);

    // The first answer of the restart can also be a refused login.
    factory.version = waiting;
    await next();
    await seen(notice.getByText(/once it is idle/));
    factory.away = "login_refused";
    await next();
    await seen(notice.getByText(CALM));
    assert.equal(await page.getByText("Name of second").count(), 0);
    factory.away = undefined;
    factory.version = { state: "current", running: NEXT, waitingFor: [], sentence: "Nothing newer.", mayChoose: true };
    await next(10_000);
    await seen(notice.getByText(`The factory now runs version ${NEXT.slice(0, 12)}`));
    await seen(totals.getByText("Name of second").first());

    // The address of a ticket whose project is gone shows the notice, too.
    factory.missing = true;
    factory.version = available;
    await page.goto(`${base}/?project=gone#ticket/work/0`);
    await seen(page.getByText(/This factory has no project with the ID/));
    await seen(notice.getByRole("button", { name: "Update now" }));
    await usable();
  });

  // Why: a login that is refused one project may have lost more, so nothing of any project waits for the next answer.
  for (const state of ["waiting", "updating"] as const)
    test(`a refused project takes everything off the page until it is read afresh while ${state} at ${width} px`, async (t) => {
      const { page, base, factory, notice, next, usable } = await setup(t, width, { ...waiting, state });
      const totals = page.locator(".projectTotals");
      await page.goto(`${base}/#overview?all=1`);
      await seen(totals.getByText("Name of second"));
      await page.waitForFunction(() => document.querySelectorAll(".projectTotals .skeleton").length === 0);
      if (state === "waiting") await seen(notice.getByRole("link", { name: "TICKET-20" }));
      // The list doesn't answer, so only the refusal can take the old words away.
      factory.listAway = true;
      factory.refuses = "second";
      await next();
      await totals.waitFor({ state: "detached" });
      assert.doesNotMatch(await page.content(), /Name of|TICKET-|project=second/);
      await usable();
      factory.listAway = false;
      await next();
      await seen(totals.getByText("Name of proj-1"));
      await seen(totals.getByText(/Unavailable/));
      if (state === "updating") await seen(notice.getByText(CALM));
      factory.refuses = undefined;
      await next(60_000);
      await totals.getByText(/Unavailable/).waitFor({ state: "detached" });
      await seen(totals.getByText("Name of second"));
      if (state === "waiting") await seen(notice.getByRole("link", { name: "TICKET-20" }));
      assert.equal(factory.loads, 1);
    });

  // Why: everything is read afresh after a refusal. What somebody types meanwhile is theirs and must not go with it.
  test(`a refusal leaves a half written request for a project as it was at ${width} px`, async (t) => {
    const { page, base, factory, next } = await setup(t, width, null);
    await page.goto(`${base}/#settings/projects`);
    const entries = page.locator(".projectEntry");
    await seen(entries.getByText("Name of second"));
    await page.getByRole("button", { name: "Add project" }).click();
    const field = page.getByLabel("Repository", { exact: true });
    await field.fill("acme/docs");
    factory.listAway = true;
    factory.refuses = "second";
    await next();
    await entries.first().waitFor({ state: "detached" });
    factory.listAway = false;
    await next();
    await seen(entries.getByText("Name of second"));
    assert.equal(await field.inputValue(), "acme/docs");
    assert.ok(await field.evaluate((node) => node === document.activeElement));
  });

  // Why: the owner reads on while the factory is away for any reason, and must not take the old for the present.
  test(`a minute without answers keeps every page as it was at ${width} px`, async (t) => {
    const { page, base, factory, next, usable } = await setup(t, width, null);
    await page.goto(base);
    await seen(page.locator(".need").first());
    const main = page.getByRole("main");
    const open = (hash: string) =>
      page.evaluate((to) => {
        location.hash = to;
      }, hash);
    const pages = {
      "": "Keep export fast",
      "#inbox": "Yours to decide",
      "#board": "Keep export fast",
      "#agents": "Keep export fast",
    };
    const read = async () => {
      const found: Record<string, string> = {};
      for (const [hash, text] of Object.entries(pages)) {
        await open(hash);
        await seen(main.getByText(text).first());
        if (hash === "") await seen(main.getByText("Estimated cost $1.01"));
        if (hash === "#board" && width === 1280) await seen(main.getByText("EX-31").first());
        // "Unknown" is also one of the states to choose from.
        found[hash] = (await main.innerText()).replace("Cancelled\nUnknown\n", "");
        // Costs and the tracker have a time of their own, and an old answer starts nothing.
        for (const own of [" · Out of date", /Linear · .+ago\n|Linear · just now\n/, "Start\n"])
          found[hash] = found[hash]?.replace(own, "") ?? "";
      }
      return found;
    };
    const menu = page.locator("aside nav");
    const before = await read();
    const numbers = await menu.textContent();
    assert.match(numbers ?? "", /Inbox1/);
    const startMode = main.getByLabel("Start mode", { exact: true });
    const limit = main.getByLabel("Open ticket limit", { exact: true });
    await open("#settings/project");
    assert.equal(await startMode.inputValue(), "auto");
    assert.equal(await limit.inputValue(), "3");
    await open("#agents");
    await seen(main.getByText("Keep export fast").first());
    factory.away = "no_answer";
    for (let second = 0; second < 60; second += 5) {
      if (second === 30) factory.away = "offline";
      await next();
    }
    await seen(page.locator("header .live").getByText(/^As of \d\d:\d\d$/));
    const after = await read();
    for (const hash of Object.keys(pages)) {
      // Agents says of the same runs that they are the last reported ones.
      if (hash !== "#agents") assert.equal(after[hash], before[hash]);
      await open(hash);
      await seen(page.locator("main.old"));
      await usable();
    }
    assert.equal(await menu.textContent(), numbers);
    assert.match((await page.locator("aside").textContent()) ?? "", /As of \d\d:\d\d/);
    assert.doesNotMatch(Object.values(after).join() + (await page.locator("body").innerText()), /unknown/i);
    // Nothing can be decided from it.
    await open("#ticket/work/2");
    await seen(page.getByText(/Actions wait for a new answer/));
    assert.equal(await page.getByRole("button", { name: /^(Approve|Reject)/, disabled: false }).count(), 0);
    await open("");
    factory.away = undefined;
    await next();
    await seen(page.locator("header .live").getByText("Live", { exact: true }));
    assert.equal(await page.locator("main.old").count(), 0);
    assert.equal(factory.loads, 1);

    // Only a longer silence is said to be one, and the content still stays.
    factory.away = "no_answer";
    await next();
    await seen(page.locator("header .live").getByText(/^As of/));
    await next(180_000);
    await seen(main.getByText(/The factory doesn't answer/));
    await seen(main.getByText("Keep export fast").first());
    await seen(main.getByRole("button", { name: "Refresh" }));
    await usable();
    for (const hash of [...Object.keys(pages), "#overview?all=1", "#analytics", "#settings"]) {
      await open(hash);
      await page.waitForTimeout(300);
      const text = (await page.locator("body").innerText()).replace("Cancelled\nUnknown\n", "");
      assert.doesNotMatch(text, /unknown/i, hash);
    }
    await open("#settings/project");
    // Previously read values stay visible. Settings this factory never reported are explicitly unknown.
    assert.equal(await startMode.inputValue(), "auto");
    assert.equal(await limit.inputValue(), "3");
    await seen(main.getByText("1 open · 3 places", { exact: true }));
    await seen(main.getByText("Models couldn’t be read.", { exact: true }));
    await seen(main.getByText("The current model settings are kept.", { exact: true }));
    await seen(main.getByText("The factory didn’t report the current environment."));
  });
}
