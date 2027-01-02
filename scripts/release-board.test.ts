import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const script = join(import.meta.dirname, "release-board.ts");

test("main push CI can call release when ci-ok accepted skipped board tests", () => {
  const workflow = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  const release = workflow.match(/^  release:\n(?:^ +.*\n)+/m)?.[0];
  assert.ok(release, "CI must have a release job");
  assert.match(release, /^    needs: ci-ok$/m);
  assert.match(
    release,
    /^    if: >-\n      !cancelled\(\) && needs\.ci-ok\.result == 'success' &&\n      github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'$/m,
    "The release must use ci-ok directly instead of implicit success across the dependency chain",
  );
});

test("release selection compares the board with the published tag and reuses an unpublished version", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "board-release-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" });
  const commit = (message: string) => {
    git("add", ".");
    git("commit", "-m", message);
  };
  const manifest = join(cwd, "package.json");
  const output = join(cwd, "output");
  const select = (releases: string) => {
    writeFileSync(output, "");
    execFileSync(process.execPath, [script], {
      cwd,
      env: {
        ...process.env,
        GITHUB_OUTPUT: output,
        GITHUB_EVENT_NAME: "push",
      },
      input: releases,
      stdio: "pipe",
    });
    return readFileSync(output, "utf8");
  };

  git("init");
  git("config", "user.name", "Release test");
  git("config", "user.email", "release@example.test");
  writeFileSync(manifest, '{"version":"1.9.9"}\n');
  mkdirSync(join(cwd, "src"));
  writeFileSync(join(cwd, "src/main.ts"), "old board");
  commit("Published board");
  git("tag", "v1.9.9");
  git("tag", "v1.10.0");

  writeFileSync(join(cwd, "README.md"), "docs");
  mkdirSync(join(cwd, "tests"));
  writeFileSync(join(cwd, "tests/board.test.ts"), "new tests");
  commit("Docs and tests");
  const releases = "v1.10.0\tfalse\nv1.9.9\tfalse\nv1.10.9\ttrue\n";
  assert.equal(select(releases), "");
  assert.equal(JSON.parse(readFileSync(manifest, "utf8")).version, "1.9.9");

  writeFileSync(join(cwd, "tsconfig.json"), "{}\n");
  commit("Build configuration");
  assert.equal(select(releases), "state=new\ntag=v1.10.1\nfile=factory-web-1.10.1.tgz\n");
  git("reset", "--hard", "HEAD^");

  writeFileSync(join(cwd, "src/main.ts"), "new board");
  git("add", "src/main.ts");
  git("commit", "-m", "New board");
  writeFileSync(join(cwd, "README.md"), "docs after the board change");
  commit("More docs");
  assert.equal(select(releases), "state=new\ntag=v1.10.1\nfile=factory-web-1.10.1.tgz\n");
  assert.equal(JSON.parse(readFileSync(manifest, "utf8")).version, "1.10.1");

  git("restore", "package.json");
  assert.equal(select(`${releases}v1.10.1\ttrue\n`), "state=draft\ntag=v1.10.1\nfile=factory-web-1.10.1.tgz\n");

  git("tag", "v1.10.1");
  git("restore", "package.json");
  assert.throws(() => select(releases), /The tag v1\.10\.1 already exists/);
  assert.equal(select(`${releases}v1.10.1\tfalse\n`), "");
});
