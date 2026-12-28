import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { AxeBuilder } from "@axe-core/playwright";
import { chromium, type Page } from "playwright-core";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import { scenarioSource } from "./client.ts";
import { sampleBoard, sampleQueue } from "../../tests/examples.ts";

const now = Date.now();
const at = (days, hours = 0) => new Date(now - (days * 24 + hours) * 3_600_000).toISOString();
const attempts = [];
const tickets = [];
let n = 0;
const add = (key, title, ...tries) => {
  tickets.push({
    ticket: key,
    total: {
      usd: tries.some(([, , usd]) => usd) ? tries.reduce((sum, [, , usd]) => sum + Number(usd), 0).toFixed(2) : null,
      atMost: false,
      unpriced: tries.reduce((sum, [, , , , unpriced = 0]) => sum + unpriced, 0),
    },
    tries: tries.map(([status, days, usd, extra = {}, unpriced = 0]) => {
      const itemId = "item-" + ++n;
      attempts.push({
        itemId, ticket: key, title, status, startedAt: at(days, 3), movedAt: at(days), kind: "ticket_with_review",
        entries: status === "delivered" ? 3 : 1, ...extra,
      });
      return { itemId, cost: { usd, atMost: false, unpriced } };
    }),
  });
};
add("EX-41", "Let the export keep the order of the columns that the owner chose in the settings", ["delivered", 0, "3.42", {}, 1]);
add("EX-40", "Say who left a project", ["delivered", 1, "2.10", { entries: 5 }], ["failed", 2, "1.35", { endReason: "ci_failed:lint" }]);
add("EX-39", "Fix the welcome mail", ["delivered", 1, "1.08"]);
add("EX-38", "Round the totals", ["cancelled", 2, "0.40"]);
add("EX-37", "Name each export", ["delivered", 3, "6.75"], ["failed", 4, "2.20", { endReason: "ci_failed:test" }], ["failed", 4, "0.90", { endReason: "rejected" }]);
add("EX-36", "Keep the filter after a reload", ["delivered", 5, null, {}, 2]);
add("EX-35", "Drop the old audit columns", ["failed", 6, "1.10", { endReason: "a_new_reason" }]);
add("EX-34", "Show the time of the last login", ["delivered", 9, "1.95", { entries: 6 }]);
add("EX-33", "Sort by name", ["delivered", 30, "2.50"]);
attempts.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
const board = sampleBoard({ asOf: at(0) });
const [item] = board.items;
const shown = attempts.find(({ ticket }) => ticket === "EX-40");
const items = [...board.items, { ...item, status: { ...item.status, itemId: shown.itemId } }];
const source = scenarioSource({
  initial: {
    board: { ...board, items },
    queue: sampleQueue({ at: at(0) }),
    numbers: { asOf: at(0), attempts, older: false, spend: { priceListDate: "2030-01-01", tickets } },
  },
  now,
});
export const liveSource = () => source;
`;

async function picture(page: Page, name: string) {
  const folder = process.env.PICTURES;
  if (folder) await page.screenshot({ path: join(folder, `${name}.png`), fullPage: true });
}

// Why: the owner reads these on a phone, too, and every number has to be there for the eye, the keyboard and as text.
test("the page of numbers can be read and used in both themes at both widths", { timeout: 120_000 }, async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const errors: string[] = [];
  for (const width of [1280, 400])
    for (const theme of ["Solarized Dark", "Paper"]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 400 });
      const page = await context.newPage();
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error" && !message.text().includes("404")) errors.push(message.text());
      });
      await page.goto(`${address}/?ui=classic`);
      await page.getByText(theme, { exact: true }).click();
      await page.getByRole("link", { name: "Numbers" }).click();
      await page.getByRole("heading", { name: "Numbers", level: 1 }).waitFor();
      const name = `numbers-${theme === "Paper" ? "paper-" : ""}${width}`;
      await picture(page, name);

      const main = page.getByRole("main");
      await main.getByText("4 of 6 delivered changes").waitFor();
      await main.getByText("est. $9.85").waitFor();
      // The board can't open every item that is counted here.
      assert.equal(await main.getByRole("link", { name: /^EX-40/ }).count(), 2);
      assert.equal(await main.getByRole("link", { name: /^EX-37/ }).count(), 0);
      await page.locator(".tile").getByText("at least $3.42").waitFor();
      const today = page.locator(".column").last();
      if (width === 400) await today.tap();
      else await today.hover();
      await page.locator(".readout").getByText("1 delivered").waitFor();
      const box = await today.boundingBox();
      assert.ok(box && box.height >= 44 && box.width >= 22);
      await today.focus();
      await page.keyboard.press("Shift+Tab");
      await page.locator(".readout").getByText("2 delivered").waitFor();

      for (const summary of await page.locator(".values > summary").all()) await summary.click();
      await page.getByRole("table", { name: "Estimated cost" }).getByText("$9.85").waitFor();
      await page.getByRole("table", { name: "Time to delivery" }).getByText("3 h 0 min").first().waitFor();
      await picture(page, `${name}-tables`);
      assert.deepEqual(
        (await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [id, nodes[0]?.html]),
        [],
      );
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
      );

      await page.getByText("Last 8 weeks", { exact: true }).click();
      await page.getByRole("heading", { name: "What ended, per week" }).waitFor();
      await main.getByText("5 of 7 delivered changes").waitFor();
      await page.getByRole("link", { name: "Back to the board" }).click();
      await page.getByRole("heading", { name: "Waits for your approval" }).waitFor();
      await context.close();
    }
  assert.deepEqual(errors, []);
});
