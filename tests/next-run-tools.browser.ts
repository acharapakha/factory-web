import assert from "node:assert/strict";
import { test } from "node:test";
import { openBrowser } from "./browser.ts";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import {scenarioSource} from "./scenario-source.ts";
import {itemRow, sampleActivity, sampleBoard} from "../../tests/examples.ts";
const now=Date.now();
const asOf=new Date(now).toISOString();
const item=itemRow("item-1","TICKET-12","Check the export","running",{stageId:"implement",phase:"in_turn"});
item.status.tasks.items.push(
 {assignmentId:"task-2",state:"running",run:{runId:"second",phase:"in_turn"}},
 {assignmentId:"task-3",state:"running",run:{runId:"third",phase:"in_turn"}},
 {assignmentId:"task-4",state:"done",run:{runId:"finished",phase:"completed"}}
);
const betweenTurns=new URLSearchParams(location.search).has("idle");
if(betweenTurns)item.status.tasks.items[0].run.phase="idle";
const board={...sampleBoard({asOf,approvals:[]}),items:[item],runTools:!location.search||betweenTurns};
window.opened=[];
const source=scenarioSource({now,initial:{board,projects:{state:"older",projectIds:["proj-1"]},
 activity:{"run-item-1":sampleActivity([],{runId:"run-item-1",asOf})},
 runActions:{
  "run-item-1":betweenTurns?{canOpen:false}:{canOpen:true,attachCommand:"factory --project proj-1 attach 'run-item-1'"},
  second:{canOpen:false,attachCommand:"factory --project proj-1 attach 'second'"},
  third:{canOpen:true,attachHidden:true}
 }},
 act:async({action})=>{
  window.opened.push(action);
  return action.runId==="third"
   ? {state:"done",opened:{editor:"Code",warning:"Keep the editor in restricted mode."}}
   : {state:"refused",code:"open_refused",reason:"The folder is unavailable."};
 }});
Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>{
 if(window.copied)throw new Error("Copy denied");
 window.copied=text;
}}});
window.between=()=>{
 item.status.tasks.items[0].run.phase="idle";
 source.update({board:{...board,asOf:new Date(now+1).toISOString()},activity:{"run-item-1":{...sampleActivity([],{runId:"run-item-1",asOf}),phase:"idle"}}});
};
window.finish=()=>source.update({board:{...board,items:[itemRow("item-1","TICKET-12","Check the export","closed")]}});
export const liveSource=()=>source;
`;

// Why: active runs can offer different controls, and a denied clipboard must still work from the keyboard.
test("ticket tools follow each working agent and leave the exact command selected when copying fails", async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await openBrowser();
  t.after(() => browser.close());
  for (const width of [1280, 400]) {
    const page = await browser.newPage({ viewport: { width, height: 760 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(6000);
    const ticket = page.locator(".ticket");
    const copy = ticket.getByRole("button", { name: "Copy attach command" });
    const open = ticket.getByRole("button", { name: "Open run folder" });
    await page.goto(`${address}/?today#ticket/item-1/0`);
    await ticket.getByText(/Agent 2/).waitFor();
    assert.equal(await copy.or(open).count(), 0);

    await page.goto(`${address}/#ticket/item-1/0`);
    const first = ticket.getByRole("group", { name: "Agent 1 · writer" });
    await first.getByRole("button", { name: "Copy attach command" }).waitFor();
    assert.doesNotMatch(await ticket.innerText(), /read-only|tmux|Ctrl-b/i);
    assert.equal(await copy.count(), 2);
    assert.equal(await open.count(), 2);
    const third = ticket.getByRole("group", { name: "Agent 3" });
    assert.equal(await third.getByRole("button", { name: "Open run folder" }).count(), 1);
    await third.getByText("The board can’t show the attach command without changing it.").waitFor();
    assert.equal(await third.getByRole("button", { name: "Copy attach command" }).count(), 0);
    await page.keyboard.press("Tab");
    assert.ok(await copy.first().evaluate((el) => el === document.activeElement));
    await page.keyboard.press("Enter");
    await first.getByRole("button", { name: "Copied" }).waitFor();
    assert.equal(await page.evaluate("window.copied"), "factory --project proj-1 attach 'run-item-1'");
    await first.getByRole("button", { name: "Copy attach command" }).waitFor();
    await page.keyboard.press("Tab");
    assert.ok(await open.first().evaluate((el) => el === document.activeElement));
    await page.keyboard.press("Space");
    await first.getByText("The folder is unavailable.").waitFor();
    assert.deepEqual(await page.evaluate("window.opened"), [
      { kind: "open_folder", itemId: "item-1", runId: "run-item-1" },
    ]);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    const field = ticket.getByRole("group", { name: "Agent 2" }).getByRole("textbox", { name: "attach command" });
    assert.equal(await field.inputValue(), "factory --project proj-1 attach 'second'");
    assert.ok(
      await field.evaluate(
        (el: HTMLInputElement) =>
          el === document.activeElement &&
          el.readOnly &&
          el.selectionStart === 0 &&
          el.selectionEnd === el.value.length,
      ),
    );
    await third.getByRole("button", { name: "Open run folder" }).click();
    await third.getByText("Opened in Code. Keep the editor in restricted mode.", { exact: true }).waitFor();
    assert.ok(await ticket.locator(".reading").evaluate((el) => el.scrollWidth <= el.clientWidth));
    await page.evaluate("between()");
    await first.getByText("The agent is between turns.", { exact: true }).waitFor();
    assert.equal(await first.getByRole("button", { name: "Copy attach command" }).isDisabled(), true);
    assert.equal(await first.getByRole("button", { name: "Open run folder" }).isDisabled(), true);
    await page.evaluate("finish()");
    await copy.or(open).first().waitFor({ state: "detached" });
    assert.equal(await field.count(), 0);

    await page.goto(`${address}/?idle#ticket/item-1/0`);
    const idle = ticket.getByRole("group").filter({ hasText: "The agent is between turns." });
    for (const name of ["Copy attach command", "Open run folder"]) {
      const button = idle.getByRole("button", { name });
      assert.equal(await button.isDisabled(), true);
      assert.equal(
        await button.getAttribute("aria-describedby"),
        await idle.getByText("The agent is between turns.").getAttribute("id"),
      );
    }
    await page.close();
  }
});
