import {
  batchRanges,
  type ByteRange,
  OFFLINE_REGIONS,
  planRegion,
  readSavedRegion,
  tileIdsIn,
} from "@/features/map/offline-region.ts";
import {
  deleteSavedRegion,
  regionDownloadState,
  saveRegion,
} from "@/features/map/region-download.ts";
import { readStoredRange } from "@/features/map/tile-cache.ts";
import { server } from "@/test/server.ts";
import "fake-indexeddb/auto";
import { http, HttpResponse } from "msw";
import { type Source, zxyToTileId } from "pmtiles";
import { beforeEach, describe, expect, it } from "vitest";

const WORLD = [-180, -85, 180, 85] as const;

describe("tileIdsIn", () => {
  it("lists the tiles over the bounds at each zoom in archive order", () => {
    expect(tileIdsIn(WORLD, 0, 1)).toEqual([0, 1, 2, 3, 4]);
    // Tokyo Station.
    expect(tileIdsIn([139.767, 35.681, 139.767, 35.681], 15, 15)).toEqual([
      zxyToTileId(15, 29105, 12903),
    ]);
    const tokyo = OFFLINE_REGIONS[0].bounds;
    const ids = tileIdsIn(tokyo, 10, 12);
    expect(ids).toEqual([...new Set(ids)].sort((a, b) => a - b));
  });
});

describe("batchRanges", () => {
  it("reads across small gaps but not past the request size", () => {
    expect(
      batchRanges(
        [
          { offset: 0, length: 10 },
          { offset: 15, length: 10 },
          { offset: 40, length: 10 },
          { offset: 50, length: 31 },
        ],
        5,
        40,
      ),
    ).toEqual([
      {
        offset: 0,
        length: 25,
        parts: [
          { offset: 0, length: 10 },
          { offset: 15, length: 10 },
        ],
      },
      {
        offset: 40,
        length: 10,
        parts: [{ offset: 40, length: 10 }],
      },
      {
        offset: 50,
        length: 31,
        parts: [{ offset: 50, length: 31 }],
      },
    ]);
  });

  it("covers every range inside one request of bounded size", () => {
    let seed = 1;
    const random = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    for (let run = 0; run < 200; run++) {
      const ranges: ByteRange[] = [];
      let offset = 0;
      for (let i = random(30); i >= 0; i--) {
        offset += random(3) === 0 ? 0 : random(80);
        ranges.push({ offset, length: 1 + random(60) });
      }
      ranges.sort((a, b) => a.offset - b.offset);
      const batches = batchRanges(ranges, 20, 100);
      expect(batches.flatMap((b) => b.parts)).toEqual(ranges);
      for (const batch of batches) {
        for (const part of batch.parts) {
          expect(part.offset).toBeGreaterThanOrEqual(batch.offset);
          expect(part.offset + part.length).toBeLessThanOrEqual(
            batch.offset + batch.length,
          );
        }
        if (batch.parts.length > 1) {
          expect(batch.length).toBeLessThanOrEqual(100);
        }
      }
    }
  });
});

const TILE_LENGTH = 10;
const MAX_ZOOM = 2;
const TILE_COUNT = 21;

function varints(values: number[]) {
  const bytes: number[] = [];
  for (let value of values) {
    while (value >= 0x80) {
      bytes.push((value & 0x7f) | 0x80);
      value = Math.floor(value / 0x80);
    }
    bytes.push(value);
  }
  return bytes;
}

interface Entry {
  tileId: number;
  offset: number;
  length: number;
  runLength: number;
}

function directory(entries: Entry[]) {
  let last = 0;
  return new Uint8Array([
    ...varints([entries.length]),
    ...varints(
      entries.map((e) => {
        const delta = e.tileId - last;
        last = e.tileId;
        return delta;
      }),
    ),
    ...varints(entries.map((e) => e.runLength)),
    ...varints(entries.map((e) => e.length)),
    ...varints(entries.map((e) => e.offset + 1)),
  ]);
}

/**
 * An uncompressed archive of z0-2 whose tile n holds ten bytes of value n:
 * the root holds tile 0 and points to a leaf with every other tile.
 */
function testArchive() {
  const leaf = directory(
    Array.from({ length: TILE_COUNT - 1 }, (_, i) => ({
      tileId: i + 1,
      offset: (i + 1) * TILE_LENGTH,
      length: TILE_LENGTH,
      runLength: 1,
    })),
  );
  const root = directory([
    { tileId: 0, offset: 0, length: TILE_LENGTH, runLength: 1 },
    { tileId: 1, offset: 0, length: leaf.length, runLength: 0 },
  ]);
  const rootOffset = 127;
  const leafOffset = rootOffset + root.length;
  const tileOffset = leafOffset + leaf.length;
  const bytes = new Uint8Array(tileOffset + TILE_COUNT * TILE_LENGTH);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("PMTiles"));
  view.setUint8(7, 3);
  const u64 = (at: number, value: number) => view.setUint32(at, value, true);
  u64(8, rootOffset);
  u64(16, root.length);
  u64(40, leafOffset);
  u64(48, leaf.length);
  u64(56, tileOffset);
  u64(64, TILE_COUNT * TILE_LENGTH);
  view.setUint8(97, 1);
  view.setUint8(98, 1);
  view.setUint8(99, 1);
  view.setUint8(100, 0);
  view.setUint8(101, MAX_ZOOM);
  bytes.set(root, rootOffset);
  bytes.set(leaf, leafOffset);
  for (let id = 0; id < TILE_COUNT; id++) {
    bytes.fill(
      id,
      tileOffset + id * TILE_LENGTH,
      tileOffset + (id + 1) * TILE_LENGTH,
    );
  }
  return { bytes, leafOffset, leafLength: leaf.length, tileOffset };
}

describe("planRegion", () => {
  it("finds the region's tiles through the leaf directory", async () => {
    const archive = testArchive();
    const source: Source = {
      getKey: () => "test",
      getBytes: async (offset, length) => ({
        data: archive.bytes.slice(offset, offset + length).buffer,
      }),
    };
    // The northeast quarter: tile (1,0) at z1, (2-3,0-1) at z2.
    const bounds = [10, 10, 170, 80] as const;

    const plan = await planRegion(source, bounds, new AbortController().signal);

    const ids = [0, zxyToTileId(1, 1, 0)];
    for (const x of [2, 3]) {
      for (const y of [0, 1]) {
        ids.push(zxyToTileId(2, x, y));
      }
    }
    expect(plan.tiles).toEqual(
      ids
        .sort((a, b) => a - b)
        .map((id) => ({
          offset: archive.tileOffset + id * TILE_LENGTH,
          length: TILE_LENGTH,
        })),
    );
    expect(
      plan.directories.map(({ offset, length }) => ({ offset, length })),
    ).toEqual([
      { offset: 0, length: 16384 },
      { offset: archive.leafOffset, length: archive.leafLength },
    ]);
  });
});

describe("saveRegion", () => {
  const URL = "https://tiles.example/region.pmtiles";

  beforeEach(async () => {
    await deleteSavedRegion();
  });

  function serveArchive(bytes: Uint8Array) {
    const ranges: [number, number][] = [];
    server.use(
      http.get(URL, ({ request }) => {
        const [start, end] = request.headers
          .get("range")!
          .slice("bytes=".length)
          .split("-")
          .map(Number);
        const last = Math.min(end, bytes.length - 1);
        ranges.push([start, last]);
        return HttpResponse.arrayBuffer(bytes.slice(start, last + 1).buffer, {
          status: 206,
          headers: {
            "Content-Range": `bytes ${start}-${last}/${bytes.length}`,
          },
        });
      }),
    );
    return ranges;
  }

  it("stores the region's tiles where the map reads them, once", async () => {
    const archive = testArchive();
    const ranges = serveArchive(archive.bytes);
    const tokyo = OFFLINE_REGIONS[0];
    const tileIds = tileIdsIn(tokyo.bounds, 0, MAX_ZOOM);

    await saveRegion(URL, tokyo.id);

    expect(regionDownloadState()).toEqual({ status: "idle" });
    for (const id of tileIds) {
      const stored = await readStoredRange([
        URL,
        archive.tileOffset + id * TILE_LENGTH,
        TILE_LENGTH,
      ]);
      expect(new Uint8Array(stored!)).toEqual(
        new Uint8Array(TILE_LENGTH).fill(id),
      );
    }
    expect(await readStoredRange([URL, 0, 16384])).toBeDefined();
    expect(await readSavedRegion()).toEqual({
      id: tokyo.id,
      archive: URL,
      complete: true,
      bytes: 16384 + archive.leafLength + tileIds.length * TILE_LENGTH,
    });

    const tileRequests = () =>
      ranges.filter(([start]) => start >= archive.tileOffset).length;
    const before = tileRequests();
    await saveRegion(URL, tokyo.id);
    expect(tileRequests()).toBe(before);
  });

  it("keeps the saved region when another cannot reach the archive", async () => {
    const archive = testArchive();
    serveArchive(archive.bytes);
    const [tokyo, capital] = OFFLINE_REGIONS;
    await saveRegion(URL, tokyo.id);
    const saved = await readSavedRegion();
    server.use(http.get(URL, () => HttpResponse.error()));

    await saveRegion(URL, capital.id);

    expect(regionDownloadState()).toEqual({
      status: "failed",
      regionId: capital.id,
      reason: "network",
    });
    expect(await readSavedRegion()).toEqual(saved);
    expect(await readStoredRange([URL, 0, 16384])).toBeDefined();
  });
});
