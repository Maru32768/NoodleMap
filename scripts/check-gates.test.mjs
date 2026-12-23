import assert from "node:assert/strict";
import { test } from "node:test";
import { checkCiCoverage, findOpRunReferences, findOrphanNodeTests } from "./check-gates.mjs";

test("checkCiCoverage requires executable npm test steps in matching working directories", () => {
  const fullCi = `
jobs:
  enrichment:
    steps:
      - run: npm run test:enrichment
  web-unit:
    defaults:
      run:
        working-directory: web
    steps:
      - run: npm ci
      - run: npm test -- --shard=1/2
  edge:
    defaults:
      run:
        working-directory: edge
    steps:
      - run: |
          npm run test
  mcp:
    defaults:
      run:
        working-directory: mcp
    steps:
      - run: npm test
  e2e:
    steps:
      - run: npm test -- --shard=1/3
        working-directory: e2e
  `;
  assert.deepEqual(checkCiCoverage(fullCi, ["web", "edge", "mcp", "e2e"]), []);

  const commentedAndInstallOnly = `
jobs:
  enrichment:
    steps:
      # - run: npm run test:enrichment
      - run: echo ok
  web:
    defaults:
      run:
        working-directory: web
    steps:
      - run: npm ci
      # - run: npm test
  mcp:
    steps:
      # working-directory: mcp
      - run: npm test
        working-directory: other
  `;
  const missing = checkCiCoverage(commentedAndInstallOnly, ["web", "mcp"]);
  assert.equal(missing.length, 3);
  assert.match(missing[0], /web/);
  assert.match(missing[1], /mcp/);
  assert.match(missing[2], /test:enrichment/);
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
