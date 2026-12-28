import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { AxeBuilder } from "@axe-core/playwright";
import { chromium, type Page } from "playwright-core";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import { scenarioSource } from "./client.ts";
import { itemRow, sampleActivity, sampleBoard, sampleQueue, visit } from "../../tests/examples.ts";

const now = Date.now();
const at = (minutes) => new Date(now - minutes * 60_000).toISOString();
const row = (n, title, status, extra) => {
  const item = itemRow("item-" + n, "EX-" + n, title, status, extra);
  return { ...item, startedAt: at(95), status: { ...item.status, lastTransitionAt: at(38) } };
};
const LONG = "Writing the tests for an export that has no rows, one row and more rows than fit in one file, in both formats";
const visits = [
  visit("v1", "implement", "run-before", [[88, "Reading the ticket and the export"], [71, "Writing the new column"]], 60, now),
  visit("v2", "review", "run-review", [], 40, now),
  visit("v3", "implement", "run-item-1", [
    [36, "Reading what the review said"],
    [24, "[a link](https://example.org) <b>and markup</b>", ["Write the tests", "Run them"]],
    [12, LONG, ["Run all tests", "Correct the notes for the release"]],
  ], undefined, now),
];
const working = row(4, "Sort the totals", "running", { stageId: "implement", phase: "in_turn" });
const stopped = { ...working, progress: { ...working.progress, waitsFor: { kind: "resume" } } };
const board = () => ({
  ...sampleBoard({ asOf: new Date().toISOString(), approvals: [] }),
  items: [
    row(1, "Keep export fast", "running", { stageId: "implement", phase: "in_turn", traversalSeq: 3 }),
    row(2, "Name each export", "failed", { stageId: "implement" }),
    row(3, "Round the totals", "failed", { stageId: "implement" }),
    stopped,
  ],
  checkpoints: [{ runId: "run-item-1", now: LONG }],
});
const source = scenarioSource({
  initial: {
    board: board(),
    queue: sampleQueue({ at: at(3) }),
    activity: { "run-item-1": sampleActivity([["read_file", 1, 2], ["run", 40]]) },
    checkpoints: { "item-1": visits, "item-2": [visit("v1", "implement", "run-2", [], 50, now), visit("v2", "implement", "run-3", [], 40, now)], "item-4": [visit("v1", "implement", "run-item-4", [[30, "Sorting"]], undefined, now)] },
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

// Why: these are the words of an agent. They have to read as such, never as the factory's, and must fit a phone.
test("a ticket shows the steps its agent told, and its card the present one", { timeout: 120_000 }, async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const errors: string[] = [];
  for (const theme of ["Solarized Dark", "Paper"] as const)
    for (const width of [1280, 400]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await context.newPage();
      page.on("pageerror", (error) => errors.push(error.message));
      const good = async (name: string) => {
        await picture(page, `${name}-${theme === "Paper" ? "paper-" : ""}${width}`);
        const { violations } = await new AxeBuilder({ page }).analyze();
        assert.deepEqual(
          violations.map(({ id, nodes }) => [id, nodes[0]?.html]),
          [],
        );
        const fits = () => document.documentElement.scrollWidth <= document.documentElement.clientWidth;
        assert.ok(await page.evaluate(fits), name);
      };
      await page.goto(`${address}/?ui=classic`);
      await page.getByText(theme, { exact: true }).click();
      const saying = page.getByText("The agent says: “Writing the tests");
      await saying.waitFor();
      const [height, line] = await saying.evaluate((text) => [
        text.getBoundingClientRect().height,
        Number.parseFloat(getComputedStyle(text).lineHeight),
      ]);
      assert.ok(height !== undefined && line !== undefined && height < 1.5 * line, "one line on the card");
      await good("steps-board");

      await page.goto(`${address}/?ui=classic#/items/item-1`);
      const steps = page.locator("section", {
        has: page.getByRole("heading", { name: "Steps in the agent's own words" }),
      });
      const present = steps.locator('[aria-current="step"]');
      await present.getByText("Now:").waitFor();
      assert.match((await present.textContent()) ?? "", /12 min ago.*“Writing the tests.*next:.*“Run all tests”/s);
      assert.equal(await steps.getByRole("link").count(), 0);
      assert.equal(await steps.locator("b").count(), 0);
      await steps.getByText("“[a link](https://example.org) <b>and markup</b>”").waitFor();
      await steps.getByText("Expected next: “Write the tests”, “Run them”").waitFor();
      const before = steps.getByText("“Writing the new column”");
      assert.equal(await before.isVisible(), false);
      await good("steps-ticket");
      const summary = steps.locator("summary");
      const box = await summary.boundingBox();
      assert.ok(box && box.height >= 44);
      await page.getByRole("heading", { level: 1 }).focus();
      for (let tab = 0; tab < 10 && !(await summary.evaluate((each) => each === document.activeElement)); tab += 1)
        await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      await before.waitFor();
      await good("steps-earlier");

      await page.goto(`${address}/?ui=classic#/items/item-2`);
      await page.getByText("The agent has told no step.", { exact: true }).waitFor();
      assert.equal(await page.getByText("0 steps").count(), 0);
      await good("steps-none");
      await page.goto(`${address}/?ui=classic#/items/item-4`);
      await page.getByText("Last said: “Sorting”").waitFor();
      // This one gets no answer, like every ticket of an older factory.
      await page.goto(`${address}/?ui=classic#/items/item-3`);
      await page.getByRole("heading", { name: "EX-3 Round the totals" }).waitFor();
      await page.getByRole("heading", { name: "Path" }).waitFor();
      assert.equal(await page.getByText("agent's own words").count(), 0);
      await context.close();
    }
  assert.deepEqual(errors, []);
});
