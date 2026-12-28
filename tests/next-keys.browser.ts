import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { chromium, type Page } from "playwright-core";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import {scenarioSource} from "./scenario-source.ts";
import {sampleBoard,sampleQueue,sampleApprovalDetail,openApproval,DIGEST_B} from "../../tests/examples.ts";
const now=Date.now(), asOf=new Date(now).toISOString();
const board=sampleBoard({asOf});
board.admission={mode:"manual",activeItemIds:["item-1","item-2"],maxOpen:6,draining:false};
board.items[2].ticket.title="Check <b>tags</b>";
const projects={state:"listed",rows:[{projectId:board.projectId,state:"ready",name:"Storefront"},{projectId:"docs",name:"Documentation",state:"ready"}]};
const queue=sampleQueue({at:asOf});
queue.answer.list.tickets[0].key="TICKET-12";
const talk=(revision,runId="writer")=>({"item-1":{writer:{runId,revision},remarks:[]}});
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
 if(what==="run")source.update({talk:talk("1","other")});
 if(what==="gone")source.update({talk:{"item-1":{remarks:[]}}});
 if(what==="writer")source.update({talk:talk("2")});
 if(what==="request")source.update({board:{...board,approvals:[openApproval({scopeDigest:DIGEST_B})]},approvals:{"appr-2":sampleApprovalDetail({scopeDigest:DIGEST_B})}});
 if(what==="old")source.update({board:{...board,asOf:new Date(now-90000).toISOString()}});
 if(what==="out")source.signOut("ABCD-EFGH");
};
export const liveSource=()=>source;
`;

async function setup(t: TestContext) {
  const address = await scenarioPage(t, SOURCE);
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(5000);
  const open = (hash: string) => page.goto(`${address}/?ui=next#${hash}`);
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
  await page.keyboard.press("Control+Enter");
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
  await page.locator("aside a[href='#board']").waitFor();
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
  await page.locator("aside a[href='#board']").waitFor();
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
  await page.getByRole("group", { name: "Projects" }).getByText("Documentation").waitFor();
  const before = requests.length;
  await field.fill("missing text");
  await page.locator(".palette [role=status]").filter({ hasText: "No results" }).waitFor();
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

// Why: even a highlighted action cannot bypass the question or act after its button is lost.
test("the palette opens the real start and decision questions and rechecks eligibility", async (t) => {
  const { page, open, press, presses, change } = await setup(t);
  const search = async (query: string) => {
    await page
      .locator(".ticket [data-command=commands],body:not(:has(.ticket)) header [data-command=commands]")
      .click();
    await page.locator(".palette input:focus").fill(query);
    await page.locator("[role=option][aria-selected=true]").waitFor();
  };
  const palette = page.getByRole("dialog", { name: "Commands" });
  const fetched: string[] = [];
  page.on("request", (r) => fetched.push(r.url()));
  await open("board");
  await page.getByRole("button", { name: "Start TICKET-12", exact: true }).waitFor();
  assert.ok(!fetched.some((url) => /\/next\/(Commands|Results|live|facts)-/.test(url)));
  await search("Start TICKET-12");
  await press("Enter");
  await palette.waitFor({ state: "detached" });
  await page.getByText("Confirm start").waitFor();
  await dismiss(page);
  await open("overview?peek=item-2&tab=2");
  await page.locator('[data-key="a"]').waitFor();
  await search("approve");
  await press("Enter");
  await palette.waitFor({ state: "detached" });
  await page.getByRole("dialog", { name: "Approve & push?" }).waitFor();
  await dismiss(page);
  await search("send back");
  await change("old");
  await page.locator(".palette button:disabled").waitFor();
  await press("Enter");
  assert.equal(await page.locator(".modal textarea").count(), 0);
  await dismiss(page);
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
    await press("Control+Enter");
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

// Why: a writer can disappear altogether when a run ends.
test("plain keys after editor removal wait for a pause or pointer", async (t) => {
  const { page, open, change, press } = await setup(t);
  await page.clock.install();
  await open("ticket/item-1/0");
  for (const resume of ["pause", "pointer"]) {
    if (resume === "pointer") await page.reload();
    const field = page.locator(".instruction textarea");
    await field.click();
    await press("b");
    await change("gone");
    await field.waitFor({ state: "detached" });
    await page.keyboard.type("usy?");
    assert.equal(await page.locator(".modal").count(), 0);
    assert.equal(await page.locator(".ticket").count(), 1);
    await press("Control+k");
    await page.locator(".palette input:focus").waitFor();
    await dismiss(page);
    if (resume === "pause") await page.clock.fastForward(700);
    else await page.locator(".ticket h1").click();
    await press("?");
    await page.locator(".keyGroups").waitFor();
    await dismiss(page);
  }
});

// Why: Escape should let the owner leave the field and still read the ticket.
test("Escape leaves the instruction before it leaves the ticket", async (t) => {
  const { page, open, press } = await setup(t);
  for (const hash of ["ticket/item-1/0", "overview?peek=item-1"]) {
    await open(hash);
    const field = page.locator(".instruction textarea");
    await field.fill("Stay here");
    await press("Escape");
    await page.locator(".ticket h1:focus").waitFor();
    assert.equal(await field.inputValue(), "Stay here");
    await press("Escape");
    await page.locator(".ticket").waitFor({ state: "detached" });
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
    ["y", "system"],
    ["o", "overview"],
    ["b", "board"],
  ] as const) {
    await press("g");
    await press(key);
    await page.waitForURL((url) => url.hash === `#${name}`);
  }
});
