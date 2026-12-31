#!/usr/bin/env bash
# Copies the latest local database snapshot and every meal record image to Google Cloud Storage,
# so that a mistaken deletion in R2 or the loss of the Cloudflare account can be undone.
# Run by noodle-map-backup.service, which supplies the R2 settings.
set -euo pipefail

SNAPSHOT="${DATA_DIR:-/mnt/disks/data/noodle-map}/noodle_map.db.bak"
DB_BUCKET="noodle-map-db-backups"
IMAGE_BUCKET="noodle-map-image-backups"
RCLONE_IMAGE="rclone/rclone:1.76.1@sha256:62dae32d3bf7a5d665b6bdb184ae8a154f94a4ef3481de0172d9f25768166134"

copy_database() {
  # The server refreshes the snapshot at least once a day. Copying an older one again and again
  # would keep its data past the 90-day limit.
  if [ -n "$(find "$SNAPSHOT" -mmin +1560)" ]; then
    echo "$SNAPSHOT is older than 26 hours; is the server's own backup failing?" >&2
    return 1
  fi

  local archive token
  archive="$(mktemp)"
  # shellcheck disable=SC2064 # the local is gone by the time the trap runs
  trap "rm -f '$archive'" EXIT
  gzip -c "$SNAPSHOT" > "$archive"
  token="$(
    curl -fsS --retry 3 -H 'Metadata-Flavor: Google' \
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token' \
      | tr -d '\r\n' \
      | sed -n 's/.*"access_token"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p'
  )"
  # Not rclone: it reads the destination first, and the VM may only create objects in this bucket.
  # The token goes through stdin to stay out of the process list.
  printf 'header = "Authorization: Bearer %s"\n' "$token" \
    | curl --config - -sS --fail-with-body --retry 3 \
      -H "Content-MD5: $(openssl dgst -md5 -binary "$archive" | base64)" \
      -T "$archive" \
      "https://storage.googleapis.com/$DB_BUCKET/db-backup/noodle_map-$(date -u +%Y%m%dT%H%M%SZ).db.gz"
}

mirror_images() {
  # --checksum compares the MD5 both services keep, so unchanged images cost no request each.
  # --fast-list avoids one billed listing per record.
  # --max-delete makes a mass deletion in R2 fail the run instead of emptying the copy at once.
  RCLONE_CONFIG_R2_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" \
  RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" \
    docker run --rm --memory 192m \
    -e RCLONE_CONFIG_R2_TYPE=s3 \
    -e RCLONE_CONFIG_R2_PROVIDER=Cloudflare \
    -e RCLONE_CONFIG_R2_ENDPOINT="$R2_ENDPOINT" \
    -e RCLONE_CONFIG_R2_ACCESS_KEY_ID \
    -e RCLONE_CONFIG_R2_SECRET_ACCESS_KEY \
    -e RCLONE_CONFIG_GCS_TYPE="google cloud storage" \
    -e RCLONE_CONFIG_GCS_ENV_AUTH=true \
    -e RCLONE_CONFIG_GCS_BUCKET_POLICY_ONLY=true \
    -e RCLONE_CONFIG_GCS_NO_CHECK_BUCKET=true \
    "$RCLONE_IMAGE" sync "r2:$1" "gcs:$IMAGE_BUCKET/$2" \
    --checksum --fast-list --max-delete 200 \
    --transfers 2 --buffer-size 0 \
    --stats 1h --stats-log-level NOTICE
}

# Subshells, because `set -e` is ignored inside a function called with `||`. The database goes first,
# so images added during the run are copied without their record rather than the other way around.
set +e
(set -e; copy_database)
database=$?
(set -e; mirror_images "$MEAL_RECORD_IMAGES_R2_BUCKET" public)
public=$?
(set -e; mirror_images "$MEAL_RECORD_DRAFT_IMAGES_R2_BUCKET" draft)
draft=$?

echo "backup finished: database=$database public=$public draft=$draft"
exit $((database | public | draft))
