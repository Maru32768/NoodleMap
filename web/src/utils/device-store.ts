const DB_NAME = "noodle-map";
const DB_VERSION = 1;
// An open request that never settles, as some Safari versions leave it, would hold up the shop list and the map.
const OPEN_TIMEOUT_MS = 3_000;

let opening: Promise<IDBDatabase | undefined> | undefined;

/**
 * This device's IndexedDB: `kv` (saved API responses and settings),
 * `viewedTiles`/`viewedUse` (map ranges seen lately) and `regionTiles` (a saved region).
 * Undefined where the browser offers none, as in Node and some private modes.
 */
export function openDeviceStore(): Promise<IDBDatabase | undefined> {
  opening ??= new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(undefined);
      return;
    }
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      resolve(undefined);
      return;
    }
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      resolve(undefined);
    }, OPEN_TIMEOUT_MS);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore("kv");
      db.createObjectStore("viewedTiles");
      db.createObjectStore("viewedUse").createIndex("usedAt", "usedAt");
      db.createObjectStore("regionTiles");
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      const db = request.result;
      if (timedOut) {
        db.close();
        return;
      }
      db.onversionchange = () => {
        db.close();
        opening = undefined;
      };
      // The browser can close it, as when site data is cleared; the next caller opens it again.
      db.onclose = () => {
        opening = undefined;
      };
      resolve(db);
    };
    request.onerror = () => {
      clearTimeout(timer);
      resolve(undefined);
    };
  });
  return opening;
}

export function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    // The failed request's error: the transaction's own is set only once it aborts.
    transaction.onerror = (event) =>
      reject((event.target as IDBRequest | null)?.error ?? transaction.error);
    transaction.onabort = () =>
      reject(transaction.error ?? new DOMException("Aborted", "AbortError"));
  });
}

/**
 * Runs `work` in one transaction over `stores` and resolves with its result once the transaction commits;
 * if `work` throws, nothing it wrote is kept. `work` may wait only for this transaction's requests,
 * as the transaction ends once none is pending. Resolves to undefined without running `work` where there is no store.
 */
export async function inTransaction<T>(
  stores: string | string[],
  mode: IDBTransactionMode,
  work: (transaction: IDBTransaction) => T | Promise<T>,
): Promise<T | undefined> {
  const db = await openDeviceStore();
  if (!db) {
    return undefined;
  }
  const transaction = db.transaction(stores, mode);
  const done = transactionDone(transaction);
  try {
    const result = await work(transaction);
    await done;
    return result;
  } catch (error) {
    done.catch(() => {});
    try {
      transaction.abort();
    } catch {
      // It has already committed or aborted.
    }
    throw error;
  }
}

export function readKv<T>(key: string): Promise<T | undefined> {
  return inTransaction("kv", "readonly", (transaction) =>
    requestResult<T | undefined>(transaction.objectStore("kv").get(key)),
  );
}

export async function writeKv(key: string, value: unknown): Promise<void> {
  await inTransaction("kv", "readwrite", (transaction) => {
    transaction.objectStore("kv").put(value, key);
  });
}

export async function deleteKv(key: string): Promise<void> {
  await inTransaction("kv", "readwrite", (transaction) => {
    transaction.objectStore("kv").delete(key);
  });
}
