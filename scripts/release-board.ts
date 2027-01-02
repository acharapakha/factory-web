// Selects an archive version in CI. The checkout's manifest is changed only for the build.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

const { GITHUB_EVENT_NAME, GITHUB_OUTPUT } = process.env;
if (!GITHUB_OUTPUT) throw new Error("Run release selection in GitHub Actions.");

const manifest = JSON.parse(readFileSync("package.json", "utf8"));
const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const byVersion = new Intl.Collator("en", { numeric: true }).compare;
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" });
const releases = readFileSync(0, "utf8")
  .trim()
  .split("\n")
  .map((row) => row.split("\t"))
  .flatMap(([tag, draft]) =>
    tag?.startsWith("v") && stable.test(tag.slice(1)) && (draft === "true" || draft === "false")
      ? [{ tag, draft: draft === "true" }]
      : [],
  );
const latest = releases.filter((release) => !release.draft).sort((a, b) => byVersion(b.tag, a.tag))[0];

if (!latest && GITHUB_EVENT_NAME !== "workflow_dispatch")
  throw new Error("No board release exists yet. Run the release workflow on green main to publish the first version.");

if (latest) {
  if (!git("tag", "--list", latest.tag))
    throw new Error(`The published tag ${latest.tag} is missing. Restore it before retrying.`);
  // Compare shipped inputs since the last release, including changes missed by earlier runs.
  const changed = git(
    "diff",
    "--name-only",
    "--no-renames",
    `refs/tags/${latest.tag}`,
    "HEAD",
    "--",
    "src/",
    "assets/mark-light.svg",
    "index.html",
    "LICENSE",
    "package.json",
    "pnpm-lock.yaml",
    ".nvmrc",
    "tsconfig.json",
    "scripts/build.ts",
  );
  if (!changed) {
    console.log("The delivered board inputs match the last release.");
    process.exit(0);
  }
}

if (typeof manifest.version !== "string" || !stable.test(manifest.version))
  throw new Error("Set the board manifest version to major.minor.patch before running a release.");
const publishedVersion = latest?.tag.slice(1);
let version = manifest.version;
if (publishedVersion && byVersion(version, publishedVersion) <= 0) {
  const patchStart = publishedVersion.lastIndexOf(".") + 1;
  version = publishedVersion.slice(0, patchStart) + (BigInt(publishedVersion.slice(patchStart)) + 1n);
}

const tag = `v${version}`;
const matching = releases.filter((release) => release.tag === tag);
if (matching.length > 1 || matching.some((release) => !release.draft))
  throw new Error(`The release for ${tag} is ambiguous or already public. Inspect it before retrying.`);
if (git("tag", "--list", tag)) throw new Error(`The tag ${tag} already exists. Inspect it before retrying.`);

writeFileSync("package.json", `${JSON.stringify({ ...manifest, version }, null, 2)}\n`);
appendFileSync(
  GITHUB_OUTPUT,
  `state=${matching.length === 0 ? "new" : "draft"}\ntag=${tag}\nfile=factory-web-${version}.tgz\n`,
);
