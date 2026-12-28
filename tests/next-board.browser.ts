import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { chromium, type Page } from "playwright-core";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import {scenarioSource} from "./scenario-source.ts";
import {itemRow, sampleBoard,sampleQueue,visit} from "../../tests/examples.ts";
const now=Date.now();
const at=m=>new Date(now-m*60000).toISOString();
const board=sampleBoard({asOf:at(0),approvals:[]});
board.items=[
 itemRow("active","working","Review a change","running",{stageId:"review",phase:"in_turn",traversalSeq:2}),
 itemRow("last","failed","An earlier attempt","failed"),
 itemRow("pause","paused","Waiting for input","paused"),
 ...Array.from({length:5},(_,i)=>itemRow("closed"+i,"done"+i,"Delivery "+i,"closed",{minutesAgo:i+1}))
];
board.admission={mode:"manual",activeItemIds:["active","pause"],maxOpen:3,draining:false};
const q=sampleQueue({at:at(2)});
const [ready,blocked]=q.answer.list.tickets;
ready.key="TICKET-12";
ready.title="Ready for work";
blocked.key="dependent";
blocked.dependsOn=[{key:"working",state:"open"},{key:"missing",state:"cancelled"}];
const params=new URLSearchParams(location.search);
if(params.has("many"))q.answer.list.tickets=Array.from({length:60},(_,i)=>({...ready,key:"task"+i,title:"A long "+ "word".repeat(45)+i}));
const presses=[];
const source=scenarioSource({now,initial:{board,queue:q,projects:{state:"listed",rows:[{projectId:board.projectId,state:"ready",name:"Example"}]},
 checkpoints:{active:[visit("first","implement","one",[]),visit("second","implement","two",[])]}},
 act:async p=>{presses.push(p);return params.has("lost")?{state:"unknown"}:{state:"done",itemId:"next-attempt"}}
});
window.presses=presses;
window.reads=source.reads;
window.change=mode=>{
 if(mode==="limit")source.update({board:{...board,admission:{...board.admission,mode:"auto",draining:true}}});
 if(mode==="old"){
   let stale=true;
   source.update({queue:ask=>{
     if(ask)stale=false;
     return stale?{...q,failure:{at:at(1),reason:"timeout"}}:q;
   }});
 }
 if(mode==="receipt")source.update({receipts:{[presses[0].commandId]:{state:"done",itemId:"next-attempt"}},board:{...board,items:[itemRow("next-attempt","TICKET-12","New attempt","running"),...board.items]}});
};
export const liveSource=()=>source;
`;
interface Scenario {
  presses: { commandId: string; action: { kind: string; ticket: string } }[];
  reads: { kind: string }[];
  change(mode: string): void;
}
const presses = (page: Page) => page.evaluate(() => (window as unknown as Scenario).presses);
const change = (page: Page, mode: string) => page.evaluate((m) => (window as unknown as Scenario).change(m), mode);
async function setup(t: TestContext) {
  const address = await scenarioPage(t, SOURCE);
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(6000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const detached = () => page.locator("dialog").waitFor({ state: "detached" });
  return { page, button, detached, url: `${address}/?ui=next` };
}

// Why: an eager chunk or tracker read charges every visit to Overview for the whole board.
test("a project opens the board on demand and a peek keeps the layout and visit evidence", async (t) => {
  const { page, button, detached, url } = await setup(t);
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 800 });
    const response = await page.goto(url);
    assert.ok(response?.headers()["content-security-policy"]);
    await page.locator("main .card").first().waitFor();
    const boardFiles = () =>
      page.evaluate(
        () => performance.getEntriesByType("resource").filter((e) => e.name.includes("/next/Board-")).length,
      );
    assert.equal(await boardFiles(), 0);
    // The shell should load only the scripts and styles in its HTML.
    assert.deepEqual(
      await page.evaluate(() => {
        const entry = new Set([...document.querySelectorAll<HTMLScriptElement>("script[src]")].map((s) => s.src));
        for (const link of document.querySelectorAll<HTMLLinkElement>("link[href]")) entry.add(link.href);
        return performance
          .getEntriesByType("resource")
          .map((r) => r.name)
          .filter((name) => /\.(js|css)$/.test(name) && !entry.has(name));
      }),
      [],
    );
    assert.equal(
      await page.evaluate(() => (window as unknown as Scenario).reads.some((r) => r.kind === "queue")),
      false,
    );
    if (width === 400) await button("Open navigation").click();
    await page.getByRole("link", { name: "Example", exact: true }).click();
    await detached();
    await button("Start TICKET-12").waitFor();
    assert.ok((await boardFiles()) > 0);
    assert.equal(
      await page.evaluate(() =>
        performance.getEntriesByType("resource").some((e) => /\/next\/(Ticket|Changes|Metrics)-/.test(e.name)),
      ),
      false,
    );
    assert.equal(await page.locator(".lane:visible").count(), width === 400 ? 1 : 4);
    const lane = page.getByLabel("Lane", { exact: true });
    const blocker = page.locator(".blockers a");
    assert.match(await page.locator(".blockers").innerText(), /Cancelled/);
    await blocker.click();
    await page.locator(".peek h1").waitFor();
    await page.keyboard.press("Escape");
    await detached();
    await page.locator(".blockers a:focus").waitFor();
    if (width === 400) await lane.selectOption("delivered");
    const delivered = page.getByRole("region", { name: "Delivered" });
    assert.equal(await delivered.locator(".card").count(), 3);
    await button("Show older · 2").click();
    assert.equal(await delivered.locator(".card").count(), 5);
    if (width === 400) await lane.selectOption("progress");
    await page.reload();
    const active = page.locator('a.face[href*="peek=active"]');
    await active.focus();
    const tip = active.getByRole("tooltip");
    await tip.waitFor();
    assert.match(await tip.innerText(), /Write · Done[\s\S]*Review · Now[\s\S]*Expected/);
    assert.doesNotMatch(await tip.innerText(), /visit/i);
    assert.equal(await active.getAttribute("aria-describedby"), await tip.getAttribute("id"));
    await page.keyboard.press("Enter");
    await page.locator(".visit").filter({ hasText: "Visited again" }).waitFor();
    await page.keyboard.press("Escape");
    await detached();
    await page.locator("a.face:focus").waitFor();
    await tip.waitFor();
    assert.match(await tip.innerText(), /Visited again.*earlier read/);
    await button("List").click();
    await page.reload();
    await button("Start TICKET-12").waitFor();
    assert.equal(await page.locator(".ticketrow").count(), 10);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
});

// Why: the next page must be reachable on a phone and survive reload.
test("the list keeps fifty rows at a time", async (t) => {
  const { page, button, url } = await setup(t);
  await page.setViewportSize({ width: 400, height: 820 });
  await page.goto(`${url}&many#board?list=1`);
  await button("Show next 50").waitFor();
  assert.equal(await page.locator(".ticketrow").count(), 50);
  await button("Show next 50").click();
  await page.reload();
  await button("Previous 50").waitFor();
  assert.equal(await page.locator(".ticketrow").count(), 18);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await button("Previous 50").click();
  await page.locator(".ticketrow").first().getByText("task0").waitFor();
});

// Why: losing capacity or the tracker answer while a question is open must withdraw the action.
test("a start needs confirmation against a current queue and available capacity", async (t) => {
  const { page, button, url, detached } = await setup(t);
  await page.goto(`${url}#board`);
  const start = button("Start TICKET-12");
  await start.click();
  await page.getByRole("dialog", { name: "Start TICKET-12?" }).waitFor();
  assert.equal((await presses(page)).length, 0);
  await change(page, "old");
  await page.getByText(/Work changed or is out of date/).waitFor();
  assert.equal(await button("Confirm start").count(), 0);
  await page.keyboard.press("Escape");
  await detached();
  await page.getByText(/Last successful sync/).waitFor();
  assert.equal(await page.locator(".extras button").count(), 0);
  await button("Retry").click();
  await button("Start failed again").click();
  await button("Confirm start").click();
  await detached();
  assert.deepEqual((await presses(page))[0]?.action, { kind: "start", ticket: "failed" });
  await page.getByRole("link", { name: "Open attempt" }).waitFor();
  await start.click();
  await change(page, "limit");
  await page.getByText(/Work changed or is out of date/).waitFor();
  await page.keyboard.press("Escape");
  await detached();
  await page.getByText("No new starts").waitFor();
  await page.getByText("Automatic starts").waitFor();
  assert.equal(await page.locator(".extras button").count(), 0);
  assert.equal((await presses(page)).length, 1);
});

// Why: a missing response permits only the same press, and the receipt identifies the new attempt.
test("a lost board start remains one press until the receipt links to the attempt", async (t) => {
  const { page, button, url, detached } = await setup(t);
  await page.goto(`${url}&lost#board`);
  await button("Start TICKET-12").click();
  await button("Confirm start").click();
  await detached();
  await page.locator(".results:focus").getByText("Outcome unknown").waitFor();
  assert.equal(await button("Start TICKET-12").count(), 0);
  await button("Send your request to start it again").click();
  await page.locator(".results:focus").getByText("Outcome unknown").waitFor();
  const sent = await presses(page);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], sent[1]);
  assert.deepEqual(sent[0]?.action, { kind: "start", ticket: "TICKET-12" });
  await change(page, "receipt");
  await page.getByRole("link", { name: "Open attempt" }).click();
  await page.getByRole("heading", { name: "New attempt" }).waitFor();
  assert.equal(new URL(page.url()).hash, "#ticket/next-attempt/0");
});

// Why: a ticket beyond the first fifty is searchable and its filters survive Back and reload.
test("both layouts search the whole loaded board and remember each filter", async (t) => {
  const { page, button, url } = await setup(t);
  await page.goto(`${url}&many#board`);
  const search = page.getByRole("searchbox");
  await button("Show next 50").waitFor();
  await page.keyboard.press("/");
  await search.fill("TASK59");
  await page.getByText("task59", { exact: true }).waitFor();
  await page.getByLabel("State", { exact: true }).selectOption("queue");
  const priority = page.getByLabel("Priority", { exact: true });
  await priority.selectOption("high");
  await page.getByText("No matches among loaded tickets").waitFor();
  await priority.selectOption("urgent");
  await button("List").click();
  await page.reload();
  await page.getByText("task59", { exact: true }).waitFor();
  assert.equal(await page.locator(".ticketrow").count(), 1);
  assert.equal(await search.inputValue(), "TASK59");
  assert.equal(await priority.inputValue(), "urgent");
  assert.equal(await page.getByLabel("State", { exact: true }).inputValue(), "queue");
  await button("Clear filters").click();
  await button("Show next 50").waitFor();
  await page.goBack();
  await page.getByText("1 of 68 loaded").waitFor();
});
