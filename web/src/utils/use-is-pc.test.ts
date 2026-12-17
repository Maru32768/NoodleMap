import { useIsPc } from "@/utils/use-is-pc.ts";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("useIsPc", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reads the media query synchronously on first render and reacts to changes", () => {
    let matches = true;
    const listeners = new Set<() => void>();
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) =>
        ({
          get matches() {
            return matches;
          },
          media: query,
          addEventListener: (_event: string, listener: () => void) => {
            listeners.add(listener);
          },
          removeEventListener: (_event: string, listener: () => void) => {
            listeners.delete(listener);
          },
        }) as unknown as MediaQueryList,
    );

    const { result } = renderHook(() => useIsPc());
    expect(result.current).toBe(true);

    act(() => {
      matches = false;
      for (const listener of listeners) {
        listener();
      }
    });
    expect(result.current).toBe(false);
  });
});
