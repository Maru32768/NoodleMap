export interface FiberLike {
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

export interface RenderReport {
  commits: number;
  counts: Record<string, number>;
  byKey: Record<string, Record<string, number>>;
  error: string | null;
}

export interface FiberProbeCore {
  recordCommit: (rootFiber: FiberLike, state: RenderReport) => void;
  collectMounted: (container: HTMLElement) => Record<string, number>;
}

/**
 * Self-contained Fiber inspection helpers (zero outer closures) so Vitest can
 * call `initFiberProbeCore()` directly and Playwright can pass it straight to
 * `page.evaluate(initFiberProbeCore)` without duplicating traversal logic.
 */
export function initFiberProbeCore(): FiberProbeCore {
  // FunctionComponent (0), ClassComponent (1), ForwardRef (11), MemoComponent (14), SimpleMemoComponent (15).
  const isComponentTag = (tag: number): boolean =>
    tag === 0 || tag === 1 || tag === 11 || tag === 14 || tag === 15;

  const fiberNameOf = (fiber: FiberLike): string | null => {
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
  };

  const recordCommit = (rootFiber: FiberLike, state: RenderReport): void => {
    const visit = (fiber: FiberLike) => {
      const alt = fiber.alternate;
      // PerformedWork = 1.
      if (isComponentTag(fiber.tag) && (fiber.flags & 1) !== 0) {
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
          visit(c);
        }
      }
    };

    state.commits++;
    try {
      visit(rootFiber);
    } catch (e) {
      state.error = String(e);
    }
  };

  const collectMounted = (container: HTMLElement): Record<string, number> => {
    const host = container as HTMLElement & Record<string, unknown>;
    const key = Object.keys(host).find((k) =>
      k.startsWith("__reactContainer$"),
    );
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
      if (isComponentTag(fiber.tag)) {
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
  };

  const core: FiberProbeCore = { recordCommit, collectMounted };
  if (typeof window !== "undefined") {
    (
      window as Window & { __fiberProbeCore?: FiberProbeCore }
    ).__fiberProbeCore = core;
  }
  return core;
}
