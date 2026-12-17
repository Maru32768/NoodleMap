import { spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { envWithoutSecrets } from './child-env.mjs';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const MODEL = process.env.CLAUDE_MODEL ?? 'claude-opus-5-5';
const LAB_ATTEMPTS = 3;
const LAB_RETRY_MS = 300_000;

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { env: envWithoutSecrets(), maxBuffer: 256 * 1024 * 1024, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.slice(0, 6).join(' ')} exited ${result.status}: ${String(result.stderr ?? '').slice(-400)}`);
  }
  return result.stdout;
}

/**
 * Researches <chunk>/batch.json on the Claude subscription in a disposable WSL instance.
 * labScript is lab.ps1 of the dotfiles that docs/data-enrichment.md describes.
 */
export async function researchWithClaude(chunk, { labScript, instance }) {
  const lab = (args, options) =>
    run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', labScript, ...args], { cwd: dirname(dirname(labScript)), ...options });
  const wsl = (cwd, command, input) => run('wsl.exe', ['-d', instance, '--cd', cwd, '-e', ...command], { input });
  const remove = () => {
    try {
      lab(['rm', instance]);
    } catch (error) {
      console.log(`could not remove ${instance}: ${error.message}`);
    }
  };

  for (let attempt = 1; ; attempt++) {
    try {
      lab(['new', instance]);
      break;
    } catch (error) {
      remove();
      if (attempt === LAB_ATTEMPTS) throw error;
      // The package mirror can answer 404 while an update is being published.
      console.log(`instance setup failed, trying again: ${error.message}`);
      await new Promise((resolve) => setTimeout(resolve, LAB_RETRY_MS));
    }
  }
  try {
    const skill = run('git', ['-C', REPO, 'archive', 'HEAD', '.claude/skills/shop-research', '.claude/agents/shop-researcher.md']);
    wsl('~', ['sh', '-c', 'mkdir -p .claude && tar -xf - --strip-components=1 -C .claude'], skill);
    const input = run('tar', ['-cf', '-', 'batch.json', 'x-profiles'], { cwd: chunk });
    wsl('~/work', ['sh', '-c', 'mkdir -p run && tar -xf - -C run'], input);
    // The subscription's default model can differ from the API's.
    wsl('~', ['bash', '-l'], `set -e
f=.claude/settings.json; [ -e $f ] || echo '{}' > $f
jq '.model="${MODEL}"' $f > /tmp/settings.json && cat /tmp/settings.json > $f
`);
    const log = openSync(join(chunk, 'run.log'), 'w');
    try {
      lab(['run', instance, '-Subscription', '-Path', 'work/run', '-Prompt', '/shop-research batch.json results x-profiles'], { stdio: ['ignore', log, log] });
    } finally {
      closeSync(log);
      // An interrupted run still leaves the results of the shops it finished.
      mkdirSync(join(chunk, 'results'), { recursive: true });
      const results = wsl('~/work/run', ['tar', '-cf', '-', 'results']);
      run('tar', ['-xf', '-', '-C', 'results', '--strip-components=1'], { cwd: chunk, input: results });
    }
  } finally {
    remove();
  }
}
