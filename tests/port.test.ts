import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";

const MAIN = join(import.meta.dirname, "../src/main.ts");

function setup(t: TestContext) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "board-port-")));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const run = (args: readonly string[], port: string | undefined, root = folder) => {
    const env = {
      PATH: process.env.PATH,
      FACTORY_BOARD_ROOT: root,
      ...(port !== undefined && { FACTORY_BOARD_PORT: port }),
    };
    const { status, stdout, stderr } = spawnSync(process.execPath, [MAIN, ...args], {
      env,
      encoding: "utf8",
      timeout: 20_000,
    });
    return { status, stdout, stderr };
  };
  return { folder, run };
}

// Why: with a wrong port the owner got an address that can't work, and the code before it was lost.
test("an invalid port is refused before anything is stored", (t) => {
  const { folder, run } = setup(t);
  assert.equal(run(["code"], "8080").status, 0);
  const code = readFileSync(join(folder, "code.json"), "utf8");
  const missing = join(folder, "missing");
  // A file can't be the board's folder, so opening it first would give another error.
  const file = join(folder, "code.json");
  const refused = { status: 1, stdout: "", stderr: "FACTORY_BOARD_PORT must be a port from 1 to 65535.\n" };
  for (const port of ["abc", "0", "-1", "1.5", "65536", "1e3", " ", "08080", "+80", "0x50", " 80", "80 "])
    for (const args of [["code"], []]) {
      assert.deepEqual(run(args, port), refused, `${args} ${port}`);
      assert.deepEqual(run(args, port, missing), refused, `${args} ${port}`);
      assert.deepEqual(run(args, port, file), refused, `${args} ${port}`);
    }
  assert.equal(existsSync(missing), false);
  assert.equal(readFileSync(join(folder, "code.json"), "utf8"), code);
});

test("a valid port is in the address of the code", (t) => {
  const { run } = setup(t);
  for (const port of ["1", "8080", "65535"]) {
    const { status, stdout } = run(["code"], port);
    assert.equal(status, 0);
    assert.match(
      stdout,
      new RegExp(`^Open http://factory\\.localhost:${port} and enter this code: [A-Z0-9]{4}-[A-Z0-9]{4}\n`),
    );
  }
});

test("a missing port is named, and the help needs no setting", (t) => {
  const { run } = setup(t);
  for (const port of [undefined, ""])
    for (const args of [["code"], []])
      assert.deepEqual(run(args, port), { status: 1, stdout: "", stderr: "Set FACTORY_BOARD_PORT\n" });
  const help = spawnSync(process.execPath, [MAIN, "--help"], { env: { PATH: process.env.PATH }, encoding: "utf8" });
  assert.deepEqual([help.status, help.stderr], [0, ""]);
  assert.match(help.stdout, /^Usage: /);
});
