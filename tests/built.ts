import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";

const DIST = join(import.meta.dirname, "../dist");

// Why: the board is installed as a folder without packages. A module that wasn't built in is missing only there.
test("the built board starts from a folder of its own and gives a code", (t) => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "built-")));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  cpSync(DIST, join(folder, "app"), { recursive: true });
  const env = { FACTORY_BOARD_PORT: "8093", FACTORY_BOARD_ROOT: join(folder, "board") };
  const said = execFileSync(process.execPath, [join(folder, "app/main.js"), "code"], { env, encoding: "utf8" });
  assert.match(said, /^Open http:\/\/factory\.localhost:8093 and enter this code: [A-Z0-9]{4}-[A-Z0-9]{4}\n/);
});

// Why: the factory's launcher refuses a release with another description, or with a name that it doesn't take.
test("the built board is what the factory's launcher takes", () => {
  const manifest = JSON.parse(readFileSync(join(DIST, "factory-client.json"), "utf8"));
  const version = /^\d+\.\d+\.\d+$/;
  assert.match(manifest.version, version);
  assert.match(manifest.contract, version);
  assert.partialDeepStrictEqual(manifest, { client: "web", start: 1, program: "main.js" });
  for (const path of readdirSync(DIST, { recursive: true, encoding: "utf8" }))
    for (const part of path.split(sep)) assert.match(part, /^[\w-][\w.-]*$/, path);
});

// Why: whoever passes on built code has to pass on the licences of what is in it.
test("the built board names the licences of the packages in it", () => {
  assert.match(readFileSync(join(DIST, "page/licenses.md"), "utf8"), /react-dom/);
  assert.match(readFileSync(join(DIST, "page/inter-license.md"), "utf8"), /SIL OPEN FONT LICENSE/);
  assert.ok(readdirSync(join(DIST, "licenses")).length > 0);
});

// Why: a font or a chunk loaded after sign-in can put the page over budget.
test("the board has one entry and stays within the first load budget", (t) => {
  const dir = join(DIST, "page");
  const html = readFileSync(join(dir, "index.html"), "utf8");
  const boot = "next-theme.js";
  assert.match(html, /src="\/next-theme\.js"/);
  assert.match(html, /href="\/next\/[^"]+\.css"/);
  assert.match(html, /src="\/next\/[^"]+\.js"/);
  assert.deepEqual(
    readdirSync(dir).sort(),
    ["board-worker.js", "index.html", "inter-license.md", "licenses.md", "next", boot].sort(),
  );
  const names = [
    "index.html",
    boot,
    ...readdirSync(join(dir, "next"), { recursive: true, encoding: "utf8" }).map((n) => join("next", n)),
  ];
  assert.ok(names.some((name) => name.endsWith(".woff2")));
  // Budget even a direct visit to the board. The other views and the ticket's tabs wait until they are opened.
  const scripts = names.filter((name) => name.endsWith(".js") && name !== boot);
  const first = new Set(
    scripts.filter((name) => html.includes(name.replaceAll(sep, "/")) || name.startsWith(`next${sep}Board-`)),
  );
  assert.equal(first.size, 2);
  // What these two import at once comes with them, also when other views share it.
  for (const name of first)
    for (const [, file = ""] of readFileSync(join(dir, name), "utf8").matchAll(
      /(?:from|import)\s*["']\.\/([^"']+)["']/g,
    ))
      first.add(join("next", file));
  assert.ok(first.size > 2);
  assert.ok(
    ![...first].some((name) =>
      /(Agents|AllProjects|Analytics|Commands|Factory|Graph|Own|Results|facts|live|numbers)-/.test(name),
    ),
  );
  assert.doesNotMatch(
    html,
    /\/next\/(Agents|AllProjects|Analytics|Board|Commands|Factory|Graph|Own|Ticket|Changes|Metrics)-/,
  );
  let all = 0;
  let zipped = 0;
  let raw = 0;
  let compressed = 0;
  for (const name of names) {
    const bytes = readFileSync(join(dir, name));
    if (!name.endsWith(".woff2")) assert.doesNotMatch(bytes.toString(), /astryx|scenarioSource|__scenario/i, name);
    all += bytes.length;
    const size = gzipSync(bytes).length;
    zipped += size;
    if (scripts.includes(name) && !first.has(name)) continue;
    if (
      /(Agents|AllProjects|Analytics|Commands|Factory|Graph|Own|Ticket|Changes|Metrics|Update)-[^/\\]*\.css$/.test(name)
    )
      continue;
    raw += bytes.length;
    compressed += size;
  }
  t.diagnostic(`All page files: ${all} bytes raw, ${zipped} bytes gzip`);
  t.diagnostic(`First load including board and font: ${raw} bytes raw, ${compressed} bytes gzip`);
  assert.ok(raw <= 550000);
  // The shared sentences of the factory grow with what it can say, and the first page needs them.
  // They also need to keep and date an old answer before the notice about an update is loaded.
  // Allow 250 compressed bytes for connecting the startup bundle to offline answer restoration, the page's cache
  // in memory (TanStack Query) with its rules about 9000 more, and shared six-group queue previews and signals.
  assert.ok(compressed <= 189750);
});
