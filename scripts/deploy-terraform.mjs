// Run by the CI `terraform` job on master once every check has passed.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { deployIfNeeded, github } from "./deploy-record.mjs";

/** Addresses of the resources that a plan (`terraform show -json`) deletes or replaces. */
export function deletedResources(plan) {
  return (plan.resource_changes ?? [])
    // Every pair of actions is a replacement: create with delete, or create with forget.
    .filter(({ change: { actions } }) => actions.includes("delete") || actions.length > 1)
    .map(({ address }) => address);
}

/**
 * Whether this is a rerun for a commit that is no longer the newest on master. It could undo what a
 * newer commit applied or reverted, or let the deploy job run without a newer failed apply. First
 * attempts run in push order, so they are safe even when newer commits are waiting.
 */
export function isStaleRerun(attempt, sha, masterSha) {
  return Number(attempt) > 1 && sha !== masterSha;
}

function terraform(args, stdout = "inherit") {
  return execFileSync("terraform", ["-chdir=terraform", ...args], {
    encoding: "utf8",
    stdio: ["ignore", stdout, "inherit"],
    // Past the default limit Node throws an error that carries the output, and CI logs are public.
    maxBuffer: Infinity,
  });
}

function apply() {
  const planFile = join(tmpdir(), "noodle-map.tfplan");
  terraform(["init", "-input=false", "-lockfile=readonly"]);
  terraform(["plan", "-input=false", "-lock-timeout=2m", `-out=${planFile}`]);
  const deleted = deletedResources(JSON.parse(terraform(["show", "-json", planFile], "pipe")));
  if (deleted.length > 0) {
    throw new Error(
      `CI does not delete or replace resources. Review and apply this by hand, then rerun the newest run on master: ${deleted.join(", ")}`,
    );
  }
  terraform(["apply", "-input=false", "-lock-timeout=2m", planFile]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const sha = process.env.GITHUB_SHA;
  if (isStaleRerun(process.env.GITHUB_RUN_ATTEMPT, sha, github("commits/master").sha)) {
    throw new Error("master has a newer commit. Rerun its run instead.");
  }
  // The name must differ from the job's `environment`, for which GitHub records a deploy on every run.
  await deployIfNeeded(
    { name: "noodle-map-cloudflare", dirs: ["terraform", "edge"] },
    sha,
    apply,
    { force: process.env.FORCE_DEPLOY === "true" },
  );
}
