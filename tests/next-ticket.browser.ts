import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { chromium, type Page } from "playwright-core";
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
row.ticket.key="TICKET-12";
if(mode==="questions")board.questions=[1,2].map(sequence=>({
 itemId:"paused",pipelineId:"pipeline",runId:"writer",revision:"1",id:"question-"+sequence,
 sequence,text:"Which file "+sequence+"?",openedAt:at,waitUntil:at,options:[]
}));
board.items.push(itemRow("paused","paused","Paused work","paused"));
board.items.push(itemRow("failed","failed","Failed work","failed"));
board.items.at(-1).status.lastTransitionAt=at;
board.admission={maxOpen:6,activeItemIds:["item-1","item-2","paused"]};
const detail=sampleApprovalDetail();
const change={...detail.change,fileCount:2,lines:[...detail.change.lines,"diff --git a/later.sql b/later.sql","@@ -1 +1 @@","+select 2;"]};
detail.change=mode==="partial"?{...change,leftOut:3,lines:change.lines.slice(0,4)}:change;
if(mode==="binary")detail.change={...change,binaryFiles:1};
if(mode==="different")detail.change={state:"differs"};
if(mode==="blocked")detail.decidable=false;
window.presses=[];
const source=scenarioSource({now,initial:{board,projects:{state:"older",projectIds:["proj-1"]},
 approvals:{"appr-2":detail},usage:{"item-1":sampleUsage},
 reviews:{"item-2":{variant:"answered",answer:"ask_owner",summary:"Check the migration.",reasons:[]}},
 checkpoints:{"item-1":[visit("first","implement","run-item-1",[[2,"Reading <script>"]])]},
 activity:{"run-item-1":sampleActivity([["read_file",0,1]],{runId:"run-item-1",said:{state:"shown",messages:[{sequence:1,at,lines:["<b>plain text</b>"]}]}})},
 talk:{"item-1":{writer:{runId:"run-item-1",revision:"2"},remarks:[]}},
 numbers:{asOf:at,spend:{priceListDate:"2026-01-01",tickets:[{tries:[{itemId:"other",cost:{usd:"99"}},{itemId:"item-1",cost:{usd:"1.23",unpriced:1}}]}]}}},
 intercept:async q=>q.kind==="approval"&&q.whole?{ok:true,at,value:{...detail,change}}:undefined,
 act:async p=>{window.presses.push(p);return mode==="lost"?{state:"unknown"}:{state:"done"}}
});
window.update=kind=>{
 if(kind==="receipt")source.update({receipts:{[window.presses[0].commandId]:{state:"done"}},board:{...board,approvals:[]}});
 if(kind==="old")source.update({board:{...board,asOf:new Date(now-90000).toISOString()}});
 if(kind==="fresh")source.update({board});
 if(kind==="replace")source.update({board:{...board,approvals:[openApproval({scopeDigest:DIGEST_B})]},approvals:{"appr-2":sampleApprovalDetail({scopeDigest:DIGEST_B})}});
};
export const liveSource=()=>source;
`;

async function setup(t: TestContext) {
  const address = await scenarioPage(t, SOURCE);
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const open = async (mode: string, hash = "#overview?peek=item-2&tab=2") => {
    await page.goto(`${address}/?ui=next&case=${mode}${hash}`);
    await page.locator(".ticket h1").waitFor();
  };
  return { page, open, address };
}
const update = (page: Page, kind: string) =>
  page.evaluate((k) => (window as unknown as { update: (s: string) => void }).update(k), kind);
const presses = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { presses: { commandId: string; action: Record<string, string> }[] }).presses,
  );

// Why: the list, document and keyboard position must survive an inspection, even after expanding it.
test("preview ticket routes keep the list, focus and live text on both screens", async (t) => {
  const { page, address } = await setup(t);
  for (const width of [400, 1280]) {
    await page.setViewportSize({ width, height: 620 });
    await page.goto(`${address}/?ui=next#overview`);
    const card = page.locator(".card").first();
    await card.focus();
    const y = await page.evaluate(() => scrollY);
    await page.keyboard.press("Enter");
    await page.locator("dialog.peek h1:focus").waitFor();
    await page.getByText(/Reading <script>/).waitFor();
    assert.equal(await page.getByRole("tab", { name: "Changes" }).count(), 0);
    await page.getByRole("tab", { name: "Live" }).click();
    await page.locator(".live li").filter({ hasText: "Read a file, 0:01" }).waitFor();
    await page.getByText("<b>plain text</b>").waitFor();
    await page.keyboard.press("i");
    await page.keyboard.type("jksa");
    await page.getByRole("button", { name: "Open ticket page" }).click();
    await page.locator(".full h1:focus").waitFor();
    assert.equal(new URL(page.url()).hash, "#ticket/item-1/1");
    await page.getByRole("tab", { name: "Metrics" }).click();
    await page.getByText(/1\.23 at list prices/).waitFor();
    await page.getByText(/Partial estimate/).waitFor();
    assert.match(await page.locator("#panel").innerText(), /12,300/);
    await page.goBack();
    await page.getByText("<b>plain text</b>").waitFor();
    await page.goBack();
    await page.locator(".peek h1:focus").waitFor();
    assert.equal(await page.getByLabel("Instruction", { exact: true }).inputValue(), "jksa");
    await page.keyboard.press("Escape");
    await page.locator(".card:focus").waitFor();
    assert.equal(await page.evaluate(() => scrollY), y);
  }
});

// Why: two questions can have the same ticket address. Close should return to the one that was opened.
test("preview restores the second question in a filtered inbox after reload", async (t) => {
  const { page, address } = await setup(t);
  await page.goto(`${address}/?ui=next&case=questions#inbox?kind=Question`);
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

// Why: even a plausible preview, stale draft or replacement digest is insufficient for a decision.
test("preview approval requires verified whole evidence and keeps file paths out of history", async (t) => {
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
  await page.keyboard.press("j");
  await page.locator("#file-2:focus").waitFor();
  assert.equal(new URL(page.url()).hash, "#overview?peek=item-2&tab=2&request=1&file=2");
  await page.keyboard.press("k");
  await page.locator("#file-1:focus").waitFor();
  const docked = await page.locator('[data-key="s"]').boundingBox();
  assert.ok(docked && docked.height >= 44 && docked.y + docked.height <= 620 && docked.y >= 470);
  await page.keyboard.press("s");
  const reason = page.getByLabel("Your reason");
  assert.equal(await reason.inputValue(), "");
  await reason.fill("Keep both columns.");
  await update(page, "old");
  await page.locator(".dock button").first().waitFor({ state: "detached" });
  await update(page, "fresh");
  await page.locator('[data-key="s"]').click();
  assert.equal(await reason.inputValue(), "Keep both columns.");
  await update(page, "replace");
  await page.getByText("+drop table invoices;").waitFor();
  await page.locator(".requestChanged:focus").waitFor();
  assert.equal(await reason.count(), 0);
  assert.deepEqual(await presses(page), []);
  await page.getByRole("tab", { name: "Activity" }).click();
  await page.getByText(/Check the migration/).waitFor();
});

// Why: a lost answer cannot become a second command or a choice of two other answers.
test("preview repeats the same decision until its receipt takes focus", async (t) => {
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
  await page.getByText("Send your approval again").click();
  await page.getByText("Outcome unknown").waitFor();
  const sent = await presses(page);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], sent[1]);
  assert.equal(sent[0]?.action.digest, DIGEST_A);
  await update(page, "receipt");
  await page
    .locator(".results:focus")
    .getByText(/Approved\./)
    .waitFor();
  assert.equal(await page.locator(".review,.dock [data-key]").count(), 0);
});

// Why: every command must name the reviewed item, agent or revision, including when started from a card.
test("preview sends the owner’s reason and confirms irreversible work", async (t) => {
  const { page, open } = await setup(t);
  for (const kind of ["reject", "send_back", "resume", "cancel", "start", "instruct"]) {
    const id =
      kind === "start"
        ? "failed"
        : kind === "resume"
          ? "paused"
          : kind === "cancel" || kind === "instruct"
            ? "item-1"
            : "item-2";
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
      await page
        .locator(".dock")
        .getByRole("button", { name: names[kind as keyof typeof names] })
        .click();
      if (id === "item-2") {
        assert.ok(await page.locator(".modal .wrap button").first().isDisabled());
        await page.getByLabel("Your reason").fill("Check this.");
      }
      assert.deepEqual(await presses(page), []);
      await page.locator(".modal .row button").first().click();
    }
    await page.locator(".results:focus").waitFor();
    const [sent] = await presses(page);
    assert.equal(sent?.action.kind, kind);
    if (["reject", "send_back", "instruct"].includes(kind)) assert.equal(sent?.action.text, "Check this.");
    if (kind === "instruct") assert.equal(sent?.action.runId, "run-item-1");
    if (kind === "resume" || kind === "cancel") assert.equal(sent?.action.revision, "1");
  }
});
