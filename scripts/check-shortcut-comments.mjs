import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SELF_PATHS = new Set([
  "scripts/check-shortcut-comments.mjs",
  "scripts/check-shortcut-comments.test.mjs",
  "scripts/check-gates.mjs",
]);
const MARKER_LINE = /(?:^|\s)(#|\/\/|\/\*+|\*|--)\s*(shortcut|ponytail):(.*)$/i;

function stripTrailingBlockComment(text) {
  return text.replace(/\*\/\s*$/, "").trim();
}

export function parseShortcutComment(line) {
  const match = MARKER_LINE.exec(line);
  if (!match) {
    return null;
  }
  const tag = match[2].toLowerCase();
  const description = stripTrailingBlockComment(match[3]).replace(/\s+/g, " ");
  return {
    tag,
    description,
    normalized: `shortcut:${description ? ` ${description}` : ""}`,
  };
}

export function normalizeShortcutBody(line) {
  return parseShortcutComment(line)?.normalized ?? null;
}

export function checkShortcutSyntax(trackedFiles, readText) {
  const errors = [];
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
      const parsed = parseShortcutComment(lines[i]);
      if (!parsed) {
        continue;
      }
      if (parsed.tag === "ponytail") {
        errors.push(`${file}:${i + 1}: use \`shortcut:\` instead of legacy \`ponytail:\``);
      }
      if (!parsed.description) {
        errors.push(`${file}:${i + 1}: \`shortcut:\` comment must explain the ceiling and upgrade trigger`);
      }
    }
  }
  return errors;
}

export function findDroppedShortcuts(diffText, commitMessagesText = "") {
  const removed = [];
  const addedCounts = new Map();
  let currentFile = "";
  let inHunk = false;

  for (const rawLine of diffText.split(/\r?\n/)) {
    if (rawLine.startsWith("diff --git ")) {
      currentFile = "";
      inHunk = false;
      continue;
    }
    if (rawLine.startsWith("@@ ")) {
      inHunk = true;
      continue;
    }
    if (!inHunk) {
      if (rawLine.startsWith("--- ")) {
        const path = rawLine.slice(4);
        if (path !== "/dev/null") {
          currentFile = path.replace(/^a\//, "");
        }
        continue;
      }
      if (rawLine.startsWith("+++ ")) {
        const path = rawLine.slice(4);
        if (path !== "/dev/null") {
          currentFile = path.replace(/^b\//, "");
        }
        continue;
      }
      continue;
    }
    if (!currentFile || SELF_PATHS.has(currentFile)) {
      continue;
    }
    if (rawLine.startsWith("-")) {
      const normalized = normalizeShortcutBody(rawLine.slice(1));
      if (normalized) {
        removed.push({ file: currentFile, body: normalized });
      }
    } else if (rawLine.startsWith("+")) {
      const normalized = normalizeShortcutBody(rawLine.slice(1));
      if (normalized) {
        addedCounts.set(normalized, (addedCounts.get(normalized) ?? 0) + 1);
      }
    }
  }

  const resolvedPatterns = commitMessagesText
    .split(/\r?\n/)
    .map((line) => /^Shortcut-Resolved:\s*(.+)$/i.exec(line.trim())?.[1]?.trim())
    .filter(Boolean);

  const dropped = [];
  for (const entry of removed) {
    const count = addedCounts.get(entry.body) ?? 0;
    if (count > 0) {
      addedCounts.set(entry.body, count - 1);
      continue;
    }
    if (resolvedPatterns.some((pattern) => entry.body.includes(pattern))) {
      continue;
    }
    dropped.push(entry);
  }
  return dropped;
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

function parseArgs(argv) {
  let base = null;
  let head = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--base") {
      base = argv[++i] ?? null;
    } else if (argv[i] === "--head") {
      head = argv[++i] ?? null;
    }
  }
  return { base, head };
}

function runGit(root, args) {
  const result = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed with status ${result.status}: ${result.stderr}`);
  }
  return result.stdout;
}

export function resolveDefaultBase(root) {
  for (const ref of ["master", "origin/master"]) {
    const result = spawnSync("git", ["rev-parse", "--verify", "--quiet", ref], {
      cwd: root,
      encoding: "utf8",
    });
    if (result.status === 0) {
      return ref;
    }
  }
  return null;
}

export function checkDroppedShortcuts(root, base, head = null) {
  const diffTarget = head
    ? `${base}...${head}`
    : runGit(root, ["merge-base", base, "HEAD"]).trim();
  const diffText = runGit(root, ["diff", "-U0", diffTarget]);
  const logRange = head ? `${base}..${head}` : `${diffTarget}..HEAD`;
  const messages = runGit(root, ["log", logRange, "--format=%B"]);
  return findDroppedShortcuts(diffText, messages).map(
    (entry) =>
      `Dropped shortcut comment in ${entry.file}: ${entry.body} (move it with the code or record \`Shortcut-Resolved: <text>\` in the commit message)`,
  );
}

function main() {
  const { base, head } = parseArgs(process.argv.slice(2));
  const tracked = listTrackedFiles(repoRoot);
  const errors = checkShortcutSyntax(tracked, (file) => readUtf8IfText(repoRoot, file));

  if (base) {
    errors.push(...checkDroppedShortcuts(repoRoot, base, head));
  }

  if (errors.length > 0) {
    for (const err of errors) {
      console.error(err);
    }
    process.exitCode = 1;
    return;
  }

  console.log(base ? `shortcut-comments ok (base=${base})` : "shortcut-comments syntax ok");
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main();
}
