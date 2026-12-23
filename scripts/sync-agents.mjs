import { copyFileSync, existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const guidelineDirs = [".", "web", "server", "typespec", "db"];
const normalizeEol = (text) => text.replaceAll("\r\n", "\n");

export function checkAgentsSync(root = repoRoot) {
  const stale = [];
  for (const dir of guidelineDirs) {
    const source = join(root, dir, "CLAUDE.md");
    const target = join(root, dir, "AGENTS.md");
    const sourceRel = relative(root, source).replaceAll("\\", "/");
    const targetRel = relative(root, target).replaceAll("\\", "/");

    if (!existsSync(source)) {
      throw new Error(`Missing ${sourceRel}`);
    }
    if (!existsSync(target)) {
      stale.push(`${targetRel} (missing; generated from ${sourceRel})`);
      continue;
    }
    if (normalizeEol(readFileSync(source, "utf8")) !== normalizeEol(readFileSync(target, "utf8"))) {
      stale.push(`${targetRel} (differs from ${sourceRel})`);
    }
  }
  return stale;
}

function main(args) {
  if (args.includes("--check")) {
    const stale = checkAgentsSync(repoRoot);
    if (stale.length > 0) {
      console.error("Out-of-sync agent guideline files (run `npm run sync-agents`):");
      for (const item of stale) {
        console.error(`  - ${item}`);
      }
      process.exitCode = 1;
    }
    return;
  }

  for (const dir of guidelineDirs) {
    const source = join(repoRoot, dir, "CLAUDE.md");
    const target = join(repoRoot, dir, "AGENTS.md");

    if (!existsSync(source)) {
      throw new Error(`Missing ${relative(repoRoot, source)}`);
    }

    copyFileSync(source, target);
    console.log(`${relative(repoRoot, source)} -> ${relative(repoRoot, target)}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2));
}
