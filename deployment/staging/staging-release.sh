#!/bin/bash
# deploy-release.sh for the staging copy: the same steps on its own folders,
# unit and port. From the workstation:
#
#   git -c core.autocrlf=false archive --format=tar SHA | ssh SERVER \
#     "set -e; R=/opt/stars-delivery-staging/releases/SHA; test ! -e \$R; mkdir \$R; tar -x -C \$R; \
#      bash \$R/deployment/staging/staging-release.sh prepare SHA"
#   ssh SERVER "bash /opt/stars-delivery-staging/releases/SHA/deployment/staging/staging-release.sh switch SHA"
set -euo pipefail
export STARS_BASE=/opt/stars-delivery-staging
export STARS_UPLOADS=/var/lib/stars-delivery-staging/uploads
export STARS_UNIT=stars-delivery-staging
export STARS_HEALTH_URL=http://127.0.0.1:${STAGING_PORT:-3001}/api/health
export STARS_KEEP_RELEASES=${STARS_KEEP_RELEASES:-3}
exec bash "$(cd "$(dirname "$0")/.." && pwd)/release/deploy-release.sh" "$@"
