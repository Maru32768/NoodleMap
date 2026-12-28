// Run by the CI `deploy` job on master when DEPLOY_TARGET is `render` (the default until cutover).
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { deployIfNeeded } from "./deploy-record.mjs";

export const RENDER_SERVICES = [
  { name: "noodle-map-backend", dirs: ["server"], hookEnv: "RENDER_DEPLOY_HOOK_BACKEND" },
  { name: "noodle-map-front", dirs: ["web"], hookEnv: "RENDER_DEPLOY_HOOK_FRONT" },
];

async function callHook({ name, hookEnv }, sha, env = process.env) {
  const hook = env[hookEnv];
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

export async function deployRender(env = process.env, { force = false } = {}) {
  const sha = env.GITHUB_SHA;
  if (!sha) {
    throw new Error("GITHUB_SHA is not set");
  }
  for (const service of RENDER_SERVICES) {
    await deployIfNeeded(service, sha, () => callHook(service, sha, env), { force });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await deployRender(process.env, { force: process.env.FORCE_DEPLOY === "true" });
}
