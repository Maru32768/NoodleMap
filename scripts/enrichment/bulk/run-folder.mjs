import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const apiOriginFor = (env = process.env) => env.NOODLEMAP_API_ORIGIN || 'https://noodle-map.marulabs.dev';
export const PRODUCTION_ORIGIN = apiOriginFor();

export const readJsonl = (path, { required = false } = {}) => {
  if (!existsSync(path)) {
    if (required) throw new Error(`Missing ${path}`);
    return [];
  }
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
};

/** A run folder holds one numbered folder per chunk: <run>/001/ids.txt and what research adds to it. */
export const chunksOf = (run) =>
  readdirSync(run)
    .filter((name) => /^\d{3}$/.test(name) && existsSync(join(run, name, 'ids.txt')))
    .sort()
    .map((name) => join(run, name));

export const idsOf = (chunk) => readFileSync(join(chunk, 'ids.txt'), 'utf8').split(/\s+/).filter(Boolean);

export const namesOf = (chunk) =>
  new Map(JSON.parse(readFileSync(join(chunk, 'batch.json'), 'utf8')).shops.map((shop) => [shop.id, shop.name]));
