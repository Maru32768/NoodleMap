import { describe, expect, it } from "vitest";
import {
  analyzeFile,
  diffCountAllowlist,
} from "../../scripts/react-compiler-check.mjs";

describe("react-compiler-check", () => {
  it("compiles a clean React component with zero skips and zero pruned scopes", () => {
    const analysis = analyzeFile(
      "src/example.tsx",
      `export function Clean({ x }: { x: number }) { return <div>{x + 1}</div>; }`,
    );
    expect(analysis.compiled).toBe(1);
    expect(analysis.skipped).toEqual([]);
    expect(analysis.prunedScopes).toEqual([]);
    expect(analysis.unexplainedPruned).toEqual([]);
  });

  it("detects a skipped component accessing ref.current during render", () => {
    const analysis = analyzeFile(
      "src/ref-read.tsx",
      `import { useRef } from "react";
export function BadRef({ x }: { x: number }) {
  const ref = useRef(0);
  ref.current = x;
  return <div>{ref.current}</div>;
}`,
    );
    expect(analysis.skipped.length).toBeGreaterThan(0);
  });

  it("matches allowlist counts strictly per key", () => {
    const entries = [{ key: "a" }, { key: "a" }, { key: "b" }];
    const diff = diffCountAllowlist(
      entries,
      new Map([
        ["a", 1],
        ["c", 1],
      ]),
    );
    expect(diff.matchedCount).toBe(1);
    expect(diff.unexpected).toEqual([{ key: "a" }, { key: "b" }]);
    expect(diff.stale).toEqual([{ key: "c", allowed: 1, actual: 0 }]);
  });
});
