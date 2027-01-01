import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { type TestContext, test } from "node:test";
import { pageFiles } from "../src/page-files.ts";
import { pageHeaders, pagePath } from "../src/server.ts";
import { openBrowser } from "./browser.ts";
import { sampleBoard } from "./examples.ts";

async function open(t: TestContext, width: number) {
  let version = "first";
  const build = () =>
    pageFiles([
      {
        name: "test-version",
        transformIndexHtml: () => [{ tag: "meta", attrs: { name: "test-version", content: version } }],
      },
    ]);
  let files = await build();
  let label = "Last ticket";
  let release: (() => void) | undefined;
  let delay: Promise<void> | undefined;
  const server = createServer(async (req, res) => {
    const path = pagePath(req.url ?? "");
    const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
      res
        .writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers })
        .end(JSON.stringify(value));
    if (path === "/login")
      return json({ key: "test-browser-session" }, 200, {
        "Set-Cookie": "test-session=valid; HttpOnly; SameSite=Strict; Path=/",
      });
    if (path === "/logout")
      return json({}, 200, { "Set-Cookie": "test-session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0" });
    if (
      path.startsWith("/data/") &&
      (!req.headers["x-board-key"] || !req.headers.cookie?.includes("test-session=valid"))
    )
      return json({}, 401);
    if (path === "/data/board") {
      await delay;
      const board = sampleBoard({ approvals: [], asOf: new Date().toISOString() });
      return json({
        ...board,
        items: board.items.slice(0, 1).map((row) => ({ ...row, ticket: { ...row.ticket, title: label } })),
      });
    }
    if (path === "/data/usage/item-1") return json({ quantitiesByUnit: [{ unit: "tokens", quantity: 120 }] });
    if (path === "/data/projects")
      return json({ state: "listed", rows: [{ projectId: "proj-1", name: "Shop", state: "ready" }] });
    const file = files.get(path);
    if (file) return res.writeHead(200, pageHeaders(path, file.type)).end(file.bytes);
    return json({ problem: "no_answer" }, 404);
  });
  const start = async (port: number) => {
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
  };
  const stop = () => new Promise<void>((resolve) => server.close(() => resolve()));
  await start(0);
  const binding = server.address();
  assert.ok(binding && typeof binding === "object");
  const browser = await openBrowser();
  t.after(async () => {
    release?.();
    await browser.close();
    await stop();
  });
  const context = await browser.newContext({ viewport: { width, height: 840 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const address = `http://factory.localhost:${binding.port}/`;
  await page.goto(address);
  return {
    address,
    page,
    stop,
    start: () => start(binding.port),
    hold() {
      delay = new Promise((resolve) => {
        release = resolve;
      });
    },
    answer() {
      release?.();
    },
    label(next: string) {
      label = next;
    },
    async upgrade() {
      version = "second";
      files = await build();
    },
    async signIn() {
      await page.getByLabel("One-time code").fill("ABCD-EFGH");
      await page.getByRole("button", { name: "Sign in" }).click();
    },
  };
}

test("a cold first read uses skeletons and the heading stays put", async (t) => {
  for (const width of [1280, 400]) {
    const board = await open(t, width);
    const { page } = board;
    board.hold();
    await board.signIn();
    const heading = page.getByRole("heading", { name: "In progress" });
    await heading.waitFor();
    const skeleton = page.locator("main .skeleton.cards").first();
    await skeleton.waitFor();
    const top = (await heading.boundingBox())?.y;
    board.answer();
    await page.getByText("Last ticket").first().waitFor();
    await skeleton.waitFor({ state: "hidden" });
    assert.equal((await heading.boundingBox())?.y, top);
  }
});

test("reloading a ticket during downtime shows its last answer and renews it when the server returns", async (t) => {
  const board = await open(t, 400);
  const { page } = board;
  await board.signIn();
  await page.getByText("Last ticket").first().waitFor();
  await page.evaluate(() => {
    location.hash = "#ticket/item-1/3";
  });
  await page.getByRole("heading", { name: "Last ticket" }).waitFor();
  await page.getByText(/^Usage read at /).waitFor();
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller);
  await board.stop();
  await page.reload();
  await page.getByRole("heading", { name: "Last ticket" }).waitFor();
  await page
    .locator(".paper")
    .getByText(/^As of .*Actions wait/)
    .waitFor();
  await page.getByText(/^Usage read at /).waitFor();
  assert.equal(await page.getByRole("button", { name: "Send", exact: true }).count(), 0);
  board.label("Current ticket");
  await board.start();
  await page.getByRole("heading", { name: "Current ticket" }).waitFor();
  await page.locator(".paper.old").waitFor({ state: "hidden" });
});

test("a new installation opens the new shell and sign-out discards the saved program and answers", async (t) => {
  const board = await open(t, 1280);
  const { page } = board;
  await board.signIn();
  await page.getByText("Last ticket").first().waitFor();
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller);
  await board.upgrade();
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update().then(() => {}));
  await page.locator('meta[name="test-version"][content="second"]').waitFor({ state: "attached" });
  await page.reload();
  assert.equal(await page.locator('meta[name="test-version"]').getAttribute("content"), "second");
  await page.getByText("Last ticket").first().waitFor();
  const other = await page.context().newPage();
  await other.goto(board.address);
  await other.getByText("Last ticket").first().waitFor();
  await page.getByRole("button", { name: "Sign out" }).click();
  await other.getByLabel("One-time code").waitFor();
  assert.deepEqual(await page.context().cookies(), []);
  await page.getByLabel("One-time code").waitFor();
  assert.deepEqual(
    await page.evaluate(async () => ({
      keys: Object.keys(localStorage),
      caches: await caches.keys(),
      workers: (await navigator.serviceWorker.getRegistrations()).length,
    })),
    { keys: [], caches: [], workers: 0 },
  );
});
