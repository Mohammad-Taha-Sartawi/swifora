#!/bin/bash
# Sets up the staging copy of Swifora on the live server, next to the live
# one, without touching the live service, its database or its files. It
# answers on the live address with another port (https://api.swifora.com:8443)
# and uses the live address's certificate, so no DNS record is needed.
# Run on the server with sudo, from an unpacked release:
#
#   sudo bash deployment/staging/setup-staging.sh
#
# What it makes (see deployment/staging/README.md):
#   - user and group stars-delivery-staging (runs the staging service)
#   - /opt/stars-delivery-staging (releases, owned by the deploying user)
#   - /var/lib/stars-delivery-staging (uploads, provider documents)
#   - MongoDB database stars_delivery_staging and its own user, which can
#     read and write that database only (never the live stars_delivery)
#   - /etc/stars-delivery-staging/stars-delivery-staging.env (new secrets;
#     mail, Google sign-in client ids and the owner email copied from the
#     live environment; no Firebase push, no dashboard web push)
#   - unit stars-delivery-staging on 127.0.0.1:3001, limited in memory and
#     CPU so it cannot starve the live service
#   - nginx site swifora-staging on port 8443, opened in the firewall
#
# Running it again keeps the existing secrets and passwords.
# Nothing is printed that holds a secret.
set -euo pipefail

HOST=${STAGING_HOST:-api.swifora.com}
PUBLIC_PORT=${STAGING_PUBLIC_PORT:-8443}
PORT=${STAGING_PORT:-3001}
NAME=stars-delivery-staging
BASE=/opt/$NAME
DATA=/var/lib/$NAME
CONF=/etc/$NAME
ENV_FILE=$CONF/$NAME.env
DB=stars_delivery_staging
DB_USER=swifora_staging
LIVE_ENV=${LIVE_ENV:-/etc/stars-delivery/stars-delivery.env}
CERT_DIR=${STAGING_CERT_DIR:-/etc/letsencrypt/live/$HOST}
HERE=$(cd "$(dirname "$0")" && pwd)

[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }
DEPLOY_USER=${SUDO_USER:-}
[ -n "$DEPLOY_USER" ] && [ "$DEPLOY_USER" != root ] || { echo "run with sudo from the deploying user's account" >&2; exit 1; }
[ "$PORT" != 3000 ] || { echo "port 3000 is the live service" >&2; exit 1; }
for tool in mongosh nginx openssl systemctl ss; do
  command -v "$tool" >/dev/null || { echo "missing: $tool" >&2; exit 1; }
done
[ -f "$CERT_DIR/fullchain.pem" ] && [ -f "$CERT_DIR/privkey.pem" ] \
  || { echo "no certificate in $CERT_DIR: set STAGING_CERT_DIR to the live address's certificate folder" >&2; exit 1; }
if ss -ltn "sport = :$PUBLIC_PORT" | grep -q LISTEN && [ ! -e /etc/nginx/sites-enabled/swifora-staging ]; then
  echo "port $PUBLIC_PORT is already in use" >&2; exit 1
fi

# 1. User, folders.
id -u "$NAME" >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin --user-group "$NAME"
install -d -m 755 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$BASE" "$BASE/releases"
install -d -m 750 -o "$NAME" -g "$NAME" "$DATA" "$DATA/uploads" "$DATA/provider-documents"
install -d -m 700 "$CONF"
echo "folders: ready"

# 2. Its own database user, allowed on the staging database only.
MONGO_SECRETS=${MONGO_SECRETS:-}
if [ -z "$MONGO_SECRETS" ]; then
  for f in /etc/stars-delivery/mongodb-local.env /etc/swifora/mongodb-local.env; do
    if [ -f "$f" ]; then MONGO_SECRETS=$f; break; fi
  done
fi
[ -n "$MONGO_SECRETS" ] || { echo "no mongodb-local.env found: set MONGO_SECRETS to the file with MONGO_ROOT_USER and MONGO_ROOT_PASSWORD" >&2; exit 1; }
STAGING_DB_SECRETS=$CONF/mongodb-staging.env
if [ ! -f "$STAGING_DB_SECRETS" ]; then
  (umask 077; echo "MONGO_STAGING_PASSWORD=$(openssl rand -hex 24)" > "$STAGING_DB_SECRETS")
fi
(
  set -a; . "$MONGO_SECRETS"; . "$STAGING_DB_SECRETS"; set +a
  export DB DB_USER
  mongosh --quiet -u "$MONGO_ROOT_USER" -p "$MONGO_ROOT_PASSWORD" --authenticationDatabase admin admin --eval '
    const name = process.env.DB_USER;
    const roles = [{ role: "readWrite", db: process.env.DB }];
    if (db.getUser(name)) { db.updateUser(name, { pwd: process.env.MONGO_STAGING_PASSWORD, roles }); print("database user updated"); }
    else { db.createUser({ user: name, pwd: process.env.MONGO_STAGING_PASSWORD, roles }); print("database user created"); }
  '
)

# 3. Environment: new secrets, a few settings copied from the live one.
live_value() {
  [ -f "$LIVE_ENV" ] || return 0
  grep -E "^$1=" "$LIVE_ENV" | tail -1 | cut -d= -f2- || true
}
if [ ! -f "$ENV_FILE" ]; then
  . "$STAGING_DB_SECRETS"
  (
    umask 077
    {
      echo "# Staging (https://$HOST:$PUBLIC_PORT). Made by deployment/staging/setup-staging.sh."
      echo "NODE_ENV=production"
      echo "PORT=$PORT"
      # Quoted: the "&" would otherwise cut the line when the file is loaded
      # with ". file" (README, the owner's account).
      echo "MONGODB_URI=\"mongodb://$DB_USER:$MONGO_STAGING_PASSWORD@127.0.0.1:27017/$DB?replicaSet=rs0&authSource=admin\""
      echo "JWT_SECRET=$(openssl rand -hex 32)"
      echo "SESSION_SECRET=$(openssl rand -hex 32)"
      echo "PASSWORD_RECOVERY_SECRET=$(openssl rand -hex 32)"
      echo "PROVIDER_DOCUMENTS_DIR=$DATA/provider-documents"
      # Same host as the live dashboard: its cookies get their own names.
      echo "ADMIN_COOKIE_NAMESPACE=staging"
      for key in SMTP_HOST SMTP_PORT SMTP_SECURE SMTP_USER SMTP_PASS SMTP_FROM \
                 GOOGLE_OAUTH_CLIENT_IDS APPLE_CLIENT_IDS IMGBB_API_KEY ADMIN_OWNER_EMAIL \
                 REPORT_TIME_ZONE EMAIL_DOMAIN_CHECK; do
        value=$(live_value "$key")
        if [ -n "$value" ]; then echo "$key=$value"; fi
      done
    } > "$ENV_FILE"
  )
  echo "environment: written (new secrets)"
else
  echo "environment: kept"
fi
chmod 600 "$ENV_FILE" "$STAGING_DB_SECRETS"

# 4. The service.
install -m 644 "$HERE/$NAME.service" "/etc/systemd/system/$NAME.service"
systemctl daemon-reload
systemctl enable "$NAME" >/dev/null 2>&1
echo "service: installed (starts with the first release)"

# The deploy script restarts the unit with sudo, without a password.
SYSTEMCTL=$(command -v systemctl)
if ! sudo -l -U "$DEPLOY_USER" 2>/dev/null | grep -qE "NOPASSWD: *ALL$"; then
  RULE=/etc/sudoers.d/$NAME
  echo "$DEPLOY_USER ALL=(root) NOPASSWD: $SYSTEMCTL restart $NAME" > "$RULE.new"
  chmod 440 "$RULE.new"
  visudo -cf "$RULE.new" >/dev/null && mv "$RULE.new" "$RULE"
  echo "sudo: $DEPLOY_USER may restart $NAME"
fi

# 5. nginx on the staging port, and the firewall.
SITE=/etc/nginx/sites-available/swifora-staging
sed -e "s/__HOST__/$HOST/g" -e "s/__PUBLIC_PORT__/$PUBLIC_PORT/g" -e "s/__PORT__/$PORT/g" \
  -e "s#__CERT_DIR__#$CERT_DIR#g" "$HERE/staging.nginx.conf" > "$SITE"
ln -sfn "$SITE" /etc/nginx/sites-enabled/swifora-staging
nginx -t -q && systemctl reload nginx
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  ufw allow "$PUBLIC_PORT/tcp" comment 'Swifora staging' >/dev/null
  echo "firewall: port $PUBLIC_PORT open"
fi
echo "nginx: https://$HOST:$PUBLIC_PORT is ready"

echo
echo "Staging is set up. Next: install the first release (deployment/staging/README.md)."
