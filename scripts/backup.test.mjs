import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const script = resolve(dirname(fileURLToPath(import.meta.url)), "../deploy/backup/backup.sh");

// Stand-ins for the commands that leave the machine. They log their arguments in call order.
const CURL = `#!/usr/bin/env bash
case "$*" in
  *metadata.google.internal*) echo '{"access_token":"t0ken","expires_in":3599}'; exit 0 ;;
esac
echo "curl $*" >> "$LOG"
cat > "$LOG.curl-config"
while [ $# -gt 0 ]; do
  if [ "$1" = "-T" ]; then cp "$2" "$LOG.upload"; fi
  shift
done
exit "\${CURL_EXIT:-0}"
`;
const DOCKER = `#!/usr/bin/env bash
echo "docker $*" >> "$LOG"
case "$*" in
  *"r2:public-bucket"*) exit "\${PUBLIC_EXIT:-0}" ;;
esac
`;

function runBackup({ snapshotAgeHours = 1, env = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "noodle-map-backup-test-"));
  try {
    writeFileSync(join(dir, "curl"), CURL, { mode: 0o755 });
    writeFileSync(join(dir, "docker"), DOCKER, { mode: 0o755 });
    const snapshot = join(dir, "noodle_map.db.bak");
    writeFileSync(snapshot, "snapshot contents");
    const modified = Date.now() / 1000 - snapshotAgeHours * 3600;
    utimesSync(snapshot, modified, modified);

    const log = join(dir, "log");
    const { status, stderr } = spawnSync("bash", [script], {
      encoding: "utf8",
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        LOG: log,
        DATA_DIR: dir,
        R2_ENDPOINT: "https://r2.example",
        R2_ACCESS_KEY_ID: "key-id",
        R2_SECRET_ACCESS_KEY: "key-secret",
        MEAL_RECORD_IMAGES_R2_BUCKET: "public-bucket",
        MEAL_RECORD_DRAFT_IMAGES_R2_BUCKET: "draft-bucket",
        ...env,
      },
    });
    const read = (path) => (existsSync(path) ? readFileSync(path) : undefined);
    return {
      status,
      stderr,
      calls: (read(log)?.toString() ?? "").trim().split("\n"),
      upload: read(`${log}.upload`),
      curlConfig: read(`${log}.curl-config`)?.toString(),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The script runs on Linux only; Windows may have no bash, or one that cannot see these paths.
const options = { skip: process.platform === "win32" };

test("copies the database first, then mirrors both image buckets", options, () => {
  const { status, stderr, calls, upload, curlConfig } = runBackup();
  assert.equal(status, 0, stderr);
  assert.equal(calls.length, 3);
  assert.match(
    calls[0],
    /^curl .* https:\/\/storage\.googleapis\.com\/noodle-map-db-backups\/db-backup\/noodle_map-\d{8}T\d{6}Z\.db\.gz$/,
  );
  assert.equal(gunzipSync(upload).toString(), "snapshot contents");
  assert.match(calls[1], / sync r2:public-bucket gcs:noodle-map-image-backups\/public .*--max-delete /);
  assert.match(calls[2], / sync r2:draft-bucket gcs:noodle-map-image-backups\/draft .*--max-delete /);
  // Arguments show up in the process list, so no credential may be among them.
  assert.equal(curlConfig, 'header = "Authorization: Bearer t0ken"\n');
  assert.doesNotMatch(calls.join("\n"), /t0ken|key-id|key-secret/);
});

test("skips a stale snapshot but still mirrors the images, and fails", options, () => {
  const { status, calls } = runBackup({ snapshotAgeHours: 27 });
  assert.equal(status, 1);
  assert.deepEqual(calls.map((call) => call.split(" ")[0]), ["docker", "docker"]);
});

test("a failed step does not stop the later ones, and fails the run", options, () => {
  const upload = runBackup({ env: { CURL_EXIT: "22" } });
  assert.equal(upload.status, 22);
  assert.equal(upload.calls.length, 3);

  const mirror = runBackup({ env: { PUBLIC_EXIT: "7" } });
  assert.equal(mirror.status, 7);
  assert.equal(mirror.calls.length, 3);
});
