import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Page } from "playwright-core";
import { openBrowser } from "./browser.ts";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import {scenarioSource} from "./scenario-source.ts";
import {sampleBoard,sampleQueue,sampleApprovalDetail,openApproval,DIGEST_B} from "../../tests/examples.ts";
const now=Date.now(), asOf=new Date(now).toISOString();
const board=sampleBoard({asOf});
board.admission={mode:"manual",activeItemIds:["item-1","item-2"],maxOpen:6,draining:false};
board.items[2].ticket.title="Start <b>tags</b> 12";
const projects={state:"listed",rows:[{projectId:board.projectId,state:"ready",name:"Storefront"},{projectId:"docs",name:"Docs",state:"paused"}]};
const queue=sampleQueue({at:asOf});
const talk=(revision,runId="writer")=>({"item-1":{writer:{runId,revision},remarks:[]}});
if (mode==="stop") {
  board.items[0].ticket.key="TICKET-12";
  board.operations=["StopWork"];
} else if (mode==="approval") board.items[1].ticket.key="TICKET-12";
else queue.answer.list.tickets[0].key="TICKET-12";
let delay=false, answer;
window.presses=[];
const source=scenarioSource({now,initial:{board,queue,projects,talk:talk("1"),approvals:{"appr-2":sampleApprovalDetail()}},
 act:async p=>{
   window.presses.push(p);
   if(delay) return new Promise(resolve=>{answer=resolve});
   return {state:"done"}
 }
});
window.change=what=>{
 if(what==="delay")delay=true;
 if(what==="lost")answer({state:"unknown"});
 if(what==="delivered"){
   source.update({talk:talk("2")},false);
   answer({state:"done"});
 }
 if(what==="receipt")source.update({receipts:{[window.presses[0].commandId]:{state:"done"}}});
 if(what==="second"){
   const next=structuredClone(board);
   const tasks=next.items[0].status.tasks.items;
   tasks.push({...tasks[0],assignmentId:"second",run:{...tasks[0].run,runId:"second"}});
   source.update({board:next});
 }
 if(what==="run")source.update({talk:talk("1","other")});
 if(what==="gone")source.update({talk:{"item-1":{remarks:[]}}});
 if(what==="unreadable")source.update({talk:{}});
 if(what==="back")source.update({talk:talk("1"),board});
 if(what==="item")source.update({board:{...board,items:board.items.filter(i=>i.status.itemId!=="item-1")}});
 if(what==="undecided")source.update({board:{...board,approvals:[]}});
 if(what==="noInbox")source.update({board:{...board,approvals:null}});
 if(what==="writer")source.update({talk:talk("2")});
 if(what==="request")source.update({board:{...board,approvals:[openApproval({scopeDigest:DIGEST_B})]},approvals:{"appr-2":sampleApprovalDetail({scopeDigest:DIGEST_B})}});
 if(what==="old")source.update({board:{...board,asOf:new Date(now-90000).toISOString()}});
 if(what==="out")source.signOut("ABCD-EFGH");
};
export const liveSource=()=>source;
`;

async function setup(t: TestContext, mode: "stop" | "approval" | "" = "") {
  const address = await scenarioPage(t, `const mode = ${JSON.stringify(mode)};\n${SOURCE}`);
  const browser = await openBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(5000);
  const open = (hash: string) => page.goto(`${address}/#${hash}`);
  const press = (key: string) => page.keyboard.press(key);
  const change = (what: string) =>
    page.evaluate((value) => (window as unknown as { change(v: string): void }).change(value), what);
  const presses = () => page.evaluate(() => (window as unknown as { presses: unknown[] }).presses);
  return { page, open, press, change, presses };
}

async function dismiss(page: Page, selector = "dialog.modal") {
  await page.keyboard.press("Escape");
  await page.locator(selector).waitFor({ state: "detached" });
}

// Why: changing the answer, leaving a peek and replacing the commit are three different operations.
test("reasons belong to one answer and follow only an explicit transfer", async (t) => {
  const { page, open, change, presses } = await setup(t);
  await open("overview");
  const review = page.locator("a.need").first();
  await review.click();
  const send = page.locator('[data-key="s"]');
  const reason = page.getByLabel("Your reason");
  await send.click();
  await reason.fill("Keep <b>both</b>");
  await dismiss(page);
  await page.getByText("Reject", { exact: true }).click();
  assert.equal(await reason.inputValue(), "");
  await reason.fill("Wrong approach");
  await dismiss(page);
  await dismiss(page, "dialog.peek");
  await review.click();
  await send.click();
  assert.equal(await reason.inputValue(), "Keep <b>both</b>");
  await change("request");
  await page
    .locator(".modal")
    .getByText(/The request changed/)
    .waitFor();
  await dismiss(page);
  await send.click();
  assert.equal(await reason.inputValue(), "");
  await page.getByText("Use earlier draft").click();
  assert.equal(await reason.inputValue(), "Keep <b>both</b>");
  await page.getByText("Discard draft").click();
  assert.equal(await reason.inputValue(), "");
  assert.deepEqual(await presses(), []);
});

// Why: even a new revision of the same writer must not inherit the instruction.
test("an instruction survives navigation and clears on delivery and session loss", async (t) => {
  const { page, open, change } = await setup(t);
  await open("overview");
  const row = page.locator(".cards a").first();
  const field = page.getByLabel("Instruction", { exact: true });
  await row.click();
  await field.fill("Read this first");
  await page.getByLabel("Close peek").click();
  await page.locator(".peek").waitFor({ state: "detached" });
  await row.click();
  assert.equal(await field.inputValue(), "Read this first");
  await change("writer");
  await page.getByText("Use earlier draft").waitFor();
  assert.equal(await field.inputValue(), "Read this first");
  await page.getByText("Use earlier draft").click();
  assert.equal(await field.inputValue(), "Read this first");
  await page.locator(".instruction textarea:focus").waitFor();
  await page.locator("[data-send]").click();
  await page.waitForFunction(() => document.querySelector("textarea")?.value === "");
  await field.fill("Private");
  await change("out");
  await page.getByLabel("One-time code").fill("ABCD-EFGH");
  await page.getByRole("button", { name: "Sign in" }).click();
  assert.equal(await field.inputValue(), "");
});

// Why: losing a chunk should leave the parent usable without a reload.
test("a failed ticket or tab keeps its surroundings and focuses the recovery notice", async (t) => {
  const { page, open } = await setup(t);
  for (const chunk of ["Changes", "Ticket"]) {
    await page.route(`**/next/${chunk}-*.js`, (route) => route.abort());
    await open("overview");
    await page.reload();
    await page.locator("a.need").first().click();
    await page.locator(".warning h2:focus").waitFor();
    await page.getByText("Reload", { exact: true }).waitFor();
    if (chunk === "Changes") {
      await page.getByRole("tab", { name: "Activity" }).click();
      await page.locator("#panel").waitFor();
      assert.equal(await page.getByText("Reload", { exact: true }).count(), 0);
    } else {
      await dismiss(page);
      await page.locator("a.need:focus").waitFor();
    }
  }
});

// Why: the same key can move, navigate, type or belong to an open question.
test("keyboard commands and help follow the visible controls", async (t) => {
  const { page, open, press, presses } = await setup(t);
  await open("overview");
  await page.locator("aside nav a[href='#board']").waitFor();
  await page.getByRole("button", { name: "Project · Storefront" }).click();
  await page.locator(".choices:popover-open").waitFor();
  await press("?");
  assert.equal(await page.locator(".modal").count(), 0);
  await press("Escape");
  await page.locator(".choices:popover-open").waitFor({ state: "detached" });
  await press("g");
  await press("b");
  const search = page.getByLabel("Search tickets");
  await search.waitFor();
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "/", shiftKey: true })));
  await page.locator("input[type=search]:focus").waitFor();
  await page.keyboard.type("gai?");
  assert.equal(await search.inputValue(), "gai?");
  await search.fill("");
  await open("ticket/item-2/2");
  await page.locator('[data-key="a"]').waitFor();
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "a", isComposing: true })));
  assert.equal(await page.locator(".modal").count(), 0);
  await press("?");
  await page.locator(".keyGroups").getByText("Approve & push…").waitFor();
  assert.equal(await page.locator(".keyGroups").getByText("Live").count(), 0);
  await dismiss(page);
  await press("a");
  await page.getByText("Approve & push?", { exact: true }).waitFor();
  await press("Control+Enter");
  await press("s");
  assert.deepEqual(await presses(), []);
  await dismiss(page);
  await press("1");
  await page.locator("#tab0[aria-selected=true]").waitFor();
  await press("?");
  await page.locator(".keyGroups").waitFor();
  assert.equal(await page.locator(".keyGroups").getByText("Approve & push…").count(), 0);
  await dismiss(page);
  await press("a");
  assert.equal(await page.locator(".modal").count(), 0);
});

// Why: suggestions are local, escaped text. A keyboard selection and a click open the same place.
test("commands group loaded destinations, move, announce and restore focus", async (t) => {
  const { page, open, press } = await setup(t);
  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  const response = await open("overview");
  assert.match(response?.headers()["content-security-policy"] ?? "", /font-src 'self'/);
  await page.locator("aside nav a[href='#board']").waitFor();
  assert.ok(!requests.some((r) => r.includes("/Commands-")));
  const origin = page.locator("a.need").first();
  await origin.focus();
  await press("Control+k");
  const field = page.getByRole("combobox", { name: "Find a command or ticket" });
  await page.locator(".palette input:focus").waitFor();
  const active = () => field.getAttribute("aria-activedescendant");
  const first = await active();
  assert.ok(first);
  await press("ArrowUp");
  assert.notEqual(await active(), first);
  await press("ArrowDown");
  assert.equal(await active(), first);
  await page
    .getByRole("group", { name: "Needs you" })
    .getByText(/Drop the old audit/)
    .waitFor();
  await page
    .getByRole("group", { name: "At work" })
    .getByText(/Keep export fast/)
    .waitFor();
  assert.equal(await page.getByRole("group", { name: "Projects" }).count(), 0);
  const before = requests.length;
  await field.fill("missing text");
  await page.locator(".palette [role=status]").filter({ hasText: "Nothing matches. Try a ticket" }).waitFor();
  assert.equal(await active(), null);
  await field.fill("<b>tags");
  await page.getByRole("option", { name: /<b>tags/ }).waitFor();
  assert.equal(await page.locator(".palette b").count(), 0);
  assert.equal(requests.length, before);
  await dismiss(page);
  await page.locator("a.need:focus").waitFor();
  await press("Meta+k");
  await page.locator(".palette input:focus").waitFor();
  await field.fill("Keep export");
  await press("Enter");
  await page.locator("dialog.modal").waitFor({ state: "detached" });
  await page.locator(".full h1:focus").waitFor();
  assert.equal(new URL(page.url()).hash, "#ticket/item-1/0");
});

// Why: a ticket without an attempt has no page of its own, so the board's question must open and nothing may be sent.
test("the palette opens the real start question", async (t) => {
  const { page, open, press, presses, change } = await setup(t);
  const fetched: string[] = [];
  page.on("request", (r) => fetched.push(r.url()));
  await open("board");
  await page.getByRole("button", { name: "Start TICKET-12", exact: true }).waitFor();
  assert.ok(!fetched.some((url) => /\/next\/(Commands|Results|live|facts)-/.test(url)));
  const field = page.locator(".palette input:focus");
  const question = page.getByRole("dialog", { name: "Start TICKET-12?" });
  for (const hash of ["#overview", "#board"]) {
    await page.locator(`aside a[href="${hash}"]`).first().click();
    await press("Control+k");
    await field.fill("12 start");
    await press("Enter");
    await question.getByText("Confirm start").waitFor();
    assert.equal(new URL(page.url()).hash, "#board?list=1&q=TICKET-12");
    await page.goBack();
    await question.waitFor({ state: "detached" });
    assert.equal(new URL(page.url()).hash, hash);
  }
  await press("Control+k");
  await field.fill("12 start");
  const start = page.getByRole("option", { name: "Start…", exact: true });
  await start.waitFor();
  await change("old");
  await start.waitFor({ state: "detached" });
  assert.equal(await field.getAttribute("aria-activedescendant"), null);
  await press("Enter");
  await field.waitFor();
  assert.deepEqual(await presses(), []);
});

// Why: the owner reads the change before deciding. Naming the decision must not make it.
test("12 approve opens Changes, then focuses Approve without asking or sending", async (t) => {
  const { page, open, press, presses } = await setup(t, "approval");
  await open("board");
  await page.getByLabel("Search tickets").waitFor();
  const review = async () => {
    await press("Control+k");
    await page.locator(".palette input:focus").fill("12 approve");
    await page.getByRole("option", { name: "Review the change…" }).waitFor();
    await press("Enter");
    await page.locator(".palette").waitFor({ state: "detached" });
  };
  await review();
  await page.getByRole("tab", { name: "Changes", selected: true }).waitFor();
  await page.locator('[data-key="a"]').waitFor();
  assert.equal(await page.locator("dialog.modal").count(), 0);
  assert.deepEqual(await presses(), []);
  await review();
  await page.locator('[data-key="a"]:focus').waitFor();
  assert.equal(await page.locator("dialog.modal").count(), 0);
  assert.deepEqual(await presses(), []);
});

// Why: the rest of the word starts with a shortcut. It must still be written for the original conversation.
test("typing across a writer change stays in the same field until explicit reuse", async (t) => {
  const { page, open, change, press, presses } = await setup(t);
  await open("ticket/item-1/0");
  for (const kind of ["writer", "run"]) {
    if (kind === "run") await page.reload();
    const field = page.locator(".instruction textarea");
    await field.click();
    const original = await field.elementHandle();
    const url = page.url();
    await page.keyboard.type("Please ");
    await change(kind);
    await page.getByText("Use earlier draft").waitFor();
    await page.keyboard.type("use it");
    assert.ok(await original.evaluate((el) => el === document.activeElement));
    assert.equal(await field.inputValue(), "Please use it");
    assert.equal(page.url(), url);
    assert.equal(await page.locator(".modal").count(), 0);
    assert.ok(await page.locator("[data-send]").isDisabled());
    await press("Control+Enter");
    assert.deepEqual(await presses(), []);
    await page.getByText("Use earlier draft").click();
    await page.locator("[data-send]").click();
    await page.getByText(/Recorded/).waitFor();
    assert.partialDeepStrictEqual(await presses(), [
      {
        action: {
          text: "Please use it",
          revision: kind === "run" ? "1" : "2",
          runId: kind === "run" ? "other" : "writer",
        },
      },
    ]);
  }
});

// Why: even a replacement with the same approval ID has to be read and chosen separately.
test("a replacement request keeps the open reason and never takes the rest of its word", async (t) => {
  const { page, open, change, presses } = await setup(t);
  await open("ticket/item-2/2");
  const url = page.url();
  const send = page.locator('[data-key="s"]');
  await send.click();
  const reason = page.getByLabel("Your reason");
  await reason.focus();
  const original = await reason.elementHandle();
  await page.keyboard.type("Fix the te");
  await change("request");
  await page.getByText("+drop table invoices;").waitFor();
  await page.keyboard.type("sts for export");
  assert.ok(await original.evaluate((el) => el === document.activeElement));
  assert.equal(page.url(), url);
  assert.equal(await page.locator("dialog.modal").count(), 1);
  assert.equal(await page.locator(".modal .primary").count(), 0);
  assert.equal(await reason.inputValue(), "Fix the tests for export");
  await dismiss(page);
  await send.click();
  assert.equal(await reason.inputValue(), "");
  await page.getByText("Use earlier draft").click();
  assert.equal(await reason.inputValue(), "Fix the tests for export");
  assert.deepEqual(await presses(), []);
});

// Why: delivery can refresh the writer during a second instruction.
test("a second instruction survives delivery and a new revision together", async (t) => {
  const { page, open, change, presses } = await setup(t);
  await open("ticket/item-1/0");
  const field = page.locator(".instruction textarea");
  await change("delay");
  await field.fill("First");
  await page.locator("[data-send]").click();
  await page.getByText(/Sending your instruction/).waitFor();
  await field.fill("Second instr");
  await change("delivered");
  await page.getByText(/Recorded/).waitFor();
  await page.getByText("Use earlier draft").waitFor();
  await page.keyboard.type("uction");
  assert.equal(await field.inputValue(), "Second instruction");
  assert.ok(await field.evaluate((el) => el === document.activeElement));
  assert.ok(await page.locator("[data-send]").isDisabled());
  await page.getByText("Use earlier draft").click();
  assert.equal(await field.inputValue(), "Second instruction");
  assert.ok(await page.locator("[data-send]").isEnabled());
  assert.equal((await presses()).length, 1);
});

// Why: an unknown answer is still an open press, even after the writer changes.
test("sending and unknown instructions cannot be reused before a late receipt", async (t) => {
  const { page, open, change, presses } = await setup(t);
  await open("ticket/item-1/0");
  const field = page.locator(".instruction textarea");
  await change("delay");
  await field.fill("Do it once");
  await page.locator("[data-send]").click();
  await page.getByText(/Sending your instruction/).waitFor();
  await field.focus();
  await change("writer");
  await page.getByText(/Waiting for delivery/).waitFor();
  const reuse = page.getByText("Use earlier draft");
  assert.equal(await reuse.count(), 0);
  await page.getByText("Edit current draft").click();
  await change("lost");
  await page.getByText("Outcome unknown").waitFor();
  assert.equal(await reuse.count(), 0);
  await change("receipt");
  await page.getByText(/Recorded/).waitFor();
  assert.equal(await reuse.count(), 0);
  assert.equal(await field.inputValue(), "");
  assert.ok(await page.locator("[data-send]").isDisabled());
  assert.equal((await presses()).length, 1);
});

// Why: the confirmation of an earlier press must not take a new draft, also one with the same words.
test("a late confirmation keeps a new instruction with the same words", async (t) => {
  const { page, open, change, presses } = await setup(t);
  await open("ticket/item-1/0");
  const field = page.locator(".instruction textarea");
  await change("delay");
  await field.fill("Run the checks");
  await page.locator("[data-send]").click();
  await page.getByText(/Sending your instruction/).waitFor();
  await change("lost");
  await page.getByText("Outcome unknown").waitFor();
  await page.getByText("Discard draft", { exact: true }).click();
  assert.equal(await field.inputValue(), "");
  await field.fill("Run the checks");
  await change("receipt");
  await page.getByText(/Recorded/).waitFor();
  assert.equal(await field.inputValue(), "Run the checks");
  assert.equal((await presses()).length, 1);
});

// Why: after "Stop waiting" the field still holds the words, and the factory may have carried them out already.
test("a stopped instruction stays named beside the field until it is dismissed", async (t) => {
  const { page, open, change, presses } = await setup(t);
  await open("overview");
  const row = page.locator(".cards a").first();
  const field = page.locator(".instruction textarea");
  const send = page.locator("[data-send]:enabled");
  const notice = page.locator(".dock .composer .warning").filter({ hasText: "may already have this instruction" });
  // The peek slides in. Its place is measured below.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const stopWaiting = async () => {
    await change("lost");
    await page.getByRole("button", { name: "Stop waiting for it" }).click();
  };
  await row.click();
  await change("delay");
  await field.fill("Do it once");
  await send.click();
  await page.getByText(/Sending your instruction/).waitFor();
  await stopWaiting();
  for (const reopen of [false, true]) {
    if (reopen) {
      await page.getByLabel("Close peek").click();
      await page.locator(".peek").waitFor({ state: "detached" });
      await row.click();
    }
    await notice.getByText("Do it once", { exact: true }).waitFor();
    assert.equal(await field.inputValue(), "Do it once");
    await send.waitFor();
  }
  await page.setViewportSize({ width: 400, height: 800 });
  const above = await notice.boundingBox();
  const under = await field.boundingBox();
  assert.ok(above && under && above.x >= 0 && above.x + above.width <= 400 && above.y + above.height <= under.y);
  await send.click();
  await page.getByText(/Sending your instruction/).waitFor();
  assert.equal((await presses()).length, 2);
  await stopWaiting();
  await notice.nth(1).waitFor();
  await notice.first().getByRole("button", { name: "Dismiss" }).click();
  await page.locator(".ticket h1:focus").waitFor();
  assert.equal(await notice.count(), 1);
  await change("out");
  await page.getByLabel("One-time code").fill("ABCD-EFGH");
  await page.getByRole("button", { name: "Sign in" }).click();
  await field.waitFor();
  assert.equal(await notice.count(), 0);
});

// Why: beginning a fresh draft must neither hide nor overwrite the earlier one.
test("an earlier draft remains visible beside new text", async (t) => {
  const { page, open, change } = await setup(t);
  await open("overview");
  const row = page.locator(".cards a").first();
  const field = page.locator(".instruction textarea");
  await row.click();
  await field.fill("Earlier");
  await page.getByLabel("Close peek").click();
  await page.locator(".peek").waitFor({ state: "detached" });
  await change("writer");
  await row.click();
  const reuse = page.getByText("Use earlier draft");
  await reuse.waitFor();
  await field.fill("N");
  assert.ok(await reuse.isVisible());
  assert.ok(await reuse.isDisabled());
  await page.getByText("Discard draft", { exact: true }).click();
  await reuse.click();
  assert.equal(await field.inputValue(), "Earlier");
});

// Why: a stop in the middle of a sentence is ordinary, and so is one failed read. Neither may turn words into keys.
test("an instruction keeps its field when the conversation goes, also after a pause", async (t) => {
  const { page, open, change, press, presses } = await setup(t);
  await page.clock.install();
  await open("ticket/item-1/0");
  const field = page.locator(".instruction textarea");
  const url = page.url();
  for (const [what, says] of [
    ["unreadable", "can’t be read right now"],
    ["gone", "No agent takes instructions here now"],
  ] as const) {
    await field.fill("");
    await page.keyboard.type("Please ");
    await change(what);
    await page.locator(".dock").getByText(says).waitFor();
    await page.clock.fastForward(5000);
    await page.keyboard.type("use it");
    assert.equal(await field.inputValue(), "Please use it");
    assert.equal(page.url(), url);
    assert.ok(await page.locator("[data-send]").isDisabled());
    await change("back");
    await page.locator("[data-send]:enabled").waitFor();
    assert.equal(await field.inputValue(), "Please use it");
  }
  await change("gone");
  await page.locator(".dock").getByText("No agent takes").waitFor();
  await page.getByText("Discard draft", { exact: true }).click();
  await field.waitFor({ state: "detached" });
  await page.locator(".ticket h1:focus").waitFor();
  await press("?");
  await page.locator(".keyGroups").waitFor();
  assert.deepEqual(await presses(), []);
});

// Why: the reason's question can lose its request in three ways. Its words must stay in sight and unsent in each.
test("a reason keeps its field when the board is old, the inbox fails or the request is decided", async (t) => {
  const { page, open, change, press, presses } = await setup(t);
  await page.clock.install();
  const reason = page.getByLabel("Your reason");
  for (const what of ["old", "noInbox", "undecided"]) {
    await open("ticket/item-2/2");
    await page.reload();
    const url = page.url();
    await page.locator('[data-key="s"]').click();
    await reason.focus();
    await page.keyboard.type("Fix ");
    await change(what);
    await page.locator(".modal .primary").waitFor({ state: "detached" });
    await page.clock.fastForward(5000);
    await page.keyboard.type("use sts");
    assert.equal(await reason.inputValue(), "Fix use sts", what);
    assert.equal(page.url(), url);
    await press("Control+Enter");
    await change("back");
    await page.locator(".modal .primary:enabled").waitFor();
    assert.equal(await reason.inputValue(), "Fix use sts", what);
  }
  assert.deepEqual(await presses(), []);
});

// Why: many forms send with these keys. Here they must neither send nor turn the next words into commands.
test("Ctrl+Enter sends nothing and leaves the owner in the field", async (t) => {
  const { page, open, press, presses } = await setup(t);
  await open("ticket/item-1/0");
  const field = page.locator(".instruction textarea");
  const url = page.url();
  await field.fill("First ");
  for (const keys of ["Control+Enter", "Meta+Enter"]) await press(keys);
  await page.keyboard.type("use this");
  assert.equal(await field.inputValue(), "First use this");
  assert.equal(page.url(), url);
  assert.deepEqual(await presses(), []);
});

// Why: Escape closes the reason on purpose. The next key is meant for the ticket.
test("keys work at once after Escape closes a reason", async (t) => {
  const { page, open, press } = await setup(t);
  await page.clock.install();
  await open("ticket/item-2/2");
  await page.locator('[data-key="s"]').click();
  await page.getByLabel("Your reason").focus();
  // With the clock stopped, no gap in typing can end the wait.
  await page.clock.pauseAt(Date.now() + 60_000);
  await page.keyboard.type("Fix");
  await dismiss(page);
  await press("?");
  await page.getByRole("dialog", { name: "Ticket shortcuts" }).waitFor();
});

// Why: a field that was only visited holds no words of the earlier conversation.
test("an empty instruction field follows the present conversation", async (t) => {
  const { page, open, change } = await setup(t);
  await open("ticket/item-1/0");
  const field = page.locator(".instruction textarea");
  await field.click();
  await change("run");
  await page.keyboard.type("Hello");
  await page.locator("[data-send]:enabled").waitFor();
  assert.equal(await page.getByText("Edit current draft").count(), 0);
});

// Why: on a phone the three choices stood side by side, one letter per line.
test("the choices about an earlier draft are readable on a phone", async (t) => {
  const { page, open, change } = await setup(t);
  await page.setViewportSize({ width: 400, height: 800 });
  await open("ticket/item-1/0");
  await page.locator(".instruction textarea").fill("Please");
  await change("writer");
  await page.getByText("Use earlier draft").waitFor();
  const buttons = await page
    .locator(".dock .warning button")
    .evaluateAll((all) =>
      all.map((b) => ({ height: b.getBoundingClientRect().height, right: b.getBoundingClientRect().right })),
    );
  assert.equal(buttons.length, 3);
  for (const { height, right } of buttons) assert.ok(height >= 44 && height < 60 && right <= 400, `${height} ${right}`);
});

// Why: an item can leave the board with its field. The rest of the word isn't a command, but every other key works.
test("letters after a lost field wait for a pause or pointer, and other keys don't", async (t) => {
  const { page, open, change, press } = await setup(t);
  await page.clock.install();
  await open("ticket/item-1/0");
  for (const resume of ["pause", "pointer", "Tab"]) {
    if (resume !== "pause") await page.reload();
    const field = page.locator(".instruction textarea");
    await field.click();
    await press("b");
    await change("item");
    await field.waitFor({ state: "detached" });
    await page.keyboard.type("usy?");
    assert.equal(await page.locator(".modal").count(), 0);
    assert.equal(await page.locator(".ticket").count(), 1);
    if (resume === "pause") await page.clock.fastForward(700);
    else if (resume === "pointer") await page.locator(".ticket h1").click();
    else {
      const before = await page.evaluateHandle(() => document.activeElement);
      await press("Tab");
      assert.ok(await before.evaluate((node) => node !== document.activeElement));
    }
    await press("?");
    await page.locator(".keyGroups").waitFor();
    await dismiss(page);
  }
});

// Why: the palette's own field closes with every choice. The keys right after it belong to what it opened.
test("keys work at once after a choice in the palette", async (t) => {
  const { page, open, press } = await setup(t);
  await page.clock.install();
  await open("board");
  await page.getByRole("button", { name: "Start TICKET-12", exact: true }).waitFor();
  const choose = async (query: string) => {
    await press("Control+k");
    await page.locator(".palette input:focus").fill(query);
    await press("Enter");
    await page.locator(".palette").waitFor({ state: "detached" });
  };
  await choose("Start TICKET-12");
  await page.getByText("Confirm start").waitFor();
  const before = await page.evaluateHandle(() => document.activeElement);
  await press("Tab");
  assert.ok(await before.evaluate((node) => node !== document.activeElement));
  await dismiss(page);
  await choose("Overview");
  await page.locator("a.need").first().waitFor();
  // The page takes the focus in the frame after it opens. A key within that frame is faster than any hand.
  await page.locator("header h1:focus").waitFor();
  await press("j");
  assert.ok(await page.evaluate(() => document.activeElement?.matches("main a")));
  // Help also contains the word, and must not stand before the page.
  await choose("Board");
  await page.waitForURL((url) => url.hash === "#board");
  assert.equal(await page.locator(".keyGroups").count(), 0);
});

// Why: Escape should let the owner leave the field and still read the ticket.
test("Escape leaves the instruction before it leaves the ticket", async (t) => {
  const { page, open, press } = await setup(t);
  for (const hash of ["ticket/item-1/0", "overview?peek=item-1", "settings/project?peek=item-1"]) {
    await open(hash);
    const field = page.locator(".instruction textarea");
    await field.fill("Stay here");
    await press("Escape");
    await page.locator(".ticket h1:focus").waitFor();
    assert.equal(await field.inputValue(), "Stay here");
    await press("Escape");
    await page.locator(".ticket").waitFor({ state: "detached" });
    if (hash.includes("?peek")) assert.equal(new URL(page.url()).hash, `#${hash.split("?")[0]}`);
  }
});

// Why: collapsing the rail changes layout only.
test("a collapsed sidebar keeps Go to help and page keys", async (t) => {
  const { page, open, press } = await setup(t);
  await open("board");
  await page.getByLabel("Search tickets").waitFor();
  await page.getByLabel("Collapse sidebar").click();
  await page.locator("aside").waitFor({ state: "hidden" });
  await press("?");
  await page.locator(".keyGroups").getByText("Go to").waitFor();
  await dismiss(page);
  for (const [key, name] of [
    ["i", "inbox"],
    ["a", "agents"],
    ["s", "settings"],
    ["o", "overview"],
    ["n", "analytics"],
    ["b", "board"],
  ] as const) {
    await press("g");
    await press(key);
    await page.waitForURL((url) => url.hash.split("?")[0] === `#${name}`);
  }
  await press("Control+k");
  await page.locator(".palette input:focus").waitFor();
  const field = page.locator(".palette input:focus");
  assert.equal(await page.getByRole("group", { name: "Pages" }).count(), 0);
  for (const name of ["Overview", "Inbox", "Board", "Agents", "Analytics", "Settings"]) {
    await field.fill(name);
    await page.getByRole("group", { name: "Pages" }).getByText(name, { exact: true }).waitFor();
  }
});

// Why: the board has no Stop button for this run. Choosing it must still ask on the right ticket.
test("stop search opens the existing question without stopping work", async (t) => {
  const { page, open, press, presses } = await setup(t, "stop");
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 800 });
    await open("board");
    const button = page.getByRole("button", { name: /^Find or do/ });
    await page.getByLabel("Search tickets").waitFor({ state: width === 400 ? "attached" : "visible" });
    assert.equal(await button.locator("kbd").isVisible(), width === 1280);
    await button.click();
    const palette = page.getByRole("dialog", { name: "Find or do" });
    await palette.waitFor();
    const field = palette.locator("input:focus");
    const results = palette.getByRole("listbox", { name: "Matches" });
    const stop = results.getByRole("option", { name: "Stop agent…" });
    await field.fill("stop");
    await results.getByRole("group", { name: "TICKET-12 · Keep export fast" }).getByRole("option").waitFor();
    assert.equal(await results.getByRole("option").count(), 1);
    await field.fill("stop missing");
    await palette.getByText("No tickets match this command right now.").waitFor();
    await field.fill("stop export");
    await stop.waitFor();
    assert.equal(await stop.getAttribute("aria-selected"), "true");
    if (width === 400) assert.ok(await stop.evaluate((el) => el.clientHeight >= 44));
    assert.ok(await page.locator(".palette").evaluate((el) => el.scrollWidth <= el.clientWidth));
    await press("Enter");
    await page
      .getByRole("dialog", { name: "Stop agent · TICKET-12?" })
      .getByText(/run-item-1/)
      .waitFor();
    assert.equal(new URL(page.url()).hash, "#ticket/item-1/0");
    assert.deepEqual(await presses(), []);
    await dismiss(page);
    await page.locator(".ticket .commandButton").click();
    await page.locator(".modal").getByText("TICKET-12", { exact: true }).waitFor();
    await page.locator(".palette input:focus").fill("12 s");
    await press("Enter");
    await page.locator(".palette input:focus").waitFor();
    await press("ArrowDown");
    await page.getByRole("option", { name: "Tell the agent…", selected: true }).waitFor();
    await press("Enter");
    await page.locator(".instruction textarea:focus").waitFor();
    assert.deepEqual(await presses(), []);
  }
});

// Why: a ticket's conversation can load after the words are typed, and then they fit two actions.
test("only a row chosen with the arrows stays picked when another one fits too", async (t) => {
  const { page, open, press, change, presses } = await setup(t, "stop");
  await open("ticket/item-1/0");
  await page.locator(".instruction textarea").waitFor();
  await change("gone");
  await page.locator(".instruction textarea").waitFor({ state: "detached" });
  await press("Control+k");
  const field = page.locator(".palette input:focus");
  const stop = page.getByRole("option", { name: "Stop agent…", selected: true });
  const tell = page.getByRole("option", { name: "Tell the agent…" });
  await field.fill("12 s");
  await stop.waitFor();
  await change("back");
  await tell.waitFor();
  assert.equal(await field.getAttribute("aria-activedescendant"), null);
  await press("Enter");
  await field.waitFor();
  await change("gone");
  await tell.waitFor({ state: "detached" });
  await press("ArrowDown");
  await stop.waitFor();
  await change("back");
  await tell.waitFor();
  await stop.waitFor();
  assert.deepEqual(await presses(), []);
});

test("12 stop loses its selection when a second agent starts", async (t) => {
  const { page, open, press, change, presses } = await setup(t, "stop");
  await open("board");
  await page.getByLabel("Search tickets").waitFor();
  await press("Control+k");
  const field = page.locator(".palette input:focus");
  await field.fill("12 stop");
  await page.getByRole("option", { name: "Stop agent…", selected: true }).waitFor();
  await change("second");
  await page.getByRole("option", { name: "Stop agent · second…" }).waitFor();
  assert.equal(await page.getByRole("option", { name: /^Stop agent/ }).count(), 2);
  assert.equal(await field.getAttribute("aria-activedescendant"), null);
  await press("Enter");
  await field.waitFor();
  assert.equal(new URL(page.url()).hash, "#board");
  assert.deepEqual(await presses(), []);
});

// Why: the ticket may still be loading when the owner leaves and returns.
test("a delayed stop choice is forgotten on leaving the ticket", async (t) => {
  const { page, open, press, presses } = await setup(t, "stop");
  const ticket = Promise.withResolvers<void>();
  await page.route("**/next/Ticket-*.js", async (route) => {
    await ticket.promise;
    await route.continue();
  });
  await open("board");
  await page.getByLabel("Search tickets").waitFor();
  await press("Control+k");
  await page.locator(".palette input:focus").fill("12 stop");
  await press("Enter");
  await page.getByRole("status").filter({ hasText: "Loading…" }).waitFor();
  await page.goBack();
  await page.getByLabel("Search tickets").waitFor();
  ticket.resolve();
  await page.goForward();
  await page.locator(".ticket").getByRole("button", { name: "Stop agent" }).waitFor();
  assert.equal(await page.locator("dialog.modal").count(), 0);
  assert.deepEqual(await presses(), []);
});
