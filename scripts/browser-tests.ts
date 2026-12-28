// The installed board and the browser suites run in parts, each on a machine of its own.
import { spawnSync } from "node:child_process";
import { globSync } from "node:fs";
import { join } from "node:path";

// Keep the installed board and its browser sessions together. Only this part needs the factory's API.
export const GROUPS: Readonly<Record<string, readonly string[]>> = {
  engine: ["server.engine.ts", "next-session.browser.ts"],
  tickets: ["next-ticket.browser.ts", "next-agents.browser.ts"],
  board: ["next-board.browser.ts", "next-settings.browser.ts"],
  keys: ["next-keys.browser.ts"],
};
export const PARTS = [...Object.keys(GROUPS), "rest"];

export function choice(part: string | undefined, all: string[]): readonly string[] {
  if (part === undefined) return all;
  if (!PARTS.includes(part)) throw new Error(`Unknown part ${part}. The parts are: ${PARTS.join(", ")}.`);
  const named = Object.values(GROUPS).flat();
  // Node passes over a file that isn't there.
  const missing = named.filter((file) => !all.includes(file));
  if (missing.length) throw new Error(`No such tests: ${missing.join(", ")}`);
  return GROUPS[part] ?? all.filter((file) => !named.includes(file));
}

if (import.meta.main) {
  const folder = join(import.meta.dirname, "../tests");
  const files = globSync(["*.browser.ts", "*.engine.ts"], { cwd: folder });
  const tests = choice(process.argv[2], files).map((file) => join(folder, file));
  if (!tests.length) throw new Error("No tests in this part");
  const args = ["--test", "--test-concurrency=1", ...tests];
  process.exitCode = spawnSync(process.execPath, args, { stdio: "inherit" }).status ?? 1;
}
