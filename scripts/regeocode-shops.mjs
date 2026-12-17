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

const LEADING_POSTAL_CODE = /^〒[0-9０-９\-－]+[\s\u3000]+/;
const TRAILING_AFTER_NUMBER = /(?<=[0-9０-９番地号丁目])[\s\u3000]+.*$/;
const KYOTO_STREET = /(京都市[^区\s\u3000]{1,4}区)[^0-9０-９\s\u3000]+?通[^0-9０-９\s\u3000]*?(?:上る|下る|東入ル?|西入ル?|上ル|下ル)[\s\u3000]*/;
const TRAILING_BRANCH_NUMBER = /(?:[-－−‐ー][0-9０-９]+|[0-9０-９]+号)$/;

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

/** RFC 4180 CSV parser preserving all field values as strings. */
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
  if (field !== '' || row.length > 0) {
    row.push(field);
    records.push(row);
  }
  if (records.length === 0) return { headers: [], rows: [] };
  const [headers, ...body] = records;
  const rows = body.map((cols) => Object.fromEntries(headers.map((h, idx) => [h, cols[idx] ?? ''])));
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

    const parsed = Array.isArray(features)
      ? features
          .map((f) => {
            const coords = f?.geometry?.coordinates;
            const title = typeof f?.properties?.title === 'string' ? f.properties.title.trim() : '';
            if (!Array.isArray(coords) || coords.length < 2 || !title) return null;
            const [lng, lat] = coords;
            if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
            return { title, lat, lng };
          })
          .filter(Boolean)
      : [];

    if (parsed.length > 0) {
      return { queryUsed: query, candidate: parsed[0], candidateCount: parsed.length };
    }
  }
  return null;
}

export function summarizeReport(entries, { driftWarningMeters = 200 } = {}) {
  const hits = entries.filter((e) => e.result !== null);
  const misses = entries.filter((e) => e.result === null);
  const distances = hits.map((e) => e.driftMeters).sort((a, b) => a - b);
  const percentile = (p) => (distances.length ? distances[Math.min(distances.length - 1, Math.floor(distances.length * p))] : null);

  const largeDrifts = hits
    .filter((e) => e.driftMeters > driftWarningMeters)
    .sort((a, b) => b.driftMeters - a.driftMeters);

  return {
    total: entries.length,
    hits: hits.length,
    misses: misses.length,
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
    missItems: misses.map(({ id, name, address }) => ({ id, name, address })),
    largeDriftItems: largeDrifts.map(({ id, name, address, driftMeters, result }) => ({
      id,
      name,
      address,
      driftMeters: Number(driftMeters.toFixed(1)),
      matchedTitle: result.candidate.title,
      queryUsed: result.queryUsed,
    })),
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
    if (Object.prototype.hasOwnProperty.call(cache, key)) {
      result = cache[key];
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
  console.log(`Total: ${summary.total}, Hits: ${summary.hits}, Misses: ${summary.misses}`);
  console.log(
    `Drift: median=${fmt(summary.medianMeters)}, p80=${fmt(summary.p80Meters)}, p90=${fmt(summary.p90Meters)}, p95=${fmt(summary.p95Meters)}, p99=${fmt(summary.p99Meters)}, max=${fmt(summary.maxMeters)}`,
  );
  const b = summary.buckets;
  console.log(`Buckets: <=30m:${b.lte30m}, <=100m:${b.lte100m}, <=300m:${b.lte300m}, >300m:${b.gt300m}`);
  if (summary.missItems.length > 0) {
    console.log(`\nMisses (${summary.missItems.length}):`);
    for (const m of summary.missItems) console.log(`  - ${m.name} | ${m.address}`);
  }
  if (summary.largeDriftItems.length > 0) {
    console.log(`\nLarge drifts (${summary.largeDriftItems.length}):`);
    for (const d of summary.largeDriftItems.slice(0, 30)) {
      console.log(`  - ${d.driftMeters}m | ${d.name} | ${d.address} -> ${d.matchedTitle}`);
    }
    if (summary.largeDriftItems.length > 30) {
      console.log(`  ... and ${summary.largeDriftItems.length - 30} more`);
    }
  }
}

async function runSeedMode({ write, cachePath, reportPath, maxDriftMeters, delayMs }) {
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
  const summary = summarizeReport(entries);
  printSummary(summary);

  if (reportPath) {
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(summary, null, 2)}\n`);
    console.log(`Wrote report: ${reportPath}`);
  }

  if (!write) {
    console.log('\nDry-run only. Re-run with --write to update seed CSVs (then run `python db/generate_default.py`).');
    return;
  }

  let updated = 0;
  let skipped = 0;
  for (const entry of entries) {
    if (!entry.result) {
      skipped += 1;
      continue;
    }
    if (maxDriftMeters !== undefined && entry.driftMeters > maxDriftMeters) {
      skipped += 1;
      continue;
    }
    entry.row.LAT = String(entry.result.candidate.lat);
    entry.row.LNG = String(entry.result.candidate.lng);
    updated += 1;
  }

  for (const file of parsedFiles) {
    writeFileSync(file.filePath, serializeCsv(file.headers, file.rows), 'utf8');
  }
  console.log(`\nUpdated seed CSVs: updated=${updated}, skipped=${skipped}`);
}

async function runApiMode({ write, cachePath, reportPath, maxDriftMeters, delayMs, origin }) {
  const token = process.env.NOODLEMAP_API_TOKEN;
  const api = createApiClient({ origin, token });
  const [shops, allTags] = await Promise.all([api.listShops(), api.listTags()]);
  const entries = await resolveShopCoordinates(shops, { cachePath, delayMs });
  const summary = summarizeReport(entries);
  printSummary(summary);

  if (reportPath) {
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(summary, null, 2)}\n`);
    console.log(`Wrote report: ${reportPath}`);
  }

  if (!write) {
    console.log('\nDry-run only. Re-run with --write to update coordinates via PUT /api/v1/auth/shops/{id}.');
    return;
  }

  let updated = 0;
  let unchanged = 0;
  let skipped = 0;
  for (const entry of entries) {
    if (!entry.result) {
      skipped += 1;
      continue;
    }
    if (maxDriftMeters !== undefined && entry.driftMeters > maxDriftMeters) {
      skipped += 1;
      continue;
    }
    const { lat, lng } = entry.result.candidate;
    if (entry.lat === lat && entry.lng === lng) {
      unchanged += 1;
      continue;
    }
    const { payload } = buildPatchShopPayload(entry, { lat, lng, allowOverwrite: true }, allTags);
    await api.updateShop(entry.id, payload);
    updated += 1;
    if (updated % 25 === 0) console.error(`API update progress: updated=${updated}`);
  }
  console.log(`\nAPI update complete: updated=${updated}, unchanged=${unchanged}, skipped=${skipped}`);
}

async function main() {
  const { values } = parseArgs({
    options: {
      seed: { type: 'boolean', default: false },
      api: { type: 'boolean', default: false },
      write: { type: 'boolean', default: false },
      cache: { type: 'string', default: join(tmpdir(), 'noodlemap-regeocode-gsi-cache.json') },
      report: { type: 'string' },
      'max-drift': { type: 'string' },
      'delay-ms': { type: 'string', default: '150' },
      origin: { type: 'string', default: process.env.NOODLEMAP_API_ORIGIN || DEFAULT_ORIGIN },
    },
  });
  if (values.seed === values.api) {
    throw new Error('Specify exactly one of --seed or --api');
  }
  const maxDriftMeters = values['max-drift'] !== undefined ? Number(values['max-drift']) : undefined;
  if (maxDriftMeters !== undefined && (!Number.isFinite(maxDriftMeters) || maxDriftMeters < 0)) {
    throw new Error(`Invalid --max-drift: ${values['max-drift']}`);
  }
  const delayMs = Number(values['delay-ms']);
  if (!Number.isFinite(delayMs) || delayMs < 0) {
    throw new Error(`Invalid --delay-ms: ${values['delay-ms']}`);
  }

  const opts = {
    write: values.write,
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
