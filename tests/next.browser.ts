import assert from "node:assert/strict";
import { test } from "node:test";
import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "playwright-core";
import { openBrowser } from "./browser.ts";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import {scenarioSource} from "./scenario-source.ts";
import {itemRow,openApproval,sampleBoard,sampleApprovalDetail} from "../../tests/examples.ts";
const params = new URLSearchParams(location.search);
const now = Date.now();
// Another project opens inside the page, so each board names the one of the address when it is asked.
const current = () => new URLSearchParams(location.search).get("project") ?? "proj-1";
const projects = {state:"listed",rows:Array.from({length:10},(_,i)=>({projectId:"proj-"+(i+1),name:"Project "+(i+1),state:"ready"}))};
const board = {...sampleBoard({asOf:new Date(now).toISOString()}),projectId:current()};
board.items.push(itemRow("second","TICKET-12","Second assignment","running",{stageId:"implement",phase:"in_turn"}));
const source = scenarioSource({
 now,
 initial:{board,projects,approvals:{"appr-2":sampleApprovalDetail()}},
 signInCode:params.has("enter")?"ABCD-EFGH":undefined,
});
window.change = mode=>{
 const approvals=Array.from({length:20},(_,i)=>openApproval({approvalId:"request-"+i,critical:i?{state:"not_critical"}:openApproval().critical}));
 if(mode==="empty")source.update({board:{...board,items:[],approvals:[]}});
 if(mode==="full"){source.setTime(Date.now());source.update({board:{...board,asOf:new Date().toISOString()}});}
 if(mode==="many")source.update({board:{...board,approvals},approvals:Object.fromEntries(approvals.map(a=>[a.approvalId,sampleApprovalDetail(a)]))});
 if(mode==="oldDecisions")source.update({board:{...board,items:[],approvals,asOf:new Date(now-120000).toISOString()}});
 if(mode==="stale")source.update({board:{...board,items:[],approvals:[],asOf:new Date(now-120000).toISOString()}});
 if(mode==="partial")source.update({board:{...board,items:[],approvals:null,allApprovals:false,asOf:new Date().toISOString()}});
 if(mode==="refused")source.update({board:{ok:false,problem:"login_refused"}});
};
export const liveSource=()=>({...source,async read(q,signal){
 const projectId=q.projectId??current();
 const answer=await source.read(q,signal);
 return q.kind==="board"&&answer.ok?{...answer,value:{...answer.value,projectId}}:answer;
}});
`;

async function change(page: Page, mode: string) {
  await page.evaluate((value) => (window as unknown as { change: (value: string) => void }).change(value), mode);
}

async function usable(page: Page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const { violations } = await new AxeBuilder({ page }).analyze();
  assert.deepEqual(
    violations.map(({ id, nodes }) => [id, nodes.map((n) => n.html)]),
    [],
  );
}

// Why: another project opens with the same appearance, and closing a nested dialog must restore its opener.
test("the board keeps project and appearance across projects and returns focus through nested navigation", {
  timeout: 120_000,
}, async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await openBrowser();
  t.after(() => browser.close());
  for (const width of [1280, 400]) {
    const phone = width === 400;
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      hasTouch: phone,
      reducedMotion: "reduce",
      colorScheme: "dark",
    });
    const page = await context.newPage();
    const errors: string[] = [];
    // The scenario answers sign-in, project and item reads itself.
    page.on("request", (r) => {
      const path = new URL(r.url()).pathname;
      if (path === "/login" || path.startsWith("/data/")) errors.push(path);
    });
    page.on("pageerror", (error) => errors.push(error.message));
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await page.goto(`${address}/?enter`);
    await page.getByLabel("One-time code").waitFor();
    assert.equal(await page.locator("input:focus").count(), 1);
    assert.equal(await page.locator("aside,.projects,.choices,.card,.need,dialog").count(), 0);
    assert.equal(await page.title(), "Factory");
    await page.getByLabel("One-time code").fill("AAAA-AAAA");
    await button("Sign in").click();
    await page.getByRole("alert").filter({ hasText: "Check the code and try again." }).waitFor();
    await page.getByLabel("One-time code").fill("ABCD-EFGH");
    await button("Sign in").click();
    await page.getByText("Critical approval", { exact: true }).waitFor();
    assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
    await usable(page);
    assert.ok(
      await page.evaluate(async () =>
        (await document.fonts.load("13px Inter")).some((font) => font.status === "loaded"),
      ),
    );
    const card = page.locator(".card").first();
    const bar = card.locator(".progress");
    const tip = card.getByRole("tooltip");
    if (phone) {
      await bar.tap();
      await tip.waitFor();
      assert.match(await tip.innerText(), /Write · Now/);
      await bar.tap();
      await tip.waitFor({ state: "hidden" });
      await button("Open navigation").click();
      await page.getByRole("dialog", { name: "Navigation" }).waitFor();
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.locator("dialog").waitFor({ state: "detached" });
      await page.setViewportSize({ width, height: 900 });
    } else {
      await card.locator(".identity").hover();
      assert.equal(await tip.isVisible(), false);
      await card.locator("strong").hover();
      assert.equal(await tip.isVisible(), false);
      await bar.hover();
      await tip.waitFor();
      await card.locator(".meta").hover();
      await tip.waitFor({ state: "hidden" });
    }
    if (phone) await button("Open navigation").click();
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.locator("dialog").waitFor({ state: "detached" });
    await button("Light").click();
    assert.equal(new URL(page.url()).hash, "#settings");
    await page.goBack();
    await page.getByRole("heading", { level: 1, name: "Overview" }).waitFor();
    await page.getByRole("link", { name: /View inbox/ }).click();
    await page.getByRole("heading", { name: "Inbox", exact: true }).waitFor();
    await page.locator("h1:focus").waitFor();
    assert.equal(await page.locator("h1").evaluate((node) => getComputedStyle(node).outlineStyle), "none");
    await button("Project · Project 1").click();
    await page.getByLabel("Find project").fill("Project 8");
    await page.locator(".choices").getByRole("link", { name: "Project 8", exact: true }).click();
    await page.waitForURL(`${address}/?project=proj-8#inbox`);
    await button("Project · Project 8").waitFor();
    assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
    await usable(page);
    await change(page, "many");
    await page.getByLabel("Decision type").selectOption("Approval");
    assert.equal(await page.locator('option[value="Approval"]').textContent(), "Approval · 19");
    assert.equal(await page.locator("a.need").count(), 19);
    await page.getByRole("heading", { name: "Inbox" }).click();
    await page.keyboard.down("j");
    await page.keyboard.down("j");
    await page.keyboard.up("j");
    assert.equal(await page.locator("a.need:first-child:focus").count(), 1);
    await page.keyboard.press("j");
    assert.ok(
      await page
        .locator("a.need")
        .nth(1)
        .evaluate((node) => node === document.activeElement),
    );
    await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "K" })));
    assert.equal(
      await page
        .locator("a.need")
        .first()
        .evaluate((node) => node === document.activeElement),
      true,
    );
    assert.equal(
      await page.locator("a.need:focus").getAttribute("href"),
      "#inbox?peek=item-2&tab=2&request=2&file=decide&kind=Approval",
    );
    await page.keyboard.press("Enter");
    await page.getByText("+drop table audit_old;").waitFor();
    assert.equal(new URL(page.url()).search, "?project=proj-8");
    assert.deepEqual(errors, []);
    await context.close();
  }
});

// Why: a stale empty list and a refused login must undo different parts of a previously visible board.
test("the board leaves old and incomplete answers uncertain and clears every view on login refusal", {
  timeout: 90_000,
}, async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await openBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.clock.install();
  await page.goto(`${address}/`);
  const card = page.locator(".card a.attempt").first();
  await card.focus();
  await page.getByRole("tooltip").filter({ hasText: "Write · Now" }).waitFor();
  await card.hover();
  await page.mouse.move(0, 0);
  assert.equal(await page.locator(".tip:popover-open").count(), 1);
  const second = page.locator(".card").nth(1);
  await second.locator(".progress").hover();
  await second.getByRole("tooltip").waitFor();
  assert.equal(await page.locator(".tip:popover-open").count(), 1);
  await page.mouse.move(0, 0);
  await card.getByRole("tooltip").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("tooltip").waitFor({ state: "hidden" });
  await second.locator(".progress").hover();
  assert.equal(await page.locator(".tip:popover-open").count(), 1);
  await page.mouse.move(0, 0);
  // The first card still has the focus. What was dismissed stays away.
  await page.getByRole("tooltip").waitFor({ state: "hidden" });
  await change(page, "empty");
  await page.getByText("✓ All caught up", { exact: true }).waitFor();
  // Why: an old answer keeps its number, and its time stands beside it.
  await page.getByRole("link", { name: "View inbox" }).click();
  await change(page, "oldDecisions");
  await page.getByRole("option", { name: "Approval · 19", exact: true }).waitFor({ state: "attached" });
  await page.getByRole("link", { name: "Inbox 20", exact: true }).waitFor();
  assert.equal(await page.getByText(/^As of \d\d:\d\d$/).count(), 2);
  const type = page.getByLabel("Decision type");
  assert.equal(await type.getAttribute("title"), null);
  assert.equal(await type.getAttribute("aria-description"), null);
  await page.goBack();
  await change(page, "stale");
  await page.getByText(/^Nothing needed you at \d\d:\d\d\.$/).waitFor();
  assert.equal(await page.getByText(/All caught up/).count(), 0);
  // Why: a factory that restarts can answer without its inbox. Only a lasting gap is one.
  await change(page, "partial");
  await page.waitForTimeout(500);
  assert.equal(await page.getByText(/needed is unknown|Incomplete information/).count(), 0);
  await page.clock.fastForward(180_000);
  await page.getByText(/Incomplete information about approvals/).waitFor();
  await page.getByText("Whether you’re needed is unknown.", { exact: true }).waitFor();
  assert.equal(await page.getByText(/All caught up/).count(), 0);
  await change(page, "full");
  await card.waitFor();
  await page.locator(".need").first().waitFor();
  await page.locator("aside .projects a").first().waitFor();
  await page.locator("aside nav").getByRole("link", { name: "Board", exact: true }).click();
  await page.locator('aside nav a[aria-current="page"]').filter({ hasText: "Board" }).waitFor();
  assert.equal(await page.locator("aside .projects [aria-current],aside .projects .selected").count(), 0);
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Add project", exact: true }).click();
  await page.getByRole("dialog", { name: "Add a project" }).waitFor();
  assert.equal(await page.title(), "Settings · Factory");
  await change(page, "refused");
  await page.getByText(/no longer accepts/).waitFor();
  assert.equal(await page.locator("aside,.projects,.choices,.card,.need,dialog").count(), 0);
  await page.waitForFunction(() => document.title === "Factory");
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByLabel("One-time code").waitFor();
  assert.equal(await page.locator("input:focus").count(), 1);
});
