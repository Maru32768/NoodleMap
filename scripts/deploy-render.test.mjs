import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { servicesToDeploy } from "./deploy-render.mjs";

function makeRepo(t) {
  const cwd = mkdtempSync(join(tmpdir(), "deploy-render-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "-q");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  git("config", "commit.gpgsign", "false");
  git("config", "core.hooksPath", ".git/hooks");
  let n = 0;
  const commit = (file) => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), `${n++}\n`);
    git("add", "-A");
    git("commit", "-qm", file);
    return git("rev-parse", "HEAD");
  };
  const deployed = (base, head) => servicesToDeploy(base, head, cwd).map((s) => s.dir);
  return { commit, deployed };
}

test("deploys only the services that changed since the last release", (t) => {
  const { commit, deployed } = makeRepo(t);
  const base = commit("README.md");
  const server = commit("server/a.kt");
  assert.deepEqual(deployed(base, server), ["server"]);
  const web = commit("web/a.ts");
  assert.deepEqual(deployed(server, web), ["web"]);
  assert.deepEqual(deployed(web, commit("e2e/a.ts")), []);
});

test("a fix that touches only web also releases the server change a failed run held back", (t) => {
  const { commit, deployed } = makeRepo(t);
  const released = commit("README.md");
  commit("server/a.kt");
  assert.deepEqual(deployed(released, commit("web/a.test.ts")), ["server", "web"]);
});

test("rerunning a run older than the last release deploys nothing", (t) => {
  const { commit, deployed } = makeRepo(t);
  const old = commit("server/a.kt");
  assert.deepEqual(deployed(commit("server/a.kt"), old), []);
});
