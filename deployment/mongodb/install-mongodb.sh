#!/bin/bash
# Install MongoDB 8.0 on the Swifora server: a one-node replica set
# (transactions and change streams need one), reachable only from this
# machine, with authentication. Passwords never reach the screen.
set -euo pipefail

if ! command -v mongod >/dev/null; then
  curl -fsSL https://pgp.mongodb.com/server-8.0.asc | gpg --dearmor -o /usr/share/keyrings/mongodb-server-8.0.gpg
  echo "deb [ arch=amd64,arm64 signed-by=/usr/share/keyrings/mongodb-server-8.0.gpg ] https://repo.mongodb.org/apt/ubuntu noble/mongodb-org/8.0 multiverse" > /etc/apt/sources.list.d/mongodb-org-8.0.list
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq mongodb-org >/dev/null
fi
mongod --version | head -1

# Internal key of the replica set.
if [ ! -f /etc/mongod.key ]; then
  openssl rand -base64 756 > /etc/mongod.key
  chown mongodb:mongodb /etc/mongod.key
  chmod 400 /etc/mongod.key
fi

cat > /etc/mongod.conf <<'CONF'
# Swifora: local only, one-node replica set, authentication on.
storage:
  dbPath: /var/lib/mongodb
  wiredTiger:
    engineConfig:
      cacheSizeGB: 1
systemLog:
  destination: file
  logAppend: true
  path: /var/log/mongodb/mongod.log
net:
  port: 27017
  bindIp: 127.0.0.1
processManagement:
  timeZoneInfo: /usr/share/zoneinfo
replication:
  replSetName: rs0
security:
  keyFile: /etc/mongod.key
  authorization: enabled
CONF

# The log does not grow forever: rotated daily, 14 days kept.
install -m 644 "$(dirname "$0")/logrotate-mongod" /etc/logrotate.d/mongod

systemctl enable --now mongod
systemctl restart mongod
for i in $(seq 1 30); do mongosh --quiet --eval 'db.runCommand({ping:1}).ok' >/dev/null 2>&1 && break; sleep 1; done

# Credentials, root-only, never printed.
# Kept next to the backend's environment file: /etc/swifora, or
# /etc/stars-delivery on a server not moved to the new names yet.
SECRETS=
for dir in /etc/swifora /etc/stars-delivery; do
  if [ -f "$dir/mongodb-local.env" ]; then SECRETS=$dir/mongodb-local.env; break; fi
done
if [ -z "$SECRETS" ]; then
  if [ -d /etc/swifora ] || [ ! -d /etc/stars-delivery ]; then CONF=/etc/swifora; else CONF=/etc/stars-delivery; fi
  install -d -m 700 "$CONF"
  SECRETS=$CONF/mongodb-local.env
fi
if [ ! -f "$SECRETS" ]; then
  umask 077
  {
    echo "MONGO_ROOT_USER=swifora_root"
    echo "MONGO_ROOT_PASSWORD=$(openssl rand -hex 24)"
    echo "MONGO_APP_USER=swifora_app"
    echo "MONGO_APP_PASSWORD=$(openssl rand -hex 24)"
  } > "$SECRETS"
  chmod 600 "$SECRETS"
fi
set -a; . "$SECRETS"; set +a

# First start: initiate the replica set and create the users (localhost exception).
if ! mongosh --quiet -u "$MONGO_ROOT_USER" -p "$MONGO_ROOT_PASSWORD" --authenticationDatabase admin --eval 'db.runCommand({ping:1}).ok' >/dev/null 2>&1; then
  mongosh --quiet --eval 'try { rs.status().ok } catch (e) { rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "127.0.0.1:27017" }] }).ok }'
  for i in $(seq 1 30); do
    [ "$(mongosh --quiet --eval 'db.hello().isWritablePrimary' 2>/dev/null)" = "true" ] && break; sleep 1
  done
  MONGO_ROOT_USER="$MONGO_ROOT_USER" MONGO_ROOT_PASSWORD="$MONGO_ROOT_PASSWORD" \
    mongosh --quiet admin --eval 'db.createUser({ user: process.env.MONGO_ROOT_USER, pwd: process.env.MONGO_ROOT_PASSWORD, roles: ["root"] }); "root created"'
fi

ROOT=(-u "$MONGO_ROOT_USER" -p "$MONGO_ROOT_PASSWORD" --authenticationDatabase admin)
MONGO_APP_USER="$MONGO_APP_USER" MONGO_APP_PASSWORD="$MONGO_APP_PASSWORD" mongosh --quiet "${ROOT[@]}" admin --eval '
  const name = process.env.MONGO_APP_USER;
  const roles = [{ role: "readWrite", db: "stars_delivery" }];
  if (db.getUser(name)) { db.updateUser(name, { pwd: process.env.MONGO_APP_PASSWORD, roles }); print("app user updated"); }
  else { db.createUser({ user: name, pwd: process.env.MONGO_APP_PASSWORD, roles }); print("app user created"); }
'
mongosh --quiet "${ROOT[@]}" admin --eval 'const s = rs.status(); print("replset", s.set, s.members.map((m) => m.name + " " + m.stateStr).join(","))'
ss -ltnp | grep 27017
