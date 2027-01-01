import assert from "node:assert/strict";
import { test } from "node:test";
import { openBrowser } from "./browser.ts";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import {scenarioSource} from "./scenario-source.ts";
import {itemRow, sampleBoard} from "../../tests/examples.ts";
const now = Date.now();
const at = new Date(now).toISOString();
const running = itemRow("item-1", "TICKET-12", "Check the export", "running", {stageId:"implement",phase:"in_turn"});
const taken = itemRow("item-1", "TICKET-12", "Check the export", "taken_over");
const handoff = {
  actor:{kind:"owner"}, at, branch:"export-work", pullRequest:{variant:"known",repository:"example/export",number:12,url:"https://example.test/pull/12"},
  folders:[{path:"/kept/export",until:"2099-01-01T00:00:00.000Z",resumeCommand:"cd /kept/export && codex resume sample"}]
};
const board = {...sampleBoard({asOf:at,approvals:[]}),operations:["TakeOverWork"],items:[running]};
const ready = {...board,items:[taken]};
const saved = sessionStorage.getItem("test-handoff");
const source = scenarioSource({
  now,
  initial:{board:saved ? ready : board,takeovers:saved ? {"item-1":{details:handoff}} : {}},
  act: async ({action}) => {
    if (action.kind !== "take_over") throw Error("Unexpected action");
    if (location.search) return {state:"refused",code:"invalid_state",reason:"takeover_pending_shipment",receipt:true};
    await new Promise((resolve) => { window.completeTakeover=resolve; });
    sessionStorage.setItem("test-handoff","saved");
    source.update({board:ready,takeovers:{"item-1":{details:handoff}}});
    return {state:"done"};
  }
});
Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>{window.copied=text;}}});
export const liveSource=()=>source;
`;

// Why: the same confirmation handles the running ticket and its command menu, and the handoff survives navigation.
test("take over from the ticket and read the handoff after reloading", async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await openBrowser();
  t.after(() => browser.close());
  for (const width of [1280, 400]) {
    const page = await browser.newPage({ viewport: { width, height: 760 } });
    page.setDefaultTimeout(5000);
    await page.goto(`${address}/#ticket/item-1/0`);
    const ticket = page.locator(".ticket");
    const action = ticket.getByRole("button", { name: "Take over", exact: true });
    await action.press("Enter");
    const confirm = page.getByRole("dialog", { name: "Take over · TICKET-12?" });
    await confirm.getByText(/stops the agent/i).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /Find or do/ }).press("Enter");
    const search = page.getByRole("combobox");
    await search.fill("take over");
    await page.getByRole("option", { name: "Take over…" }).waitFor();
    await search.press("Enter");
    await confirm.getByRole("button", { name: "Take over" }).press("Enter");
    await ticket.getByText(/Waiting for the factory to hand over/).waitFor();
    assert.equal(await action.isDisabled(), true);
    await page.evaluate("window.completeTakeover()");
    await ticket.getByText("/kept/export", { exact: true }).waitFor();
    await page.reload();
    await ticket.getByText("export-work", { exact: true }).waitFor();
    await ticket.getByText(/Taken over by the owner/).waitFor();
    await ticket.getByRole("link", { name: "Pull request #12" }).waitFor();
    await ticket.getByText("/kept/export", { exact: true }).waitFor();
    await ticket.getByRole("button", { name: "Copy folder" }).press("Enter");
    assert.equal(await page.evaluate("window.copied"), "/kept/export");
    await ticket.getByRole("button", { name: "Copy resume command" }).press("Enter");
    assert.equal(await page.evaluate("window.copied"), "cd /kept/export && codex resume sample");
    assert.ok(await ticket.locator(".reading").evaluate((el) => el.scrollWidth <= el.clientWidth));
    await page.close();
  }
});

// Why: a refused takeover leaves the original ticket and its action available.
test("a refusal shows the factory reason and leaves the ticket open", async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await openBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(`${address}/?refuse#ticket/item-1/0`);
  const action = page.locator(".ticket").getByRole("button", { name: "Take over", exact: true });
  await action.click();
  await page.getByRole("dialog", { name: "Take over · TICKET-12?" }).getByRole("button", { name: "Take over" }).click();
  await page.getByText(/Wait for shipping to finish/).waitFor();
  assert.equal(await action.isEnabled(), true);
  assert.equal(await page.getByText("Taken over", { exact: true }).count(), 0);
});
