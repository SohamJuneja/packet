#!/usr/bin/env bash
# Online backup of packet.db with sqlite3's .backup (safe while the app is writing). Keeps the newest 48
# (one day at every 30 minutes). Run as the packetapp user; scheduled by deploy/packetapp-backup.cron.
set -euo pipefail

DATA_DIR="${DATA_DIR:-/var/lib/packet}"
BACKUP_DIR="$DATA_DIR/backups"
KEEP=48

mkdir -p "$BACKUP_DIR"
stamp=$(date -u +%Y%m%dT%H%M%SZ)
target="$BACKUP_DIR/packet-$stamp.db"

sqlite3 "$DATA_DIR/packet.db" ".backup '$target'"
echo "$(date -u +%FT%TZ) backup $target ($(stat -c %s "$target") bytes)"

# Newest first; delete everything after the first $KEEP.
ls -1t "$BACKUP_DIR"/packet-*.db | tail -n +$((KEEP + 1)) | xargs -r rm -f --
