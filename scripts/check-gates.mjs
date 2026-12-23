import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  checkDroppedShortcuts,
  checkShortcutSyntax,
  resolveDefaultBase,
} from "./check-shortcut-comments.mjs";
import { discoverNodeTests } from "./run-node-tests.mjs";
import { checkAgentsSync } from "./sync-agents.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SUB_PACKAGES = ["web", "edge", "mcp", "e2e"];
const OP_RUN_PATTERN = new RegExp(`\\b${"op"}-${"run"}\\b`);
const SELF_PATHS = new Set(["scripts/check-gates.mjs"]);

function stripYamlComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) {
        if (quote === "'" && line[i + 1] === "'") {
          i++;
        } else {
          quote = null;
        }
      } else if (quote === '"' && ch === "\\") {
        i++;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === "#" && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

function unquoteYaml(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseCiRunSteps(ciText) {
  const lines = ciText.split(/\r?\n/);
  const runSteps = [];
  let inJobs = false;
  let jobDefaultDir = "";
  let inDefaults = false;
  let inDefaultsRun = false;
  let inSteps = false;
  let stepIndent = -1;
  let stepDir = null;
  let stepRunLines = [];
  let blockRunIndent = -1;

  const flushStep = () => {
    if (stepIndent < 0) {
      return;
    }
    const effectiveDir = stepDir ?? jobDefaultDir;
    const normalizedDir = effectiveDir === "." ? "" : effectiveDir;
    const command = stepRunLines.join("\n").trim();
    if (command) {
      runSteps.push({ workingDirectory: normalizedDir, command });
    }
    stepIndent = -1;
    stepDir = null;
    stepRunLines = [];
    blockRunIndent = -1;
  };

  for (const rawLine of lines) {
    if (blockRunIndent >= 0) {
      if (rawLine.trim() === "") {
        stepRunLines.push("");
        continue;
      }
      const indent = rawLine.match(/^ */)[0].length;
      if (indent > blockRunIndent) {
        const cleaned = stripYamlComment(rawLine).trim();
        if (cleaned) {
          stepRunLines.push(cleaned);
        }
        continue;
      }
      blockRunIndent = -1;
    }

    const line = stripYamlComment(rawLine);
    if (line.trim() === "") {
      continue;
    }
    const indent = line.match(/^ */)[0].length;
    const content = line.slice(indent);

    if (indent === 0) {
      flushStep();
      inJobs = /^jobs:\s*$/.test(content);
      jobDefaultDir = "";
      inDefaults = false;
      inDefaultsRun = false;
      inSteps = false;
      continue;
    }
    if (!inJobs) {
      continue;
    }
    if (indent === 2 && /^[A-Za-z0-9_-]+:\s*$/.test(content)) {
      flushStep();
      jobDefaultDir = "";
      inDefaults = false;
      inDefaultsRun = false;
      inSteps = false;
      continue;
    }
    if (indent === 4) {
      flushStep();
      inDefaults = /^defaults:\s*$/.test(content);
      inDefaultsRun = false;
      inSteps = /^steps:\s*$/.test(content);
      continue;
    }
    if (inDefaults) {
      if (indent === 6) {
        inDefaultsRun = /^run:\s*$/.test(content);
      } else if (inDefaultsRun && indent === 8) {
        const match = /^working-directory:\s*(.+)$/.exec(content);
        if (match) {
          jobDefaultDir = unquoteYaml(match[1]);
        }
      }
      continue;
    }
    if (!inSteps) {
      continue;
    }

    const stepStart = /^-\s+(.*)$/.exec(content);
    if (stepStart && (stepIndent < 0 || indent === stepIndent)) {
      flushStep();
      stepIndent = indent;
      const keyIndent = indent + 2;
      const rest = stepStart[1];
      const runMatch = /^run:\s*(.*)$/.exec(rest);
      if (runMatch) {
        const value = runMatch[1].trim();
        if (/^[|>][+-]?\d*$/.test(value)) {
          blockRunIndent = keyIndent;
        } else if (value) {
          stepRunLines.push(unquoteYaml(value));
        }
      } else {
        const dirMatch = /^working-directory:\s*(.+)$/.exec(rest);
        if (dirMatch) {
          stepDir = unquoteYaml(dirMatch[1]);
        }
      }
      continue;
    }
    if (stepIndent >= 0 && indent > stepIndent) {
      const runMatch = /^run:\s*(.*)$/.exec(content);
      if (runMatch) {
        const value = runMatch[1].trim();
        if (/^[|>][+-]?\d*$/.test(value)) {
          blockRunIndent = indent;
        } else if (value) {
          stepRunLines.push(unquoteYaml(value));
        }
        continue;
      }
      const dirMatch = /^working-directory:\s*(.+)$/.exec(content);
      if (dirMatch) {
        stepDir = unquoteYaml(dirMatch[1]);
      }
    }
  }
  flushStep();
  return runSteps;
}

export function checkCiCoverage(ciText, packageDirs) {
  const runSteps = parseCiRunSteps(ciText);
  const missing = [];
  for (const dir of packageDirs) {
    const runsPackageTest = runSteps.some(
      (step) => step.workingDirectory === dir && /\bnpm\s+(?:test|run\s+test)\b/.test(step.command),
    );
    if (!runsPackageTest) {
      missing.push(`CI workflow does not run npm test in working-directory: ${dir}`);
    }
  }
  const runsEnrichment = runSteps.some(
    (step) => step.workingDirectory === "" && /\bnpm\s+run\s+test:enrichment\b/.test(step.command),
  );
  if (!runsEnrichment) {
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
  const readTrackedText = (file) => readUtf8IfText(repoRoot, file);
  for (const hit of findOpRunReferences(tracked, readTrackedText)) {
    errors.push(`Personal wrapper reference forbidden in tracked file: ${hit}`);
  }
  errors.push(...checkShortcutSyntax(tracked, readTrackedText));
  const shortcutBase = resolveDefaultBase(repoRoot);
  if (shortcutBase) {
    errors.push(...checkDroppedShortcuts(repoRoot, shortcutBase));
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

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main();
}
