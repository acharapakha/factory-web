import assert from "node:assert/strict";
import { test } from "node:test";
import { hashOf } from "../src/page/routes.ts";
import { openBrowser } from "./browser.ts";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import {scenarioSource} from "./scenario-source.ts";
import {itemRow,openApproval,sampleBoard,sampleQueue} from "../../tests/examples.ts";
const now=Date.now();
const at=new Date(now).toISOString();
const rows=["Home","Portal","Archive","Shop"].map(name=>({projectId:name.toLowerCase(),name,state:"ready"}));
function board(projectId){
 const work=itemRow("same","TICKET-12","Fix "+projectId,"running",{phase:"in_turn",stageId:"implement"});
 const done=itemRow("done","TICKET-13","Shipped "+projectId,"closed");
 done.status.lastTransitionAt=at;
 const ending=itemRow("ending","TICKET-14","Ends "+projectId,"running",{phase:"stopping",stageId:"implement"});
 ending.status.tasks.items[0].state="running";
 const portal=projectId==="portal"&&{steps:[{stepId:"step-1",goal:"Add the key",createdAt:at,waitingCount:1}],
  operations:["ListHumanSteps","GetHumanStepDetails","HumanReport"]};
 return {...sampleBoard({asOf:new Date(Date.now()-(projectId==="archive"?90000:0)).toISOString(),
 approvals:[openApproval({itemId:"same",createdAt:at,title:"Publish"})]}),
 projectId,items:[work,done,...(portal?[ending,itemRow("outside","TICKET-20","With the owner","taken_over")]:[])],...portal,admission:{mode:"manual",activeItemIds:["same"],maxOpen:2,draining:false}};
}
function queue(projectId){
 const q=sampleQueue({at});
 return {...q,projectId,answer:{...q.answer,list:{...q.answer.list,tickets:q.answer.list.tickets.map(t=>({...t,title:t.title+" ("+projectId+")"}))}}};
}
// Another project opens inside the page, so each question names the one of the address when it is asked.
const current=()=>new URLSearchParams(location.search).get("project")??"home";
const source=scenarioSource({now,initial:{board:board(current()),queue:queue(current()),projects:{state:"listed",rows}},
 intercept:async q=>{
  if(q.kind==="projects")return {ok:true,value:{state:"listed",rows},at:new Date().toISOString()};
  if(q.kind==="queue"){
   if(q.projectId==="shop")return {ok:false,problem:"no_answer"};
   return {ok:true,value:queue(q.projectId??current()),at};
  }
  if(q.kind!=="board")return;
  if(q.projectId==="shop")return {ok:false,problem:"no_answer"};
  return {ok:true,value:board(q.projectId??current()),at};
 }});
window.source=source;
export const liveSource=()=>source;
`;

// Why: the same item and run IDs can be in every project. Only a link into the right project may open them.
test("All projects keeps its scope, labels gaps and opens the owning ticket on desktop and phone", async (t) => {
  const hashes = (["overview", "inbox", "agents"] as const).map((page) =>
    hashOf({ kind: "page", page, choices: { all: "1" } }),
  );
  assert.deepEqual(hashes, ["#overview?all=1", "#inbox?all=1", "#agents?all=1"]);
  const address = await scenarioPage(t, SOURCE);
  const browser = await openBrowser();
  t.after(() => browser.close());
  for (const width of [1280, 400]) {
    const page = await browser.newPage({ viewport: { width, height: 840 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const main = page.getByRole("main");
    const fit = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.clock.install();
    await page.goto(address);
    await page.getByRole("button", { name: "Project · Home" }).click();
    await page.getByRole("link", { name: "All projects", exact: true }).click();
    await page.waitForURL(`${address}/${hashes[0]}`);
    await main
      .locator("a")
      .filter({ hasText: "Archive" })
      .filter({ hasText: /As of \d\d:\d\d/ })
      .waitFor();
    const totals = main.locator(".projectTotals");
    // Why: a project that didn't answer yet may do so soon, and nothing is said of it until then.
    await totals.locator("a").filter({ hasText: "Shop" }).locator(".skeleton").waitFor();
    assert.equal(await totals.getByText(/unknown|unavailable/i).count(), 0);
    await page.clock.fastForward(180_000);
    await main.locator("a").filter({ hasText: "Shop" }).filter({ hasText: "Unavailable" }).waitFor();
    await main.getByRole("heading", { name: "Next up", exact: true }).waitFor();
    await main.getByText(/Let a person leave a project \(portal\)/).waitFor();
    await main.getByRole("heading", { name: "Waits for another ticket", exact: true }).waitFor();
    await main.getByRole("heading", { name: "Taken over", exact: true }).waitFor();
    await main.getByText("The tracker’s state is unknown for taken-over tickets.").waitFor();
    const taken = main.locator("a").filter({ has: page.getByText("With the owner", { exact: true }) });
    await taken.getByText("Taken over", { exact: true }).waitFor();
    await taken.getByText("The work goes on outside the factory.", { exact: true }).waitFor();
    assert.match((await taken.getAttribute("href")) ?? "", /^\/\?project=portal#/);
    await main.getByText("Shipped portal").waitFor();
    assert.deepEqual(await totals.locator("div b").allTextContents(), ["unknown", "unknown", "unknown", "3"]);
    // Why: the reason belongs to the link's description, leaving its name readable.
    const agents = main.getByRole("link", { name: "Agent count unknown", exact: true });
    const reason = "Not everything could be read, so there may be more.";
    assert.equal(await agents.getAttribute("aria-description"), reason);
    assert.equal(await agents.getByTitle(reason).innerText(), "unknown");
    assert.equal(await totals.getByTitle(reason).count(), 3);
    assert.deepEqual(await totals.locator("a").filter({ hasText: "Portal" }).locator("b").allTextContents(), [
      "1",
      "1",
      "2",
      "1",
    ]);
    const delivered = main.locator(".section").filter({ hasText: "Done" });
    assert.equal(await delivered.locator(".count").innerText(), "3");
    // Why: the board reads no costs of other projects, and must say so.
    await main.getByText("Costs are unknown here. Open a project to see them.", { exact: true }).waitFor();
    const decisions = main.locator(".section").filter({ hasText: "Needs you" }).locator(".count");
    assert.equal(await decisions.innerText(), "unknown");
    assert.equal(await decisions.getAttribute("title"), reason);
    assert.equal(await main.locator(".need").count(), 4);
    // A manual step is reported in its own project.
    const step = main.locator(".need").filter({ hasText: "Add the key" });
    assert.equal(await step.getAttribute("href"), "/?project=portal#inbox");
    // An old answer counts, and its time stands beside its project.
    assert.ok(await main.getByText("Fix archive").count());
    await fit();
    await main.getByRole("link", { name: /View inbox/ }).click();
    await page.waitForURL(`${address}/${hashes[1]}`);
    const row = main.locator(".need").filter({ hasText: "Fix portal" });
    assert.equal(await row.getAttribute("href"), "/?project=portal#inbox?peek=same&tab=2");
    await fit();
    await page.locator("header h1:focus").waitFor();
    const reached: (string | null)[] = [];
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("j");
      reached.push(await page.evaluate(() => document.activeElement?.getAttribute("href") ?? null));
    }
    assert.ok(reached.includes("/?project=portal#inbox"), "J reaches a manual step");
    await row.click();
    await page.waitForURL(`${address}/?project=portal#inbox?peek=same&tab=2`);
    await page.getByRole("dialog").getByText("Fix portal", { exact: true }).first().waitFor();
    await page.goto(`${address}/${hashes[2]}`);
    const running = main.locator('a[href="/?project=portal#agents?peek=same&tab=1"]');
    await running.getByText("Fix portal", { exact: true }).waitFor();
    assert.equal(await main.locator("button").count(), 0);
    await main.getByRole("heading", { name: "Stopping" }).waitFor();
    await main.getByText("Ends portal", { exact: true }).waitFor();
    assert.equal(await running.count(), 1);
    assert.ok(
      await page.evaluate(() =>
        (window as unknown as { source: { reads: { kind: string }[] } }).source.reads.every((q) =>
          ["board", "projects"].includes(q.kind),
        ),
      ),
    );
    await fit();
    await page.evaluate(() => (window as unknown as { source: { signOut(): void } }).source.signOut());
    await page.getByRole("heading", { name: "Sign in" }).waitFor();
    assert.doesNotMatch(await page.locator("body").innerText(), /Fix portal|Shipped portal|Archive/);
    assert.deepEqual(errors, []);
    await page.close();
  }
});
