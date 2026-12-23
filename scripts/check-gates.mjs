import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { discoverNodeTests } from "./run-node-tests.mjs";
import { checkAgentsSync } from "./sync-agents.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SUB_PACKAGES = ["web", "edge", "mcp", "e2e"];
const OP_RUN_PATTERN = new RegExp(`\\b${"op"}-${"run"}\\b`);
const SELF_PATHS = new Set(["scripts/check-gates.mjs"]);

export function checkCiCoverage(ciText, packageDirs) {
  const missing = [];
  for (const dir of packageDirs) {
    const dirPattern = new RegExp(`working-directory:\\s*${dir}\\b`);
    if (!dirPattern.test(ciText)) {
      missing.push(`CI workflow does not reference working-directory: ${dir}`);
    }
  }
  if (!/\bnpm run test:enrichment\b/.test(ciText)) {
    missing.push("CI workflow does not run `npm run test:enrichment`");
  }
  return missing;
}

export function findOpRunReferences(trackedFiles, readText) {
  const hits = [];
  for (const file of trackedFiles) {
    if (SELF_PATHS.has(file)) {
      continue;
    }
    const content = readText(file);
    if (content === null) {
      continue;
    }
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (OP_RUN_PATTERN.test(lines[i])) {
        hits.push(`${file}:${i + 1}`);
      }
    }
  }
  return hits;
}

export function findOrphanNodeTests(trackedFiles, discoveredFiles) {
  const discovered = new Set(discoveredFiles);
  return trackedFiles.filter(
    (file) =>
      (file.startsWith("scripts/") || file.startsWith(".claude/skills/")) &&
      (file.endsWith(".test.mjs") || file.endsWith(".test.js")) &&
      !discovered.has(file),
  );
}

function listTrackedFiles(root) {
  const result = spawnSync("git", ["ls-files", "-z"], {
    cwd: root,
    encoding: "utf8",
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`git ls-files failed with status ${result.status}`);
  }
  return result.stdout.split("\0").filter(Boolean);
}

function readUtf8IfText(root, relPath) {
  const full = join(root, relPath);
  if (!existsSync(full)) {
    return null;
  }
  const buf = readFileSync(full);
  if (buf.includes(0)) {
    return null;
  }
  return buf.toString("utf8");
}

function main() {
  const errors = [];

  for (const stale of checkAgentsSync(repoRoot)) {
    errors.push(`Agent guideline out of sync: ${stale}`);
  }

  const packagesWithTests = SUB_PACKAGES.filter((dir) => {
    const pkgPath = join(repoRoot, dir, "package.json");
    if (!existsSync(pkgPath)) {
      return false;
    }
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    return Boolean(pkg.scripts?.test);
  });
  const ciText = readFileSync(join(repoRoot, ".github", "workflows", "ci.yml"), "utf8");
  errors.push(...checkCiCoverage(ciText, packagesWithTests));

  const tracked = listTrackedFiles(repoRoot);
  for (const hit of findOpRunReferences(tracked, (file) => readUtf8IfText(repoRoot, file))) {
    errors.push(`Personal wrapper reference forbidden in tracked file: ${hit}`);
  }

  const discovered = discoverNodeTests(repoRoot);
  for (const orphan of findOrphanNodeTests(tracked, discovered)) {
    errors.push(`Test file missed by scripts/run-node-tests.mjs: ${orphan}`);
  }

  if (errors.length > 0) {
    for (const err of errors) {
      console.error(err);
    }
    process.exitCode = 1;
    return;
  }

  console.log(`repo-gates ok (node tests=${discovered.length}, ci packages=${packagesWithTests.join(",")})`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
