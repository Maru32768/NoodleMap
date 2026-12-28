import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  formatReleaseId,
  GCE_SERVICES,
  parseBuildxImageRef,
  readGceConfig,
  readWebBuildEnv,
} from "./deploy-gce.mjs";
import { RENDER_SERVICES } from "./deploy-render.mjs";
import { deployActiveTarget, resolveDeployTarget } from "./deploy-target.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("resolveDeployTarget defaults to render and validates supported targets", () => {
  assert.equal(resolveDeployTarget({}), "render");
  assert.equal(resolveDeployTarget({ DEPLOY_TARGET: "  " }), "render");
  assert.equal(resolveDeployTarget({ DEPLOY_TARGET: "Render" }), "render");
  assert.equal(resolveDeployTarget({ DEPLOY_TARGET: "gce" }), "gce");
  assert.equal(resolveDeployTarget({ DEPLOY_TARGET: " GCE " }), "gce");
  assert.throws(() => resolveDeployTarget({ DEPLOY_TARGET: "unknown" }), /Unsupported DEPLOY_TARGET/);
});

test("deployActiveTarget routes to the selected runner and forwards FORCE_DEPLOY", async () => {
  const calls = [];
  const runners = {
    render: async (_env, opts) => calls.push(["render", opts.force]),
    gce: async (_env, opts) => calls.push(["gce", opts.force]),
  };
  await deployActiveTarget({ GITHUB_SHA: "abcdef012345" }, { runners });
  await deployActiveTarget(
    { DEPLOY_TARGET: "gce", FORCE_DEPLOY: "true", GITHUB_SHA: "abcdef012345" },
    { runners },
  );
  assert.deepEqual(calls, [
    ["render", false],
    ["gce", true],
  ]);
});

test("GCE deployment records do not collide with Render records and watch existing repo paths", () => {
  const renderNames = new Set(RENDER_SERVICES.map((s) => s.name));
  for (const service of Object.values(GCE_SERVICES)) {
    assert.equal(renderNames.has(service.name), false, `${service.name} collides with Render deployment name`);
    for (const dir of service.dirs) {
      assert.equal(existsSync(join(repoRoot, dir)), true, `Watched path missing from repo: ${dir}`);
    }
  }
});

test("readGceConfig and readWebBuildEnv enforce required production settings", () => {
  assert.throws(() => readGceConfig({}), /GITHUB_SHA is not set/);
  assert.throws(() => readGceConfig({ GITHUB_SHA: "bad;rm -rf /" }), /Invalid GITHUB_SHA/);
  assert.throws(
    () => readGceConfig({ GITHUB_SHA: "abcdef012345", GCE_INSTANCE_NAME: "bad name" }),
    /Invalid GCE_INSTANCE_NAME/,
  );
  const cfg = readGceConfig({ GITHUB_SHA: "0123456789ABCDEF0123456789abcdef01234567" });
  assert.equal(cfg.sha, "0123456789abcdef0123456789abcdef01234567");
  assert.equal(cfg.projectId, "alpine-keep-446207-e3");
  assert.equal(cfg.zone, "asia-northeast1-a");
  assert.equal(cfg.registryHost, "asia-northeast1-docker.pkg.dev");

  assert.throws(() => readWebBuildEnv({}), /VITE_GOOGLE_OAUTH_CLIENT_ID is not set/);
  assert.throws(
    () => readWebBuildEnv({ VITE_GOOGLE_OAUTH_CLIENT_ID: "   " }),
    /VITE_GOOGLE_OAUTH_CLIENT_ID is not set/,
  );
  const webEnv = readWebBuildEnv({ VITE_GOOGLE_OAUTH_CLIENT_ID: "client-id.apps.googleusercontent.com" });
  assert.equal(webEnv.VITE_GOOGLE_OAUTH_CLIENT_ID, "client-id.apps.googleusercontent.com");
  assert.match(webEnv.VITE_BASEMAP_PMTILES_URL, /^https:\/\/tiles\.noodle-map\.marulabs\.dev\//);
});

test("parseBuildxImageRef pins the pushed container digest", () => {
  const digest = `sha256:${"a".repeat(64)}`;
  const ref = parseBuildxImageRef(
    "asia-northeast1-docker.pkg.dev/alpine-keep-446207-e3/noodle-map",
    "deadbeef",
    JSON.stringify({ "containerimage.digest": digest }),
  );
  assert.equal(ref, `asia-northeast1-docker.pkg.dev/alpine-keep-446207-e3/noodle-map/server@${digest}`);
  assert.throws(
    () => parseBuildxImageRef("repo", "deadbeef", JSON.stringify({})),
    /containerimage\.digest/,
  );
  assert.equal(
    formatReleaseId("0123456789abcdef0123456789abcdef", new Date("2026-12-29T01:02:03.456Z")),
    "20261229T010203Z-0123456789ab",
  );
});

test("portable server.common.env stays aligned with render.yaml and omits BACKUP_R2_BUCKET", () => {
  const commonText = readFileSync(join(repoRoot, "deploy", "server.common.env"), "utf8");
  const envMap = new Map(
    commonText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => {
        const idx = line.indexOf("=");
        return [line.slice(0, idx), line.slice(idx + 1)];
      }),
  );

  assert.equal(envMap.get("AUTH_COOKIE_SECURE"), "true");
  assert.equal(envMap.get("PUBLIC_BASE_URL"), "https://noodle-map.marulabs.dev");
  assert.equal(envMap.get("SERVER_PORT"), "8888");
  assert.equal(envMap.get("DB_PATH"), "/work/db-data/noodle_map.db");
  assert.equal(envMap.get("OG_R2_BUCKET"), "noodle-map-og-images");
  assert.equal(envMap.get("MEAL_RECORD_IMAGES_R2_BUCKET"), "noodle-map-meal-record-images");
  assert.equal(envMap.get("MEAL_RECORD_DRAFT_IMAGES_R2_BUCKET"), "noodle-map-meal-record-draft-images");
  assert.equal(envMap.has("BACKUP_R2_BUCKET"), false);

  const renderText = readFileSync(join(repoRoot, "render.yaml"), "utf8");
  for (const key of [
    "R2_ENDPOINT",
    "PUBLIC_BASE_URL",
    "OG_R2_BUCKET",
    "OG_R2_PUBLIC_BASE_URL",
    "MEAL_RECORD_IMAGES_R2_BUCKET",
    "MEAL_RECORD_IMAGES_R2_PUBLIC_BASE_URL",
    "MEAL_RECORD_DRAFT_IMAGES_R2_BUCKET",
  ]) {
    assert.equal(
      renderText.includes(`value: ${envMap.get(key)}`),
      true,
      `deploy/server.common.env value for ${key} drifted from render.yaml`,
    );
  }
});

test("nginx routes preserve CSP across static locations and Linux shell scripts use LF line endings", () => {
  const routesText = readFileSync(join(repoRoot, "deploy", "nginx", "noodle-map-routes.conf"), "utf8");
  const locationBlocks = routesText.split(/\blocation\s+/).slice(1);
  assert.equal(locationBlocks.length >= 10, true);

  for (const block of locationBlocks) {
    const header = block.slice(0, block.indexOf("{")).trim();
    if (header === "= /health" || header === "^~ /api/" || header === "= /admin") {
      continue;
    }
    assert.equal(
      block.includes("include /etc/nginx/snippets/noodle-map-security-headers.conf;"),
      true,
      `Static Nginx location "${header}" is missing security headers include`,
    );
  }
  assert.equal(routesText.includes("proxy_pass http://127.0.0.1:8888;"), true);

  for (const rel of ["deploy/remote-apply.sh", "terraform/modules/gcp-host/startup.sh"]) {
    const raw = readFileSync(join(repoRoot, rel), "utf8");
    assert.equal(raw.includes("\r"), false, `${rel} contains CR characters`);
  }
});
