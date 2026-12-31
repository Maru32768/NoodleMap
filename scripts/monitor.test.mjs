import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = resolve(dirname(fileURLToPath(import.meta.url)), "../deploy/monitor/monitor.sh");

// Stand-ins for the commands that read the machine or leave it. The environment sets what they see.
const STUBS = {
  mountpoint: `exit "\${MOUNTED:-0}"`,
  df: `for mount; do :; done
case "$mount" in /) used="\${DISK_ROOT:-41}" ;; *) used="\${DISK_DATA:-1}" ;; esac
[ "$used" = unreadable ] && exit 1
printf 'Use%%\\n %s%%\\n' "$used"`,
  docker: `case "$1" in
  inspect) echo "\${RESTARTS:-0} \${STARTED:-2020-01-01T00:00:00.123456789Z}" ;;
  logs) echo "\${SERVER_LOG:-INFO  Backup - backup: no changes since last backup, skipping}" ;;
esac`,
  // Like the real one, prints only the lines that match the pattern after -g.
  journalctl: `case " $* " in
  *" -k "*) log="\${KERNEL_LOG:-}" ;;
  *) log="\${BACKUP_LOG-backup.sh[1]: backup finished: database=0 public=0 draft=0}" ;;
esac
while [ "$1" != -g ]; do shift; done
printf '%s\\n' "$log" | grep -iE -- "$2"`,
  curl: `case "$*" in
  *127.0.0.1:8888/health) echo "curl $*" >> "$LOG.health"; printf '%s' "\${HEALTH-ok}"; exit 0 ;;
esac
echo "curl $*" >> "$LOG"
cat > "$LOG.report"
printf '{"edge":null}'
exit "\${REPORT_EXIT:-0}"`,
};

function runMonitor({ env = {}, snapshotAgeHours = 1, swapFreeKb = 1500000, uptime = "242123.45", paused = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "noodle-map-monitor-test-"));
  try {
    for (const [name, body] of Object.entries(STUBS)) {
      writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
    }
    mkdirSync(join(dir, "proc"));
    writeFileSync(join(dir, "proc", "meminfo"), `MemTotal: 992000 kB\nSwapTotal: 1572860 kB\nSwapFree: ${swapFreeKb} kB\n`);
    writeFileSync(join(dir, "proc", "uptime"), `${uptime} 480000.00\n`);
    mkdirSync(join(dir, "data", "noodle-map"), { recursive: true });
    const snapshot = join(dir, "data", "noodle-map", "noodle_map.db.bak");
    writeFileSync(snapshot, "snapshot");
    const modified = Date.now() / 1000 - snapshotAgeHours * 3600;
    utimesSync(snapshot, modified, modified);
    if (paused) writeFileSync(join(dir, "backup-paused"), "");

    const log = join(dir, "log");
    const { status, stdout, stderr } = spawnSync("bash", [script], {
      encoding: "utf8",
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        LOG: log,
        DATA_MOUNT: join(dir, "data"),
        PROC: join(dir, "proc"),
        BACKUP_PAUSED: join(dir, "backup-paused"),
        ...env,
      },
    });
    const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : undefined);
    const report = read(`${log}.report`);
    return {
      status,
      stdout,
      stderr,
      calls: (read(log) ?? "").trim().split("\n"),
      healthCall: read(`${log}.health`),
      report,
      ids: report?.split("\n").filter(Boolean).map((line) => line.split("\t")[0]),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The script runs on Linux only; Windows may have no bash, or one that cannot see these paths.
const options = { skip: process.platform === "win32" };

test("a healthy VM still reports, with nothing in the report", options, () => {
  const { status, stdout, stderr, calls, report } = runMonitor();
  assert.equal(status, 0, stderr);
  assert.equal(report, "");
  assert.equal(calls.length, 1);
  assert.match(calls[0], / --data-binary @- https:\/\/noodle-map\.marulabs\.dev\/_monitor\/report$/);
  assert.equal(stdout, 'reported 0 problems; the Worker answered: {"edge":null}\n');
});

test("every kind of problem is reported as one line of id, tab and message", options, () => {
  const { status, stderr, report } = runMonitor({
    env: {
      MOUNTED: "1",
      DISK_ROOT: "85",
      DISK_DATA: "unreadable",
      RESTARTS: "2",
      STARTED: new Date(Date.now() - 60_000).toISOString(),
      KERNEL_LOG: "kernel: Memory cgroup out of memory: Killed process 4242 (java)",
      HEALTH: "",
      SERVER_LOG: "WARN  BackgroundJobs - backup failed",
      BACKUP_LOG: "",
    },
    snapshotAgeHours: 27,
    swapFreeKb: 786430,
    uptime: "599.99",
  });
  assert.equal(status, 0, stderr);
  const lines = report.split("\n");
  assert.equal(lines.pop(), "");
  const dataMount = /^mount\tデータディスクが(.+)にマウントされていない$/.exec(lines[0])?.[1];
  assert.ok(dataMount, lines[0]);
  assert.deepEqual(lines.slice(1), [
    "disk-root\tディスク使用率が85%: /",
    `disk-data\tディスク使用率を読めない: ${dataMount}`,
    "swap\tスワップ使用率が50%",
    "boot\tVMが10分以内に起動した",
    "restart\tサーバーのコンテナが10分以内に再起動した(計2回)",
    "oom\tカーネルが10分以内にメモリ不足でプロセスを止めた",
    "server\tサーバーが/healthに応答しない",
    "backup-snapshot\tDBのスナップショットが26時間以上更新されていない",
    "backup-server\tサーバーの定期バックアップが40分以内に失敗した",
    "backup-gcs\tGCSへの複製が26時間以上成功していない",
  ]);
});

test("values just inside the limits are not problems", options, () => {
  const { ids } = runMonitor({
    env: { DISK_ROOT: "84", DISK_DATA: "84" },
    snapshotAgeHours: 25,
    swapFreeKb: 794300,
    uptime: "600.00",
  });
  assert.deepEqual(ids, []);
});

test("a container is reported only when it restarted by itself, and recently", options, () => {
  const justNow = new Date(Date.now() - 60_000).toISOString();
  const earlier = new Date(Date.now() - 11 * 60_000).toISOString();
  assert.deepEqual(runMonitor({ env: { RESTARTS: "0", STARTED: justNow } }).ids, []);
  assert.deepEqual(runMonitor({ env: { RESTARTS: "3", STARTED: earlier } }).ids, []);
  assert.deepEqual(runMonitor({ env: { RESTARTS: "3", STARTED: justNow } }).ids, ["restart"]);
});

test("a missing snapshot and a machine without swap are problems", options, () => {
  assert.deepEqual(runMonitor({ env: { DATA_MOUNT: "/nonexistent" } }).ids, ["backup-snapshot"]);
  assert.deepEqual(runMonitor({ swapFreeKb: 0, env: { PROC: "/nonexistent" } }).ids, ["swap"]);
});

test("only the line of a fully successful copy counts as a copy to Cloud Storage", options, () => {
  for (const line of ["backup finished: database=1 public=0 draft=0", "backup finished: database=0 public=0 draft=7", "backup started"]) {
    assert.deepEqual(runMonitor({ env: { BACKUP_LOG: `backup.sh[1]: ${line}` } }).ids, ["backup-gcs"], line);
  }
});

test("kernel and server log lines about other things are not problems", options, () => {
  const { ids } = runMonitor({
    env: {
      KERNEL_LOG: "kernel: EXT4-fs (sda): mounted filesystem with ordered data mode",
      SERVER_LOG: "INFO  Backup - backup: uploaded to R2 bucket noodle-map-backups/db-backup/x.db.gz",
    },
  });
  assert.deepEqual(ids, []);
});

test("the health check rides out a server that accepts and drops connections while it starts", options, () => {
  // Without --retry-all-errors curl retries a refused connection, but not one that was reset.
  assert.match(runMonitor().healthCall, / --retry-all-errors .*http:\/\/127\.0\.0\.1:8888\/health$/m);
});

test("paused copies to Cloud Storage are not reported as failing", options, () => {
  assert.deepEqual(runMonitor({ env: { BACKUP_LOG: "" } }).ids, ["backup-gcs"]);
  assert.deepEqual(runMonitor({ env: { BACKUP_LOG: "" }, paused: true }).ids, []);
});

test("a report the Worker did not take fails the run and leaves the problems in the log", options, () => {
  const { status, stderr } = runMonitor({ env: { REPORT_EXIT: "22", HEALTH: "" } });
  assert.equal(status, 1);
  assert.equal(stderr, "report failed; the problems were:\nserver\tサーバーが/healthに応答しない\n");
});
