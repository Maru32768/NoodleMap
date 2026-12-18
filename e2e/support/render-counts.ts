import { expect, type Page } from "@playwright/test";
import {
  type DevToolsHookLike,
  type FiberProbeCore,
  initFiberProbeCore,
  type RenderReport,
} from "../../web/src/test/fiber-probe-core.ts";

export type { RenderReport };

interface RenderProbeState extends RenderReport {
  lastCommitAt: number;
  mountedVerified: Record<string, boolean>;
  installed: boolean;
}

declare global {
  interface Window {
    __REACT_DEVTOOLS_GLOBAL_HOOK__?: DevToolsHookLike;
    __fiberProbeCore?: FiberProbeCore;
    __renderProbe?: RenderProbeState;
  }
}

async function ensureFiberProbeCore(page: Page): Promise<void> {
  const ready = await page.evaluate(() => Boolean(window.__fiberProbeCore));
  if (!ready) {
    await page.evaluate(initFiberProbeCore);
  }
}

/**
 * Hooks React's DevTools `onCommitFiberRoot` in the page to count committed
 * component renders by name and fiber key without touching app source.
 * Requires the Vite dev server (`E2E_WEB_DEV=1`), where `@react-refresh`
 * installs `__REACT_DEVTOOLS_GLOBAL_HOOK__` and component names are unminified.
 */
export async function installRenderProbe(page: Page): Promise<void> {
  await ensureFiberProbeCore(page);
  const result = await page.evaluate(() => {
    if (window.__renderProbe?.installed) {
      return "already";
    }
    const hook = window.__REACT_DEVTOOLS_GLOBAL_HOOK__;
    if (!hook) {
      return "no-hook";
    }
    const core = window.__fiberProbeCore;
    if (!core) {
      return "no-core";
    }
    const state: RenderProbeState = {
      commits: 0,
      counts: {},
      byKey: {},
      error: null,
      lastCommitAt: performance.now(),
      mountedVerified: {},
      installed: true,
    };
    window.__renderProbe = state;
    const prev = hook.onCommitFiberRoot;

    hook.onCommitFiberRoot = function (id, root, ...rest) {
      state.lastCommitAt = performance.now();
      core.recordCommit(root.current, state);
      return prev?.call(this, id, root, ...rest);
    };
    return "ok";
  });

  if (result === "no-hook") {
    throw new Error(
      "__REACT_DEVTOOLS_GLOBAL_HOOK__ is missing; run against the Vite dev server with E2E_WEB_DEV=1",
    );
  }
  if (result === "no-core") {
    throw new Error("__fiberProbeCore failed to initialize in the page");
  }
}

/** Returns the count of mounted component fibers by name under `#root`. */
export async function mountedComponents(
  page: Page,
): Promise<Record<string, number>> {
  await ensureFiberProbeCore(page);
  return page.evaluate(() => {
    const container = document.getElementById("root");
    if (!container) {
      throw new Error("#root element not found");
    }
    return window.__fiberProbeCore!.collectMounted(container);
  });
}

/** Guards against silent 0-render passes caused by renaming a component. */
export async function assertMounted(page: Page, names: string[]): Promise<void> {
  const present = await mountedComponents(page);
  for (const name of names) {
    expect(
      present[name] ?? 0,
      `expected ${name} to be mounted before measuring renders`,
    ).toBeGreaterThan(0);
  }
  await page.evaluate((verified) => {
    const p = window.__renderProbe;
    if (p) {
      for (const n of verified) {
        p.mountedVerified[n] = true;
      }
    }
  }, names);
}

/**
 * Waits until React commits have been idle for `quietMs` starting no earlier
 * than `minSinceMs` (in page `performance.now()` time).
 */
export async function waitForQuiet(
  page: Page,
  quietMs = 350,
  timeoutMs = 5_000,
  minSinceMs = 0,
): Promise<void> {
  await expect
    .poll(
      async () =>
        page.evaluate((since) => {
          const p = window.__renderProbe;
          if (!p) {
            throw new Error("render probe not installed");
          }
          return performance.now() - Math.max(p.lastCommitAt, since);
        }, minSinceMs),
      {
        message: `React commits did not settle for ${quietMs}ms within ${timeoutMs}ms`,
        timeout: timeoutMs,
        intervals: [50, 75, 100],
      },
    )
    .toBeGreaterThanOrEqual(quietMs);
}

export async function resetRenderCounts(page: Page): Promise<void> {
  await page.evaluate(() => {
    const p = window.__renderProbe;
    if (!p) {
      throw new Error("render probe not installed");
    }
    p.commits = 0;
    p.counts = {};
    p.byKey = {};
    p.error = null;
  });
}

export async function readRenderCounts(page: Page): Promise<RenderReport> {
  return page.evaluate(() => {
    const p = window.__renderProbe;
    if (!p) {
      throw new Error("render probe not installed");
    }
    return {
      commits: p.commits,
      counts: { ...p.counts },
      byKey: structuredClone(p.byKey),
      error: p.error,
    };
  });
}

/** Measures committed renders during `action`, waiting for commits to settle both before and after. */
export async function measureRenders(
  page: Page,
  action: () => Promise<void>,
  quietMs = 350,
): Promise<RenderReport> {
  await waitForQuiet(page, quietMs);
  await resetRenderCounts(page);
  await action();
  const afterActionAt = await page.evaluate(() => performance.now());
  await waitForQuiet(page, quietMs, 5_000, afterActionAt);
  const report = await readRenderCounts(page);
  expect(report.error, "render probe error").toBeNull();
  return report;
}

export async function expectZeroRenders(
  page: Page,
  report: RenderReport,
  names: string[],
  context: string,
): Promise<void> {
  const verified = await page.evaluate(
    () => window.__renderProbe?.mountedVerified ?? {},
  );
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
