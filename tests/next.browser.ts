import assert from "node:assert/strict";
import { test } from "node:test";
import { AxeBuilder } from "@axe-core/playwright";
import { chromium, type Page } from "playwright-core";
import { scenarioPage } from "./scenario-page.ts";

const SOURCE = `
import {scenarioSource} from "./scenario-source.ts";
import {openApproval,sampleBoard,sampleApprovalDetail} from "../../tests/examples.ts";
const params = new URLSearchParams(location.search);
const now = Date.now();
const projectId = params.get("project") ?? "proj-1";
const projects = {state:"listed",rows:Array.from({length:10},(_,i)=>({projectId:"proj-"+(i+1),name:"Project "+(i+1),state:"ready"}))};
const board = {...sampleBoard({asOf:new Date(now).toISOString()}),projectId};
const source = scenarioSource({
 now,
 initial:{board,projects,approvals:{"appr-2":sampleApprovalDetail()}},
 signInCode:params.has("enter")?"ABCD-EFGH":undefined,
});
window.change = mode=>{
 const approvals=Array.from({length:20},(_,i)=>openApproval({approvalId:"request-"+i,critical:i?{state:"not_critical"}:openApproval().critical}));
 if(mode==="many")source.update({board:{...board,approvals}});
 if(mode==="stale")source.update({board:{...board,items:[],approvals:[],asOf:new Date(now-120000).toISOString()}});
 if(mode==="partial")source.update({board:{...board,items:[],approvals:null,allApprovals:false}});
 if(mode==="refused")source.update({board:{ok:false,problem:"login_refused"}});
};
export const liveSource=()=>source;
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

test("preview keeps project and appearance across documents and returns focus through nested navigation", {
  timeout: 120_000,
}, async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await chromium.launch({ channel: "chrome" });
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
    page.on("pageerror", (error) => errors.push(error.message));
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const focused = () => page.evaluate(() => document.activeElement?.textContent?.trim());
    await page.goto(`${address}/?ui=next&enter`);
    await page.getByLabel("One-time code").fill("ABCD-EFGH");
    await button("Sign in").click();
    await page.getByText("Critical approval", { exact: true }).waitFor();
    assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
    await usable(page);
    if (phone) await button("Open navigation").click();
    await button("Settings").click();
    await page.getByRole("tab", { name: "Appearance" }).focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await focused(), "Keyboard shortcuts");
    await page.keyboard.press("Home");
    await button("Light").click();
    await page.keyboard.press("Escape");
    assert.equal(await focused(), "Settings");
    if (phone) {
      await page.keyboard.press("Escape");
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Open navigation");
    }
    await page.getByRole("link", { name: /View inbox/ }).click();
    await page.getByRole("heading", { name: "Inbox", exact: true }).waitFor();
    await button("Project · Project 1").click();
    await page.getByLabel("Find project").fill("Project 8");
    await page.locator(".choices").getByRole("link", { name: "Project 8", exact: true }).click();
    await page.waitForURL(`${address}/?ui=next&project=proj-8#/inbox`);
    await button("Project · Project 8").waitFor();
    assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
    await usable(page);
    await change(page, "many");
    await page.getByLabel("Decision type").selectOption("Approval");
    assert.equal(await page.locator("a.need").count(), 19);
    await page.getByRole("heading", { name: "Inbox" }).click();
    await page.keyboard.press("j");
    await page.keyboard.press("j");
    assert.ok(
      await page
        .locator("a.need")
        .nth(1)
        .evaluate((node) => node === document.activeElement),
    );
    await page.keyboard.press("k");
    assert.equal(await page.locator("a.need:focus").getAttribute("href"), "/?project=proj-8#/items/item-2");
    await page.keyboard.press("Enter");
    await page.getByText("+drop table audit_old;").waitFor();
    assert.equal(new URL(page.url()).search, "?project=proj-8");
    assert.deepEqual(errors, []);
    await context.close();
  }
});

test("preview leaves old and incomplete answers uncertain and clears every view on login refusal", {
  timeout: 90_000,
}, async (t) => {
  const address = await scenarioPage(t, SOURCE);
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(`${address}/?ui=next`);
  const card = page.locator(".card").first();
  await card.focus();
  await page.getByRole("tooltip").filter({ hasText: "Write · Now" }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("tooltip").waitFor({ state: "hidden" });
  await change(page, "stale");
  await page.getByText("Out of date").waitFor();
  assert.equal(await page.getByText(/All caught up/).count(), 0);
  await change(page, "partial");
  await page.getByText(/Incomplete information about approvals/).waitFor();
  assert.equal(await page.getByText(/All caught up/).count(), 0);
  await change(page, "refused");
  await page.getByText(/no longer accepts/).waitFor();
  assert.equal(await page.locator("aside,.card,.need").count(), 0);
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByLabel("One-time code").waitFor();
});
