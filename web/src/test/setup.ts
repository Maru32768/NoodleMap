import {
  ensureReactDevToolsHook,
  uninstallRenderProbe,
} from "@/test/render-counts.ts";

// Must run before @testing-library/react loads react-dom, which captures the
// DevTools hook at module initialization time.
ensureReactDevToolsHook();

import { server } from "@/test/server.ts";
import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterAll, afterEach } from "vitest";

// findBy*/waitFor give up after 1 s by default. Reaching a ready state in the
// modal tests (dialog opens a frame after mount, renders, fetches through MSW,
// renders the data) takes 1.3–1.8 s with the test file running alone, and
// 3–5 s for the first test in a file while the full suite saturates the CPU.
// Waiting longer costs nothing when the state arrives; half of testTimeout
// (see vitest.config.ts) still lets a stuck wait fail with its own DOM dump.
// SWR's automatic error retry is off in test/render.tsx so that it cannot
// satisfy such a long wait.
configure({ asyncUtilTimeout: 10_000 });

// Browsers resolve relative request URLs against the document; Node's Request
// rejects them, and the app's apiClient calls relative `/api/...` paths.
const NodeRequest = globalThis.Request;
globalThis.Request = class extends NodeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(
      typeof input === "string" ? new URL(input, location.href) : input,
      init,
    );
  }
};

// jsdom has no matchMedia; next-themes (inside the Chakra Provider) needs it.
window.matchMedia = (query: string) =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }) satisfies MediaQueryList;

// jsdom has no ResizeObserver; Chakra Tooltip (via @floating-ui/dom) needs it.
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

// jsdom has no pointer capture; a swiped toast captures its pointer.
Element.prototype.setPointerCapture ??= () => {};

// apiClient captures fetch/Request when its module is imported, which happens
// before beforeAll hooks run, so interception has to start at setup time.
server.listen({ onUnhandledFrame: "error" });

afterEach(() => {
  cleanup();
  uninstallRenderProbe();
  server.resetHandlers();
  localStorage.clear();
});

afterAll(() => {
  server.close();
});
