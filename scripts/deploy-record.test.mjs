import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { needsDeploy } from "./deploy-record.mjs";

function makeRepo(t) {
  const cwd = mkdtempSync(join(tmpdir(), "deploy-record-"));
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
  const needs = (last, head, dir, succeeded = true, force = false) =>
    needsDeploy(last && { sha: last, succeeded }, head, [dir].flat(), cwd, { force });
  return { commit, needs };
}

test("deploys a service that has no record", (t) => {
  const { commit, needs } = makeRepo(t);
  assert.equal(needs(undefined, commit("README.md"), "server"), true);
});

test("deploys only the service that changed", (t) => {
  const { commit, needs } = makeRepo(t);
  const last = commit("README.md");
  const head = commit("server/a.kt");
  assert.equal(needs(last, head, "server"), true);
  assert.equal(needs(last, head, "web"), false);
  assert.equal(needs(head, head, "server"), false);
});

test("deploys a service made of several directories when any of them changed", (t) => {
  const { commit, needs } = makeRepo(t);
  const last = commit("README.md");
  const head = commit("edge/og-worker.js");
  assert.equal(needs(last, head, ["terraform", "edge"]), true);
  assert.equal(needs(last, head, ["terraform", "web"]), false);
});

test("a fix that touches only web also releases the server change a failed run held back", (t) => {
  const { commit, needs } = makeRepo(t);
  const last = commit("README.md");
  commit("server/a.kt");
  assert.equal(needs(last, commit("web/a.test.ts"), "server"), true);
});

test("an unfinished deploy is repeated, even with nothing changed since", (t) => {
  const { commit, needs } = makeRepo(t);
  const last = commit("server/a.kt");
  assert.equal(needs(last, last, "server", false), true);
  assert.equal(needs(last, commit("README.md"), "server", false), true);
});

test("rerunning a run older than the last deploy deploys nothing", (t) => {
  const { commit, needs } = makeRepo(t);
  const old = commit("server/a.kt");
  const last = commit("server/a.kt");
  assert.equal(needs(last, old, "server"), false);
  assert.equal(needs(last, old, "server", false), false);
  assert.equal(needs(last, old, "server", true, true), false);
  assert.equal(needs(last, last, "server", true, true), true);
});
