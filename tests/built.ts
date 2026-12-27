import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { test } from "node:test";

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
  assert.ok(readdirSync(join(DIST, "licenses")).length > 0);
});
