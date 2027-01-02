import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Page } from "playwright-core";
import { openBrowser } from "./browser.ts";
import { scenarioPage } from "./scenario-page.ts";

// Every board answer takes `slow` ms and names the project that the address named when it was asked. While `hold` is
// set, answers of that project wait until `release()`.
const SOURCE = `
import {scenarioSource} from "./scenario-source.ts";
import {itemRow,sampleBoard} from "../../tests/examples.ts";
const rows=["Alpha","Beta"].map(name=>({projectId:name.toLowerCase(),name,state:"ready"}));
const titles={alpha:"Alpha work",beta:"Beta work"};
window.slow=0;
let held=[];
window.release=()=>{for(const done of held)done();held=[];};
window.held=()=>held.length;
const wait=ms=>new Promise(done=>setTimeout(done,ms));
const board=projectId=>({...sampleBoard({asOf:new Date().toISOString(),approvals:[]}),projectId,
 items:[itemRow("item-1","TICKET-12",titles[projectId],"running",{phase:"in_turn",stageId:"implement"})]});
const source=scenarioSource({now:Date.now(),signInCode:"FIRST-CODE",initial:{board:board("alpha"),projects:{state:"listed",rows}},
 intercept:async q=>{
  if(q.kind==="projects")return {ok:true,value:{state:"listed",rows},at:new Date().toISOString()};
  if(q.kind!=="board"||!source.hasSession())return;
  const projectId=q.projectId??new URLSearchParams(location.search).get("project");
  if(window.hold===projectId)await new Promise(done=>held.push(done));
  else await wait(window.slow);
  return {ok:true,value:board(projectId),at:new Date().toISOString()};
 }});
window.titles=titles;
export const liveSource=()=>({...source,async endSession(){source.signOut("NEXT-CODE");return true;}});
`;

async function opened(t: TestContext, width: number) {
  const address = await scenarioPage(t, SOURCE);
  const browser = await openBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height: 840 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(`${address}/?project=alpha`);
  await signIn(page, "FIRST-CODE");
  await page.getByText("Alpha work").first().waitFor();
  // A page that loads again loses this.
  await page.evaluate(() => Object.assign(window, { samePage: true }));
  return { page, address };
}

async function signIn(page: Page, code: string) {
  await page.getByLabel("One-time code").fill(code);
  await page.keyboard.press("Enter");
}

async function choose(page: Page, from: string, to: string) {
  await page.getByRole("button", { name: `Project · ${from}` }).click();
  await page.locator(".choices").getByRole("link", { name: to, exact: true }).click();
  await page.waitForURL(`**/?project=${to.toLowerCase()}`);
}

const samePage = (page: Page) => page.evaluate(() => "samePage" in window);
const slow = (page: Page, ms: number) => page.evaluate((ms) => Object.assign(window, { slow: ms }), ms);

// Why: the owner goes between projects often. Coming back shows what was read at once, while it is read anew.
test("a project shows its last tickets at once when the page comes back to it", async (t) => {
  for (const width of [1280, 400]) {
    const { page } = await opened(t, width);
    const main = page.getByRole("main");
    await slow(page, 1500);
    await choose(page, "Alpha", "Beta");
    await main.getByText("Beta work").waitFor();
    assert.equal(await main.getByText("Alpha work").count(), 0);
    await choose(page, "Beta", "Alpha");
    // The answer takes a second and a half, so what stands there now comes from memory.
    assert.ok(await main.getByText("Alpha work").isVisible());
    assert.equal(await main.locator(".skeleton").count(), 0);
    assert.equal(await main.getByText("Beta work").count(), 0);
    assert.ok(await samePage(page));
    await page.close();
  }
});

// Why: an answer that was on its way when the owner switched belongs to the project it was asked for.
test("a late answer of the first project never shows under the second", async (t) => {
  const { page } = await opened(t, 1280);
  const main = page.getByRole("main");
  await page.evaluate(() => Object.assign(window, { hold: "alpha" }));
  // Sight asks for the board again.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForFunction(() => (window as unknown as { held(): number }).held() > 0);
  await choose(page, "Alpha", "Beta");
  await main.getByText("Beta work").waitFor();
  await page.evaluate(() => {
    const world = window as unknown as { titles: Record<string, string>; release(): void; hold?: string | undefined };
    world.titles.alpha = "Alpha late";
    world.hold = undefined;
    world.release();
  });
  // The next board of Beta comes after the late answer.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await main.getByText("Beta work").waitFor();
  assert.doesNotMatch(await page.locator("body").innerText(), /Alpha work|Alpha late/);
  await slow(page, 1500);
  await choose(page, "Beta", "Alpha");
  // The late answer waited for its own project.
  assert.ok(await main.getByText("Alpha late").isVisible());
  assert.ok(await samePage(page));
});

// Why: what one session read is nobody's after it ends.
test("signing out leaves nothing of what was read", async (t) => {
  const { page } = await opened(t, 1280);
  const main = page.getByRole("main");
  await choose(page, "Alpha", "Beta");
  await main.getByText("Beta work").waitFor();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByLabel("One-time code").waitFor();
  assert.doesNotMatch(await page.locator("body").innerText(), /Alpha|Beta/);
  await slow(page, 1500);
  await signIn(page, "NEXT-CODE");
  await page.locator("header h1").waitFor();
  // Only the answers of the new session bring the tickets back.
  assert.doesNotMatch(await main.innerText(), /Alpha work|Beta work/);
  await choose(page, "Beta", "Alpha");
  assert.doesNotMatch(await main.innerText(), /Alpha work|Beta work/);
  await main.getByText("Alpha work").waitFor();
  assert.ok(await samePage(page));
});
