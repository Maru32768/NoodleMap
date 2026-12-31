import { openDeviceStore, transactionDone } from "@/utils/device-store.ts";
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

it("rejects a failed transaction with the request's error", async () => {
  const { IDBFactory } = await import("fake-indexeddb");
  const factory = new IDBFactory();
  const db = await new Promise<IDBDatabase>((resolve) => {
    const request = factory.open("transaction-error", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("s");
    request.onsuccess = () => resolve(request.result);
  });
  const transaction = db.transaction("s", "readwrite");
  transaction.objectStore("s").add(1, "key");
  transaction.objectStore("s").add(2, "key");

  await expect(transactionDone(transaction)).rejects.toMatchObject({
    name: "ConstraintError",
  });
});

it("keeps nothing that a failing transaction wrote", async () => {
  const { IDBFactory } = await import("fake-indexeddb");
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.resetModules();
  const { inTransaction, readKv } = await import("@/utils/device-store.ts");

  await expect(
    inTransaction("kv", "readwrite", (transaction) => {
      transaction.objectStore("kv").put("written", "partial");
      throw new Error("work failed");
    }),
  ).rejects.toThrow("work failed");

  expect(await readKv("partial")).toBeUndefined();
});
