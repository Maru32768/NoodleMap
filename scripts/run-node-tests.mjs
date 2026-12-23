import { spawnSync } from "node:child_process";
import { readdirSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TEST_ROOTS = ["scripts", ".claude/skills"];

export function discoverNodeTests(root = repoRoot) {
  const found = [];

  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules") {
        continue;
      }
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith(".test.mjs")) {
        found.push(relative(root, full).replaceAll("\\", "/"));
      }
    }
  }

  for (const rel of TEST_ROOTS) {
    walk(join(root, rel));
  }

  return found.sort();
}

function main() {
  const files = discoverNodeTests(repoRoot);
  if (files.length === 0) {
    throw new Error(`No *.test.mjs files found under ${TEST_ROOTS.join(", ")}`);
  }

  const result = spawnSync(process.execPath, ["--test", ...files], {
    cwd: repoRoot,
    stdio: "inherit",
  });
  if (result.error) {
    throw result.error;
  }
  process.exitCode = result.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main();
}
