import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { type TestContext, test } from "node:test";
import { AxeBuilder } from "@axe-core/playwright";
import { chromium, type Locator, type Page } from "playwright-core";
import { STAND_IN } from "./engine.ts";
import { MAIN, startBoard } from "./start-board.ts";

const SHOP = "00000000-0000-4000-8000-000000000001";
const DOCS = "00000000-0000-4000-8000-000000000002";

/** The board in a real browser, signed in, with a stand-in for a factory of the projects `shop` and `docs`. */
async function setup(t: TestContext, { width = 1280, older = false } = {}) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "projects-")));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const lives = (child: ChildProcess) => {
    const closed = once(child, "close");
    t.after(async () => {
      child.kill("SIGKILL");
      await closed;
    });
    return child;
  };
  const api = lives(
    spawn("bash", [STAND_IN, "usual", ...(older ? [] : ["--projects"])], {
      env: { ...process.env, NODE: process.execPath },
      stdio: ["ignore", "pipe", "inherit", "ipc"],
    }),
  );
  assert.ok(api.stdout);
  let apiUrl = "";
  for await (const line of createInterface({ input: api.stdout }))
    if (line.startsWith("API ")) {
      apiUrl = line.slice(4);
      break;
    }
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    FACTORY_API_URL: apiUrl,
    FACTORY_TOKEN: "synthetic-alice",
    FACTORY_PROJECT: older ? "proj-1" : SHOP,
    FACTORY_BOARD_ROOT: join(folder, "board"),
  };
  await startBoard(env, lives);
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    hasTouch: width === 400,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const address = `http://factory.localhost:${env.FACTORY_BOARD_PORT}`;
  await page.goto(address);
  const made = execFileSync(process.execPath, [MAIN, "code"], { env, encoding: "utf8" });
  await page.getByLabel("One-time code").fill(/[A-Z0-9]{4}-[A-Z0-9]{4}/.exec(made)?.[0] ?? "");
  await page.keyboard.press("Enter");
  return {
    page,
    address,
    card: (name: string) => page.locator(".project").filter({ has: page.getByRole("heading", { name, exact: true }) }),
    async factory(control: object | string) {
      const answer = once(api, "message");
      api.send(control);
      assert.deepEqual((await answer)[0], "changed");
    },
  };
}

/** Nothing on the page is out of reach, for whoever looks at a phone or doesn't look at all. */
async function assertUsable(page: Page, what: string) {
  // What is still fading in has less contrast than it will have.
  await page.waitForFunction(() => document.getAnimations().every(({ playState }) => playState !== "running"));
  const { violations } = await new AxeBuilder({ page }).analyze();
  assert.deepEqual(
    violations.map(({ id, nodes }) => [id, nodes[0]?.html]),
    [],
    what,
  );
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(wide, 0, `${what} scrolls sideways`);
  for (const control of await page.locator("main :is(button, .field, a.astryx-button)").all()) {
    const box = await control.boundingBox();
    if (box) assert.ok(box.height >= 44, `${what}: ${await control.evaluate(({ outerHTML }) => outerHTML)}`);
  }
}
/** The place stays with whoever works without a mouse. */
const assertFocused = async (on: Locator, what: string) => {
  await on.waitFor();
  // The page moves the place just after it has drawn what is new.
  const ends = Date.now() + 2_000;
  while (!(await on.evaluate((element) => element === document.activeElement)))
    assert.ok(Date.now() < ends, `not the place of the focus: ${what}`);
};
const picture = async (page: Page, name: string) => {
  const folder = process.env.BOARD_PICTURES;
  if (folder) await page.screenshot({ path: join(folder, `${name}.png`), fullPage: true });
};

// Why: both projects have an item of the same ID. A question for the wrong one looks right.
test("the board shows one project with its name, and another one only as a page of its own", async (t) => {
  const { page, address, card, factory } = await setup(t);
  const header = page.locator("header");
  await header.getByText("shop", { exact: true }).waitFor();
  // An address without a project keeps the one that it got, whatever the server would open next.
  await page.waitForRequest((request) => request.headers()["x-board-project"] === SHOP);
  await page.goto(`${address}/#/items/item-1`);
  const item = page.getByRole("heading", { level: 1 });
  await item.waitFor();
  const inShop = (await item.textContent()) ?? "";
  assert.doesNotMatch(inShop, /Correct the opening hours/);
  await page.getByRole("link", { name: "Back to the board" }).click();
  const all = header.getByRole("link", { name: "All projects" });
  const title = page.getByRole("heading", { level: 1, name: "Projects" });
  await page.evaluate(() => scrollTo(0, 400));
  await all.focus();
  await page.keyboard.press("Enter");
  await assertFocused(title, "the list that was opened");
  assert.equal(await page.evaluate(() => scrollY), 0);
  await page.getByRole("link", { name: "Back to the board" }).focus();
  await page.keyboard.press("Enter");
  await assertFocused(all, "the link that opened the list");
  await page.keyboard.press("Enter");
  await title.waitFor();
  assert.equal(await card("shop").getByRole("link").count(), 0, "the project on the page needs no opening");

  // A chat or the terminal adds one while the page is open.
  await factory({ project: { name: "notes", state: "setting_up" } });
  await card("notes").getByText("The factory sets the project up.").waitFor();
  assert.ok(await card("notes").getByText("Its agents reach no network host yet.").isVisible());
  assert.equal(await card("notes").getByRole("link").count(), 0);
  await assertUsable(page, "the list");
  await picture(page, "list-1280");
  await factory({ project: { name: "notes", state: "ready" } });
  await card("notes").getByRole("link", { name: "Open notes" }).waitFor();

  const asked: (string | undefined)[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/data/")) asked.push(request.headers()["x-board-project"]);
  });
  await card("docs").getByRole("link", { name: "Open docs" }).focus();
  // The old page may still ask until it ends.
  const arrives = page.waitForEvent("framenavigated").then(() => asked.splice(0));
  await page.keyboard.press("Enter");
  await arrives;
  await header.getByText("docs", { exact: true }).waitFor();
  await page.getByRole("heading", { name: /^Waits for your approval/ }).waitFor();
  assert.equal(await header.getByText("shop", { exact: true }).count(), 0);
  assert.equal(page.url(), `${address}/?project=${DOCS}#/`);
  await page.goto(`${address}/?project=${DOCS}#/items/item-1`);
  await item.filter({ hasText: "Correct the opening hours" }).waitFor();
  assert.equal(
    await page.getByText(inShop, { exact: true }).count(),
    0,
    "the item of the same ID in the other project",
  );
  await page.getByRole("link", { name: "Back to the board" }).click();
  await page.getByRole("heading", { name: /^Waits for your approval/ }).waitFor();
  assert.ok(asked.length > 3 && asked.every((project) => project === DOCS), JSON.stringify(asked));

  await page.goto(`${address}/?project=another`);
  const missing = page.getByRole("alert");
  await missing.getByText("This factory has no project with the ID in the page's address.").waitFor();
  assert.ok(await missing.getByText("No such project").isVisible());
  await page.getByRole("link", { name: "All projects" }).click();
  await assertFocused(title, "the list without a board");
  assert.equal(await page.title(), "Projects · Factory board");
  assert.equal(await page.getByRole("link", { name: "Back to the board" }).count(), 0, "there is no board to go to");
  assert.ok(await page.getByRole("button", { name: "Sign out" }).isVisible());
  await assertUsable(page, "the list without a board");
  await card("shop").getByRole("link", { name: "Open shop" }).click();
  await header.getByText("shop", { exact: true }).waitFor();
});

test("the list of projects fits a phone and says when it is old", async (t) => {
  const { page, address, card, factory } = await setup(t, { width: 400 });
  await page.locator("header").getByText("shop", { exact: true }).waitFor();
  await page.goto(`${address}/#/projects`);
  await card("docs").waitFor();
  await assertUsable(page, "the list");
  await picture(page, "list-400");
  const look = (name: string) =>
    card(name)
      .locator(".stateWord")
      .evaluate((word) => getComputedStyle(word).color);
  await factory({ project: { name: "docs", state: "paused" } });
  await card("docs").getByText("Stopped", { exact: true }).waitFor();
  assert.notEqual(await look("shop"), await look("docs"), "a ready project has a colour of its own");
  // The board's own warning would speak of another answer than the list's.
  await page.route("**/data/board", (route) => route.abort());
  await page.waitForEvent("requestfailed", (request) => request.url().endsWith("/data/board"));
  await page.route("**/data/projects", (route) => route.abort());
  await page.getByText("Old answer.").waitFor();
  assert.ok(await card("docs").isVisible());
  assert.equal(await page.getByText(/^The board stopped answering/).count(), 0);
  assert.equal(await page.getByText("As of").count(), 0);
  await assertUsable(page, "an old list");
});

test("the board of a stopped project starts no ticket, and a refused list ends the board", async (t) => {
  const { page, card, factory } = await setup(t);
  await factory("all-ended");
  const starts = page.getByRole("button", { name: /^Start/ });
  await starts.first().waitFor();
  await factory({ project: { name: "shop", state: "paused" } });
  await page.getByRole("link", { name: "All projects" }).click();
  await card("shop").getByText("Stopped", { exact: true }).waitFor();
  await page.getByRole("link", { name: "Back to the board" }).click();
  // The card in the list has the same sentence.
  await page.locator(".queue").getByText("The owner has stopped the project. It starts no tickets.").waitFor();
  assert.equal(await starts.count(), 0);
  await picture(page, "stopped-1280");
  await page.route("**/data/projects", (route) => route.fulfill({ status: 502, json: { problem: "login_refused" } }));
  // A read under way can end the board first, and its link with it.
  await page.evaluate(() => {
    location.hash = "#/projects";
  });
  await page.getByRole("alert").waitFor();
  assert.equal(await page.getByRole("heading", { name: "Projects" }).count(), 0);
});

test("an older factory is said to be older, and its board still works", async (t) => {
  const { page } = await setup(t, { older: true });
  await page.locator("header").getByText("proj-1", { exact: true }).waitFor();
  await page.getByRole("heading", { name: /^Waits for your approval/ }).waitFor();
  await page.getByRole("link", { name: "All projects" }).click();
  await page.getByText("This factory is older and can't list or add projects. Update the factory.").waitFor();
  await assertUsable(page, "an older factory");
});
