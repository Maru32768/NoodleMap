// Dispatches CI deployments to the active hosting target (`render` or `gce`) selected by DEPLOY_TARGET.
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { deployGce } from "./deploy-gce.mjs";
import { deployRender } from "./deploy-render.mjs";

export function resolveDeployTarget(env = process.env) {
  const raw = env.DEPLOY_TARGET?.trim().toLowerCase();
  if (!raw || raw === "render") {
    return "render";
  }
  if (raw === "gce") {
    return "gce";
  }
  throw new Error(`Unsupported DEPLOY_TARGET: ${env.DEPLOY_TARGET} (expected "render" or "gce")`);
}

export async function deployActiveTarget(
  env = process.env,
  {
    force = env.FORCE_DEPLOY === "true",
    runners = { render: deployRender, gce: deployGce },
  } = {},
) {
  const target = resolveDeployTarget(env);
  console.log(`deploy target: ${target}${force ? " (forced)" : ""}`);
  await runners[target](env, { force });
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await deployActiveTarget(process.env);
}
