import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { chromium } from "playwright-core";
import { pressIn } from "../src/actions.ts";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import {scenarioSource} from "./scenario-source.ts";
import {itemRow, sampleBoard} from "../../tests/examples.ts";
const now=Date.now(), asOf=new Date(now).toISOString();
const work=itemRow("job","TICKET-12","Try the export","running",{stageId:"implement",phase:"in_turn"});
const board={...sampleBoard({asOf,approvals:[]}),items:[work],operations:["StopWork"]};
window.presses=[];
const source=scenarioSource({now,initial:{board,projects:{state:"older",projectIds:["proj-1"]}},
 act:async p=>{window.presses.push(p.action);return {state:window.answer??"accepted"}}});
window.change=what=>{
 if(what==="confirm") window.answer="done";
 if(what==="old") board.operations=board.operations.filter(op=>op!=="StopWork");
 if(what==="replacement")work.status.tasks.items[0].run.runId="replacement";
 if(what==="stopped") {work.status.tasks.items[0].run.phase="stopped";work.progress.waitsFor={kind:"resume"};}
 source.update(structuredClone({board:{...board,asOf:new Date().toISOString()}}));
};
export const liveSource=()=>source;
`;
interface Scenario {
  presses: object[];
  change(what: string): void;
}

async function setup(t: TestContext, expected: object) {
  // Exercise the same server boundary the scenario source replaces.
  assert.deepEqual(pressIn({ commandId: "id", ...expected })?.action, expected);
  const address = await scenarioPage(t, SOURCE);
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(5000);
  const presses = () => page.evaluate(() => (window as unknown as Scenario).presses);
  const change = (what: string) => page.evaluate((w) => (window as unknown as Scenario).change(w), what);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const confirm = (name: string) => page.locator("dialog.modal").last().getByRole("button", { name, exact: true });
  let visit = 0;
  async function open(width: number, hash: string) {
    await page.setViewportSize({ width, height: 840 });
    // An address that differs only behind the # would keep the old page and what it was told.
    await page.goto(`${address}/?visit=${visit++}#${hash}`);
  }
  const fits = async () =>
    assert.ok(
      await page.evaluate(() =>
        [document.documentElement, ...document.querySelectorAll("dialog[open]")].every(
          (e) => e.scrollWidth <= e.clientWidth + 1,
        ),
      ),
    );
  return { page, presses, change, button, confirm, open, fits };
}

// Why: stopping one worker must leave the ticket resumable and must never silently become cancellation.
test("Agents confirms one stop, waits for the factory and keeps Resume", async (t) => {
  const expected = { kind: "stop", itemId: "job", runId: "run-job" };
  const { page, presses, change, button, confirm, open, fits } = await setup(t, expected);
  for (const width of [1280, 400]) {
    await open(width, "agents");
    await button("Stop agent").click();
    await page
      .locator("dialog.modal")
      .getByText(/run-job/)
      .waitFor();
    assert.deepEqual(await presses(), []);
    await fits();
    await confirm("Stop agent").click();
    await page
      .locator(".results")
      .getByText(/Stopping/)
      .waitFor();
    assert.deepEqual(await presses(), [expected]);
    await change("stopped");
    await button("Resume").waitFor();
    await page.locator(".wait a").filter({ hasText: "Try the export" }).click();
    await page.locator(".ticket").getByRole("button", { name: "Resume" }).waitFor();
    await page.locator(".ticket").getByRole("button", { name: "Close peek" }).click();
    await page.goto(`${page.url().split("#")[0]}&again#agents`);
    await change("confirm");
    await button("Stop agent").click();
    await confirm("Stop agent").click();
    await page
      .locator(".results")
      .getByText(/confirmed/)
      .waitFor();
    await change("still at work");
    await page.locator(".worker").getByText("Stopping…").waitFor();
    assert.equal(await button("Stop agent").count(), 0);
    await page.goto(`${page.url().split("#")[0]}&more#agents`);
    await button("Stop agent").click();
    await change("replacement");
    await page.locator("dialog.modal").waitFor({ state: "detached" });
    assert.deepEqual(await presses(), []);
    await change("old");
    await page
      .getByText(/stop.*terminal/i)
      .first()
      .waitFor();
    assert.equal(await button("Stop agent").count(), 0);
  }
});
