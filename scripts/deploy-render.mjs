// Run by the CI `deploy` job on master once every other job has passed.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const SERVICES = [
  { name: "noodle-map-backend", dirs: ["server"], hookEnv: "RENDER_DEPLOY_HOOK_BACKEND" },
  { name: "noodle-map-front", dirs: ["web"], hookEnv: "RENDER_DEPLOY_HOOK_FRONT" },
];

/**
 * Whether `head` must be deployed for the service in `dirs`. `last` is the service's newest deploy
 * record. Comparing with it rather than with the previous push also picks up changes that failed
 * runs held back.
 */
export function needsDeploy(last, head, dirs, cwd = process.cwd()) {
  if (!last) {
    return true;
  }
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  // Rerunning an old run after a newer deploy must not roll production back.
  if (last.sha !== head && git("merge-base", last.sha, head) === head) {
    return false;
  }
  // An unfinished deploy may or may not have taken effect, so its commit is no basis for a diff.
  return !last.succeeded || git("diff", "--name-only", last.sha, head, "--", ...dirs) !== "";
}

export function github(path, body) {
  const args = ["api", `repos/${process.env.GITHUB_REPOSITORY}/${path}`];
  const out = execFileSync("gh", body ? [...args, "--input", "-"] : args, {
    encoding: "utf8",
    input: body && JSON.stringify(body),
  });
  return JSON.parse(out);
}

function lastDeploy(name) {
  const [deployment] = github(`deployments?environment=${name}&per_page=1`);
  if (!deployment) {
    return undefined;
  }
  const [status] = github(`deployments/${deployment.id}/statuses?per_page=1`);
  return { sha: deployment.sha, succeeded: status?.state === "success" };
}

/** Runs `run` and records it as a deploy of `name`, if `sha` must be deployed for `dirs`. */
export async function deployIfNeeded({ name, dirs }, sha, run) {
  if (!needsDeploy(lastDeploy(name), sha, dirs)) {
    console.log(`${name}: nothing to deploy`);
    return;
  }
  // Recorded before the request, so a run that dies in between is not mistaken for the older deploy.
  const { id } = github("deployments", {
    ref: sha,
    environment: name,
    auto_merge: false,
    // This job is itself one of the commit's unfinished checks.
    required_contexts: [],
  });
  await run();
  github(`deployments/${id}/statuses`, { state: "success" });
}

async function callHook({ name, hookEnv }, sha) {
  const hook = process.env[hookEnv];
  if (!hook) {
    throw new Error(`${hookEnv} is not set`);
  }
  const url = new URL(hook);
  // Without ref, Render deploys the newest commit on master, which may not have passed CI.
  url.searchParams.set("ref", sha);
  const res = await fetch(url, { method: "POST" });
  if (!res.ok) {
    throw new Error(`Render refused to deploy ${name}: HTTP ${res.status}`);
  }
  console.log(`${name}: deploy of ${sha} requested (HTTP ${res.status})`);
}

async function main() {
  const sha = process.env.GITHUB_SHA;
  for (const service of SERVICES) {
    await deployIfNeeded(service, sha, () => callHook(service, sha));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await main();
}
