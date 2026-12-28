import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { AxeBuilder } from "@axe-core/playwright";
import { chromium } from "playwright-core";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import { scenarioSource } from "./client.ts";
import { itemRow, sampleActivity, sampleBoard, sampleQueue, visit } from "../../tests/examples.ts";

const now = Date.now();
const iso = (seconds) => new Date(now - seconds * 1000).toISOString();
const item = itemRow("item-1", "EX-1", "Keep export fast", "running", { stageId: "implement", phase: "in_turn" });
const said = {
  state: "text",
  omitted: false,
  messages: [{ sequence: 1, at: iso(30), lines: ["The test fails for an empty list. I look at the first row."], cut: false }],
};
const source = scenarioSource({
  initial: {
    board: { ...sampleBoard({ asOf: iso(0), approvals: [] }), items: [item] },
    queue: sampleQueue({ at: iso(0) }),
    activity: { "run-item-1": sampleActivity([["checkpoint", 2, 3], ["run", 50]], { startedAt: iso(60), asOf: iso(0), said }) },
    checkpoints: { "item-1": [visit("v1", "implement", "run-item-1", [[1, "Finding out why the test fails", ["Correct the export"]]], undefined, now)] },
  },
  now,
});
export const liveSource = () => source;
`;

// Why: both hold words of the same agent. Whoever hears the page must be able to tell them apart by their headings.
test("a ticket shows the agent's steps and what it says beside each other", { timeout: 60_000 }, async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  for (const width of [1280, 400]) {
    const page = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
    await page.goto(`${address}/?ui=classic#/items/item-1`);
    await page.getByText("Now: “Finding out why the test fails”").waitFor();
    const words = page.getByRole("region", { name: "What the agent says" });
    await words.getByText("The test fails for an empty list.").waitFor();
    await page.getByRole("region", { name: "What the agent does" }).getByText("Told its step").waitFor();
    const headings = await page.getByRole("heading").allTextContents();
    const from = headings.indexOf("Path");
    assert.deepEqual(headings.slice(from, from + 4), [
      "Path",
      "Steps in the agent's own words",
      "Live",
      "What the agent says",
    ]);
    // By keyboard the actions come first, then the words about them.
    await page.getByRole("region", { name: "What the agent does" }).focus();
    await page.keyboard.press("Tab");
    assert.ok(await words.evaluate((each) => each === document.activeElement));
    if (process.env.PICTURES)
      await page.screenshot({ path: join(process.env.PICTURES, `agent-${width}.png`), fullPage: true });
    assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations, []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  }
});
