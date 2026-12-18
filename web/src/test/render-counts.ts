import { expect } from "vitest";
import {
  type DevToolsHookLike,
  initFiberProbeCore,
  type RenderReport,
} from "./fiber-probe-core.ts";

export type { DevToolsHookLike, RenderReport };

interface RenderProbeState extends RenderReport {
  mountedVerified: Record<string, boolean>;
}

declare global {
  interface Window {
    __REACT_DEVTOOLS_GLOBAL_HOOK__?: DevToolsHookLike;
    __renderProbe?: RenderProbeState;
  }
}

const fiberCore = initFiberProbeCore();
let activeProbe: RenderProbeState | null = null;
let hookInstalled = false;

/**
 * Installs a minimal `__REACT_DEVTOOLS_GLOBAL_HOOK__` stub before `react-dom`
 * loads so React reports committed fiber roots to the render probe in Vitest.
 */
export function ensureReactDevToolsHook(): void {
  if (hookInstalled) {
    return;
  }
  hookInstalled = true;
  let nextId = 1;
  const hook: DevToolsHookLike = window.__REACT_DEVTOOLS_GLOBAL_HOOK__ ?? {
    supportsFiber: true,
    inject: () => nextId++,
    onCommitFiberRoot: () => {},
    onCommitFiberUnmount: () => {},
  };
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = hook;

  const prev = hook.onCommitFiberRoot;
  hook.onCommitFiberRoot = function (id, root, ...rest) {
    const state = activeProbe;
    if (state) {
      fiberCore.recordCommit(root.current, state);
    }
    return prev?.call(this, id, root, ...rest);
  };
}

// Install immediately on module load so react-dom picks up the hook when
// setup.ts imports this module before @testing-library/react.
if (typeof window !== "undefined") {
  ensureReactDevToolsHook();
}

/** Starts a fresh render-counting session for the current test. */
export function installRenderProbe(): void {
  ensureReactDevToolsHook();
  activeProbe = {
    commits: 0,
    counts: {},
    byKey: {},
    error: null,
    mountedVerified: {},
  };
  window.__renderProbe = activeProbe;
}

/** Clears active probe state (called automatically in `afterEach`). */
export function uninstallRenderProbe(): void {
  activeProbe = null;
  delete window.__renderProbe;
}

/** Returns the count of mounted component fibers by name under `container`. */
export function mountedComponents(
  container: HTMLElement,
): Record<string, number> {
  return fiberCore.collectMounted(container);
}

/** Guards against silent 0-render passes caused by renaming a component. */
export function assertMounted(container: HTMLElement, names: string[]): void {
  const present = mountedComponents(container);
  for (const name of names) {
    expect(
      present[name] ?? 0,
      `expected ${name} to be mounted before measuring renders`,
    ).toBeGreaterThan(0);
  }
  if (activeProbe) {
    for (const name of names) {
      activeProbe.mountedVerified[name] = true;
    }
  }
}

export function resetRenderCounts(): void {
  if (!activeProbe) {
    throw new Error("render probe not installed");
  }
  activeProbe.commits = 0;
  activeProbe.counts = {};
  activeProbe.byKey = {};
  activeProbe.error = null;
}

export function readRenderCounts(): RenderReport {
  if (!activeProbe) {
    throw new Error("render probe not installed");
  }
  return {
    commits: activeProbe.commits,
    counts: { ...activeProbe.counts },
    byKey: structuredClone(activeProbe.byKey),
    error: activeProbe.error,
  };
}

/** Measures committed React renders performed while `action` runs. */
export async function measureRenders(
  action: () => Promise<void> | void,
): Promise<RenderReport> {
  resetRenderCounts();
  await action();
  const report = readRenderCounts();
  expect(report.error, "render probe error").toBeNull();
  return report;
}

export function expectZeroRenders(
  report: RenderReport,
  names: string[],
  context: string,
): void {
  const verified = activeProbe?.mountedVerified ?? {};
  const unverified = names.filter((n) => !verified[n]);
  expect(
    unverified,
    `${context}: assertMounted() must verify each watched component before expecting 0 renders`,
  ).toEqual([]);
  const nonZero = names
    .filter((n) => (report.counts[n] ?? 0) > 0)
    .map((n) => `${n}=${report.counts[n]}`);
  expect(
    nonZero,
    `${context}: expected 0 renders for ${names.join(", ")}`,
  ).toEqual([]);
}
