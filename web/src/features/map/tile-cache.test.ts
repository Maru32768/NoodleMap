import {
  clearViewedTiles,
  DeviceCachedSource,
  type RangeKey,
  readStoredRange,
  rememberViewedRange,
  tidyTileCache,
  trimViewedTiles,
  viewedTilesBytes,
} from "@/features/map/tile-cache.ts";
import { server } from "@/test/server.ts";
import { openDeviceStore, transactionDone } from "@/utils/device-store.ts";
import "fake-indexeddb/auto";
import { http, HttpResponse } from "msw";
import { beforeEach, expect, it, vi } from "vitest";

const ARCHIVE = "https://tiles.example/b.pmtiles";

function filled(length: number, value: number) {
  return new Uint8Array(length).fill(value).buffer;
}

async function writeStores(
  writes: Partial<
    Record<"viewedTiles" | "viewedUse" | "regionTiles", [RangeKey, unknown][]>
  >,
) {
  const db = (await openDeviceStore())!;
  const stores = Object.keys(writes) as (keyof typeof writes)[];
  const transaction = db.transaction(stores, "readwrite");
  for (const store of stores) {
    for (const [key, value] of writes[store]!) {
      transaction.objectStore(store).put(value, key);
    }
  }
  await transactionDone(transaction);
}

beforeEach(async () => {
  await clearViewedTiles();
  const db = (await openDeviceStore())!;
  const transaction = db.transaction("regionTiles", "readwrite");
  transaction.objectStore("regionTiles").clear();
  await transactionDone(transaction);
});

it("fetches a range once and then serves it from this device", async () => {
  const ranges: string[] = [];
  server.use(
    http.get(ARCHIVE, ({ request }) => {
      const range = request.headers.get("range")!;
      ranges.push(range);
      const [start, end] = range.slice("bytes=".length).split("-").map(Number);
      return HttpResponse.arrayBuffer(filled(end - start + 1, 9), {
        status: 206,
        headers: { "Content-Range": `bytes ${start}-${end}/1000` },
      });
    }),
  );
  const source = new DeviceCachedSource(ARCHIVE);

  const first = await source.getBytes(100, 10);
  await vi.waitFor(async () =>
    expect(await readStoredRange([ARCHIVE, 100, 10])).toBeDefined(),
  );
  const second = await source.getBytes(100, 10);

  expect(ranges).toEqual(["bytes=100-109"]);
  expect(new Uint8Array(second.data)).toEqual(new Uint8Array(first.data));
});

it("prefers the saved region's copy of a range", async () => {
  const key: RangeKey = [ARCHIVE, 0, 4];
  await writeStores({
    viewedTiles: [[key, filled(4, 1)]],
    viewedUse: [[key, { usedAt: 1 }]],
    regionTiles: [[key, filled(4, 2)]],
  });

  expect(new Uint8Array((await readStoredRange(key))!)).toEqual(
    new Uint8Array(filled(4, 2)),
  );
});

it("drops the least recently read ranges once the limit is passed", async () => {
  const read: RangeKey = [ARCHIVE, 0, 100];
  const unread: RangeKey = [ARCHIVE, 100, 100];
  const newest: RangeKey = [ARCHIVE, 200, 100];
  await writeStores({
    viewedTiles: [
      [read, filled(100, 1)],
      [unread, filled(100, 1)],
    ],
    viewedUse: [
      [read, { usedAt: 1 }],
      [unread, { usedAt: 2 }],
    ],
  });
  await rememberViewedRange(newest, filled(100, 1));
  await readStoredRange(read);
  await vi.waitFor(async () => {
    const db = (await openDeviceStore())!;
    const use = await new Promise<{ usedAt: number } | undefined>((resolve) => {
      const request = db
        .transaction("viewedUse")
        .objectStore("viewedUse")
        .get(read);
      request.onsuccess = () => resolve(request.result);
    });
    expect(use?.usedAt).toBeGreaterThan(2);
  });

  await trimViewedTiles(250);

  expect(await viewedTilesBytes()).toBe(200);
  expect(await readStoredRange(unread)).toBeUndefined();
  expect(await readStoredRange(read)).toBeDefined();
  expect(await readStoredRange(newest)).toBeDefined();
});

it("counts only stored tiles when a recency record outlived its tile", async () => {
  const orphan: RangeKey = [ARCHIVE, 0, 100];
  const older: RangeKey = [ARCHIVE, 100, 100];
  const newer: RangeKey = [ARCHIVE, 200, 100];
  await writeStores({
    viewedTiles: [
      [older, filled(100, 1)],
      [newer, filled(100, 1)],
    ],
    viewedUse: [
      [orphan, { usedAt: 1 }],
      [older, { usedAt: 2 }],
      [newer, { usedAt: 3 }],
    ],
  });

  await trimViewedTiles(150);

  expect(await viewedTilesBytes()).toBe(100);
  expect(await readStoredRange(newer)).toBeDefined();
});

it("keeps only the current archive's ranges", async () => {
  const others = [
    "https://tiles.example/a.pmtiles",
    "https://tiles.example/b.pmtiles2",
    "https://tiles.example/c.pmtiles",
  ];
  const current: RangeKey = [ARCHIVE, 0, 4];
  const otherKeys = others.map((archive): RangeKey => [archive, 0, 4]);
  await writeStores({
    viewedTiles: [current, ...otherKeys].map((key) => [key, filled(4, 1)]),
    viewedUse: [current, ...otherKeys].map((key) => [key, { usedAt: 1 }]),
    regionTiles: otherKeys.map((key) => [key, filled(4, 1)]),
  });

  await tidyTileCache(ARCHIVE);

  expect(await readStoredRange(current)).toBeDefined();
  for (const key of otherKeys) {
    expect(await readStoredRange(key)).toBeUndefined();
  }
});
