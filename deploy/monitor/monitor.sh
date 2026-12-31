#!/usr/bin/env bash
# Sends this VM's current problems to the monitor Worker (edge/monitor-worker.js), which tells Discord
# about the ones that start or stop. A run that finds nothing still reports, because the Worker raises
# an alert of its own when the reports stop. Run by noodle-map-monitor.service.
# No `set -e`: a check that cannot run must not keep the others from being reported.
set -u

REPORT_URL="https://noodle-map.marulabs.dev/_monitor/report"
DATA_MOUNT="${DATA_MOUNT:-/mnt/disks/data}"
SNAPSHOT="$DATA_MOUNT/noodle-map/noodle_map.db.bak"
PROC="${PROC:-/proc}"
BACKUP_PAUSED="${BACKUP_PAUSED:-/etc/noodle-map/backup-paused}"
CONTAINER="noodle-map-server-1"
DISK_LIMIT=85
# The VM normally uses about 5% of its swap. Half of it in use means memory is short all the time.
SWAP_LIMIT=50
# Twice the 5 minutes between runs, so that a restart is seen by at least one run.
RECENT_MINUTES=10

problems=""
problem() {
  problems+="$1"$'\t'"$2"$'\n'
}

check_disks() {
  if ! mountpoint -q "$DATA_MOUNT"; then
    problem mount "データディスクが${DATA_MOUNT}にマウントされていない"
  fi
  local entry mount used
  for entry in "root:/" "data:$DATA_MOUNT"; do
    mount="${entry#*:}"
    used="$(df --output=pcent "$mount" 2>/dev/null | tail -n 1 | tr -dc 0-9)"
    if [ -z "$used" ]; then
      problem "disk-${entry%%:*}" "ディスク使用率を読めない: $mount"
    elif [ "$used" -ge "$DISK_LIMIT" ]; then
      problem "disk-${entry%%:*}" "ディスク使用率が${used}%: $mount"
    fi
  done
}

check_swap() {
  local used
  used="$(awk '/^SwapTotal:/ { total = $2 } /^SwapFree:/ { free = $2 }
    END { if (total > 0) print int((total - free) * 100 / total) }' "$PROC/meminfo" 2>/dev/null)"
  if [ -z "$used" ]; then
    problem swap "スワップが無効になっている"
  elif [ "$used" -ge "$SWAP_LIMIT" ]; then
    problem swap "スワップ使用率が${used}%"
  fi
}

check_restarts() {
  local recent=$((RECENT_MINUTES * 60)) uptime restarts started
  uptime="$(cut -d. -f1 "$PROC/uptime" 2>/dev/null)"
  if [ -n "$uptime" ] && [ "$uptime" -lt "$recent" ]; then
    problem boot "VMが${RECENT_MINUTES}分以内に起動した"
  fi
  # A deploy makes a new container, whose count starts at 0, so only crashes are reported.
  read -r restarts started < <(docker inspect -f '{{.RestartCount}} {{.State.StartedAt}}' "$CONTAINER" 2>/dev/null)
  started="$(date -d "$started" +%s 2>/dev/null || echo 0)"
  if [ "${restarts:-0}" -gt 0 ] && [ $(($(date +%s) - started)) -lt "$recent" ]; then
    problem restart "サーバーのコンテナが${RECENT_MINUTES}分以内に再起動した(計${restarts}回)"
  fi
  if journalctl -k -q --no-pager --since "-${RECENT_MINUTES}min" -g "out of memory" 2>/dev/null | grep -q .; then
    problem oom "カーネルが${RECENT_MINUTES}分以内にメモリ不足でプロセスを止めた"
  fi
}

check_server() {
  # A deploy restarts the server, and until it listens again the port refuses or drops connections.
  # The retries keep that from looking like an outage. --retry-all-errors, because curl alone does
  # not retry a connection that was accepted and then reset.
  if [ "$(curl -fsS --max-time 5 --retry 8 --retry-delay 5 --retry-all-errors \
    http://127.0.0.1:8888/health 2>/dev/null)" != "ok" ]; then
    problem server "サーバーが/healthに応答しない"
  fi
}

check_backups() {
  # The server refreshes its snapshot at least once a day, even when nothing changed.
  if [ -n "$(find "$SNAPSHOT" -mmin +1560 2>&1)" ]; then
    problem backup-snapshot "DBのスナップショットが26時間以上更新されていない"
  fi
  # While its snapshot or the upload to R2 keeps failing, the server tries again and logs this every
  # 30 minutes. A scheduled run that met a manual backup logs it once as well.
  if docker logs --since 40m "$CONTAINER" 2>&1 | grep -q "backup failed"; then
    problem backup-server "サーバーの定期バックアップが40分以内に失敗した"
  fi
  # backup.sh runs once a day and prints this line when all three copies succeeded.
  if [ ! -e "$BACKUP_PAUSED" ] && ! journalctl -u noodle-map-backup.service -q --no-pager --since "-26h" \
    -g "backup finished: database=0 public=0 draft=0" 2>/dev/null | grep -q .; then
    problem backup-gcs "GCSへの複製が26時間以上成功していない"
  fi
}

check_disks
check_swap
check_restarts
check_server
check_backups

if ! response="$(printf '%s' "$problems" | curl -fsS --max-time 20 --retry 2 \
  -H 'Content-Type: text/plain; charset=utf-8' --data-binary @- "$REPORT_URL")"; then
  echo "report failed; the problems were:" >&2
  printf '%s' "$problems" >&2
  exit 1
fi
echo "reported $(printf '%s' "$problems" | grep -c '') problems; the Worker answered: $response"
