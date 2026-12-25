// Run by the CI `deploy` job on master once every other job has passed.
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { deployIfNeeded } from "./deploy-record.mjs";

const SERVICES = [
  { name: "noodle-map-backend", dirs: ["server"], hookEnv: "RENDER_DEPLOY_HOOK_BACKEND" },
  { name: "noodle-map-front", dirs: ["web"], hookEnv: "RENDER_DEPLOY_HOOK_FRONT" },
];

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
