import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { openBrowser } from "./browser.ts";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import {scenarioSource} from "./scenario-source.ts";
import {itemRow, sampleBoard, sampleActivity, noTurn} from "../../tests/examples.ts";
const now=Date.now();
const at=new Date(now).toISOString();
const mode=new URLSearchParams(location.search).get("case");
let board=sampleBoard({asOf:mode==="old"?new Date(now-90000).toISOString():at,approvals:[]});
board.items=[];
board.checkpoints=[];
const titles=["Keep export fast","Verify the retry limit","Restore the last selection","Move notifications into settings",
"Remember the active project","Review the release notes","Sort open tasks by age","Show progress during imports",
"Retry interrupted downloads","Make keyboard focus visible"];
const activity={};
function add(id,title,phase,wait){
  const row=itemRow(id,"TICKET-"+(12+board.items.length),title,"running",{stageId:id==="work1"?"review":"implement",phase});
  if(phase) row.status.tasks.items[0].state="running";
  else row.status.tasks={variant:"known",items:[],omitted:0};
  if(wait) row.progress.waitsFor={kind:wait};
  board.items.push(row);
}
const count=mode==="none"?0:mode==="one"?1:mode==="ten"?10:4;
for(let i=0;i<count;i++){
  const id="work"+i, runId="run-"+id;
  add(id,titles[i],i===3?"provisioning":"in_turn");
  const stale=i===1 || (mode==="ten" && i===9);
  const startedAt=stale?new Date(now-600000).toISOString():undefined;
  if(i!==2)activity[runId]=i===3?{...noTurn("provisioning"),runId}:sampleActivity(
    stale?[["read_file",1,i===9?5:20]]:[["search",46,49],["edit_file",58]],
    {runId,...(startedAt&&{startedAt,asOf:at}),role:stale?"reviewer":"writer",turn:i+2,freshness:stale?"stale":"running",
    said:{state:"shown",messages:[{sequence:1,at:startedAt??at,lines:["Private output"]}]}});
  if(i<2) board.checkpoints.push({runId,now:stale?"Checking the backoff between attempts":"Reading <b>export</b> tests"});
}
if(count===4){
  add("checks","Verify the new import format",undefined,"checks");
  add("host","Publish updated documentation",undefined,"code_host");
  add("slot","Move search to the sidebar",undefined,"run_slot");
  add("stopped","Save the current filters","stopped","resume");
  add("question","Choose the default timezone","awaiting_input");
  add("held","Prepare the next release");
  board.items.at(-1).status.status="ready";
}
board.admission={mode:"auto",maxOpen:12,draining:false,activeItemIds:board.items.map(row=>row.status.itemId)};
window.presses=[];
window.calls=[];
let active=0;
window.peak=0;
const source=scenarioSource({now,initial:{board,activity,projects:{state:"listed",rows:[{projectId:"proj-1",name:"Workbench",state:"ready"},{projectId:"proj-2",name:"Portal",state:"ready"}]}},
  intercept:async(q,signal)=>{
    if(q.kind==="projects" && mode==="projects-old")return {ok:false,problem:"no_answer"};
    if(q.kind!=="activity")return;
    window.calls.push(q.runId);
    window.peak=Math.max(window.peak,++active);
    await new Promise(resolve=>{
      const timer=setTimeout(resolve,35);
      signal.addEventListener("abort",()=>{clearTimeout(timer);resolve()},{once:true});
    });
    active--;
  },
  act:async p=>{window.presses.push(p);return {state:mode==="changing"?"accepted":"done"}}
});
window.update=kind=>{
  board=structuredClone(board);
  if(kind==="silent")activity["run-work2"]=sampleActivity([["search",1,5]],{runId:"run-work2",startedAt:new Date(now-600000).toISOString(),asOf:at,freshness:"stale"});
  if(kind==="revision")board.items[0].status.revision="2";
  if(kind==="held")board.items.find(row=>row.status.itemId==="stopped").status.tasks.items[0].run.phase="stopping";
  if(kind==="working"){
    board.items[3].status.tasks.items[0].run.phase="in_turn";
    delete activity["run-work3"];
  }
  source.update({board,activity});
};
export const liveSource=()=>source;
`;

interface Scenario {
  presses: { action: Record<string, string> }[];
  calls: string[];
  peak: number;
  update(kind: string): void;
}

async function setup(t: TestContext) {
  const address = await scenarioPage(t, SOURCE);
  const browser = await openBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const presses = () => page.evaluate(() => (window as unknown as Scenario).presses.map((p) => p.action));
  const dialog = page.getByRole("dialog");
  const closed = () => page.locator("dialog").waitFor({ state: "detached" });
  const update = (kind: string) => page.evaluate((k) => (window as unknown as Scenario).update(k), kind);
  t.after(() => assert.deepEqual(errors, []));
  return { address, page, presses, dialog, closed, update };
}

// Why: rows must open the right tab, leave private text there and use the ticket's exact presses.
test("Agents opens Live, quotes the checkpoint and confirms the displayed revision", async (t) => {
  const { address, page, presses, dialog, closed } = await setup(t);
  await page.goto(`${address}/#overview`);
  await page.getByRole("link", { name: "4 agents" }).waitFor();
  await page
    .locator(".card")
    .filter({ hasText: "Move notifications" })
    .locator(".meta")
    .filter({ hasText: "Preparing" })
    .waitFor();
  assert.equal(
    await page.evaluate(() => performance.getEntriesByType("resource").some((r) => r.name.includes("/Agents-"))),
    false,
  );
  await page.getByRole("link", { name: "Agents", exact: true }).click();
  await page.getByText(/Activity unavailable/).waitFor();
  await page.getByText(/Changes a file/).waitFor();
  await page.getByText("Signal overdue · 9m 40s since signal").waitFor();
  const silent = page.locator(".section .pill").getByTitle("Not everything could be read, so there may be more.");
  assert.equal(await silent.innerText(), "unknown");
  const workers = page.locator(".worker");
  assert.match(await workers.first().innerText(), /Verify the retry limit/);
  assert.match(await workers.nth(1).innerText(), /Signal 2s ago/);
  assert.doesNotMatch(await workers.nth(2).innerText(), /Silent/);
  assert.equal(
    await page.locator("aside").getByRole("link", { name: "Portal" }).getAttribute("href"),
    "/?project=proj-2#board",
  );
  assert.equal(
    await page.locator(".choices a").filter({ hasText: "Portal" }).getAttribute("href"),
    "/?project=proj-2#agents",
  );
  assert.equal(new URL(page.url()).hash, "#agents");
  const main = page.getByRole("main");
  const body = await main.innerText();
  for (const word of [
    "Writer",
    "Turn 2",
    "Changes a file",
    "Preparing",
    "Waiting for checks",
    "Waiting for code host",
    "Waiting for a slot",
    "Stopped",
    "Needs you",
    "Held work",
    "10 open · 12 places",
    "New starts open",
    "“Reading <b>export</b> tests”",
  ])
    assert.ok(body.includes(word), word);
  assert.doesNotMatch(body, /Private output|Stop agent/);
  const writer = main.getByRole("link", { name: /Keep export fast/ });
  await writer.click();
  await dialog.getByRole("tab", { name: "Live", selected: true }).waitFor();
  assert.equal(new URL(page.url()).hash, "#agents?peek=work0&tab=1");
  await page.keyboard.press("Escape");
  await closed();
  await page.locator("a[href='#agents?peek=work0&tab=1']:focus").waitFor();
  await page.setViewportSize({ width: 400, height: 820 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 400);
  await main.getByRole("link", { name: /Verify the new import format/ }).click();
  await dialog.getByRole("tab", { name: "Activity", selected: true }).waitFor();
  await page.keyboard.press("Escape");
  await closed();
  const stopped = page.locator(".wait").filter({ hasText: "Stopped" });
  const cancel = stopped.getByRole("button", { name: "Cancel run" });
  await cancel.click();
  await dialog.getByText(/Unmerged work/).waitFor();
  await page.keyboard.press("Escape");
  await closed();
  assert.deepEqual(await presses(), []);
  await stopped.getByRole("button", { name: "Resume" }).click();
  assert.deepEqual(await presses(), []);
  await dialog.getByRole("button", { name: "Resume" }).click();
  await closed();
  await main.getByText(/goes on as soon/).waitFor();
  await cancel.click();
  await dialog.getByRole("button", { name: "Cancel run" }).click();
  await closed();
  await main.getByText(/Cancelled\. The factory/).waitFor();
  assert.deepEqual(await presses(), [
    { kind: "resume", itemId: "stopped", revision: "1", runId: "run-stopped" },
    { kind: "cancel", itemId: "stopped", revision: "1" },
  ]);
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.getByRole("link", { name: "Overview" }).click();
  await page.getByRole("link", { name: "Agents", exact: true }).click();
  await writer.waitFor();
  assert.equal(await main.locator(".outcome").count(), 0);
});

// Why: the row can move, change or disappear while the owner is deciding.
test("Agents keeps the question modal and checks the original row and revision", async (t) => {
  const { address, page, presses, closed, update } = await setup(t);
  await page.goto(`${address}/?case=changing#agents`);
  const workers = page.locator(".worker");
  await workers.first().getByText("Signal overdue · 9m 40s since signal").waitFor();
  const writer = workers.filter({ hasText: "Keep export fast" });
  const cancel = writer.getByRole("button", { name: "Cancel run" });
  const modal = page.locator("dialog:modal");
  const changed = async () => {
    await modal.getByText(/Work changed or is out of date/).waitFor();
    assert.equal(await modal.getByRole("button", { name: /Resume|Cancel run/ }).count(), 0);
    await page.keyboard.press("Escape");
    await closed();
  };
  await cancel.click();
  await modal.getByText(/Unmerged work/).waitFor();
  await update("silent");
  await workers.first().getByText("Signal overdue · 9m 55s since signal").waitFor();
  await modal.getByRole("button", { name: "Cancel run" }).waitFor();
  await update("revision");
  await changed();
  await writer.locator("button.red:focus").waitFor();

  await page.setViewportSize({ width: 400, height: 820 });
  const resume = page
    .locator(".wait")
    .filter({ hasText: "Save the current filters" })
    .getByRole("button", { name: "Resume" });
  await resume.click();
  await modal.getByRole("button", { name: "Resume" }).waitFor();
  await update("held");
  await changed();
  await page.locator("header h1:focus").waitFor();
  assert.deepEqual(await presses(), []);
  await resume.click();
  await modal.getByRole("button", { name: "Resume" }).click();
  await closed();
  await page.getByText(/has not carried it out yet/).waitFor();
  assert.deepEqual(await presses(), [{ kind: "resume", itemId: "stopped", revision: "1", runId: "run-stopped" }]);
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.getByRole("link", { name: "Overview" }).click();
  await page.getByRole("link", { name: "Agents", exact: true }).click();
  await page.getByText(/has not carried it out yet/).waitFor();
  assert.ok(await resume.isDisabled());
});

// Why: the last activity can describe preparation long after the board shows work.
test("Agents uses the newer board phase when activity cannot be renewed", async (t) => {
  const { address, page, update } = await setup(t);
  await page.goto(`${address}/#agents`);
  const worker = page.locator(".worker").filter({ hasText: "Move notifications" });
  await worker.getByText(/workspace is being prepared/).waitFor();
  await update("working");
  await worker
    .locator(".snippet.old")
    .getByText(/^As of /)
    .waitFor();
  await worker.getByText(/workspace is being prepared/).waitFor();
  assert.match(await worker.locator(".timing").innerText(), /In turn/);
});

// Why: the tenth agent needs a turn too. Hidden and old views must not keep reading.
test("Agents bounds activity reads and stops when hidden, stale or left", async (t) => {
  const { address, page } = await setup(t);
  const calls = () => page.evaluate(() => (window as unknown as Scenario).calls);
  const quiet = async () => {
    const before = await calls();
    await page.waitForTimeout(1200);
    assert.deepEqual(await calls(), before);
  };
  await page.goto(`${address}/?case=ten#agents`);
  await page.waitForFunction(() => new Set((window as unknown as Scenario).calls).size === 10);
  await page.getByText("Signal overdue · 9m 55s since signal").waitFor();
  await page.getByText("Signal overdue · 9m 40s since signal").waitFor();
  assert.match(await page.locator(".worker").first().innerText(), /Make keyboard focus visible/);
  assert.ok(await page.evaluate(() => (window as unknown as Scenario).peak <= 6));
  const hide = (value: boolean) =>
    page.evaluate((hidden) => {
      Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
      document.dispatchEvent(new Event("visibilitychange"));
    }, value);
  await hide(true);
  await quiet();
  const before = (await calls()).length;
  await hide(false);
  await page.waitForFunction((n) => (window as unknown as Scenario).calls.length > n, before);
  await page.getByRole("link", { name: "Overview" }).click();
  await page.getByRole("heading", { name: "Overview" }).waitFor();
  await quiet();
  await page.goto(`${address}/?case=old#agents`);
  await page
    .locator("header")
    .getByText(/^As of \d\d:\d\d$/)
    .waitFor();
  await page.getByRole("button", { name: "Resume" }).waitFor();
  assert.ok(await page.getByRole("button", { name: "Resume" }).isDisabled());
  assert.equal(await page.getByRole("button", { name: "Cancel run", disabled: false }).count(), 0);
  assert.equal(
    await page
      .getByRole("main")
      .getByText(/unknown/i)
      .count(),
    0,
  );
  assert.equal(await page.locator(".silent").count(), 0);
  assert.deepEqual(await calls(), []);
  await page.clock.install();
  await page.goto(`${address}/?case=projects-old#agents`);
  await page.getByText("10 open · 12 places").waitFor();
  assert.equal(await page.getByText(/New starts unknown|list unavailable/).count(), 0);
  await page.clock.fastForward(180_000);
  await page.getByText("Project list unavailable").waitFor();
  await page.getByText("New starts unknown").waitFor();
});
