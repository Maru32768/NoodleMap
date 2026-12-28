#!/usr/bin/env bash
# Runs as root on every VM boot, so every step must be idempotent.
set -euo pipefail

DATA_DEV="/dev/disk/by-id/google-noodle-map-data"
MOUNT_DIR="/mnt/disks/data"

for _ in $(seq 1 30); do
  if [ -b "$DATA_DEV" ]; then
    break
  fi
  sleep 1
done

if [ ! -b "$DATA_DEV" ]; then
  echo "Data disk $DATA_DEV did not appear" >&2
  exit 1
fi

# Probe low-level superblocks directly: exit code 2 means no filesystem signature exists,
# whereas other non-zero codes (I/O error, ambiguous signature) must abort instead of formatting.
blkid_status=0
fs_type="$(blkid -p -s TYPE -o value "$DATA_DEV")" || blkid_status=$?
if [ "$blkid_status" -eq 2 ]; then
  mkfs.ext4 -m 0 -E lazy_itable_init=0,lazy_journal_init=0,discard "$DATA_DEV"
elif [ "$blkid_status" -ne 0 ] || [ -z "$fs_type" ]; then
  echo "Refusing to format $DATA_DEV: blkid failed with status $blkid_status (type='$fs_type')" >&2
  exit 1
fi

DATA_UUID="$(blkid -s UUID -o value "$DATA_DEV")"
install -d -m 0755 "$MOUNT_DIR"

# `nofail` keeps OS boot and IAP SSH reachable if disk attachment ever fails; `RequiresMountsFor`
# and `create_host_path: false` still prevent the container from starting without the mount.
if ! grep -q "UUID=$DATA_UUID" /etc/fstab; then
  echo "UUID=$DATA_UUID $MOUNT_DIR ext4 discard,defaults,nofail 0 2" >> /etc/fstab
fi

if ! mountpoint -q "$MOUNT_DIR"; then
  mount "$MOUNT_DIR"
fi

# Created inside the mounted filesystem so an unmounted /mnt/disks/data lacks this path
# and Docker refuses to start the container (bind.create_host_path: false).
install -d -m 0750 "$MOUNT_DIR/noodle-map"

if [ ! -f /swapfile ]; then
  fallocate -l 1536M /swapfile
  chmod 0600 /swapfile
  mkswap /swapfile
fi

if ! grep -q '^/swapfile ' /etc/fstab; then
  echo "/swapfile none swap sw 0 0" >> /etc/fstab
fi

if ! swapon --show=NAME --noheadings | grep -qx '/swapfile'; then
  swapon /swapfile
fi

printf 'vm.swappiness=10\n' > /etc/sysctl.d/99-noodle-map.conf
sysctl -p /etc/sysctl.d/99-noodle-map.conf >/dev/null

install -d -m 0755 /etc/systemd/system/docker.service.d
cat <<'EOF' > /etc/systemd/system/docker.service.d/noodle-map-mounts.conf
[Unit]
RequiresMountsFor=/mnt/disks/data
EOF

if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1 || ! command -v nginx >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update
  apt-get install -y ca-certificates curl gnupg nginx-light sqlite3 unattended-upgrades

  install -m 0755 -d /etc/apt/keyrings
  if [ ! -f /etc/apt/keyrings/docker.asc ]; then
    curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
    chmod a+r /etc/apt/keyrings/docker.asc
  fi

  # Debian 12's stock docker.io lacks Compose v2 (`docker compose`).
  . /etc/os-release
  cat <<EOF > /etc/apt/sources.list.d/docker.list
deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian ${VERSION_CODENAME} stable
EOF

  apt-get update
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

  cat <<EOF > /etc/apt/apt.conf.d/52noodle-map-unattended-upgrades
Unattended-Upgrade::Origins-Pattern {
        "origin=Docker,archive=${VERSION_CODENAME}";
};
EOF

  rm -f /etc/nginx/sites-enabled/default
fi

install -d -m 0700 /etc/noodle-map /etc/noodle-map/ssl
install -d -m 0755 /srv/noodle-map /srv/noodle-map/web /srv/noodle-map/web/releases /etc/nginx/snippets

systemctl daemon-reload
systemctl enable --now docker
