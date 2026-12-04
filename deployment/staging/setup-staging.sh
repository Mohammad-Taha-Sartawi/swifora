#!/bin/bash
# Sets up the staging copy of Swifora (staging.swifora.com) next to the live
# one, on the same server, without touching the live service, its database
# or its files. Run on the server with sudo, from an unpacked release:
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
#   - nginx site staging.swifora.com with a Let's Encrypt certificate
#
# Running it again keeps the existing secrets and passwords.
# Nothing is printed that holds a secret.
set -euo pipefail

DOMAIN=${STAGING_DOMAIN:-staging.swifora.com}
NAME=stars-delivery-staging
PORT=${STAGING_PORT:-3001}
BASE=/opt/$NAME
DATA=/var/lib/$NAME
CONF=/etc/$NAME
ENV_FILE=$CONF/$NAME.env
DB=stars_delivery_staging
DB_USER=swifora_staging
LIVE_ENV=${LIVE_ENV:-/etc/stars-delivery/stars-delivery.env}
WEBROOT=/var/www/letsencrypt
HERE=$(cd "$(dirname "$0")" && pwd)

[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }
DEPLOY_USER=${SUDO_USER:-}
[ -n "$DEPLOY_USER" ] && [ "$DEPLOY_USER" != root ] || { echo "run with sudo from the deploying user's account" >&2; exit 1; }
[ "$PORT" != 3000 ] || { echo "port 3000 is the live service" >&2; exit 1; }
for tool in mongosh nginx certbot openssl getent systemctl; do
  command -v "$tool" >/dev/null || { echo "missing: $tool" >&2; exit 1; }
done

# 1. The address must already point here, or the certificate cannot be issued.
resolved=$(getent ahostsv4 "$DOMAIN" | awk '{print $1}' | sort -u || true)
[ -n "$resolved" ] || { echo "$DOMAIN does not resolve yet: add its DNS A record first" >&2; exit 1; }
for ip in $resolved; do
  ip -4 -o addr show | grep -qF " $ip/" || { echo "$DOMAIN points at $ip, not at this server" >&2; exit 1; }
done
echo "dns: $DOMAIN points here"

# 2. User, folders.
id -u "$NAME" >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin --user-group "$NAME"
install -d -m 755 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$BASE" "$BASE/releases"
install -d -m 750 -o "$NAME" -g "$NAME" "$DATA" "$DATA/uploads" "$DATA/provider-documents"
install -d -m 700 "$CONF"
echo "folders: ready"

# 3. Its own database user, allowed on the staging database only.
MONGO_SECRETS=${MONGO_SECRETS:-}
if [ -z "$MONGO_SECRETS" ]; then
  for f in /etc/stars-delivery/mongodb-local.env /etc/swifora/mongodb-local.env; do
    [ -f "$f" ] && { MONGO_SECRETS=$f; break; }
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

# 4. Environment: new secrets, a few settings copied from the live one.
live_value() {
  [ -f "$LIVE_ENV" ] || return 0
  grep -E "^$1=" "$LIVE_ENV" | tail -1 | cut -d= -f2- || true
}
if [ ! -f "$ENV_FILE" ]; then
  . "$STAGING_DB_SECRETS"
  (
    umask 077
    {
      echo "# Staging ($DOMAIN). Made by deployment/staging/setup-staging.sh."
      echo "NODE_ENV=production"
      echo "PORT=$PORT"
      echo "MONGODB_URI=mongodb://$DB_USER:$MONGO_STAGING_PASSWORD@127.0.0.1:27017/$DB?replicaSet=rs0&authSource=admin"
      echo "JWT_SECRET=$(openssl rand -hex 32)"
      echo "SESSION_SECRET=$(openssl rand -hex 32)"
      echo "PASSWORD_RECOVERY_SECRET=$(openssl rand -hex 32)"
      echo "PROVIDER_DOCUMENTS_DIR=$DATA/provider-documents"
      for key in SMTP_HOST SMTP_PORT SMTP_SECURE SMTP_USER SMTP_PASS SMTP_FROM \
                 GOOGLE_OAUTH_CLIENT_IDS IMGBB_API_KEY ADMIN_OWNER_EMAIL \
                 REPORT_TIME_ZONE EMAIL_DOMAIN_CHECK; do
        value=$(live_value "$key")
        if [ -n "$value" ]; then echo "$key=$value"; fi
      done
      echo "WEB_PUSH_SUBJECT=https://$DOMAIN"
    } > "$ENV_FILE"
  )
  echo "environment: written (new secrets)"
else
  echo "environment: kept"
fi
chmod 600 "$ENV_FILE" "$STAGING_DB_SECRETS"

# 5. The service.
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

# 6. nginx and the certificate.
SITE=/etc/nginx/sites-available/$DOMAIN
install -d -m 755 "$WEBROOT"
if [ ! -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then
  cat > "$SITE" <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;
    location /.well-known/acme-challenge/ { root $WEBROOT; }
    location / { return 404; }
}
EOF
  ln -sfn "$SITE" "/etc/nginx/sites-enabled/$DOMAIN"
  nginx -t -q && systemctl reload nginx
  certbot certonly --webroot -w "$WEBROOT" -d "$DOMAIN" --non-interactive \
    --agree-tos --register-unsafely-without-email --keep-until-expiring
fi
sed -e "s/__DOMAIN__/$DOMAIN/g" -e "s/__PORT__/$PORT/g" -e "s#__WEBROOT__#$WEBROOT#g" \
  "$HERE/staging.nginx.conf" > "$SITE"
ln -sfn "$SITE" "/etc/nginx/sites-enabled/$DOMAIN"
nginx -t -q && systemctl reload nginx
echo "nginx: https://$DOMAIN is ready"

echo
echo "Staging is set up. Next: install the first release (deployment/staging/README.md)."
