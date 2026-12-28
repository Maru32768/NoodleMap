// Builds and deploys changed services to the GCE VM over IAP SSH when DEPLOY_TARGET is `gce`.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { deployIfNeeded } from "./deploy-record.mjs";

const DEFAULT_BASEMAP_PMTILES_URL =
  "https://tiles.noodle-map.marulabs.dev/maps/japan-light-20251201-v1.pmtiles";

// Separate GitHub deployment environment names from Render's (`noodle-map-backend` / `noodle-map-front`)
// so the initial cutover deploy is never skipped because Render already deployed the same commit.
export const GCE_SERVICES = {
  backend: {
    name: "noodle-map-gce-backend",
    dirs: [
      "server",
      "deploy/compose.yml",
      "deploy/server.common.env",
      "deploy/remote-apply.sh",
      "scripts/deploy-gce.mjs",
      "scripts/deploy-target.mjs",
    ],
  },
  front: {
    name: "noodle-map-gce-front",
    dirs: [
      "web",
      "deploy/nginx",
      "deploy/remote-apply.sh",
      "scripts/deploy-gce.mjs",
      "scripts/deploy-target.mjs",
    ],
  },
};

function requiredEnv(env, key) {
  const value = env[key]?.trim();
  if (!value) {
    throw new Error(`${key} is not set`);
  }
  return value;
}

export function readGceConfig(env = process.env) {
  const sha = requiredEnv(env, "GITHUB_SHA");
  if (!/^[a-f0-9]{7,64}$/i.test(sha)) {
    throw new Error(`Invalid GITHUB_SHA: ${sha}`);
  }
  const projectId = env.GCP_PROJECT_ID?.trim() || "alpine-keep-446207-e3";
  const zone = env.GCP_ZONE?.trim() || "asia-northeast1-a";
  const instance = env.GCE_INSTANCE_NAME?.trim() || "noodle-map-vm";
  for (const [label, val] of [
    ["GCP_PROJECT_ID", projectId],
    ["GCP_ZONE", zone],
    ["GCE_INSTANCE_NAME", instance],
  ]) {
    if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(val)) {
      throw new Error(`Invalid ${label}: ${val}`);
    }
  }
  const artifactRepo =
    env.GCP_ARTIFACT_REGISTRY_REPO?.trim() ||
    `asia-northeast1-docker.pkg.dev/${projectId}/noodle-map`;
  const registryHost = artifactRepo.split("/")[0];
  if (!registryHost || !/^[a-z0-9.-]+\/[a-z0-9._/-]+$/i.test(artifactRepo)) {
    throw new Error(`Invalid GCP_ARTIFACT_REGISTRY_REPO: ${artifactRepo}`);
  }
  return { sha: sha.toLowerCase(), projectId, zone, instance, artifactRepo, registryHost };
}

export function readWebBuildEnv(env = process.env) {
  // Vite builds succeed with an empty OAuth client ID and silently hide the Sign-In button at runtime.
  const oauthClientId = requiredEnv(env, "VITE_GOOGLE_OAUTH_CLIENT_ID");
  const basemapUrl = env.VITE_BASEMAP_PMTILES_URL?.trim() || DEFAULT_BASEMAP_PMTILES_URL;
  return {
    VITE_GOOGLE_OAUTH_CLIENT_ID: oauthClientId,
    VITE_BASEMAP_PMTILES_URL: basemapUrl,
  };
}

export function parseBuildxImageRef(artifactRepo, sha, metadataJsonText) {
  const metadata = JSON.parse(metadataJsonText);
  const digest = metadata["containerimage.digest"];
  if (typeof digest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(digest)) {
    throw new Error("docker buildx metadata file did not contain a valid containerimage.digest");
  }
  return `${artifactRepo}/server@${digest}`;
}

export function formatReleaseId(sha, now = new Date()) {
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  return `${stamp}-${sha.slice(0, 12)}`;
}

function run(cmd, args, options = {}) {
  execFileSync(cmd, args, {
    stdio: ["ignore", "inherit", "inherit"],
    ...options,
  });
}

function iapFlags(cfg) {
  // Expire ephemeral OS Login keys quickly so the account never hits GCP's 32 KiB profile limit.
  return [
    `--project=${cfg.projectId}`,
    `--zone=${cfg.zone}`,
    "--tunnel-through-iap",
    "--ssh-key-expire-after=10m",
    "--quiet",
  ];
}

function stageRemoteBundle(cfg, localTarPath, remoteStageDir) {
  run("gcloud", [
    "compute",
    "ssh",
    cfg.instance,
    ...iapFlags(cfg),
    `--command=rm -rf ${remoteStageDir} && mkdir -p ${remoteStageDir}`,
  ]);
  run("gcloud", [
    "compute",
    "scp",
    ...iapFlags(cfg),
    localTarPath,
    `${cfg.instance}:${remoteStageDir}/payload.tar.gz`,
  ]);
}

function deployBackendToGce(cfg) {
  const work = mkdtempSync(join(tmpdir(), "noodle-map-gce-backend-"));
  const remoteStage = `/tmp/noodle-map-backend-${cfg.sha.slice(0, 12)}-${Date.now()}`;
  try {
    const metadataPath = join(work, "buildx-metadata.json");
    const taggedImage = `${cfg.artifactRepo}/server:${cfg.sha}`;

    run("gcloud", ["auth", "configure-docker", cfg.registryHost, "--quiet"]);
    run("docker", [
      "buildx",
      "build",
      "--provenance=false",
      "--push",
      "--tag",
      taggedImage,
      "--metadata-file",
      metadataPath,
      resolve("server"),
    ]);

    const pinnedImage = parseBuildxImageRef(
      cfg.artifactRepo,
      cfg.sha,
      readFileSync(metadataPath, "utf8"),
    );

    const payloadTar = join(work, "payload.tar.gz");
    run("tar", ["-czf", payloadTar, "-C", resolve("deploy"), "compose.yml", "server.common.env", "remote-apply.sh"]);

    stageRemoteBundle(cfg, payloadTar, remoteStage);
    run("gcloud", [
      "compute",
      "ssh",
      cfg.instance,
      ...iapFlags(cfg),
      `--command=set -euo pipefail; trap 'rm -rf ${remoteStage}' EXIT; tar -xzf ${remoteStage}/payload.tar.gz -C ${remoteStage}; sudo bash ${remoteStage}/remote-apply.sh backend ${remoteStage} '${pinnedImage}'`,
    ]);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function deployFrontToGce(cfg, env) {
  const webEnv = readWebBuildEnv(env);
  const work = mkdtempSync(join(tmpdir(), "noodle-map-gce-front-"));
  const remoteStage = `/tmp/noodle-map-front-${cfg.sha.slice(0, 12)}-${Date.now()}`;
  try {
    run("npm", ["ci"], { cwd: resolve("web") });
    run("npm", ["run", "build"], {
      cwd: resolve("web"),
      env: { ...env, ...webEnv },
    });

    const clientDir = resolve("web", "build", "client");
    if (!existsSync(join(clientDir, "index.html")) || !existsSync(join(clientDir, "admin", "index.html"))) {
      throw new Error("web build did not produce build/client/index.html and build/client/admin/index.html");
    }

    const clientTar = join(work, "client.tar.gz");
    run("tar", ["-czf", clientTar, "-C", clientDir, "."]);

    const payloadTar = join(work, "payload.tar.gz");
    run("tar", [
      "-czf",
      payloadTar,
      "-C",
      resolve("deploy"),
      "nginx",
      "remote-apply.sh",
      "-C",
      work,
      "client.tar.gz",
    ]);

    const releaseId = formatReleaseId(cfg.sha);
    stageRemoteBundle(cfg, payloadTar, remoteStage);
    run("gcloud", [
      "compute",
      "ssh",
      cfg.instance,
      ...iapFlags(cfg),
      `--command=set -euo pipefail; trap 'rm -rf ${remoteStage}' EXIT; tar -xzf ${remoteStage}/payload.tar.gz -C ${remoteStage}; sudo bash ${remoteStage}/remote-apply.sh web ${remoteStage} ${remoteStage}/client.tar.gz '${releaseId}'`,
    ]);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export async function deployGce(env = process.env, { force = false } = {}) {
  const cfg = readGceConfig(env);
  await deployIfNeeded(
    GCE_SERVICES.backend,
    cfg.sha,
    async () => deployBackendToGce(cfg),
    { force },
  );
  await deployIfNeeded(
    GCE_SERVICES.front,
    cfg.sha,
    async () => deployFrontToGce(cfg, env),
    { force },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await deployGce(process.env, { force: process.env.FORCE_DEPLOY === "true" });
}
