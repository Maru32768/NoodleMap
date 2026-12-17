import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createApiClient, DEFAULT_ORIGIN } from '../mcp/src/client.mjs';
import { buildPatchShopPayload } from '../mcp/src/shop-patch.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SEED_FILES = [join(REPO_ROOT, 'db', 'data', 'ramen.csv'), join(REPO_ROOT, 'db', 'data', 'udon.csv')];
const GSI_BASE_URL = 'https://msearch.gsi.go.jp';
const USER_AGENT = 'NoodleMap-Regeocode/1.0';
const DEFAULT_MAX_DRIFT_METERS = 200;

const LEADING_POSTAL_CODE = /^〒[0-9０-９\-－]+[\s\u3000]+/;
const TRAILING_AFTER_NUMBER = /(?<=[0-9０-９番地号丁目])[\s\u3000]+.*$/;
const KYOTO_STREET = /(京都市[^区\s\u3000]{1,4}区)[^0-9０-９\s\u3000]+?通[^0-9０-９\s\u3000]*?(?:上る|下る|東入ル?|西入ル?|上ル|下ル)[\s\u3000]*/;
const TRAILING_BRANCH_NUMBER = /(?:[-－−‐ー][0-9０-９]+|[0-9０-９]+号)$/;
const HAS_DIGIT = /[0-9０-９]/;
const LOT_LEVEL_TITLE = /[0-9０-９]+(?:番地?|号)/;

export function hasLotLevelMatch(title) {
  return LOT_LEVEL_TITLE.test(String(title ?? ''));
}

/**
 * Mirrors server GeocodeHandler.buildQueryCandidates so migration matches runtime geocoding.
 */
export function buildQueryCandidates(raw) {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/^日本、/, '')
    .replace(LEADING_POSTAL_CODE, '')
    .trim();
  if (!cleaned) return [];

  const result = new Set([cleaned]);
  const withoutBuilding = cleaned.replace(TRAILING_AFTER_NUMBER, '').trim();
  if (withoutBuilding) result.add(withoutBuilding);

  const base = withoutBuilding || cleaned;
  if (base.includes('京都市')) {
    const withoutStreet = base.replace(KYOTO_STREET, '$1').trim();
    if (withoutStreet) result.add(withoutStreet);
  }

  const last = [...result].at(-1);
  const withoutBranch = last.replace(TRAILING_BRANCH_NUMBER, '').trim();
  if (withoutBranch) result.add(withoutBranch);

  return [...result];
}

export function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6_371_000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const p1 = toRad(lat1);
  const p2 = toRad(lat2);
  const dp = toRad(lat2 - lat1);
  const dl = toRad(lng2 - lng1);
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Strict RFC 4180 CSV parser: rejects unclosed quotes and column-count mismatches. */
export function parseCsv(text) {
  const records = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') records.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (inQuotes) {
    throw new Error('Malformed CSV: unclosed double quote');
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    records.push(row);
  }
  if (records.length === 0) return { headers: [], rows: [] };
  const [headers, ...body] = records;
  const rows = body.map((cols, idx) => {
    if (cols.length !== headers.length) {
      throw new Error(`Malformed CSV at row ${idx + 2}: expected ${headers.length} columns, got ${cols.length}`);
    }
    return Object.fromEntries(headers.map((h, colIdx) => [h, cols[colIdx]]));
  });
  return { headers, rows };
}

function escapeCsvCell(value) {
  const text = String(value ?? '');
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function serializeCsv(headers, rows) {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCsvCell(row[h])).join(','));
  }
  return `${lines.join('\n')}\n`;
}

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function geocodeViaGsi(
  address,
  { fetchImpl = fetch, baseUrl = GSI_BASE_URL, delayMs = 200, sleep = defaultSleep, maxRetries = 3 } = {},
) {
  const candidates = buildQueryCandidates(address);
  const expectsLotLevel = HAS_DIGIT.test(String(address ?? ''));
  let coarseFallback = null;

  for (const query of candidates) {
    const url = `${baseUrl}/address-search/AddressSearch?q=${encodeURIComponent(query)}`;
    let features = null;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      if (delayMs > 0) await sleep(delayMs);
      let response;
      try {
        response = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT } });
      } catch (err) {
        if (attempt === maxRetries) throw err;
        await sleep(500 * 2 ** attempt);
        continue;
      }
      if (response.status === 429 || response.status >= 500) {
        if (attempt === maxRetries) throw new Error(`GSI HTTP ${response.status} for ${query}`);
        await sleep(500 * 2 ** attempt);
        continue;
      }
      if (!response.ok) throw new Error(`GSI HTTP ${response.status} for ${query}`);
      features = await response.json();
      break;
    }

    if (!Array.isArray(features)) {
      throw new Error(`Unexpected GSI response shape for ${query}`);
    }

    const parsed = features
      .map((f) => {
        const coords = f?.geometry?.coordinates;
        const title = typeof f?.properties?.title === 'string' ? f.properties.title.trim() : '';
        if (!Array.isArray(coords) || coords.length < 2 || !title) return null;
        const [lng, lat] = coords;
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
        return { title, lat, lng };
      })
      .filter(Boolean);

    if (parsed.length === 0) continue;
    const hit = { queryUsed: query, candidate: parsed[0], candidateCount: parsed.length };
    if (!expectsLotLevel || hasLotLevelMatch(parsed[0].title)) {
      return hit;
    }
    if (!coarseFallback) coarseFallback = hit;
  }
  return coarseFallback;
}

/**
 * Decides whether a geocoded shop entry is safe to apply automatically.
 * Holds misses, coarse (municipality/town-level) matches when the address has digits,
 * and drifts exceeding maxDriftMeters.
 */
export function evaluateUpdate(entry, { maxDriftMeters = DEFAULT_MAX_DRIFT_METERS, allowCoarse = false } = {}) {
  if (!entry.result) return { apply: false, reason: 'miss' };
  const expectsLotLevel = HAS_DIGIT.test(String(entry.address ?? ''));
  if (!allowCoarse && expectsLotLevel && !hasLotLevelMatch(entry.result.candidate.title)) {
    return { apply: false, reason: 'coarse_match' };
  }
  if (maxDriftMeters !== undefined && entry.driftMeters > maxDriftMeters) {
    return { apply: false, reason: 'drift_exceeded' };
  }
  return { apply: true, reason: null };
}

export function summarizeReport(entries, { maxDriftMeters = DEFAULT_MAX_DRIFT_METERS, allowCoarse = false } = {}) {
  const hits = entries.filter((e) => e.result !== null);
  const misses = entries.filter((e) => e.result === null);
  const distances = hits.map((e) => e.driftMeters).sort((a, b) => a - b);
  const percentile = (p) => (distances.length ? distances[Math.min(distances.length - 1, Math.floor(distances.length * p))] : null);

  const held = [];
  for (const entry of entries) {
    const decision = evaluateUpdate(entry, { maxDriftMeters, allowCoarse });
    if (!decision.apply) {
      held.push({
        id: entry.id,
        name: entry.name,
        address: entry.address,
        reason: decision.reason,
        driftMeters: entry.driftMeters === null ? null : Number(entry.driftMeters.toFixed(1)),
        matchedTitle: entry.result?.candidate.title ?? null,
        queryUsed: entry.result?.queryUsed ?? null,
      });
    }
  }
  held.sort((a, b) => (b.driftMeters ?? Infinity) - (a.driftMeters ?? Infinity));

  return {
    total: entries.length,
    hits: hits.length,
    misses: misses.length,
    applicable: entries.length - held.length,
    heldCount: held.length,
    maxDriftMeters,
    allowCoarse,
    medianMeters: percentile(0.5),
    p80Meters: percentile(0.8),
    p90Meters: percentile(0.9),
    p95Meters: percentile(0.95),
    p99Meters: percentile(0.99),
    maxMeters: distances.at(-1) ?? null,
    buckets: {
      lte30m: distances.filter((d) => d <= 30).length,
      lte100m: distances.filter((d) => d <= 100).length,
      lte300m: distances.filter((d) => d <= 300).length,
      gt300m: distances.filter((d) => d > 300).length,
    },
    heldItems: held,
  };
}

function loadCache(cachePath) {
  if (!cachePath || !existsSync(cachePath)) return {};
  return JSON.parse(readFileSync(cachePath, 'utf8'));
}

function saveCache(cachePath, cache) {
  if (!cachePath) return;
  mkdirSync(dirname(cachePath), { recursive: true });
  writeFileSync(cachePath, `${JSON.stringify(cache, null, 2)}\n`);
}

async function resolveShopCoordinates(shops, { cachePath, delayMs }) {
  const cache = loadCache(cachePath);
  const entries = [];
  let fetched = 0;

  for (let i = 0; i < shops.length; i += 1) {
    const shop = shops[i];
    const key = shop.address.trim();
    let result;
    const cached = Object.prototype.hasOwnProperty.call(cache, key) ? cache[key] : undefined;
    // Re-query cached coarse matches when fallback rules may yield a finer hit.
    const needsRetryForCoarse =
      cached && HAS_DIGIT.test(key) && !hasLotLevelMatch(cached.candidate?.title) && buildQueryCandidates(key).length > 1;
    if (cached !== undefined && !needsRetryForCoarse) {
      result = cached;
    } else {
      result = await geocodeViaGsi(key, { delayMs });
      cache[key] = result;
      fetched += 1;
      if (fetched % 25 === 0) {
        saveCache(cachePath, cache);
        console.error(`Progress: ${i + 1}/${shops.length} (fetched=${fetched})`);
      }
    }
    const driftMeters = result ? haversineMeters(shop.lat, shop.lng, result.candidate.lat, result.candidate.lng) : null;
    entries.push({ ...shop, result, driftMeters });
  }
  if (fetched > 0) saveCache(cachePath, cache);
  return entries;
}

function printSummary(summary) {
  const fmt = (v) => (v === null ? 'n/a' : `${v.toFixed(1)}m`);
  console.log(
    `Total: ${summary.total}, Hits: ${summary.hits}, Misses: ${summary.misses}, SafeToApply: ${summary.applicable}, Held: ${summary.heldCount} (maxDrift=${summary.maxDriftMeters}m, allowCoarse=${summary.allowCoarse})`,
  );
  console.log(
    `Drift: median=${fmt(summary.medianMeters)}, p80=${fmt(summary.p80Meters)}, p90=${fmt(summary.p90Meters)}, p95=${fmt(summary.p95Meters)}, p99=${fmt(summary.p99Meters)}, max=${fmt(summary.maxMeters)}`,
  );
  const b = summary.buckets;
  console.log(`Buckets: <=30m:${b.lte30m}, <=100m:${b.lte100m}, <=300m:${b.lte300m}, >300m:${b.gt300m}`);
  if (summary.heldItems.length > 0) {
    console.log(`\nHeld for manual review (${summary.heldItems.length}):`);
    for (const h of summary.heldItems.slice(0, 30)) {
      console.log(`  - [${h.reason}] ${h.driftMeters ?? 'n/a'}m | ${h.name} | ${h.address} -> ${h.matchedTitle ?? '(miss)'}`);
    }
    if (summary.heldItems.length > 30) {
      console.log(`  ... and ${summary.heldItems.length - 30} more`);
    }
  }
}

function writeReportFile(reportPath, summary) {
  if (!reportPath) return;
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(summary, null, 2)}\n`);
  console.log(`Wrote report: ${reportPath}`);
}

async function runSeedMode({ write, cachePath, reportPath, maxDriftMeters, allowCoarse, delayMs }) {
  const parsedFiles = SEED_FILES.map((filePath) => {
    const parsed = parseCsv(readFileSync(filePath, 'utf8'));
    return { filePath, ...parsed };
  });
  const shops = parsedFiles.flatMap((file) =>
    file.rows.map((row) => ({
      filePath: file.filePath,
      id: row.ID,
      name: row.NAME,
      address: row.ADDRESS,
      lat: Number(row.LAT),
      lng: Number(row.LNG),
      row,
    })),
  );

  const entries = await resolveShopCoordinates(shops, { cachePath, delayMs });
  const summary = summarizeReport(entries, { maxDriftMeters, allowCoarse });
  printSummary(summary);
  writeReportFile(reportPath, summary);

  if (!write) {
    console.log('\nDry-run only. Re-run with --write to update seed CSVs (then run `python db/generate_default.py`).');
    return;
  }

  let updated = 0;
  let held = 0;
  for (const entry of entries) {
    if (!evaluateUpdate(entry, { maxDriftMeters, allowCoarse }).apply) {
      held += 1;
      continue;
    }
    entry.row.LAT = String(entry.result.candidate.lat);
    entry.row.LNG = String(entry.result.candidate.lng);
    updated += 1;
  }

  for (const file of parsedFiles) {
    writeFileSync(file.filePath, serializeCsv(file.headers, file.rows), 'utf8');
  }
  console.log(`\nUpdated seed CSVs: updated=${updated}, held=${held}`);
}

async function runApiMode({ write, cachePath, reportPath, maxDriftMeters, allowCoarse, delayMs, origin }) {
  const token = process.env.NOODLEMAP_API_TOKEN;
  const api = createApiClient({ origin, token });
  const initialShops = await api.listShops();
  const entries = await resolveShopCoordinates(initialShops, { cachePath, delayMs });
  const summary = summarizeReport(entries, { maxDriftMeters, allowCoarse });
  printSummary(summary);
  writeReportFile(reportPath, summary);

  if (!write) {
    console.log('\nDry-run only. Re-run with --write to update safe coordinates via PUT /api/v1/auth/shops/{id}.');
    return;
  }

  // Re-read the latest catalog after geocoding completes so edits made during the geocoding pass are not clobbered.
  const [freshShops, allTags] = await Promise.all([api.listShops(), api.listTags()]);
  const freshById = new Map(freshShops.map((s) => [s.id, s]));

  let updated = 0;
  let unchanged = 0;
  let held = 0;
  let conflicts = 0;
  for (const entry of entries) {
    if (!evaluateUpdate(entry, { maxDriftMeters, allowCoarse }).apply) {
      held += 1;
      continue;
    }
    const latest = freshById.get(entry.id);
    if (!latest || latest.address !== entry.address || latest.lat !== entry.lat || latest.lng !== entry.lng) {
      conflicts += 1;
      console.error(`Skipped concurrently modified or deleted shop: ${entry.id} (${entry.name})`);
      continue;
    }
    const { lat, lng } = entry.result.candidate;
    if (latest.lat === lat && latest.lng === lng) {
      unchanged += 1;
      continue;
    }
    const { payload } = buildPatchShopPayload(latest, { lat, lng, allowOverwrite: true }, allTags);
    await api.updateShop(latest.id, payload);
    updated += 1;
    if (updated % 25 === 0) console.error(`API update progress: updated=${updated}`);
  }
  console.log(`\nAPI update complete: updated=${updated}, unchanged=${unchanged}, held=${held}, conflicts=${conflicts}`);
}

async function main() {
  const { values } = parseArgs({
    options: {
      seed: { type: 'boolean', default: false },
      api: { type: 'boolean', default: false },
      write: { type: 'boolean', default: false },
      'allow-coarse': { type: 'boolean', default: false },
      cache: { type: 'string', default: join(tmpdir(), 'noodlemap-regeocode-gsi-cache.json') },
      report: { type: 'string' },
      'max-drift': { type: 'string', default: String(DEFAULT_MAX_DRIFT_METERS) },
      'delay-ms': { type: 'string', default: '150' },
      origin: { type: 'string', default: process.env.NOODLEMAP_API_ORIGIN || DEFAULT_ORIGIN },
    },
  });
  if (values.seed === values.api) {
    throw new Error('Specify exactly one of --seed or --api');
  }
  const maxDriftMeters = Number(values['max-drift']);
  if (!Number.isFinite(maxDriftMeters) || maxDriftMeters < 0) {
    throw new Error(`Invalid --max-drift: ${values['max-drift']}`);
  }
  const delayMs = Number(values['delay-ms']);
  if (!Number.isFinite(delayMs) || delayMs < 0) {
    throw new Error(`Invalid --delay-ms: ${values['delay-ms']}`);
  }

  const opts = {
    write: values.write,
    allowCoarse: values['allow-coarse'],
    cachePath: values.cache,
    reportPath: values.report,
    maxDriftMeters,
    delayMs,
    origin: values.origin,
  };
  if (values.seed) await runSeedMode(opts);
  else await runApiMode(opts);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await main();
}
