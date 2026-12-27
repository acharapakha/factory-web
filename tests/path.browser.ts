import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { AxeBuilder } from "@axe-core/playwright";
import { chromium, type Page } from "playwright-core";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import { scenarioSource } from "./client.ts";
import { itemRow, openApproval, sampleApprovalDetail, sampleBoard, sampleQueue } from "../../tests/examples.ts";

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
const tasks = (...phases) => ({
  variant: "known",
  omitted: 0,
  items: phases.map((phase, n) => ({ assignmentId: "a" + n, state: "unknown", run: { runId: "r" + n, phase } })),
});
const reviewed = (item, ...phases) => ({ ...item, status: { ...item.status, tasks: tasks(...phases) } });
const items = [
  row(1, "Keep export fast", "running", { stageId: "implement", phase: "in_turn" }),
  reviewed(row(2, "Drop the old audit columns", "running", { stageId: "ship", traversalSeq: 3 }), "completed", "completed"),
  reviewed(row(3, "Say who left a project", "running", { stageId: "ship", traversalSeq: 3 }, { ...pull, waitsFor: { kind: "checks" } }), "completed", "completed"),
  reviewed(row(4, "Fix the welcome mail", "failed", { stageId: "ship", traversalSeq: 3, endReason: "ci_failed" }, pull), "completed", "completed"),
  reviewed(row(5, "Round the totals", "delivered", { stageId: "ship", traversalSeq: 3 }, merged), "completed", "completed"),
  row(6, "Name each export", "running", { stageId: "implement", traversalSeq: 4, phase: "in_turn" }, pull),
];
const source = scenarioSource({
  initial: {
    board: { ...sampleBoard({ asOf: at(0), approvals: [openApproval({ createdAt: at(12) })] }), items },
    approvals: { "appr-2": sampleApprovalDetail() },
    queue: sampleQueue({ at: at(3) }),
  },
  now,
});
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
    await page.goto(address);
    const bar = page.getByRole("button", { name: "Checks: now · 4 of 6 parts done" });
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
      await page.goto(`${address}/#/items/${item}`);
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
  assert.deepEqual(errors, []);
});
