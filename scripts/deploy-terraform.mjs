// Run by the CI `terraform` job on master once every check has passed.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { deployIfNeeded } from "./deploy-render.mjs";

/** Addresses of the resources that a plan (`terraform show -json`) deletes or replaces. */
export function deletedResources(plan) {
  return (plan.resource_changes ?? [])
    .filter(({ change }) => change.actions.includes("delete"))
    .map(({ address }) => address);
}

function terraform(args, stdout = "inherit") {
  return execFileSync("terraform", ["-chdir=terraform", ...args], {
    encoding: "utf8",
    stdio: ["ignore", stdout, "inherit"],
  });
}

function apply() {
  const planFile = join(tmpdir(), "noodle-map.tfplan");
  terraform(["init", "-input=false", "-lockfile=readonly"]);
  terraform(["plan", "-input=false", "-lock-timeout=2m", `-out=${planFile}`]);
  const deleted = deletedResources(JSON.parse(terraform(["show", "-json", planFile], "pipe")));
  if (deleted.length > 0) {
    throw new Error(
      `CI does not delete or replace resources. Review and apply this by hand, then rerun the job: ${deleted.join(", ")}`,
    );
  }
  terraform(["apply", "-input=false", "-lock-timeout=2m", planFile]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await deployIfNeeded(
    { name: "noodle-map-cloudflare", dirs: ["terraform", "edge"] },
    process.env.GITHUB_SHA,
    apply,
  );
}
