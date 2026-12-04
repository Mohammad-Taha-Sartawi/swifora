#!/bin/bash
# Installs and switches a backend release on the live server
# (/opt/stars-delivery, unit stars-delivery; see deployment/README.md,
# "The live server"). Run with sudo rights, from the workstation:
#
#   git -c core.autocrlf=false archive --format=tar SHA | ssh SERVER \
#     "set -e; R=/opt/stars-delivery/releases/SHA; test ! -e \$R; mkdir \$R; tar -x -C \$R; \
#      bash \$R/deployment/release/deploy-release.sh prepare SHA"
#   ssh SERVER "bash /opt/stars-delivery/releases/SHA/deployment/release/deploy-release.sh switch SHA"
#
# prepare: the links every release needs (the unit's working folder name and
#          the persistent uploads), then the production dependencies.
# switch:  points `current` at the release, restarts the service and checks
#          it; if it does not come up, `current` goes back to the release
#          before and the service is restarted on it. Once it is up, only
#          the newest releases are kept (STARS_KEEP_RELEASES, 5 by default),
#          never the live one or the one before it.
set -euo pipefail

BASE=${STARS_BASE:-/opt/stars-delivery}
UPLOADS=${STARS_UPLOADS:-/var/lib/stars-delivery/uploads}
UNIT=${STARS_UNIT:-stars-delivery}
HEALTH_URL=${STARS_HEALTH_URL:-http://127.0.0.1:3000/api/health}
HEALTH_TRIES=${STARS_HEALTH_TRIES:-20}
HEALTH_WAIT=${STARS_HEALTH_WAIT:-2}
CURL=${STARS_CURL:-curl}
KEEP=${STARS_KEEP_RELEASES:-5}

action=${1:-}
sha=${2:-}
if [[ -z "$action" || ! "$sha" =~ ^[0-9a-f]{7,40}$ ]]; then
  echo "usage: deploy-release.sh prepare|switch <commit-sha>" >&2
  exit 2
fi
release="$BASE/releases/$sha"
if [ ! -d "$release/swifora_backend" ]; then
  echo "no release at $release" >&2
  exit 1
fi

# Removes all but the $KEEP newest releases (by the time they were
# installed), keeping the live one and the one before it in any case.
prune_releases() {
  local live=$1 before=$2 n=0 dir name
  [[ "$KEEP" =~ ^[0-9]+$ ]] && [ "$KEEP" -ge 2 ] || { echo "STARS_KEEP_RELEASES must be 2 or more" >&2; return 1; }
  for dir in $(ls -1dt "$BASE"/releases/*/); do
    name=$(basename "$dir")
    n=$((n + 1))
    [ "$n" -le "$KEEP" ] && continue
    [ "$name" = "$live" ] || [ "$name" = "$before" ] && continue
    [[ "$name" =~ ^[0-9a-f]{7,40}$ ]] || continue
    rm -rf -- "$BASE/releases/$name"
    echo "removed old release $name"
  done
}

case "$action" in
  prepare)
    # The unit runs in .../current/stars_delivery_backend (its name before
    # the rename).
    [ -e "$release/stars_delivery_backend" ] || ln -s swifora_backend "$release/stars_delivery_backend"
    # Uploaded order pictures live outside the releases.
    if [ ! -L "$release/swifora_backend/uploads" ]; then
      if [ -e "$release/swifora_backend/uploads" ]; then
        echo "$release/swifora_backend/uploads exists and is not a link" >&2
        exit 1
      fi
      ln -s "$UPLOADS" "$release/swifora_backend/uploads"
    fi
    (cd "$release/swifora_backend" && npm ci --omit=dev --no-audit --no-fund 2>&1 | tail -1)
    echo "prepared $release"
    ;;
  switch)
    [ -L "$release/swifora_backend/uploads" ] || { echo "run prepare first" >&2; exit 1; }
    cd "$BASE"
    previous=$(readlink current || true)
    ln -sfn "releases/$sha" current.new
    mv -T current.new current
    sudo systemctl restart "$UNIT"
    healthy=no
    for _ in $(seq 1 "$HEALTH_TRIES"); do
      sleep "$HEALTH_WAIT"
      if systemctl is-active --quiet "$UNIT" \
        && "$CURL" -fsS -o /dev/null --max-time 3 "$HEALTH_URL"; then
        healthy=yes
        break
      fi
    done
    if [ "$healthy" != yes ]; then
      echo "release $sha did not come up" >&2
      if [ -n "$previous" ]; then
        ln -sfn "$previous" current.new
        mv -T current.new current
        sudo systemctl restart "$UNIT"
        echo "back on $previous" >&2
      fi
      exit 1
    fi
    echo "live: $(readlink current) (was ${previous:-none})"
    prune_releases "$sha" "$(basename "${previous:-none}")" || echo "old releases were not removed" >&2
    ;;
  *)
    echo "usage: deploy-release.sh prepare|switch <commit-sha>" >&2
    exit 2
    ;;
esac
