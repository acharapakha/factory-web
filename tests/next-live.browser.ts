import assert from "node:assert/strict";
import { test } from "node:test";
import { AxeBuilder } from "@axe-core/playwright";
import { openBrowser } from "./browser.ts";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import {scenarioSource} from "./scenario-source.ts";
import {itemRow, sampleActivity, sampleBoard, visit} from "../../tests/examples.ts";
const now=Date.now();
const at=new Date(now).toISOString();
const item=itemRow("item-1","TICKET-12","Keep export fast","running",{stageId:"implement",phase:"in_turn"});
const source=scenarioSource({now,initial:{
 board:{...sampleBoard({asOf:at}),items:[item],approvals:[]},
 projects:{state:"older",projectIds:["proj-1"]},
 checkpoints:{"item-1":[visit("v1","implement","run-item-1",[[1,"Checking the <b>export</b>",["Measure again"]]],undefined,now)]},
 talk:{"item-1":{writer:{runId:"run-item-1",revision:"2"},remarks:[]}}
}});
const message=(sequence,...lines)=>({sequence,lines,cut:sequence===5,at:new Date(now-60000+sequence*1000).toISOString()});
let messages=Array.from({length:48},(_,i)=>message(i+1,i===4?"<b>plain text</b>"+"x".repeat(300):"Line "+(i+1)+(i%10===0?" sample":"")));
function show(said,turn=1,calls=[["read_file",2,3],["checkpoint",4,5]]){
 const activity=sampleActivity(calls,{runId:"run-item-1",startedAt:new Date(now-60000).toISOString(),asOf:at,turn,said});
 source.update({activity:{"run-item-1":activity}},false);
}
const text=()=>show({state:"text",messages,omitted:true});
text();
window.text=text;
window.command=failed=>show({state:"text",messages,omitted:true},1,[failed?["run",2,3,"error"]:["run",2]]);
window.more=()=>{
 const n=messages.at(-1).sequence+1;
 messages=[...messages.slice(messages.length<48?0:1),message(n,"Line "+n+" sample","and another")];
 text();
};
window.change=state=>{
 if(state==="earlier")show({state:"none",messages:[],omitted:false,earlierTurn:1},2);
 else if(state==="long")show({state:"text",messages:Array.from({length:30},(_,i)=>message(i+1,"A reply "+(i+1)+" of the turn")),omitted:false},2);
 else if(state==="new")show({state:"text",messages:[message(1,"New turn")],omitted:false},2);
 else show(state==="missing"?null:{state,omitted:false,messages:[]});
};
export const liveSource=()=>source;
`;

const COMMAND_SOURCE = SOURCE.replace(
  "export const liveSource=()=>source;",
  `
let snapshot = null;
let startedAt = at;
let commandTurn = 1;
let supported = true;
let fails = false;
let reads = 0;
const read = source.read;
source.read = (query, signal) => {
  if (query.kind !== "run-command") return read(query, signal);
  reads++;
  return Promise.resolve(fails
    ? {ok:false,problem:"no_answer"}
    : {ok:true,at:new Date().toISOString(),value:supported ? {turn:commandTurn,snapshot} : {unsupported:true}});
};
window.commandReads = () => reads;
window.commandState = (state) => {
  fails = state === "failed";
  supported = state !== "older";
  if (state === "failed" || state === "older") return;
  if (state === "next-turn") {
    commandTurn = 2;
    window.change("new");
  }
  const next = state === "next" || state === "next-turn";
  if (state === "empty" || state === "first") startedAt = new Date(Date.now() - 58500).toISOString();
  else if (next) startedAt = new Date(Date.now() + commandTurn * 1000).toISOString();
  snapshot = state === "none" ? null : {
    startedAt,
    idleMs: state === "cut" ? 75000 : 0,
    view: state === "withheld" || state === "unavailable" ? {variant:state} : {
      variant:"visible",
      command:next ? "pnpm lint" : "pnpm test --filter sample",
      lines:next ? ["Lint started"] : state === "empty" || state === "empty-ended" ? [] : state === "first" ? ["<b>First suite</b>"]
        : state === "growing" ? ["<b>First suite</b>", "More tests running"] : ["Second suite passed"],
      cut:state === "cut",
      partial:state === "cut"
    },
    end:state === "ended" || state === "empty-ended" ? {reason:"exited",exitCode:1,durationMs:65000} : null
  };
};
export const liveSource=()=>source;
`,
);

// Why: the latest command should stay readable, including when its text rolls away or a read fails.
test("Live shows the latest command and explains missing output", async (t) => {
  const address = await scenarioPage(t, COMMAND_SOURCE);
  const browser = await openBrowser();
  t.after(() => browser.close());
  for (const width of [1280, 400]) {
    const context = await browser.newContext({ viewport: { width, height: 680 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    await page.goto(`${address}/#ticket/item-1/0`);
    await page.getByRole("tab", { name: /Live/ }).waitFor();
    assert.equal(await page.evaluate("commandReads()"), 0);
    await page.getByRole("tab", { name: /Live/ }).click();
    const command = page.getByRole("region", { name: "Latest command" });
    await command.getByText("No command observed yet.").waitFor();
    const change = (state: string) => page.evaluate(`commandState(${JSON.stringify(state)})`);
    const waitReads = async (count = 1) => {
      const before = await page.evaluate<number>("commandReads()");
      await page.waitForFunction(
        ([from, delta]) =>
          ((window as Window & { commandReads?: () => number }).commandReads?.() ?? 0) >= (from ?? 0) + (delta ?? 1),
        [before, count],
      );
    };
    const status = command.locator(".row span");
    const line = command.locator("pre");
    const heading = command.locator("bdi");
    await change("empty");
    await command.getByText("No output yet.").waitFor();
    await command.getByText("pnpm test --filter sample").waitFor();
    await command.getByText(/^Running for 5[89]s$/).waitFor();
    await heading.selectText();
    await command.getByText("Command display paused while text is selected.").waitFor();
    const emptyRunning = await status.innerText();
    await change("ended");
    await waitReads(1);
    assert.equal(await page.evaluate(() => getSelection()?.toString()), "pnpm test --filter sample");
    assert.equal(await status.innerText(), emptyRunning);
    assert.equal(await command.getByText("No output yet.").count(), 1);
    assert.equal(await command.getByText("The command printed no output.").count(), 0);
    await page.evaluate(() => getSelection()?.removeAllRanges());
    await command.getByText("Second suite passed").waitFor();
    await command.getByText("Exited with code 1 · 1m 5s").waitFor();
    await change("empty-ended");
    await command.getByText("The command printed no output.").waitFor();
    await change("first");
    await command.getByText("<b>First suite</b>", { exact: true }).waitFor();
    await command.getByText("Last output 0s ago.").waitFor();
    const firstRunning = await status.innerText();
    assert.match(firstRunning, /^Running for 5[89]s$/);
    assert.equal(await command.locator("[aria-live], [role=log], [role=status], [role=timer], output").count(), 0);
    const agentOutput = page.getByRole("region", { name: "Agent output" });
    const rect = (locator: typeof line) =>
      locator.evaluate((el) => {
        const { top, left, width, height } = el.getBoundingClientRect();
        return [top, left, width, height];
      });
    const geometry = () => Promise.all([rect(heading), rect(status), rect(line), rect(agentOutput)]);
    await page.locator(".ticket h1").selectText();
    const beforeTick = await geometry();
    await command.getByText(/^Running for 1m \d+s$/).waitFor();
    await command.getByText(/^Last output [1-9]\d*s ago\.$/).waitFor();
    assert.deepEqual(await geometry(), beforeTick);
    assert.equal(await page.evaluate(() => getSelection()?.toString()), "Keep export fast");
    await page.evaluate(() => getSelection()?.removeAllRanges());
    assert.deepEqual(
      (await new AxeBuilder({ page }).include(".ticket").analyze()).violations.map(({ id }) => id),
      [],
    );
    await change("growing");
    await command.getByText(/More tests running/).waitFor();
    await command.getByText("Last output 0s ago.").waitFor();
    const selectedDuration = await status.evaluate((el) => {
      const node = el.firstChild;
      const text = node?.textContent ?? "";
      if (!node || !text.startsWith("Running for ")) throw new Error("Missing running duration text.");
      const range = document.createRange();
      range.setStart(node, "Running for ".length);
      range.setEnd(node, text.length);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
      return text.slice("Running for ".length);
    });
    await command.getByText("Command display paused while text is selected.").waitFor();
    const frozenStatus = await status.innerText();
    const frozenAge = await command.locator(".liveAt").innerText();
    await waitReads(2);
    assert.equal(await page.evaluate(() => getSelection()?.toString()), selectedDuration);
    assert.equal(await status.innerText(), frozenStatus);
    assert.equal(await command.locator(".liveAt").innerText(), frozenAge);
    await page.evaluate(() => getSelection()?.removeAllRanges());
    await command.getByText(/^Last output [1-9]\d*s ago\.$/).waitFor();
    assert.notEqual(await status.innerText(), frozenStatus);
    await line.evaluate((el) => {
      const node = el.firstChild;
      if (!node) throw new Error("The command output has no text to select.");
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, "<b>First suite</b>".length);
      getSelection()?.addRange(range);
    });
    await command.getByText("Command display paused while text is selected.").waitFor();
    const pausedStatus = await status.innerText();
    await change("cut");
    await waitReads(1);
    assert.equal(await status.innerText(), pausedStatus);
    assert.equal(await page.evaluate(() => getSelection()?.toString()), "<b>First suite</b>");
    assert.equal(await command.locator("b,a").count(), 0);
    await page.evaluate(() => getSelection()?.removeAllRanges());
    await command.getByText("Second suite passed").waitFor();
    await command.getByText("Idle for 1m 15s").waitFor();
    await command.getByText("Earlier output was cut.").waitFor();
    await command.getByText("Last line is incomplete.").waitFor();
    await change("growing");
    await command.getByText("More tests running").waitFor();
    await command.getByText("Last output 0s ago.").waitFor();
    await heading.selectText();
    await command.getByText("Command display paused while text is selected.").waitFor();
    const heldFirstStatus = await status.innerText();
    const heldFirstAge = await command.locator(".liveAt").innerText();
    await change("next");
    await waitReads(1);
    await change("failed");
    await waitReads(2);
    assert.equal(await page.evaluate(() => getSelection()?.toString()), "pnpm test --filter sample");
    assert.equal(await status.innerText(), heldFirstStatus);
    assert.equal(await command.locator(".liveAt").innerText(), heldFirstAge);
    assert.equal(await command.getByText(/Last read/).count(), 0);
    await page.evaluate(() => getSelection()?.removeAllRanges());
    await command.getByText("pnpm lint").waitFor();
    await command.getByText("Lint started").waitFor();
    await command.getByText(/^Running for .* at last read$/).waitFor();
    await command.getByText(/^Last output .* before last read\.$/).waitFor();
    await command.getByText(/^Last read [1-9]\d*s ago\.$/).waitFor();
    const stoppedStatus = await status.innerText();
    const stoppedOutputAge = await command.locator(".liveAt").innerText();
    await waitReads(2);
    await command.getByText(/^Last read [2-9]\d*s ago\.$/).waitFor();
    assert.equal(await status.innerText(), stoppedStatus);
    assert.equal(await command.locator(".liveAt").innerText(), stoppedOutputAge);
    await page.getByRole("tab", { name: /Activity/ }).click();
    await command.waitFor({ state: "detached" });
    await page.getByRole("tab", { name: /Live/ }).click();
    await command.getByText("Lint started").waitFor();
    assert.equal(await status.innerText(), stoppedStatus);
    assert.equal(await command.locator(".liveAt").innerText(), stoppedOutputAge);
    await command.getByText(/^Last read [2-9]\d*s ago\.$/).waitFor();
    await change("growing");
    await command.getByText("More tests running").waitFor();
    await command.getByText(/^Running for \d+[ms][ \dms]*$/).waitFor();
    await command.getByText(/^Last output [1-9]\d*s ago\.$/).waitFor();
    await page.getByRole("tab", { name: /Activity/ }).click();
    await command.waitFor({ state: "detached" });
    await page.getByRole("tab", { name: /Live/ }).click();
    await command.getByText(/^Last output [1-9]\d*s ago\.$/).waitFor();
    assert.equal(await command.getByText(/No new output/).count(), 0);
    assert.equal(await command.getByText("More tests running").count(), 1);
    assert.equal(await page.getByRole("region", { name: "Agent output" }).count(), 1);
    await change("ended");
    await command.getByText("Exited with code 1 · 1m 5s").waitFor();
    await line.selectText();
    for (const state of ["next", "next-turn"]) {
      const reads = await page.evaluate<number>("commandReads()");
      await change(state);
      await page.waitForFunction(
        (before) => ((window as Window & { commandReads?: () => number }).commandReads?.() ?? 0) > before + 1,
        reads,
      );
      if (state === "next-turn")
        await page
          .getByRole("region", { name: "Agent output" })
          .getByText(/New turn/)
          .waitFor();
      assert.equal(await page.evaluate(() => getSelection()?.toString()), "Second suite passed");
      assert.equal(await command.getByText("pnpm test --filter sample").count(), 1);
      assert.equal(await command.getByText("Exited with code 1 · 1m 5s").count(), 1);
    }
    await page.evaluate(() => getSelection()?.removeAllRanges());
    await command.getByText("pnpm lint").waitFor();
    await command.getByText("Lint started").waitFor();
    await line.selectText();
    for (const [state, words] of [
      ["withheld", "Command and output are withheld."],
      ["unavailable", "Command and output couldn't be checked."],
    ] as const) {
      await change(state);
      await command.getByText(words, { exact: true }).waitFor();
      assert.equal(await line.count(), 0);
    }
    const unavailableDuration = await status.evaluate((el) => {
      const node = el.firstChild;
      const text = node?.textContent ?? "";
      if (!node || !text.startsWith("Running for ")) throw new Error("Missing unavailable duration text.");
      const range = document.createRange();
      range.setStart(node, "Running for ".length);
      range.setEnd(node, text.length);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
      return text.slice("Running for ".length);
    });
    await command.getByText("Command display paused while text is selected.").waitFor();
    const pausedUnavailable = await status.innerText();
    await waitReads(2);
    assert.equal(await page.evaluate(() => getSelection()?.toString()), unavailableDuration);
    assert.equal(await status.innerText(), pausedUnavailable);
    await page.evaluate(() => getSelection()?.removeAllRanges());
    await waitReads(1);
    assert.notEqual(await status.innerText(), pausedUnavailable);
    await change("growing");
    await command.getByText("More tests running").waitFor();
    await heading.selectText();
    await command.getByText("Command display paused while text is selected.").waitFor();
    await change("withheld");
    await command.getByText("Command and output are withheld.", { exact: true }).waitFor();
    assert.equal(await line.count(), 0);
    assert.equal(await command.getByText("pnpm test --filter sample").count(), 0);
    await page.evaluate(() => getSelection()?.removeAllRanges());
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    const hiddenReads = await page.evaluate("commandReads()");
    await change("empty");
    // Give the scheduled read a chance to fire while the document is hidden.
    await page.waitForTimeout(1100);
    assert.equal(await page.evaluate("commandReads()"), hiddenReads);
    await page.evaluate(() => {
      Reflect.deleteProperty(document, "hidden");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await command.getByText("No output yet.").waitFor();
    await change("older");
    await command.waitFor({ state: "hidden" });
    await context.close();
  }
});

// Why: the current hit and reading position must survive a moving window, including above a phone's instruction field.
test("Live follows output, keeps a search hit and counts lines until the reader returns", async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await openBrowser();
  t.after(() => browser.close());
  for (const width of [1280, 400]) {
    const page = await browser.newPage({ viewport: { width, height: 680 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(6000);
    await page.goto(address + (width === 400 ? "/#overview?peek=item-1&tab=1" : "/#ticket/item-1/1"));
    const panel = page.locator(".ticket").getByRole("tabpanel");
    await panel.getByText(/Read a file/).waitFor();
    const search = panel.getByRole("searchbox", { name: "Search output" });
    assert.equal(await search.count(), 1);
    const box = panel.getByRole("region", { name: "Agent output" });
    const end = () => box.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 2);
    assert.ok(await end());
    // On opening, the newest line stands above the instruction field.
    assert.ok(
      await box.evaluate(
        (el) =>
          el.getBoundingClientRect().bottom <= (document.querySelector(".dock")?.getBoundingClientRect().top ?? 0),
      ),
    );
    await page.evaluate("more()");
    await box.getByText(/Line 49 sample/).waitFor();
    assert.ok(await end());
    assert.equal(await box.locator("b,a,img").count(), 0);
    assert.match(await box.innerText(), /<b>plain text<\/b>/);
    assert.match(await box.innerText(), /cut short/);
    assert.match(await panel.innerText(), /missing here/);
    assert.ok(await box.evaluate((el) => el.scrollWidth <= el.clientWidth));
    assert.ok(await page.locator(".reading").evaluate((el) => el.scrollWidth <= el.clientWidth));
    await search.fill("sample");
    const current = box.locator('mark[aria-current="true"]');
    const selected = () => current.evaluate((el) => el.closest("li")?.textContent);
    await panel.getByText("5 of 5").waitFor();
    await panel.getByRole("button", { name: "Next hit" }).click();
    assert.match((await selected()) ?? "", /Line 11 /);
    await panel.getByRole("button", { name: "Previous hit" }).click();
    await search.press("Shift+Enter");
    await search.press("Shift+Enter");
    assert.match((await selected()) ?? "", /Line 31 /);
    const offset = () =>
      current.evaluate(
        (el) => el.getBoundingClientRect().top - (el.closest("section")?.getBoundingClientRect().top ?? 0),
      );
    const top = await offset();
    assert.ok(top > 0 && top < (await box.evaluate((el) => el.clientHeight)));
    await page.evaluate("more()");
    await panel.getByText("3 of 6").waitFor();
    assert.match((await selected()) ?? "", /Line 31 /);
    assert.ok(Math.abs((await offset()) - top) < 2);
    assert.ok(!page.url().includes("sample"));
    // One failed read keeps the text, the hit and its place, and says that the text is old.
    await page.evaluate('change("missing")');
    await panel.getByText("how it was before").waitFor();
    await page.evaluate("text()");
    await panel.getByText("how it was before").waitFor({ state: "hidden" });
    await panel.getByText("3 of 6").waitFor();
    assert.ok(Math.abs((await offset()) - top) < 2);
    // A hit on the last screen stays in sight too.
    await search.fill("Line 50");
    await panel.getByText("1 of 1").waitFor();
    const last = await offset();
    await page.evaluate("for(let i=0;i<12;i++)more()");
    await box.getByText(/Line 62 sample/).waitFor();
    assert.ok(Math.abs((await offset()) - last) < 2);
    await search.fill("");
    await panel.getByRole("button", { name: /Jump to latest/ }).click();
    await box.evaluate((el) => {
      el.scrollTop = 100;
    });
    await panel.getByRole("button", { name: /Jump to latest/ }).waitFor();
    await page.evaluate("change('missing')");
    await panel.getByText("how it was before").waitFor();
    assert.equal(await box.evaluate((el) => el.scrollTop), 100);
    await page.evaluate("more()");
    const jump = panel.getByRole("button", { name: /Jump to latest/ });
    await jump.getByText(/2 new lines/).waitFor();
    await jump.click();
    assert.ok(await end());
    await jump.waitFor({ state: "hidden" });
    await page.evaluate("more()");
    await box.getByText(/Line 64 sample/).waitFor();
    assert.ok(await end());
    const field = page.getByRole("textbox", { name: "Instruction", exact: true });
    await field.fill("Check the next line");
    await page.locator(".reading").evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    assert.ok(
      await field.evaluate(
        (el) => el.getBoundingClientRect().top >= 0 && el.getBoundingClientRect().bottom <= innerHeight,
      ),
    );
    if (width === 400) {
      await page.setViewportSize({ width, height: 360 });
      assert.ok(await field.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight));
      await page.setViewportSize({ width, height: 680 });
    }
    for (const [state, note] of [
      ["withheld", "is withheld"],
      ["unavailable", "couldn't be checked"],
      ["missing", "can't be read"],
      ["earlier", "earlier turn"],
      ["new", "New turn"],
    ] as const) {
      await page.evaluate(`change("${state}")`);
      await panel.getByText(note).waitFor();
      assert.doesNotMatch(await box.innerText(), /sample/);
    }
    assert.equal(await field.inputValue(), "Check the next line");
    // A new turn leaves the words in the search, and the focus in it.
    await page.evaluate("text()");
    await box.getByText(/Line 64 sample/).waitFor();
    await search.pressSequentially("tur");
    await page.evaluate('change("new")');
    await panel.getByText("1 of 1").waitFor();
    assert.equal(await search.inputValue(), "tur");
    assert.ok(await search.evaluate((el) => el === document.activeElement));
    await page.close();
  }
});

// Why: a search left in its field must not take its owner away from what they read when hits come and go by themselves.
test("only the owner's own search moves Live, and scrolling to the end follows again", async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await openBrowser();
  t.after(() => browser.close());
  for (const width of [1280, 400]) {
    const page = await browser.newPage({ viewport: { width, height: 680 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(6000);
    await page.goto(`${address}/#ticket/item-1/1`);
    const panel = page.locator(".ticket").getByRole("tabpanel");
    const box = panel.getByRole("region", { name: "Agent output" });
    const search = panel.getByRole("searchbox", { name: "Search output" });
    const jump = panel.getByRole("button", { name: /Jump to latest/ });
    const end = () => box.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 2);
    const more = async (times: number, last: number) => {
      await page.evaluate(`for(let i=0;i<${times};i++)more()`);
      await box.getByText(new RegExp(`Line ${last} sample`)).waitFor();
    };
    // The chosen hit leaves the window after its reader went to the end.
    await search.fill("sample");
    await panel.getByText("5 of 5").waitFor();
    await search.press("Enter");
    await panel.getByText("1 of 5").waitFor();
    await jump.click();
    await more(5, 53);
    assert.ok(await end());
    assert.equal(await jump.count(), 0);
    // A first hit arrives while its owner reads further up.
    await search.fill("Line 54");
    await panel.getByText("No hits").waitFor();
    await box.evaluate((el) => {
      el.scrollTop = 300;
    });
    await jump.waitFor();
    const line = box.locator('[data-line="20"]');
    const top = await line.evaluate((el) => el.getBoundingClientRect().top);
    await more(1, 54);
    await panel.getByText("1 of 1").waitFor();
    assert.ok(Math.abs((await line.evaluate((el) => el.getBoundingClientRect().top)) - top) < 2);
    // Back at the end by hand, a chosen hit no longer holds the box.
    await search.press("Enter");
    await more(12, 66);
    assert.ok(!(await end()));
    await box.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await jump.waitFor({ state: "hidden" });
    await more(1, 67);
    assert.ok(await end());
    // A new turn begins at its end, also with words left in the search.
    await search.fill("reply 1 ");
    await page.evaluate('change("long")');
    await box.getByText("reply 30 ").waitFor();
    assert.ok(await end());
    await page.close();
  }
});

// Why: the selected line can leave the rolling window before the reader finishes copying it.
test("Live keeps selected lines and resumes following on clearing the selection or releasing the mouse", async (t) => {
  const address = await scenarioPage(t, SOURCE.replace("length:48", "length:2"));
  const browser = await openBrowser();
  t.after(() => browser.close());
  for (const width of [1280, 400]) {
    const page = await browser.newPage({ viewport: { width, height: 680 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(6000);
    await page.goto(`${address}/#ticket/item-1/1`);
    const box = page.getByRole("region", { name: "Agent output" });
    const line = box.locator('[data-line="2"] bdi');
    const top = () => line.evaluate((el) => el.getBoundingClientRect().top);
    const jump = page.getByRole("button", { name: /Jump to latest/ });
    const followed = async (last: number) => {
      await box.locator(`[data-line="${last}"]`).waitFor();
      assert.ok(await box.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 2));
      assert.equal(await jump.count(), 0);
    };
    await line.selectText();
    const before = await top();
    for (const count of [48, 96]) {
      await page.evaluate("for(let i=0;i<24;i++)more()");
      await jump.getByText(`${count} new lines`).waitFor();
      assert.equal(await page.evaluate(() => getSelection()?.toString()), "“Line 2”");
      assert.ok(Math.abs((await top()) - before) < 2);
    }
    await page.evaluate(() => getSelection()?.removeAllRanges());
    await followed(50);
    assert.equal(await line.count(), 0);
    // Let the box grow again with the mouse down, before the drag selects text.
    await page.reload();
    await line.hover();
    await page.mouse.down();
    const held = await box.evaluate((el) => el.scrollTop);
    await page.evaluate("for(let i=0;i<12;i++)more()");
    await jump.getByText("24 new lines").waitFor();
    assert.equal(await box.evaluate((el) => el.scrollTop), held);
    await page.mouse.up();
    await followed(14);
    await page.evaluate("more()");
    await followed(15);
    // A call can fail without adding a line. The selected words stay only while the factory allows them.
    await page.evaluate("command(false)");
    await box.getByText(/Runs a command/).waitFor();
    await line.selectText();
    await page.getByText("Output paused").waitFor();
    await page.evaluate("command(true)");
    await box.getByText(/run a command.*failed/).waitFor();
    assert.equal(await page.locator(".console .signal").count(), 0);
    assert.equal(await page.evaluate(() => getSelection()?.toString()), "“Line 2”");
    await page.evaluate('change("withheld")');
    await page.getByText(/is withheld/).waitFor();
    assert.equal(await line.count(), 0);
    await page.close();
  }
});

// Why: on a short window the box grows under the instruction field while the first lines arrive.
test("the newest line stays in sight while a short output grows", async (t) => {
  const address = await scenarioPage(t, SOURCE.replace("length:48", "length:2"));
  const browser = await openBrowser();
  t.after(() => browser.close());
  for (const size of [
    { width: 1280, height: 680 },
    { width: 390, height: 664 },
  ]) {
    const page = await browser.newPage({ viewport: size, reducedMotion: "reduce" });
    page.setDefaultTimeout(6000);
    await page.goto(`${address}/#ticket/item-1/1`);
    const box = page.getByRole("region", { name: "Agent output" });
    await box.getByText("Line 2").waitFor();
    await page.evaluate("for(let i=0;i<20;i++)more()");
    await box.getByText(/Line 22 sample/).waitFor();
    assert.ok(
      await box.evaluate(
        (el) =>
          el.getBoundingClientRect().bottom <= (document.querySelector(".dock")?.getBoundingClientRect().top ?? 0),
      ),
    );
    await page.close();
  }
});

// Why: both tabs hold the agent's own words. They must stay text, readable in either appearance, and still while read.
test("Activity quotes the agent's step, and Live keeps its reader's place when the message above leaves", async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await openBrowser();
  t.after(() => browser.close());
  for (const colorScheme of ["dark", "light"] as const)
    for (const width of [1280, 400]) {
      const context = await browser.newContext({
        colorScheme,
        viewport: { width, height: 900 },
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      page.setDefaultTimeout(6000);
      const accessible = async () =>
        assert.deepEqual(
          (await new AxeBuilder({ page }).include(".ticket").analyze()).violations.map(({ id, nodes }) => [
            id,
            nodes[0]?.html,
          ]),
          [],
        );
      await page.goto(`${address}/#ticket/item-1/0`);
      await page.getByText("Agent now · “Checking the <b>export</b>”").waitFor();
      await page.getByText("Expected next · “Measure again”").waitFor();
      await accessible();
      await page.getByRole("tab", { name: "Live" }).click();
      const box = page.getByRole("region", { name: "Agent output" });
      await box.getByText("Line 48").waitFor();
      await accessible();
      // Only the quotation marks tell what it says from what it does.
      assert.match(await box.innerText(), /“<b>plain text<\/b>x+”/);
      assert.equal(await box.locator("[data-action]").filter({ hasText: "Told its step" }).count(), 1);
      assert.doesNotMatch(await box.locator("[data-action] bdi").first().innerText(), /[“”]/);
      // A screen reader isn't read every new line.
      assert.equal(await page.locator(".console [aria-live], .console [role=log]").count(), 0);
      // With the end of a leaving message still in sight, the one below it is the one that is read.
      const next = await box.evaluate((el) => {
        const [first, second] = el.querySelectorAll<HTMLElement>("[data-line]");
        el.scrollTop += (first?.getBoundingClientRect().bottom ?? 0) - el.getBoundingClientRect().top - 12;
        return second?.dataset.line;
      });
      await page.getByRole("button", { name: /Jump to latest/ }).waitFor();
      const line = box.locator(`[data-line="${next}"]`);
      const below = () => line.evaluate((el) => el.getBoundingClientRect().top);
      const top = await below();
      await page.evaluate("more()");
      await box.locator('[data-line="1"]').waitFor({ state: "detached" });
      assert.ok(Math.abs((await below()) - top) < 2, `${top} became ${await below()}`);
      await context.close();
    }
});
