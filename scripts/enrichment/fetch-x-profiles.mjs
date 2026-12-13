import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { canonicalLinkUrl, parseBatch, todayInJapan } from '../../.claude/skills/shop-research/scripts/validate-results.mjs';

const ENDPOINT = 'https://api.x.com/2/users/by';
// X API v2 /2/users/by accepts at most 100 usernames per request.
const MAX_USERNAMES_PER_REQUEST = 100;
const USER_FIELDS = 'description,entities,location,name,pinned_tweet_id,url,username,created_at';
const TWEET_FIELDS = 'created_at,entities,text,note_tweet';

/** Extracts the canonical handle (without @) from an X/Twitter account URL, or null. */
export function handleFromXUrl(raw) {
  const canonical = canonicalLinkUrl('twitter', raw);
  if (!canonical) return null;
  return canonical.slice('https://x.com/'.length);
}

/**
 * Collects unique X handles for a shop in priority order: existing twitter links first, then search candidates.
 * Deduplicates case-insensitively because X handles are case-insensitive.
 */
export function handlesForShop(shop) {
  const seen = new Set();
  const handles = [];
  const add = (raw) => {
    const handle = handleFromXUrl(raw);
    if (!handle) return;
    const key = handle.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    handles.push(handle);
  };
  for (const link of shop.links ?? []) {
    if (link.type === 'twitter') add(link.url);
  }
  for (const url of shop.candidates?.twitter ?? []) {
    add(url);
  }
  return handles;
}

function extractUrls(entities) {
  const urls = [];
  const seen = new Set();
  for (const item of entities?.urls ?? []) {
    if (item.media_key) continue;
    const expanded = item.unwound_url ?? item.expanded_url ?? item.url;
    if (typeof expanded !== 'string' || !expanded || seen.has(expanded)) continue;
    seen.add(expanded);
    urls.push(expanded);
  }
  return urls;
}

const datePrefix = (timestamp) => (typeof timestamp === 'string' && /^\d{4}-\d{2}-\d{2}/.test(timestamp) ? timestamp.slice(0, 10) : null);

export function formatProfile(user, tweetsById = new Map()) {
  const pinned = user.pinned_tweet_id ? tweetsById.get(user.pinned_tweet_id) ?? null : null;
  return {
    handle: user.username,
    url: `https://x.com/${user.username}`,
    name: user.name ?? '',
    location: user.location ?? null,
    description: user.description ?? '',
    websiteUrls: extractUrls(user.entities?.url),
    descriptionUrls: extractUrls(user.entities?.description),
    createdAt: datePrefix(user.created_at),
    pinnedTweet: pinned
      ? {
          id: pinned.id,
          url: `https://x.com/${user.username}/status/${pinned.id}`,
          createdAt: datePrefix(pinned.created_at),
          text: pinned.note_tweet?.text ?? pinned.text ?? '',
          urls: extractUrls(pinned.entities),
        }
      : null,
  };
}

/**
 * Looks up up to 100 X user profiles and their pinned tweets in one request.
 * Returns a Map keyed by lowercased handle; missing or suspended handles are omitted.
 */
export function xUsersLookup(token, fetchImpl = fetch) {
  return async (handles) => {
    if (handles.length === 0) return new Map();
    if (handles.length > MAX_USERNAMES_PER_REQUEST) {
      throw new Error(`At most ${MAX_USERNAMES_PER_REQUEST} handles per X API request`);
    }
    const url = new URL(ENDPOINT);
    url.search = new URLSearchParams({
      usernames: handles.join(','),
      'user.fields': USER_FIELDS,
      expansions: 'pinned_tweet_id',
      'tweet.fields': TWEET_FIELDS,
    });
    const response = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error(`X API answered ${response.status} for ${handles.length} handles`);
    const body = await response.json();
    const tweetsById = new Map((body.includes?.tweets ?? []).map((tweet) => [tweet.id, tweet]));
    const profiles = new Map();
    for (const user of body.data ?? []) {
      if (typeof user?.username !== 'string') continue;
      profiles.set(user.username.toLowerCase(), formatProfile(user, tweetsById));
    }
    return profiles;
  };
}

/**
 * Fetches profiles for every shop in the batch that has X handles and no output file yet.
 * Writes each shop's file as soon as all of its handles have been queried, so a failed run resumes cleanly.
 */
export async function fetchProfilesForBatch(
  batch,
  lookup,
  { hasShopFile, writeShopFile, today = todayInJapan(), pause = () => sleep(200) },
) {
  const pending = [];
  let shopsSkipped = 0;
  for (const shop of batch.shops) {
    const handles = handlesForShop(shop);
    if (handles.length === 0) continue;
    if (hasShopFile(shop.id)) {
      shopsSkipped += 1;
      continue;
    }
    pending.push({ shopId: shop.id, handles, keys: handles.map((h) => h.toLowerCase()) });
  }

  // Deduplicate handles across shops so shared/chain accounts are billed only once per run.
  const uniqueHandles = [];
  const queued = new Set();
  for (const entry of pending) {
    for (const handle of entry.handles) {
      const key = handle.toLowerCase();
      if (queued.has(key)) continue;
      queued.add(key);
      uniqueHandles.push(handle);
    }
  }

  const queried = new Set();
  const profilesByKey = new Map();
  const written = new Set();
  let profilesFound = 0;

  for (let i = 0; i < uniqueHandles.length; i += MAX_USERNAMES_PER_REQUEST) {
    const chunk = uniqueHandles.slice(i, i + MAX_USERNAMES_PER_REQUEST);
    const found = await lookup(chunk);
    for (const handle of chunk) {
      const key = handle.toLowerCase();
      queried.add(key);
      if (found.has(key)) profilesByKey.set(key, found.get(key));
    }
    for (const entry of pending) {
      if (written.has(entry.shopId)) continue;
      if (!entry.keys.every((key) => queried.has(key))) continue;
      const profiles = entry.keys.map((key) => profilesByKey.get(key)).filter(Boolean);
      writeShopFile(entry.shopId, { shopId: entry.shopId, fetchedAt: today, profiles });
      written.add(entry.shopId);
      profilesFound += profiles.length;
    }
    if (i + MAX_USERNAMES_PER_REQUEST < uniqueHandles.length) await pause();
  }

  return {
    shopsTotal: batch.shops.length,
    shopsSkipped,
    shopsWritten: written.size,
    handlesQueried: uniqueHandles.length,
    profilesFound,
  };
}

async function main() {
  const { values } = parseArgs({ options: { batch: { type: 'string' }, out: { type: 'string' } } });
  if (!values.batch || !values.out) {
    throw new Error('Usage: fetch-x-profiles.mjs --batch <batch.json> --out <x-profiles-dir>');
  }
  const token = process.env.BEARER_TOKEN;
  if (!token) throw new Error('BEARER_TOKEN is not set');
  const batch = parseBatch(readFileSync(values.batch, 'utf8'));
  mkdirSync(values.out, { recursive: true });
  const fileOf = (shopId) => join(values.out, `${shopId}.json`);
  const summary = await fetchProfilesForBatch(batch, xUsersLookup(token), {
    hasShopFile: (shopId) => existsSync(fileOf(shopId)),
    writeShopFile: (shopId, data) => writeFileSync(fileOf(shopId), `${JSON.stringify(data, null, 2)}\n`),
  });
  console.log(
    `shops=${summary.shopsTotal} written=${summary.shopsWritten} skipped=${summary.shopsSkipped} handles=${summary.handlesQueried} profiles=${summary.profilesFound}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await main();
}
