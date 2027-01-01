import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { run } from "node:test";
import { spec } from "node:test/reporters";
import { createBrotliDecompress } from "node:zlib";

const CHROMIUM = "v158.0.1";
const ARM64_SHA256 = "30000a9cf258b2d933cb2a319325d8625281be2bbf97b239445e5119310a5956";
const X64_SHA256 = "7974ca7a4afb807d6f83dbceb7f1635cd5d06bdff656c26a13f2c71c98a55801";
const ENGINE = "https://github.com/acharapakha/factory.git";
const STAND_IN = "apps/api/tests/stand-in/start.sh";

function timeLeft(deadline: number) {
  const ms = Math.ceil(deadline - performance.now());
  if (ms <= 0) throw new Error("Browser setup used the time budget; rerun the selected suites.");
  return ms;
}

function setup(deadline: number, command: string, args: string[], cwd: string, failure: string, env = process.env) {
  // Git's errors can include the proxy URL. Report the failed setup step without printing credentials.
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: "ignore",
    timeout: Math.min(120_000, timeLeft(deadline)),
  });
  if (result.status !== 0) throw new Error(failure);
}

async function chromium(folder: string, env: NodeJS.ProcessEnv, deadline: number) {
  const arch = process.arch;
  if (arch !== "arm64" && arch !== "x64")
    throw new Error("Provide Chrome for this architecture in the test environment.");
  const asset = `chromium-${CHROMIUM}-pack.${arch}.tar`;
  const archive = join(folder, asset);
  console.log(`Preparing Chromium for Linux ${arch}.`);
  const timeout = Math.min(90_000, timeLeft(deadline));
  try {
    const response = await fetch(`https://github.com/Sparticuz/chromium/releases/download/${CHROMIUM}/${asset}`, {
      signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok || !response.body) throw new Error();
    await pipeline(response.body, createWriteStream(archive));
  } catch {
    throw new Error("Could not download Chromium; allow GitHub release downloads in the test environment.");
  }
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  if (hash.digest("hex") !== (arch === "arm64" ? ARM64_SHA256 : X64_SHA256))
    throw new Error("The Chromium release checksum did not match; use the pinned release archive.");
  const unpackError = "Could not unpack Chromium; make tar and writable, executable home storage available.";
  setup(deadline, "tar", ["-xf", archive], folder, unpackError);
  const executable = join(folder, "chromium");
  try {
    await pipeline(
      createReadStream(join(folder, "chromium.br")),
      createBrotliDecompress(),
      createWriteStream(executable, { mode: 0o700 }),
    );
    for (const payload of ["al2023", "fonts"]) {
      const tar = join(folder, `${payload}.tar`);
      await pipeline(createReadStream(`${tar}.br`), createBrotliDecompress(), createWriteStream(tar));
      setup(deadline, "tar", ["-xf", tar], folder, unpackError);
    }
    // The release's font configuration points to Lambda's paths.
    writeFileSync(join(folder, "fonts.conf"), '<fontconfig><dir prefix="relative">fonts</dir></fontconfig>');
  } catch {
    throw new Error(unpackError);
  }
  env.BOARD_CHROMIUM = executable;
  env.BOARD_CHROMIUM_LIBS = join(folder, "lib");
  env.FONTCONFIG_PATH = folder;
}

function engine(root: string, folder: string, env: NodeJS.ProcessEnv, deadline: number) {
  // CI and local checks use the same stand-in revision. Only GitHub supplies its own checkout.
  const workflow = readFileSync(join(root, ".github/workflows/board.yml"), "utf8");
  const pin = /^ +repository: acharapakha\/factory\r?\n +ref: ([\da-f]{40}|[\da-f]{64})\r?$/m.exec(workflow)?.[1];
  if (!pin) throw new Error("Pin the factory engine checkout to a commit in the board workflow.");
  console.log("Preparing the pinned factory engine stand-in.");
  const checkout = join(folder, "engine");
  const gitEnv: NodeJS.ProcessEnv = { ...env, GIT_TERMINAL_PROMPT: "0" };
  // Git prompts for a password on the factory sandbox's username-only HTTPS_PROXY.
  // An explicit empty password lets this fetch use the same proxy noninteractively.
  if (gitEnv.HTTPS_PROXY) gitEnv.HTTPS_PROXY = gitEnv.HTTPS_PROXY.replace(/^(https?:\/\/[^:/@]+)@/, "$1:@");
  setup(
    deadline,
    "git",
    ["init", "--quiet", `--object-format=${pin.length === 64 ? "sha256" : "sha1"}`, checkout],
    folder,
    "Could not create the engine checkout; check Git and the writable workspace.",
  );
  setup(
    deadline,
    "git",
    ["fetch", "--quiet", "--depth=1", ENGINE, pin],
    checkout,
    "Could not fetch the pinned factory engine; allow GitHub Git access or supply FACTORY_ENGINE.",
    gitEnv,
  );
  setup(
    deadline,
    "git",
    ["checkout", "--quiet", "--detach", "FETCH_HEAD"],
    checkout,
    "Could not check out the pinned factory engine; check the writable workspace.",
  );
  setup(
    deadline,
    "pnpm",
    ["install", "--frozen-lockfile", "--filter", "@acharapakha/factory-api..."],
    checkout,
    "Could not install the factory engine packages; check pnpm and registry access or supply FACTORY_ENGINE.",
  );
  env.FACTORY_ENGINE = checkout;
}

function workers() {
  // Navigation and fixture waits leave CPUs idle. Allow two workers per CPU, with 768 MiB per worker.
  return Math.max(1, Math.min(2 * availableParallelism(), Math.floor(process.availableMemory() / (768 * 2 ** 20))));
}

export async function runBrowserTests(
  root: string,
  files: string[],
  needsEngine: boolean,
  changed = false,
): Promise<number> {
  const env = { ...process.env };
  const pending = new Set(files.map((file) => resolve(root, file)));
  const deadline = changed ? performance.now() + 270_000 : Infinity;
  let folder: string | undefined;
  try {
    if (needsEngine && !existsSync(join(root, "dist/main.js")))
      throw new Error("Build the installed board with pnpm run build before running the engine suites.");
    const installBrowser =
      files.some((file) => file.endsWith(".browser.ts")) &&
      process.platform === "linux" &&
      !env.BOARD_CHROMIUM &&
      !existsSync("/opt/google/chrome/chrome");
    if (installBrowser || (needsEngine && !env.FACTORY_ENGINE))
      folder = mkdtempSync(join(homedir(), ".board-browser-"));
    if (folder && installBrowser) await chromium(folder, env, deadline);
    if (folder && needsEngine && !env.FACTORY_ENGINE) engine(root, folder, env, deadline);
    if (needsEngine) {
      if (!env.FACTORY_ENGINE || !existsSync(resolve(root, env.FACTORY_ENGINE, STAND_IN)))
        throw new Error("Set FACTORY_ENGINE to the pinned engine checkout with its API packages installed.");
      env.FACTORY_ENGINE = resolve(root, env.FACTORY_ENGINE);
    }
    const concurrency = changed ? Math.min(files.length, workers()) : 1;
    const signal = changed ? AbortSignal.timeout(timeLeft(deadline)) : undefined;
    console.log(`Running ${files.length} suites with ${concurrency} workers.`);
    // Only the setup process needs Node's environment proxy for the Chromium download.
    const results = run({
      files: [...pending],
      concurrency,
      env,
      execArgv: ["--no-use-env-proxy"],
      ...(signal ? { signal } : {}),
    });
    let failed = false;
    results.on("test:fail", () => {
      failed = true;
    });
    results.on("test:complete", ({ name, file, details }) => {
      if (name !== file) return;
      const error = details.error;
      if (error && "failureType" in error && error.failureType === "testAborted") return;
      pending.delete(file);
    });
    const output = results.compose(spec());
    for await (const chunk of output) process.stdout.write(chunk);
    if (signal?.aborted) throw new Error("Browser checks ran out of time; rerun the unfinished suites.");
    return failed || pending.size ? 1 : 0;
  } finally {
    for (const file of pending) console.error(`Unfinished suite: ${basename(file)}`);
    if (folder) rmSync(folder, { recursive: true, force: true });
  }
}
