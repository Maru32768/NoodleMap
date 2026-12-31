import {
  openDeviceStore,
  requestResult,
  transactionDone,
} from "@/utils/device-store.ts";
import { FetchSource, type RangeResponse, type Source } from "pmtiles";

export const VIEWED_TILES_LIMIT_BYTES = 200_000_000;
const TRIM_AFTER_BYTES = 8 * 1024 * 1024;

/** A byte range of one archive, as PMTiles asks for it; the length doubles as the stored size. */
export type RangeKey = [archive: string, offset: number, length: number];

/** Every key of `archive`'s ranges. */
export function archiveKeyRange(archive: string) {
  // Arrays sort after numbers, so the upper bound follows every [archive, offset, length].
  return IDBKeyRange.bound([archive], [archive, []]);
}

/** Region tiles first, then tiles seen lately. Errors count as a miss. */
export async function readStoredRange(
  key: RangeKey,
): Promise<ArrayBuffer | undefined> {
  try {
    const db = await openDeviceStore();
    if (!db) {
      return undefined;
    }
    const transaction = db.transaction(["regionTiles", "viewedTiles"]);
    const [region, viewed] = await Promise.all([
      requestResult<ArrayBuffer | undefined>(
        transaction.objectStore("regionTiles").get(key),
      ),
      requestResult<ArrayBuffer | undefined>(
        transaction.objectStore("viewedTiles").get(key),
      ),
    ]);
    if (!region && viewed) {
      void markUsed(key);
    }
    return region ?? viewed;
  } catch {
    return undefined;
  }
}

async function markUsed(key: RangeKey) {
  try {
    const db = await openDeviceStore();
    if (!db) {
      return;
    }
    const transaction = db.transaction("viewedUse", "readwrite");
    transaction.objectStore("viewedUse").put({ usedAt: Date.now() }, key);
    await transactionDone(transaction);
  } catch {
    // Recency is a hint; losing it only makes eviction less precise.
  }
}

let bytesSinceTrim = 0;

export async function rememberViewedRange(key: RangeKey, data: ArrayBuffer) {
  try {
    const db = await openDeviceStore();
    if (!db) {
      return;
    }
    const transaction = db.transaction(
      ["viewedTiles", "viewedUse"],
      "readwrite",
    );
    transaction.objectStore("viewedTiles").put(data, key);
    transaction.objectStore("viewedUse").put({ usedAt: Date.now() }, key);
    await transactionDone(transaction);
  } catch {
    return;
  }
  bytesSinceTrim += key[2];
  if (bytesSinceTrim >= TRIM_AFTER_BYTES) {
    bytesSinceTrim = 0;
    void trimViewedTiles();
  }
}

export async function viewedTilesBytes(): Promise<number> {
  const db = await openDeviceStore();
  if (!db) {
    return 0;
  }
  const keys = await requestResult(
    db.transaction("viewedTiles").objectStore("viewedTiles").getAllKeys(),
  );
  return storedBytes(keys);
}

function storedBytes(keys: IDBValidKey[]) {
  return keys.reduce<number>((sum, key) => sum + (key as RangeKey)[2], 0);
}

/** Drops the least recently used ranges until the stored tiles fit in 90% of `limit`. */
export async function trimViewedTiles(limit = VIEWED_TILES_LIMIT_BYTES) {
  try {
    const db = await openDeviceStore();
    if (!db) {
      return;
    }
    const transaction = db.transaction(
      ["viewedTiles", "viewedUse"],
      "readwrite",
    );
    const tiles = transaction.objectStore("viewedTiles");
    const uses = transaction.objectStore("viewedUse");
    const keys = await requestResult(tiles.getAllKeys());
    // A recency record can outlive its tile, as when a read races a clear.
    const stored = new Set(keys.map((key) => (key as RangeKey).join("|")));
    let total = storedBytes(keys);
    if (total > limit) {
      const cursorRequest = uses.index("usedAt").openKeyCursor();
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor || total <= limit * 0.9) {
          return;
        }
        const key = cursor.primaryKey as RangeKey;
        tiles.delete(key);
        uses.delete(key);
        if (stored.has(key.join("|"))) {
          total -= key[2];
        }
        cursor.continue();
      };
    }
    await transactionDone(transaction);
  } catch {
    // Retried after the next few megabytes.
  }
}

export async function clearViewedTiles() {
  const db = await openDeviceStore();
  if (!db) {
    return;
  }
  const transaction = db.transaction(["viewedTiles", "viewedUse"], "readwrite");
  transaction.objectStore("viewedTiles").clear();
  transaction.objectStore("viewedUse").clear();
  await transactionDone(transaction);
}

/** Drops the ranges of every other archive, which a new basemap leaves unreachable, and trims the rest. */
export async function tidyTileCache(archive: string) {
  try {
    const db = await openDeviceStore();
    if (!db) {
      return;
    }
    const stores = ["viewedTiles", "viewedUse", "regionTiles"] as const;
    const transaction = db.transaction(stores, "readwrite");
    const current = archiveKeyRange(archive);
    for (const store of stores) {
      transaction
        .objectStore(store)
        .delete(IDBKeyRange.upperBound(current.lower, true));
      transaction
        .objectStore(store)
        .delete(IDBKeyRange.lowerBound(current.upper, true));
    }
    await transactionDone(transaction);
  } catch {
    // Tried again on the next start.
  }
  await trimViewedTiles();
}

/**
 * Reads the basemap from this device when it can and keeps what it fetches,
 * so a map already seen or saved draws without the network.
 */
export class DeviceCachedSource implements Source {
  private readonly network: FetchSource;

  constructor(private readonly url: string) {
    this.network = new FetchSource(url);
  }

  getKey() {
    return this.url;
  }

  async getBytes(
    offset: number,
    length: number,
    signal?: AbortSignal,
    etag?: string,
  ): Promise<RangeResponse> {
    const key: RangeKey = [this.url, offset, length];
    const stored = await readStoredRange(key);
    if (stored) {
      return { data: stored };
    }
    const response = await this.network.getBytes(offset, length, signal, etag);
    void rememberViewedRange(key, response.data);
    return response;
  }
}
