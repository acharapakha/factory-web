import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Page } from "playwright-core";
import { openBrowser } from "./browser.ts";
import { scenarioPage } from "./scenario-page.ts";

// Every answer takes `slow` ms and names the project that the address named when it was asked. While `hold` is
// set, boards of that project, or with `all` every answer, wait until `release()`.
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
const board=projectId=>({...sampleBoard({asOf:new Date().toISOString(),approvals:[]}),operations:["AskTicket","GetTicketChat"],projectId,
 items:[itemRow("item-"+projectId,"TICKET-12",titles[projectId],"running",{phase:"in_turn",stageId:"implement"})]});
const source=scenarioSource({now:Date.now(),signInCode:"FIRST-CODE",initial:{board:board("alpha"),projects:{state:"listed",rows}},
 intercept:async q=>{
  if(window.hold==="all")await new Promise(done=>held.push(done));
  if(q.kind==="chat"){await wait(window.slow);return {ok:true,value:{state:"idle",turns:[{id:"t",question:["Why "+q.id+"?"],answer:["Because."],sources:[]}]},at:new Date().toISOString()};}
  if(q.kind==="projects"&&source.hasSession())return {ok:true,value:{state:"listed",rows},at:new Date().toISOString()};
  if(q.kind!=="board")return;
  const projectId=q.projectId??new URLSearchParams(location.search).get("project");
  const refused=window.refused===projectId;
  if(window.hold===projectId)await new Promise(done=>held.push(done));
  else await wait(window.slow);
  if(!source.hasSession())return;
  if(refused)return {ok:false,problem:"login_refused"};
  return {ok:true,value:board(projectId),at:new Date().toISOString()};
 }});
window.titles=titles;
window.reads=source.reads;
// Nothing but the answer to the sign-out says that the session ended.
export const liveSource=()=>({...source,changes:()=>()=>{},async endSession(){source.signOut("NEXT-CODE");return true;}});
`;

interface World {
  titles: Record<string, string>;
  hold?: string | undefined;
  refused?: string | undefined;
  readonly reads: readonly { readonly kind: string }[];
  held(): number;
  release(): void;
}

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

/** Sight asks for the board again. */
const sight = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
const boards = (page: Page) =>
  page.evaluate(() => (window as unknown as World).reads.filter((q) => q.kind === "board").length);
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
  await sight(page);
  await page.waitForFunction(() => (window as unknown as World).held() > 0);
  await choose(page, "Alpha", "Beta");
  await main.getByText("Beta work").waitFor();
  await page.evaluate(() => {
    const world = window as unknown as World;
    world.titles.alpha = "Alpha late";
    world.hold = undefined;
    world.release();
  });
  // The next board of Beta comes after the late answer.
  await sight(page);
  await main.getByText("Beta work").waitFor();
  assert.doesNotMatch(await page.locator("body").innerText(), /Alpha work|Alpha late/);
  await slow(page, 1500);
  await choose(page, "Beta", "Alpha");
  // The late answer waited for its own project.
  assert.ok(await main.getByText("Alpha late").isVisible());
  assert.ok(await samePage(page));
});

// Why: a refused login counts for the whole page, also when the project that heard of it has been left.
test("a late refusal empties the memory of every project", async (t) => {
  const { page } = await opened(t, 1280);
  const main = page.getByRole("main");
  await page.evaluate(() => Object.assign(window, { hold: "alpha", refused: "alpha" }));
  await sight(page);
  await page.waitForFunction(() => (window as unknown as World).held() > 0);
  await choose(page, "Alpha", "Beta");
  await main.getByText("Beta work").waitFor();
  const asked = await boards(page);
  await page.evaluate(() => {
    const world = window as unknown as World;
    world.refused = undefined;
    world.hold = "beta";
    world.release();
  });
  // The project on the page is asked at once whether the login still counts.
  await page.waitForFunction(
    (n) => (window as unknown as World).reads.filter((q) => q.kind === "board").length > n,
    asked,
  );
  assert.doesNotMatch(await page.locator("body").innerText(), /work/);
  await page.evaluate(() => {
    const world = window as unknown as World;
    world.hold = "alpha";
    world.release();
  });
  await main.getByText("Beta work").waitFor();
  await choose(page, "Beta", "Alpha");
  assert.doesNotMatch(await main.innerText(), /work/);
});

// Why: the live output of a ticket asks every second, and a ticket's details are read beside the cache's own polls.
test("a ticket's questions end with its project, and its details are there on return", async (t) => {
  const { page } = await opened(t, 1280);
  await page.getByRole("main").getByRole("link", { name: "Alpha work" }).first().click();
  await page.getByRole("tab", { name: "Chat" }).click();
  await page.getByText("Why item-alpha?").waitFor();
  const ofAlpha = () =>
    page.evaluate(
      () => (window as unknown as World).reads.filter((q) => JSON.stringify(q).includes("item-alpha")).length,
    );
  await page.waitForFunction(() => (window as unknown as World).reads.some((q) => q.kind === "activity"));
  await page.evaluate(() => {
    const link = Object.assign(document.createElement("a"), { href: "/?project=beta" });
    document.body.append(link);
    link.click();
    link.remove();
  });
  await page.getByRole("main").getByText("Beta work").waitFor();
  const before = await ofAlpha();
  await page.waitForTimeout(2500);
  assert.equal(await ofAlpha(), before);
  await slow(page, 1500);
  await page.goBack();
  assert.ok(await page.getByText("Why item-alpha?").isVisible());
  assert.ok(await samePage(page));
});

// Why: the board's server can be on this machine, which answers also without a network.
test("the board is read on while the browser is offline", async (t) => {
  const { page } = await opened(t, 1280);
  await page.context().setOffline(true);
  await page.evaluate(() => {
    (window as unknown as World).titles.alpha = "Alpha without network";
  });
  await sight(page);
  await page.getByRole("main").getByText("Alpha without network").waitFor();
});

// Why: what one session read is nobody's after it ends.
test("signing out leaves nothing of what was read", async (t) => {
  const { page } = await opened(t, 1280);
  await choose(page, "Alpha", "Beta");
  await page.getByRole("main").getByText("Beta work").waitFor();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByLabel("One-time code").waitFor();
  const text = () => page.locator("body").innerText();
  assert.doesNotMatch(await text(), /Alpha|Beta/);
  // Both projects are opened again before any answer, so whatever stood there would come from memory.
  await page.evaluate(() => Object.assign(window, { hold: "all" }));
  for (const move of ["goBack", "goForward"] as const) {
    await page[move]();
    await page.waitForFunction(() => (window as unknown as World).held() > 0);
    assert.doesNotMatch(await text(), /Alpha|Beta/);
  }
  await page.evaluate(() => (window as unknown as World).release());
  await page.getByLabel("One-time code").waitFor();
  assert.ok(await samePage(page));
});
