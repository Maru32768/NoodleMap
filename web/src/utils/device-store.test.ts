import { openDeviceStore } from "@/utils/device-store.ts";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("goes on without device storage when opening it never settles", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("indexedDB", { open: () => ({}) });

  const opened = openDeviceStore();
  vi.advanceTimersByTime(3_000);

  expect(await opened).toBeUndefined();
});
