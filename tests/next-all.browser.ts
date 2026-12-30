import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { hashOf } from "../src/page/routes.ts";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import {scenarioSource} from "./scenario-source.ts";
import {itemRow,openApproval,sampleBoard} from "../../tests/examples.ts";
const now=Date.now();
const at=new Date(now).toISOString();
const rows=["Home","Portal","Archive","Shop"].map(name=>({projectId:name.toLowerCase(),name,state:"ready"}));
function board(projectId){
 const work=itemRow("same","TICKET-12","Fix "+projectId,"running",{phase:"in_turn",stageId:"implement"});
 const done=itemRow("done","TICKET-12","Shipped "+projectId,"closed");
 done.status.lastTransitionAt=at;
 const ending=itemRow("ending","TICKET-12","Ends "+projectId,"running",{phase:"stopping",stageId:"implement"});
 ending.status.tasks.items[0].state="running";
 const portal=projectId==="portal"&&{steps:[{stepId:"step-1",goal:"Add the key",createdAt:at,waitingCount:1}],
  operations:["ListHumanSteps","GetHumanStepDetails","HumanReport"]};
 return {...sampleBoard({asOf:projectId==="archive"?new Date(now-90000).toISOString():at,
 approvals:[openApproval({itemId:"same",createdAt:at,title:"Publish"})]}),
 projectId,items:[work,done,...(portal?[ending,itemRow("outside","TICKET-20","With the owner","taken_over")]:[])],...portal,admission:{mode:"manual",activeItemIds:["same"],maxOpen:2,draining:false}};
}
const current=new URLSearchParams(location.search).get("project")??"home";
const source=scenarioSource({now,initial:{board:board(current),projects:{state:"listed",rows}},
 intercept:async q=>{
  if(q.kind!=="board"||!q.projectId)return;
  if(q.projectId==="shop")return {ok:false,problem:"no_answer"};
  return {ok:true,value:board(q.projectId),at};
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
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  for (const width of [1280, 400]) {
    const page = await browser.newPage({ viewport: { width, height: 840 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const main = page.getByRole("main");
    const fit = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.goto(address);
    await page.getByRole("button", { name: "Project · Home" }).click();
    await page.getByRole("link", { name: "All projects", exact: true }).click();
    await page.waitForURL(`${address}/${hashes[0]}`);
    await main.locator("a").filter({ hasText: "Archive" }).filter({ hasText: "Out of date" }).waitFor();
    await main.locator("a").filter({ hasText: "Shop" }).filter({ hasText: "Unavailable" }).waitFor();
    await main.getByRole("heading", { name: "Taken over", exact: true }).waitFor();
    await main.getByText("The tracker’s state is unknown for taken-over tickets.").waitFor();
    const taken = main.locator("a").filter({ has: page.getByText("With the owner", { exact: true }) });
    await taken.getByText("Taken over", { exact: true }).waitFor();
    assert.match((await taken.getAttribute("href")) ?? "", /^\/\?project=portal#/);
    await main.getByText("Shipped portal").waitFor();
    const totals = main.locator(".projectTotals");
    assert.deepEqual(await totals.locator("div b").allTextContents(), ["unknown", "unknown", "2"]);
    // Why: the reason belongs to the link's description, leaving its name readable.
    const agents = main.getByRole("link", { name: "Agent count unknown", exact: true });
    const reason = "Not everything could be read, so there may be more.";
    assert.equal(await agents.getAttribute("aria-description"), reason);
    assert.equal(await agents.getByTitle(reason).innerText(), "unknown");
    assert.equal(await totals.getByTitle(reason).count(), 2);
    assert.deepEqual(await totals.locator("a").filter({ hasText: "Portal" }).locator("b").allTextContents(), [
      "1",
      "2",
      "1",
    ]);
    const delivered = main.locator(".section").filter({ hasText: "Delivered today" });
    assert.equal(await delivered.locator(".count").innerText(), "2");
    // Why: the board reads no costs of other projects, and each ticket must say so itself.
    for (const name of ["home", "portal"])
      await main
        .locator("a.ticketrow")
        .filter({ hasText: `Shipped ${name}` })
        .getByText("Cost unknown here · Open the project to see it")
        .waitFor();
    const decisions = main.locator(".section").filter({ hasText: "Needs you" }).locator(".count");
    assert.equal(await decisions.innerText(), "unknown");
    assert.equal(await decisions.getAttribute("title"), reason);
    assert.equal(await main.locator(".need").count(), 3);
    // A manual step is reported in its own project.
    const step = main.locator(".need").filter({ hasText: "Add the key" });
    assert.equal(await step.getAttribute("href"), "/?project=portal#inbox");
    assert.equal(await main.getByText("Fix archive").count(), 0);
    await fit();
    await main.getByRole("link", { name: /View inbox/ }).click();
    await page.waitForURL(`${address}/${hashes[1]}`);
    const row = main.locator(".need").filter({ hasText: "Fix portal" });
    assert.equal(await row.getAttribute("href"), "/?project=portal#inbox?peek=same&tab=2");
    await fit();
    await page.locator("header h1:focus").waitFor();
    const reached: (string | null)[] = [];
    for (let i = 0; i < 3; i++) {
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
