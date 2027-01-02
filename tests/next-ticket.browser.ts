import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "playwright-core";
import { openBrowser } from "./browser.ts";
import { DIGEST_A } from "./examples.ts";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import {scenarioSource} from "./scenario-source.ts";
import {itemRow,openApproval,sampleBoard,sampleApprovalDetail,sampleActivity,sampleUsage,visit,DIGEST_B} from "../../tests/examples.ts";
const now=Date.now();
const at=new Date(now).toISOString();
const mode=new URLSearchParams(location.search).get("case");
const board=sampleBoard({asOf:at});
const row=board.items[0];
if(mode==="resume"||mode==="questions")board.items.push(itemRow("paused","TICKET-12","Paused work","paused"));
else if(mode==="start"||mode==="undated"){
 const failed=itemRow("failed","TICKET-12","Failed work","failed");
 if(mode==="undated")delete failed.status.lastTransitionAt;
 board.items.push(failed);
}else row.ticket.key="TICKET-12";
if(mode==="skew")row.status.lastTransitionAt=new Date(Date.parse(row.startedAt)-1000).toISOString();
if(mode==="stopped"){
 row.progress.waitsFor={kind:"resume"};
 row.status.tasks.items[0].run.phase="stopped";
}
if(mode==="silent")board.agentSignals=[{runId:"run-item-1",silent:true,lastActiveAt:new Date(now-600000).toISOString()}];
if(mode==="retry")row.reason.endReason="round_retry:"+(now+600000)+":sent_back";
if(["retry","repeat-failure","first-failure"].includes(mode))row.status.tasks.items=[];
if(["repeat-failure","first-failure"].includes(mode)){
 board.items=[row];
 board.approvals=[];
 board.questions=[];
 board.steps=[];
 delete row.ticket.title;
 row.reason.endReason=mode==="repeat-failure"?"round_retry:"+(now+600000)+":ci_failed":"returned:unnamed_check";
}
if(mode==="ended"){
 const ended=itemRow("ended","TICKET-12","Ended work","failed",{stageId:"ship",traversalSeq:3,endReason:"merge_conflict"});
 ended.status.workTypeId="ticket_with_review";
 board.items.push(ended);
}
if(mode==="questions")board.questions=[1,2].map(sequence=>({
 itemId:"paused",pipelineId:"pipeline",runId:"writer",revision:"1",id:"question-"+sequence,
 sequence,text:"Which file "+sequence+"?",openedAt:at,waitUntil:at,options:[]
}));
if(mode==="question"||mode==="answerable"){
 board.questions=[{itemId:"item-1",pipelineId:"pipeline",runId:"run-item-1",revision:"4",id:"question-1",sequence:1,
  text:"Which table?",openedAt:at,waitUntil:at,options:["The old one","The new one"]}];
 board.approvals=["a","b","c"].map(approvalId=>openApproval({approvalId}));
 if(mode==="answerable")board.operations=["AnswerAsk"];
}
board.admission={maxOpen:6,activeItemIds:["repeat-failure","first-failure"].includes(mode)?["item-1"]:["item-1","item-2","paused"]};
const detail=sampleApprovalDetail();
if(mode==="returned")detail.returns={state:"possible",used:3};
if(mode==="returns-used-up")detail.returns={state:"used_up",used:2};
const review={variant:"answered",answer:"ask_owner",summary:"Check the migration.",reasons:[]};
if(mode==="objections"||mode==="late"){
 detail.review={runId:"review",joined:false};
 detail.critical={state:"critical",hits:[{rule:"review_objection",reason:"Review required.",subjects:["unsure"],subjectCount:1}]};
 if(mode==="late")detail.critical={state:"unknown"};
 board.approvals[0].critical=detail.critical;
 detail.would=["Files changed: 2","More information."];
 Object.assign(review,{runId:"review",headRevision:detail.change.commit,diffDigest:detail.change.digest,
 reasons:[{code:"unsure",text:"The export still reads the old table.",paths:["src/export.ts"]},
 {code:"unsure",text:"No backup is made.",paths:["later.sql"]}]});
}
const change={...detail.change,fileCount:2,lines:[...detail.change.lines,"diff --git a/later.sql b/later.sql","@@ -1 +1 @@","+select 2;"]};
detail.change=mode==="partial"?{...change,leftOut:3,lines:change.lines.slice(0,4)}:change;
if(mode==="names")detail.change={...change,fileCount:3,lines:["diff --git a/a b b/a b","@@ -12,2 +12,3 @@"," kept","-old","+new","+more","diff --git a/a  b b/a  b","@@ -1 +1 @@","-a","+b","diff --git a/pkg/py.typed  b/pkg/py.typed ","new file mode 100644"]};
if(mode==="binary")detail.change={...change,binaryFiles:1};
if(mode==="different")detail.change={state:"differs"};
if(mode==="blocked")detail.decidable=false;
if(mode==="lost")board.approvals.push(openApproval({approvalId:"second",scopeDigest:DIGEST_B}));
if(["long","refused"].includes(mode))detail.change.lines.push(...Array(100).fill("+more text"));
const cost={usd:"1.23",unpriced:mode==="exact"||mode==="upper"?0:1,atMost:mode==="upper"||mode==="mixed"};
const earlier={itemId:"earlier",cost:{usd:"2.00",unpriced:0,atMost:false}};
const unpriced={itemId:"unpriced",cost:{usd:null,unpriced:1,atMost:false}};
const ticket={ticket:"TICKET-12",total:cost,tries:[{itemId:"item-1",cost}]};
if(mode==="retries"){
 ticket.tries=[earlier,unpriced,{itemId:"item-1",cost:{...cost,unpriced:0}}];
 ticket.total={usd:"3.23",unpriced:1,atMost:false};
}
window.presses=[];
if(mode==="chat")board.operations=["AskTicket","GetTicketChat"];
const rounds=[1,2,3].map(round=>({
 round,
 runs:["wrote","reviewed"].map(part=>({
  runId:part+"-"+round,tryNumber:1,part,purpose:part==="wrote"?"Implement change":"Review change",
  result:part==="wrote"?"Change ready":"Objection raised",program:"codex",
  model:part==="wrote"?"writer-model":"review-model",
  startedAt:new Date(now-(8-2*round-(part==="reviewed"?1:0))*60000).toISOString(),
  endedAt:new Date(now-(7-2*round-(part==="reviewed"?1:0))*60000).toISOString(),
  pricedUsd:round===2&&part==="reviewed"?null:"0.25",countsComplete:round!==2||part!=="reviewed",
  atMost:false,unpriced:false
 })),
 review:{variant:"answered",answer:"ask_owner",runId:"reviewed-"+round,summary:"Needs attention.",
  reasons:[{text:"Objection "+round+" <script>"}]}
}));
const turns=[];
let stepsUnreadable=mode==="unreadable-steps";
function publish(state){
 source.update({chat:{"item-1":{state,turns:structuredClone(turns)}}},false);
}
const source=scenarioSource({now,initial:{board,projects:{state:"older",projectIds:["proj-1"]},
 approvals:{"appr-2":detail,second:sampleApprovalDetail({approvalId:"second",scopeDigest:DIGEST_B})},usage:{"item-1":sampleUsage},
 chat:{"item-1":{state:"idle",turns:[]}},
 reviews:{"item-2":review},
 runHistory:mode==="rounds"?{"item-1":{runs:rounds.flatMap(round=>round.runs),reviews:[rounds[2].review]}}:{},
 checkpoints:{"item-1":[...(mode==="repeats"?[visit("zero","implement","earlier",[[30,"Writing the export"]],20,now),visit("ship","ship","shipper",[[15,"Preparing the change"]],10,now)]:[]),visit("first","implement","run-item-1",[[2,"Reading <script>"]])]},
 activity:{"run-item-1":mode==="silent"?sampleActivity([["read_file",0,1]],{runId:"run-item-1",startedAt:new Date(now-600000).toISOString(),asOf:at,freshness:"stale"}):sampleActivity([["read_file",0,1]],{runId:"run-item-1",said:{state:"shown",messages:[{sequence:1,at,lines:["<b>plain text</b>"]}]}})},
 talk:{"item-1":{writer:{runId:"run-item-1",revision:"2"},remarks:[]}},
 numbers:{attempts:[],asOf:at,older:false,spend:{priceListDate:"2026-01-01",tickets:[ticket]}}},
 intercept:async q=>{
  if(q.kind==="checkpoints"&&stepsUnreadable)return {ok:false,problem:"no_answer"};
  if(q.kind==="checkpoints"&&mode==="empty-steps")return {ok:true,at,value:[]};
  if(mode==="late"&&q.kind==="review")await new Promise(resolve=>window.releaseReview=resolve);
  if(q.kind==="approval"&&q.whole)return {ok:true,at,value:{...detail,change}};
 },
 act:async p=>{
  window.presses.push(p);
  if(p.action.kind==="ask"){
   const id="turn-"+turns.length;
   turns.push({id,question:[p.action.text],answer:null,failure:null,sources:[]});
   publish("answering");
   return {state:"done",turnId:id};
  }
  return mode==="accepted"?{state:"accepted"}:mode==="lost"?{state:"unknown"}:mode==="refused"?{state:"refused",code:"voided",reason:"changed"}:{state:"done"}}
});
window.reads=source.reads;
window.update=kind=>{
 if(kind==="fail-steps")stepsUnreadable=true;
 if(kind==="answer"){
  Object.assign(turns.at(-1),{answer:["<b>Waiting for review</b>","x".repeat(150)],sources:["Work status"]});
  publish("idle");
 }
 if(kind==="failure"){
  turns.at(-1).failure="The agent could not answer this question.";
  publish("failed");
 }
 if(["revision","run","risk","title"].includes(kind)){
  const next=structuredClone(board);
  const item=next.items[0];
  if(kind==="revision")item.status.revision="3";
  if(kind==="run")item.status.tasks.items[0].run.runId="other";
  if(kind==="risk")item.progress.waitsFor={kind:"workflow_missing"};
  if(kind==="title")next.items[1].ticket.title="Updated title";
  source.update({board:next});
 }
 if(kind==="retry-started"){
  const next=structuredClone(board);
  next.items[0]=itemRow("item-1","TICKET-12",undefined,"running",{stageId:"implement",phase:"in_turn",revision:"2"});
  source.update({board:next});
 }
 if(kind==="receipt")source.update({receipts:{[window.presses[0].commandId]:{state:"done"}},board:{...board,approvals:[]}});
 if(kind==="decided")source.update({board:{...board,approvals:[]}});
 if(kind==="old")source.update({board:{...board,asOf:new Date(now-90000).toISOString()}});
 if(kind==="fresh")source.update({board});
 if(kind==="replace")source.update({board:{...board,approvals:[openApproval({scopeDigest:DIGEST_B})]},approvals:{"appr-2":sampleApprovalDetail({scopeDigest:DIGEST_B})}});
};
export const liveSource=()=>source;
`;

async function setup(t: TestContext) {
  const address = await scenarioPage(t, SOURCE);
  const browser = await openBrowser();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1280, height: 840 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const open = async (mode: string, hash = "#overview?peek=item-2&tab=2") => {
    await page.goto(`${address}/?case=${mode}${hash}`);
    await page.locator(".ticket .paper h1").waitFor();
  };
  return { page, open, address };
}
const update = (page: Page, kind: string) =>
  page.evaluate((k) => (window as unknown as { update: (s: string) => void }).update(k), kind);
const presses = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { presses: { commandId: string; action: Record<string, string> }[] }).presses,
  );

test("Tell the agent leaves Chat and focuses the instruction without sending it", async (t) => {
  const { page, open } = await setup(t);
  await open("chat", "#overview?peek=item-1&tab=4");
  await page.getByRole("textbox", { name: "Question" }).waitFor();
  await page.keyboard.press("Control+k");
  await page.locator(".palette input:focus").fill("tell the agent");
  await page.keyboard.press("Enter");
  await page.getByRole("tab", { name: "Activity", selected: true }).waitFor();
  await page.locator(".instruction textarea:focus").waitFor();
  assert.deepEqual(await presses(page), []);
});

test("Chat follows one conversation through an answer and a failed follow-up", async (t) => {
  const { page, open } = await setup(t);
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 720 });
    await open("plain", "#ticket/item-1/4");
    assert.equal(await page.getByRole("tab", { name: "Chat" }).count(), 0);
    await open("chat", "#overview?peek=item-1");
    await page.keyboard.press("5");
    const field = page.getByRole("textbox", { name: "Question" });
    const ask = page.getByRole("button", { name: "Ask", exact: true });
    const pending = page.getByText("The agent is answering…");
    const empty = page.getByText("No messages yet.");
    await empty.waitFor();
    await field.fill("What is waiting?");
    await field.press("Control+Enter");
    await pending.waitFor();
    assert.equal(await empty.count(), 0);
    await field.fill("Why?");
    assert.ok(await ask.isDisabled());
    await field.press("Meta+Enter");
    assert.deepEqual(
      (await presses(page)).map((p) => p.action),
      [{ kind: "ask", itemId: "item-1", text: "What is waiting?" }],
    );
    await update(page, "answer");
    await page.getByText(/<b>Waiting for review<\/b>/).waitFor();
    await page.getByRole("button", { name: "Open ticket page" }).click();
    await page.locator(".full h1").waitFor();
    assert.equal(new URL(page.url()).hash, "#ticket/item-1/4");
    assert.equal(await field.inputValue(), "Why?");
    await ask.click();
    await pending.waitFor();
    await update(page, "failure");
    await page.getByText("The agent could not answer this question.").waitFor();
    await field.press("Escape");
    await page.keyboard.press("1");
    await page.getByRole("tab", { name: "Activity", selected: true }).waitFor();
    await page.getByRole("tab", { name: "Chat" }).click();
    await page.getByText("Based on Work status").waitFor();
    const log = page.getByRole("log");
    assert.equal(await log.locator("[data-line]").count(), 2);
    assert.match(await log.innerText(), /Why\?/);
    await field.fill("What changed?");
    assert.ok(await ask.isEnabled());
    assert.ok(
      await page
        .locator(".ticket .reading, .ticket .chat")
        .evaluateAll((els) => els.every((el) => el.scrollWidth <= el.clientWidth)),
    );
  }
});

// Why: the list, document and keyboard position must survive an inspection, even after expanding it.
test("ticket routes keep the list, focus and live text on both screens", async (t) => {
  const { page, address } = await setup(t);
  for (const width of [400, 1280]) {
    await page.setViewportSize({ width, height: 620 });
    await page.goto(`${address}/#overview`);
    const card = page.locator(".card a.attempt").first();
    await card.focus();
    const y = await page.evaluate(() => scrollY);
    await page.keyboard.press("Enter");
    await page.locator("dialog.peek h1:focus").waitFor();
    await page.getByText(/Reading <script>/).waitFor();
    assert.equal(await page.getByRole("tab", { name: "Changes" }).count(), 0);
    await page.getByRole("tab", { name: "Live" }).click();
    await page.locator(".live li").filter({ hasText: "Read a file, 1s" }).waitFor();
    await page.getByText("<b>plain text</b>").waitFor();
    assert.equal(await page.locator('.instruction [aria-hidden="true"]').textContent(), "I");
    await page.keyboard.press("i");
    await page.keyboard.type("jksa");
    await page.getByRole("button", { name: "Open ticket page" }).click();
    await page.locator(".full h1:focus").waitFor();
    assert.equal(new URL(page.url()).hash, "#ticket/item-1/1");
    await page.getByRole("tab", { name: "Metrics" }).click();
    await page.getByText(/At least \$1\.23 at list prices/).waitFor();
    await page.getByText(/Partial estimate/).waitFor();
    assert.match(await page.locator("#panel").innerText(), /12,300/);
    await page.goBack();
    await page.getByText("<b>plain text</b>").waitFor();
    await page.goBack();
    await page.locator(".peek h1:focus").waitFor();
    assert.equal(await page.getByLabel("Instruction", { exact: true }).inputValue(), "jksa");
    // Unsent words outlive the ticket. The second screen starts without them.
    await page.getByRole("button", { name: "Discard draft" }).click();
    await page.locator(".peek h1").focus();
    await page.keyboard.press("Escape");
    await page.locator(".card a.attempt:focus").waitFor();
    assert.equal(await page.evaluate(() => scrollY), y);
  }
});

// Why: a question is the only decision with a deadline, and its ticket has to hold all that answering it takes.
test("a question stands first in Overview and is answered from its ticket", async (t) => {
  const { page, address } = await setup(t);
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 800 });
    for (const mode of ["question", "answerable"]) {
      await page.goto(`${address}/?case=${mode}&width=${width}`);
      const rows = page.locator(".need");
      await rows.first().waitFor();
      assert.equal(await rows.count(), 4);
      assert.match(await rows.first().innerText(), /Which table\?/);
      await rows.first().click();
      const asked = page.locator(".ticket section").filter({ hasText: "Agent question" });
      await asked.waitFor();
      const send = asked.getByRole("button", { name: "“The new one”" });
      assert.equal(await page.getByLabel("Instruction", { exact: true }).count(), 0);
      assert.ok(await page.locator(".ticket").evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
      if (mode === "question") {
        assert.equal(await send.count(), 0);
        assert.deepEqual(await asked.locator("code").allTextContents(), [
          "node apps/cli/src/main.ts --project proj-1 answer item-1 question-1 1",
          "node apps/cli/src/main.ts --project proj-1 answer item-1 question-1 2",
        ]);
        await asked.getByRole("button", { name: "Copy command 2" }).waitFor();
        continue;
      }
      await send.click();
      await page.getByText("Answer recorded.").waitFor();
      assert.ok(await send.isDisabled());
      assert.deepEqual(
        (await presses(page)).map(({ action }) => action),
        [
          {
            kind: "answer",
            itemId: "item-1",
            pipelineId: "pipeline",
            questionId: "question-1",
            revision: "4",
            option: 2,
          },
        ],
      );
    }
  }
});

// Why: two questions can have the same ticket address. Close should return to the one that was opened.
test("the board restores the second question in a filtered inbox after reload", async (t) => {
  const { page, address } = await setup(t);
  await page.goto(`${address}/?case=questions#inbox?kind=Question`);
  const row = page.locator("a.need").nth(1);
  assert.match(await row.innerText(), /paused/i);
  await row.click();
  await page.locator(".peek h1:focus").waitFor();
  await page.reload();
  await page.locator(".peek h1:focus").waitFor();
  await page.getByRole("button", { name: "Close peek" }).click();
  await page.locator("a.need:focus").waitFor();
  assert.ok(await row.evaluate((node) => node === document.activeElement));
  assert.equal(new URL(page.url()).hash, "#inbox?kind=Question");
});

// Why: the reason, the reviewer's own words and the first action need to be visible together.
test("the owner can inspect objections and send them back by keyboard", async (t) => {
  const { page, open } = await setup(t);
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 800 });
    await open("objections", "#ticket/item-2/2");
    const review = page.locator(".review");
    await review.getByText("The reviewer has 2 open objections.").waitFor();
    await review.getByText("unsure").waitFor();
    await review.getByText("More information.").waitFor();
    assert.doesNotMatch(await review.innerText(), /sha256|Files changed/);
    const files = review.locator(".objections code");
    assert.deepEqual(await files.allTextContents(), ['("src/export.ts")', '("later.sql")']);
    const bottom = await files.last().boundingBox();
    const first = page.locator(".approvalChoices button").first();
    assert.equal(await first.getAttribute("data-key"), "s");
    const button = await first.boundingBox();
    assert.ok(button && bottom && bottom.y + bottom.height <= button.y && button.y + button.height <= 800);
    await review.locator("summary").focus();
    await page.keyboard.press("Enter");
    await review.getByText("Files changed: 2").waitFor();
    await page.keyboard.press("Enter");
    await page.keyboard.press("s");
    const field = page.getByLabel("Your reason");
    const note = await field.inputValue();
    assert.match(note, /The export still reads the old table.*src\/export.ts/);
    assert.match(note, /No backup is made.*later.sql/);
    const edited = `${note} Check both.`;
    await field.fill(edited);
    await page.keyboard.press("Escape");
    await page.locator("dialog.modal").waitFor({ state: "detached" });
    await page.keyboard.press("s");
    assert.equal(await field.inputValue(), edited);
    await page.getByRole("button", { name: "Send back to the agent" }).click();
    assert.equal((await presses(page))[0]?.action.text, edited);
  }
});

// Why: the review and the approval arrive independently. Even an intentional deletion is an edit.
test("a late review shows objections in Approve and fills only an untouched Send back draft", async (t) => {
  const { page, open } = await setup(t);
  const releaseReview = () => page.evaluate(() => (window as unknown as { releaseReview: () => void }).releaseReview());
  await open("late", "#ticket/item-2/2");
  await page.locator('.approvalChoices [data-key="a"]').click();
  const dialog = page.locator("dialog.modal");
  await dialog.waitFor();
  await releaseReview();
  await dialog.getByText(/No backup is made/).waitFor();
  assert.match(await dialog.innerText(), /The export still reads the old table.*src\/export.ts/);

  for (const edit of [undefined, "My reason", ""]) {
    await page.goto("about:blank"); // Reopening the same hash can keep the dialog and the released review.
    await open("late", "#ticket/item-2/2");
    await page.locator('.approvalChoices [data-key="s"]').click();
    const field = page.getByLabel("Your reason");
    assert.equal(await field.inputValue(), "");
    if (edit !== undefined) {
      await field.fill("My reason");
      if (!edit) await field.fill("");
    }
    await releaseReview();
    await page.locator(".review .objections").waitFor();
    assert.equal(await page.locator(".approvalChoices button").first().getAttribute("data-key"), "s");
    if (edit === undefined) assert.match(await field.inputValue(), /No backup is made/);
    else assert.equal(await field.inputValue(), edit);
  }
});

// Why: even a plausible preview, stale draft or replacement digest is insufficient for a decision.
test("approval requires verified whole evidence and keeps file paths out of history", async (t) => {
  const { page, open } = await setup(t);
  for (const [mode, reason] of [
    ["different", "not the change"],
    ["blocked", "isn’t taking"],
    ["binary", "binary content"],
  ] as const) {
    await open(mode);
    await page.locator(".review").getByText(reason, { exact: false }).waitFor();
    assert.equal(await page.locator(".dock button").count(), 0);
  }
  await page.setViewportSize({ width: 400, height: 620 });
  await open("partial");
  await page.getByText("Show all 7 lines").waitFor();
  assert.equal(await page.locator(".dock button").count(), 0);
  await page.getByText("Show all 7 lines").click();
  await page.getByText("+select 2;").waitFor();
  await page.locator("#file-1:focus").waitFor();
  await page.locator(".review nav a").first().click();
  await page.locator("#file-1:focus").waitFor();
  await page.keyboard.press("l");
  await page.locator("#file-2:focus").waitFor();
  assert.equal(new URL(page.url()).hash, "#overview?peek=item-2&tab=2&request=1&file=2");
  await page.keyboard.press("h");
  await page.locator("#file-1:focus").waitFor();
  const length = await page.evaluate(() => history.length);
  await page.keyboard.press("h");
  assert.equal(await page.locator("#file-1:focus").count(), 1);
  await page.locator(".review nav a").first().click();
  assert.equal(await page.evaluate(() => history.length), length);
  const docked = await page.locator('[data-key="s"]').boundingBox();
  assert.ok(docked && docked.height >= 44 && docked.y + docked.height <= 620 && docked.y >= 470);
  await page.keyboard.press("s");
  const reason = page.getByLabel("Your reason");
  assert.equal(await reason.inputValue(), "");
  await reason.fill("Keep both columns.");
  await update(page, "old");
  // An old board takes away every way to decide, but not the field with the words.
  await page.locator(".modal .primary").waitFor({ state: "detached" });
  assert.equal(await page.locator("[data-key],.dock .red,.dock .primary").count(), 0);
  await update(page, "fresh");
  await page.locator(".modal .primary:enabled").waitFor();
  assert.equal(await reason.inputValue(), "Keep both columns.");
  await update(page, "replace");
  await page.getByText("+drop table invoices;").waitFor();
  await page
    .locator(".modal")
    .getByText(/The request changed/)
    .waitFor();
  assert.ok(await reason.evaluate((node) => node === document.activeElement));
  assert.equal(await reason.inputValue(), "Keep both columns.");
  await page.keyboard.press("Escape");
  await page.locator(".modal").waitFor({ state: "detached" });
  await page.locator(".requestChanged").waitFor();
  assert.deepEqual(await presses(page), []);
  await page.getByRole("tab", { name: "Activity" }).click();
  await page.getByText(/Check the migration/).waitFor();
});

// Why: the owner reads the state once. The same sentence in three places looks like three pieces of news.
test("a stopped, a silent and a running ticket say no sentence twice", async (t) => {
  const { page, open } = await setup(t);
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 840 });
    for (const [mode, item, says] of [
      ["stopped", "item-1", "It doesn't go on by itself."],
      ["ended", "ended", undefined],
      ["silent", "item-1", "The agent has gone quiet."],
      ["running", "item-1", "An agent is writing the change."],
      ["retry", "item-1", "The change was sent back."],
    ] as const)
      for (const hash of [`#overview?peek=${item}&tab=0`, `#ticket/${item}/0`, `#ticket/${item}/3`]) {
        await open(mode, hash);
        const ticket = page.locator(".ticket");
        await ticket.getByRole("heading", { name: "Run timeline" }).waitFor();
        const text = await ticket.innerText();
        const sentences = text.split(/\n|(?<=[.?!]) /).filter((line) => /^\S+ .*[.?!]$/.test(line.trim()));
        const twice = sentences.filter((line, i) => sentences.indexOf(line) !== i);
        assert.deepEqual(twice, [], `${mode} ${hash}`);
        if (says) assert.ok(text.indexOf(says) >= 0 && text.indexOf(says) < text.indexOf("Activity"), text);
      }
  }
});

// Why: a factory retry backoff marks repeated failures without adding an owner decision.
test("repeated failures show one retry summary across the board and ticket", async (t) => {
  const { page, open, address } = await setup(t);
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 840 });
    await page.goto(`${address}/?case=repeat-failure#overview`);
    await page.getByText("Stuck", { exact: true }).waitFor();
    await page.getByText("All caught up", { exact: false }).waitFor();
    assert.equal(await page.getByText("Title unknown", { exact: true }).count(), 0);
    await page.goto(`${address}/?case=repeat-failure#board?list=1`);
    await page.getByText("Stuck", { exact: true }).waitFor();
    await open("repeat-failure", "#ticket/item-1/0");
    const ticket = page.locator(".ticket");
    await ticket.locator(".pill").getByText("Stuck", { exact: true }).waitFor();
    const summary = ticket.getByText(/^The factory tried several times\. Latest reason · CI failed\b/);
    await summary.waitFor();
    assert.doesNotMatch(await summary.innerText(), /\d/);
    await ticket.getByText(/The factory retries at/).waitFor();
    assert.equal(await ticket.getByRole("button", { name: "Resume", exact: true }).count(), 0);
  }
});

// Why: the ordinary return after a first failure does not show a stuck status.
test("a first failed try can be retried without showing stuck", async (t) => {
  const { page, open, address } = await setup(t);
  for (const hash of ["#overview", "#board?list=1"]) {
    await page.goto(`${address}/?case=first-failure${hash}`);
    await page.locator(".pill").getByText("Waiting", { exact: true }).waitFor();
    assert.equal(await page.locator(".pill").getByText("Stuck", { exact: true }).count(), 0);
  }
  await open("first-failure", "#ticket/item-1/0");
  const ticket = page.locator(".ticket");
  await ticket.getByText("Waiting", { exact: true }).waitFor();
  assert.equal(await ticket.getByText("Stuck", { exact: true }).count(), 0);
  await update(page, "retry-started");
  await ticket.locator(".pill").getByText("Working", { exact: true }).waitFor();
  assert.equal(await ticket.getByText("The factory tried several times.", { exact: false }).count(), 0);
});

// Why: a review can return the work to writing without starting the ticket again.
test("ticket history shows three ordered rounds within one start", async (t) => {
  const { page, open } = await setup(t);
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 840 });
    await open("rounds", "#ticket/item-1/0");
    const history = page.getByRole("region", { name: "Run timeline" });
    await history.getByRole("heading", { name: "Round 3" }).waitFor();
    assert.deepEqual(await history.getByRole("heading", { level: 3 }).allTextContents(), [
      "Round 1",
      "Round 2",
      "Round 3",
    ]);
    for (const round of [1, 2, 3]) {
      const turns = history.getByRole("list", { name: `Round ${round}` }).getByRole("listitem");
      assert.equal(await turns.count(), 2);
      assert.match(
        await turns.nth(0).innerText(),
        /Writer · Implement change · codex \/ writer-model · Change ready · 1m 0s · \$0\.25/,
      );
      const review = await turns.nth(1).innerText();
      assert.match(review, /Reviewer · Review change · codex \/ review-model · Objection raised · 1m/);
      assert.ok(review.includes(round === 2 ? "Cost unknown" : "$0.25"));
      assert.deepEqual(
        await turns.nth(1).locator("blockquote").allTextContents(),
        round === 3 ? ["“Objection 3 <script>”"] : [],
      );
      assert.equal(review.includes("Review details unavailable."), round !== 3);
    }
    assert.ok(await history.evaluate((element) => element.scrollWidth <= element.clientWidth));
  }
});

// Why: a failed read must explain the missing steps without hiding the stage.
test("an unreadable timeline explains how to recover", async (t) => {
  const { page, open } = await setup(t);
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 840 });
    await open("unreadable-steps", "#ticket/item-1/0");
    const timeline = page.getByRole("region", { name: "Run timeline" });
    await timeline.getByText("Write", { exact: true }).waitFor();
    await timeline.getByText("Couldn't read the agents' steps. Try again or update the board.").waitFor();
    assert.equal(await timeline.getByText("The agents haven't reported any steps yet.").count(), 0);
  }
});

// Why: an empty timeline can report no steps until a failed refresh makes them unknown.
test("an empty timeline explains when a refresh fails", async (t) => {
  const { page, open } = await setup(t);
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 840 });
    await page.goto("about:blank");
    await open("empty-steps", "#ticket/item-1/0");
    const timeline = page.getByRole("region", { name: "Run timeline" });
    await timeline.getByText("Write", { exact: true }).waitFor();
    await timeline.getByText("The agents haven't reported any steps yet.").waitFor();
    const unreadable = timeline.getByText("Couldn't read the agents' steps. Try again or update the board.");
    assert.equal(await unreadable.count(), 0);
    await update(page, "fail-steps");
    await unreadable.waitFor({ timeout: 10_000 });
    await timeline.getByText("Write", { exact: true }).waitFor();
    assert.equal(await timeline.getByText(/reported/).count(), 0);
  }
});

// Why: each repeat belongs to its stage, and a visit that no single part can claim must not get lost.
test("one list holds the stages with their repeats and the steps told in each", async (t) => {
  const { page, open } = await setup(t);
  for (const hash of ["#overview?peek=item-1&tab=0", "#ticket/item-1/0"]) {
    await open("repeats", hash);
    const list = page.locator(".ticket .stream");
    await list.getByText(/Visited again/).waitFor();
    assert.equal(await list.count(), 1);
    const write = list.locator(".visit").filter({ hasText: "Visited again (2 visits)" });
    assert.match(await write.innerText(), /^Write[\s\S]*“Writing the export”[\s\S]*Agent now · “Reading <script>”/);
    const ship = list.locator(".visit").filter({ hasText: "Preparing the change" });
    assert.match(await ship.innerText(), /^Delivery activity/);
  }
});

// Why: a warning right after the owner's own answer reads as if the answer had failed.
test("only a request that somebody else settled is warned about", async (t) => {
  const { page, open } = await setup(t);
  await open("plain");
  await page.locator('[data-key="a"]').click();
  await page.locator(".modal .primary").click();
  await page
    .locator(".results")
    .getByText(/^Approved\./)
    .waitFor();
  await update(page, "decided");
  await page.locator(".review").waitFor({ state: "detached" });
  assert.equal(await page.locator(".requestChanged").count(), 0);
  assert.equal(
    await page
      .locator(".results")
      .getByText(/^Approved\./)
      .count(),
    1,
  );
  // An answer that is still under way settles nothing, so its own result tells that the request is gone.
  await open("accepted");
  await page.locator('[data-key="a"]').click();
  await page.locator(".modal .primary").click();
  const pending = page.locator(".results").getByText(/^The factory has your approval, but has not carried it out yet/);
  await pending.waitFor();
  assert.doesNotMatch(await pending.innerText(), /no longer waits/);
  await update(page, "decided");
  await page.locator(".review").waitFor({ state: "detached" });
  assert.match(await pending.innerText(), /The request no longer waits\.$/);
  assert.equal(await page.locator(".requestChanged").count(), 0);
  await open("others");
  await page.locator(".review").waitFor();
  await update(page, "decided");
  await page.locator(".requestChanged").getByText("The request no longer waits.").waitFor();
});

// Why: a lost answer cannot become a second command or a choice of two other answers.
test("the board repeats the same decision until its receipt takes focus", async (t) => {
  const { page, open } = await setup(t);
  await open("lost");
  await page.locator('[data-key="a"]').click();
  assert.deepEqual(await presses(page), []);
  await page.keyboard.press("Escape");
  // The browser moves the focus back before the page hears that the dialog is closed.
  await page.locator(".modal").waitFor({ state: "detached" });
  await page.locator('.peek [data-key="a"]:focus').waitFor();
  await page.keyboard.press("a");
  await page.locator(".modal .primary").click();
  await page.locator(".results:focus").getByText("Outcome unknown").waitFor();
  assert.equal(await page.locator(".dock button").count(), 1);
  await page.getByRole("tab", { name: "Activity" }).click();
  const review = page.getByRole("link", { name: "Review request 1" });
  await review.waitFor();
  assert.equal(await page.getByText("Send your approval again").count(), 0);
  await review.click();
  await page.getByRole("link", { name: "Request 2", exact: true }).click();
  await page.getByText("+drop table invoices;").waitFor();
  await review.click();
  await page.getByText("+drop table audit_old;").waitFor();
  assert.equal(await review.count(), 0);
  await page.getByText("Send your approval again").click();
  await page.getByText("Outcome unknown").waitFor();
  const sent = await presses(page);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], sent[1]);
  assert.deepEqual(sent[0]?.action, { kind: "approve", approvalId: "appr-2", digest: DIGEST_A });
  await page.getByRole("tab", { name: "Activity" }).click();
  await review.waitFor();
  await update(page, "replace");
  await page
    .locator(".results")
    .getByText(/Another request stands in its place/)
    .waitFor();
  assert.equal(await review.count(), 0);
  await update(page, "receipt");
  await page
    .locator(".results:focus")
    .getByText(/Approved\./)
    .waitFor();
  assert.equal(await page.locator(".review,.dock [data-key]").count(), 0);
});

// Why: the engine can represent unlimited returns with a large limit that should stay out of the dialog.
test("send back shows the history at both widths and respects an older engine's exhausted limit", async (t) => {
  const { page, open } = await setup(t);
  const sendBack = page.getByRole("button", { name: "Send back", exact: true });
  const dialog = page.getByRole("dialog", { name: "Send back to the agent?" });
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 840 });
    for (const [mode, history] of [
      ["returned", "Sent back so far: 3 times"],
      ["first-return", undefined],
    ] as const) {
      await open(mode);
      await sendBack.click();
      await dialog.getByLabel("Your reason").waitFor();
      const text = await dialog.innerText();
      if (history) assert.ok(text.includes(history), text);
      else assert.doesNotMatch(text, /Sent back so far/);
      assert.doesNotMatch(await page.locator("body").innerText(), /Returns left after|900719925474/);
    }
    await open("returns-used-up");
    await page.getByText("No returns left.", { exact: true }).waitFor();
    assert.equal(await sendBack.count(), 0);
  }
});

// Why: every command must name the reviewed item, agent or revision, including when started from a card.
test("the board sends the owner’s reason and confirms irreversible work", async (t) => {
  const { page, open } = await setup(t);
  const reason = { approvalId: "appr-2", digest: DIGEST_A, text: "Check this." };
  for (const [id, action] of [
    ["item-2", { kind: "reject", ...reason }],
    ["item-2", { kind: "send_back", ...reason }],
    ["paused", { kind: "resume", itemId: "paused", revision: "1" }],
    ["item-1", { kind: "cancel", itemId: "item-1", revision: "1" }],
    ["failed", { kind: "start", ticket: "TICKET-12" }],
    ["item-1", { kind: "instruct", itemId: "item-1", runId: "run-item-1", revision: "2", text: "Check this." }],
  ] as const) {
    const { kind } = action;
    await open(kind, `#ticket/${id}/${id === "item-2" ? 2 : 0}`);
    if (kind === "instruct") {
      await page.getByLabel("Instruction", { exact: true }).fill("Check this.");
      await page.getByRole("button", { name: "Send", exact: true }).click();
    } else {
      const names = {
        reject: "Reject",
        send_back: "Send back",
        resume: "Resume",
        cancel: "Cancel run",
        start: "Start again",
      };
      await page.locator(".dock").getByRole("button", { name: names[kind] }).click();
      if (id === "item-2") {
        assert.ok(await page.locator(".modal .wrap button").first().isDisabled());
        await page.getByLabel("Your reason").fill("Check this.");
      }
      assert.deepEqual(await presses(page), []);
      await page.locator(".modal .row:not(.small) button").first().click();
    }
    await page.locator(".results:focus").waitFor();
    assert.deepEqual(
      (await presses(page)).map((p) => p.action),
      [action],
    );
  }
});

// Why: the ticket price covers its earlier tries and names any missing prices. It comes late, so nothing stands below it.
test("ticket metrics show the cost of all tries below the open attempt", async (t) => {
  const { page, address } = await setup(t);
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 840 });
    await page.goto(`${address}/?case=retries#ticket/item-1/3`);
    await page.getByText("Prices read at", { exact: false }).waitFor();
    assert.deepEqual(await page.locator("#panel h2").allInnerTexts(), ["This attempt", "This ticket"]);
    const text = await page.locator("#panel").innerText();
    assert.match(
      text,
      /This ticket\n3 tries\nEstimated cost\nAt least \$3\.23 at list prices on 2026-01-01\n+1 run without a price/,
    );
    assert.match(text, /This attempt[\s\S]*Estimated cost\n\$1\.23 at list prices on 2026-01-01/);
  }
});

// Why: the price of some runs cannot cap the whole attempt, and a fallback date isn't a measured end.
test("the board distinguishes every cost bound and omits unmeasured intervals", async (t) => {
  const { page, open } = await setup(t);
  for (const [mode, price] of [
    ["exact", "$1.23"],
    ["upper", "At most $1.23"],
    ["mixed", "About $1.23"],
    ["skew", "At least $1.23"],
  ] as const) {
    await open(mode, "#ticket/item-1/3");
    await page.getByText("Prices read at", { exact: false }).waitFor();
    const text = await page.locator("#panel").innerText();
    assert.equal(await page.getByText("Estimated cost", { exact: true }).count(), 1);
    assert.ok(text.includes(`\n${price} at list prices on 2026-01-01`), text);
    assert.equal(text.includes("Start to last step"), mode !== "skew");
  }
  await open("undated", "#ticket/failed/3");
  await page.getByText("This attempt").waitFor();
  assert.doesNotMatch(await page.locator("#panel").innerText(), /Start to end/);
});

// Why: the shortcut hints are visible at desktop size and must not change the names of controls.
test("open tickets pass accessibility checks in both sizes", async (t) => {
  const { page, open } = await setup(t);
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 840 });
    await open("approval");
    for (const full of [false, true]) {
      if (full) await page.getByRole("button", { name: "Open ticket page" }).click();
      await page.getByRole("button", { name: "Approve & push", exact: true }).waitFor();
      const axe = new AxeBuilder({ page });
      if (full) axe.include(".ticket");
      const { violations } = await axe.analyze();
      assert.deepEqual(
        violations.map(({ id, nodes }) => [id, nodes.map((n) => n.html)]),
        [],
      );
    }
  }
});

// Why: a merge is decided from these names and numbers, and two names can differ in their spaces alone.
test("each file of a change has a header with its name and counts, and its code has line numbers", async (t) => {
  const { page, open } = await setup(t);
  await open("names");
  const headers = page.locator(".patch h3");
  await headers.nth(1).waitFor();
  assert.deepEqual(await headers.locator("b").allInnerTexts(), ["a b", "a  b", "pkg/py.typed "]);
  assert.deepEqual(await headers.nth(0).locator("span").allInnerTexts(), ["+2", "−1"]);
  assert.deepEqual(await headers.nth(1).locator("span").allInnerTexts(), ["+1", "−1"]);
  const rows = await page
    .locator(".patch section")
    .first()
    .locator(".lines > div")
    .evaluateAll((lines) => lines.map((line) => Array.from(line.children, (cell) => cell.textContent)));
  assert.deepEqual(rows, [
    ["", "", "@@ -12,2 +12,3 @@"],
    ["12", "12", " kept"],
    ["13", "", "-old"],
    ["", "13", "+new"],
    ["", "14", "+more"],
  ]);
  // The header doesn't show where such a name ends, so the line of Git stays below it.
  assert.deepEqual(await page.locator(".patch section").nth(2).locator(".code").allInnerTexts(), [
    "diff --git a/pkg/py.typed  b/pkg/py.typed ",
    "new file mode 100644",
  ]);
});

// Why: clicking plain text can leave focus on the dialog itself until the next board update.
test("a poll keeps the reading position after a click in the patch", async (t) => {
  const { page, open } = await setup(t);
  await open("long");
  await page.locator(".patch .lines > div").last().click();
  const top = () => page.locator(".reading").evaluate((el) => el.scrollTop);
  const position = await top();
  assert.ok(position > 500);
  await update(page, "title");
  await page.locator(".ticket h1").filter({ hasText: "Updated title" }).waitFor();
  assert.equal(await top(), position);
});

// Why: a stale history entry and a valid target on an unavailable page must never start ticket polling.
// Why: the buttons are enabled again after a refusal, so an answer out of sight looks as if the press was lost.
test("the answer to a decision comes into sight from the end of a long change", async (t) => {
  const { page, open } = await setup(t);
  await open("refused");
  await page.locator(".patch").getByText("+more text").last().scrollIntoViewIfNeeded();
  const seen = (selector: string) =>
    page.locator(selector).evaluate((node) => {
      const { top, bottom } = node.getBoundingClientRect();
      return bottom > 0 && top < innerHeight;
    });
  assert.equal(await seen(".ticket h1"), false);
  await page.locator('[data-key="a"]').click();
  await page.locator(".modal .primary").click();
  await page.locator(".results > div:not(:has-text('Sending'))").waitFor();
  assert.equal(await seen(".results > div"), true);
});

test("the board reads no ticket for an unavailable address and Back skips repeated links", async (t) => {
  const { page, address } = await setup(t);
  await page.addInitScript(() => history.replaceState({ list: "#overview?peek=item-1&tab=0" }, ""));
  for (const path of ["#missing?peek=item-1&tab=0", "?case=invalid#ticket/item-1/9"]) {
    await page.goto(`${address}/${path}`);
    await page.getByText("Page unavailable").waitFor();
    assert.equal(await page.locator(".ticket").count(), 0);
    const reads = await page.evaluate(() =>
      (window as unknown as { reads: { kind: string }[] }).reads.map((q) => q.kind),
    );
    assert.deepEqual(
      reads.filter((kind) => kind !== "board" && kind !== "projects"),
      [],
    );
  }
  await page.locator('aside a[href="#overview"]').click();
  const inbox = page.locator('aside a[href="#inbox"]');
  await inbox.click();
  await inbox.click();
  await page.goBack();
  await page.locator("header h1").filter({ hasText: "Overview" }).waitFor();
});

// Why: the rail belongs to the full page. Editors, dialogs and the navigation drawer own their keys.
test("full ticket shortcuts follow focus and leave typing and menus alone", async (t) => {
  const { page, open } = await setup(t);
  await open("keys", "#ticket/item-1/0");
  await page.waitForFunction(() => document.title === "TICKET-12 · Factory");
  assert.equal(await page.locator("aside nav .selected,aside nav [aria-current]").count(), 0);
  const rail = page.locator("aside button").first();
  await rail.focus();
  await page.keyboard.press("4");
  await page.getByText("This attempt").waitFor();
  await page.getByLabel("Instruction", { exact: true }).waitFor();
  await rail.focus();
  await page.keyboard.press("i");
  await page.keyboard.type("1ius?");
  assert.equal(await page.getByLabel("Instruction", { exact: true }).inputValue(), "1ius?");
  await rail.focus();
  await page.keyboard.press("?");
  await page.getByText("Ticket shortcuts", { exact: true }).waitFor();
  await page.keyboard.press("1");
  await page.keyboard.press("Escape");
  await page.locator("dialog.modal").waitFor({ state: "detached" });
  await page.setViewportSize({ width: 400, height: 840 });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.locator("dialog.mobile[open]").waitFor();
  await page.keyboard.press("1");
  await page.keyboard.press("Escape");
  await page.locator("dialog.mobile").waitFor({ state: "detached" });
  assert.equal(new URL(page.url()).hash, "#ticket/item-1/3");
  await page.setViewportSize({ width: 1280, height: 840 });
  await rail.waitFor();
  await rail.focus();
  await page.keyboard.press("Escape");
  await page.locator(".ticket").waitFor({ state: "detached" });
});

// Why: a fresh board can still offer the same verb for different work.
test("an open confirmation detects revision, stopped run and cancellation risk changes", async (t) => {
  const { page, open } = await setup(t);
  for (const kind of ["revision", "run", "risk"]) {
    await open(kind === "run" ? "stopped" : kind, "#ticket/item-1/0");
    const name = kind === "run" ? "Resume" : "Cancel run";
    await page.getByRole("button", { name, exact: true }).click();
    const modal = page.locator("dialog.modal");
    const confirm = modal.getByRole("button", { name, exact: true });
    await confirm.waitFor();
    await update(page, kind);
    await modal.getByText(/Work changed or is out of date/).waitFor();
    assert.equal(await confirm.count(), 0);
    assert.deepEqual(await presses(page), []);
  }
});

// Why: the same label can cancel a different revision after a refresh.
test("the palette clears the selection when a run changes under the same name", async (t) => {
  const { page, open } = await setup(t);
  await open("revision", "#ticket/item-1/0");
  await page.getByRole("button", { name: "Cancel run", exact: true }).waitFor();
  await page.keyboard.press("Control+k");
  const field = page.locator(".palette input:focus");
  await field.waitFor();
  const option = page.getByRole("option", { name: "Cancel run…", exact: true });
  await field.fill("Cancel run");
  await option.waitFor();
  assert.ok(await option.isEnabled());
  await option.hover();
  await page.mouse.down();
  await update(page, "revision");
  await page.locator(".palette [role=status]").filter({ hasText: "The list changed. Choose again." }).waitFor();
  // The press began on the row of the earlier revision.
  await page.mouse.up();
  await page.getByLabel("Find a command or ticket").focus();
  assert.ok(await option.isEnabled());
  assert.equal(await field.getAttribute("aria-activedescendant"), null);
  await page.keyboard.press("Enter");
  await page.locator(".palette input:focus").waitFor();
  assert.deepEqual(await presses(page), []);
});
