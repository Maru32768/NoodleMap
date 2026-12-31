import { archiveKeyRange, type RangeKey } from "@/features/map/tile-cache.ts";
import { forEachConcurrently } from "@/utils/concurrency.ts";
import {
  inTransaction,
  openDeviceStore,
  readKv,
  requestResult,
  writeKv,
} from "@/utils/device-store.ts";
import {
  FetchSource,
  findTile,
  type Header,
  SharedPromiseCache,
  type Source,
  zxyToTileId,
} from "pmtiles";

export type OfflineRegionId = "tokyo23" | "capital" | "kanto";

export interface OfflineRegion {
  id: OfflineRegionId;
  label: string;
  /** West, south, east, north. */
  bounds: readonly [number, number, number, number];
  approxBytes: number;
}

// Sizes measured from the v2 basemap with go-pmtiles extract for these bounds.
export const OFFLINE_REGIONS: readonly OfflineRegion[] = [
  {
    id: "tokyo23",
    label: "東京23区",
    bounds: [139.56, 35.52, 139.92, 35.82],
    approxBytes: 23_000_000,
  },
  {
    id: "capital",
    label: "1都3県",
    bounds: [138.9, 34.85, 140.9, 36.3],
    approxBytes: 161_000_000,
  },
  {
    id: "kanto",
    label: "関東",
    bounds: [138.4, 34.8, 140.9, 37.2],
    approxBytes: 269_000_000,
  },
];

export interface ByteRange {
  offset: number;
  length: number;
}

export interface RangeBatch extends ByteRange {
  parts: ByteRange[];
}

const rangeId = ({ offset, length }: ByteRange) => `${offset}:${length}`;

const REQUEST_GAP_BYTES = 32 * 1024;
const REQUEST_MAX_BYTES = 4 * 1024 * 1024;
const PARALLEL_REQUESTS = 4;

function tileAt(lon: number, lat: number, z: number): [number, number] {
  const n = 2 ** z;
  const rad = (lat * Math.PI) / 180;
  const x = Math.floor(((lon + 180) / 360) * n);
  const y = Math.floor(
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n,
  );
  const clamp = (v: number) => Math.min(n - 1, Math.max(0, v));
  return [clamp(x), clamp(y)];
}

/** Every tile touching `bounds` from `minZoom` to `maxZoom`, in archive order. */
export function tileIdsIn(
  bounds: OfflineRegion["bounds"],
  minZoom: number,
  maxZoom: number,
): number[] {
  const [west, south, east, north] = bounds;
  const ids: number[] = [];
  for (let z = minZoom; z <= maxZoom; z++) {
    const [x0, y0] = tileAt(west, north, z);
    const [x1, y1] = tileAt(east, south, z);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        ids.push(zxyToTileId(z, x, y));
      }
    }
  }
  return ids.sort((a, b) => a - b);
}

/**
 * Joins ranges sorted by offset into requests: one request also reads a gap
 * of up to `maxGap` bytes while it stays within `maxLength`.
 */
export function batchRanges(
  ranges: readonly ByteRange[],
  maxGap = REQUEST_GAP_BYTES,
  maxLength = REQUEST_MAX_BYTES,
): RangeBatch[] {
  const batches: RangeBatch[] = [];
  let current: RangeBatch | undefined;
  for (const range of ranges) {
    const end = range.offset + range.length;
    if (
      current &&
      range.offset - (current.offset + current.length) <= maxGap &&
      end - current.offset <= maxLength
    ) {
      current.length = Math.max(current.length, end - current.offset);
      current.parts.push(range);
    } else {
      current = { offset: range.offset, length: range.length, parts: [range] };
      batches.push(current);
    }
  }
  return batches;
}

interface StoredRange extends ByteRange {
  data: ArrayBuffer;
}

interface RegionPlan {
  header: Header;
  directories: StoredRange[];
  tiles: ByteRange[];
}

/** The header, the directories that lead to the region's tiles, and where those tiles are. */
export async function planRegion(
  source: Source,
  bounds: OfflineRegion["bounds"],
  signal: AbortSignal,
): Promise<RegionPlan> {
  const directories: StoredRange[] = [];
  const recorder: Source = {
    getKey: () => source.getKey(),
    getBytes: async (offset, length, _signal, etag) => {
      const response = await source.getBytes(offset, length, signal, etag);
      directories.push({ offset, length, data: response.data });
      return response;
    },
  };
  // Each level loads its directories first and reads them again afterwards, so nothing may be evicted.
  const cache = new SharedPromiseCache(Number.POSITIVE_INFINITY);
  const header = await cache.getHeader(recorder);
  const tiles = new Map<number, number>();
  let pending = tileIdsIn(bounds, header.minZoom, header.maxZoom).map((id) => ({
    id,
    offset: header.rootDirectoryOffset,
    length: header.rootDirectoryLength,
  }));
  for (let depth = 0; pending.length > 0; depth++) {
    if (depth > 3) {
      throw new Error("Maximum directory depth exceeded");
    }
    const levelDirectories = [
      ...new Map(pending.map((p) => [rangeId(p), p] as const)).values(),
    ];
    await forEachConcurrently(
      levelDirectories,
      PARALLEL_REQUESTS,
      signal,
      async (p) => {
        await cache.getDirectory(recorder, p.offset, p.length, header);
      },
    );
    const next: typeof pending = [];
    for (const p of pending) {
      const entries = await cache.getDirectory(
        recorder,
        p.offset,
        p.length,
        header,
      );
      const entry = findTile(entries, p.id);
      if (!entry) {
        continue;
      }
      if (entry.runLength > 0) {
        tiles.set(header.tileDataOffset + entry.offset, entry.length);
      } else {
        next.push({
          id: p.id,
          offset: header.leafDirectoryOffset + entry.offset,
          length: entry.length,
        });
      }
    }
    pending = next;
  }
  return {
    header,
    directories,
    tiles: [...tiles]
      .map(([offset, length]) => ({ offset, length }))
      .sort((a, b) => a.offset - b.offset),
  };
}

async function putRegionRanges(archive: string, ranges: StoredRange[]) {
  await inTransaction("regionTiles", "readwrite", (t) => {
    for (const { offset, length, data } of ranges) {
      const key: RangeKey = [archive, offset, length];
      t.objectStore("regionTiles").put(data, key);
    }
  });
}

async function storedRegionRanges(archive: string): Promise<Set<string>> {
  const keys = await inTransaction("regionTiles", "readonly", (t) =>
    requestResult(
      t.objectStore("regionTiles").getAllKeys(archiveKeyRange(archive)),
    ),
  );
  return new Set(
    (keys ?? []).map((key) => {
      const [, offset, length] = key as RangeKey;
      return rangeId({ offset, length });
    }),
  );
}

export class RegionStoreUnavailableError extends Error {}

/**
 * Stores the region's tiles that are not stored yet, in place of any other region,
 * and records the region as saved once they all are.
 */
export async function storeRegion(
  archive: string,
  region: OfflineRegion,
  signal: AbortSignal,
  onProgress: (done: number, total: number) => void,
): Promise<void> {
  if (!(await openDeviceStore())) {
    throw new RegionStoreUnavailableError("IndexedDB is unavailable");
  }
  const network = new FetchSource(archive);
  const plan = await planRegion(network, region.bounds, signal);
  // Only now, with the archive reachable, may the region saved before go.
  signal.throwIfAborted();
  await beginRegion(archive, region.id);
  await putRegionRanges(archive, plan.directories);
  const stored = await storedRegionRanges(archive);
  const batches = batchRanges(
    plan.tiles.filter((t) => !stored.has(rangeId(t))),
  );
  const total = batches.reduce((sum, b) => sum + b.length, 0);
  let done = 0;
  onProgress(done, total);
  await forEachConcurrently(batches, PARALLEL_REQUESTS, signal, async (b) => {
    const { data } = await network.getBytes(
      b.offset,
      b.length,
      signal,
      plan.header.etag,
    );
    await putRegionRanges(
      archive,
      b.parts.map((part) => {
        const start = part.offset - b.offset;
        return { ...part, data: data.slice(start, start + part.length) };
      }),
    );
    done += b.length;
    onProgress(done, total);
  });
  await writeKv(SAVED_REGION_KEY, {
    id: region.id,
    archive,
    complete: true,
    bytes: [...plan.directories, ...plan.tiles].reduce(
      (sum, r) => sum + r.length,
      0,
    ),
  } satisfies SavedRegion);
}

export interface SavedRegion {
  id: OfflineRegionId;
  archive: string;
  complete: boolean;
  bytes: number;
}

const SAVED_REGION_KEY = "offlineRegion";

// The tiles and the record change in one transaction, so a failure cannot leave a record over missing tiles.
async function beginRegion(archive: string, regionId: OfflineRegionId) {
  const saved = await readSavedRegion();
  await inTransaction(["kv", "regionTiles"], "readwrite", (t) => {
    if (saved?.id !== regionId || saved.archive !== archive) {
      t.objectStore("regionTiles").clear();
    }
    t.objectStore("kv").put(
      {
        id: regionId,
        archive,
        complete: false,
        bytes: 0,
      } satisfies SavedRegion,
      SAVED_REGION_KEY,
    );
  });
}

export async function removeRegion() {
  await inTransaction(["kv", "regionTiles"], "readwrite", (t) => {
    t.objectStore("regionTiles").clear();
    t.objectStore("kv").delete(SAVED_REGION_KEY);
  });
}

export const readSavedRegion = () =>
  readKv<SavedRegion>(SAVED_REGION_KEY).then((saved) => saved ?? null);
