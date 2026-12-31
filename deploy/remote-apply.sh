#!/usr/bin/env bash
set -euo pipefail

if [ "${DEPLOY_LOCK_HELD:-0}" != "1" ]; then
  mkdir -p /run/lock
  exec env DEPLOY_LOCK_HELD=1 flock -w 300 /run/lock/noodle-map-deploy.lock bash "$0" "$@"
fi

MODE="${1:-}"
BUNDLE_DIR="${2:-}"

if [ -z "$MODE" ] || [ -z "$BUNDLE_DIR" ] || [ ! -d "$BUNDLE_DIR" ]; then
  echo "Usage: $0 <web|backend> <bundle-dir> ..." >&2
  exit 1
fi

deploy_web() {
  local client_tar="${1:-}"
  local release_id="${2:-}"

  if [ -z "$client_tar" ] || [ ! -f "$client_tar" ]; then
    echo "Web client archive not found: $client_tar" >&2
    exit 1
  fi
  if [[ ! "$release_id" =~ ^[A-Za-z0-9._-]+$ ]]; then
    echo "Invalid release ID: $release_id" >&2
    exit 1
  fi

  local ssl_dir="/etc/noodle-map/ssl"
  for required_tls in "$ssl_dir/origin.pem" "$ssl_dir/origin.key" "$ssl_dir/cloudflare-aop-ca.pem"; do
    if [ ! -s "$required_tls" ]; then
      echo "Missing TLS certificate file: $required_tls" >&2
      exit 1
    fi
  done

  local web_root="/srv/noodle-map/web"
  local releases_dir="$web_root/releases"
  local new_dir="$releases_dir/$release_id"

  install -d -m 0755 "$releases_dir" /etc/nginx/snippets /etc/nginx/sites-available /etc/nginx/sites-enabled
  rm -rf "$new_dir"
  install -d -m 0755 "$new_dir"
  tar -xzf "$client_tar" -C "$new_dir"

  if [ ! -f "$new_dir/index.html" ] || [ ! -f "$new_dir/admin/index.html" ]; then
    rm -rf "$new_dir"
    echo "Web archive is missing index.html or admin/index.html" >&2
    exit 1
  fi
  chmod -R a+rX "$new_dir"

  local sample_asset=""
  if [ -d "$new_dir/assets" ]; then
    sample_asset="$(find "$new_dir/assets" -maxdepth 1 -type f -printf '%f\n' | head -n 1)"
  fi
  if [ -z "$sample_asset" ]; then
    rm -rf "$new_dir"
    echo "Web archive contains no hashed files under assets/" >&2
    exit 1
  fi

  # Build a hard-linked pool of the 5 newest releases' hashed assets before switching symlinks,
  # so open tabs can still fetch lazy chunks without accumulating assets forever.
  local new_pool="$web_root/assets-pool.$release_id"
  rm -rf "$new_pool"
  install -d -m 0755 "$new_pool/assets"
  mapfile -t keep_releases < <(ls -1dt "$releases_dir"/* 2>/dev/null | head -n 5)
  local idx
  for (( idx=${#keep_releases[@]}-1; idx>=0; idx-- )); do
    local rel="${keep_releases[$idx]}"
    if [ -d "$rel/assets" ]; then
      cp -rlf "$rel/assets/." "$new_pool/assets/"
    fi
  done

  local prev_current=""
  local prev_assets=""
  if [ -L "$web_root/current" ]; then
    prev_current="$(readlink "$web_root/current")"
  fi
  if [ -L "$web_root/assets-current" ]; then
    prev_assets="$(readlink "$web_root/assets-current")"
  fi

  local nginx_backup
  nginx_backup="$(mktemp -d)"
  for f in \
    /etc/nginx/snippets/noodle-map-security-headers.conf \
    /etc/nginx/snippets/noodle-map-routes.conf \
    /etc/nginx/sites-available/noodle-map.conf; do
    if [ -f "$f" ]; then
      cp -p "$f" "$nginx_backup/$(basename "$f")"
    fi
  done

  rollback_web() {
    if [ -f "$nginx_backup/noodle-map-security-headers.conf" ]; then
      cp -p "$nginx_backup/noodle-map-security-headers.conf" /etc/nginx/snippets/noodle-map-security-headers.conf
    fi
    if [ -f "$nginx_backup/noodle-map-routes.conf" ]; then
      cp -p "$nginx_backup/noodle-map-routes.conf" /etc/nginx/snippets/noodle-map-routes.conf
    fi
    if [ -f "$nginx_backup/noodle-map.conf" ]; then
      cp -p "$nginx_backup/noodle-map.conf" /etc/nginx/sites-available/noodle-map.conf
    fi
    if [ -n "$prev_assets" ]; then
      ln -sfn "$prev_assets" "$web_root/assets-current.tmp"
      mv -Tf "$web_root/assets-current.tmp" "$web_root/assets-current"
    fi
    if [ -n "$prev_current" ]; then
      ln -sfn "$prev_current" "$web_root/current.tmp"
      mv -Tf "$web_root/current.tmp" "$web_root/current"
    fi
    rm -rf "$nginx_backup" "$new_dir" "$new_pool"
    if systemctl is-active --quiet nginx && nginx -t >/dev/null 2>&1; then
      systemctl reload nginx || true
    fi
  }

  install -m 0644 "$BUNDLE_DIR/nginx/noodle-map-security-headers.conf" /etc/nginx/snippets/noodle-map-security-headers.conf
  install -m 0644 "$BUNDLE_DIR/nginx/noodle-map-routes.conf" /etc/nginx/snippets/noodle-map-routes.conf
  install -m 0644 "$BUNDLE_DIR/nginx/noodle-map.conf" /etc/nginx/sites-available/noodle-map.conf
  ln -sfn /etc/nginx/sites-available/noodle-map.conf /etc/nginx/sites-enabled/noodle-map.conf
  rm -f /etc/nginx/sites-enabled/default

  if ! nginx -t; then
    rollback_web
    exit 1
  fi

  ln -sfn "$new_pool" "$web_root/assets-current.tmp"
  mv -Tf "$web_root/assets-current.tmp" "$web_root/assets-current"

  ln -sfn "$new_dir" "$web_root/current.tmp"
  mv -Tf "$web_root/current.tmp" "$web_root/current"

  systemctl enable nginx >/dev/null 2>&1 || true
  if systemctl is-active --quiet nginx; then
    if ! systemctl reload nginx; then
      rollback_web
      exit 1
    fi
  else
    if ! systemctl start nginx; then
      rollback_web
      exit 1
    fi
  fi

  if ! curl --fail -sS -o /dev/null -H "Host: noodle-map.marulabs.dev" http://127.0.0.1:8080/ \
    || ! curl --fail -sS -o /dev/null -H "Host: noodle-map.marulabs.dev" http://127.0.0.1:8080/admin \
    || ! curl --fail -sS -o /dev/null -H "Host: noodle-map.marulabs.dev" "http://127.0.0.1:8080/assets/$sample_asset"; then
    echo "Local Nginx smoke test failed after switching release $release_id" >&2
    rollback_web
    exit 1
  fi

  rm -rf "$nginx_backup"
  ls -1dt "$releases_dir"/* 2>/dev/null | tail -n +6 | xargs -r rm -rf --
  for pool in "$web_root"/assets-pool.*; do
    if [ -d "$pool" ] && [ "$pool" != "$new_pool" ]; then
      rm -rf -- "$pool"
    fi
  done
}

deploy_backend() {
  local server_image="${1:-}"
  if [ -z "$server_image" ]; then
    echo "Server image reference is required" >&2
    exit 1
  fi

  local mount_dir="/mnt/disks/data"
  local data_dir="$mount_dir/noodle-map"
  local db_file="$data_dir/noodle_map.db"
  local secret_env="/etc/noodle-map/server.env"

  if ! mountpoint -q "$mount_dir"; then
    echo "Persistent disk is not mounted at $mount_dir" >&2
    exit 1
  fi
  if [ ! -s "$secret_env" ]; then
    echo "Missing secret environment file: $secret_env" >&2
    exit 1
  fi
  if [ ! -s "$db_file" ]; then
    echo "SQLite database not found at $db_file; run RestoreKt install-new before deploying" >&2
    exit 1
  fi

  install -d -m 0755 /srv/noodle-map
  install -m 0644 "$BUNDLE_DIR/compose.yml" /srv/noodle-map/compose.yml
  install -m 0644 "$BUNDLE_DIR/server.common.env" /srv/noodle-map/server.common.env

  local registry_host="${server_image%%/*}"
  local token
  token="$(
    curl -fsSL -H 'Metadata-Flavor: Google' \
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token' \
      | tr -d '\r\n' \
      | sed -n 's/.*"access_token"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p'
  )"
  if [ -z "$token" ]; then
    echo "Failed to obtain GCE metadata access token for Artifact Registry" >&2
    exit 1
  fi
  printf '%s' "$token" | docker login -u oauth2accesstoken --password-stdin "https://$registry_host" >/dev/null

  # Pull before recreating the container so download time never extends API downtime.
  docker pull "$server_image"

  umask 077
  printf 'SERVER_IMAGE=%s\n' "$server_image" > /srv/noodle-map/.env
  docker compose --project-directory /srv/noodle-map -f /srv/noodle-map/compose.yml up -d

  local healthy=0
  for _ in $(seq 1 120); do
    if [ "$(curl -fsS --max-time 2 http://127.0.0.1:8888/health 2>/dev/null || true)" = "ok" ]; then
      healthy=1
      break
    fi
    sleep 1
  done

  if [ "$healthy" -ne 1 ]; then
    docker compose --project-directory /srv/noodle-map -f /srv/noodle-map/compose.yml logs --tail=80 >&2 || true
    echo "Backend failed health check within 120s" >&2
    exit 1
  fi

  docker image prune -f >/dev/null || true

  install -m 0755 "$BUNDLE_DIR/backup/backup.sh" "$BUNDLE_DIR/monitor/monitor.sh" /srv/noodle-map/
  install -m 0644 \
    "$BUNDLE_DIR/backup/noodle-map-backup.service" "$BUNDLE_DIR/backup/noodle-map-backup.timer" \
    "$BUNDLE_DIR/monitor/noodle-map-monitor.service" "$BUNDLE_DIR/monitor/noodle-map-monitor.timer" \
    /etc/systemd/system/
  systemctl daemon-reload
  systemctl enable noodle-map-backup.timer noodle-map-monitor.timer
  # `enable --now` would leave a running timer on its old schedule.
  systemctl restart noodle-map-backup.timer noodle-map-monitor.timer
}

shift 2
case "$MODE" in
  web)
    deploy_web "$@"
    ;;
  backend)
    deploy_backend "$@"
    ;;
  *)
    echo "Unknown mode: $MODE (expected web or backend)" >&2
    exit 1
    ;;
esac
