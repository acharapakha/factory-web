// Builds the board into dist/: main.js needs only Node, page/ is what the browser gets, and factory-client.json tells
// the factory's launcher what this is. With "pack" it also makes the archive of a release.
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { build } from "vite";
import { pageFiles } from "../src/page-files.ts";

const ROOT = join(import.meta.dirname, "..");
const DIST = join(ROOT, "dist");
const CLIENT = join(ROOT, "node_modules/@acharapakha/factory-client");
const versionOf = (folder: string): string => JSON.parse(readFileSync(join(folder, "package.json"), "utf8")).version;

const [option, ...more] = process.argv.slice(2);
if (more.length > 0 || (option !== undefined && option !== "pack")) throw new Error("Usage: build.ts [pack]");

rmSync(DIST, { recursive: true, force: true });
await build({
  root: ROOT,
  configFile: false,
  logLevel: "error",
  ssr: { noExternal: true },
  build: { ssr: "src/main.ts", minify: true, outDir: DIST, rolldownOptions: { output: { entryFileNames: "main.js" } } },
});
for (const [name, { bytes }] of await pageFiles()) {
  const file = join(DIST, "page", name === "/" ? "index.html" : name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
}
copyFileSync(join(ROOT, "LICENSE"), join(DIST, "LICENSE"));
cpSync(join(CLIENT, "licenses"), join(DIST, "licenses"), { recursive: true });

const version = versionOf(ROOT);
// The launcher refuses a factory whose client contract is older than the one the board was built with.
const manifest = { client: "web", version, start: 1, contract: versionOf(CLIENT), program: "main.js" };
writeFileSync(join(DIST, "factory-client.json"), `${JSON.stringify(manifest)}\n`);

if (option === "pack") {
  const archive = join(ROOT, `factory-web-${version}.tgz`);
  // macOS would add files of its own to the archive.
  const env = { ...process.env, COPYFILE_DISABLE: "1" };
  execFileSync("tar", ["--format", "ustar", "-czf", archive, "-C", DIST, ...readdirSync(DIST)], { env });
  console.log(archive);
}
