import assert from "node:assert/strict";
import { test } from "node:test";
import { AxeBuilder } from "@axe-core/playwright";
import { chromium } from "playwright-core";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import { scenarioSource } from "./scenario-source.ts";
import { itemRow, sampleActivity, sampleBoard, visit } from "../../tests/examples.ts";

const now = Date.now();
const iso = (seconds) => new Date(now - seconds * 1000).toISOString();
const item = itemRow("item-1", "TICKET-12", "Keep export fast", "running", { stageId: "implement", phase: "in_turn" });
const words = [
  "I start with the ticket and the export.",
  "## Plan\\n\\n1. Read <b>export.ts</b>\\n2. Write a test for a list of 10,000 rows\\n3. Measure again",
  "A long word: " + "x".repeat(300),
  "<img src=x onerror=window.broken=true> [a link](https://example.com)",
];
const long = "The export builds the whole text in memory first. I change it to write each row at once, and keep the order of the columns.".repeat(3);
let sequence = 0;
let messages = [];
const say = (text, cut = false) => {
  sequence += 1;
  messages = [...messages, { sequence, at: iso(Math.max(0, 60 - sequence * 3)), lines: text.split("\\n"), cut }].slice(-12);
};
const calls = [["checkpoint", 0, 1], ...Array.from({length: 30}, (_, i) => ["read_file", i + 1, i + 2])];
const show = (said) =>
  source.update({ activity: { "run-item-1": sampleActivity(calls, { runId:"run-item-1", startedAt: iso(60), asOf: iso(0), said }) } }, false);
const source = scenarioSource({
  initial: {
    board: { ...sampleBoard({ asOf: iso(0), approvals: [] }), items: [item] },
    checkpoints: { "item-1": [visit("v1", "implement", "run-item-1", [[1, "Checking the export", ["Measure again"]]], undefined, now)] },
  },
  now,
});
const shown = () => show({ state: "text", omitted: sequence > 12, messages });
for (const text of words) say(text, text === words[2]);
for (let n = 0; n < 8; n += 1) say(n + ": " + long);
shown();
window.say = () => {
  calls.push(["search", calls.length, calls.length + 1]);
  say(sequence + ": " + long);
  shown();
  return sequence;
};
window.stop = (state) => show({ state, omitted: false, messages: [] });
export const liveSource = () => source;
`;

// Why: this is text of a program that reads foreign files. It must stay text, and stay still while somebody reads it.
test("the agent's words are plain text that waits for its reader", { timeout: 120_000 }, async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const errors: string[] = [];
  for (const colorScheme of ["dark", "light"] as const)
    for (const width of [1280, 400]) {
      const context = await browser.newContext({ colorScheme, viewport: { width, height: 900 } });
      const page = await context.newPage();
      page.on("pageerror", (error) => errors.push(error.message));
      const accessible = async () =>
        assert.deepEqual(
          (await new AxeBuilder({ page }).include(".ticket").analyze()).violations.map(({ id, nodes }) => [
            id,
            nodes[0]?.html,
          ]),
          [],
        );
      await page.goto(`${address}/#ticket/item-1/0`);
      await page.getByText("Agent now · “Checking the export”").waitFor();
      await page.getByText("Expected next · “Measure again”").waitFor();
      await page.getByRole("tab", { name: "Live" }).click();
      const actions = page.getByRole("region", { name: "What the agent does" });
      await actions.getByText("Told its step").waitFor();
      await page.getByRole("heading", { name: "What the agent says" }).waitFor();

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
      // Each region follows its own reader, even when both get new lines at once.
      const following = () => actions.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 2);
      assert.ok(await following());
      assert.ok(await atEnd());
      await actions.focus();
      await page.keyboard.press("Home");
      await page.waitForTimeout(400);
      await say();
      assert.equal(await actions.evaluate((el) => el.scrollTop), 0);
      assert.ok(await atEnd());
      await page.keyboard.press("End");
      await page.waitForTimeout(400);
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
      await actions.focus();
      await page.keyboard.press("Tab");
      assert.ok(await box.evaluate((el) => el === document.activeElement));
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
      assert.ok(await following());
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
        el.scrollTop += (first?.getBoundingClientRect().bottom ?? 0) - el.getBoundingClientRect().top - 12;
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
      assert.ok(Math.abs(moved - 12) < 3, `12 became ${moved}`);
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
