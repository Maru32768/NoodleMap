import { readKv, writeKv } from "@/utils/device-store.ts";
import type { ApiError } from "@/utils/request.ts";
import { type Cache, type ScopedMutator, unstable_serialize } from "swr";

const SNAPSHOT_PREFIX = "snapshot:";

/** Keeps a response body so the next start can show it before the network answers. */
export function saveSnapshot(name: string, body: ArrayBuffer) {
  writeKv(SNAPSHOT_PREFIX + name, body).catch(() => {});
}

async function readSnapshot<T>(
  name: string,
  parse: (body: ArrayBuffer) => T | undefined,
): Promise<T | undefined> {
  try {
    const body = await readKv<ArrayBuffer>(SNAPSHOT_PREFIX + name);
    return body ? parse(body) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * An SWR fetcher for `key`. While the cache holds nothing for it, it answers
 * from the body this device saved last time and brings the fresh data in behind it.
 */
export async function loadWithSnapshot<T>({
  key,
  name,
  parse,
  fetchFresh,
  cache,
  mutate,
  onRefreshError,
}: {
  key: unknown[];
  name: string;
  parse: (body: ArrayBuffer) => T | undefined;
  fetchFresh: () => Promise<T>;
  cache: Cache;
  mutate: ScopedMutator;
  onRefreshError: (error: ApiError) => void;
}): Promise<T> {
  const cacheKey = unstable_serialize(key);
  if (cache.get(cacheKey)?.data === undefined) {
    const snapshot = await readSnapshot(name, parse);
    if (snapshot !== undefined) {
      fetchFresh().then((fresh) => {
        const state = cache.get(cacheKey);
        // SWR would drop the result of a revalidation started before this mutate, and that one is newer.
        if (state?.isValidating) {
          return;
        }
        if (state?.data === snapshot) {
          void mutate(key, fresh, { revalidate: false });
        } else {
          // Edited here meanwhile: refetch rather than guess whether `fresh` has the edit.
          void mutate(key);
        }
      }, onRefreshError);
      return snapshot;
    }
  }
  return fetchFresh();
}
