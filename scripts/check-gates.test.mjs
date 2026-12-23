import assert from "node:assert/strict";
import { test } from "node:test";
import { checkCiCoverage, findOpRunReferences, findOrphanNodeTests } from "./check-gates.mjs";

test("checkCiCoverage flags missing sub-packages and root test:enrichment", () => {
  const fullCi = `
    working-directory: web
    working-directory: edge
    working-directory: mcp
    working-directory: e2e
    run: npm run test:enrichment
  `;
  assert.deepEqual(checkCiCoverage(fullCi, ["web", "edge", "mcp", "e2e"]), []);

  const incompleteCi = "working-directory: web\n";
  const missing = checkCiCoverage(incompleteCi, ["web", "mcp"]);
  assert.equal(missing.length, 2);
  assert.match(missing[0], /mcp/);
  assert.match(missing[1], /test:enrichment/);
});

test("findOpRunReferences reports wrapper hits and skips check-gates.mjs", () => {
  const wrapper = `${"op"}-${"run"}`;
  const files = new Map([
    ["scripts/check-gates.mjs", `${wrapper} inside checker`],
    ["docs/example.md", `ok\n${wrapper} 'secret' -- node app.mjs`],
    ["scripts/ok.mjs", "console.log('noop-run')"],
    ["db/default.db", null],
  ]);
  assert.deepEqual(
    findOpRunReferences([...files.keys()], (f) => files.get(f) ?? null),
    ["docs/example.md:2"],
  );
});

test("findOrphanNodeTests detects missed *.test.mjs and *.test.js files", () => {
  const tracked = [
    "scripts/a.test.mjs",
    "scripts/orphan.test.js",
    ".claude/skills/shop-research/scripts/validate-results.test.mjs",
    "mcp/test/mcp-server.test.mjs",
  ];
  const discovered = [
    "scripts/a.test.mjs",
    ".claude/skills/shop-research/scripts/validate-results.test.mjs",
  ];
  assert.deepEqual(findOrphanNodeTests(tracked, discovered), ["scripts/orphan.test.js"]);
});
