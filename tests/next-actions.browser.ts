import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { chromium } from "playwright-core";
import { pressIn } from "../src/actions.ts";
import { DIGEST_A, DIGEST_B } from "./examples.ts";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import {scenarioSource} from "./scenario-source.ts";
import {itemRow, sampleBoard, DIGEST_A, DIGEST_B} from "../../tests/examples.ts";
const now=Date.now(), asOf=new Date(now).toISOString();
const work=itemRow("job","TICKET-12","Try the export","running",{stageId:"implement",phase:"in_turn"});
const study=itemRow("study","TICKET-12","Compare readers","running",{stageId:"brief",phase:"completed"});
study.status.workTypeId="research";
const board={...sampleBoard({asOf,approvals:[]}),items:[work,study],operations:["StopWork","ListHumanSteps","GetHumanStepDetails","HumanReport","GetResearchResult","SubmitDirection"],steps:[{stepId:"step",goal:"Connect account",createdAt:asOf,waitingCount:1}]};
const step={state:"with_human",stepId:"step",revision:"9",instructions:{goal:"Connect account",environment:{kind:"both"},whyHuman:"Needs an owner",removal:"Once only",actions:[{variant:"command",text:"check  account"}],success:["Connected"],failureModes:[],reportBack:"Report the result",missing:[],agentReason:"<b>Try again</b>"}};
const research={variant:"brief",expectedRevision:"1",resultDigest:DIGEST_A,traversalId:"visit",summary:["I recommend the second option","","- it is cheaper"],questions:[["How fast?"]],directions:[["Trace reads"],["Check logs"]]};
window.presses=[];
const source=scenarioSource({now,initial:{board,steps:{step},research:{study:research},projects:{state:"older",projectIds:["proj-1"]}},
 act:async p=>{window.presses.push(p.action);return {state:p.action.kind==="stop"?window.answer??"accepted":"done"}}});
window.change=what=>{
 if(what==="confirm") window.answer="done";
 if(what==="old") board.operations=board.operations.filter(op=>!["StopWork","SubmitDirection","HumanReport"].includes(op));
 if(what==="replacement")work.status.tasks.items[0].run.runId="replacement";
 if(what==="manual")work.status.tasks.items=[{assignmentId:"task",state:"waiting_human_step"}];
 if(what==="slow") window.slow=1500;
 if(what==="reported") board.steps=[];
 if(what==="revision") step.revision="10";
 if(what==="recorded") delete research.expectedRevision;
 if(what==="onward") study.status.stage.stageId="report";
 if(what==="cancelled") {study.status.status="cancelled";delete research.expectedRevision;}
 if(what==="digest") research.resultDigest=DIGEST_B;
 if(what==="checks") {
   work.status.tasks.items=[];
   work.status.stage.stageId="ship";
   work.progress.waitsFor={kind:"checks",reason:"ci_failed:build"};
   work.reason.ciWaitUntil=new Date(now+120000).toISOString();
 }
 if(what==="omitted") {
   work.status.tasks.omitted=1;
   work.progress.waitsFor={kind:"checks"};
 }
 if(what==="stopped") {work.status.tasks.items[0].run.phase="stopped";work.progress.waitsFor={kind:"resume"};}
 source.update(structuredClone({manual:{job:{steps:board.steps}},board:{...board,asOf:new Date().toISOString()},steps:{step},research:{study:research}}));
};
// A real read takes a while. An answer at once would hide what the page does meanwhile.
const read=async(query,signal)=>{const answer=await source.read(query,signal);if(["step","research"].includes(query.kind))await new Promise(done=>setTimeout(done,window.slow??0));return answer;};
export const liveSource=()=>({...source,read});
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

test("a failed check stays in progress and a stopped run resumes from its ticket", async (t) => {
  const expected = { kind: "resume", itemId: "job", runId: "run-job", revision: "1" };
  const { page, presses, change, open, fits, confirm } = await setup(t, expected);
  for (const width of [1280, 400]) {
    await open(width, "");
    await change("checks");
    const card = page.locator(".card").filter({ hasText: "Try the export" });
    const wait = card.getByText("A check on the pull request failed: build.", { exact: true });
    await wait.waitFor();
    assert.doesNotMatch(await card.innerText(), /No agent is at work|rerun|UTC/);
    assert.ok(await wait.evaluate((e) => e.clientHeight < 2 * Number.parseFloat(getComputedStyle(e).lineHeight)));
    assert.equal(await page.locator(".need").filter({ hasText: "Try the export" }).count(), 0);
    await fits();
    // A record that is left out doesn't make a normal wait longer. The ticket and the tooltip name what is unknown.
    await change("omitted");
    await card.getByText("Waiting for the checks on the pull request.", { exact: true }).waitFor();
    assert.equal(await card.locator(".agentWork").count(), 1);
    assert.doesNotMatch(await card.locator(".face, .agentWork").first().innerText(), /unknown|Next/);
    assert.match((await card.locator('[role="tooltip"]').textContent()) ?? "", /at work is unknown/);
    await card.click();
    await page
      .locator(".ticket")
      .getByText(/at work is unknown/)
      .waitFor();
    await open(width, "");
    await change("checks");
    // What the card leaves out stands on the ticket.
    await card.click();
    await page
      .locator(".ticket")
      .getByText(/may rerun the check once/)
      .waitFor();
    await open(width, "");
    await change("stopped");
    await card.getByText("Stopped", { exact: true }).waitFor();
    await page.getByRole("link", { name: "View inbox" }).click();
    await page.getByRole("heading", { name: "Inbox" }).waitFor();
    await page.locator(".need").filter({ hasText: "Compare readers" }).waitFor();
    assert.equal(await page.locator(".need").filter({ hasText: "Try the export" }).count(), 0);
    await page.goBack();
    await card.click();
    const ticket = page.locator(".ticket");
    await ticket.getByText("Stopped", { exact: true }).waitFor();
    await ticket.getByRole("button", { name: "Cancel run" }).waitFor();
    await fits();
    await ticket.getByRole("button", { name: "Resume" }).click();
    assert.deepEqual(await presses(), []);
    await confirm("Resume").click();
    await page
      .locator(".results")
      .getByText(/goes on/)
      .waitFor();
    assert.deepEqual(await presses(), [expected]);
  }
});

// Why: another set of instructions must invalidate the confirmation before any report goes out.
test("Inbox reports only the manual step revision that was read", async (t) => {
  const expected = { kind: "report", stepId: "step", revision: "10", outcome: "unsure" };
  const { page, presses, change, button, confirm, open, fits } = await setup(t, expected);
  for (const width of [1280, 400]) {
    await open(width, "inbox");
    const chunk = Promise.withResolvers<void>();
    await page.route(
      "**/next/Manual-*.js",
      async (route) => {
        await chunk.promise;
        await route.continue();
      },
      { times: 1 },
    );
    await page.getByRole("button", { name: /Connect account/ }).click();
    const status = await page.locator("dialog .loadingStatus").elementHandle();
    chunk.resolve();
    await page.locator("code").filter({ hasText: "check  account" }).first().waitFor();
    assert.ok(await status.evaluate((node) => node.isConnected));
    await page.getByText(/<b>Try again/).waitFor();
    await button("Done").click();
    await change("revision");
    await page.getByText(/Revision 10/).waitFor();
    assert.deepEqual(await presses(), []);
    // Why: a renewal must not take the focus or swallow the press.
    await change("slow");
    await button("Unsure").focus();
    await change("renewed");
    await page.waitForTimeout(300);
    assert.equal(await button("Unsure").evaluate((e) => e === document.activeElement), true);
    await page.keyboard.press("Enter");
    await fits();
    await confirm("Report unsure").click();
    await page
      .getByText(/Reported.*unsure/i)
      .first()
      .waitFor();
    assert.deepEqual(await presses(), [expected]);
    await change("reported");
    await page.getByText(/no longer waits/).waitFor();
    assert.equal(
      await page
        .locator("dialog.modal")
        .getByText(/terminal/)
        .count(),
      0,
    );
    await open(width, "inbox");
    await page.getByRole("button", { name: /Connect account/ }).click();
    await change("old");
    await page
      .getByText(/report.*terminal/i)
      .first()
      .waitFor();
    assert.equal(await button("Failed").count(), 0);
    await open(width, "agents?peek=job");
    await page.locator(".ticket").getByRole("button", { name: "Stop agent" }).waitFor();
    await change("manual");
    await page.locator(".ticket code").filter({ hasText: "check  account" }).waitFor();
    await button("Failed").click();
    await confirm("Report failed").click();
    await page
      .locator(".ticket .results")
      .getByText(/Reported.*failed/i)
      .waitFor();
    assert.deepEqual(await presses(), [{ ...expected, revision: "9", outcome: "failed" }]);
    await change("reported");
    await page
      .locator(".ticket")
      .getByText(/No step waits/)
      .waitFor();
    assert.equal(
      await page
        .locator(".ticket")
        .getByText(/terminal/)
        .count(),
      0,
    );
  }
});

// Why: the same number in a replacement brief can mean something entirely different.
test("a ticket shows the recommendation and resets a selection on a new digest", async (t) => {
  const expected = {
    kind: "direction",
    itemId: "study",
    traversalId: "visit",
    revision: "1",
    digest: DIGEST_A,
    choice: "2",
  };
  const { page, presses, change, button, confirm, open, fits } = await setup(t, expected);
  for (const width of [1280, 400]) {
    await open(width, "inbox");
    const row = page.locator("a.need").filter({ hasText: "Compare readers" });
    await row.click();
    await page.getByText(/I recommend the second option/).waitFor();
    await page.getByRole("button", { name: /Trace reads/ }).click();
    await button("Start report").click();
    await page.locator("dialog.modal").waitFor();
    await change("digest");
    await page.locator("dialog.modal").waitFor({ state: "detached" });
    assert.deepEqual(await presses(), []);
    const option = page.getByRole("button", { name: /Check logs/ });
    await change("slow");
    await option.focus();
    await change("renewed");
    await page.waitForTimeout(300);
    assert.equal(await option.evaluate((e) => e === document.activeElement), true);
    await page.keyboard.press("Enter");
    // The lines of the agent's text stay lines.
    assert.match(await page.locator(".ticket .words").first().innerText(), /option\n\n- it is cheaper/);
    await fits();
    await button("Start report").click();
    await confirm("Start report").click();
    await page
      .locator(".ticket .results")
      .getByText(/Direction 2/)
      .waitFor();
    assert.deepEqual(await presses(), [{ ...expected, digest: DIGEST_B }]);
    for (const next of ["recorded", "onward"]) {
      await change(next);
      await page.locator(".ticket").getByText("No direction is due now.").waitFor();
      assert.equal(
        await page
          .locator(".ticket")
          .getByText(/terminal/)
          .count(),
        0,
      );
    }
    // Research that ended at its brief keeps that stage, and a new page remembers no press.
    await open(width, "ticket/study");
    await button("Decline research").waitFor();
    await change("cancelled");
    await page.getByText("No direction is due now.").waitFor();
    await open(width, "inbox");
    await row.click();
    await button("Decline research").waitFor();
    await change("old");
    await page
      .locator(".ticket")
      .getByText(/direction.*terminal/i)
      .first()
      .waitFor();
    assert.equal(await button("Start report").count(), 0);
  }
});
