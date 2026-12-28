import assert from "node:assert/strict";
import { type ChildProcess, execFile, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import { commandsApi } from "./commands-api.ts";
import { MAIN, startBoard } from "./start-board.ts";

const checkout = process.env.FACTORY_ENGINE;
assert.ok(checkout, "Set FACTORY_ENGINE to a checkout of acharapakha/factory with its packages installed");
/** The engine's own API with made-up answers. */
const STAND_IN = resolve(checkout, "apps/api/tests/stand-in/start.sh");
assert.ok(existsSync(STAND_IN), `The engine in FACTORY_ENGINE has no ${STAND_IN}`);

export const SHOP = "00000000-0000-4000-8000-000000000001";
export const DOCS = "00000000-0000-4000-8000-000000000002";

export const LOGIN = "synthetic-alice";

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
export async function setup(t: TestContext, mode: "usual" | "queue" | "projects" = "usual") {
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
    spawn(
      "bash",
      [STAND_IN, "usual", ...(mode === "queue" ? [] : [mode === "projects" ? "--projects" : "--no-tracker"])],
      {
        env: { ...process.env, NODE: process.execPath },
        stdio: ["ignore", "pipe", "inherit", "ipc"],
      },
    ),
  );
  const { url: apiUrl, calls, control } = await commandsApi(t, (await firstLine(api, "API ")).slice(4));
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    FACTORY_API_URL: apiUrl,
    FACTORY_TOKEN: LOGIN,
    FACTORY_PROJECT: mode === "projects" ? SHOP : "proj-1",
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
    async answers(scenario: string | object) {
      const changed = once(api, "message");
      api.send(scenario);
      assert.equal((await changed)[0], "changed");
    },
  };
}
