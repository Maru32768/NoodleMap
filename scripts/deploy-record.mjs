// Decides from GitHub deployment records whether a CI job must deploy, and keeps those records.
import { execFileSync } from "node:child_process";

/**
 * Whether `head` must be deployed for the service in `dirs`. `last` is the service's newest deploy
 * record. Comparing with it rather than with the previous push also picks up changes that failed
 * runs held back.
 */
export function needsDeploy(last, head, dirs, cwd = process.cwd(), { force = false } = {}) {
  if (!last) {
    return true;
  }
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  // Rerunning an old run after a newer deploy must not roll production back, even when forced.
  if (last.sha !== head && git("merge-base", last.sha, head) === head) {
    return false;
  }
  if (force) {
    return true;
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
export async function deployIfNeeded({ name, dirs }, sha, run, { force = false } = {}) {
  if (!needsDeploy(lastDeploy(name), sha, dirs, process.cwd(), { force })) {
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
