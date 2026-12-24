// Run by the CI `deploy` job on master once every other job has passed.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const SERVICES = [
  { name: "noodle-map-backend", dir: "server", hookEnv: "RENDER_DEPLOY_HOOK_BACKEND" },
  { name: "noodle-map-front", dir: "web", hookEnv: "RENDER_DEPLOY_HOOK_FRONT" },
];

/**
 * The services whose files differ between `base`, the last released commit, and `head`. Comparing
 * with the last release rather than the last push also picks up changes that failed runs held back.
 */
export function servicesToDeploy(base, head, cwd = process.cwd()) {
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  // Rerunning an old run after a newer release must not roll production back.
  if (git("merge-base", base, head) === git("rev-parse", head)) {
    return [];
  }
  return SERVICES.filter(({ dir }) => git("diff", "--name-only", base, head, "--", dir) !== "");
}

function lastReleasedCommit() {
  const out = execFileSync(
    "gh",
    ["run", "list", "--workflow", "ci.yml", "--branch", "master", "--event", "push",
      "--status", "success", "--limit", "1", "--json", "headSha", "--jq", ".[0].headSha"],
    { encoding: "utf8" },
  ).trim();
  if (!out) {
    throw new Error("No successful CI run on master to compare with");
  }
  return out;
}

async function deploy({ name, hookEnv }, sha) {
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
  const manual = process.env.GITHUB_EVENT_NAME === "workflow_dispatch";
  const services = manual ? SERVICES : servicesToDeploy(lastReleasedCommit(), sha);
  if (services.length === 0) {
    console.log("Nothing to deploy");
  }
  for (const service of services) {
    await deploy(service, sha);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await main();
}
