import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { AxeBuilder } from "@axe-core/playwright";
import { chromium, type Page } from "playwright-core";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import { scenarioSource } from "./client.ts";
import { itemRow, sampleActivity, sampleBoard, sampleQueue } from "../../tests/examples.ts";

const now = Date.now();
const iso = (seconds) => new Date(now - seconds * 1000).toISOString();
const item = itemRow("item-1", "EX-1", "Keep export fast", "running", { stageId: "implement", phase: "in_turn" });
const words = [
  "I start with the ticket and the export.",
  "## Plan\\n\\n1. Read <b>export.ts</b>\\n2. Write a test for a list of 10,000 rows\\n3. Measure again",
  "A long word: " + "x".repeat(300),
  "<img src=x onerror=window.broken=true> [a link](https://example.com)",
];
const long = "The export builds the whole text in memory first. I change it to write each row at once, and keep the order of the columns.";
let sequence = 0;
let messages = [];
const say = (text, cut = false) => {
  sequence += 1;
  messages = [...messages, { sequence, at: iso(Math.max(0, 60 - sequence * 3)), lines: text.split("\\n"), cut }].slice(-12);
};
const show = (said) =>
  source.update({ activity: { "run-item-1": sampleActivity([["read_file", 2, 5], ["run", 50]], { startedAt: iso(60), asOf: iso(0), said }) } }, false);
const source = scenarioSource({
  initial: { board: { ...sampleBoard({ asOf: iso(0) }), items: [item] }, queue: sampleQueue({ at: iso(0) }) },
  now,
});
const shown = () => show({ state: "text", omitted: sequence > 12, messages });
for (const text of words) say(text, text === words[2]);
for (let n = 0; n < 8; n += 1) say(n + ": " + long);
shown();
window.say = () => { say(sequence + ": " + long); shown(); return sequence; };
window.stop = (state) => show({ state, omitted: false, messages: [] });
export const liveSource = () => source;
`;

/** Pictures for a person who judges the page. Nothing is written without the folder. */
async function picture(page: Page, name: string) {
  const folder = process.env.PICTURES;
  if (folder) await page.screenshot({ path: join(folder, `${name}.png`), fullPage: true });
}

// Why: this is text of a program that reads foreign files. It must stay text, and stay still while somebody reads it.
test("the agent's words are plain text that waits for its reader", { timeout: 120_000 }, async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const errors: string[] = [];
  for (const theme of ["Solarized Dark", "Paper"])
    for (const width of [1280, 400]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await context.newPage();
      page.on("pageerror", (error) => errors.push(error.message));
      const accessible = async () =>
        assert.deepEqual(
          (await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [id, nodes[0]?.html]),
          [],
        );
      await page.goto(`${address}/?ui=classic#/items/item-1`);
      await page.getByText(theme, { exact: true }).click();
      const box = page.getByRole("region", { name: "What the agent says" });
      const lines = box.getByRole("listitem");
      await lines.last().getByText("7: The export").waitFor();
      const top = () => box.evaluate((el) => el.scrollTop);
      const atEnd = () => box.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 2);
      const say = async () => {
        const n = await page.evaluate<number>("say()");
        await lines
          .last()
          .getByText(`${n - 1}: The export`)
          .waitFor();
      };
      assert.ok(await atEnd());
      await say();
      assert.ok(await atEnd());
      await picture(page, `said-${theme === "Paper" ? "paper-" : ""}${width}`);
      await accessible();
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
      );
      assert.ok(await box.evaluate((el) => el.scrollWidth <= el.clientWidth));

      // Markup is shown, not followed. The first message has left the window meanwhile.
      await box.getByText("1. Read <b>export.ts</b>").waitFor();
      assert.equal(await box.locator("b, img, a, h2").count(), 0);
      assert.equal(await page.evaluate("window.broken"), undefined);
      await box.getByText("The rest of this message is too long").waitFor();
      await page.getByText("Some of what the agent said in this turn is missing here.").waitFor();
      assert.equal(await page.locator("section:has(.said) [aria-live], section:has(.said) [role=log]").count(), 0);

      // By keyboard up to a line in the middle. It stays where it is, although old ones go and new ones come.
      await box.focus();
      await page.keyboard.press("PageUp");
      await page.waitForTimeout(400);
      const read = await box.evaluate((el) => {
        const edge = el.getBoundingClientRect().top;
        const line = [...el.querySelectorAll<HTMLElement>("[data-line]")].find(
          (each) => each.getBoundingClientRect().bottom > edge,
        );
        return { line: line?.dataset.line, below: (line?.getBoundingClientRect().top ?? 0) - edge };
      });
      const before = await top();
      await say();
      await say();
      const below = await box.evaluate(
        (el, line) =>
          (el.querySelector(`[data-line="${line}"]`)?.getBoundingClientRect().top ?? Number.NaN) -
          el.getBoundingClientRect().top,
        read.line,
      );
      assert.ok(Math.abs(below - read.below) < 2, `${read.below} became ${below}`);
      assert.notEqual(await top(), before, "older messages above have gone");
      // With the end of a leaving message still in sight, the one below it is the one that is read.
      const second = await box.evaluate((el) => {
        const [first, next] = el.querySelectorAll<HTMLElement>("[data-line]");
        el.scrollTop += (first?.getBoundingClientRect().bottom ?? 0) - el.getBoundingClientRect().top - 10;
        return next?.dataset.line;
      });
      await page.waitForTimeout(100);
      await say();
      const moved = await box.evaluate(
        (el, line) =>
          (el.querySelector(`[data-line="${line}"]`)?.getBoundingClientRect().top ?? Number.NaN) -
          el.getBoundingClientRect().top,
        second,
      );
      assert.ok(Math.abs(moved - 10) < 3, `10 became ${moved}`);
      await page.keyboard.press("End");
      await page.waitForTimeout(400);
      await say();
      assert.ok(await atEnd());

      await page.evaluate("stop('withheld')");
      await page.getByText("is withheld, because it may contain a secret.").waitFor();
      assert.equal(await box.count(), 0);
      await context.close();
    }
  assert.deepEqual(errors, []);
});
