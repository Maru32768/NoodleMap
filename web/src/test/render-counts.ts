import { expect } from "vitest";

export interface RenderReport {
  commits: number;
  counts: Record<string, number>;
  byKey: Record<string, Record<string, number>>;
  error: string | null;
}

interface FiberLike {
  tag: number;
  flags: number;
  key: string | null;
  type: unknown;
  stateNode?: unknown;
  child: FiberLike | null;
  sibling: FiberLike | null;
  alternate: FiberLike | null;
}

export interface DevToolsHookLike {
  supportsFiber?: boolean;
  inject?: (internals: unknown) => number;
  onCommitFiberRoot?: (
    id: unknown,
    root: { current: FiberLike },
    ...rest: unknown[]
  ) => unknown;
  onCommitFiberUnmount?: (id: unknown, fiber: FiberLike) => unknown;
}

interface RenderProbeState {
  commits: number;
  counts: Record<string, number>;
  byKey: Record<string, Record<string, number>>;
  error: string | null;
  mountedVerified: Record<string, boolean>;
}

declare global {
  interface Window {
    __REACT_DEVTOOLS_GLOBAL_HOOK__?: DevToolsHookLike;
    __renderProbe?: RenderProbeState;
  }
}

function fiberNameOf(fiber: FiberLike): string | null {
  const t = fiber.type as
    | {
        displayName?: string;
        name?: string;
        type?: { displayName?: string; name?: string };
        render?: { displayName?: string; name?: string };
      }
    | ((...args: unknown[]) => unknown)
    | null
    | undefined;
  if (typeof t === "function") {
    return (
      (t as { displayName?: string; name?: string }).displayName ||
      t.name ||
      null
    );
  }
  if (t && typeof t === "object") {
    const inner = t.type || t.render;
    return t.displayName || inner?.displayName || inner?.name || null;
  }
  return null;
}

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
  const visit = (fiber: FiberLike, state: RenderProbeState) => {
    const alt = fiber.alternate;
    const tag = fiber.tag;
    // FunctionComponent (0), ClassComponent (1), ForwardRef (11), MemoComponent (14), SimpleMemoComponent (15); PerformedWork = 1.
    if (
      (tag === 0 || tag === 1 || tag === 11 || tag === 14 || tag === 15) &&
      (fiber.flags & 1) !== 0
    ) {
      const name = fiberNameOf(fiber) ?? "?";
      state.counts[name] = (state.counts[name] ?? 0) + 1;
      if (fiber.key !== null) {
        let map = state.byKey[name];
        if (!map) {
          map = {};
          state.byKey[name] = map;
        }
        map[fiber.key] = (map[fiber.key] ?? 0) + 1;
      }
    }
    if (alt === null || fiber.child !== alt.child) {
      for (let c = fiber.child; c; c = c.sibling) {
        visit(c, state);
      }
    }
  };

  hook.onCommitFiberRoot = function (id, root, ...rest) {
    const state = activeProbe;
    if (state) {
      state.commits++;
      try {
        visit(root.current, state);
      } catch (e) {
        state.error = String(e);
      }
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
  const host = container as HTMLElement & Record<string, unknown>;
  const key = Object.keys(host).find((k) => k.startsWith("__reactContainer$"));
  if (!key) {
    throw new Error("React container fiber key not found on container");
  }
  const rawRoot = host[key] as FiberLike;
  // __reactContainer$ points at the initial HostRoot fiber; FiberRoot.current tracks the latest committed tree.
  const rootFiber =
    (rawRoot.stateNode as { current?: FiberLike } | null | undefined)
      ?.current ?? rawRoot;
  const present: Record<string, number> = {};
  const stack: FiberLike[] = [rootFiber];
  while (stack.length > 0) {
    const fiber = stack.pop()!;
    const tag = fiber.tag;
    if (tag === 0 || tag === 1 || tag === 11 || tag === 14 || tag === 15) {
      const name = fiberNameOf(fiber);
      if (name) {
        present[name] = (present[name] ?? 0) + 1;
      }
    }
    for (let c = fiber.child; c; c = c.sibling) {
      stack.push(c);
    }
  }
  return present;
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
