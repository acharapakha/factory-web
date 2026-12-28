import assert from "node:assert/strict";
import { type ChildProcess, execFile, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { createServer as createHttpServer, request, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { type TestContext, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";
import { AxeBuilder } from "@axe-core/playwright";
import { type Browser, chromium, type Locator, type Page, type Route } from "playwright-core";
import type { Board } from "../src/reads.ts";
import tokens from "../tokens.json" with { type: "json" };
import { commandsApi } from "./commands-api.ts";
import { STAND_IN } from "./engine.ts";
import { sampleBoard } from "./examples.ts";
import { MAIN, startBoard } from "./start-board.ts";

const LOGIN = "synthetic-alice";

async function firstLine(child: ChildProcess, starts: string): Promise<string> {
  assert.ok(child.stdout);
  const said: string[] = [];
  for await (const line of createInterface({ input: child.stdout })) {
    if (line.startsWith(starts)) return line;
    said.push(line);
  }
  return assert.fail(`It ended without "${starts}": ${said.join("\n")}`);
}

/** The board with its own server, and a stand-in for the factory's API whose answers a test can change. */
async function setup(t: TestContext, withQueue = false) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "board-")));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const lives = (child: ChildProcess) => {
    const closed = once(child, "close");
    t.after(async () => {
      child.kill("SIGKILL");
      await closed;
    });
    return child;
  };
  const api = lives(
    spawn("bash", [STAND_IN, "usual", ...(withQueue ? [] : ["--no-tracker"])], {
      env: { ...process.env, NODE: process.execPath },
      stdio: ["ignore", "pipe", "inherit", "ipc"],
    }),
  );
  const { url: apiUrl, calls, control } = await commandsApi(t, (await firstLine(api, "API ")).slice(4));
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    FACTORY_API_URL: apiUrl,
    FACTORY_TOKEN: LOGIN,
    FACTORY_PROJECT: "proj-1",
    FACTORY_BOARD_ROOT: join(folder, "board"),
  };
  return {
    /** Known once the board has started, like its address. */
    get port() {
      return Number(env.FACTORY_BOARD_PORT);
    },
    apiUrl,
    calls,
    control,
    get address() {
      return `http://factory.localhost:${env.FACTORY_BOARD_PORT}`;
    },
    folder: join(folder, "board"),
    start: (more?: Record<string, string>) => startBoard(env, lives, more),
    newCodeLater: () => promisify(execFile)(process.execPath, [MAIN, "code"], { env }),
    newCode: () =>
      /[A-Z0-9]{4}-[A-Z0-9]{4}/.exec(execFileSync(process.execPath, [MAIN, "code"], { env, encoding: "utf8" }))?.[0] ??
      "",
    async answers(scenario: string) {
      const changed = once(api, "message");
      api.send(scenario);
      await changed;
    },
  };
}

interface Reply {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: string;
}
/** A request with exactly these headers, as any program can send one. */
function send(port: number, method: string, path: string, headers: Record<string, string>, body?: string) {
  const { promise, resolve, reject } = Promise.withResolvers<Reply>();
  const asked = request({ host: "127.0.0.1", port, method, path, headers }, async (response) => {
    const parts: Buffer[] = [];
    for await (const part of response) parts.push(part);
    resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(parts).toString() });
  });
  asked.on("error", reject);
  asked.end(body);
  return promise;
}

// Why: any site the owner visits, and any program on the machine, can send requests to this port. None may read the
// project, and no answer may give the factory's login away.
test("only the page itself, opened with a one-time code, gets the project's data", { timeout: 60_000 }, async (t) => {
  const board = await setup(t);
  const first = await board.start();
  const { port, address, folder, newCode, newCodeLater } = board;
  const own = { Host: `factory.localhost:${port}`, "Sec-Fetch-Site": "same-origin" };
  const login = { ...own, Origin: address, "Content-Type": "application/json" };
  const enter = (code: string, headers: Record<string, string> = login) =>
    send(port, "POST", "/login", headers, JSON.stringify({ code }));
  const read = (headers: Record<string, string>) => send(port, "GET", "/data/board", headers);

  assert.equal((await read(own)).status, 401);
  const code = newCode();
  assert.equal((await enter(code, { ...login, Origin: "http://factory.localhost:1" })).status, 403);
  assert.equal((await enter(code, { ...login, "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.equal((await enter(code, { ...login, "Content-Type": "text/plain" })).status, 403);
  assert.equal((await enter("AAAA-AAAA")).status, 403);
  const entered = await enter(code.toLowerCase());
  assert.equal(entered.status, 200);
  const { key } = JSON.parse(entered.body);
  const [set] = entered.headers["set-cookie"] ?? [];
  assert.match(set ?? "", /; HttpOnly; SameSite=Strict; /);
  const Cookie = set?.split(";")[0] ?? "";
  assert.equal((await enter(code)).status, 403, "a code works once");
  const signedIn = { ...own, Cookie, "X-Board-Key": key };

  const good = await read(signedIn);
  assert.equal(good.status, 200);
  assert.equal(JSON.parse(good.body).items.length, 25);
  const refused = [
    [421, await read({ ...signedIn, Host: `evil.example:${port}` })],
    [421, await read({ ...signedIn, Host: `127.0.0.1:${port}` })],
    [403, await read({ ...signedIn, "Sec-Fetch-Site": "same-site" })],
    [403, await read({ Host: own.Host, Cookie, "X-Board-Key": key })],
    [401, await read({ ...signedIn, Cookie: `${Cookie}x` })],
    // Another program on this machine that serves the same name gets the cookie, and only that.
    [401, await read({ ...own, Cookie })],
    [401, await read({ ...own, Cookie, "X-Board-Key": "x" })],
    [401, await send(port, "GET", "/data/approvals/appr-2", { ...own, Cookie })],
    [403, await send(port, "GET", "/data/approvals/appr-2", { ...signedIn, "Sec-Fetch-Site": "cross-site" })],
    [404, await send(port, "GET", "/data/approvals/..%2Fcapabilities", signedIn)],
    [401, await send(port, "GET", "/data/usage/item-1", { ...own, Cookie })],
    [403, await send(port, "GET", "/data/usage/item-1", { ...signedIn, "Sec-Fetch-Site": "cross-site" })],
    [404, await send(port, "GET", "/data/usage/..%2Fitem-1", signedIn)],
    [401, await send(port, "GET", "/data/activity/run-1", { ...own, Cookie })],
    [403, await send(port, "GET", "/data/activity/run-1", { ...signedIn, "Sec-Fetch-Site": "cross-site" })],
    [404, await send(port, "GET", "/data/activity/..%2Frun-1", signedIn)],
    [401, await send(port, "GET", "/data/reviews/item-1", { ...own, Cookie })],
    [401, await send(port, "GET", "/data/checkpoints/item-1", { ...own, Cookie })],
    [404, await send(port, "GET", "/data/checkpoints/..%2Fitem-1", signedIn)],
    [405, await send(port, "POST", "/data/board", { ...signedIn, ...login })],
    [404, await send(port, "GET", "/v1/projects/proj-1/work", signedIn)],
    [404, await send(port, "GET", "/../package.json", signedIn)],
  ] as const;
  for (const [status, reply] of refused) {
    assert.equal(reply.status, status);
    assert.doesNotMatch(reply.body, /EX-1/);
  }
  const page = await send(port, "GET", "/?ui=classic", { Host: own.Host });
  for (const { body, headers } of [page, good, ...refused.map(([, reply]) => reply)])
    assert.ok(!JSON.stringify([body, headers]).includes(LOGIN));
  assert.match(
    String(page.headers["content-security-policy"]),
    /default-src 'none'; script-src 'self'; style-src 'self';/,
  );

  const preview = await send(port, "GET", "/", { Host: own.Host });
  assert.equal(page.status, 200);
  assert.equal(preview.status, 200);
  assert.doesNotMatch(String(page.headers["content-security-policy"]), /font-src/);
  assert.equal(
    preview.headers["content-security-policy"],
    `${page.headers["content-security-policy"]}; font-src 'self'`,
  );
  assert.match(preview.body, /next-theme.js/);
  assert.equal((await send(port, "GET", "/next.html", { Host: own.Host })).status, 404);

  // Five wrong tries end a code, so nobody can guess one.
  const next = newCode();
  for (let tries = 0; tries < 5; tries += 1) assert.equal((await enter("AAAA-AAAA")).status, 403);
  assert.equal((await enter(next)).status, 403);

  // While one program changes the code, another waits. Else a sign-in could remove the code that was just made.
  const lock = new DatabaseSync(join(folder, "lock"));
  lock.exec("BEGIN EXCLUSIVE");
  let free = false;
  const made = newCodeLater().then(() => free);
  await setTimeout(1_000);
  free = true;
  lock.close();
  assert.equal(await made, true, "a code was made while another change was under way");

  // Neither the code nor the session can be read from the folder, and a restart signs nobody out.
  const stored = readdirSync(folder).map((name) => readFileSync(join(folder, name), "utf8"));
  assert.ok(!stored.join().includes(Cookie.split("=")[1] ?? ""));
  const closed = once(first, "close");
  first.kill("SIGTERM");
  assert.deepEqual(await closed, [0, null]);
  await board.start();
  assert.equal((await read(signedIn)).status, 200);

  // Sign-out revokes one pair on the server, even if the caller ignores the cookie deletion.
  const second = await enter(newCode());
  const other = {
    ...own,
    Cookie: second.headers["set-cookie"]?.[0]?.split(";")[0] ?? "",
    "X-Board-Key": JSON.parse(second.body).key,
  };
  const logout = (headers: Record<string, string> = {}) =>
    send(port, "POST", "/logout", { ...login, ...signedIn, ...headers }, "{}");
  assert.equal((await send(port, "GET", "/logout", { ...login, ...signedIn })).status, 405);
  assert.equal((await logout({ Origin: "http://factory.localhost:1" })).status, 403);
  assert.equal((await logout({ "Sec-Fetch-Site": "same-site" })).status, 403);
  assert.equal((await logout({ "Content-Type": "text/plain" })).status, 403);
  assert.equal((await logout({ "X-Board-Key": other["X-Board-Key"] })).status, 401);
  assert.equal((await read(signedIn)).status, 200);
  const left = await logout();
  assert.equal(left.status, 200);
  assert.match(String(left.headers["set-cookie"]), new RegExp(`^board-${port}=; .*Path=/; Max-Age=0$`));
  assert.equal((await read(signedIn)).status, 401);
  assert.equal((await read(other)).status, 200);
});

// The login can expire between reading the items and reading the inbox, a mark or the change.
test("only a login or project refusal invalidates the shared board, even on an item read", {
  timeout: 60_000,
}, async (t) => {
  const board = await setup(t);
  const { apiUrl, newCode } = board;
  let deny = /\/inbox$/;
  let missing: RegExp | undefined;
  let unavailable = false;
  const held = Promise.withResolvers<ServerResponse>();
  let holdBoard = false;
  const proxy = createHttpServer(({ url, headers }, response) => {
    const path = new URL(url ?? "/", apiUrl);
    if (holdBoard && path.pathname.endsWith("/work")) return held.resolve(response);
    if (unavailable && (deny.test(path.pathname) || path.pathname.endsWith("/work")))
      return response.writeHead(500).end();
    if (missing?.test(path.pathname)) path.pathname = path.pathname.replace("/proj-1/", "/missing/");
    else if (deny.test(path.pathname)) delete headers.authorization;
    request(path, { headers: { ...headers, host: path.host } }, (reply) => {
      response.writeHead(reply.statusCode ?? 500, reply.headers);
      reply.pipe(response);
    }).end();
  }).listen(0, "127.0.0.1");
  t.after(() => proxy.close());
  await once(proxy, "listening");
  const at = proxy.address();
  assert.ok(at && typeof at === "object");
  await board.start({ FACTORY_API_URL: `http://127.0.0.1:${at.port}` });
  const { port, address } = board;
  const own = { Host: `factory.localhost:${port}`, "Sec-Fetch-Site": "same-origin" };
  const login = { ...own, Origin: address, "Content-Type": "application/json" };
  const entered = await send(port, "POST", "/login", login, JSON.stringify({ code: newCode() }));
  const Cookie = entered.headers["set-cookie"]?.[0]?.split(";")[0] ?? "";
  const read = (path: string) =>
    send(port, "GET", `/data/${path}`, { ...own, Cookie, "X-Board-Key": JSON.parse(entered.body).key });
  for (const [part, path] of [
    [/\/work$/, "board"],
    [/\/inbox$/, "board"],
    [/\/mark$/, "board"],
    [/\/approvals\/appr-2$/, "approvals/appr-2"],
    [/\/evidence\//, "approvals/appr-2"],
    [/\/spend$/, "usage/item-2"],
    [/\/spend$/, "numbers"],
    [/\/review$/, "reviews/item-2"],
    [/\/path$/, "checkpoints/item-2"],
    [/\/activity$/, "activity/run-2"],
    [/\/tickets$/, "queue"],
  ] as const) {
    deny = part;
    if (path !== "board") assert.equal((await read("board")).status, 200);
    const { status, body } = await read(path);
    assert.deepEqual([status, JSON.parse(body)], [502, { problem: "login_refused" }], part.source);
    // A reload starts with the board. It must wait until project access is confirmed.
    unavailable = true;
    const reload = await read("board");
    assert.equal(reload.status, 502, part.source);
    assert.deepEqual(JSON.parse(reload.body), { problem: "login_refused" });
    unavailable = false;
  }
  // A concurrent board read is shared with other tabs. Cancel it at the factory, too.
  deny = /\/spend$/;
  holdBoard = true;
  const reading = read("board");
  const pending = await held.promise;
  const closed = once(pending, "close");
  assert.equal((await read("usage/item-2")).status, 502);
  assert.deepEqual(JSON.parse((await reading).body), { problem: "login_refused" });
  await closed;

  // The login works again, but the original item and some approval details are still out of reach.
  holdBoard = false;
  missing = /\/spend$|\/mark$|\/evidence\//;
  const restored = await read("board");
  assert.equal(restored.status, 200);
  assert.equal(JSON.parse(restored.body).approvals[0].critical.state, "unknown");
  assert.equal(JSON.parse((await read("approvals/appr-2")).body).change.state, "unreadable");
  for (const path of ["usage/item-2", "approvals/missing"]) {
    assert.deepEqual(JSON.parse((await read(path)).body), { problem: "no_answer" });
    assert.equal((await read("board")).status, 200);
  }

  // The same missing item must uncover lost project access even with a cached board.
  missing = /\/spend$|\/work$/;
  assert.deepEqual(JSON.parse((await read("usage/item-2")).body), { problem: "login_refused" });
  assert.deepEqual(JSON.parse((await read("board")).body), { problem: "login_refused" });
  missing = /\/spend$/;
  assert.equal((await read("board")).status, 200);
});

// Why: a slow factory would get slower with every open tab, if each of them started a question of its own.
test("all tabs share one question for as long as the factory takes", { timeout: 60_000 }, async (t) => {
  const board = await setup(t);
  const { newCode } = board;
  const asked: { readonly url: string | undefined; readonly response: ServerResponse }[] = [];
  const slow = createHttpServer(({ url }, response) => {
    asked.push({ url, response });
    slow.emit("asked");
  }).listen(0, "127.0.0.1");
  t.after(() => slow.close());
  await once(slow, "listening");
  const at = slow.address();
  assert.ok(at && typeof at === "object");
  await board.start({ FACTORY_API_URL: `http://127.0.0.1:${at.port}` });
  const { port, address } = board;
  const own = { Host: `factory.localhost:${port}`, "Sec-Fetch-Site": "same-origin" };
  const login = { ...own, Origin: address, "Content-Type": "application/json" };
  const entered = await send(port, "POST", "/login", login, JSON.stringify({ code: newCode() }));
  const Cookie = entered.headers["set-cookie"]?.[0]?.split(";")[0] ?? "";
  for (const path of ["/data/board", "/data/activity/run-1"]) {
    asked.length = 0;
    const read = () => send(port, "GET", path, { ...own, Cookie, "X-Board-Key": JSON.parse(entered.body).key });
    const first = read();
    await once(slow, "asked");
    // Longer than a finished answer is kept.
    await setTimeout(4_500);
    const second = read();
    await setTimeout(500);
    // One page can need several answers of the factory, but asks for each once.
    assert.equal(new Set(asked.map(({ url }) => url)).size, asked.length, path);
    for (const { response } of asked) response.writeHead(500).end();
    for (const { status, body } of await Promise.all([first, second]))
      assert.deepEqual([status, JSON.parse(body)], [502, { problem: "no_answer" }]);
  }
});

const sidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** The server's own answer to a question of the page. The browser adds one header that a forwarded question lacks. */
const passed = async (route: Route) =>
  route.fetch({ headers: { ...(await route.request().allHeaders()), "sec-fetch-site": "same-origin" } });

interface Answered {
  readonly projectId: string;
  readonly items: readonly {
    readonly ticket: { readonly key: string };
    readonly reason: { readonly ciWaitUntil?: string };
  }[];
  readonly approvals: readonly {
    readonly approvalId: string;
    readonly itemId?: string;
    readonly scopeDigest: string;
  }[];
}
/** What the board's server says now, as the page gets it. */
const answered = (page: Page): Promise<Answered> =>
  page.evaluate(async () => {
    const headers = { "X-Board-Key": localStorage.getItem("board-key") ?? "" };
    return (await fetch("/data/board", { headers })).json();
  });

/** The board in the installed browser, signed in: a download of one would cost more than all the rest. */
async function opened(t: TestContext, withQueue = false) {
  const board = await setup(t, withQueue);
  await board.start();
  const browser: Browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const clean = async () => {
    const { violations } = await new AxeBuilder({ page }).analyze();
    assert.deepEqual(
      violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)]),
      [],
    );
  };
  return { board, browser, context, page, clean };
}

async function checkBackwardFocus(page: Page, label: string) {
  const stops = page.locator("main a:visible, main button:enabled:visible, main summary:visible");
  await stops.last().focus();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  for (let i = await stops.count(); i > 1; i--) {
    await page.keyboard.press("Shift+Tab");
    const gap = await page.locator("main :focus").evaluate((el) => {
      const banner = document.querySelector(".old");
      if (!banner) throw new Error("Missing notice");
      const style = getComputedStyle(el);
      return (
        el.getBoundingClientRect().top -
        banner.getBoundingClientRect().bottom -
        parseFloat(style.outlineOffset) -
        parseFloat(style.outlineWidth)
      );
    });
    assert.ok(gap >= 0, `${label}, stop ${i}, gap ${gap}`);
  }
}

async function checkDecisionText(page: Page, label: string) {
  const body = await page.locator("body").evaluate((el) => getComputedStyle(el).fontSize);
  const sizes = await page.evaluate(() => {
    const style = (selector: string) => {
      const el = document.querySelector(selector);
      if (!el) throw new Error(selector);
      return getComputedStyle(el);
    };
    return {
      prose: style(".lines.prose").fontSize,
      diff: style(".lines:not(.prose) [data-file]").fontSize,
      paragraph: parseFloat(style("main p:not(.since)").maxWidth),
      warnings: parseFloat(style(".points").maxWidth),
      lists: [style(".points li").listStyleType, style(".subjects li").listStyleType],
      title: style("h1").fontSize,
      key: style("h1 code").fontSize,
    };
  });
  assert.equal(sizes.prose, body, label);
  assert.ok(parseFloat(sizes.diff) < parseFloat(body), label);
  assert.equal(sizes.key, sizes.title, label);
  // About 70 ordinary letters at half an em each.
  assert.ok(sizes.paragraph <= 35 * parseFloat(body), label);
  assert.equal(sizes.warnings, sizes.paragraph, label);
  assert.deepEqual(sizes.lists, ["disc", "disc"], label);
}

// The notice wraps differently with the window width and the reason the board stopped answering.
test("the stale notice leaves keyboard focus and file destinations in view", async (t) => {
  const { board, page } = await opened(t, true);
  await page.goto(`${board.address}/?ui=classic`);
  await page.getByLabel("One-time code").fill(board.newCode());
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Ask Linear now" }).waitFor();
  await page.route("**/data/board", (route) => route.abort());
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const notice = page.getByText(/^The board doesn't answer/);
  await notice.waitFor();

  for (const item of [false, true]) {
    if (item) {
      await page.getByRole("link", { name: "EX-2 Drop the old audit columns" }).click();
      await page.getByText(/^End of the change: /).waitFor();
    }
    for (const theme of ["Solarized Dark", "Paper"]) {
      await page.getByRole("radio", { name: theme }).click();
      for (const width of [400, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        const label = `${theme} ${width} ${item ? "item" : "board"}`;
        const body = await page.locator("body").evaluate((el) => getComputedStyle(el).fontSize);
        assert.equal(await notice.evaluate((el) => getComputedStyle(el).fontSize), body, label);
        for (const radio of await page.getByRole("radio").all())
          assert.ok(
            (await radio.evaluate((el) => el.getBoundingClientRect().height)) >= tokens.sizePx.controlMin,
            label,
          );

        await checkBackwardFocus(page, label);
        if (item) {
          await page.locator(".files a").first().press("Enter");
          const target = await page.locator(":target").evaluate((el) => el.getBoundingClientRect().top);
          const bottom = await page.locator(".old").evaluate((el) => el.getBoundingClientRect().bottom);
          assert.ok(target >= bottom && target < 800, `${label}, file at ${target}, notice ends at ${bottom}`);
        } else {
          const mark = await page
            .locator("summary")
            .first()
            .evaluate((el) => getComputedStyle(el, "::before").fontSize);
          assert.ok(parseFloat(mark) > parseFloat(body), label);
        }
      }
    }
  }
});

// Why: the server may have restarted with new page assets.
test("Load the page again requests a new document", async (t) => {
  const { board, page } = await opened(t);
  await page.route("**/data/**", (route) => route.abort());
  await page.goto(`${board.address}/?ui=classic`);
  await Promise.all([
    page.waitForRequest((request) => request.isNavigationRequest(), { timeout: 5_000 }),
    page.getByRole("button", { name: "Load the page again" }).click(),
  ]);
});

// Why: even when the response body breaks, the status alone ends the session.
test("a 401 from the board, usage, approval or queue returns the page to sign-in", async (t) => {
  const { board, page } = await opened(t);
  await page.route("**/data/**", (route) =>
    route.request().url().endsWith("/board") ? route.fulfill({ json: sampleBoard() }) : route.abort(),
  );
  for (const path of ["/data/board", "/data/usage/item-2", "/data/approvals/appr-2", "/data/queue"]) {
    await page.goto("about:blank");
    await page.goto(board.address + (path === "/data/queue" ? "/?ui=classic#/items/item-2" : "/?ui=classic"));
    await page.getByText("proj-1", { exact: true }).waitFor();
    await page.evaluate((path) => {
      const get = window.fetch;
      window.fetch = async (input, init) => {
        if (input !== path) return get(input, init);
        const body = new ReadableStream({ start: (stream) => stream.error(new Error("disconnected")) });
        return new Response(body, { status: 401 });
      };
      if (path === "/data/board") document.dispatchEvent(new Event("visibilitychange"));
      else location.hash = path === "/data/queue" ? "#/" : "#/items/item-2";
    }, path);
    await page.getByLabel("One-time code").waitFor({ timeout: 3_000 });
    assert.ok(await page.getByText("Your session has ended.").isVisible());
    assert.equal(await page.getByText("proj-1", { exact: true }).count(), 0);
    assert.equal(await page.title(), "Factory board");
  }
});

test("a refused queue or item read leaves only the login notice and sign-out", async (t) => {
  const { board, page } = await opened(t, true);
  for (const path of ["queue", "usage/item-2", "approvals/appr-2"]) {
    await page.goto(`${board.address}/?ui=classic`);
    await page.getByLabel("One-time code").fill(board.newCode());
    await page.keyboard.press("Enter");
    const refresh = page.getByRole("button", { name: "Ask Linear now" });
    await refresh.waitFor();
    const route = path === "queue" ? /\/data\/queue(\/now)?$/ : `**/data/${path}`;
    await page.route(route, (request) => request.fulfill({ status: 502, json: { problem: "login_refused" } }));
    if (path === "queue") await refresh.click();
    else await page.getByRole("link", { name: "EX-2 Drop the old audit columns" }).click();
    await page.getByText("The factory no longer accepts the board's login.").waitFor();
    assert.doesNotMatch(await page.locator("body").innerText(), /proj-1|EX-|Drop the old|Agent time|approval/i);
    assert.equal(await page.locator("a, pre").count(), 0);
    assert.equal(await page.title(), "Factory board");
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.getByLabel("One-time code").waitFor();
    await page.unroute(route);
  }
});

test("the board recovers from a refused login even when the item's usage stays unavailable", async (t) => {
  const { board, page, context } = await opened(t);
  await page.goto(`${board.address}/?ui=classic#/items/missing`);
  await page.getByLabel("One-time code").fill(board.newCode());
  // The tab still knows an item that the factory no longer has.
  const answer = sampleBoard({ asOf: new Date().toISOString(), approvals: [] });
  const [row] = answer.items;
  assert.ok(row);
  const items = [{ ...row, status: { ...row.status, itemId: "missing" } }];
  await page.route("**/data/board", (route) => route.fulfill({ json: { ...answer, items } }));
  await page.route(
    "**/data/usage/missing",
    (route) => route.fulfill({ status: 502, json: { problem: "login_refused" } }),
    { times: 1 },
  );
  await page.keyboard.press("Enter");
  await page.getByText("The factory no longer accepts the board's login.").waitFor();
  await page.getByText("Agent time and tokens: Unknown.").waitFor({ timeout: 15_000 });
  assert.equal(await page.title(), "EX-1 · Factory board");
  const other = await context.newPage();
  await other.goto(`${board.address}/?ui=classic`);
  await other.getByText("Critical change", { exact: true }).waitFor();
});

test("the header signs out from the board and an item, keeping the address", async (t) => {
  const { board, page, context } = await opened(t);
  await page.goto(`${board.address}/?ui=classic`);
  const code = page.getByLabel("One-time code");
  await code.waitFor();
  assert.equal(await page.getByText("Your session has ended.").count(), 0);
  for (const hash of ["", "#/items/item-2"]) {
    await page.goto(`${board.address}/?ui=classic${hash}`);
    await code.fill(board.newCode());
    await page.keyboard.press("Enter");
    await page.getByText("proj-1", { exact: true }).waitFor();
    const leave = page.locator("header").getByRole("button", { name: "Sign out" });
    assert.ok(await leave.isVisible());
    // Another tab hears of it from the browser alone, because a tab out of sight asks nothing.
    const other = await context.newPage();
    await other.goto(`${board.address}/?ui=classic${hash}`);
    await other.getByText("proj-1", { exact: true }).waitFor();
    await other.route("**/data/**", () => {});
    await leave.click();
    await code.waitFor();
    await other.getByLabel("One-time code").waitFor();
    assert.equal(await other.getByText("proj-1", { exact: true }).count(), 0);
    await other.close();
    assert.equal(page.url(), `${board.address}/?ui=classic${hash}`);
    assert.equal(await page.getByText("proj-1", { exact: true }).count(), 0);
    assert.equal(await page.evaluate(() => localStorage.getItem("board-key")), null);
    assert.equal((await context.cookies()).length, 0);
  }
});

test("a failed start stands apart from what needs the owner, and counts today even when nothing else ended", async (t) => {
  const { board, page } = await opened(t);
  const answer = sampleBoard({ approvals: [] });
  await page.clock.setFixedTime(new Date(answer.asOf));
  await page.goto(`${board.address}/?ui=classic`);
  await page.getByLabel("One-time code").fill(board.newCode());
  const [, , row, closed] = answer.items;
  assert.ok(row && closed);
  const delivered = { ...closed, status: { ...closed.status, lastTransitionAt: answer.asOf } };
  const failed = {
    ...row,
    startedAt: answer.asOf,
    status: { ...row.status, status: "failed", lastTransitionAt: undefined },
    reason: { ...row.reason, endReason: "start_not_delivered" },
  };
  await page.route("**/data/board", (route) => route.fulfill({ json: { ...answer, items: [failed] } }));
  await page.keyboard.press("Enter");
  const failures = page.locator("section").filter({ hasText: "Failed today" });
  await failures.getByText("The start could not be delivered.").waitFor();
  assert.equal(await page.title(), "Factory board");
  await page.getByText("Today: 0 delivered, 1 failed", { exact: true }).waitFor();
  await page.route("**/data/board", (route) => route.fulfill({ json: { ...answer, items: [failed, delivered] } }));
  await page.reload();
  await page.locator("summary").getByText("Today: 1 delivered, 1 failed", { exact: true }).waitFor();
  assert.equal(await page.locator("details").getByText("EX-3").count(), 0);
});

// Why: the owner decides by what this page says. It must name what waits for them, and must never say that nothing
// does when it can't know.
test("the page shows what waits for the owner, and says so when it no longer knows", {
  timeout: 120_000,
}, async (t) => {
  const { board, browser, context, page, clean } = await opened(t);
  /** Every file that the browser loads from the board. */
  const loaded = new Set<string>();
  const problems: string[] = [];
  page.on("response", (response) => loaded.add(response.url()));
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    // The browser itself reports the answers before the login.
    if (message.type() === "error" && !/status of 40[13]/.test(message.text())) problems.push(message.text());
  });

  await page.goto(`${board.address}/?ui=classic`);
  await page.getByLabel("One-time code").fill("AAAA-AAAA");
  await page.keyboard.press("Enter");
  await page.getByRole("alert").getByText("There is no valid code now").waitFor();
  await clean();
  await page.getByLabel("One-time code").fill(board.newCode());
  await page.keyboard.press("Enter");

  const region = (name: string) => page.locator("section").filter({ has: page.getByRole("heading", { name }) });
  const approvals = region("Waits for your approval").getByRole("listitem");
  const critical = approvals.filter({ hasText: "EX-2" });
  await critical.getByText("Critical change", { exact: true }).waitFor();
  await critical.getByText("A revert does not bring the data back.").waitFor();
  assert.equal(await page.getByText("approve appr-2").count(), 0, "a decision comes after the change was read");
  await approvals.filter({ hasText: "EX-3" }).getByText("No rule calls it critical").waitFor();
  // Two approvals, two items that need the owner for something else, and one that is stuck.
  assert.equal(await page.title(), "(5) Factory board");
  const look = region("Needs you for something else");
  const question = look.getByRole("listitem").filter({ hasText: "EX-4" });
  await question.getByText("The agent has a question.", { exact: true }).waitFor();
  await question.getByText("It can't be answered here or in the terminal.").waitFor();
  const { items } = await answered(page);
  const until = new Date(items.find(({ ticket }) => ticket.key === "EX-6")?.reason.ciWaitUntil ?? "");
  const time = until.toISOString().slice(0, 16).replace("T", " ");
  await look.getByText("A check on the pull request failed: unit_test.", { exact: true }).waitFor();
  await look.getByText(`Next: you can rerun the check at the code host. The factory waits until ${time} UTC`).waitFor();
  await look.getByText("The ticket is accepted. No progress is recorded.").waitFor();
  await region("Under way").getByText("An agent is working on the change.").waitFor();
  await region("State unknown").getByText("EX-9").waitFor();
  // A title is text, whatever is in it.
  await region("Under way").getByText("<img src=x onerror=alert(1)>").waitFor();
  assert.equal(await page.getByText("Move the settings page").isVisible(), false);
  await page.locator("summary").press("Enter");
  await page.getByText("CI failed. Nothing was merged. (ci_failed)").waitFor();
  // The one that ended last comes first. Today's are counted, with a word about how many were looked at.
  const ended = page.locator("details");
  assert.match(await ended.getByRole("listitem").first().innerText(), /EX-10/);
  const dayOf = (minutes: number) => new Date(Date.now() - minutes * 60_000).toDateString();
  const delivered = dayOf(2) === dayOf(0) ? 1 : 0;
  await ended.getByText(`Today: ${delivered} delivered, 0 failed (of the 25 started last)`, { exact: true }).waitFor();
  await region("Under way")
    .getByText(/^Started 34 min ago, last step 4 min ago$/)
    .waitFor();
  await clean();
  await page.setViewportSize({ width: 400, height: 800 });
  assert.equal(await sidewaysScroll(page), 0);
  await clean();
  assert.deepEqual(problems, []);
  const files = [...loaded].filter((url) => !url.endsWith("/login") && !url.includes("/data/"));
  assert.ok(files.length > 2 && files.some((url) => url.endsWith(".js")));
  for (const url of files) {
    const { pathname, host } = new URL(url);
    assert.equal(host, new URL(board.address).host);
    const { status, body } = await send(board.port, "GET", pathname, { Host: host });
    assert.equal(status, 200);
    assert.ok(!body.includes(LOGIN), `${pathname} holds the factory's login`);
  }

  // A page that comes back after hours says so at once, before any answer and before its clock ticks again.
  // The clock belongs to a whole context, so this page gets its own, signed in as the first.
  const asleep = await browser.newContext({ storageState: await context.storageState() });
  const slept = await asleep.newPage();
  await slept.clock.install();
  await slept.goto(`${board.address}/?ui=classic`);
  await slept.getByText("Critical change", { exact: true }).waitFor();
  await slept.route("**/data/board", () => {});
  await slept.clock.pauseAt(Date.now() + 1_000);
  await slept.clock.setSystemTime(Date.now() + 3 * 3_600_000);
  assert.equal(await slept.getByText(/^This is how it was at /).count(), 0);
  await slept.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await slept.getByText(/^This is how it was at .*\d\d:\d\d\.$/).waitFor();
  await slept.getByText("Started 34 min ago, last step 4 min ago", { exact: true }).waitFor();
  await slept.getByText("A check on the pull request failed: unit_test.", { exact: true }).waitFor();
  await asleep.close();

  await board.answers("no-inbox");
  await page.getByText("Unknown: the inbox can't be read, so an approval may be waiting.").waitFor();
  // The numbers are heard as well as seen.
  const spoken = page.getByRole("status");
  await board.answers("usual");
  await spoken.getByText("2 approvals wait for you").waitFor({ state: "attached" });
  await board.answers("all-ended");
  await spoken.getByText("0 approvals wait for you").waitFor({ state: "attached" });
  // Older tickets are not in the answer, and none of them can be open.
  await region("Under way").getByText("Nothing is under way.").waitFor();
  assert.equal(await region("Under way").locator(".count").textContent(), "0");
  await board.answers("empty");
  await page.getByText("No approval waits for you.").waitFor();
  await board.answers("revoked");
  await page.getByText("The factory no longer accepts the board's login.").waitFor();
  assert.equal(await page.locator("header, section").count(), 0);
  assert.ok(await page.getByRole("button", { name: "Sign out" }).isVisible());
  await clean();
});

// Why: an approval can't be taken back. What the owner reads has to be the change that the button names, all of it or
// with a word about what is missing, and only as long as it waits.
test("an item shows the exact change its approval is about, and no button once that is not sure", {
  timeout: 180_000,
}, async (t) => {
  const { board, page, clean } = await opened(t);
  await page.goto(`${board.address}/?ui=classic`);
  await page.getByLabel("One-time code").fill(board.newCode());
  await page.keyboard.press("Enter");
  // By keyboard alone, past the projects, the numbers, the theme switch and sign-out to the first card and into it.
  await page.getByRole("link", { name: "EX-2 Drop the old audit columns" }).waitFor();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  const heading = page.getByRole("heading", { level: 1 });
  await heading.getByText("Drop the old audit columns").waitFor();
  assert.equal(await heading.evaluate((element) => element === document.activeElement), true);
  assert.equal(await heading.evaluate((el) => getComputedStyle(el).outlineWidth), `${tokens.sizePx.focusWidth}px`);

  const approve = page.getByRole("button", { name: /^Approve/ });
  // A file that can't be shown leaves no button, but says where to look and where to decide.
  const elsewhere = page.locator(".warn", { hasText: "Decide this one in the terminal." });
  await elsewhere.getByText("logo.png", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: /^(Approve|Reject|Send back)/ }).count(), 0);
  const lines = await page
    .locator("section", { hasText: "The exact change" })
    .locator(".lines > div")
    .allTextContents();
  assert.ok(lines.includes("!+drop table audit_old; -- \\u{202e}elbat a ton\\u{200b}"));
  assert.ok(lines.includes("!+\\x{ff}"));
  assert.ok(lines.includes(" <script>alert(1)</script>"));
  assert.ok(lines.some((line) => line.startsWith("BINARY FILE") && line.endsWith("ITS CONTENT IS NOT SHOWN.")));
  assert.doesNotMatch(await page.locator("body").innerText(), /[^\P{Cc}\n\t]|\p{Cf}/u);
  await page.getByText("the content of 1 binary file").waitFor();
  await page.getByText(/^End of the change: \d+ bytes of commit [0-9a-f]{40}\.$/).waitFor();
  const critical = page.getByRole("list", { name: "What makes it critical" });
  await critical.getByText("db/2.sql", { exact: true }).waitFor();
  await page.getByText("db/\\u{fe0f}2.sql\\u{a}\\u{9}\\u{202e}", { exact: true }).waitFor();
  const digestNow = async () =>
    (await answered(page)).approvals.find(({ approvalId }) => approvalId === "appr-2")?.scopeDigest;
  const before = await digestNow();
  assert.match(before ?? "", /^sha256:[0-9a-f]{64}$/);

  // Where the change has a page on the code host, the way there stands at the decision.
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
  const there = elsewhere.getByRole("link", { name: "pull request #7" });
  await there.waitFor();
  assert.equal(await there.getAttribute("href"), "https://example.org/o/r/pull/7");
  await page.unroute("**/data/board");
  await there.waitFor({ state: "detached" });

  // Each warning of the card stands on top, right at the decision and marked in the text itself.
  const warnings = [
    "Checks now: not started for this commit.",
    "Not searched for: other words of the ticket. Compare the texts above and the files yourself.",
    "Not checked: changes to files that were hidden from the agent, changes to contract tests that nobody agreed to, and code taken over from an experiment.",
    "No second agent checked this change. Only you and the repository's checks stand before the merge.",
  ];
  const asks = page.locator("section", { has: page.getByRole("heading", { name: "Approving would" }) });
  const decide = page.locator("section", { has: page.getByRole("heading", { name: "Decide", exact: true }) });
  assert.deepEqual(await asks.locator(".points > li").allTextContents(), warnings);
  assert.deepEqual(await asks.locator('.lines > [data-sign="!"]').allTextContents(), warnings);
  const place = (locator: Locator) => locator.evaluate((element) => element.getBoundingClientRect().top + scrollY);
  assert.ok((await place(asks.locator(".points"))) < (await place(asks.locator(".lines").first())));
  // A link leads to each file and to the decision. It holds the file's number, because the name is from the change.
  const links = page.getByRole("navigation", { name: "The change" }).getByRole("link");
  assert.deepEqual(await links.allTextContents(), ["db/2.sql", "logo.png", "Go to “Decide”"]);
  // Two names can differ in white space alone.
  assert.equal(
    await links
      .first()
      .locator("code")
      .evaluate((name) => getComputedStyle(name).whiteSpace),
    "pre-wrap",
  );
  for (const [index, place] of ["1/1", "1/2", "1/decide"].entries()) {
    await links.nth(index).press("Enter");
    assert.equal(await page.evaluate(() => location.hash), `#/items/item-2/${place}`);
    const top = await page.locator(":target").evaluate((element) => element.getBoundingClientRect().top);
    assert.ok(top >= 0 && top < (page.viewportSize()?.height ?? 0), `${place} is at ${top}`);
    await heading.getByText("Drop the old audit columns").waitFor();
  }
  // The names above the code of a file are neither added nor removed code.
  const signs = await page
    .locator(".lines > div")
    .evaluateAll((all) =>
      all.flatMap((line) => (/^(---|\+\+\+|-select)/.test(line.textContent) ? [line.getAttribute("data-sign")] : [])),
    );
  assert.deepEqual(signs, [null, null, "-"]);
  await clean();
  await page.setViewportSize({ width: 400, height: 800 });
  assert.equal(await sidewaysScroll(page), 0);
  await clean();

  // The lines of the text that the change has about itself stand apart, each with its written-out end before it.
  const parts = await page.locator(".part").allTextContents();
  assert.ok(parts.includes("- The page shows it, with a link.\\n"));

  // The request is replaced while its first answer is still on its way. What stands here then belongs together.
  const late = Promise.withResolvers<void>();
  const held = Promise.withResolvers<void>();
  const delivered = Promise.withResolvers<void>();
  await page.route(
    "**/data/approvals/appr-2",
    async (route) => {
      const old = await passed(route);
      held.resolve();
      await late.promise;
      // The page has given this question up, so nobody may be left to answer.
      await route.fulfill({ response: old }).catch(() => {});
      delivered.resolve();
    },
    { times: 1 },
  );
  await page.reload();
  await held.promise;
  await board.answers("changed");
  await page.getByText("The request changed while this page was open.").waitFor();
  await approve.waitFor();
  late.resolve();
  await delivered.promise;
  // Once it answers a later question, the page is done with everything that came before.
  await page.evaluate(() => new Promise((next) => requestAnimationFrame(next)));
  const change = page.locator("section", { hasText: "The exact change" }).locator(".lines > div");
  assert.deepEqual((await change.allTextContents()).slice(-2), ["-select 1;", "+drop table invoices;"]);
  const now = await digestNow();
  assert.notEqual(now, before);
  assert.equal(await approve.textContent(), "Approve this critical change");
  assert.deepEqual(await decide.locator(".points > li").allTextContents(), warnings);
  assert.ok((await place(decide.locator(".points"))) < (await place(approve)));
  // The button names the new change and not the one from before. This answer is lost, so nothing changes yet.
  // Else the next board can bring its receipt before the page is read here.
  board.control.hideReceipts = true;
  board.control.lose = "SubmitApprovalDecision";
  board.control.hideReceipts = true;
  await approve.press("Enter");
  await page.getByText("It is not known whether the factory got your approval.").waitFor();
  board.control.hideReceipts = false;
  assert.equal(board.calls.at(-1)?.body.payload.expectedDigest, now);
  board.control.hideReceipts = false;

  // One of the two answers says that no decision is possible: no command. Once both agree, it is back.
  await page.route("**/data/approvals/appr-2", async (route) => {
    const response = await passed(route);
    await route.fulfill({ response, json: { ...(await response.json()), decidable: false } });
  });
  await page.reload();
  await page.getByText("The factory takes no decision on this now.").waitFor();
  assert.equal(await approve.count(), 0);
  await page.unroute("**/data/approvals/appr-2");
  await approve.waitFor();

  // Back to a request that stood here before: what was here in between is gone, and that is said.
  const replaced = page.getByText("The request changed while this page was open.");
  await page.reload();
  await approve.waitFor();
  assert.equal(await replaced.count(), 0);
  // Whoever is at a button then hears it, and whether the code is another one than just before.
  for (const [scenario, code] of [
    ["other-rules", "The code change is different."],
    ["usual", "The code change is the same. Something else in the request is different."],
    ["changed", "The code change is different."],
  ] as const) {
    await page.getByRole("link", { name: "Go to “Decide”" }).focus();
    await board.answers(scenario);
    await page.getByText(`Below stands the new one. Read it again. ${code}`).waitFor();
    assert.equal(await replaced.count(), 1, scenario);
    assert.match(String(await page.evaluate(() => document.activeElement?.textContent)), /^The request changed while/);
  }

  // The request and the change have to be about the same number of files.
  await page.route("**/data/approvals/appr-2", async (route) => {
    const response = await passed(route);
    const { would, ...rest } = await response.json();
    const other = would.map((line: string) => line.replace(/^Files changed: 1$/, "Files changed: 3"));
    await route.fulfill({ response, json: { ...rest, would: other } });
  });
  assert.equal(await page.getByText("Don't approve it before you know why.").count(), 0);
  await page.reload();
  const differs = "The request speaks of 3 changed files, and the change has 1. Don't approve it before you know why.";
  await page.getByText(differs).first().waitFor();
  assert.equal(await page.getByText(differs).count(), 2);
  await page.unroute("**/data/approvals/appr-2");

  // Gone from an inbox that was not read to its end is not gone.
  const gone = page.getByText("The request that stood here no longer waits.");
  await board.answers("decided-unread");
  await page.getByText("Unknown: the inbox can't be read in full, so an approval may be waiting.").waitFor();
  assert.equal(await gone.count(), 0);
  await board.answers("decided");
  await gone.waitFor();
  assert.equal(await page.getByText("appr-2").count(), 0);
  assert.equal(await page.getByText("The exact change").count(), 0);

  // The way back ends where it began.
  await page.getByRole("link", { name: "Back to the board" }).press("Enter");
  await page.getByRole("heading", { level: 1, name: "Factory board" }).waitFor();
  assert.match(String(await page.evaluate(() => document.activeElement?.textContent)), /^EX-2 /);
  await page.locator("summary").press("Enter");
  await page.getByRole("link", { name: "EX-11" }).press("Enter");
  await page.getByRole("link", { name: "Back to the board" }).press("Enter");
  await page.getByRole("link", { name: "EX-11" }).waitFor();
  assert.match(String(await page.evaluate(() => document.activeElement?.textContent)), /^EX-11 /);

  // An item that is being cancelled needs nobody, even if its approval is not cleared away yet.
  await board.answers("stopping");
  const ending = page.getByRole("listitem").filter({ hasText: "EX-2" });
  await ending.getByText("The item is being cancelled.").waitFor();
  assert.equal(await ending.getByText("Needs you").count(), 0);
  await page.getByRole("status").getByText("1 approval waits for you").waitFor({ state: "attached" });

  // No command when the change can't be read, is another one, can't be decided, or when nobody knows any more.
  const open = async () => {
    await page.goto(`${board.address}/?ui=classic#/items/item-2`);
    await page.reload();
  };
  for (const [scenario, says] of [
    ["no-change", "The change can't be read at the moment, so nothing of it is shown."],
    ["other-change", "What the factory sent is not the change that this approval is about"],
    ["undecidable", "The factory takes no decision on this now."],
    ["no-inbox", "Unknown: the inbox can't be read in full, so an approval may be waiting."],
  ] as const) {
    await board.answers(scenario);
    await open();
    await page.getByText(says).waitFor();
    assert.equal(await approve.count(), 0, scenario);
    assert.equal(await page.getByText("something else").count(), 0);
    assert.equal(await page.getByText("End of the change").count(), scenario === "undecidable" ? 1 : 0);
  }
  await board.answers("changed");
  await approve.waitFor();
  await board.answers("revoked");
  await page.getByText("The factory no longer accepts the board's login.").waitFor();
  assert.equal(await page.getByText("The exact change").count(), 0);
  assert.equal(await page.getByText("Drop the old audit columns").count(), 0);
  assert.equal(await approve.count(), 0);

  // A run that was stopped can go on. Both buttons are there, but only as long as that is known.
  await board.answers("stopped");
  await page.goto(`${board.address}/?ui=classic#/items/item-2`);
  await page.getByText("its work so far is lost.").waitFor();
  const [resume, cancel] = ["Let EX-2 go on", "Cancel EX-2…"].map((name) => page.getByRole("button", { name }));
  await resume?.waitFor();
  assert.equal(await cancel?.count(), 1);
  await board.answers("no-work-list");
  await page.getByText(/^The factory stopped answering/).waitFor();
  assert.equal(await page.getByText("its work so far is lost.").count(), 1);
  assert.deepEqual([await resume?.count(), await cancel?.count()], [0, 0]);

  // A change that is too long says so above and below, and never that it ends.
  await board.answers("usual");
  await page.goto(`${board.address}/?ui=classic#/items/item-3`);
  await page.getByText("You have not seen the whole change: 1002 lines are missing.").waitFor();
  assert.equal(await page.getByText("Only the first 5000 of 6002 lines are here.").count(), 1);
  assert.equal(await page.getByText("End of the change").count(), 0);
  assert.equal(await approve.count(), 0);
  await page.getByRole("button", { name: "Show all 6002 lines" }).press("Enter");
  await approve.waitFor();
  await page.getByText(/^End of the change: /).waitFor();
});

// Why: the owner pays with time and tokens. A sum with a turn missing must say so, a failed read must not look like
// "nothing used", and neither may stand in the way of a decision. Each read costs the factory a sum over all turns.
test("an item says what it used, once per step, and a failed read changes nothing else", {
  timeout: 120_000,
}, async (t) => {
  const { board, page, clean } = await opened(t);
  const reads: string[] = [];
  page.on("request", (sent) => {
    const { pathname } = new URL(sent.url());
    if (pathname.startsWith("/data/usage/")) reads.push(pathname);
  });
  await page.goto(`${board.address}/?ui=classic`);
  await page.getByLabel("One-time code").fill(board.newCode());
  await page.keyboard.press("Enter");
  await page.getByText("Critical change", { exact: true }).waitFor();
  assert.deepEqual(reads, [], "the list asks for no item's usage");

  const open = async (id: string) => {
    await page.goto(`${board.address}/?ui=classic#/items/${id}`);
    await page.reload();
    await page.getByRole("heading", { level: 1 }).waitFor();
  };
  const tokens = "Tokens: 12,300 new input, 812,000 cached input, 5,400 output";
  const without = "still at work, failed, or no numbers arrived";
  const said = page.getByText(/^(Agent time|Tokens)/);
  for (const [id, line] of [
    ["item-3", `Agent time: 14 min. ${tokens}. Read at `],
    ["item-1", `Agent time: 2 h 5 min. Tokens: None counted yet. Without 1 of 1 turns: ${without}. Read at `],
    ["item-2", `Agent time: 14 min. ${tokens}. Without 1 of 3 turns: ${without}. Read at `],
  ] as const) {
    await open(id);
    await said.waitFor();
    const text = await said.innerText();
    assert.ok(text.startsWith(line), text);
  }
  // Before the first agent there is nothing to tell, and no zero.
  await open("item-8");
  await page.getByText("Reading the agent time and tokens…").waitFor({ state: "detached" });
  assert.equal(await said.count(), 0);

  await open("item-2");
  await said.waitFor();
  reads.length = 0;
  // Two more answers of the board, with the item where it was.
  for (let answers = 0; answers < 2; answers += 1)
    await page.waitForResponse((response) => response.url().endsWith("/data/board"));
  assert.deepEqual(reads, []);
  // It goes a step on, and that read fails: the numbers from before are gone, too.
  await board.answers("next-step");
  await page.getByText("Agent time and tokens: Unknown. They can't be read. Reload the page to ask again.").waitFor();
  assert.deepEqual(reads, ["/data/usage/item-2"]);
  assert.equal(await page.getByText("12,300").count(), 0);
  await page.getByText("Decide this one in the terminal.").waitFor();
  await page.getByText(/^End of the change: /).waitFor();
  assert.equal(await page.getByText(/^This is how it was at /).count(), 0);
  await clean();
  await page.setViewportSize({ width: 400, height: 800 });
  assert.equal(await sidewaysScroll(page), 0);
  await clean();
});

// Why: these are the owner's decisions. Each has to reach the factory once and as shown, and look done only once it is.
test("the owner decides, cancels and tells the agent something with buttons", { timeout: 180_000 }, async (t) => {
  const { board, page, clean } = await opened(t);
  const { calls, control } = board;
  const button = (name: string | RegExp) => page.getByRole("button", { name });
  const last = () => [calls.at(-1)?.operation, calls.at(-1)?.body.payload];
  const lastId = () => calls.at(-1)?.body.commandId;
  const looks = async () => {
    for (const width of [400, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      // A dialog that still fades in has other colors for a moment.
      await page.evaluate(() => Promise.allSettled(document.getAnimations().map(({ finished }) => finished)));
      assert.equal(await sidewaysScroll(page), 0);
      const low = await page
        .locator("main button:visible, main textarea:visible")
        .evaluateAll((all: HTMLElement[]) => all.filter((el) => el.offsetHeight < 44).map((el) => el.textContent));
      assert.deepEqual(low, [], "every control is at least 44 px high");
      await clean();
    }
  };
  control.question = true;
  // All of this change can be shown, so it can be decided here.
  await board.answers("changed");
  await page.goto(`${board.address}/?ui=classic`);
  await page.getByLabel("One-time code").fill(board.newCode());
  await page.keyboard.press("Enter");

  // From the board to the decision.
  await page.getByRole("link", { name: "Review and decide EX-2" }).press("Enter");
  const back = button("Send back to the agent");
  await back.waitFor();
  const digest = (await answered(page)).approvals.find(({ approvalId }) => approvalId === "appr-2")?.scopeDigest;
  await back.press("Enter");
  await page.getByRole("alert").getByText("Write a reason first.").waitFor();
  assert.deepEqual(calls, []);
  await page.getByLabel("Your reason").fill("Keep the index.");
  await looks();
  // Two presses before any answer.
  await back.evaluate((element: HTMLElement) => {
    element.click();
    element.click();
  });
  await page.getByText(/^Sent back\./).waitFor();
  assert.equal(calls.length, 1);
  assert.deepEqual(last(), ["SendBackApproval", { expectedDigest: digest, note: "Keep the index." }]);

  // The answer to the rejection is lost. The same press again finds what is stored.
  control.lose = "SubmitApprovalDecision";
  control.hideReceipts = true;
  await button("Reject and end the work").press("Enter");
  await page.getByText(/^It is not known whether the factory got your rejection\./).waitFor();
  assert.equal(await page.getByText(/^Rejected/).count(), 0);
  await looks();
  assert.deepEqual(last(), [
    "SubmitApprovalDecision",
    { expectedDigest: digest, decision: "deny", note: "Keep the index." },
  ]);

  // Only one answer to a request can count, so the others wait, and the one that is repeated has its name.
  for (const name of ["Approve this critical change", "Send back to the agent", "Reject and end the work"])
    assert.equal(await button(name).isDisabled(), true, name);
  const lost = lastId();
  await button("Send your rejection again").press("Enter");
  await page.getByText(/^Rejected\./).waitFor();
  assert.equal(lastId(), lost);
  control.hideReceipts = false;

  // Another change took its place, and the page has not heard of it yet.
  await page.reload();
  const approve = button("Approve this critical change");
  await approve.waitFor();
  await page.route("**/data/board", () => {});
  await board.answers("usual");
  await approve.press("Enter");
  await page.getByText(/^Refused, so nothing was done\./).waitFor();
  assert.equal(await page.getByText(/^Approved/).count(), 0);
  await page.unroute("**/data/board");
  await board.answers("changed");
  await page.reload();
  await approve.press("Enter");
  await page.getByText(/^Approved\./).waitFor();

  // A question of the agent, and an instruction to it.
  await page.goto(`${board.address}/?ui=classic#/`);
  await page.getByRole("link", { name: "Read the question of EX-1" }).press("Enter");
  await page.getByText("Which of the two tables is the right one?").waitFor();
  const field = page.getByLabel("Instruction");
  await field.fill("Use the new table.");
  await looks();
  await button("Send the instruction").press("Enter");
  await page.getByText(/^Recorded\./).waitFor();
  assert.deepEqual(last(), [
    "SubmitSteer",
    { variant: "direct", text: "Use the new table.", target: { variant: "run", runId: "run-1" }, reviewedThrough: 0 },
  ]);
  assert.equal(await field.inputValue(), "");
  await page.getByRole("list", { name: "What you told it" }).getByText("Not read yet").waitFor();

  // The answer is lost, but the factory has it. The page finds that out by itself.
  control.lose = "SubmitSteer";
  control.hideReceipts = true;
  await field.fill("And keep the index.");
  await button("Send the instruction").press("Enter");
  await page.getByText(/^It is not known whether the factory got your instruction\./).waitFor();
  assert.equal(await button("Send the instruction").isDisabled(), true);
  control.hideReceipts = false;
  await page.getByText(/^Recorded\./).waitFor();

  // Cancelling asks once more, and Escape takes it back.
  const sent = calls.length;
  await button("Cancel EX-1…").press("Enter");
  await page.getByRole("alertdialog").getByText("Cancel EX-1?").waitFor();
  await looks();
  await page.keyboard.press("Escape");
  await page.getByRole("alertdialog").waitFor({ state: "hidden" });
  assert.equal(calls.length, sent);
  await button("Cancel EX-1…").press("Enter");
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel EX-1" }).press("Enter");
  await page.getByText(/^Cancelled\./).waitFor();
  assert.deepEqual(last(), ["CancelWork", { target: { variant: "item" } }]);
  // It was read there, so it doesn't come back.
  const address = page.url();
  await page.goto(`${board.address}/?ui=classic#/`);
  await page.getByRole("heading", { level: 1, name: "Factory board" }).waitFor();
  await page.goto(address);
  await page.getByRole("heading", { name: "Path" }).waitFor();
  assert.equal(await page.getByText(/^Cancelled\. The factory ends/).count(), 0);
});

// Why: the page's address can come from any link, so nothing in it may lead to a button for something else.
test("an address that is no ID names no item, and an approval of no item says so", { timeout: 120_000 }, async (t) => {
  const { board, page } = await opened(t);
  await page.goto(`${board.address}/?ui=classic`);
  await page.getByLabel("One-time code").fill(board.newCode());
  await page.keyboard.press("Enter");
  await page.getByText("Critical change", { exact: true }).waitFor();
  // The last ones look like item-2: a Cyrillic letter, a full-width digit, and a sign that nobody sees.
  for (const id of ["x;id", "x/1", "x id", "-x", "", "x".repeat(129), "\u0456tem-2", "item-\uff12", "item-2\u200b"]) {
    await page.evaluate((hash) => {
      location.hash = hash;
    }, `#/items/${id}`);
    await page.getByRole("heading", { name: "This address names no item" }).waitFor();
  }
  const usual = await answered(page);
  const approvals = usual.approvals.slice(0, 1).map(({ itemId: _, ...rest }) => rest);
  await page.route("**/data/board", (route) =>
    route.fulfill({ json: { ...usual, items: [], approvals, asOf: new Date().toISOString() } }),
  );
  await page.goto(`${board.address}/?ui=classic#/`);
  await page.reload();
  await page.getByText("Critical change", { exact: true }).waitFor();
  assert.equal(await page.getByRole("link", { name: /^Review and decide/ }).count(), 0);
  await page.getByText("It belongs to no ticket").waitFor();
});

/** Paint the text and its background side by side, including Astryx's solid overlays and group opacity. */
async function checkContrast(root: Locator, label: string) {
  const result = await root.evaluate((root) => {
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Cannot measure colors");
    function luminance(r: number, g: number, b: number) {
      const linear = (c: number) => (c <= 10 ? c / 3294.6 : ((c / 255 + 0.055) / 1.055) ** 2.4);
      return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
    }
    const failures: string[] = [];
    let count = 0;
    for (const el of [root, ...root.querySelectorAll("*")]) {
      if (!(el instanceof HTMLElement) || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
        continue;
      if (
        !(el instanceof HTMLInputElement && el.value) &&
        ![...el.childNodes].some((child) => child.nodeType === Node.TEXT_NODE && child.textContent?.trim())
      )
        continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 1 && rect.height <= 1) continue;
      ctx.clearRect(0, 0, 2, 1);
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = getComputedStyle(el).color;
      ctx.fillRect(0, 0, 1, 1);
      for (let node: Element | null = el; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        const box = node.getBoundingClientRect();
        // Queue arrows sit outside their card.
        const x = rect.left + rect.width / 2;
        if (x >= box.left && x <= box.right) {
          if (style.backgroundImage !== "none") {
            const overlay = /^linear-gradient\((rgba?\([^)]+\)), \1\)$/.exec(style.backgroundImage)?.[1];
            if (!overlay) throw new Error(style.backgroundImage);
            ctx.fillStyle = overlay;
            ctx.fillRect(0, 0, 2, 1);
          }
          ctx.fillStyle = style.backgroundColor;
          ctx.fillRect(0, 0, 2, 1);
        }
        if (style.opacity !== "1") {
          ctx.globalCompositeOperation = "destination-in";
          ctx.fillStyle = `rgba(0,0,0,${style.opacity})`;
          ctx.fillRect(0, 0, 2, 1);
          ctx.globalCompositeOperation = "destination-over";
        }
      }
      const pixels = ctx.getImageData(0, 0, 2, 1).data;
      const lum = (i: number) => luminance(pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0) + 0.05;
      const ratio = Math.max(lum(0), lum(4)) / Math.min(lum(0), lum(4));
      count++;
      if (ratio < 4.5) failures.push(`${el.textContent?.trim().slice(0, 32)} ${ratio.toFixed(2)}:1`);
    }
    return { count, failures };
  });
  assert.ok(result.count > 0, `${label}: no text measured`);
  assert.deepEqual(result.failures, [], label);
}

async function checkPress(page: Page, control: Locator) {
  await control.hover();
  await checkContrast(control, "hovered");
  await page.mouse.down();
  await checkContrast(control, "pressed");
  await page.mouse.move(0, 0);
  await page.mouse.up();
}

test("blocked storage still allows sign-in, queue refresh and a temporary theme", async (t) => {
  const board = await setup(t, true);
  await board.start();
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  for (const blocked of ["all", "reads", "writes"]) {
    const page = await browser.newPage();
    await page.addInitScript((blocked) => {
      const deny = () => {
        throw new DOMException("Blocked", "SecurityError");
      };
      if (blocked === "writes") {
        localStorage.setItem("board-key", "expired");
        localStorage.setItem("board-theme", "paper");
        Storage.prototype.setItem = deny;
      } else if (blocked === "reads") Storage.prototype.getItem = deny;
      else Object.defineProperty(window, "localStorage", { get: deny });
    }, blocked);
    await page.goto(`${board.address}/?ui=classic`);
    await page.getByLabel("One-time code").fill(board.newCode());
    const signIn = page.getByRole("button", { name: "Sign in" });
    await checkPress(page, signIn);
    await signIn.click();
    const refresh = page.getByRole("button", { name: "Ask Linear now" });
    await checkPress(page, refresh);
    const refreshed = page.waitForResponse(`${board.address}/data/queue/now`);
    await refresh.click();
    assert.ok((await refreshed).ok());
    await page.getByText(/^As of .* just now\./).waitFor();
    const choice = page.getByRole("radio", { name: blocked === "writes" ? "Solarized Dark" : "Paper" });
    await choice.click();
    await page.getByText("This browser couldn't save the theme.").waitFor();
    assert.equal(await choice.getAttribute("aria-checked"), "true");
    await page.close();
  }
});

// Why: the reader switches between Solarized dark and Paper in the header, keeps that choice across reloads without a
// dark flash or an automatic flip to the OS colour scheme, and reads every pair at 4.5:1 or better at 1280 and 400 px.
test("the theme switch changes between Solarized dark and Paper, survives a reload without flashing, and keeps 4.5:1 contrast", {
  timeout: 180_000,
}, async (t) => {
  for (const sheet of ["../src/page/board.css", "../src/page/queue.css"]) {
    const css = readFileSync(join(import.meta.dirname, sheet), "utf8");
    assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/, `${sheet} holds a literal colour`);
  }
  const board = await setup(t, true);
  await board.start();
  const hostHeader = { Host: `factory.localhost:${board.port}` };
  const rootPage = await send(board.port, "GET", "/?ui=classic", hostHeader);
  assert.equal(rootPage.status, 200);
  assert.match(rootPage.body, /<script src="\/theme\.js"><\/script>/);
  assert.doesNotMatch(rootPage.body, /<script(?![^>]*\bsrc=)[^>]*>/i);
  assert.doesNotMatch(rootPage.body, /<style\b/i);
  const bootReply = await send(board.port, "GET", "/theme.js", hostHeader);
  assert.equal(bootReply.status, 200);
  assert.equal(bootReply.headers["content-type"], "text/javascript; charset=utf-8");
  assert.doesNotMatch(bootReply.body, /prefers-color-scheme|matchMedia/);

  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());

  // Emulate a light OS preference: the page must still start in Solarized dark and never follow the system by itself.
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "light" });
  const page = await context.newPage();
  const problems: string[] = [];
  let expecting502 = false;
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      !/status of 40[13]/.test(message.text()) &&
      !(expecting502 && /status of 502/.test(message.text())) &&
      // The stand-in doesn't know this read, like an older factory.
      !message.location().url.includes("/data/checkpoints/")
    )
      problems.push(message.text());
  });
  const checkA11yAndContrast = async (label: string) => {
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    assert.deepEqual(
      violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)]),
      [],
      label,
    );
    await checkContrast(page.locator("body"), label);
  };
  const readDocumentTheme = () =>
    page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      astryxTheme: document.documentElement.dataset.astryxTheme,
      colorScheme: document.querySelector('meta[name="color-scheme"]')?.getAttribute("content"),
      themeColor: document.querySelector('meta[name="theme-color"]')?.getAttribute("content"),
      background: getComputedStyle(document.body).backgroundColor,
    }));

  await page.goto(`${board.address}/?ui=classic`);
  assert.deepEqual(await readDocumentTheme(), {
    theme: "dark",
    astryxTheme: "solarized-dark",
    colorScheme: "dark",
    themeColor: "#002b36",
    background: "rgb(0, 43, 54)",
  });
  await page.getByLabel("One-time code").fill("AAAA-AAAA");
  await page.keyboard.press("Enter");
  await page.getByRole("alert").getByText("There is no valid code now").waitFor();
  await checkA11yAndContrast("sign-in solarized-dark");

  await page.getByLabel("One-time code").fill(board.newCode());
  await page.keyboard.press("Enter");
  await page.getByText("Critical change", { exact: true }).waitFor();
  await page.getByText("Already in progress, in Linear or in this factory: 2.").waitFor();
  await page.locator("details:not([open]) > summary").first().click();
  await page.getByText("CI failed. Nothing was merged. (ci_failed)").waitFor();

  const headerSwitch = page.locator("header").getByRole("radiogroup", { name: "Theme" });
  const darkOption = headerSwitch.getByRole("radio", { name: "Solarized Dark" });
  const paperOption = headerSwitch.getByRole("radio", { name: "Paper" });
  assert.equal(await darkOption.getAttribute("aria-checked"), "true");
  assert.equal(await paperOption.getAttribute("aria-checked"), "false");

  const card = page.locator(".card").first();
  assert.equal(await card.evaluate((el) => getComputedStyle(el).paddingTop), `${tokens.spacingPx.card}px`);
  assert.equal(
    await page.locator("body").evaluate((el) => getComputedStyle(el).fontSize),
    `${tokens.typography.sizePx.body}px`,
  );
  await checkPress(page, paperOption);
  await checkA11yAndContrast("board solarized-dark 1280");
  await page.setViewportSize({ width: 400, height: 800 });
  assert.equal(await sidewaysScroll(page), 0);
  assert.equal(
    await page.locator("body").evaluate((el) => getComputedStyle(el).fontSize),
    `${tokens.typography.sizePx.bodyCompact}px`,
  );
  await checkA11yAndContrast("board solarized-dark 400");

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("link", { name: "EX-2 Drop the old audit columns" }).click();
  await page.getByText(/^End of the change: /).waitFor();
  await checkDecisionText(page, "item solarized-dark 1280");
  await checkA11yAndContrast("item solarized-dark 1280");
  await page.setViewportSize({ width: 400, height: 800 });
  assert.equal(await sidewaysScroll(page), 0);
  await checkDecisionText(page, "item solarized-dark 400");
  await checkA11yAndContrast("item solarized-dark 400");

  // Switch to Paper from the header on the item page, check both widths, then return to the board.
  await page.setViewportSize({ width: 1280, height: 900 });
  await paperOption.click();
  assert.equal(await paperOption.getAttribute("aria-checked"), "true");
  assert.deepEqual(await readDocumentTheme(), {
    theme: "light",
    astryxTheme: "paper",
    colorScheme: "light",
    themeColor: "#ffffff",
    background: "rgb(255, 255, 255)",
  });
  await checkDecisionText(page, "item paper 1280");
  await checkA11yAndContrast("item paper 1280");
  await page.setViewportSize({ width: 400, height: 800 });
  assert.equal(await sidewaysScroll(page), 0);
  await checkDecisionText(page, "item paper 400");
  await checkA11yAndContrast("item paper 400");

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("link", { name: "Back to the board" }).click();
  await page.getByRole("heading", { level: 1, name: "Factory board" }).waitFor();
  await page.locator("details:not([open]) > summary").first().click();
  await checkPress(page, darkOption);
  const refresh = page.getByRole("button", { name: "Ask Linear now" });
  await refresh.click();
  await page.getByText(/^As of .* just now\./).waitFor();
  await refresh.click();
  await page.getByText("Linear was asked less than a minute ago.").waitFor();
  assert.ok(await refresh.isDisabled());
  await checkContrast(refresh, "disabled Paper");
  await darkOption.click();
  await checkContrast(refresh, "disabled Solarized Dark");
  await paperOption.click();
  await checkA11yAndContrast("board paper 1280");
  await page.setViewportSize({ width: 400, height: 800 });
  assert.equal(await sidewaysScroll(page), 0);
  await checkA11yAndContrast("board paper 400");

  // Also check the sticky warning banner in Paper and Solarized dark.
  await page.setViewportSize({ width: 1280, height: 900 });
  expecting502 = true;
  await board.answers("no-work-list");
  await page.getByText(/^The factory stopped answering/).waitFor();
  await checkA11yAndContrast("stale banner paper");
  await darkOption.click();
  await checkA11yAndContrast("stale banner solarized-dark");
  await paperOption.click();
  await board.answers("usual");
  await page.getByText(/^The factory stopped answering/).waitFor({ state: "detached" });
  expecting502 = false;

  // Reload while holding the React bundle: first paint (HTML + /theme.js + CSS) must already be Paper, with no flash.
  const bundleAsked = Promise.withResolvers<void>();
  const releaseBundle = Promise.withResolvers<void>();
  await page.route(
    "**/assets/index-*.js",
    async (route) => {
      const response = await passed(route);
      bundleAsked.resolve();
      await releaseBundle.promise;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  const reloading = page.reload();
  await bundleAsked.promise;
  // Wait for body and the stylesheet to apply while the React bundle is still held back.
  await page.waitForFunction(() => Boolean(document.body) && getComputedStyle(document.body).lineHeight !== "normal");
  assert.deepEqual(await readDocumentTheme(), {
    theme: "light",
    astryxTheme: "paper",
    colorScheme: "light",
    themeColor: "#ffffff",
    background: "rgb(255, 255, 255)",
  });
  releaseBundle.resolve();
  await reloading;
  await page.getByText("Critical change", { exact: true }).waitFor();
  assert.equal(await paperOption.getAttribute("aria-checked"), "true");

  // A dark OS preference does not flip a stored Paper choice back to dark either.
  const darkOs = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    colorScheme: "dark",
    storageState: await context.storageState(),
  });
  const darkOsPage = await darkOs.newPage();
  await darkOsPage.goto(`${board.address}/?ui=classic`);
  await darkOsPage.getByText("Critical change", { exact: true }).waitFor();
  assert.equal(await darkOsPage.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(255, 255, 255)");
  await darkOs.close();

  assert.deepEqual(problems, []);
});
