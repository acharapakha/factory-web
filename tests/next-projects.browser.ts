import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Page } from "playwright-core";
import { openBrowser } from "./browser.ts";
import { scenarioPage } from "./scenario-page.ts";

// Every answer takes `slow` ms and names the project that the address named when it was asked. While `hold` is
// set, answers of that project, or with `all` every answer, wait until `release()`.
const SOURCE = `
import {scenarioSource} from "./scenario-source.ts";
import {DIGEST_A,itemRow,openApproval,sampleActivity,sampleApprovalDetail,sampleBoard,sampleQueue} from "../../tests/examples.ts";
const rows=["Alpha","Beta"].map(name=>{
 const id=name.toLowerCase();
 return {projectId:id,name,state:"ready",revision:"rev-"+id,repository:"acme/"+id,linearTeam:name,
  settings:{allowedTeamIds:{current:{value:[id]}},workType:{current:{value:"flow-"+id}}}};
});
const titles={alpha:"Alpha work",beta:"Beta work"};
const tools={alpha:"Tools for alpha",beta:"Tools for beta"};
window.slow=0;
let held=[];
window.release=kind=>{
 const stay=[],go=[];
 for(const entry of held)(kind&&entry.kind!==kind?stay:go).push(entry);
 held=stay;
 for(const entry of go)entry.done();
};
window.held=()=>held.length;
const wait=ms=>new Promise(done=>setTimeout(done,ms));
function board(projectId){
 const now=new Date().toISOString();
 const work=itemRow("item-"+projectId,"TICKET-12",titles[projectId],"running",{phase:"in_turn",stageId:"implement"});
 const done=itemRow("done-"+projectId,"TICKET-13",projectId+" shipped","closed");
 done.status.lastTransitionAt=now;
 const study=itemRow("study-"+projectId,"TICKET-14",projectId+" study","running",{phase:"completed",stageId:"brief"});
 study.status.workTypeId="research";
 study.ticket.labels={sensitive:true,untrusted:false,sSources:["s"],uSources:[]};
 const approvals=window.mode==="approval"?[openApproval({approvalId:"appr-"+projectId,itemId:"item-"+projectId,scopeDigest:DIGEST_A,createdAt:now})]:[];
 return {...sampleBoard({asOf:now,approvals}),
  operations:["AskTicket","GetTicketChat","GetResearchResult","SubmitDirection","ListHumanSteps","GetHumanStepDetails","HumanReport","ChangeProject","SetAdmission","StopWork"],
  projectId,
  admission:{mode:"manual",activeItemIds:[],maxOpen:3,draining:false},
  steps:[{stepId:"step-"+projectId,goal:projectId+" step goal",createdAt:now,waitingCount:1}],
  items:[work,done,...(window.mode==="brief"?[study]:[])]};
}
function queue(projectId,at){
 const base=sampleQueue({at});
 return {...base,projectId,answer:{...base.answer,at,list:{...base.answer.list,
  tickets:base.answer.list.tickets.map((t,i)=>i===0?{...t,key:"TICKET-15",title:projectId+" queued"}:t)}}};
}
const preview=()=>{
 const base=sampleApprovalDetail({approvalId:"appr-alpha",scopeDigest:DIGEST_A});
 return {...base,change:{...base.change,lines:["diff --git a/a.ts b/a.ts","--- a/a.ts","+++ b/a.ts","@@ -1 +1 @@","-old","+preview line"],leftOut:5}};
};
const source=scenarioSource({now:Date.now(),signInCode:"FIRST-CODE",initial:{board:board("alpha"),projects:{state:"listed",rows}},
 intercept:async q=>{
  const projectId=("projectId" in q&&q.projectId)||new URLSearchParams(location.search).get("project")||"alpha";
  const refused=window.refused===projectId;
  const delay=async()=>{
   const matches=Array.isArray(window.hold)?window.hold.includes(q.kind):window.hold==="all"||window.hold===projectId||window.hold===q.kind;
   if(matches)await new Promise(done=>held.push({kind:q.kind,done}));
   else await wait(window.slow);
  };
  if(q.kind==="projects"){
   if(window.hold==="all")await new Promise(done=>held.push({kind:q.kind,done}));
   else await wait(window.slow);
   return source.hasSession()?{ok:true,value:{state:"listed",rows},at:new Date().toISOString()}:undefined;
  }
  await delay();
  if(!source.hasSession())return;
  if(refused)return {ok:false,problem:"login_refused"};
  const at=new Date().toISOString();
  if(q.kind==="chat")return {ok:true,value:{state:"idle",turns:[{id:"t",question:["Why "+q.id+"?"],answer:["Because."],failure:null,sources:[]}]},at};
  if(q.kind==="queue")return {ok:true,value:queue(projectId,at),at};
  if(q.kind==="activity")return {ok:true,value:sampleActivity([["run",2]],{runId:q.runId,asOf:at,said:{state:"text",omitted:false,messages:[{sequence:1,at,cut:false,lines:["Live words "+projectId]}]}}),at};
  if(q.kind==="run-command")return {ok:true,value:{turn:1,snapshot:{startedAt:at,idleMs:0,end:null,view:window.commandVariant==="withheld"?{variant:"withheld"}:{variant:"visible",command:"pnpm check-"+projectId,lines:["Command output "+projectId],cut:false,partial:false}}},at};
  if(q.kind==="numbers"){
   const usd=projectId==="alpha"?"1.25":"2.50";
   const startedAt=new Date(Date.now()-60000).toISOString();
   return {ok:true,at,value:{asOf:at,older:false,attempts:[{itemId:"done-"+projectId,ticket:"TICKET-13",title:projectId+" shipped",status:"closed",startedAt,movedAt:at,entries:2,kind:"code"}],
    spend:{priceListDate:"2027-01-01",unlinked:[],tickets:[{ticket:"TICKET-13",total:{usd,atMost:false,unpriced:0},tries:[{itemId:"done-"+projectId,tokens:"12000",gaps:0,cost:{usd,atMost:false,unpriced:0}}]}]}}};
  }
  if(q.kind==="step")return {ok:true,at,value:{stepId:q.id,state:"with_human",revision:"1",instructions:{goal:projectId+" step goal",whyHuman:"Key",removal:"Later",missing:[],agentReason:"Need key for "+projectId,environment:{kind:"host_terminal"},actions:[{variant:"command",text:"export KEY=1"}],success:["Ok"],failureModes:[],reportBack:"Done"}}};
  if(q.kind==="environment")return {ok:true,at,value:{revision:"rev-"+projectId,environment:JSON.stringify({run:"container",tools:tools[projectId]})}};
  if(q.kind==="own")return {ok:true,at,value:{variant:"listed",entries:[{kind:"instruction",name:"shared-rule",state:"on",time:at,why:"Shared instruction reason",commit:"a".repeat(40)}]}};
  if(q.kind==="research")return {ok:true,at,value:{variant:"brief",expectedRevision:"1",resultDigest:DIGEST_A,traversalId:"v1",summary:["Brief for "+projectId],questions:[["Fast?"]],directions:[["Option one"]]}};
  if(q.kind==="approval")return {ok:true,at,value:q.whole?{...preview(),change:{state:"unreadable"}}:preview()};
  if(q.kind!=="board")return;
  return {ok:true,value:board(projectId),at};
 }});
window.titles=titles;
window.tools=tools;
window.reads=source.reads;
// Nothing but the answer to the sign-out says that the session ended.
export const liveSource=()=>({...source,changes:()=>()=>{},async endSession(){source.signOut("NEXT-CODE");return true;}});
`;

interface World {
  titles: Record<string, string>;
  tools: Record<string, string>;
  mode?: string | undefined;
  commandVariant?: string | undefined;
  hold?: string | readonly string[] | undefined;
  refused?: string | undefined;
  readonly reads: readonly { readonly kind: string }[];
  held(): number;
  release(kind?: string): void;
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

/** Opens an address inside the page without reloading. */
const openInPage = (page: Page, href: string) =>
  page.evaluate((target) => {
    const link = Object.assign(document.createElement("a"), { href: target });
    document.body.append(link);
    link.click();
    link.remove();
  }, href);

// Why: returning to overview, inbox, queue, live output, analytics or settings after switching projects must show the last data at once without placeholders, keep buttons that change something disabled until renewed, and keep typed settings text.
test("overview, inbox, queue, live output, analytics and settings show their last data without placeholders on return", async (t) => {
  for (const width of [1280, 400]) {
    const { page } = await opened(t, width);
    const main = page.getByRole("main");

    // 1. Overview (board, queue, numbers, and All projects)
    await main.getByText("alpha queued").waitFor();
    await main.getByText("Est. cost $1.25").waitFor();
    await openInPage(page, "/?project=alpha#overview?all=1");
    await main.getByText("beta queued").waitFor();
    await openInPage(page, "/?project=beta#overview");
    await main.getByText("beta queued").waitFor();
    await slow(page, 1500);
    await openInPage(page, "/?project=alpha#overview");
    assert.ok(await main.getByText("alpha queued").isVisible());
    assert.ok(await main.getByText("Est. cost $1.25").isVisible());
    assert.equal(await main.locator(".skeleton").count(), 0);
    await openInPage(page, "/?project=alpha#overview?all=1");
    assert.ok(await main.getByText("beta queued").isVisible());
    assert.equal(await main.locator(".skeleton").count(), 0);
    await openInPage(page, "/?project=alpha#inbox?all=1");
    assert.ok(await main.getByText("beta step goal").isVisible());
    assert.equal(await main.locator(".skeleton").count(), 0);
    await slow(page, 0);

    // 2. Inbox and manual step details
    await openInPage(page, "/?project=alpha#inbox");
    await main.getByText("alpha step goal").waitFor();
    await main.getByRole("button", { name: /alpha step goal/ }).click();
    const stepDialog = page.getByRole("dialog", { name: "Manual step" });
    await stepDialog.getByText(/Need key for alpha/).waitFor();
    await page.keyboard.press("Escape");
    await openInPage(page, "/?project=beta#inbox");
    await main.getByText("beta step goal").waitFor();
    await slow(page, 1500);
    await openInPage(page, "/?project=alpha#inbox");
    assert.ok(await main.getByText("alpha step goal").isVisible());
    assert.equal(await main.locator(".skeleton").count(), 0);
    await main.getByRole("button", { name: /alpha step goal/ }).click();
    assert.ok(await stepDialog.getByText(/Need key for alpha/).isVisible());
    assert.equal(await stepDialog.locator(".skeleton").count(), 0);
    assert.equal(await stepDialog.getByRole("button", { name: "Done", exact: true }).isDisabled(), true);
    await page.keyboard.press("Escape");
    await slow(page, 0);

    // 3. Queue on the board
    await openInPage(page, "/?project=alpha#board");
    await main.getByText("alpha queued").waitFor();
    await main.getByRole("button", { name: "Start TICKET-15" }).waitFor();
    await openInPage(page, "/?project=beta#board");
    await main.getByText("beta queued").waitFor();
    await slow(page, 1500);
    await openInPage(page, "/?project=alpha#board");
    assert.ok(await main.getByText("alpha queued").isVisible());
    assert.equal(await main.locator(".skeleton").count(), 0);
    assert.equal(await main.getByRole("button", { name: "Start TICKET-15" }).count(), 0);
    await slow(page, 0);

    // 4. Live output on Agents and on the ticket's Live tab (including latest command)
    await openInPage(page, "/?project=alpha#agents");
    await main.getByText(/Runs a command/).waitFor();
    await openInPage(page, "/?project=beta#agents");
    await main.getByText("Beta work").waitFor();
    await slow(page, 1500);
    await openInPage(page, "/?project=alpha#agents");
    assert.ok(await main.getByText(/Runs a command/).isVisible());
    assert.equal(await main.locator(".skeleton").count(), 0);
    await slow(page, 0);

    await openInPage(page, "/?project=alpha#ticket/item-alpha/1");
    const ticket = page.locator(".ticket");
    await ticket.getByText(/Live words alpha/).waitFor();
    await ticket.getByText("Command output alpha").waitFor();
    await openInPage(page, "/?project=beta#overview");
    await main.getByText("Beta work").waitFor();
    await slow(page, 1500);
    await openInPage(page, "/?project=alpha#ticket/item-alpha/1");
    assert.ok(await ticket.getByText(/Live words alpha/).isVisible());
    assert.ok(await ticket.getByText("Command output alpha").isVisible());
    assert.equal(await ticket.locator(".skeleton").count(), 0);
    await slow(page, 0);

    // 5. Analytics shares its freshness window with Overview
    await openInPage(page, "/?project=alpha#analytics");
    await main.getByText("$1.25").first().waitFor();
    const numbersReads = await page.evaluate(
      () => (window as unknown as World).reads.filter((q) => q.kind === "numbers").length,
    );
    await openInPage(page, "/?project=alpha#overview");
    await main.getByText("Estimated cost $1.25").waitFor();
    assert.equal(
      await page.evaluate(() => (window as unknown as World).reads.filter((q) => q.kind === "numbers").length),
      numbersReads,
    );
    await openInPage(page, "/?project=beta#analytics");
    await main.getByText("$2.50").first().waitFor();
    await slow(page, 1500);
    await openInPage(page, "/?project=alpha#analytics");
    assert.ok(await main.getByText("$1.25").first().isVisible());
    assert.equal(await main.locator(".skeleton").count(), 0);
    await slow(page, 0);

    // 6. Settings: project list, factory instructions, and project settings with board renewal gating and draft preservation
    await openInPage(page, "/?project=alpha#settings");
    await main.getByText("0 open · 3 places").nth(1).waitFor();
    await main.getByRole("button", { name: "Instructions and skills" }).click();
    await main.getByText("Shared instruction reason").waitFor();
    await openInPage(page, "/?project=beta#settings");
    await main.getByText("0 open · 3 places").nth(1).waitFor();
    await slow(page, 1500);
    await openInPage(page, "/?project=alpha#settings");
    assert.equal(await main.locator(".skeleton").count(), 0);
    await main.getByRole("button", { name: "Instructions and skills" }).click();
    assert.ok(await main.getByText("Shared instruction reason").isVisible());
    assert.equal(await main.locator(".skeleton").count(), 0);
    assert.equal(await main.getByRole("button", { name: "Undo shared-rule" }).isDisabled(), true);
    await slow(page, 0);

    await openInPage(page, "/?project=alpha#settings/project");
    const toolsField = page.getByLabel("Tools and packages");
    await toolsField.waitFor();
    assert.equal(await toolsField.inputValue(), "Tools for alpha");
    await openInPage(page, "/?project=beta#settings/project");
    await page.waitForFunction(
      () => (document.querySelector("#environment-tools") as HTMLTextAreaElement)?.value === "Tools for beta",
    );
    await page.evaluate(() => {
      const world = window as unknown as World;
      world.tools.alpha = "Server replacement tools";
      world.hold = ["board", "environment"];
    });
    await openInPage(page, "/?project=alpha#settings/project");
    assert.equal(await main.locator(".skeleton").count(), 0);
    if (width === 400) await main.getByRole("button", { name: /^Ticket starts/ }).click();
    const startMode = main.getByLabel("Start mode", { exact: true });
    const openLimit = main.getByLabel("Open ticket limit", { exact: true });
    assert.equal(await startMode.inputValue(), "manual");
    assert.equal(await openLimit.inputValue(), "3");
    assert.equal(await startMode.isDisabled(), true);
    assert.equal(await openLimit.isDisabled(), true);
    await page.evaluate(() => {
      const world = window as unknown as World;
      world.hold = "environment";
      world.release("board");
    });
    await page.waitForFunction(() => !(document.querySelector("#open-limit") as HTMLInputElement | null)?.disabled);
    assert.equal(await toolsField.inputValue(), "Tools for alpha");
    await toolsField.fill("Owner typing draft");
    assert.equal(await page.getByRole("button", { name: "Save environment" }).getAttribute("aria-disabled"), "true");
    await page.evaluate(() => {
      const world = window as unknown as World;
      world.hold = undefined;
      world.release();
    });
    await page.waitForFunction(
      () => document.querySelector('[aria-label="Save environment"]')?.getAttribute("aria-disabled") === "false",
    );
    assert.equal(await toolsField.inputValue(), "Owner typing draft");
    assert.ok(await samePage(page));
  }
});

// Why: on a sensitive ticket, a research brief shown from memory must keep Decline research disabled until the new answer arrives.
test("a sensitive research brief from memory keeps Decline research disabled until the new answer arrives", async (t) => {
  const { page } = await opened(t, 1280);
  await page.evaluate(() => {
    (window as unknown as World).mode = "brief";
  });
  await sight(page);
  await openInPage(page, "/?project=alpha#ticket/study-alpha/0");
  const ticket = page.locator(".ticket");
  await ticket.getByText(/Brief for alpha/).waitFor();
  const decline = ticket.getByRole("button", { name: "Decline research" });
  await decline.waitFor();
  assert.equal(await decline.isDisabled(), false);

  await openInPage(page, "/?project=beta#overview");
  await page.getByRole("main").getByText("Beta work").waitFor();
  await page.evaluate(() => {
    (window as unknown as World).hold = "research";
  });
  await openInPage(page, "/?project=alpha#ticket/study-alpha/0");
  await ticket.locator(".paper:not(.old)").waitFor();
  assert.ok(await ticket.getByText(/Brief for alpha/).isVisible());
  assert.equal(await ticket.locator(".skeleton").count(), 0);
  assert.equal(await decline.isDisabled(), true);

  await page.evaluate(() => {
    const world = window as unknown as World;
    world.hold = undefined;
    world.release();
  });
  await page.waitForFunction(
    () => !Array.from(document.querySelectorAll("button")).find((b) => b.textContent === "Decline research")?.disabled,
  );
  assert.ok(await samePage(page));
});

// Why: if "Show all" came back unreadable, returning to the ticket must show the readable preview instead of "can't be verified".
test("coming back after an unreadable whole change shows the readable preview", async (t) => {
  const { page } = await opened(t, 1280);
  await page.evaluate(() => {
    (window as unknown as World).mode = "approval";
  });
  await sight(page);
  await openInPage(page, "/?project=alpha#ticket/item-alpha/2");
  const ticket = page.locator(".ticket");
  await ticket.getByText("+preview line").waitFor();
  await ticket.getByRole("button", { name: /Show all/ }).click();
  await ticket.getByText(/whole change can’t be verified/).waitFor();

  await openInPage(page, "/?project=beta#overview");
  await page.getByRole("main").getByText("Beta work").waitFor();
  await slow(page, 1500);
  await openInPage(page, "/?project=alpha#ticket/item-alpha/2");
  assert.ok(await ticket.getByText("+preview line").isVisible());
  assert.ok(await ticket.getByRole("button", { name: /Show all/ }).isVisible());
  assert.doesNotMatch(await ticket.innerText(), /can’t be verified/);
  assert.ok(await samePage(page));
});

// Why: a withheld command status carries no secret text and must stay visible from memory while a slow command read renews it.
test("a cached withheld command status stays visible on return while renewal is pending", async (t) => {
  const { page } = await opened(t, 1280);
  await page.evaluate(() => {
    (window as unknown as World).commandVariant = "withheld";
  });
  await openInPage(page, "/?project=alpha#ticket/item-alpha/1");
  const ticket = page.locator(".ticket");
  await ticket.getByText("Command and output are withheld.").waitFor();

  await openInPage(page, "/?project=beta#overview");
  await page.getByRole("main").getByText("Beta work").waitFor();
  await page.evaluate(() => {
    (window as unknown as World).hold = "run-command";
  });
  await openInPage(page, "/?project=alpha#ticket/item-alpha/1");
  assert.ok(await ticket.getByText("Command and output are withheld.").isVisible());
  assert.equal(await ticket.locator(".skeleton").count(), 0);
  await page.evaluate(() => {
    const world = window as unknown as World;
    world.hold = undefined;
    world.release();
  });
  assert.ok(await samePage(page));
});
