#!/usr/bin/env bash
# certbot deploy hook (installed as
# /etc/letsencrypt/renewal-hooks/deploy/swifora-mail.sh). certbot runs every
# deploy hook after any renewal, so it acts only on the mail certificate:
# copies it (as files, not symlinks) to Mailu, reloads the TLS listeners in
# Mailu's front container and reloads the host nginx.
set -euo pipefail
. /opt/swifora-mail/scripts/lib.sh
load_settings

lineage=${RENEWED_LINEAGE:-}
[[ $(basename "$lineage") == "$CERT_NAME" ]] || exit 0

install -d -m 755 "$MAILU_ROOT/certs"
install -m 644 "$lineage/fullchain.pem" "$MAILU_ROOT/certs/cert.pem.new"
install -m 600 "$lineage/privkey.pem" "$MAILU_ROOT/certs/key.pem.new"
mv -f "$MAILU_ROOT/certs/key.pem.new" "$MAILU_ROOT/certs/key.pem"
mv -f "$MAILU_ROOT/certs/cert.pem.new" "$MAILU_ROOT/certs/cert.pem"

if compose ps --status running --services 2>/dev/null | grep -qx front; then
  compose exec -T front nginx -s reload || true
  compose exec -T front doveadm reload || true
fi
if systemctl is-active --quiet nginx; then
  nginx -t -q && systemctl reload nginx
fi
logger -t swifora-mail "mail certificate deployed from $lineage"
