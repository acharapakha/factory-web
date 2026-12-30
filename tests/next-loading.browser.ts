import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import {scenarioSource} from "./scenario-source.ts";
import {sampleBoard,sampleQueue} from "../../tests/examples.ts";
const board=sampleBoard({approvals:[]});
const source=scenarioSource({
 initial:{board:{...board,items:board.items.slice(0,1)},queue:sampleQueue({at:board.asOf})},
 intercept:async q=>{
  if(q.kind!=="board")return;
  window.dispatchEvent(new Event("reading"));
  await new Promise(resolve=>window.addEventListener("answer",resolve,{once:true}));
  if(location.search)return {ok:false,problem:"no_answer"};
 }
});
window.addEventListener("refresh",()=>source.update({board:{...board,items:[]}}));
export const liveSource=()=>source;
`;

// Why: a slow first answer should fill the space below the headings without moving the heading.
test("Overview reserves rows and cards until the board answers", async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  for (const width of [1280, 400]) {
    const page = await browser.newPage({
      viewport: { width, height: 840 },
      reducedMotion: "reduce",
      colorScheme: width === 400 ? "dark" : "light",
    });
    page.setDefaultTimeout(4000);
    await page.goto(address);
    const heading = page.getByRole("heading", { name: "Needs you" });
    await heading.waitFor();
    const top = (await heading.boundingBox())?.y;
    await page.getByRole("heading", { name: "In progress" }).waitFor();
    if (width === 400) await page.getByRole("button", { name: "Open navigation" }).waitFor();
    else await page.getByRole("navigation", { name: "Main" }).waitFor();
    const loading = page.getByRole("status").filter({ hasText: "Loading" });
    await loading.waitFor();
    for (const shape of ["rows", "cards"]) {
      await page.locator(`main .skeleton.${shape}[aria-hidden=true]`).first().waitFor();
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.evaluate(() => window.dispatchEvent(new Event("answer")));
    await page.getByText("Keep export fast").first().waitFor();
    await loading.waitFor({ state: "hidden" });
    assert.equal((await heading.boundingBox())?.y, top);
    assert.equal(await page.locator(".skeleton").count(), 0);
    // Why: a background read must leave the selected words in place until the replacement arrives.
    await page
      .getByText("Keep export fast")
      .first()
      .evaluate((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        window.getSelection()?.addRange(range);
      });
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          window.addEventListener("reading", () => resolve(), { once: true });
          window.dispatchEvent(new Event("refresh"));
        }),
    );
    assert.equal(await page.evaluate(() => window.getSelection()?.toString()), "Keep export fast");
    assert.equal(await page.locator(".skeleton").count(), 0);
    await page.evaluate(() => window.dispatchEvent(new Event("answer")));
    await page.getByText("No active runs").waitFor();
    assert.equal(await page.locator("main .skeleton").count(), 0);
    await page.close();
  }
});

test("a ticket address gives the tab but no ticket name before the board answers", async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await page.goto(`${address}/#ticket/item-1/3`);
  await page.locator(".openingTicket").waitFor();
  assert.equal(await page.getByRole("heading", { level: 1 }).innerText(), "Ticket");
  assert.equal(await page.title(), "Ticket · Factory");
  assert.deepEqual(await page.getByRole("tab", { disabled: true }).allTextContents(), [
    "Activity",
    "Live",
    "Changes",
    "Metrics",
  ]);
  assert.equal(await page.getByRole("tab", { selected: true }).innerText(), "Metrics");
  await page.evaluate(() => window.dispatchEvent(new Event("answer")));
  await page.getByRole("heading", { name: "Keep export fast" }).waitFor();
  assert.ok(await page.getByRole("tab", { name: "Metrics", selected: true }).isEnabled());
});

test("Board reserves the toolbar and lane picker before the board answers", async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  for (const width of [1280, 400]) {
    const page = await browser.newPage({ viewport: { width, height: 840 } });
    page.setDefaultTimeout(4000);
    await page.goto(`${address}/#board?lane=attention`);
    const heading = page.getByRole("heading", { name: /Needs you/ });
    await heading.waitFor();
    const top = (await heading.boundingBox())?.y;
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.evaluate(() => window.dispatchEvent(new Event("answer")));
    await page.getByRole("button", { name: /Sync Linear/ }).waitFor();
    assert.equal((await heading.boundingBox())?.y, top);
    await page.close();
  }
});

// Why: an unanswered board must explain the failure and offer a way to retry.
test("a failed first read replaces the skeleton with the factory error", async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await page.goto(`${address}/?fail`);
  const main = page.getByRole("main");
  await main.locator(".skeleton").first().waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event("answer")));
  await main.getByText(/The factory doesn't answer/).waitFor();
  await main.getByRole("button", { name: "Refresh" }).waitFor();
  assert.equal(await main.locator(".skeleton").count(), 0);
});
