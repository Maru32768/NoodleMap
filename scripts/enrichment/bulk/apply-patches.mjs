import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { fetchCatalog } from '../export-batch.mjs';
import { apiFromEnv, previewPatches, reportWrite, writePatches } from './apply.mjs';
import { PRODUCTION_ORIGIN } from './run-folder.mjs';

// Applies a JSON array of patch_shop arguments, such as the answers about held items. Writes only with --write.
const { values, positionals } = parseArgs({ allowPositionals: true, options: { write: { type: 'boolean', default: false } } });
if (positionals.length !== 1) throw new Error('Usage: apply-patches.mjs <patches.json> [--write]');
const patches = JSON.parse(readFileSync(positionals[0], 'utf8'));
if (new Set(patches.map((p) => p.shopId)).size !== patches.length) throw new Error('Give one patch per shop');

const preview = previewPatches(await fetchCatalog(PRODUCTION_ORIGIN), patches);
const invalid = preview.filter((p) => p.error);
for (const { patch, name, changes, error } of preview) {
  if (error) console.log('INVALID', patch.shopId, name ?? '', error);
  for (const { field, before, after } of changes) {
    const replaces = before !== null && !(Array.isArray(before) && before.length === 0);
    console.log(replaces ? 'OVERWRITE' : 'add', patch.shopId.slice(0, 8), name, field, replaces ? `${JSON.stringify(before)} ->` : '', JSON.stringify(after));
  }
}
console.log(`patches=${patches.length} invalid=${invalid.length}`);
if (invalid.length) process.exitCode = 1;
else if (values.write && !reportWrite(await writePatches(apiFromEnv(), patches), patches)) process.exitCode = 1;
