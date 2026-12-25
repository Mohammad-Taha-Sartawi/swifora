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

`swifora-mongo-backup` (the owner, 2026-12-23: a full copy on the same
server) runs every night from `/etc/cron.d/swifora-mongo-backup` and leaves
in `/var/backups/swifora-mongo`, mode 0600, kept 14 days:

- `stars_delivery-<time>.archive.gz`: the database;
- `files-<time>.tar.gz`: `/var/lib/stars-delivery/uploads` (pictures of
  stores, items and ads) and `/var/lib/stars-delivery/provider-documents`
  (the drivers' documents).

It stops before the files, with an error in the log, when the disk would be
left with less than 2 GB. Install or update it (first compare with the
script already on the server: `diff /usr/local/sbin/swifora-mongo-backup
deployment/mongodb/swifora-mongo-backup`):

    sudo install -m 0755 deployment/mongodb/swifora-mongo-backup /usr/local/sbin/swifora-mongo-backup
    sudo install -m 0644 deployment/mongodb/swifora-mongo-backup.cron /etc/cron.d/swifora-mongo-backup
    sudo swifora-mongo-backup && sudo ls -la /var/backups/swifora-mongo
    journalctl -t swifora-mongo-backup      # the nightly runs

At its end each run, good or failed, also writes
`/var/lib/swifora-backup-status/status.json` (mode 0644, in a folder of mode
0755 that the script makes): the time, whether it worked, and the time and
size of the last good one. It is what «النسخ الاحتياطي» in the dashboard
shows, and holds no path and no secret. At the first deploy with that page:
install the script again (above) and run it once, or wait for the night;
until then the page is grey, «ما في معلومات بعد». The backend's unit needs no
change: it may already read `/var/lib`.

These copies are on the server's own disk: they do not survive losing it.

`deployment/backup` (not installed yet) backs up the database every night together with the
drivers' documents, uploads and configuration, encrypted, and emails the
owner when a backup fails or is late. It would replace the copy above:
remove that cron file once it has run (see `deployment/backup/README.md`).

## Restore

From a `deployment/backup` snapshot: see `deployment/backup/README.md`.

From one of the nightly archives in `/var/backups/swifora-mongo`, with
`CONF` the folder holding `mongodb-local.env` and the backend stopped:

    sudo bash -c "set -a; . $CONF/mongodb-local.env; set +a;
      mongorestore --uri \"mongodb://\$MONGO_ROOT_USER:\$MONGO_ROOT_PASSWORD@127.0.0.1:27017/?replicaSet=rs0&authSource=admin\" \
        --drop --gzip --archive=/var/backups/swifora-mongo/<file>.archive.gz --nsInclude='stars_delivery.*'"

The files, with the backend still stopped (what is there now is moved
aside, not deleted):

    cd /var/lib/stars-delivery
    owner=$(stat -c %U:%G uploads)
    sudo mv uploads uploads.before && sudo mv provider-documents provider-documents.before
    sudo tar -xzpf /var/backups/swifora-mongo/files-<time>.tar.gz -C /var/lib/stars-delivery
    sudo chown -R "$owner" uploads provider-documents
