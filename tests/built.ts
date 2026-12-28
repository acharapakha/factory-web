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

// Why: a font or a chunk loaded after sign-in can put the preview over budget.
test("the preview has an independent entry and stays within the first load budget", (t) => {
  const dir = join(DIST, "page");
  const html = readFileSync(join(dir, "next.html"), "utf8");
  const boot = "next-theme.js";
  assert.match(html, /src="\/next-theme\.js"/);
  assert.match(html, /href="\/next\/[^"]+\.css"/);
  assert.match(html, /src="\/next\/[^"]+\.js"/);
  assert.doesNotMatch(html, /\/assets\/|["']\/theme\.|astryx/i);
  assert.doesNotMatch(readFileSync(join(dir, "index.html"), "utf8"), /\/next[/-]/);
  const names = [
    "next.html",
    boot,
    ...readdirSync(join(dir, "next"), { recursive: true, encoding: "utf8" }).map((n) => join("next", n)),
  ];
  assert.ok(names.some((name) => name.endsWith(".woff2")));
  // Vite lists the entry, static dependencies and styles in HTML. Still count every font,
  // image and other asset. A separate browser check guards against opening lazy views on startup.
  const entry = names.find((file) => file.startsWith("next/") && file.endsWith(".js") && html.includes(file));
  assert.ok(entry);
  assert.match(readFileSync(join(dir, entry), "utf8"), /import\(.{1,3}Factory-/);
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
    if (/\.(css|js)$/.test(name) && !html.includes(name)) continue;
    raw += bytes.length;
    compressed += size;
  }
  t.diagnostic(`All preview files: ${all} bytes raw, ${zipped} bytes gzip`);
  t.diagnostic(`Preview including font: ${raw} bytes raw, ${compressed} bytes gzip`);
  assert.ok(raw <= 550000);
  assert.ok(compressed <= 175000);
});
