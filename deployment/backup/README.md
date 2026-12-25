# Swifora data backup

A nightly, encrypted backup of everything the backend keeps, made with
[restic](https://restic.net/) (already used for the mail backups):

- the database (`mongodump` of `stars_delivery`);
- the drivers' verification documents (`PROVIDER_DOCUMENTS_DIR`);
- uploaded images (the backend's `uploads` folder: ads);
- the server's Swifora configuration (`/etc/swifora` or
  `/etc/stars-delivery`: environment file, database passwords), so a new
  server can be set up from a backup alone.

Kept: one a day for 14 days, one a week for 8 weeks, one a month for 6
months. Every Sunday 5% of the stored data is read back and checked.

The owner is emailed (with the backend's SMTP settings) when a run fails,
and when no backup has succeeded for 26 hours (server off, timer stopped).
Every run also leaves its result for «النسخ الاحتياطي» in the dashboard, in
`/var/lib/swifora-backup-status/status.json` (readable by all, only times,
size and result; see `deployment/mongodb/README.md`).

Until it is installed the nightly copy is `swifora-mongo-backup`
(deployment/mongodb): the database, uploads and drivers' documents, not
encrypted, on the server's own disk. This one replaces it.

## Files

| File | Installed as |
| --- | --- |
| `swifora-backup` | `/usr/local/sbin/swifora-backup` (mode 0755) |
| `backup.env.example` | `backup.env` next to the backend's environment file (mode 0600) |
| `swifora-backup.service`, `.timer` | `/etc/systemd/system/` (nightly at 00:30 UTC) |
| `swifora-backup-alert.service` | `/etc/systemd/system/` (runs when a backup fails) |
| `swifora-backup-check.service`, `.timer` | `/etc/systemd/system/` (daily at 06:00 UTC) |

The script looks for its files in `/etc/swifora` and then in
`/etc/stars-delivery`, so it keeps working before, during and after the move
to the new names (see the main deployment README).

## Install

On the server, from a checkout of this repository (`CONF` is the directory
holding the backend's environment file: `/etc/stars-delivery` until the
server is moved to the new names, then `/etc/swifora`):

```sh
CONF=/etc/stars-delivery
sudo apt-get install -y restic          # already present when the mail backups are set up
sudo install -m 0755 deployment/backup/swifora-backup /usr/local/sbin/swifora-backup
sudo install -m 0600 deployment/backup/backup.env.example $CONF/backup.env
sudo sed -i "s#^RESTIC_PASSWORD_FILE=.*#RESTIC_PASSWORD_FILE=$CONF/backup-restic-password#" $CONF/backup.env
sudo sh -c "umask 077; openssl rand -base64 33 > $CONF/backup-restic-password"
sudo cat $CONF/backup-restic-password   # store this password OUTSIDE the server (password manager)
sudo nano $CONF/backup.env              # BACKUP_ALERT_TO, and later the off-server repository
sudo swifora-backup --init
sudo cp deployment/backup/*.service deployment/backup/*.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now swifora-backup.timer swifora-backup-check.timer
sudo systemctl start swifora-backup     # first backup now
sudo swifora-backup --list
sudo swifora-backup --alert-test        # check that the alert email arrives
```

After the first backup succeeds, stop the simple nightly copy:

```sh
sudo rm /etc/cron.d/swifora-mongo-backup
```

Its archives in `/var/backups/swifora-mongo` delete themselves after 14 days.

When moving the server to the new names, move `backup.env` and
`backup-restic-password` with the rest of `/etc/stars-delivery`, and update
`RESTIC_PASSWORD_FILE` in `backup.env`.

## Moving backups off the server

Until this is done the backups are on the server's own disk and do not
survive losing the server; every run logs a warning and every alert email
says so.

1. Create the storage: a bucket at Backblaze B2 or another S3-compatible
   provider, or an account on another machine reachable by SFTP.
2. In `backup.env` set `RESTIC_REPOSITORY` (examples in the file) and the
   credentials.
3. `sudo swifora-backup --init`, then `sudo systemctl start swifora-backup`
   and `sudo swifora-backup --list`.

The new location starts empty; the backups made so far stay in
`/var/backups/swifora-app/restic` (copy them with `restic copy` if wanted).

## Restore

Stop the backend first (`sudo systemctl stop swifora`, or `stars-delivery`
on a server not moved yet). Then, with `CONF` as above:

```sh
sudo bash -c "set -a; . $CONF/backup.env; set +a; restic snapshots --tag swifora-app"
sudo bash -c "set -a; . $CONF/backup.env; set +a; restic restore latest --tag swifora-app --target /root/swifora-restore"
```

The restored tree holds the original paths under `/root/swifora-restore`:

- database: `var/lib/swifora-backup/staging/database.archive.gz`, loaded with
  `mongorestore --uri "<address>" --drop --gzip --archive=<file> --nsInclude="stars_delivery.*"`
  (the address as in `deployment/mongodb/README.md`);
- drivers' documents and uploads: their original folders (listed in
  `var/lib/swifora-backup/staging/contents.txt`), copied back with
  `rsync -a --delete` and owned by the service user;
- configuration: `etc/swifora` or `etc/stars-delivery`.

Then start the backend again.
