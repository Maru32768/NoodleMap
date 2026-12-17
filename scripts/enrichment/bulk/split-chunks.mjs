import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { todayInJapan } from '../../../.claude/skills/shop-research/scripts/validate-results.mjs';
import { batchOf, fetchCatalog } from '../export-batch.mjs';
import { chunksOf, PRODUCTION_ORIGIN } from './run-folder.mjs';

/** Closed shops are left out: their values no longer change. */
export function splitShops(shops, { batches = null, ids = null, size, today }) {
  const wanted = ids && new Set(ids);
  const picked = shops
    .filter((shop) => !(shop.closedAt && shop.closedAt <= today))
    .filter((shop) => (wanted ? wanted.has(shop.id) : batches.has(batchOf(shop.id))))
    .sort((a, b) => batchOf(a.id) - batchOf(b.id) || (a.id < b.id ? -1 : 1))
    .map((shop) => shop.id);
  return Array.from({ length: Math.ceil(picked.length / size) }, (_, i) => picked.slice(i * size, (i + 1) * size));
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { batches: { type: 'string' }, 'shop-ids': { type: 'string' }, size: { type: 'string', default: '20' } },
  });
  const run = positionals[0];
  const range = /^(\d+)(?:-(\d+))?$/.exec(values.batches ?? '');
  if (!run || !range === !values['shop-ids']) {
    throw new Error('Usage: split-chunks.mjs <run folder> (--batches 3-35 | --shop-ids <file>) [--size 20]');
  }
  const [from, to] = range ? [Number(range[1]), Number(range[2] ?? range[1])] : [];
  const { shops } = await fetchCatalog(PRODUCTION_ORIGIN);
  const chunks = splitShops(shops, {
    batches: range && new Set(Array.from({ length: to - from + 1 }, (_, i) => from + i)),
    ids: values['shop-ids'] && readFileSync(values['shop-ids'], 'utf8').split(/\s+/).filter(Boolean),
    size: Number(values.size),
    today: todayInJapan(),
  });
  // Later calls append, so shops to research again can join the same run.
  const last = existsSync(run) ? Number(chunksOf(run).at(-1)?.slice(-3) ?? 0) : 0;
  chunks.forEach((ids, i) => {
    const dir = join(run, String(last + i + 1).padStart(3, '0'));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'ids.txt'), `${ids.join('\n')}\n`);
  });
  console.log(`chunks=${chunks.length} shops=${chunks.flat().length} first=${String(last + 1).padStart(3, '0')}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
