import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Page, Route } from "playwright-core";
import type { Board } from "../src/reads.ts";
import { openBrowser } from "./browser.ts";
import { DOCS, SHOP, setup } from "./engine.ts";
import { sampleBoard } from "./examples.ts";

// Use the installed files and real cookies. The scenario suites replace the transport or intercept every read.
async function opened(t: TestContext, mode?: Parameters<typeof setup>[1]) {
  const board = await setup(t, mode);
  await board.start();
  const browser = await openBrowser();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1280, height: 840 }, reducedMotion: "reduce" });
  context.setDefaultTimeout(15000);
  const page = await context.newPage();
  const errors: string[] = [];
  context.on("weberror", (error) => errors.push(error.error().message));
  t.after(() => assert.deepEqual(errors, []));
  const address = `${board.address}/`;
  const signIn = async () => {
    await page.getByLabel("One-time code").fill(board.newCode());
    await page.keyboard.press("Enter");
  };
  return { board, context, page, address, signIn };
}

async function cleared(page: Page) {
  await page.waitForFunction(() => document.title === "Factory");
  assert.equal(await page.locator("aside,header,.ticket,.projects,.need,.card,dialog,a").count(), 0);
  assert.doesNotMatch(await page.locator("body").innerText(), /proj-1|Drop the old|Agent time|approval/i);
}

// Why: even when the response body breaks, the status alone ends the session.
test("a 401 from the board, usage, approval or queue returns the page to sign-in", async (t) => {
  const { page, address } = await opened(t);
  await page.route("**/data/**", (route) =>
    route.request().url().endsWith("/board")
      ? route.fulfill({ json: sampleBoard({ asOf: new Date().toISOString() }) })
      : route.abort(),
  );
  for (const path of ["/data/board", "/data/usage/item-2", "/data/approvals/appr-2", "/data/queue"]) {
    await page.goto("about:blank");
    await page.goto(address);
    await page.locator("a.need").first().waitFor();
    await page.evaluate((path) => {
      const get = window.fetch;
      window.fetch = async (input, init) => {
        if (input !== path) return get(input, init);
        const body = new ReadableStream({ start: (stream) => stream.error(new Error("disconnected")) });
        return new Response(body, { status: 401 });
      };
      if (path === "/data/board") document.dispatchEvent(new Event("visibilitychange"));
      else location.hash = path === "/data/queue" ? "#board" : "#ticket/item-2/2";
    }, path);
    await page.getByLabel("One-time code").waitFor();
    await page.getByText("Your session ended. Sign in to continue.").waitFor();
    await cleared(page);
  }
});

// Why: a refused read anywhere invalidates even the data of a different view that already loaded.
test("a refused queue or item read leaves only the login notice and sign-out", async (t) => {
  const { page, address, signIn } = await opened(t, "queue");
  for (const path of ["queue/now", "usage/item-2", "approvals/appr-2", "projects"]) {
    await page.goto(address);
    // Let the first project list finish before intercepting its next poll.
    const initialList = path === "projects" ? page.waitForResponse("**/data/projects") : undefined;
    await signIn();
    await page.locator("a.need").first().waitFor();
    await initialList;
    const route = `**/data/${path}`;
    const refusal = { status: 502, json: { problem: "login_refused" } };
    const refused = page.waitForResponse(
      (response) => response.url().endsWith(`/data/${path}`) && response.status() === refusal.status,
    );
    await page.route(
      route,
      async (r) => {
        // The list's refusal empties the page before the page's own board confirms the login refusal.
        if (path === "projects")
          await page.route(
            "**/data/board",
            async (board) => {
              await page.locator("aside .badge").waitFor({ state: "detached" });
              await board.fulfill(refusal);
            },
            { times: 1 },
          );
        await r.fulfill(refusal);
      },
      { times: 1 },
    );
    if (path === "queue/now") {
      await page.goto(`${address}#board`);
      await page.getByRole("button", { name: "Sync Linear" }).click();
    } else await page.goto(address + (path === "projects" ? "#settings" : "#ticket/item-2/2"));
    await refused;
    await page.getByText(/no longer accepts/).waitFor();
    await cleared(page);
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.getByLabel("One-time code").waitFor();
    await page.unroute(route);
  }
});

// Why: after access returns a missing item must not keep the whole session locked.
test("the board recovers from a refused login even when the item's usage stays unavailable", async (t) => {
  const { page, address, signIn, context } = await opened(t);
  await page.goto(`${address}#ticket/missing/3`);
  const answer = sampleBoard({ asOf: new Date().toISOString(), approvals: [] });
  const [row] = answer.items;
  assert.ok(row);
  const items = [{ ...row, status: { ...row.status, itemId: "missing", lastTransitionAt: answer.asOf } }];
  await page.route("**/data/board", (r) => r.fulfill({ json: { ...answer, items } }));
  await page.route("**/data/usage/missing", (r) => r.fulfill({ status: 502, json: { problem: "login_refused" } }), {
    times: 1,
  });
  await signIn();
  await page.getByText(/no longer accepts/).waitFor();
  await cleared(page);
  await page.getByText("Usage unavailable. Reload to try again.").waitFor();
  assert.equal(await page.title(), `${row.ticket.key} · Factory`);
  const other = await context.newPage();
  await other.goto(address);
  await other.getByText("Critical approval", { exact: true }).waitFor();
});

// Why: the installed page must withdraw the decision when the request changes or the factory revokes access.
test("an item shows the exact change its approval is about, and no button once that is not sure", async (t) => {
  const { board, page, address, signIn } = await opened(t);
  await page.goto(address);
  await signIn();
  await page.getByText("Critical approval", { exact: true }).click();
  const patch = page.locator(".ticket .patch");
  await patch.getByText("<script>alert(1)</script>").waitFor();
  assert.equal(await patch.locator("script").count(), 0);
  await page.getByText(/can’t show binary content/).waitFor();
  const approve = page.locator('[data-key="a"]');
  assert.equal(await approve.count(), 0);
  await board.answers("changed");
  await patch.getByText("+drop table invoices;").waitFor();
  assert.equal(await patch.getByText("<script>alert(1)</script>").count(), 0);
  await approve.click();
  await page.getByRole("dialog", { name: "Approve & push?" }).waitFor();
  assert.equal(board.calls.length, 0);
  await board.answers("revoked");
  await page.getByText(/no longer accepts/).waitFor();
  await cleared(page);
  assert.equal(board.calls.length, 0);
});

// Why: an idle tab must clear its data even if it never asks the board again.
test("signing out from the board and a ticket clears both tabs and keeps the address", async (t) => {
  const { page, context, address, signIn } = await opened(t);
  for (const hash of ["", "#ticket/item-2/2"]) {
    if (hash) await page.setViewportSize({ width: 400, height: 840 });
    const url = address + hash;
    await page.goto(url);
    const code = page.getByLabel("One-time code");
    await code.waitFor();
    if (!hash) {
      assert.equal(await page.getByText(/session ended/).count(), 0);
      await code.fill("AAAA-AAAA");
      await page.keyboard.press("Enter");
      await page
        .getByRole("alert")
        .filter({ hasText: /expired or was used/ })
        .waitFor();
    }
    await signIn();
    const shown = hash ? ".ticket .patch" : "a.need";
    await page.locator(shown).first().waitFor();
    const other = await context.newPage();
    await other.goto(url);
    await other.locator(shown).first().waitFor();
    await other.route("**/data/**", () => {});
    if (hash) await page.getByRole("button", { name: "Open navigation" }).click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await code.waitFor();
    await other.getByLabel("One-time code").waitFor();
    await cleared(other);
    await other.close();
    await cleared(page);
    assert.equal(page.url(), url);
    assert.equal(await page.evaluate(() => localStorage.getItem("board-key")), null);
    assert.deepEqual(await context.cookies(), []);
  }
});

// Why: a cookie alone can't read the queue, and an expired stored key must not replace a new temporary one.
test("blocked storage still allows sign-in, queue refresh and a temporary theme", async (t) => {
  const { page, address, signIn, board } = await opened(t, "queue");
  for (const [index, blocked] of ["all", "reads", "writes"].entries()) {
    await board.answers({ now: Date.now() + index * 120000 });
    await page.addInitScript((mode) => {
      if (location.search !== `?${mode}`) return;
      const deny = () => {
        throw new DOMException("Blocked", "SecurityError");
      };
      if (mode === "writes") {
        localStorage.setItem("board-key", "expired");
        localStorage.setItem("next-theme", "light");
        Storage.prototype.setItem = deny;
      } else if (mode === "reads") Storage.prototype.getItem = deny;
      else Object.defineProperty(window, "localStorage", { get: deny });
    }, blocked);
    await page.goto(`${address}?${blocked}#board`);
    await signIn();
    const sync = page.getByRole("button", { name: "Sync Linear" });
    await sync.waitFor();
    const refreshed = page.waitForResponse("**/data/queue/now");
    await sync.click();
    assert.ok((await refreshed).ok());
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    const dark = page.getByRole("button", { name: "Dark", exact: true });
    await dark.click();
    await page.getByText(/Browser storage is unavailable/).waitFor();
    assert.equal(await dark.getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.getByLabel("One-time code").waitFor();
  }
});

// Why: a manual sync costs a tracker request. Polls must never force one, especially in a hidden tab.
test("only the button asks for a new answer, and a page out of sight asks nothing", async (t) => {
  const { page, address, signIn } = await opened(t, "queue");
  const asked: string[] = [];
  page.on("request", (r) => {
    const { pathname } = new URL(r.url());
    if (pathname.startsWith("/data/queue")) asked.push(pathname);
  });
  await page.clock.install();
  await page.goto(`${address}#board`);
  await signIn();
  const sync = page.getByRole("button", { name: "Sync Linear" });
  await sync.waitFor();
  for (let i = 0; i < 2; i++) {
    const reply = page.waitForResponse("**/data/queue/now");
    await sync.press("Enter");
    assert.ok((await reply).ok());
    await page.getByText(i ? /Try again at/ : /Linear · just now/).waitFor();
  }
  assert.equal(await sync.isDisabled(), true);
  assert.equal(asked.filter((path) => path.endsWith("/now")).length, 2);
  const before = asked.length;
  await page.clock.runFor(60000);
  await page.waitForLoadState("networkidle");
  assert.ok(asked.length > before);
  assert.deepEqual([...new Set(asked.slice(before))], ["/data/queue"]);
  const sight = (hidden: boolean) =>
    page.evaluate((value) => {
      Object.defineProperty(document, "hidden", { configurable: true, value });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  await sight(true);
  const asleep = asked.length;
  await page.clock.runFor(600000);
  assert.equal(asked.length, asleep);
  const again = page.waitForRequest(/\/data\/queue$/);
  await sight(false);
  await again;
});

// Why: the tracker can still offer ready tickets after the owner stops the project elsewhere.
test("a stopped project starts no ticket, and after a refused list only the list stays away", async (t) => {
  const { board, page, address, signIn } = await opened(t, "projects");
  await board.answers("all-ended");
  await page.goto(`${address}#board`);
  await signIn();
  const starts = page.locator(".entryRow").getByRole("button", { name: /^Start / });
  await starts.first().waitFor();
  await board.answers({ project: { name: "shop", state: "paused" } });
  await page.getByText(/The owner has stopped the project/).waitFor();
  assert.equal(await starts.count(), 0);
  await page.route("**/data/projects", (r) => r.fulfill({ status: 502, json: { problem: "login_refused" } }));
  await page.locator("aside .projects a").first().waitFor({ state: "detached" });
  // The page's own board is read afresh. Only that one tells whether the login is refused.
  assert.equal(await page.getByText(/no longer accepts/).count(), 0);
  await page.locator(".entryRow").first().waitFor();
});

// Why: a new project can have an item of the same ID. Only a new document can discard all the old reads.
test("the board shows one project with its name, and another one only as a page of its own", async (t) => {
  const { page, signIn, address, board } = await opened(t, "projects");
  await page.goto(`${address}#ticket/item-1/0`);
  const first = page.waitForRequest((r) => r.headers()["x-board-project"] === SHOP);
  await signIn();
  await first;
  const title = page.locator(".ticket .paper h1");
  const original = await title.innerText();
  await page
    .locator(".ticket .crumb")
    .getByText(/shop \//)
    .waitFor();
  // A project added elsewhere becomes available only once the factory serves it.
  await board.answers({ project: { name: "notes", state: "setting_up" } });
  await page.goto(`${address}#settings/projects`);
  const added = page.locator(".projectEntry").filter({ hasText: "notes" });
  await added.waitFor();
  assert.equal(await added.getByRole("link").count(), 0);
  await board.answers({ project: { name: "notes", state: "ready" } });
  await added.getByRole("link", { name: /^notes\b/ }).waitFor();
  await added.click({ position: { x: 5, y: 5 } });
  await page.waitForURL(/\?project=[^#]+#settings\/project$/);
  await page.getByRole("heading", { name: "notes", exact: true, level: 1 }).waitFor();
  await page.getByRole("link", { name: "All projects" }).click();
  const docs = page.locator("aside").getByRole("link", { name: "docs", exact: true });
  const navigation = page.waitForRequest(
    (r) => r.isNavigationRequest() && new URL(r.url()).search === `?project=${DOCS}`,
  );
  await docs.press("Enter");
  await navigation;
  await page.getByRole("button", { name: "Project · docs" }).waitFor();
  const requests: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/data/")) requests.push(r.headers()["x-board-project"] ?? "");
  });
  const usage = page.waitForResponse("**/data/usage/item-1");
  await page.goto(`${address}?project=${DOCS}#ticket/item-1/0`);
  await title.filter({ hasText: "Correct the opening hours" }).waitFor();
  assert.notEqual(await title.innerText(), original);
  assert.ok((await usage).ok());
  assert.ok(requests.length > 1 && requests.every((id) => id === DOCS));
  await page.goto(`${address}?project=another`);
  await page.getByText(/no project with the ID/).waitFor();
  assert.equal(await page.locator(".ticket").count(), 0);
});

// Why: every other test writes the page's headers itself or answers in the server's place. A press without the key, or a
// wrong address for the whole change or the conversation, would show only here.
test("a decision and an instruction reach the factory from the page, with every warning before them", {
  timeout: 90_000,
}, async (t) => {
  const { board, page, address, signIn } = await opened(t);
  const { calls } = board;
  const approve = page.locator('.dock [data-key="a"]');
  // Of a long change the first part is no change that can be approved.
  await page.goto(`${address}#ticket/item-3/2`);
  await signIn();
  const all = page.getByRole("button", { name: "Show all 6002 lines" });
  await all.waitFor();
  await page.getByText("1002 lines missing.").waitFor();
  assert.equal(await approve.count(), 0);
  const lines = page.locator(".ticket .patch .lines > div");
  const first = await lines.count();
  assert.ok(first > 0);
  await all.click();
  await approve.waitFor();
  assert.equal((await lines.count()) - first, 1002);

  await board.answers("changed");
  // Playwright forwards through Node, whose resolver may not recognise the browser's loopback name.
  const passed = async (route: Route) => {
    const url = new URL(route.request().url());
    const host = url.host;
    url.hostname = "127.0.0.1";
    return route.fetch({
      url: url.href,
      headers: { ...(await route.request().allHeaders()), host, "sec-fetch-site": "same-origin" },
    });
  };
  let digest = "";
  await page.route("**/data/approvals/appr-2", async (route) => {
    const response = await passed(route);
    const { would, ...rest } = await response.json();
    digest = rest.scopeDigest;
    const other = would.map((line: string) => line.replace(/^Files changed: 1$/, "Files changed: 3"));
    await route.fulfill({ response, json: { ...rest, would: other } });
  });
  await page.route("**/data/board", async (route) => {
    const response = await passed(route);
    const { items, ...rest } = await response.json();
    const pullRequest = { variant: "known", repository: "o/r", number: 7, url: "https://example.org/o/r/pull/7" };
    const withPull = items.map((row: Board["items"][number]) => ({
      ...row,
      progress: { ...row.progress, pullRequest },
    }));
    await route.fulfill({ response, json: { ...rest, items: withPull } });
  });
  const warnings = [
    "MAKE A CRITICAL CHANGE. Nobody but you should approve it:",
    '  A revert does not bring the data back. In: "db/2.sql"',
    "People outside the project may see this change. Repository workflows and integrations may run.",
    "Checks now: not started for this commit.",
    "Not searched for: other words of the ticket. Compare the texts above and the files yourself.",
    "Not checked: changes to files that were hidden from the agent, changes to contract tests that nobody agreed to, and code taken over from an experiment.",
    "No second agent checked this change. Only you and the repository's checks stand before the merge.",
    "The request speaks of 3 changed files, and the change has 1. Don't approve it before you know why.",
  ];
  const warned = (place: string) =>
    page.locator(place).locator("div", { hasText: "Know this before you decide" }).last().getByRole("listitem");
  await page.goto(`${address}#ticket/item-2/2`);
  await approve.waitFor();
  assert.deepEqual(await warned(".review").allTextContents(), warnings);
  const there = page.locator(".ticket").getByRole("link", { name: "Pull request #7" });
  await there.waitFor();
  assert.equal(await there.getAttribute("href"), "https://example.org/o/r/pull/7");
  await approve.click();
  const question = page.getByRole("dialog", { name: "Approve & push?" });
  assert.deepEqual(await warned("dialog.modal").allTextContents(), warnings);
  assert.equal(calls.length, 0);
  await question.getByRole("button", { name: "Approve & push" }).click();
  await page.getByText(/^Approved\./).waitFor();
  assert.match(digest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(calls.length, 1);
  assert.partialDeepStrictEqual(calls[0], {
    operation: "SubmitApprovalDecision",
    body: { payload: { expectedDigest: digest } },
  });

  // A forwarded read must not outlive the page.
  await page.unrouteAll({ behavior: "wait" });

  // This answer is lost, so only the receipt can tell.
  board.control.lose = "SubmitSteer";
  board.control.hideReceipts = true;
  await page.goto(`${address}#ticket/item-1/0`);
  await page.getByLabel("Instruction").fill("Use the new table.");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByText(/^It is not known whether the factory got your instruction/).waitFor();
  board.control.hideReceipts = false;
  await page.getByText(/^Recorded\./).waitFor();
  assert.equal(calls.length, 2);
  assert.partialDeepStrictEqual(calls[1], {
    operation: "SubmitSteer",
    body: { payload: { text: "Use the new table." } },
  });
});
