#!/bin/bash
set -euo pipefail

if [ "$EUID" -ne 0 ]; then
    echo "ERROR: must be run as root (use sudo)"
    exit 1
fi

HOLD=/mnt/gluster/backup/scrub-until
HOLD_DAYS=5

if ! gluster volume info backup | grep -q '^Status: Started$'; then
    echo "ERROR: gluster volume backup is not started (run backup-mount.sh first)."
    exit 1
fi

echo "==> Holding gluster server upgrades for $HOLD_DAYS days (released by backup-unmount.sh)"
mkdir -p "$(dirname "$HOLD")"
date -d "+$HOLD_DAYS days" +%s > "$HOLD"
date -d "@$(cat "$HOLD")"

echo "==> Starting on-demand scrub"
gluster volume bitrot backup scrub ondemand

echo "==> Scrub status"
gluster volume bitrot backup scrub status
