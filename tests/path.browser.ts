import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { AxeBuilder } from "@axe-core/playwright";
import { chromium, type Page } from "playwright-core";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import { scenarioSource } from "./client.ts";
import { DIGEST_A, itemRow, sampleActivity, openApproval, sampleApprovalDetail, sampleBoard, sampleQueue } from "../../tests/examples.ts";

const now = Date.now();
const at = (minutes) => new Date(now - minutes * 60_000).toISOString();
const row = (n, title, status, extra, progress = {}) => {
  const item = itemRow("item-" + n, "EX-" + n, title, status, extra);
  return {
    ...item,
    startedAt: at(40),
    status: { ...item.status, lastTransitionAt: at(12) },
    progress: { ...item.progress, ...progress },
  };
};
const pull = { pullRequest: { variant: "known", repository: "o/r", number: 7, url: "https://github.com/o/r/pull/7" } };
const merged = { pullRequest: { ...pull.pullRequest, mergeRevision: "abc" } };
const items = [
  row(1, "Keep export fast", "running", { stageId: "implement", phase: "in_turn" }),
  row(2, "Drop the old audit columns", "running", { stageId: "ship", traversalSeq: 3 }),
  row(3, "Say who left a project", "running", { stageId: "ship", traversalSeq: 3 }, { ...pull, waitsFor: { kind: "checks" } }),
  row(4, "Fix the welcome mail", "failed", { stageId: "ship", traversalSeq: 3, endReason: "ci_failed" }, pull),
  row(5, "Round the totals", "delivered", { stageId: "ship", traversalSeq: 3 }, merged),
  row(6, "Name each export", "running", { stageId: "implement", traversalSeq: 4, phase: "in_turn" }, pull),
];
const tools = ["get_work_context", "search", "read_file", "read_file", "edit_file", "run"];
const calls = [
  ...Array.from({ length: 30 }, (_, n) => [tools[n % 6], n, n + 1, n === 17 ? "error" : "finished"]),
  ["run", 48],
];
const source = scenarioSource({
  initial: {
    board: { ...sampleBoard({ asOf: at(0), approvals: [openApproval({ createdAt: at(12) })] }), items },
    approvals: { "appr-2": sampleApprovalDetail() },
    queue: sampleQueue({ at: at(3) }),
    activity: { "run-item-1": sampleActivity(calls) },
    reviews: {
      "item-3": {
        variant: "answered",
        runId: "run-review",
        headRevision: "abc",
        diffDigest: DIGEST_A,
        answer: "ask_owner",
        summary: "The change does what the ticket asks.",
        reasons: [{ code: "weaker_test", text: "The test no longer checks an empty list.", paths: ["src/export.ts"] }],
        lookedAt: ["src/export.ts"],
      },
    },
  },
  now,
});
window.addCall = () => {
  calls.push(["search", 49 + calls.length, 50 + calls.length]);
  source.update({ activity: { "run-item-1": sampleActivity(calls) } }, false);
};
export const liveSource = () => source;
`;

/** Pictures for a person who judges the page. Nothing is written without the folder. */
async function picture(page: Page, name: string) {
  const folder = process.env.PICTURES;
  await page.evaluate(() => Promise.all(document.getAnimations().map(({ finished }) => finished.catch(() => {}))));
  if (folder) await page.screenshot({ path: join(folder, `${name}.png`), fullPage: true });
}

// Why: the parts of a ticket have to be reachable however the owner points at them, and must fit a phone.
test("the breakdown of a card opens by mouse, keyboard and finger", { timeout: 120_000 }, async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const errors: string[] = [];
  const open = async (width: number, hasTouch: boolean) => {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch, isMobile: hasTouch });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${address}/?ui=classic`);
    const bar = page.getByRole("button", { name: "Checks: now · 3 of 6 parts done" });
    await bar.waitFor();
    return { page, bar };
  };
  const fits = (page: Page) =>
    page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  const accessible = async (page: Page) =>
    assert.deepEqual(
      (await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [id, nodes[0]?.html]),
      [],
    );

  const wide = await open(1280, false);
  const breakdown = (page: Page) => page.getByRole("dialog", { name: "Parts of this ticket" });
  await picture(wide.page, "board-1280");
  await wide.bar.hover();
  await breakdown(wide.page).getByText("Pull request #7 is open.").waitFor();
  await picture(wide.page, "card-hover-1280");
  await accessible(wide.page);
  await wide.page.mouse.move(0, 0);
  await breakdown(wide.page).waitFor({ state: "hidden" });
  await wide.page.getByRole("link", { name: "EX-3 Say who left a project" }).focus();
  await wide.page.keyboard.press("Tab");
  await wide.page.keyboard.press("Tab");
  assert.ok(await wide.bar.evaluate((button) => button === document.activeElement));
  await breakdown(wide.page).waitFor();
  await wide.page.keyboard.press("Escape");
  await breakdown(wide.page).waitFor({ state: "hidden" });

  await wide.page.keyboard.press("Enter");
  await breakdown(wide.page).waitFor();
  await wide.page.keyboard.press("Escape");
  await breakdown(wide.page).waitFor({ state: "hidden" });
  // A screen reader sends only the click.
  await wide.bar.evaluate((button: HTMLElement) => button.click());
  await breakdown(wide.page).waitFor();
  await wide.page.keyboard.press("Tab");
  await breakdown(wide.page).waitFor({ state: "hidden" });

  const phone = await open(400, true);
  await picture(phone.page, "board-400");
  const box = await phone.bar.boundingBox();
  assert.ok(box && box.height >= 44);
  await phone.bar.tap();
  await breakdown(phone.page).getByText("Pull request #7 is open.").waitFor();
  await picture(phone.page, "card-tap-400");
  assert.ok(await fits(phone.page));
  const popup = await breakdown(phone.page).boundingBox();
  assert.ok(popup && popup.x >= 0 && popup.x + popup.width <= 400);
  assert.ok(await phone.page.locator(".pathCard:visible").evaluate((card) => card.scrollWidth <= card.clientWidth));

  for (const { page, width } of [
    { page: wide.page, width: 1280 },
    { page: phone.page, width: 400 },
  ])
    for (const [item, says] of [
      ["item-2", "The change waits for your approval."],
      ["item-4", "Not reached"],
      ["item-6", "The ticket was sent back and goes through its parts again."],
    ] as const) {
      await page.goto(`${address}/?ui=classic#/items/${item}`);
      await page.getByRole("heading", { name: "Path" }).waitFor();
      await page.getByRole("main").getByText(says).first().waitFor();
      await picture(page, `${item}-${width}`);
      assert.ok(await fits(page));
      await accessible(page);
      const solid = await page
        .locator(".parts > li")
        .evaluateAll((parts) =>
          parts
            .filter((part) => getComputedStyle(part).borderInlineStartStyle === "solid")
            .map((part) => part.dataset.part),
        );
      assert.deepEqual([...new Set(solid)], item === "item-6" ? [] : ["done"]);
      const current = page.locator('.parts > [aria-current="step"]');
      assert.equal(await current.count(), item === "item-4" ? 0 : 1);
    }

  // Why: the newest action has to be in sight by itself, and the keyboard has to reach the ones before it.
  for (const theme of ["Solarized Dark", "Paper"] as const)
    for (const { page, width } of [
      { page: wide.page, width: 1280 },
      { page: phone.page, width: 400 },
    ]) {
      const name = theme === "Paper" ? `paper-${width}` : `${width}`;
      await page.goto(`${address}/?ui=classic#/`);
      await page.getByText(theme, { exact: true }).click();
      await page.getByRole("heading", { name: "Waits for your approval" }).waitFor();
      await picture(page, `board-${name}`);
      await accessible(page);

      await page.goto(`${address}/?ui=classic#/items/item-3`);
      await page.getByText("The reviewer wants you to look at the change.").waitFor();
      await page.getByText("What the reviewer wrote").click();
      await page.getByText("The test no longer checks an empty list. (src/export.ts)").waitFor();
      await picture(page, `review-${name}`);
      await accessible(page);
      assert.ok(await fits(page));

      await page.goto(`${address}/?ui=classic#/items/item-1`);
      // The calls that the round before has added are gone.
      await page.reload();
      const live = page.getByRole("region", { name: "What the agent does" });
      const newest = live.getByText("Runs a command, for 0:12");
      await newest.waitFor();
      const inSight = (text: typeof newest) =>
        text.evaluate((line) => {
          const box = line.closest(".live")?.getBoundingClientRect();
          const { top, bottom } = line.getBoundingClientRect();
          return box !== undefined && top >= box.top - 1 && bottom <= box.bottom + 1;
        });
      assert.ok(await inSight(newest));
      await picture(page, `live-${name}`);
      await accessible(page);
      assert.ok(await fits(page));
      await live.focus();
      await page.keyboard.press("Home");
      const first = live.getByText("Read the ticket, 0:01").first();
      for (let tries = 0; tries < 50 && !(await inSight(first)); tries += 1) await page.waitForTimeout(50);
      assert.ok(await inSight(first));
      // Whoever reads an earlier line stays there while new ones come, and at the end follows them again.
      const lines = live.getByRole("listitem");
      const add = async () => {
        const count = await lines.count();
        await page.evaluate("addCall()");
        await lines.nth(count).waitFor();
      };
      await add();
      assert.ok(await inSight(first));
      await page.keyboard.press("End");
      for (let tries = 0; tries < 50 && !(await inSight(lines.last())); tries += 1) await page.waitForTimeout(50);
      await add();
      assert.ok(await inSight(lines.last()));
    }
  assert.deepEqual(errors, []);
});
