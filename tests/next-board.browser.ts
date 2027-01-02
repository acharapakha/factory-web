import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Page } from "playwright-core";
import { openBrowser } from "./browser.ts";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import {scenarioSource} from "./scenario-source.ts";
import {itemRow,openApproval,sampleBoard,sampleQueue,visit} from "../../tests/examples.ts";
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
if(params.has("partial"))q.answer.list.complete=false;
board.items[1].status.lastTransitionAt=at(1);
if(params.has("older")){
 board.older=true;
 delete board.admission;
}
if(params.has("history")){
 board.older=true;
 board.items.push(
   itemRow("earlyDelivery","done0","Earlier failure","failed",{minutesAgo:25}),
   itemRow("earlyFailure","failed","First attempt","failed",{minutesAgo:15}),
   itemRow("oldFailure","past","A settled ticket","failed",{minutesAgo:20})
 );
 board.items.at(-1).status.lastTransitionAt=at(20);
}
if(params.has("foldedQueue")){
 board.items[1]=itemRow("last","failed","Cancelled work","cancelled");
 q.answer.list.tickets=params.has("started")?[{...ready,key:"failed",state:"started"}]:[];
}
if(params.has("many"))q.answer.list.tickets=Array.from({length:60},(_,i)=>({...ready,key:"task"+i,title:"A long "+ "word".repeat(45)+i}));
if(params.has("linked")){
 board.approvals=[openApproval({itemId:"pause"})];
 const chain=Array.from({length:8},(_,i)=>({...blocked,key:"chain"+i,title:"Chain step "+i,ready:i===0,
   dependsOn:i?[{key:"chain"+(i-1),state:"open"},...(i===7?[{key:params.has("chainOnly")?"working":"paused",state:"open"}]:[])]:[]}));
 q.answer.list.tickets=params.has("chainOnly")?chain:[
   ready,
   {...blocked,title:"Follow-up work",dependsOn:[{key:"working",state:"open"}]},
   ...chain,
   ...Array.from({length:12},(_,i)=>({...ready,key:"loose"+i,title:"Separate work "+i}))
 ];
}
if(params.has("unlinked"))q.answer.list.tickets=[ready,{...ready,key:"extra",title:"Another task"}];
if(params.has("circle"))q.answer.list.tickets.push(
 {...blocked,key:"cycle-a",ready:false,dependsOn:[{key:"cycle-b",state:"open"}]},
 {...blocked,key:"cycle-b",ready:false,dependsOn:[{key:"cycle-a",state:"open"}]}
);
if(params.has("restart")){
 board.items.push(itemRow("cancelled",ready.key,ready.title,"cancelled"));
 board.items[1].startedAt=at(10);
 board.items[1].status.lastTransitionAt=at(1);
 q.answer.list.tickets.push({...ready,key:"failed",state:"started"});
}
if(params.has("takeovers")){
 board.items=[itemRow("outside","TICKET-20","With the owner","taken_over",{minutesAgo:60})];
 board.admission={...board.admission,activeItemIds:[]};
 ready.key="TICKET-20";
 ready.state="started";
}
const presses=[];
let holdQueue=params.has("holdQueue");
const source=scenarioSource({now,initial:{board,queue:q,projects:{state:"listed",rows:[{projectId:board.projectId,state:"ready",name:"Example"}]},
 checkpoints:{active:[visit("first","implement","one",[]),visit("second","implement","two",[])]}},
 intercept:async r=>{
   if(r.kind==="queue"&&holdQueue)await new Promise(done=>{window.releaseQueue=()=>{holdQueue=false;done();}});
 },
 act:async p=>{
   presses.push(p);
   if(params.has("late"))await new Promise(done=>{window.answer=done});
   if(params.has("refused"))return {state:"refused",code:"access_denied"};
   if(params.has("lost"))return p.action.ticket==="failed"?{state:"refused",code:"access_denied"}:{state:"unknown"};
   return {state:"done",itemId:"next-attempt"};
 }
});
window.presses=presses;
window.change=mode=>{
 if(mode==="tracker")source.update({queue:{...q,previousLinks:[{key:"working",url:"https://linear.app/example/issue/working"}]}},"queue");
 if(mode==="more")source.update({queue:{...q,answer:{...q.answer,list:{...q.answer.list,tickets:[ready,...q.answer.list.tickets]}}}});
 if(mode==="sync")source.update({queue:{...q,answer:{...q.answer,at:at(0),list:{...q.answer.list,tickets:[ready,{...ready,key:"failed"}]}}}});
 if(["title","key","group","restore"].includes(mode)){
   const last=itemRow("last",mode==="key"?"other":"failed",mode==="title"?"Different work":"An earlier attempt",mode==="group"?"cancelled":"failed");
   last.status.lastTransitionAt=new Date().toISOString();
   source.update({board:{...board,items:[last]}});
 }
 if(mode==="unknown")source.update({board:{...board,admission:{...board.admission,activeItemIds:["pause"]},items:[itemRow("unknown","unknown","Unclear","unknown"),...board.items.slice(1)],
   approvals:[openApproval({itemId:"pause",critical:{state:"unknown"}})]}});
 if(mode==="olderTakenOver")source.update({board:{...board,older:true}});
 if(mode==="missingTasks"){
   const item=itemRow("open","TICKET-12","Work","running",{stageId:"implement"});
   source.update({board:{...board,items:[item],admission:{...board.admission,activeItemIds:["open"]}}});
 }
 if(mode==="unplaced")source.update({board:{...board,items:board.items.slice(3),
   approvals:[openApproval({itemId:undefined})]}});
 if(mode==="waiting")source.update({board:{...board,items:[...board.items,itemRow("wait","waiting","Still waiting","running",{stageId:"implement"})]}});
 if(mode==="limit")source.update({board:{...board,admission:{...board.admission,mode:"auto",draining:true}}});
 if(mode==="old"){
   let stale=true;
   source.update({queue:ask=>{
     if(ask)stale=false;
     return stale?{...q,failure:{at:at(1),reason:"rate_limited"}}:q;
   }});
 }
 if(mode==="receipt")source.update({receipts:{[presses[0].commandId]:{state:"done",itemId:"next-attempt"}},board:{...board,items:[itemRow("next-attempt","TICKET-12","New attempt","running"),...board.items]}});
};
export const liveSource=()=>source;
`;
interface Scenario {
  presses: { commandId: string; action: { kind: string; ticket: string } }[];
  change(mode: string): void;
}
const presses = (page: Page) => page.evaluate(() => (window as unknown as Scenario).presses);
const change = (page: Page, mode: string) => page.evaluate((m) => (window as unknown as Scenario).change(m), mode);
async function setup(t: TestContext) {
  const address = await scenarioPage(t, SOURCE);
  const browser = await openBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(6000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const detached = () => page.locator("dialog").waitFor({ state: "detached" });
  return { page, button, detached, url: `${address}/` };
}

test("taken-over tickets have their own group on Overview, Board and List and say work goes on outside", async (t) => {
  const { page, button, url } = await setup(t);
  const notice = page.getByText("The tracker’s state is unknown for taken-over tickets.");
  const outside = "The work goes on outside the factory.";
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`${url}?takeovers&width=${width}`);
    await page.getByRole("heading", { name: "Taken over", exact: true }).waitFor();
    await notice.waitFor();
    await page.getByText(outside, { exact: true }).waitFor();
    await page.goto(`${url}?takeovers&width=${width}#board?lane=taken_over`);
    const taken = page.getByRole("region", { name: "Taken over", exact: true });
    const ticket = taken.getByText("With the owner");
    await ticket.waitFor();
    await taken.getByText(outside, { exact: true }).waitFor();
    const progress = page.locator('section[aria-label="In progress"]');
    assert.equal(await progress.getByText("With the owner").count(), 0);
    await button("List").click();
    const listGroup = page.getByRole("region", { name: "Taken over", exact: true });
    await listGroup.getByText("With the owner").waitFor();
    await listGroup.getByText(outside, { exact: true }).waitFor();
    await listGroup.getByText("With the owner").click();
    const details = page.getByRole("dialog");
    await details.getByRole("region", { name: "Takeover handoff" }).waitFor();
    await details.getByText("Taken over", { exact: true }).waitFor();
    await details.getByText(outside, { exact: true }).waitFor();
    await details.getByText("The tracker’s state is unknown for taken-over tickets.").waitFor();
  }
});

// Why: Overview reads tracker links without loading the board or moving keyboard focus.
test("a project opens the board on demand and a peek keeps the layout and visit evidence", async (t) => {
  const { page, button, detached, url } = await setup(t);
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 800 });
    const response = await page.goto(url);
    assert.ok(response?.headers()["content-security-policy"]);
    const ticket = page.locator('main a.attempt[href*="peek=active"]');
    await ticket.focus();
    await change(page, "tracker");
    await page.locator(".card > a.link").waitFor();
    assert.ok(await ticket.evaluate((node) => node === document.activeElement));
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
    if (width === 400) await button("Open navigation").click();
    await page.getByRole("link", { name: "Example", exact: true }).click();
    await detached();
    await page.locator(".lanes").waitFor();
    if (width === 400) await page.getByLabel("Lane", { exact: true }).selectOption("queue");
    await button("Start TICKET-12").waitFor();
    assert.ok((await boardFiles()) > 0);
    assert.equal(
      await page.evaluate(() =>
        performance
          .getEntriesByType("resource")
          .some((e) => /\/next\/(Agents|Factory|Ticket|Changes|Metrics|live|facts)-/.test(e.name)),
      ),
      false,
    );
    assert.equal(await page.locator(".lane:visible").count(), width === 400 ? 1 : 6);
    const lane = page.getByLabel("Lane", { exact: true });
    if (width === 400) await lane.selectOption("blocked");
    const blocker = page.locator(".blockers a");
    assert.match(await page.locator(".blockers").innerText(), /Cancelled/);
    await blocker.click();
    await page.locator(".peek h1").waitFor();
    await page.keyboard.press("Escape");
    await detached();
    await page.locator(".blockers a:focus").waitFor();
    // Changing lanes can bring a different card under the pointer left by the peek.
    await page.mouse.move(0, 0);
    if (width === 400) await lane.selectOption("delivered");
    const delivered = page.getByRole("region", { name: "Done" });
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

test("each heading counts the matching cards, including older deliveries and the closed fold", async (t) => {
  const { page, button, url } = await setup(t);
  const lanes = page.locator(".lane");
  const incomplete = lanes.getByText("The tracker's list isn't complete.");
  for (const address of [
    "?history#board",
    "?partial#board",
    "?history#board?q=delivery",
    "?history#board?filter=delivered",
  ]) {
    await page.goto(url + address);
    await page.locator(".admission").getByRole("button").waitFor();
    const counts = await lanes.locator(".count").allTextContents();
    await button("Show older · 2").click();
    await button("Show newest").waitFor();
    assert.deepEqual(await lanes.locator(".count").allTextContents(), counts);
    const cards = await lanes.evaluateAll((columns) =>
      columns.map((c) => String(c.querySelectorAll(".entryRow").length)),
    );
    assert.equal(cards.length, 6);
    assert.deepEqual(counts, cards);
    if (address.includes("partial")) assert.equal(await incomplete.count(), 3);
  }

  await page.goto(`${url}?partial#board?priority=urgent`);
  await button("Start TICKET-12").waitFor();
  assert.equal(await incomplete.count(), 6);

  await page.goto(`${url}?many#board`);
  const queueCount = page.getByRole("region", { name: "Next up" }).locator("h2 .count");
  await button("Show next 50").waitFor();
  assert.equal(await queueCount.textContent(), "61");
  await button("Show next 50").click();
  await button("Previous 50").waitFor();
  assert.equal(await queueCount.textContent(), "61");
});

// Why: older attempts can hide deliveries without changing what is open.
test("the board shows one current card per ticket with folded history and an unresolved failure count", async (t) => {
  const { page, url, detached } = await setup(t);
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`${url}?history&width=${width}#board`);
    await page.getByRole("region", { name: "In progress" }).getByText("Stopped", { exact: true }).waitFor();
    const choice = page.getByLabel("Lane", { exact: true });
    if (width === 400) await choice.selectOption("attention");
    await page.getByRole("region", { name: "Needs you" }).getByText("None loaded").waitFor();
    assert.deepEqual(
      await page.locator(".lane").evaluateAll((lanes) => lanes.map((lane) => lane.getAttribute("aria-label"))),
      ["Needs you", "In progress", "Next up", "Waits for another ticket", "Taken over", "Done"],
    );
    if (width === 400) await choice.selectOption("delivered");
    const delivered = page.locator('[id="item:closed0"]');
    await delivered.getByText("History · 1").click();
    await delivered.getByRole("link", { name: "Failed · earlyDelivery" }).click();
    await page.getByText("Other attempts · 1").waitFor();
    await page.keyboard.press("Escape");
    await detached();

    if (width === 400) await choice.selectOption("queue");
    await page.getByRole("heading", { name: "Failed · 1" }).waitFor();
    const folded = page.getByText("Old failures and cancellations · 1");
    await folded.waitFor();
    for (const lane of ["Next up", "Done"])
      await page
        .locator(`.lane[aria-label="${lane}"]`)
        .getByText("Older attempts aren't loaded.")
        .waitFor({ state: "attached" });
    await page.getByText("A settled ticket", { exact: true }).waitFor({ state: "hidden" });
    await folded.click();
    await page.getByText("A settled ticket", { exact: true }).waitFor();
    assert.equal(await page.locator('[id="item:earlyFailure"], [id="item:earlyDelivery"]').count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
});

// Why: the next page must be reachable on a phone and survive reload.
test("the list keeps fifty rows at a time", async (t) => {
  const { page, button, url } = await setup(t);
  await page.setViewportSize({ width: 400, height: 820 });
  await page.goto(`${url}?many#board?list=1`);
  await button("Show next 50").waitFor();
  assert.equal(await page.locator(".ticketrow").count(), 50);
  await button("Show next 50").click();
  await page.locator(".tools:focus").waitFor();
  await button("Start task50").focus();
  await page.goBack();
  await button("Start task0").focus();
  await page.goForward();
  await button("Start task50").waitFor();
  await page.reload();
  await button("Previous 50").waitFor();
  assert.equal(await page.locator(".ticketrow").count(), 18);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  // Done follows the whole queue, while Needs you and In progress stand on the first page.
  await page.locator(".ticketrow").filter({ hasText: "Delivery 0" }).getByText("Delivered", { exact: true }).waitFor();
  await button("Previous 50").click();
  const paused = page.locator(".ticketrow").first();
  await paused.getByText("Waiting for input", { exact: true }).waitFor();
  await paused.getByText("Stopped", { exact: true }).waitFor();
  await page.locator(".ticketrow").nth(2).getByText("An earlier attempt", { exact: true }).waitFor();
  await button("Start task0").waitFor();
});

// Why: closed starts or a lost tracker answer while a question is open must withdraw the action.
test("a start needs confirmation against a current queue and open starts", async (t) => {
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
  await page.locator('[id="ticket:TICKET-12"]:focus').waitFor();
  await page.getByText(/Linear gave no usable answer.*Last successful sync.*can't start work here/).waitFor();
  assert.equal(await page.locator(".extras button").count(), 0);
  await button("Retry").click();
  await button("Start again failed").click();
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
  await page.goto(`${url}?lost#board`);
  await button("Start TICKET-12").click();
  await button("Confirm start").click();
  await detached();
  await page.locator(".results:focus").getByText("Outcome unknown").waitFor();
  assert.equal(await button("Start TICKET-12").count(), 0);
  const again = button("Send your request to start it again");
  await change(page, "old");
  await button("Retry").waitFor();
  assert.ok(await again.isDisabled());
  await button("Retry").click();
  await again.click();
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
  await page.goto(`${url}?many#board`);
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

// Why: a refreshed list can push the focused row onto page two while the address still names page one.
test("a pager press without focus can return to the page already in the address", async (t) => {
  const { page, button, url } = await setup(t);
  await page.goto(`${url}?many#board`);
  // The unresolved failure is first in Queue, so task48 is the last row on page one.
  await button("Start task48").focus();
  await change(page, "more");
  await button("Previous 50").waitFor();
  assert.equal(new URL(page.url()).hash, "#board");
  await button("Previous 50").evaluate((el) => (el as HTMLButtonElement).click());
  await button("Start TICKET-12").waitFor();
});

// Why: the same item can still have a valid start after the work named in the dialog changes.
test("a changed title, key or group withdraws confirmation even when the row can still start", async (t) => {
  const { page, button, url, detached } = await setup(t);
  await page.goto(`${url}#board`);
  await button("Start again failed").waitFor();
  await change(page, "sync");
  for (const field of ["title", "key", "group"]) {
    await button("Start again failed").click();
    await change(page, field);
    await page.getByText(/Work changed or is out of date/).waitFor();
    assert.equal(await button("Confirm start").count(), 0);
    await page.keyboard.press("Escape");
    await detached();
    if (field === "group") await page.getByText("Old failures and cancellations · 1").click();
    await button(field === "key" ? "Start again other" : "Start again failed").waitFor();
    await change(page, "restore");
  }
  assert.deepEqual(await presses(page), []);
});

test("the board, list, peek and direct ticket share the started ticket's tracker link", async (t) => {
  const { page, button, url } = await setup(t);
  const link = (parent: string) => page.locator(parent).getByRole("link", { name: /Tracker/ });
  const row = ':has(a.face[href*="peek=last"])';
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`${url}?restart&width=${width}#board?lane=queue`);
    const card = link(`.card${row}`);
    await card.waitFor();
    const href = await card.getAttribute("href");
    assert.ok(href);
    await button("List").click();
    assert.equal(await link(`.ticketrow${row}`).getAttribute("href"), href);
    await page.locator('a.face[href*="peek=last"]').click();
    assert.equal(await link(".peek").getAttribute("href"), href);
    await page.goto(`${url}?restart&direct#ticket/last/0`);
    assert.equal(await link(".full").getAttribute("href"), href);
  }
});

// Why: a tracker can still show the factory's own attempt, or offer a cancelled ticket again.
test("a failed row and its peek wait for sync and a ready cancellation can restart", async (t) => {
  const { page, button, url, detached } = await setup(t);
  await page.goto(`${url}?restart#board`);
  await page.getByText(/before this attempt failed. Sync first/).waitFor();
  assert.equal(await page.getByText("In progress in the tracker").count(), 0);
  assert.equal(await button("Start again failed").count(), 0);
  await page.locator('a.face[href*="peek=last"]').click();
  await page.locator(".peek h1").waitFor();
  assert.equal(await button("Start again").count(), 0);
  await change(page, "sync");
  await button("Start again").waitFor();
  await page.keyboard.press("Escape");
  await detached();
  await button("Start again failed").waitFor();
  await page.getByText("Old failures and cancellations · 1").press("Enter");
  await button("Start again TICKET-12").click();
  assert.doesNotMatch(await page.getByRole("dialog").innerText(), /fail/i);
  await button("Confirm start").click();
  await detached();
  assert.deepEqual((await presses(page))[0]?.action, { kind: "start", ticket: "TICKET-12" });
});

test("an unknown state and a decision without a ticket leave empty lanes at zero", async (t) => {
  const { page, button, url } = await setup(t);
  await page.goto(`${url}#board`);
  await button("Start TICKET-12").waitFor();
  const lane = (name: string) => page.getByRole("region", { name });
  const decisions = "Some decisions may be missing.";
  const tickets = "Some tickets have an unknown state.";
  assert.equal(await page.getByText(decisions).count(), 0);
  assert.equal(await page.getByText(tickets).count(), 0);
  await change(page, "unknown");
  await lane("Needs you").getByText("Approval (risk unknown)").waitFor();
  const progress = lane("In progress");
  assert.equal(await progress.locator(".count").innerText(), "0");
  assert.equal(await progress.locator(".count").getAttribute("title"), "0 shown");
  await progress.getByRole("heading", { name: "In progress 0 shown", exact: true }).waitFor();
  const state = page.getByLabel("State", { exact: true });
  for (const filter of ["all", "delivered"]) {
    await state.selectOption(filter);
    await lane("Needs you").getByText(decisions).waitFor();
    await progress.getByText(tickets).waitFor();
    await lane("Done").getByText(tickets).waitFor();
    assert.equal(await page.getByText(tickets).count(), 2);
  }
  await state.selectOption("all");
  await page.goto(`${url}?older#board`);
  await page.getByText("Capacity and start mode unknown").waitFor();
  assert.equal(await page.locator(".lane").getByText("Older tickets may still be open.").count(), 3);
  await page.goto(`${url}#board`);
  await button("Start TICKET-12").waitFor();
  await change(page, "unplaced");
  const inbox = page.getByRole("link", { name: "Open Inbox" });
  await inbox.waitFor();
  assert.equal(await lane("Needs you").locator(".count").innerText(), "0");
  await lane("Needs you").getByText("None loaded").waitFor();
  assert.equal(await page.locator(".lane").getByText("2 open tickets aren't loaded.").count(), 3);
  await inbox.click();
  await page.locator(".need").getByText("Critical approval").waitFor();
  await page
    .locator(".need")
    .getByText(/Decide in the terminal/)
    .waitFor();
  assert.equal(await page.locator("a.need").count(), 0);
});

// Why: a gap in either list must be visible to the owner on desktop and on a phone.
test("Inbox and In progress name gaps even when the loaded records have no decision", async (t) => {
  const { page, url } = await setup(t);
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 840 });
    await page.goto(`${url}?width=${width}#board?lane=progress`);
    const progress = page.getByRole("region", { name: "In progress" });
    const older = progress.getByText("Older taken-over tickets may be missing.");
    await progress.getByText("Review a change").waitFor();
    assert.equal(await older.count(), 0);
    await change(page, "olderTakenOver");
    await older.waitFor();
    await page.evaluate(() => {
      location.hash = "#inbox";
    });
    await change(page, "missingTasks");
    await page.getByText("Tasks may be missing for TICKET-12.").waitFor();
    const count = page.locator(".section").filter({ hasText: "Needs you" }).locator(".count");
    assert.equal(await count.innerText(), "0 shown");
    assert.equal(await page.getByText(/All caught up/).count(), 0);
  }
});

// Why: an empty middle lane must not strand the keyboard on either side.
test("J and K move by row and L and H cross empty lanes", async (t) => {
  const { page, button, url } = await setup(t);
  await page.goto(`${url}#board`);
  await button("Start TICKET-12").focus();
  await change(page, "unknown");
  await page.getByText("Approval (risk unknown)").waitFor();
  for (const [key, id] of [
    ["j", "item:unknown"],
    ["k", "ticket:TICKET-12"],
    ["h", "item:pause"],
    ["l", "item:last"],
    ["l", "ticket:dependent"],
  ] as const) {
    await page.keyboard.press(key);
    await page.locator(`[id="${id}"]:focus-within`).waitFor();
  }
});

// Why: the only match may be a cancellation, in the fold or on its own.
test("a cancellation counts once in the queue, folded or on its own", async (t) => {
  const { page, url } = await setup(t);
  const queue = page.getByRole("region", { name: "Next up" });
  for (const started of ["", "&started"]) {
    await page.goto(`${url}?foldedQueue${started}#board`);
    await queue.getByText(started ? "Cancelled work" : "Old failures and cancellations · 1").waitFor();
    await queue.getByRole("heading", { name: "Next up 1 shown", exact: true }).waitFor();
    assert.equal(await queue.locator("p").count(), 0);
    await page.getByLabel("State", { exact: true }).selectOption("cancelled");
    await queue.getByText("Cancelled work").waitFor();
    assert.equal(await queue.locator(".count").innerText(), "1");
    assert.equal(await queue.locator("p").count(), 0);
  }
});

// Why: the keyboard must reach the next visible card.
test("H and L skip a lane with only folded tickets", async (t) => {
  const { page, url } = await setup(t);
  await page.goto(`${url}?foldedQueue#board`);
  await page.getByText("Old failures and cancellations · 1").waitFor();
  const active = page.locator('[id="item:active"]');
  await active.focus();
  await page.keyboard.press("l");
  await page.locator('[id="item:closed1"]:focus-within').waitFor();
  await page.keyboard.press("h");
  await page.locator('[id="item:active"]:focus-within').waitFor();
});

// Why: after Back, the next edit starts a new history entry even when focus stayed in search.
test("typing after Back preserves the unfiltered board", async (t) => {
  const { page, button, url } = await setup(t);
  await page.goto(`${url}#board`);
  await button("Start TICKET-12").waitFor();
  const search = page.getByRole("searchbox");
  await search.pressSequentially("re");
  await page.goBack();
  await page.locator('input[type="search"]:focus:placeholder-shown').waitFor();
  await page.keyboard.type("x");
  await page.goBack();
  await button("Start TICKET-12").waitFor();
  assert.equal(await search.inputValue(), "");
  assert.equal(new URL(page.url()).hash, "#board");
});

// Why: leaving the board clears a refusal but the factory may still have the unanswered press.
test("Overview and back drops ended starts and keeps an open one", async (t) => {
  const { page, button, url, detached } = await setup(t);
  await page.goto(`${url}?lost#board`);
  for (const name of ["Start again failed", "Start TICKET-12"]) {
    await button(name).click();
    await button("Confirm start").click();
    await detached();
  }
  const results = page.locator(".projectBoard .results");
  await results.getByText(/Refused/).waitFor();
  await results.getByText("Outcome unknown").waitFor();
  await page.getByRole("link", { name: "Overview" }).click();
  await page.getByRole("heading", { name: "Overview" }).waitFor();
  await change(page, "waiting");
  const waiting = page.locator(".card").filter({ hasText: "Still waiting" });
  await waiting
    .locator(".pill.grey")
    .filter({ hasText: /^Waiting$/ })
    .waitFor();
  await page.goBack();
  await results.getByText("Outcome unknown").waitFor();
  await button("Start again failed").waitFor();
  assert.equal(await results.locator(":scope > div").count(), 1);
  assert.equal(await results.getByText(/Refused/).count(), 0);
});

// Why: a refusal that arrives behind a full ticket would look like a start that went through.
test("a start refused behind a full ticket is still told on the board", async (t) => {
  const { page, button, url, detached } = await setup(t);
  await page.goto(`${url}?lost&late#board`);
  await button("Start again failed").click();
  await button("Confirm start").click();
  await detached();
  await page.getByText("Review a change").first().click();
  await button("Open ticket page").click();
  await page.locator(".projectBoard").waitFor({ state: "hidden" });
  await page.evaluate(() => (window as unknown as { answer(): void }).answer());
  await page
    .locator(".projectBoard .results")
    .getByText(/Refused/)
    .waitFor({ state: "attached" });
  await page.getByRole("link", { name: "Overview" }).click();
  await page.getByRole("heading", { name: "Overview" }).waitFor();
  await page.evaluate(() => {
    location.hash = "#board";
  });
  await page
    .locator(".projectBoard .results")
    .getByText(/Refused/)
    .waitFor();
});

// Why: the place must exist before confirmation and fit even the unknown answer with both buttons.
test("board rows hold their position from the start question through every answer", async (t) => {
  const { page, url, button, detached } = await setup(t);
  const rows = page.locator(".entryRow:visible");
  const tops = () => rows.evaluateAll((items) => items.map((el) => el.getBoundingClientRect().top));
  const results = page.locator(".projectBoard .results");
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [mode, answer] of [
      ["done", "Started."],
      ["refused", "Refused,"],
      ["lost", "Outcome unknown"],
    ] as const) {
      await page.goto(`${url}?late&${mode}#board?lane=queue`);
      const start = button("Start TICKET-12");
      await start.waitFor();
      await page.evaluate(() => document.fonts.ready.then(() => true));
      const before = await tops();
      assert.ok(before.length >= 2);
      await start.click();
      await button("Cancel").click();
      await detached();
      assert.deepEqual(await tops(), before);
      await start.click();
      await button("Confirm start").waitFor();
      const asking = await tops();
      assert.ok((asking[0] ?? 0) > (before[0] ?? 0));
      await button("Confirm start").click();
      await detached();
      await results.getByText(/Asking the factory to start/).waitFor();
      assert.deepEqual(await tops(), asking);
      await page.evaluate(() => (window as unknown as { answer(): void }).answer());
      await results.getByText(answer).waitFor();
      assert.deepEqual(await tops(), asking);
      assert.ok(
        await results.evaluate(
          (el) => el.parentElement && el.parentElement.scrollHeight <= el.parentElement.clientHeight,
        ),
      );
    }
  }
});

// Why: the place for answers fits about one. The newest, or one that changes later, must not stay below its edge.
test("the answer that is new or changed is in sight after several starts", async (t) => {
  const { page, url, button, detached } = await setup(t);
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${url}?many&lost&w=${width}#board?lane=queue`);
    const seen = (index: number) =>
      page.waitForFunction((i) => {
        const box = document.querySelector(".startAnswers")?.getBoundingClientRect();
        const answer = document.querySelectorAll(".startAnswers .results > div")[i]?.getBoundingClientRect();
        return box && answer && answer.top >= box.top - 1 && answer.bottom <= box.bottom + 1;
      }, index);
    for (const i of [0, 1, 2, 3]) {
      await button(`Start task${i}`).click();
      await button("Confirm start").click();
      await detached();
      await page.locator(".results").getByText("Outcome unknown").nth(i).waitFor();
      await seen(i);
    }
    await change(page, "receipt");
    await page.locator(".results").getByText("Started.").waitFor();
    await seen(0);
  }
});

// Why: even if the secondary chunk fails, the board already knows the outcome of every press.
test("blocked Results still tells each start and updates a lost answer on receipt", async (t) => {
  const { page, url, button, detached } = await setup(t);
  const blocked: string[] = [];
  await page.route("**/next/Results-*.js", (route) => {
    blocked.push(route.request().url());
    return route.abort();
  });
  await page.goto(`${url}?lost&late#board`);
  for (const name of ["Start TICKET-12", "Start again failed"]) {
    await button(name).click();
    await button("Confirm start").click();
    await detached();
    await page.getByText(/Start .*Sending…/).waitFor();
    await page.evaluate(() => (window as unknown as { answer(): void }).answer());
    await page
      .getByText(name === "Start TICKET-12" ? /Start TICKET-12 .*Outcome unknown/ : /Start failed .*refused/)
      .waitFor();
  }
  assert.ok(blocked.length);
  await change(page, "receipt");
  await page.getByText(/Start TICKET-12 .*Started\./).waitFor();
  await page.getByText(/Start failed .*refused/).waitFor();
  assert.equal((await presses(page)).length, 2);
});

// Why: narrow list rows still have to explain why a blocked ticket waits, including dependency cycles.
test("the list shows wrapped blocker reasons and circular dependencies at 400 and 700 pixels", async (t) => {
  const { page, url } = await setup(t);
  for (const width of [400, 700, 800, 1280]) {
    await page.setViewportSize({ width, height: 840 });
    await page.goto(`${url}?circle&w=${width}#board?list=1`);
    const dependent = page.locator(".ticketrow").filter({ hasText: "dependent" });
    const blockers = dependent.locator(".blockers");
    await blockers.waitFor();
    const text = await blockers.innerText();
    assert.match(text, /Blocked by working · Open/);
    assert.match(text, /Blocked by missing · Cancelled, so it was never done\. Somebody should look\./);
    const cycle = page.locator('[id="ticket:cycle-a"] .blockers');
    await cycle.waitFor();
    assert.match(await cycle.innerText(), /Circular dependency · cycle-a, cycle-b/);
    assert.match(await cycle.innerText(), /Blocked by cycle-b · Waits for others itself/);
    assert.equal(
      await blockers.evaluate((el) => {
        const style = getComputedStyle(el);
        return (
          style.overflowX !== "hidden" && style.textOverflow !== "ellipsis" && el.scrollWidth <= el.clientWidth + 1
        );
      }),
      true,
    );
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
});

// Why: a narrow screen must show work without scrolling past filters and tracker controls first.
test("at 400 by 800 pixels the first ticket starts above the midpoint on Board and List while controls stay one tap away", async (t) => {
  const { page, button, url } = await setup(t);
  await page.setViewportSize({ width: 400, height: 800 });
  await page.goto(`${url}?partial#board`);
  const notice = page.locator(".warning");
  await notice.waitFor();
  const firstTicket = page.locator(".entryRow:visible").first();
  await firstTicket.waitFor();
  const boardBox = await firstTicket.boundingBox();
  assert.ok(boardBox && boardBox.y > 0 && boardBox.y < 400, `expected board ticket top < 400, got ${boardBox?.y}`);

  await button("List").click();
  await notice.waitFor();
  await firstTicket.waitFor();
  const listBox = await firstTicket.boundingBox();
  assert.ok(listBox && listBox.y > 0 && listBox.y < 400, `expected list ticket top < 400, got ${listBox?.y}`);

  const toggle = page.getByRole("button", { name: /^Filter & sync/ });
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await toggle.click();
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  const search = page.getByRole("searchbox", { name: "Search tickets" });
  await search.waitFor();
  await search.fill("TICKET-12");
  assert.equal(await page.locator(".ticketrow").count(), 1);
  await page.getByLabel("State", { exact: true }).selectOption("queue");
  await page.getByLabel("Priority", { exact: true }).selectOption("urgent");
  await page.getByRole("button", { name: "Sync Linear" }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

  await toggle.click();
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await page.getByRole("button", { name: "Filter & sync · 1" }).waitFor();
  const filteredBox = await firstTicket.boundingBox();
  assert.ok(filteredBox && filteredBox.y < 400);

  await page.keyboard.press("/");
  await page.locator('input[type="search"]:focus').waitFor();
  await button("Clear filters").click();
  await toggle.click();

  // An unread start answer above Board or List still leaves the first ticket in the upper half.
  for (const [query, text] of [
    ["", "Started."],
    ["?lost", "Outcome unknown"],
  ] as const) {
    await page.goto(`${url}${query}#board?lane=queue`);
    await button("Start TICKET-12").click();
    await button("Confirm start").click();
    await page.locator(".startAnswers").getByText(text).waitFor();
    const afterStartBoard = await firstTicket.boundingBox();
    assert.ok(
      afterStartBoard && afterStartBoard.y > 0 && afterStartBoard.y < 400,
      `expected board ticket top < 400 with ${text}, got ${afterStartBoard?.y}`,
    );
    await button("List").click();
    await page.locator(".startAnswers").getByText(text).waitFor();
    const afterStartList = await firstTicket.boundingBox();
    assert.ok(
      afterStartList && afterStartList.y > 0 && afterStartList.y < 400,
      `expected list ticket top < 400 with ${text}, got ${afterStartList?.y}`,
    );
  }

  // Desktop keeps every control open without the narrow toggle.
  await page.setViewportSize({ width: 1280, height: 800 });
  assert.equal(await toggle.isVisible(), false);
  assert.equal(await search.isVisible(), true);
  assert.equal(await page.getByRole("button", { name: "Sync Linear" }).isVisible(), true);
});

// Why: on a phone a large graph opens at readable text size on active work and shows all cards in one press.
test("at 400 pixels a graph of more than 30 tickets opens with text at least 12 pixels high and fits all in one press", async (t) => {
  const { page, button, url } = await setup(t);
  type Drawn = {
    texts: { text: string; height: number; x: number; y: number }[];
    cards: { x: number; y: number; right: number; bottom: number }[];
    size: { width: number; height: number };
    transform?: { scale: number; x: number; y: number };
  };
  await page.addInitScript(() => {
    let current: Drawn = { texts: [], cards: [], size: { width: 0, height: 0 } };
    (window as unknown as { drawnGraph: () => Drawn }).drawnGraph = () => current;
    const clearRect = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function (...args) {
      if (this.canvas.closest(".graphArea"))
        current = {
          texts: [],
          cards: [],
          size: { width: this.canvas.clientWidth, height: this.canvas.clientHeight },
        };
      return clearRect.apply(this, args);
    };
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth) {
      if (this.canvas.closest(".graphArea")) {
        const m = this.getTransform();
        const ratio = devicePixelRatio || 1;
        const px = Number(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1]);
        current.transform = { scale: m.a / ratio, x: m.e / ratio, y: m.f / ratio };
        current.texts.push({
          text: String(text),
          height: px * (m.a / ratio),
          x: (x * m.a + m.e) / ratio,
          y: (y * m.d + m.f) / ratio,
        });
      }
      return fillText.call(this, text, x, y, maxWidth);
    };
    const roundRect = CanvasRenderingContext2D.prototype.roundRect;
    CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, radii) {
      if (this.canvas.closest(".graphArea")) {
        const m = this.getTransform();
        const ratio = devicePixelRatio || 1;
        const left = (x * m.a + m.e) / ratio;
        const top = (y * m.d + m.f) / ratio;
        current.cards.push({
          x: left,
          y: top,
          right: left + (w * m.a) / ratio,
          bottom: top + (h * m.d) / ratio,
        });
      }
      return roundRect.call(this, x, y, w, h, radii);
    };
  });
  const readDrawn = () => page.evaluate(() => (window as unknown as { drawnGraph: () => Drawn }).drawnGraph());

  await page.setViewportSize({ width: 400, height: 840 });
  await page.goto(`${url}?many#board?list=2`);
  await page.waitForFunction(() => (window as unknown as { drawnGraph: () => Drawn }).drawnGraph().texts.length > 0);
  const initial = await readDrawn();
  assert.ok(initial.texts.every(({ height }) => height >= 12));
  assert.ok(
    initial.texts.some(
      ({ text, x, y }) => text === "working" && x >= 0 && y >= 0 && x < initial.size.width && y < initial.size.height,
    ),
  );
  assert.ok(initial.texts.some(({ text }) => text === "Working"));
  await page
    .locator(".graph")
    .getByText(/^\d+ of 63 shown$/)
    .waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

  // An untouched view adapts when the viewport widens and narrows again.
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.waitForFunction(() => (window as unknown as { drawnGraph: () => Drawn }).drawnGraph().cards.length === 63);
  assert.equal(
    await page
      .locator(".graph")
      .getByText(/of 63 shown/)
      .count(),
    0,
  );
  await page.setViewportSize({ width: 400, height: 840 });
  await page
    .locator(".graph")
    .getByText(/^\d+ of 63 shown$/)
    .waitFor();
  assert.ok((await readDrawn()).texts.every(({ height }) => height >= 12));
  await button("Show everything").click();
  await page.waitForFunction(() => (window as unknown as { drawnGraph: () => Drawn }).drawnGraph().cards.length === 63);

  // Fitting before the tracker answers still fits the cards that arrive afterwards.
  await page.goto(`${url}?many&holdQueue#board?list=2`);
  await page.waitForFunction(() => (window as unknown as { drawnGraph: () => Drawn }).drawnGraph().cards.length === 3);
  await button("Show everything").click();
  await page.evaluate(() => (window as unknown as { releaseQueue(): void }).releaseQueue());
  await page.waitForFunction(() => (window as unknown as { drawnGraph: () => Drawn }).drawnGraph().cards.length === 63);
  const all = await readDrawn();
  assert.ok(
    all.cards.every((c) => c.x >= -1 && c.y >= -1 && c.right <= all.size.width + 1 && c.bottom <= all.size.height + 1),
  );
  assert.equal(
    await page
      .locator(".graph")
      .getByText(/of 63 shown/)
      .count(),
    0,
  );
  assert.ok(all.transform && all.transform.scale < 0.15);

  // Zooming out below the floor changes nothing and keeps automatic refitting active.
  await button("Zoom out").click();
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.waitForFunction(
    (phoneScale) =>
      ((window as unknown as { drawnGraph: () => Drawn }).drawnGraph().transform?.scale ?? 0) > phoneScale * 2,
    all.transform.scale,
  );
  await page.setViewportSize({ width: 400, height: 840 });
  await page.waitForFunction(
    (w) => (window as unknown as { drawnGraph: () => Drawn }).drawnGraph().size.width === w,
    all.size.width,
  );

  await button("Zoom in").click();
  await page.waitForFunction(
    (before) => ((window as unknown as { drawnGraph: () => Drawn }).drawnGraph().texts[0]?.height ?? 0) > before,
    all.texts[0]?.height ?? 0,
  );
  const beforeMove = (await readDrawn()).cards[0];
  assert.ok(beforeMove);
  const box = await page.locator(".graphArea canvas").boundingBox();
  assert.ok(box);
  await page.mouse.move(box.x + 120, box.y + 120);
  await page.mouse.down();
  await page.mouse.move(box.x + 160, box.y + 145);
  await page.mouse.up();
  await page.waitForFunction(
    (x) => Math.abs(((window as unknown as { drawnGraph: () => Drawn }).drawnGraph().cards[0]?.x ?? 0) - x) > 20,
    beforeMove.x,
  );
  const placed = (await readDrawn()).transform;
  assert.ok(placed);
  await change(page, "more");
  await page
    .locator(".graph")
    .getByText(/^\d+ of 64 shown$/)
    .waitFor();
  await page.setViewportSize({ width: 700, height: 840 });
  await page.waitForFunction(
    (w) => (window as unknown as { drawnGraph: () => Drawn }).drawnGraph().size.width > w,
    all.size.width,
  );
  assert.deepEqual((await readDrawn()).transform, placed);
});

// Why: a dependency graph opens on connected tickets without side clipping at 400 pixels and with readable titles at 1280 pixels.
test("a dependency graph opens on two whole connected cards with their line at 400 pixels and readable titles at 1280 pixels", async (t) => {
  const { page, button, url } = await setup(t);
  type Drawn = {
    texts: { text: string; height: number; x: number; y: number }[];
    cards: { x: number; y: number; right: number; bottom: number }[];
    lines: { fromX: number; fromY: number; toX: number; toY: number }[];
    size: { width: number; height: number };
  };
  await page.addInitScript(() => {
    let current: Drawn = { texts: [], cards: [], lines: [], size: { width: 0, height: 0 } };
    (window as unknown as { drawnGraph: () => Drawn }).drawnGraph = () => current;
    const paths = new WeakMap<Path2D, string>();
    const OriginalPath2D = window.Path2D;
    window.Path2D = class extends OriginalPath2D {
      constructor(...args: ConstructorParameters<typeof OriginalPath2D>) {
        super(...args);
        if (typeof args[0] === "string") paths.set(this, args[0]);
      }
    };
    const clearRect = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function (...args) {
      if (this.canvas.closest(".graphArea"))
        current = {
          texts: [],
          cards: [],
          lines: [],
          size: { width: this.canvas.clientWidth, height: this.canvas.clientHeight },
        };
      return clearRect.apply(this, args);
    };
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth) {
      if (this.canvas.closest(".graphArea")) {
        const m = this.getTransform();
        const ratio = devicePixelRatio || 1;
        const px = Number(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1]);
        current.texts.push({
          text: String(text),
          height: px * (m.a / ratio),
          x: (x * m.a + m.e) / ratio,
          y: (y * m.d + m.f) / ratio,
        });
      }
      return fillText.call(this, text, x, y, maxWidth);
    };
    const roundRect = CanvasRenderingContext2D.prototype.roundRect;
    CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, radii) {
      if (this.canvas.closest(".graphArea")) {
        const m = this.getTransform();
        const ratio = devicePixelRatio || 1;
        const left = (x * m.a + m.e) / ratio;
        const top = (y * m.d + m.f) / ratio;
        current.cards.push({
          x: left,
          y: top,
          right: left + (w * m.a) / ratio,
          bottom: top + (h * m.d) / ratio,
        });
      }
      return roundRect.call(this, x, y, w, h, radii);
    };
    const stroke = CanvasRenderingContext2D.prototype.stroke;
    CanvasRenderingContext2D.prototype.stroke = function (...args: [Path2D?]) {
      const [path] = args;
      if (path && this.canvas.closest(".graphArea")) {
        const coords = paths
          .get(path)
          ?.match(/-?\d+(?:\.\d+)?/g)
          ?.map(Number);
        if (coords && coords.length >= 4) {
          const m = this.getTransform();
          const ratio = devicePixelRatio || 1;
          const [sx = 0, sy = 0] = coords;
          const ex = coords.at(-2) ?? 0;
          const ey = coords.at(-1) ?? 0;
          current.lines.push({
            fromX: (sx * m.a + m.e) / ratio,
            fromY: (sy * m.d + m.f) / ratio,
            toX: (ex * m.a + m.e) / ratio,
            toY: (ey * m.d + m.f) / ratio,
          });
        }
      }
      return stroke.apply(this, args as [Path2D]);
    };
  });
  const readDrawn = () => page.evaluate(() => (window as unknown as { drawnGraph: () => Drawn }).drawnGraph());

  await page.setViewportSize({ width: 400, height: 840 });
  await page.goto(`${url}?linked#board?list=2`);
  await page.waitForFunction(() => (window as unknown as { drawnGraph: () => Drawn }).drawnGraph().texts.length > 0);
  const phone = await readDrawn();
  const whole = phone.cards.filter(
    (c) => c.x >= 0 && c.y >= 0 && c.right <= phone.size.width && c.bottom <= phone.size.height,
  );
  const connected = phone.lines.find((line) => {
    const inside =
      line.fromX >= 0 &&
      line.toX <= phone.size.width &&
      line.fromY >= 0 &&
      line.fromY <= phone.size.height &&
      line.toY >= 0 &&
      line.toY <= phone.size.height;
    if (!inside) return false;
    const fromCard = whole.find(
      (c) => Math.abs(c.right - line.fromX) < 1 && Math.abs((c.y + c.bottom) / 2 - line.fromY) < 1,
    );
    const toCard = whole.find((c) => Math.abs(c.x - line.toX) < 1 && Math.abs((c.y + c.bottom) / 2 - line.toY) < 1);
    return Boolean(
      fromCard &&
        toCard &&
        phone.texts.some((t) => t.text === "working" && t.x >= fromCard.x && t.x <= fromCard.right) &&
        phone.texts.some((t) => t.text === "dependent" && t.x >= toCard.x && t.x <= toCard.right),
    );
  });
  assert.ok(connected, "expected two whole connected cards and the dependency line between them at 400 pixels");

  await page.setViewportSize({ width: 1280, height: 840 });
  await page.goto(`${url}?linked&w=1280#board?list=2`);
  await page.waitForFunction(() => (window as unknown as { drawnGraph: () => Drawn }).drawnGraph().texts.length > 0);
  const desktop = await readDrawn();
  const titles = desktop.texts.filter(({ text }) =>
    ["Review a change", "Follow-up work", "Chain step 0", "Chain step 1"].includes(text),
  );
  assert.ok(titles.length >= 2, "expected card titles to be drawn at 1280 pixels");
  assert.ok(desktop.texts.every(({ height }) => height >= 12));
  assert.equal(
    await page
      .locator(".graph")
      .getByText(/of \d+ shown/)
      .count(),
    0,
  );
  await button("Show everything").click();
  await page.waitForFunction(() => (window as unknown as { drawnGraph: () => Drawn }).drawnGraph().cards.length === 25);

  // A working ticket blocking only the end of an eight-column chain still opens with readable desktop titles.
  await page.goto(`${url}?linked&chainOnly&w=1280#board?list=2`);
  await page.waitForFunction(() => (window as unknown as { drawnGraph: () => Drawn }).drawnGraph().texts.length > 0);
  const chainDesktop = await readDrawn();
  assert.ok(
    chainDesktop.texts.some(({ text }) => text === "Review a change") &&
      chainDesktop.texts.some(({ text }) => text === "Chain step 0"),
  );
  assert.ok(chainDesktop.texts.every(({ height }) => height >= 12));

  // Unlinked boards keep scale 1 on a 320 px phone and add no shown-count status when dragged on desktop.
  await page.setViewportSize({ width: 320, height: 840 });
  await page.goto(`${url}?unlinked&w=320#board?list=2`);
  await page.waitForFunction(() => (window as unknown as { drawnGraph: () => Drawn }).drawnGraph().texts.length > 0);
  assert.ok((await readDrawn()).texts.every(({ height }) => height >= 12));

  await page.setViewportSize({ width: 1280, height: 840 });
  await page.goto(`${url}?unlinked&w=1280#board?list=2`);
  await page.waitForFunction(() => (window as unknown as { drawnGraph: () => Drawn }).drawnGraph().cards.length === 5);
  const area = await page.locator(".graphArea canvas").boundingBox();
  assert.ok(area);
  await page.mouse.move(area.x + 200, area.y + 200);
  await page.mouse.down();
  await page.mouse.move(area.x - 700, area.y + 200, { steps: 5 });
  await page.mouse.up();
  await page.waitForFunction(() => (window as unknown as { drawnGraph: () => Drawn }).drawnGraph().cards.length < 5);
  assert.equal(
    await page
      .locator(".graph")
      .getByText(/of \d+ shown/)
      .count(),
    0,
  );
});
