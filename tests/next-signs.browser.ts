import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { AxeBuilder } from "@axe-core/playwright";
import type { Locator } from "playwright-core";
import { openBrowser } from "./browser.ts";
import { scenarioPage } from "./scenario-page.ts";

// Costs, the agent's activity, the tracker and the project list wait until the test lets them go.
const SOURCE = `
import {scenarioSource} from "./scenario-source.ts";
import {itemRow,openApproval,sampleActivity,sampleBoard,sampleQueue} from "../../tests/examples.ts";
const now=Date.now();
const at=new Date(now).toISOString();
const ago=m=>new Date(now-m*60000).toISOString();
const params=new URLSearchParams(location.search);
const full=params.has("allGroups");
const minimal=params.has("minimal");
const resumed=params.has("resumed");
const work=itemRow("work","TICKET-12","Keep export fast","running",{stageId:"implement",phase:"in_turn"});
const ask=itemRow("ask","TICKET-15","Approve schema","running",{stageId:"ship",phase:"awaiting_approval"});
const taken=itemRow("taken","TICKET-16","External migration","taken_over");
const checks=itemRow("checks","TICKET-13","Verify the import","running",{stageId:"implement"});
checks.status.tasks={variant:"known",items:[],omitted:0};
checks.progress.waitsFor={kind:"checks"};
const done=["again","second","third"].map((id,i)=>{
 const row=itemRow(id,"TICKET-2"+i,"Delivered "+id,"closed",{stageId:"ship",traversalSeq:i?3:5});
 row.status.lastTransitionAt=at;
 row.progress.pullRequest={variant:"known",number:7+i,mergeRevision:"abc"};
 return row;
});
const activeIds=minimal?["work"]:params.has("resting")?["checks"]:full?["ask","work","checks"]:["work","checks"];
const board={...sampleBoard({asOf:at,approvals:full?[openApproval({itemId:"ask"})]:[],questions:[]}),
 steps:[],
 items:minimal?[work]:[...(full?[ask]:[]),...(params.has("resting")?[]:[work]),checks,...(full?[taken]:[]),...done],
 agentSignals:resumed?[{runId:"run-work",silent:true,lastActiveAt:ago(6)}]:full?[{runId:"run-work",silent:true,lastActiveAt:new Date(now-10000).toISOString(),report:{activity:"writing tests",percent:60,minutes:10,at:ago(12)}}]:undefined,
 operations:["GetTicketChat","AskTicket"],
 admission:{mode:full?"auto":"manual",maxOpen:params.has("spare")?2:full?1:3,draining:false,activeItemIds:activeIds}};
const queue=sampleQueue({at});
if(minimal){
 queue.answer.list.tickets=[queue.answer.list.tickets[0]];
}else if(full){
 queue.answer.list.tickets.splice(1,0,{...queue.answer.list.tickets[0],key:"EX-32",title:"Second queued task",ready:true,dependsOn:[]});
}
if(!minimal)queue.answer.list.tickets.push(...[work,...done].map(({ticket})=>({...queue.answer.list.tickets[0],key:ticket.key,
 title:ticket.title,state:"started",url:"https://linear.app/example/issue/"+ticket.key})));
const total={usd:"1234.50",unpriced:2,atMost:true};
// Each reason why the week's cost isn't whole.
const ended=(itemId,status,movedAt)=>({itemId,ticket:"TICKET-20",startedAt:at,status,movedAt});
const attempts=[ended("again","delivered",at),ended("undated","delivered"),ended("odd","new_state",at)];
const numbers={attempts,asOf:at,older:true,spend:{priceListDate:"2030-01-01",
 tickets:done.map(({ticket,status})=>({ticket:ticket.key,total,tries:["x","y",status.itemId].map(itemId=>({itemId,cost:total}))}))}};
const activity=resumed
 ?sampleActivity([["edit_file",1,5]],{runId:"run-work",startedAt:new Date(now-10000).toISOString(),asOf:new Date(now+1000).toISOString(),freshness:"running"})
 :full
 ?sampleActivity([["edit_file",1,50]],{runId:"run-work",startedAt:ago(1),asOf:at,freshness:"stale"})
 :sampleActivity([["read_file",0,763],["search",770]],{runId:"run-work",turn:null});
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

// Why: the owner sees active work ahead of what comes next and what waits, with the same six groups and counts everywhere.
test("Overview, Board and List show the same six groups, counts, recent signal and full-capacity notice at 1280 and 400 pixels", async (t) => {
  const { page, address } = await setup(t);
  const expectedGroups = ["Needs you", "In progress", "Next up", "Waits for another ticket", "Taken over", "Done"];
  const expectedCounts = ["1", "2", "2", "1", "1", "3"];
  const fullText = "All places are taken. These tickets start by themselves as soon as a place is free.";
  const outsideText = "The work goes on outside the factory.";

  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 840 });

    // 1. Overview
    await page.goto(`${address}/?allGroups&width=${width}#overview`);
    await page.getByText("Second queued task").waitFor();
    assert.deepEqual(await page.locator("main .section h2").allTextContents(), expectedGroups);
    assert.deepEqual(await page.locator("main .section .count").allTextContents(), expectedCounts);
    assert.equal(await page.getByText(fullText, { exact: true }).count(), 1);
    assert.equal(await page.getByText(outsideText, { exact: true }).count(), 1);
    assert.equal(await page.locator(".pill").filter({ hasText: "Silent" }).count(), 0);
    await page.locator(".card").filter({ hasText: "Keep export fast" }).getByText("Working", { exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations, []);

    // 2. Board
    await page.goto(`${address}/?allGroups&width=${width}#board`);
    const lanes = page.locator(".lane");
    await page.locator('.lane[aria-label="Next up"] .entryRow').nth(1).waitFor({ state: "attached" });
    assert.deepEqual(
      await lanes.evaluateAll((all) => all.map((lane) => lane.getAttribute("aria-label"))),
      expectedGroups,
    );
    assert.deepEqual(await lanes.locator("h2 .count").allTextContents(), expectedCounts);
    if (width === 400) {
      // On initial phone load, running and next-up ticket titles are visible without switching lanes.
      assert.equal(await page.getByLabel("Lane").inputValue(), "");
      assert.equal(
        await page.locator('.lane[aria-label="In progress"]').getByText("Keep export fast").isVisible(),
        true,
      );
      assert.equal(
        await page.locator('.lane[aria-label="Next up"]').getByText("Let a person leave a project").isVisible(),
        true,
      );
      assert.deepEqual(await page.getByLabel("Lane").locator("option").allTextContents(), [
        "All groups · 10",
        ...expectedGroups.map((g, i) => `${g} · ${expectedCounts[i]}`),
      ]);
      await page.getByLabel("Lane").selectOption("queue");
    } else {
      const [, progress, nextUp, blocked, takenOver, done] = await boxes(lanes);
      assert.ok(
        progress?.[0] !== undefined &&
          nextUp?.[0] !== undefined &&
          blocked?.[0] !== undefined &&
          takenOver?.[0] !== undefined &&
          done?.[0] !== undefined &&
          progress[0] < nextUp[0] &&
          nextUp[0] < blocked[0] &&
          blocked[0] < takenOver[0] &&
          takenOver[0] < done[0],
      );
    }
    assert.equal(await page.locator('.lane[aria-label="Next up"]').getByText(fullText, { exact: true }).count(), 1);
    assert.ok(await page.getByRole("button", { name: "Start EX-31" }).isEnabled());
    assert.equal(await page.locator(".pill").filter({ hasText: "Silent" }).count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    // 3. List
    await page.getByRole("button", { name: "List", exact: true }).click();
    await page.locator(".listGroup").nth(5).waitFor();
    assert.deepEqual(await page.locator(".listGroup .section h2").allTextContents(), expectedGroups);
    assert.deepEqual(await page.locator(".listGroup .section .count").allTextContents(), expectedCounts);
    assert.equal(await page.getByText(fullText, { exact: true }).count(), 1);
    assert.equal(await page.getByText(outsideText, { exact: true }).count(), 1);
    assert.ok(await page.getByRole("button", { name: "Start EX-31" }).isEnabled());
    const keys = await page.locator(".ticketrow .key").allTextContents();
    assert.deepEqual(keys.slice(0, 7), ["TICKET-15", "TICKET-13", "TICKET-12", "EX-31", "EX-32", "EX-33", "TICKET-16"]);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    // 4. Agents agrees with the same signal
    await page.goto(`${address}/?allGroups&width=${width}#agents`);
    const worker = page.locator(".worker").filter({ hasText: "Keep export fast" });
    await worker.getByText("Signal 10s ago").waitFor();
    await worker.getByText("Working", { exact: true }).waitFor();
    assert.equal(await page.locator(".worker.silent").count(), 0);
    assert.equal(await page.getByText(/Overdue signals/).count(), 0);

    // 5. Empty groups still render all six headings with zero counts across Overview, Board and List
    const emptyCounts = ["0", "1", "1", "0", "0", "0"];
    await page.goto(`${address}/?minimal&width=${width}#overview`);
    await page.getByText("Let a person leave a project").waitFor();
    assert.deepEqual(await page.locator("main .section h2").allTextContents(), expectedGroups);
    assert.deepEqual(await page.locator("main .section .count").allTextContents(), emptyCounts);
    await page.goto(`${address}/?minimal&width=${width}#board`);
    await page.locator('.lane[aria-label="Next up"]').getByText("Let a person leave a project").waitFor();
    assert.deepEqual(await lanes.locator("h2 .count").allTextContents(), emptyCounts);
    await page.getByRole("button", { name: "List", exact: true }).click();
    await page.locator(".listGroup").nth(5).waitFor();
    assert.deepEqual(await page.locator(".listGroup .section h2").allTextContents(), expectedGroups);
    assert.deepEqual(await page.locator(".listGroup .section .count").allTextContents(), emptyCounts);
  }

  await page.setViewportSize({ width: 1280, height: 840 });
  // 6. Spare capacity (1 working agent + 1 check wait < 2 places) does not claim all places are taken
  await page.goto(`${address}/?allGroups&spare#overview`);
  await page.getByText("Second queued task").waitFor();
  assert.equal(await page.getByText(fullText, { exact: true }).count(), 0);

  // 7. A newer live signal clears Silent on Ticket's Live tab and carries across Overview, Board and List before a board poll
  await page.goto(`${address}/?resumed&hold=activity#ticket/work/1`);
  await page.locator(".ticket .pill").getByText("Silent", { exact: true }).waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event("activity")));
  await page.locator(".ticket .pill").getByText("Working", { exact: true }).waitFor();

  await page.goto(`${address}/?resumed#overview`);
  await page.locator(".card").filter({ hasText: "Keep export fast" }).getByText("Silent", { exact: true }).waitFor();
  await page.getByRole("link", { name: "Agents", exact: true }).click();
  await page.locator(".worker").filter({ hasText: "Keep export fast" }).getByText("Working", { exact: true }).waitFor();
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await page.locator(".card").filter({ hasText: "Keep export fast" }).getByText("Working", { exact: true }).waitFor();
  await page.getByRole("link", { name: "Board", exact: true }).click();
  await page.locator(".card").filter({ hasText: "Keep export fast" }).getByText("Working", { exact: true }).waitFor();
  await page.getByRole("button", { name: "List", exact: true }).click();
  await page
    .locator(".ticketrow")
    .filter({ hasText: "Keep export fast" })
    .getByText("Working", { exact: true })
    .waitFor();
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
  await page.getByRole("heading", { name: "Next up", exact: true }).waitFor();
  await page.getByRole("heading", { name: "Done", exact: true }).waitFor();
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
    await page.goto(`${address}/?hold=numbers,projects&width=${width}#overview`);
    const parts = page.locator("main .section, main .card, main .week, main .ticketrow, main .ticketrow a.attempt");
    await page.locator(".ticketrow").nth(4).waitFor();
    // The name of the project isn't known yet, and its ID says nothing to the owner.
    assert.doesNotMatch(await page.locator("body").innerText(), /proj-1/);
    await page.locator(".ticketrow .cost .skeleton").nth(2).waitFor();
    const before = await boxes(parts);
    await release("numbers");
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
