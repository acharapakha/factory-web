import assert from "node:assert/strict";
import { test } from "node:test";
import { openBrowser } from "./browser.ts";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import {scenarioSource} from "./scenario-source.ts";
import {sampleBoard,sampleQueue} from "../../tests/examples.ts";
const board=sampleBoard({approvals:[]});
const slowQueue=location.hash.startsWith("#board");
const source=scenarioSource({
 signInCode:location.search==="?signed-out"?"ABCD-EFGH":undefined,
 initial:{board:{...board,items:slowQueue?[]:board.items.slice(0,1)},projects:{state:"listed",rows:[{projectId:"proj-1",name:"Shop",state:"ready"}]},queue:sampleQueue({at:board.asOf})},
 intercept:async q=>{
  if(slowQueue&&q.kind==="queue")await new Promise(resolve=>window.addEventListener("queue",resolve,{once:true}));
  if(q.kind!=="board")return;
  window.dispatchEvent(new Event("reading"));
  await new Promise(resolve=>window.addEventListener("answer",resolve,{once:true}));
  if(location.search==="?fail")return {ok:false,problem:"no_answer"};
  if(location.search==="?part")return {ok:true,value:{...board,approvals:null,allApprovals:false},at:board.asOf};
 }
});
window.addEventListener("refresh",()=>source.update({board:{...board,items:[]}}));
export const liveSource=()=>source;
`;

// Why: a slow first answer should fill the space below the headings without moving the heading.
test("Overview reserves rows and cards until the board answers", async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await openBrowser();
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

test("mobile navigation opened during the first read stays closed after signing in", async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await openBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 400, height: 840 } });
  page.setDefaultTimeout(4000);
  await page.goto(`${address}/?signed-out`);
  const menu = page.getByRole("button", { name: "Open navigation" });
  await menu.click();
  await page.locator("dialog.mobile").waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event("answer")));
  await page.getByLabel("One-time code").fill("ABCD-EFGH");
  await page.getByRole("button", { name: "Sign in" }).click();
  await menu.waitFor();
  assert.equal(await page.locator("dialog.mobile").count(), 0);
});

test("a ticket address gives the tab but no ticket name before the board answers", async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await openBrowser();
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
  const status = await page.locator("dialog .loadingStatus").elementHandle();
  await page.evaluate(() => window.dispatchEvent(new Event("answer")));
  await page.getByRole("heading", { name: "Keep export fast" }).waitFor();
  assert.ok(await status.evaluate((node) => node.isConnected));
  assert.ok(await page.getByRole("tab", { name: "Metrics", selected: true }).isEnabled());

  const peek = await browser.newPage();
  peek.setDefaultTimeout(4000);
  await peek.route("**/next/Ticket-*.js", () => {});
  await peek.goto(`${address}/#overview?peek=item-1`);
  const close = peek.getByRole("button", { name: "Close", exact: true });
  await close.focus();
  await peek.evaluate(() => window.dispatchEvent(new Event("answer")));
  await peek.locator(".openingTicket #ticketTitle").filter({ hasNotText: "Ticket" }).waitFor();
  assert.ok(await close.evaluate((node) => node === document.activeElement));
});

test("Board reserves the toolbar and lane picker before the board answers", async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await openBrowser();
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
    if (width === 400) {
      await page.getByRole("button", { name: "Filter & sync" }).waitFor();
      await page.locator(".laneChoice .skeleton").waitFor();
    } else await page.getByLabel("Search tickets").waitFor();
    await page.evaluate(() => window.dispatchEvent(new Event("queue")));
    if (width === 400) await page.getByLabel("Lane", { exact: true }).waitFor();
    else await page.getByRole("button", { name: /Sync Linear/ }).waitFor();
    assert.equal((await heading.boundingBox())?.y, top);
    if (width === 400) {
      await page.getByRole("button", { name: "Filter & sync" }).click();
      await page.getByLabel("Search tickets").waitFor();
      await page.getByRole("button", { name: /Sync Linear/ }).waitFor();
    }
    await page.close();
  }
});

// Why: a factory that restarts comes back by itself. Only a longer silence needs an explanation and a way to retry.
test("a failed first read keeps the skeleton, and a long silence is explained", async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await openBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await page.clock.install();
  const main = page.getByRole("main");
  // The list of the work without the inbox doesn't say whether the owner is needed.
  for (const search of ["?part", "?fail"]) {
    await page.goto(`${address}/${search}`);
    await main.locator(".skeleton").first().waitFor();
    await page.evaluate(() => window.dispatchEvent(new Event("answer")));
    await page.waitForTimeout(500);
    await main.locator(".skeleton").first().waitFor();
    assert.doesNotMatch(await page.locator("body").innerText(), /answer|unknown|unavailable|Offline/i);
  }
  await page.clock.fastForward(180_000);
  await main.getByText(/The factory doesn't answer/).waitFor();
  await main.getByRole("button", { name: "Refresh" }).waitFor();
  assert.equal(await main.locator(".skeleton").count(), 0);
});
