import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { AxeBuilder } from "@axe-core/playwright";
import { chromium } from "playwright-core";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import { scenarioSource } from "./client.ts";
import { itemRow, sampleBoard, sampleQueue } from "../../tests/examples.ts";

const now = Date.now();
const item = (n) => itemRow("item-" + n, "EX-" + n, "Title " + n, "running", { stageId: "implement", phase: "in_turn" });
const board = (open, admission) => ({
  ...sampleBoard({ asOf: new Date().toISOString(), approvals: [] }),
  older: true,
  items: Array.from({ length: open }, (_, n) => item(n + 1)),
  ...(admission && {
    admission: { draining: false, activeItemIds: Array.from({ length: open }, (_, n) => "item-" + (n + 1)), ...admission },
  }),
});
const queue = sampleQueue({ at: new Date(now - 60_000).toISOString() });
let read = Promise.resolve();
const source = scenarioSource({
  initial: { board: board(1, { mode: "manual", maxOpen: 3 }), queue },
  now,
  act: async () => {
    const next = Promise.withResolvers();
    read = next.promise;
    window.showBoard = () => next.resolve();
    return { state: "done", itemId: "item-31" };
  },
  intercept: async ({ kind }) => {
    if (kind === "board") await read;
    return undefined;
  },
});
window.say = (open, admission) => source.update({ board: board(open, admission) });
window.begin = () => source.update({
  board: { ...board(1, { mode: "manual", maxOpen: 3, activeItemIds: ["item-31"] }), items: [item(31)] },
});
window.elsewhere = () => source.update({
  board: { ...board(0, { mode: "manual", maxOpen: 3, activeItemIds: ["item-0"] }), questions: [], steps: [] },
});
export const liveSource = () => source;
`;

// Why: the owner acts on these sentences, and the button to start stands there only when they allow it.
test("the queue says how tickets start and whether there is room", { timeout: 60_000 }, async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  for (const width of [1280, 400]) {
    const page = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
    await page.goto(`${address}/?ui=classic`);
    const start = page.getByRole("button", { name: "Start EX-31" });
    await page.getByText("The factory starts none of them by itself: you start each one.").waitFor();
    await start.waitFor();
    await page.getByText("There is room for another ticket: 1 of 3 places is taken.").waitFor();
    // The board from before the start stands there until the next one.
    await start.click();
    await page.getByRole("link", { name: "Open it" }).waitFor();
    assert.equal(await start.isEnabled(), false);
    await page.evaluate("showBoard()");
    await page.waitForFunction(() => document.querySelectorAll(".queue .card button[aria-disabled=true]").length === 0);
    assert.equal(await start.isEnabled(), true);
    // The tracker's list still calls it ready.
    await page.evaluate("begin()");
    await page.getByText("0 tickets ready to pick up, 1 waiting").waitFor();
    await page.getByText("in this factory: 1.").waitFor();
    assert.equal(await start.count(), 0);
    // Nothing that was read is open, and still something is.
    await page.evaluate("elsewhere()");
    await page.getByText("None of the tickets here is under way, but one more is open.").waitFor();
    await page.getByText("None of the tickets here is stuck or has a question, but one more is open.").waitFor();
    await page.getByText("One other is still open.").waitFor();
    assert.equal(await page.title(), "(?) Factory board");
    for (const [open, admission, says, order] of [
      [3, { mode: "auto", maxOpen: 3 }, "3 of 3 places are taken.", "by itself, in this order."],
      [1, { mode: "auto", maxOpen: 3, draining: true }, "new starts are closed.", "by itself, in this order."],
      [1, undefined, "Whether another ticket can be started now is unknown.", "By priority, then the oldest first."],
    ] as const) {
      await page.evaluate(`say(${open}, ${JSON.stringify(admission)})`);
      await page.getByRole("status").filter({ hasText: says }).waitFor();
      assert.ok((await page.getByText("By priority, then").innerText()).endsWith(order));
      assert.equal(await start.count(), 0, says);
    }
    await page.evaluate(`say(3, { mode: "auto", maxOpen: 3 })`);
    await page.getByText("3 of 3 places are taken.").waitFor();
    if (process.env.PICTURES)
      await page.screenshot({ path: join(process.env.PICTURES, `starts-${width}.png`), fullPage: true });
    assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations, []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  }
});
