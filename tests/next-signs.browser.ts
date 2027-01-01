import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Locator } from "playwright-core";
import { openBrowser } from "./browser.ts";
import { scenarioPage } from "./scenario-page.ts";

// Costs, the agent's activity, the tracker and the project list wait until the test lets them go.
const SOURCE = `
import {scenarioSource} from "./scenario-source.ts";
import {itemRow,sampleActivity,sampleBoard,sampleQueue} from "../../tests/examples.ts";
const now=Date.now();
const at=new Date(now).toISOString();
const params=new URLSearchParams(location.search);
const work=itemRow("work","TICKET-12","Keep export fast","running",{stageId:"implement",phase:"in_turn"});
const checks=itemRow("checks","TICKET-13","Verify the import","running",{stageId:"implement"});
checks.status.tasks={variant:"known",items:[],omitted:0};
checks.progress.waitsFor={kind:"checks"};
const done=["again","second","third"].map((id,i)=>{
 const row=itemRow(id,"TICKET-2"+i,"Delivered "+id,"closed",{stageId:"ship",traversalSeq:i?3:5});
 row.status.lastTransitionAt=at;
 row.progress.pullRequest={variant:"known",number:7+i,mergeRevision:"abc"};
 return row;
});
const board={...sampleBoard({asOf:at,approvals:[]}),items:[...(params.has("resting")?[]:[work]),checks,...done],
 operations:["GetTicketChat","AskTicket"],admission:{mode:"manual",maxOpen:3,draining:false,activeItemIds:params.has("resting")?["checks"]:["work","checks"]}};
const queue=sampleQueue({at});
queue.answer.list.tickets.push(...[work,...done].map(({ticket})=>({...queue.answer.list.tickets[0],key:ticket.key,
 title:ticket.title,state:"started",url:"https://linear.app/example/issue/"+ticket.key})));
const total={usd:"1234.50",unpriced:2,atMost:true};
// Each reason why the week's cost isn't whole.
const ended=(itemId,status,movedAt)=>({itemId,ticket:"TICKET-20",startedAt:at,status,movedAt});
const attempts=[ended("again","delivered",at),ended("undated","delivered"),ended("odd","new_state",at)];
const numbers={attempts,asOf:at,older:true,spend:{priceListDate:"2030-01-01",
 tickets:done.map(({ticket,status})=>({ticket:ticket.key,total,tries:["x","y",status.itemId].map(itemId=>({itemId,cost:total}))}))}};
const activity=sampleActivity([["read_file",0,763],["search",770]],{runId:"run-work",turn:null});
const held=(params.get("hold")??"").split(",");
const source=scenarioSource({now,initial:{board,queue,numbers,activity:{"run-work":{...activity,turn:params.has("between")?null:1}},
 projects:{state:"listed",rows:[{projectId:"proj-1",name:"Workbench",state:"ready"}]}},
 intercept:async q=>{
  if(held.includes(q.kind))await new Promise(resolve=>window.addEventListener(q.kind,resolve,{once:true}));
 }});
export const liveSource=()=>source;
`;

async function setup(t: TestContext) {
  const address = await scenarioPage(t, SOURCE);
  const browser = await openBrowser();
  t.after(() => browser.close());
  const context = await browser.newContext({ timezoneId: "America/Los_Angeles", reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const release = (kind: string) => page.evaluate((k) => window.dispatchEvent(new Event(k)), kind);
  return { page, address, release };
}

const boxes = (rows: Locator) =>
  rows.evaluateAll((all) =>
    all.map((each) => {
      const { x, y, width, height } = each.getBoundingClientRect();
      return [x, y, width, height].map(Math.round);
    }),
  );

// Why: the owner reads the board in the order in which a ticket moves.
test("the queue stands before the work in progress on a wide and on a narrow screen", async (t) => {
  const { page, address } = await setup(t);
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 840 });
    await page.goto(`${address}/?width=${width}#board`);
    const lanes = page.locator(".lane");
    await page.locator('.lane[aria-label="Queue"] .entryRow').nth(1).waitFor({ state: "attached" });
    const order = ["Needs you", "Queue", "In progress", "Delivered"];
    assert.deepEqual(await lanes.evaluateAll((all) => all.map((lane) => lane.getAttribute("aria-label"))), order);
    if (width === 400) assert.deepEqual(await page.getByLabel("Lane").locator("option").allTextContents(), order);
    else {
      const [, queue, progress] = await boxes(lanes);
      assert.ok(queue?.[0] !== undefined && progress?.[0] !== undefined && queue[0] < progress[0]);
    }
    await page.getByRole("button", { name: "List", exact: true }).click();
    const keys = await page.locator(".ticketrow .key").allTextContents();
    assert.deepEqual(keys.slice(0, 4), ["EX-31", "EX-33", "TICKET-13", "TICKET-12"]);
  }
});

// Why: a sign that differs from the ticket's page makes the owner open each ticket to check.
test("cards, totals and the Agents page say the same as the ticket", async (t) => {
  const { page, address } = await setup(t);
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.goto(`${address}/#board`);
  const again = page.locator('[id="item:again"]');
  await again.locator(".meta").filter({ hasText: "#7" }).waitFor();
  assert.doesNotMatch((await again.textContent()) ?? "", /Returned/);
  // The part that a resting ticket is in shows on its bar before the ticket is opened.
  const track = (part: string) =>
    page
      .locator(`[id="item:checks"] .progress ${part}`)
      .first()
      .evaluate((node) => getComputedStyle(node).backgroundColor);
  assert.notEqual(await track(".now"), await track(".expected"));

  await page.goto(`${address}/?resting#overview?all=1`);
  const totals = page.locator(".projectTotals a").filter({ hasText: "Workbench" });
  await totals.getByText("1 in progress").waitFor();
  await totals.getByText("0 agents at work").waitFor();
  // The costs of other projects aren't read here, which holds for all of these rows.
  assert.equal(await page.locator(".ticketrow").count(), 3);
  assert.equal(await page.getByText(/costs? (is|are) /i).count(), 1);

  await page.goto(`${address}/?running#agents`);
  const time = page.locator(".section time");
  const shown = await time.innerText();
  const local = new Date((await time.getAttribute("datetime")) ?? "").toLocaleTimeString("en-GB", {
    timeZone: "America/Los_Angeles",
  });
  assert.equal(shown, local);
  await page.locator(".worker").getByText("Read a file, 12m 43s").waitFor();
  await page.locator(".worker .worktitle").click();
  await page.locator(".live li").filter({ hasText: "Read a file, 12m 43s" }).waitFor();
});

// Why: a row or tab that moves while the owner reaches for it opens the wrong thing.
test("rows and tabs keep their place when costs, tracker links and the agent's activity arrive", async (t) => {
  const { page, address, release } = await setup(t);
  for (const width of [1280, 400, 320]) {
    await page.setViewportSize({ width, height: 840 });
    await page.goto(`${address}/?hold=numbers,queue,projects&width=${width}#overview`);
    const parts = page.locator("main .section, main .card, main .week, main .ticketrow, main .ticketrow a.attempt");
    await page.locator(".ticketrow").nth(2).waitFor();
    // The name of the project isn't known yet, and its ID says nothing to the owner.
    assert.doesNotMatch(await page.locator("body").innerText(), /proj-1/);
    await page.locator(".ticketrow .cost .skeleton").nth(2).waitFor();
    const before = await boxes(parts);
    await release("numbers");
    await release("queue");
    await page.getByText("Est. cost about $1,234.50 for 3 tries · 2 runs without a price").nth(2).waitFor();
    await page.locator(".ticketrow a.link").nth(2).waitFor();
    await page.locator(".week").getByText("Estimated cost about $1,234.50").waitFor();
    assert.deepEqual(await boxes(parts), before);
    for (const reason of [/prices are missing/, /Older starts/, /end times are missing/, /states are unknown/])
      assert.equal(await page.getByText(reason).count(), 1);
    assert.equal(await page.getByText(/higher rate may have been counted/).count(), 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await release("projects");
    await page.locator("header").getByText("Workbench").first().waitFor();

    for (const turn of ["", "&between"]) {
      await page.goto(`${address}/?hold=activity${turn}&width=${width}#ticket/work/0`);
      const tabs = page.getByRole("tab", { disabled: false });
      await page.getByRole("tab", { name: "Chat" }).waitFor();
      const places = await boxes(tabs);
      assert.equal(places.length, 4);
      await release("activity");
      await page.getByRole("tab", { name: "Live" }).click();
      await page
        .getByRole("tabpanel")
        .getByText(turn ? "The agent isn't in a turn." : /Writer · turn 1/)
        .waitFor();
      assert.deepEqual(await boxes(tabs), places);
    }
  }
});
