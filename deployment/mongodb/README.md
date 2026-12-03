# MongoDB on the Swifora server

Since 2026-12-02 the database (`stars_delivery`) runs on the server itself
(199.231.184.215), not on MongoDB Atlas.

- MongoDB 8.0 (official apt repository), one-node replica set `rs0`
  (the backend uses transactions and change streams), listening on
  127.0.0.1 only, authentication on, WiredTiger cache 1 GB.
- `install-mongodb.sh` installs and configures it, and creates the users.
  Running it again keeps the existing passwords.
- The passwords are in `mongodb-local.env` (root only), next to the
  backend's environment file: `/etc/swifora/mongodb-local.env`, or
  `/etc/stars-delivery/mongodb-local.env` on a server not moved to the new
  names yet (see the main deployment README). The script uses whichever
  exists.
- The backend reads `MONGODB_URI` (the `MONGO_APP_USER` account) from its
  environment file, quoted because the address contains `&`:

      MONGODB_URI="mongodb://<MONGO_APP_USER>:<MONGO_APP_PASSWORD>@127.0.0.1:27017/stars_delivery?replicaSet=rs0&authSource=admin"

- The backend service starts after `mongod.service` (`After=` in
  `deployment/systemd/swifora.service`). A server still running the
  `stars-delivery` unit has the same ordering in
  `/etc/systemd/system/stars-delivery.service.d/mongodb.conf`; it is not
  needed once the unit from this repository is installed.

## Backups

`deployment/backup` backs up the database every night together with the
drivers' documents, uploads and configuration, encrypted, and emails the
owner when a backup fails or is late. It replaces the earlier
database-only copy (`/usr/local/sbin/swifora-mongo-backup` from
`/etc/cron.d/swifora-mongo-backup`, kept 14 days in
`/var/backups/swifora-mongo`): remove that cron file once the new backup
has run (see `deployment/backup/README.md`).

## Restore

From a `deployment/backup` snapshot: see `deployment/backup/README.md`.

From one of the earlier archives in `/var/backups/swifora-mongo`, with
`CONF` the folder holding `mongodb-local.env` and the backend stopped:

    sudo bash -c "set -a; . $CONF/mongodb-local.env; set +a;
      mongorestore --uri \"mongodb://\$MONGO_ROOT_USER:\$MONGO_ROOT_PASSWORD@127.0.0.1:27017/?replicaSet=rs0&authSource=admin\" \
        --drop --gzip --archive=/var/backups/swifora-mongo/<file>.archive.gz --nsInclude='stars_delivery.*'"
