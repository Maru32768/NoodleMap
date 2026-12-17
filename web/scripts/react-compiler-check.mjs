import { transformSync } from "@babel/core";
import reactCompiler from "babel-plugin-react-compiler";

export const HARMFUL_PRUNE_PASSES = new Set([
  "FlattenScopesWithHooksOrUseHIR",
  "PruneAlwaysInvalidatingScopes",
]);

function findPrunedScopesInIR(root) {
  const seen = new WeakSet();
  const found = new Map();
  const stack = [root];
  while (stack.length > 0) {
    const v = stack.pop();
    if (v === null || typeof v !== "object") {
      continue;
    }
    if (seen.has(v)) {
      continue;
    }
    seen.add(v);
    if (v instanceof Map) {
      for (const x of v.values()) {
        stack.push(x);
      }
      continue;
    }
    if (v instanceof Set) {
      for (const x of v) {
        stack.push(x);
      }
      continue;
    }
    if (Array.isArray(v)) {
      for (const x of v) {
        stack.push(x);
      }
      continue;
    }
    if (
      v.kind === "pruned-scope" &&
      v.scope &&
      typeof v.scope === "object" &&
      typeof v.scope.id === "number"
    ) {
      found.set(v.scope.id, v.scope);
    }
    for (const key of Object.keys(v)) {
      if (key === "env") {
        continue;
      }
      stack.push(v[key]);
    }
  }
  return found;
}

function firstSourceLine(lines, lineNumber) {
  const raw = lines[lineNumber - 1] ?? "";
  return raw.trim().slice(0, 120);
}

/**
 * Compares observed entries against per-key allowed counts so duplicate entries
 * sharing a key fail lint instead of collapsing into a Set.
 */
export function diffCountAllowlist(entries, allowlist) {
  const byKey = new Map();
  for (const entry of entries) {
    let list = byKey.get(entry.key);
    if (!list) {
      list = [];
      byKey.set(entry.key, list);
    }
    list.push(entry);
  }
  const unexpected = [];
  let matchedCount = 0;
  for (const [key, list] of byKey) {
    const allowed = allowlist.get(key) ?? 0;
    matchedCount += Math.min(list.length, allowed);
    if (list.length > allowed) {
      unexpected.push(...list.slice(allowed));
    }
  }
  const stale = [];
  for (const [key, allowed] of allowlist) {
    const actual = byKey.get(key)?.length ?? 0;
    if (actual < allowed) {
      stale.push({ key, allowed, actual });
    }
  }
  return { unexpected, stale, matchedCount };
}

/**
 * Compiles `src` with the same React Compiler plugin as Vite (`vite.config.ts`)
 * and collects compile skips and harmful pruned reactive scopes.
 */
export function analyzeFile(file, src) {
  const normFile = file.replaceAll("\\", "/");
  const lines = src.split(/\r?\n/u);
  const skipped = [];
  const prunedScopes = [];
  const unexplainedPruned = [];
  let compiled = 0;
  let hasModuleOptOut = false;

  const moduleOptOutPlugin = () => ({
    visitor: {
      Program(path) {
        for (const directive of path.node.directives ?? []) {
          const val = directive.value?.value;
          if (val === "use no memo" || val === "use no forget") {
            hasModuleOptOut = true;
            const line = directive.loc?.start.line ?? 1;
            const firstLine = firstSourceLine(lines, line);
            const reason = `Module-level "${val}" directive`;
            skipped.push({
              file: normFile,
              line,
              reason,
              firstLine,
              key: `${normFile}::${reason}::${firstLine}`,
            });
          }
        }
      },
    },
  });

  let cur = null;
  const logger = {
    logEvent(_filename, e) {
      if (e.kind === "CompileSuccess") {
        if (hasModuleOptOut) {
          cur = null;
          return;
        }
        compiled++;
        const fnName = e.fnName ?? "<anonymous>";
        const fnLine = e.fnLoc?.start.line ?? 0;
        const surviving = cur
          ? [...cur.pruned.entries()].filter(([id]) => cur.last.has(id))
          : [];
        if (e.prunedMemoBlocks > 0 && surviving.length === 0) {
          unexplainedPruned.push(
            `${normFile}:${fnLine} ${fnName} (prunedMemoBlocks=${e.prunedMemoBlocks})`,
          );
        }
        for (const [, info] of surviving) {
          if (!HARMFUL_PRUNE_PASSES.has(info.pass)) {
            continue;
          }
          const loc =
            typeof info.loc === "object" && info.loc?.start && info.loc?.end
              ? info.loc
              : null;
          const startLine = loc?.start?.line ?? fnLine;
          const endLine = loc?.end?.line ?? startLine;
          const firstLine = firstSourceLine(lines, startLine);
          prunedScopes.push({
            file: normFile,
            fnName,
            fnLine,
            pass: info.pass,
            startLine,
            endLine,
            firstLine,
            key: `${normFile}::${fnName}::${info.pass}::${firstLine}`,
          });
        }
        cur = null;
      } else if (
        e.kind === "CompileError" ||
        e.kind === "PipelineError" ||
        e.kind === "CompileSkip"
      ) {
        const rawReason =
          e.kind === "CompileError"
            ? e.detail.reason
            : e.kind === "CompileSkip"
              ? e.reason
              : String(e.data);
        const reason =
          e.kind === "CompileSkip" &&
          (!rawReason || rawReason.includes("[object Object]"))
            ? "CompileSkip (directive opt-out)"
            : String(rawReason);
        const line = e.fnLoc?.start.line ?? e.loc?.start.line ?? 0;
        const firstLine = firstSourceLine(lines, line);
        skipped.push({
          file: normFile,
          line,
          reason,
          firstLine,
          key: `${normFile}::${reason}::${firstLine}`,
        });
        cur = null;
      }
    },
    debugLogIRs(v) {
      if (v.name === "EnvironmentConfig") {
        cur = { pruned: new Map(), last: new Set() };
        return;
      }
      if (!cur || (v.kind !== "hir" && v.kind !== "reactive")) {
        return;
      }
      const found = findPrunedScopesInIR(v.value?.body);
      for (const [id, scope] of found) {
        if (!cur.pruned.has(id)) {
          cur.pruned.set(id, { pass: v.name ?? "unknown", loc: scope.loc });
        }
      }
      cur.last = new Set(found.keys());
    },
  };

  transformSync(src, {
    filename: normFile,
    babelrc: false,
    configFile: false,
    ast: false,
    code: false,
    parserOpts: {
      plugins: normFile.endsWith(".tsx")
        ? ["typescript", "jsx"]
        : ["typescript"],
    },
    plugins: [moduleOptOutPlugin, [reactCompiler, { logger, panicThreshold: "none" }]],
  });

  return {
    file: normFile,
    compiled,
    skipped,
    prunedScopes,
    unexplainedPruned,
  };
}
