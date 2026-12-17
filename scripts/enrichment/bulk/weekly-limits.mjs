import { spawn, spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { envWithoutSecrets } from './child-env.mjs';

const WEEK_MINUTES = 10080;

/** Percent of the week's limit used, or null when it cannot be read. */
function claudeWeeklyUse() {
  const { stdout } = spawnSync('claude', ['-p', '/usage'], { encoding: 'utf8', input: '', timeout: 90_000, env: envWithoutSecrets() });
  const match = /Current week \(all models\): (\d+)% used/.exec(stdout ?? '');
  return match ? Number(match[1]) : null;
}

function codexWeeklyUse() {
  return new Promise((resolve) => {
    const child = spawn('codex', ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'], env: envWithoutSecrets() });
    const finish = (value) => {
      clearTimeout(timer);
      child.kill();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 30_000);
    child.on('error', () => finish(null));
    child.on('close', () => finish(null));
    child.stdin.on('error', () => {});
    const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
    let buffer = '';
    child.stdout.on('data', (data) => {
      buffer += data;
      for (let end; (end = buffer.indexOf('\n')) >= 0; buffer = buffer.slice(end + 1)) {
        let message;
        try {
          message = JSON.parse(buffer.slice(0, end));
        } catch {
          continue;
        }
        if (message.id === 1) {
          send({ method: 'initialized' });
          send({ id: 2, method: 'account/rateLimits/read' });
        }
        if (message.id === 2) {
          const limits = message.result?.rateLimits;
          const week = [limits?.primary, limits?.secondary].find((w) => w?.windowDurationMins === WEEK_MINUTES);
          finish(week?.usedPercent ?? null);
        }
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'noodlemap-research', version: '0' } } });
  });
}

export async function weeklyUse(lanes) {
  const read = { claude: claudeWeeklyUse, codex: codexWeeklyUse };
  return Object.fromEntries(await Promise.all(lanes.map(async (lane) => [lane, await read[lane]()])));
}

/** The lane with the most of its week left; a limit that cannot be read counts as reached. */
export const pickLane = (use, max) =>
  Object.entries(use)
    .filter(([, used]) => used !== null && used <= max)
    .sort((a, b) => a[1] - b[1])[0]?.[0] ?? null;

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  console.log(JSON.stringify(await weeklyUse(['claude', 'codex'])));
}
