import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { json } from "node:stream/consumers";
import { type TestContext, test } from "node:test";
import type { createClient } from "@acharapakha/factory-client/sdk";
import { AxeBuilder } from "@axe-core/playwright";
import { pageFiles } from "../src/page-files.ts";
import { boardProjects } from "../src/projects.ts";
import { addressOf, serveBoard } from "../src/server.ts";
import { sessions } from "../src/sessions.ts";
import { openBrowser } from "./browser.ts";
import { freePort } from "./start-board.ts";

type Client = ReturnType<typeof createClient>;
type AddOwnInput = Parameters<Client["addOwn"]>[0];
type UndoOwnInput = Parameters<Client["undoOwn"]>[0];
type OwnList = Awaited<ReturnType<Client["listOwn"]>>;

const refusal = "The factory could not accept this instruction.";
const projectId = "shop";

async function setup(t: TestContext, width: number) {
  const entries: Extract<OwnList["answer"], { variant: "listed" }>["entries"] = [];
  const saved: AddOwnInput[] = [];
  let reads = 0;
  let refuse = false;
  let dropReply = false;
  let holdNextSave: (() => Promise<void>) | undefined;
  const engine = createServer(async (request, response) => {
    assert.equal(request.headers.authorization, "Bearer test");
    const undo = request.url === "/v1/instance/own/undo";
    assert.ok(undo || request.url === "/v1/instance/own");
    const send = (status: number, body: object) =>
      response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    if (request.method === "GET") {
      reads++;
      return send(200, { answer: { variant: "listed", entries } });
    }
    const input = (await json(request)) as AddOwnInput | UndoOwnInput;
    if ("commit" in input) {
      assert.ok(undo);
      const index = entries.findIndex(({ commit }) => input.commit === commit);
      assert.ok(index >= 0);
      entries.splice(index, 1);
    } else {
      assert.ok(!undo);
      const wait = holdNextSave;
      holdNextSave = undefined;
      if (wait) await wait();
      if (refuse) return send(202, { requestId: input.requestId, answer: { variant: "refused", reason: refusal } });
      saved.push(input);
      const index = entries.findIndex(({ kind, name }) => kind === input.kind && name === input.name);
      if (index >= 0) entries.splice(index, 1);
      entries.push({
        kind: input.kind,
        name: input.name,
        state: input.kind === "skill" ? "waiting" : "on",
        why: input.why,
        time: "2027-01-01T10:00:00.000Z" as (typeof entries)[number]["time"],
        commit: String(saved.length).padStart(40, "0"),
      });
    }
    if (dropReply) {
      dropReply = false;
      response.destroy();
      return;
    }
    return send(202, { requestId: input.requestId, answer: { variant: "changed", commit: "a".repeat(40) } });
  }).listen(0, "127.0.0.1");
  t.after(() => {
    engine.close();
    engine.closeAllConnections();
  });
  await once(engine, "listening");
  const engineAddress = engine.address();
  assert.ok(engineAddress && typeof engineAddress === "object");
  const projects = boardProjects({ baseUrl: `http://127.0.0.1:${engineAddress.port}`, token: "test", projectId }, 0);
  const folder = mkdtempSync(join(tmpdir(), "board-own-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const known = sessions(folder);
  const entry = known.enter(known.newCode());
  assert.ok(entry.ok);
  const port = Number(await freePort());
  const base = addressOf(port);
  t.after(await serveBoard({ port, files: await pageFiles(), sessions: known, projects }));
  const browser = await openBrowser();
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width, height: 840 },
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  await context.addCookies([{ name: `board-${port}`, value: entry.session, url: base }]);
  await context.addInitScript((key) => localStorage.setItem("board-key", key), entry.key);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.route("**/data/projects", (route) =>
    route.fulfill({ json: { state: "listed", defaultProjectId: projectId, rows: [] } }),
  );
  await page.route("**/data/board", (route) =>
    route.fulfill({
      json: { projectId, asOf: new Date().toISOString(), items: [], approvals: [], allApprovals: true },
    }),
  );
  await page.route("**/data/queue", (route) => route.fulfill({ json: { projectId, refreshing: false } }));
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const open = () => button("Instructions and skills").click();
  await page.goto(`${base}/#settings`);
  await button("Instructions and skills").waitFor();
  assert.equal(reads, 0);
  assert.ok(
    !(await page.evaluate(() =>
      performance.getEntriesByType("resource").some(({ name }) => /\/Own-.*\.js$/.test(name)),
    )),
  );
  await open();
  return {
    page,
    base,
    button,
    open,
    saved,
    holdSave: () => {
      let entered = () => {};
      let release = () => {};
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      holdNextSave = () => {
        entered();
        return new Promise<void>((resolve) => {
          release = resolve;
        });
      };
      return { started, release: () => release() };
    },
    dropSaveReply: () => {
      dropReply = true;
    },
    refuseSave: (next = true) => {
      refuse = next;
    },
  };
}

// An instruction survives a reload and can be taken back.
test("owner saves and takes back an instruction after reloading", async (t) => {
  const { page, button, open, saved } = await setup(t, 1280);
  const add = async (why: string) => {
    await button("Add instruction").click();
    await page.getByLabel("Name", { exact: true }).fill("conventions");
    await page.getByLabel("Reason", { exact: true }).fill(why);
    await page.getByLabel("Instruction text").fill("Report the checks you ran.\nName any open work.");
  };
  await add("Share conventions");
  await button("Save").click();
  await page.getByText("Share conventions", { exact: true }).waitFor();
  assert.deepEqual(saved[0]?.files, [
    { path: "conventions.md", content: "Report the checks you ran.\nName any open work." },
  ]);
  await page.reload();
  await open();
  await page.getByText("Share conventions", { exact: true }).waitFor();
  await page.getByText("On", { exact: true }).waitFor();
  await button("Undo conventions").click();
  await button("Undo last change").click();
  await page.getByText("No instructions or skills yet.").waitFor();
});

// A same-name save needs explicit confirmation before it sends the replacement.
test("owner confirms before replacing an entry", async (t) => {
  const { page, button, saved } = await setup(t, 1280);
  for (const why of ["First version", "Second version"]) {
    await button("Add instruction").click();
    await page.getByLabel("Name", { exact: true }).fill("conventions");
    await page.getByLabel("Reason", { exact: true }).fill(why);
    await page.getByLabel("Instruction text").fill(why);
    if (why === "Second version") {
      const confirm = page.getByRole("checkbox", { name: "Replace the existing instruction named conventions." });
      await button("Save").click();
      assert.equal(saved.length, 1);
      await confirm.check();
    }
    await button("Save").click();
    await page.getByText(why, { exact: true }).waitFor();
  }
  assert.equal(saved.length, 2);
  assert.equal(await page.getByText("First version", { exact: true }).count(), 0);
});

// A skill keeps its file paths and multiline text together in one change.
test("owner saves a skill with two files", async (t) => {
  const { page, button, saved } = await setup(t, 400);
  await button("Add skill").click();
  await page.getByLabel("Name", { exact: true }).fill("check-output");
  await page.getByLabel("Reason", { exact: true }).fill("Share a checklist");
  await page.getByLabel("Skill files").setInputFiles([
    {
      name: "SKILL.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("---\nname: check-output\ndescription: Check output.\n---\nRead the checklist."),
    },
    { name: "checklist.md", mimeType: "text/markdown", buffer: Buffer.from("Read the output.") },
  ]);
  await page.getByLabel("File 2 path").fill("references/checklist.md");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await button("Save").click();
  await page.getByText("Waiting for approval", { exact: true }).waitFor();
  assert.deepEqual(saved[0]?.files, [
    { path: "SKILL.md", content: "---\nname: check-output\ndescription: Check output.\n---\nRead the checklist." },
    { path: "references/checklist.md", content: "Read the output." },
  ]);

  // Skill replacement keeps its existing control sizing and block label layout.
  await button("Add skill").click();
  await page.getByLabel("Name", { exact: true }).fill("check-output");
  const confirm = page.getByRole("checkbox", { name: "Replace the existing skill named check-output." });
  const confirmStyle = await confirm.evaluate((input) => ({
    labelDisplay: input.parentElement ? getComputedStyle(input.parentElement).display : "",
    height: input.getBoundingClientRect().height,
  }));
  assert.deepEqual(confirmStyle, { labelDisplay: "block", height: 44 });
});

// A factory refusal stays beside the save and leaves the draft available for correction.
test("a refusal preserves the instruction text", async (t) => {
  const { page, button, refuseSave } = await setup(t, 400);
  refuseSave();
  await button("Add instruction").click();
  await page.getByLabel("Name", { exact: true }).fill("conventions");
  await page.getByLabel("Reason", { exact: true }).fill("Share conventions");
  const text = page.getByLabel("Instruction text");
  await text.fill("Keep this draft.\nIt has two lines.");
  await button("Save").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("alert").getByText(refusal, { exact: true }).waitFor();
  assert.equal(await text.inputValue(), "Keep this draft.\nIt has two lines.");
});

// The released client refuses an overlong reason before the factory receives the request.
test("owner can correct a request the client refuses", async (t) => {
  const { page, button, saved } = await setup(t, 400);
  await button("Add instruction").click();
  await page.getByLabel("Name", { exact: true }).fill("conventions");
  const reason = page.getByLabel("Reason", { exact: true });
  await reason.fill("a".repeat(2001));
  const text = page.getByLabel("Instruction text");
  await text.fill("Keep the instruction while correcting its reason.");
  await button("Save").click();
  await page
    .getByRole("alert")
    .getByText(/couldn’t send this request/)
    .waitFor();
  assert.equal(saved.length, 0);
  assert.equal(await text.inputValue(), "Keep the instruction while correcting its reason.");
  await reason.fill("Corrected reason");
  await button("Save").click();
  await page.getByText("Corrected reason", { exact: true }).waitFor();
});

// A save can have taken effect even if its answer is lost. Keep the form available.
test("owner can recover a draft after a lost save response", async (t) => {
  const { page, button, saved, dropSaveReply } = await setup(t, 1280);
  dropSaveReply();
  await button("Add instruction").click();
  await page.getByLabel("Name", { exact: true }).fill("conventions");
  await page.getByLabel("Reason", { exact: true }).fill("First version");
  const text = page.getByLabel("Instruction text");
  await text.fill("Keep the instruction after losing the answer.");
  await button("Save").click();
  await page
    .getByRole("alert")
    .getByText(/didn’t confirm the change/)
    .waitFor();
  assert.equal(await text.inputValue(), "Keep the instruction after losing the answer.");
  assert.equal(saved.length, 1);
  const confirm = page.getByRole("checkbox", { name: "Replace the existing instruction named conventions." });
  await confirm.waitFor();
  await button("Save").click();
  assert.equal(saved.length, 1);
  await confirm.check();
  await page.getByLabel("Reason", { exact: true }).fill("Confirmed replacement");
  await button("Save").click();
  await page.getByText("Confirmed replacement", { exact: true }).waitFor();
  assert.equal(saved[1]?.files[0]?.content, "Keep the instruction after losing the answer.");
});

// Dismissing the instruction dialog keeps the in-memory draft until it is discarded, saved or reloaded.
test("dismissing the instruction dialog preserves the draft in memory until discarded or saved", async (t) => {
  const { page, button, open, refuseSave } = await setup(t, 1280);
  const dialog = page.getByRole("dialog");
  const name = page.getByLabel("Name", { exact: true });
  const reason = page.getByLabel("Reason", { exact: true });
  const text = page.getByLabel("Instruction text");

  await button("Add instruction").click();
  await text.fill("Run the affected checks before finishing.\nExplain any blocker.");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });

  await button("Add instruction").click();
  assert.equal(await text.inputValue(), "Run the affected checks before finishing.\nExplain any blocker.");
  await name.fill("verification");
  await reason.fill("Keep verification notes");
  await page.mouse.click(5, 5);
  await dialog.waitFor({ state: "hidden" });

  // Other dialogs stay unaffected and browser storage never holds the draft.
  await button("Add skill").click();
  assert.equal(await name.inputValue(), "");
  assert.equal(await reason.inputValue(), "");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.doesNotMatch(
    await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])),
    /verification|affected checks/,
  );

  // Collapsing the section still keeps the draft in page memory.
  await open();
  await open();
  await button("Add instruction").click();
  assert.equal(await name.inputValue(), "verification");
  assert.equal(await reason.inputValue(), "Keep verification notes");
  assert.equal(await text.inputValue(), "Run the affected checks before finishing.\nExplain any blocker.");

  await button("Discard draft").click();
  assert.equal(await name.inputValue(), "");
  assert.equal(await reason.inputValue(), "");
  assert.equal(await text.inputValue(), "");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await button("Add instruction").click();
  assert.equal(await text.inputValue(), "");

  // A failed save keeps the draft even if dismissed; a successful save clears it.
  refuseSave();
  await name.fill("verification");
  await reason.fill("Share verification rule");
  await text.fill("Verify the touched seam.");
  await button("Save").click();
  await dialog.getByRole("alert").getByText(refusal, { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });

  await button("Add instruction").click();
  assert.equal(await text.inputValue(), "Verify the touched seam.");
  refuseSave(false);
  await button("Save").click();
  await page.getByText("Share verification rule", { exact: true }).waitFor();

  await button("Add instruction").click();
  assert.equal(await name.inputValue(), "");
  assert.equal(await reason.inputValue(), "");
  assert.equal(await text.inputValue(), "");
});

for (const width of [400, 1280]) {
  // The section button stands inside its card and the replacement checkbox aligns beside its label text.
  test(`instruction controls fit inside their cards with aligned replacement text at ${width}px`, async (t) => {
    const { page, button, open } = await setup(t, width);
    await button("Add instruction").click();
    await page.getByLabel("Name", { exact: true }).fill("conventions");
    await page.getByLabel("Reason", { exact: true }).fill("Share conventions");
    await page.getByLabel("Instruction text").fill("Report the checks you ran.");
    await button("Save").click();
    await page.getByText("Share conventions", { exact: true }).waitFor();

    const inside = (
      inner: { x: number; y: number; width: number; height: number },
      outer: { x: number; y: number; width: number; height: number },
    ) =>
      inner.x > outer.x &&
      inner.y > outer.y &&
      inner.x + inner.width < outer.x + outer.width &&
      inner.y + inner.height < outer.y + outer.height;

    const systemCard = await page.locator("main .surface").first().boundingBox();
    const ownSection = page.locator('section[aria-labelledby="own-settings"]');
    for (const expanded of [true, false, true]) {
      if (!expanded || (await button("Instructions and skills").getAttribute("aria-expanded")) === "false")
        await open();
      const card = await ownSection.and(page.locator(".surface")).boundingBox();
      const toggle = await button("Instructions and skills").boundingBox();
      assert.ok(systemCard && card && toggle);
      assert.ok(card.y >= systemCard.y + systemCard.height + 16);
      assert.ok(inside(toggle, card));
    }

    await button("Add instruction").click();
    await page.getByLabel("Name", { exact: true }).fill("conventions");
    const dialogBox = await page.getByRole("dialog").boundingBox();
    assert.ok(dialogBox);
    for (const label of ["Close", "Save", "Discard draft", "Cancel"]) {
      const box = await button(label).boundingBox();
      assert.ok(box && inside(box, dialogBox), label);
    }

    const confirm = page.getByRole("checkbox", { name: "Replace the existing instruction named conventions." });
    const checkBox = await confirm.boundingBox();
    const lines = await confirm.evaluate((input) => {
      const label = input.closest("label");
      if (!label) return [];
      const range = document.createRange();
      const textNode = [...label.childNodes].find(
        (node) => node !== input && (node.textContent ?? "").trim().length > 0,
      );
      if (!textNode) return [];
      range.selectNodeContents(textNode);
      return [...range.getClientRects()].map(({ x, y, width, height }) => ({ x, y, width, height }));
    });
    assert.ok(checkBox && lines[0]);
    assert.ok(checkBox.x + checkBox.width < lines[0].x);
    assert.ok(Math.abs(checkBox.y + checkBox.height / 2 - (lines[0].y + lines[0].height / 2)) <= 4);
    for (const line of lines) assert.ok(line.x >= checkBox.x + checkBox.width);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(
      (await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id),
      [],
    );
  });
}

// Navigating away and back while an earlier save is still running must not wipe a newer draft when that save finishes.
test("an earlier pending save does not clear a newer draft typed after same-page navigation", async (t) => {
  const { page, base, button, open, holdSave, saved } = await setup(t, 1280);
  await page.route("**/data/projects", (route) =>
    route.fulfill({
      json: {
        state: "listed",
        defaultProjectId: projectId,
        rows: [{ projectId, name: "Shop", state: "ready", revision: "one" }],
      },
    }),
  );
  await page.route("**/data/numbers", (route) =>
    route.fulfill({ json: { projectId, asOf: new Date().toISOString(), attempts: [], complete: true } }),
  );
  await page.goto(`${base}/`);
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.waitForURL(`${base}/#settings`);
  await open();

  const dialog = page.getByRole("dialog");
  const name = page.getByLabel("Name", { exact: true });
  const reason = page.getByLabel("Reason", { exact: true });
  const text = page.getByLabel("Instruction text");
  const held = holdSave();

  await button("Add instruction").click();
  await name.fill("first-rule");
  await reason.fill("Save first rule");
  await text.fill("First instruction body.");
  await page.evaluate(() => {
    const get = window.fetch;
    (window as unknown as { saveHandled?: Promise<void> }).saveHandled = new Promise((resolve) => {
      window.fetch = async (input, init) => {
        const response = await get(input, init);
        if (input === "/data/actions") {
          window.fetch = get;
          const readJson = response.json.bind(response);
          response.json = async () => {
            try {
              return await readJson();
            } finally {
              setTimeout(resolve, 0);
            }
          };
        }
        return response;
      };
    });
  });
  await button("Save").click();
  await held.started;

  await page.goBack();
  await page.waitForURL(`${base}/`);
  await page.goForward();
  await page.waitForURL(`${base}/#settings`);
  await open();
  await button("Add instruction").click();
  await name.fill("second-rule");
  await reason.fill("Draft second rule");
  await text.fill("Newer draft typed before the first save finished.");

  held.release();
  await page.evaluate(() => (window as unknown as { saveHandled?: Promise<void> }).saveHandled);
  assert.equal(saved.length, 1);

  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await button("Add instruction").click();
  assert.equal(await name.inputValue(), "second-rule");
  assert.equal(await reason.inputValue(), "Draft second rule");
  assert.equal(await text.inputValue(), "Newer draft typed before the first save finished.");
});
