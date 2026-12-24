// Run by the CI `deploy` job on master once every other job has passed.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const SERVICES = [
  { name: "noodle-map-backend", dir: "server", hookEnv: "RENDER_DEPLOY_HOOK_BACKEND" },
  { name: "noodle-map-front", dir: "web", hookEnv: "RENDER_DEPLOY_HOOK_FRONT" },
];

/**
 * Whether `head` must be deployed for the service in `dir`. `last` is the service's newest deploy
 * record. Comparing with it rather than with the previous push also picks up changes that failed
 * runs held back.
 */
export function needsDeploy(last, head, dir, cwd = process.cwd()) {
  if (!last) {
    return true;
  }
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  // Rerunning an old run after a newer deploy must not roll production back.
  if (last.sha !== head && git("merge-base", last.sha, head) === head) {
    return false;
  }
  // Render may or may not have taken an unfinished deploy, so its commit is no basis for a diff.
  return !last.succeeded || git("diff", "--name-only", last.sha, head, "--", dir) !== "";
}

function github(path, body) {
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

async function deploy({ name, hookEnv }, sha) {
  const hook = process.env[hookEnv];
  if (!hook) {
    throw new Error(`${hookEnv} is not set`);
  }
  // Recorded before the request, so a run that dies in between is not mistaken for the older deploy.
  const { id } = github("deployments", {
    ref: sha,
    environment: name,
    auto_merge: false,
    // This job is itself one of the commit's unfinished checks.
    required_contexts: [],
  });
  const url = new URL(hook);
  // Without ref, Render deploys the newest commit on master, which may not have passed CI.
  url.searchParams.set("ref", sha);
  const res = await fetch(url, { method: "POST" });
  if (!res.ok) {
    throw new Error(`Render refused to deploy ${name}: HTTP ${res.status}`);
  }
  github(`deployments/${id}/statuses`, { state: "success" });
  console.log(`${name}: deploy of ${sha} requested (HTTP ${res.status})`);
}

async function main() {
  const sha = process.env.GITHUB_SHA;
  for (const service of SERVICES) {
    if (needsDeploy(lastDeploy(service.name), sha, service.dir)) {
      await deploy(service, sha);
    } else {
      console.log(`${service.name}: nothing to deploy`);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await main();
}
