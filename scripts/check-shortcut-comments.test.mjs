import assert from "node:assert/strict";
import { test } from "node:test";
import { checkShortcutSyntax, findDroppedShortcuts } from "./check-shortcut-comments.mjs";

test("checkShortcutSyntax accepts valid shortcut comments and rejects legacy or empty markers", () => {
  const files = new Map([
    ["web/src/ok.ts", "// shortcut: linear scan until 10x shops\n/** shortcut: IPv4 only */"],
    ["web/src/legacy.ts", "// ponytail: old prefix"],
    ["web/src/empty.ts", "  // shortcut:   "],
    ["server/src/Query.sq", "-- shortcut: full table scan for small log"],
    ["scripts/check-shortcut-comments.mjs", "// ponytail: ignored self file"],
  ]);
  assert.deepEqual(
    checkShortcutSyntax([...files.keys()], (f) => files.get(f) ?? null),
    [
      "web/src/legacy.ts:1: use `shortcut:` instead of legacy `ponytail:`",
      "web/src/empty.ts:1: `shortcut:` comment must explain the ceiling and upgrade trigger",
    ],
  );
});

test("findDroppedShortcuts tracks moved bodies as a multiset and honors Shortcut-Resolved", () => {
  const movedDiff = [
    "diff --git a/old.kt b/old.kt",
    "--- a/old.kt",
    "+++ b/old.kt",
    "@@ -1 +1 @@",
    "-    // shortcut: linear scan, index later.",
    "diff --git a/new.kt b/new.kt",
    "--- a/new.kt",
    "+++ b/new.kt",
    "@@ -1 +1 @@",
    "+// shortcut: linear scan, index later.",
  ].join("\n");
  assert.deepEqual(findDroppedShortcuts(movedDiff), []);

  const swappedDiff = [
    "diff --git a/a.kt b/a.kt",
    "--- a/a.kt",
    "+++ b/a.kt",
    "@@ -1 +1 @@",
    "-// shortcut: first ceiling",
    "+// shortcut: unrelated note",
  ].join("\n");
  assert.deepEqual(findDroppedShortcuts(swappedDiff), [
    { file: "a.kt", body: "shortcut: first ceiling" },
  ]);

  const duplicateDropped = [
    "diff --git a/a.kt b/a.kt",
    "--- a/a.kt",
    "+++ b/a.kt",
    "@@ -1,2 +1 @@",
    "-// shortcut: same body",
    "-// shortcut: same body",
    "+// shortcut: same body",
  ].join("\n");
  assert.deepEqual(findDroppedShortcuts(duplicateDropped), [
    { file: "a.kt", body: "shortcut: same body" },
  ]);

  assert.deepEqual(
    findDroppedShortcuts(swappedDiff, "refactor: clean up\n\nShortcut-Resolved: first ceiling\n"),
    [],
  );
});

test("findDroppedShortcuts treats unindented SQL deletions and ++ lines inside hunks as code, not file headers", () => {
  const sqlDiff = [
    "diff --git a/server/src/Query.sq b/server/src/Query.sq",
    "--- a/server/src/Query.sq",
    "+++ b/server/src/Query.sq",
    "@@ -1 +0,0 @@",
    "--- shortcut: bounded scan",
    "diff --git a/web/src/Counter.ts b/web/src/Counter.ts",
    "--- a/web/src/Counter.ts",
    "+++ b/web/src/Counter.ts",
    "@@ -1 +1 @@",
    "++ counter;",
    "-// shortcut: temporary counter",
  ].join("\n");
  assert.deepEqual(findDroppedShortcuts(sqlDiff), [
    { file: "server/src/Query.sq", body: "shortcut: bounded scan" },
    { file: "web/src/Counter.ts", body: "shortcut: temporary counter" },
  ]);
});
