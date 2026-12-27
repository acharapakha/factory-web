import { join } from "node:path";
import { boardActions } from "./actions.ts";
import { builtPage } from "./built-page.ts";
import { boardReads } from "./reads.ts";
import { addressOf, serveBoard } from "./server.ts";
import { sessions } from "./sessions.ts";

/** A little less than the page's own pause, so that each of its questions gets a new answer. */
const KEEP_MS = 4_000;

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name}`);
  return value;
}

/** `Number` alone would take `1e3`, and a blank as 0. */
function portSetting(name: string): number {
  const value = setting(name);
  if (!/^[1-9]\d{0,4}$/.test(value) || Number(value) > 65_535)
    throw new Error(`${name} must be a port from 1 to 65535.`);
  return Number(value);
}

const usage = `Usage: node main.js        serves the board
       node main.js code   prints a new one-time code to sign in`;

async function main([command, ...rest]: string[]): Promise<void> {
  if (command === "--help") return console.log(usage);
  if (rest.length > 0 || (command !== undefined && command !== "code")) throw new Error(usage);
  const port = portSetting("FACTORY_BOARD_PORT");
  const known = sessions(setting("FACTORY_BOARD_ROOT"));
  if (command === "code") {
    console.log(`Open ${addressOf(port)} and enter this code: ${known.newCode()}`);
    return console.log("It works once and for five minutes.");
  }
  const login = {
    baseUrl: setting("FACTORY_API_URL"),
    token: setting("FACTORY_TOKEN"),
    projectId: setting("FACTORY_PROJECT"),
  };
  const reads = boardReads(login, KEEP_MS);
  // The build puts the page beside this program.
  const files = builtPage(join(import.meta.dirname, "page"));
  const stop = await serveBoard({ port, files, sessions: known, reads, act: boardActions(login) });
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void stop());
  console.log(`Board ready: ${addressOf(port)}`);
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
