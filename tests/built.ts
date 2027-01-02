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
  const scripts = names.filter((name) => name.endsWith(".js") && name !== boot);
  const entry = scripts.filter((name) => html.includes(name.replaceAll(sep, "/")));
  assert.equal(entry.length, 1);
  assert.doesNotMatch(
    html,
    /\/next\/(Agents|AllProjects|Analytics|Board|Commands|Factory|Graph|Own|Overview|Ticket|Changes|Metrics)-/,
  );
  const sizes = new Map(
    names.map((name) => {
      const bytes = readFileSync(join(dir, name));
      if (!name.endsWith(".woff2")) assert.doesNotMatch(bytes.toString(), /astryx|scenarioSource|__scenario/i, name);
      return [name, { raw: bytes.length, gzip: gzipSync(bytes).length }];
    }),
  );
  const total = (files: Iterable<string>) => {
    let raw = 0;
    let gzip = 0;
    for (const file of files) {
      const size = sizes.get(file);
      assert.ok(size, file);
      raw += size.raw;
      gzip += size.gzip;
    }
    return { raw, gzip };
  };
  const shared = names.filter(
    (name) =>
      !scripts.includes(name) &&
      !/(Agents|AllProjects|Analytics|Commands|Factory|Graph|Manual|Own|Ticket|Changes|Metrics|SettingsLoading|Update)-[^/\\]*\.css$/.test(
        name,
      ),
  );
  const all = total(names);
  t.diagnostic(`All page files: ${all.raw} bytes raw, ${all.gzip} bytes gzip`);
  for (const view of ["Board", "Overview"]) {
    const route = scripts.filter((name) => name.startsWith(`next${sep}${view}-`));
    assert.equal(route.length, 1);
    const first = new Set([...entry, ...route]);
    // Follow every static import, also when the imported module is shared with another view.
    for (const name of first) {
      for (const [, file = ""] of readFileSync(join(dir, name), "utf8").matchAll(
        /(?:from|import)\s*["']\.\/([^"']+)["']/g,
      ))
        first.add(join("next", file));
    }
    assert.ok(first.size > 2);
    const other = view === "Board" ? "Overview" : "Board";
    assert.ok(![...first].some((name) => name.startsWith(`next${sep}${other}-`)));
    assert.ok(
      ![...first].some((name) =>
        /^(Agents|AllProjects|Analytics|Commands|Factory|Graph|Own|Results|facts|live|numbers)-/.test(
          name.slice(`next${sep}`.length),
        ),
      ),
    );
    const load = total([...first, ...shared]);
    t.diagnostic(`First load including ${view} and font: ${load.raw} bytes raw, ${load.gzip} bytes gzip`);
    assert.ok(load.raw <= 550000);
    assert.ok(load.gzip <= 189750);
  }
});
