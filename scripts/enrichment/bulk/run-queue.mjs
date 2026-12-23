import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { todayInJapan } from '../../../.claude/skills/shop-research/scripts/validate-results.mjs';
import { envWithoutSecrets } from './child-env.mjs';
import { researchWithClaude } from './claude-research.mjs';
import { probeCodexIsolation, researchWithCodex } from './codex-research.mjs';
import { chunksOf, idsOf, PRODUCTION_ORIGIN, readJsonl } from './run-folder.mjs';
import { pickLane, weeklyUse } from './weekly-limits.mjs';

const ENRICHMENT = fileURLToPath(new URL('../', import.meta.url));
const VALIDATOR = fileURLToPath(new URL('../../../.claude/skills/shop-research/scripts/validate-results.mjs', import.meta.url));

/** Few results or many blocked shops point at a broken environment, not at the shops. */
export function chunkHealth(ids, accepted) {
  const researched = new Set(accepted.map((row) => row.shopId));
  const blocked = new Set(accepted.filter((row) => row.kind === 'check' && row.outcome === 'error').map((row) => row.shopId));
  return {
    researched: researched.size,
    recheck: ids.filter((id) => !researched.has(id) || blocked.has(id)),
    healthy: researched.size >= ids.length * 0.8 && blocked.size <= ids.length * 0.4,
  };
}

export function childEnvFor(step, env = process.env) {
  const base = envWithoutSecrets(env);
  if (step === 'search-candidates' && env.BRAVE_SEARCH_API_KEY) {
    return { ...base, BRAVE_SEARCH_API_KEY: env.BRAVE_SEARCH_API_KEY };
  }
  if (step === 'fetch-x-profiles' && env.BEARER_TOKEN) {
    return { ...base, BEARER_TOKEN: env.BEARER_TOKEN };
  }
  return base;
}

function node(script, args, { okStatuses = [0], env = envWithoutSecrets(process.env) } = {}) {
  const { status } = spawnSync(process.execPath, [script, ...args], { stdio: 'inherit', env });
  if (!okStatuses.includes(status)) throw new Error(`${basename(script)} exited ${status}`);
}

export function stripChunkArtifacts(chunk, { onCorruptBatch = 'throw' } = {}) {
  const batchPath = join(chunk, 'batch.json');
  if (existsSync(batchPath)) {
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(batchPath, 'utf8'));
      if (!Array.isArray(parsed?.shops)) {
        throw new Error('batch.json is missing a shops array');
      }
    } catch (error) {
      if (onCorruptBatch === 'remove') {
        rmSync(batchPath, { force: true });
      } else {
        throw error;
      }
      parsed = null;
    }
    if (parsed !== null) {
      writeFileSync(batchPath, JSON.stringify({ shops: parsed.shops.map(({ id, name }) => ({ id, name })) }));
    }
  }
  rmSync(join(chunk, 'x-profiles'), { recursive: true, force: true });
}

async function researchChunk(chunk, lane, { chunkName, labScript }) {
  const batch = join(chunk, 'batch.json');
  rmSync(join(chunk, 'results'), { recursive: true, force: true });
  rmSync(join(chunk, 'validated'), { recursive: true, force: true });
  node(
    join(ENRICHMENT, 'export-batch.mjs'),
    ['--api', PRODUCTION_ORIGIN, '--out', batch, '--shop-ids', join(chunk, 'ids.txt'), '--run-id', `${chunkName}-${todayInJapan()}`],
    { env: childEnvFor('export-batch') },
  );
  node(join(ENRICHMENT, 'search-candidates.mjs'), ['--batch', batch, '--out', batch], { env: childEnvFor('search-candidates') });
  node(join(ENRICHMENT, 'fetch-x-profiles.mjs'), ['--batch', batch, '--out', join(chunk, 'x-profiles')], { env: childEnvFor('fetch-x-profiles') });
  if (lane === 'codex') await researchWithCodex(chunk);
  else await researchWithClaude(chunk, { labScript, instance: `research-${chunkName}` });
  node(VALIDATOR, [batch, join(chunk, 'results'), join(chunk, 'validated')], { okStatuses: [0, 1], env: childEnvFor('validate-results') });
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'max-weekly': { type: 'string' },
      lanes: { type: 'string', default: 'codex' },
      lab: { type: 'string' },
      minutes: { type: 'string', default: '70' },
      chunks: { type: 'string', default: '1000' },
      'accept-unhealthy': { type: 'boolean', default: false },
    },
  });
  const lanes = values.lanes.split(',');
  const max = Number(values['max-weekly']);
  if (positionals.length !== 1 || !(max > 0 && max <= 100) || !lanes.every((l) => ['claude', 'codex'].includes(l)) || (lanes.includes('claude') && !values.lab)) {
    throw new Error(
      'Usage: run-queue.mjs <run folder> --max-weekly <percent used at which a plan stops> [--lanes claude,codex] [--lab <lab.ps1, for claude>] [--minutes 70] [--chunks <n>] [--accept-unhealthy]',
    );
  }
  for (const key of ['BRAVE_SEARCH_API_KEY', 'BEARER_TOKEN']) if (!process.env[key]) throw new Error(`${key} is not set`);

  const run = resolve(positionals[0]);
  const deadline = Date.now() + Number(values.minutes) * 60_000;
  let left = Number(values.chunks);
  let probed = false;
  for (const chunk of chunksOf(run).filter((c) => !existsSync(join(c, 'DONE')))) {
    const number = basename(chunk);
    if (existsSync(join(run, 'STOP'))) return console.log('stopped by the STOP file');
    if (left-- <= 0 || Date.now() > deadline) return console.log(`time or chunk limit reached, next: ${number}`);
    const use = await weeklyUse(lanes);
    const lane = pickLane(use, max);
    if (!lane) return console.log(`no plan left to use: ${JSON.stringify(use)}`);
    if (lane === 'codex' && !probed) {
      await probeCodexIsolation();
      probed = true;
    }
    console.log(`== chunk ${number} on ${lane}, weekly use ${JSON.stringify(use)}`);
    const chunkName = `${basename(run).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${number}`;
    // Candidates and profiles may be kept only as long as the research needs them; review needs the names.
    try {
      await researchChunk(chunk, lane, { chunkName, labScript: values.lab && resolve(values.lab) });

      const accepted = readJsonl(join(chunk, 'validated', 'accepted.jsonl'), { required: true });
      const rejectedPath = join(chunk, 'validated', 'rejected.jsonl');
      if (!existsSync(rejectedPath)) throw new Error(`Missing ${rejectedPath}`);
      const health = chunkHealth(idsOf(chunk), accepted);
      console.log(`chunk ${number}: researched=${health.researched} recheck=${health.recheck.length}`);
      if (!health.healthy && !values['accept-unhealthy']) {
        throw new Error(`chunk ${number} has too few usable results. Look at the environment; if the shops themselves are the cause, go on with --accept-unhealthy`);
      }
      if (health.recheck.length) appendFileSync(join(run, 'recheck.txt'), `${health.recheck.join('\n')}\n`);
    } catch (error) {
      try {
        stripChunkArtifacts(chunk, { onCorruptBatch: 'remove' });
      } catch {
        // Keep the research error primary when cleanup also fails.
      }
      throw error;
    }
    stripChunkArtifacts(chunk);
    writeFileSync(join(chunk, 'DONE'), '');
  }
  console.log('every chunk is researched');
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
